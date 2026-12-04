// HTTP-сервер приложения. Пока один эндпоинт — распознавание чека.
// Ключ Anthropic живёт только тут (.env), в браузер/Mini App не попадает (раздел 7.2).
import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import cors from '@fastify/cors';
import type Anthropic from '@anthropic-ai/sdk';
import { recognizeReceipt } from '../src/lib/receipt/index.js';
import { makeSandboxClient } from '../scripts/sandbox-client.js';
import { openDb } from '../src/lib/db.js';
import { getRate } from '../src/lib/rates.js';
import { verifyInitData } from '../src/lib/telegram.js';

// Node 22 умеет читать .env сам. В dev запускаемся из корня папки, где лежит .env.
try {
  process.loadEnvFile();
} catch {
  // .env не обязателен (ключ может прийти из окружения) — молча едем дальше.
}

const PORT = Number(process.env.PORT ?? 8787);

// DEV-ONLY: когда сервер крутится внутри песочницы Claude, сеть наружу идёт только
// через прокси, а SDK его сам не подхватывает. По флагу SANDBOX_PROXY подкладываем
// клиент с прокси-агентом. В проде/на Маке флага нет → обычный клиент внутри модуля.
let sandboxClient: Anthropic | undefined;
if (process.env.SANDBOX_PROXY) {
  sandboxClient = await makeSandboxClient();
}

const app = Fastify({ logger: true });

// В dev фронт (Vite) живёт на другом порту — разрешаем ему ходить к API.
await app.register(cors, { origin: true });
await app.register(multipart, {
  limits: { fileSize: 15 * 1024 * 1024, files: 10 }, // до 10 фото, по 15 МБ (длинный чек = несколько фото)
});

app.get('/api/health', async () => ({ ok: true }));

// POST /api/recognize — принимает одно или несколько фото одного чека (multipart),
// плюс необязательное текстовое поле currencyHint. Возвращает RecognizedReceipt.
app.post('/api/recognize', async (req, reply) => {
  const images: Buffer[] = [];
  let currencyHint: string | null = null;

  for await (const part of req.parts()) {
    if (part.type === 'file') {
      images.push(await part.toBuffer());
    } else if (part.fieldname === 'currencyHint' && typeof part.value === 'string') {
      currencyHint = part.value;
    }
  }

  if (images.length === 0) {
    return reply.code(400).send({ error: 'Не пришло ни одного фото' });
  }

  // DEV: демо-режим без вызова API (MOCK_RECOGNIZE=1) — чтобы крутить экран, пока нет ключа.
  if (process.env.MOCK_RECOGNIZE) {
    const { sampleReceipt } = await import('../web/src/sampleReceipt.js');
    await new Promise((r) => setTimeout(r, 700)); // имитируем задержку сети
    return sampleReceipt;
  }

  try {
    const result = await recognizeReceipt({ images, currencyHint, client: sandboxClient });
    return result;
  } catch (err) {
    req.log.error(err);
    const message = err instanceof Error ? err.message : 'Не удалось распознать чек';
    return reply.code(502).send({ error: message });
  }
});

// ---------- Поездки, траты, переводы, расчёт ----------
// База лежит в файле (по умолчанию popolam.db рядом с сервером). Весь SQL — в db.ts.
const db = openDb(process.env.POPOLAM_DB ?? 'popolam.db');

// Токен бота нужен только для проверки подписи Telegram (кто открыл Mini App).
// Пока не задан — «вступление по Telegram» выключено, участников добавляют именем.
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? '';

// список всех поездок (для экрана «Мои поездки»)
app.get('/api/trips', async () => db.listTrips());

// авто-курс валют на дату (сколько `to` за 1 `from`). 404 → фронт даёт ручной ввод.
app.get('/api/rate', async (req, reply) => {
  const q = req.query as Record<string, string>;
  const from = q.from;
  const to = q.to;
  const date = q.date ?? new Date().toISOString().slice(0, 10);
  if (!from || !to) return reply.code(400).send({ error: 'Нужны from и to' });
  try {
    const rate = await getRate(from, to, date);
    return { from, to, date, rate };
  } catch (err) {
    return reply.code(404).send({ error: err instanceof Error ? err.message : 'Курс не найден' });
  }
});

// создать поездку
app.post('/api/trips', async (req, reply) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  if (typeof b.name !== 'string' || !b.name.trim()) {
    return reply.code(400).send({ error: 'Нужно имя поездки' });
  }
  return db.createTrip(b.name, typeof b.baseCurrency === 'string' ? b.baseCurrency : 'USD');
});

// всё по поездке + расчёт «кто кому сколько»
app.get('/api/trips/:id', async (req, reply) => {
  const { id } = req.params as { id: string };
  const bundle = db.getTripBundle(id);
  if (!bundle) return reply.code(404).send({ error: 'Поездка не найдена' });
  return bundle;
});

// сменить валюту поездки (итог пересчитается)
app.patch('/api/trips/:id', async (req) => {
  const { id } = req.params as { id: string };
  const b = (req.body ?? {}) as Record<string, unknown>;
  if (typeof b.baseCurrency === 'string') db.setBaseCurrency(id, b.baseCurrency);
  return { ok: true };
});

// добавить участника
app.post('/api/trips/:id/members', async (req, reply) => {
  const { id } = req.params as { id: string };
  const b = (req.body ?? {}) as Record<string, unknown>;
  if (typeof b.name !== 'string' || !b.name.trim()) {
    return reply.code(400).send({ error: 'Нужно имя участника' });
  }
  return db.addMember(id, b.name, typeof b.paymentInfo === 'string' ? b.paymentInfo : null);
});

// Вступить в поездку как Telegram-пользователь (идемпотентно).
// initData приходит в заголовке X-Telegram-Init-Data (строка Telegram.WebApp.initData).
// Проверяем подпись токеном бота → добавляем/находим участника по Telegram-аккаунту.
app.post('/api/trips/:id/join', async (req, reply) => {
  const { id } = req.params as { id: string };
  if (!db.getTrip(id)) return reply.code(404).send({ error: 'Поездка не найдена' });
  if (!BOT_TOKEN) return reply.code(501).send({ error: 'Вступление по Telegram не настроено (нет токена бота)' });

  const initData = (req.headers['x-telegram-init-data'] as string) ?? '';
  const res = verifyInitData(initData, BOT_TOKEN);
  if (!res.ok || !res.user) {
    return reply.code(401).send({ error: `Не удалось подтвердить Telegram: ${res.reason ?? 'нет пользователя'}` });
  }
  const member = db.ensureTelegramMember(id, res.user);
  return { member, me: member.id };
});

// добавить трату (single или itemized)
app.post('/api/trips/:id/expenses', async (req, reply) => {
  const { id } = req.params as { id: string };
  const e = (req.body ?? {}) as Record<string, any>;
  if (!e.kind || !e.payerId || !e.currency || !e.date) {
    return reply.code(400).send({ error: 'Не хватает полей траты (kind, payerId, currency, date)' });
  }
  return db.addExpense(id, {
    kind: e.kind,
    title: e.title ?? null,
    currency: e.currency,
    date: e.date,
    rate: Number(e.rate ?? 1),
    payerId: e.payerId,
    amount: e.amount,
    splitAmong: e.splitAmong,
    items: e.items,
    serviceCharge: e.serviceCharge,
    tip: e.tip,
    participantIds: e.participantIds ?? null,
  });
});

// удалить трату
app.delete('/api/expenses/:id', async (req) => {
  const { id } = req.params as { id: string };
  db.deleteExpense(id);
  return { ok: true };
});

// добавить перевод долга (отдельная сущность, не трата)
app.post('/api/trips/:id/transfers', async (req, reply) => {
  const { id } = req.params as { id: string };
  const b = (req.body ?? {}) as Record<string, any>;
  if (!b.fromId || !b.toId || typeof b.amountMinor !== 'number') {
    return reply.code(400).send({ error: 'Нужны fromId, toId, amountMinor' });
  }
  return db.addTransfer(id, b.fromId, b.toId, b.amountMinor, !!b.done);
});

// отметить перевод «перевёл / не перевёл»
app.patch('/api/transfers/:id', async (req) => {
  const { id } = req.params as { id: string };
  const b = (req.body ?? {}) as Record<string, unknown>;
  db.setTransferDone(id, !!b.done);
  return { ok: true };
});

// удалить (отменить) перевод
app.delete('/api/transfers/:id', async (req) => {
  const { id } = req.params as { id: string };
  db.deleteTransfer(id);
  return { ok: true };
});

// --- Прод: один сервер отдаёт и API, и собранный фронт (Mini App) с одного адреса ---
// В dev фронт крутит Vite (порт 5173, прокси /api → сюда), поэтому статику не раздаём.
// В проде (SERVE_STATIC=1, ставим в Dockerfile) отдаём web-сборку из ../dist-web.
if (process.env.SERVE_STATIC) {
  const fastifyStatic = (await import('@fastify/static')).default;
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const here = dirname(fileURLToPath(import.meta.url));
  const webRoot = join(here, '..', 'dist-web');
  await app.register(fastifyStatic, { root: webRoot });
  // SPA-фолбэк: любой не-API GET, который не нашёлся файлом, отдаёт index.html.
  app.setNotFoundHandler((req, reply) => {
    if (req.method === 'GET' && !req.url.startsWith('/api/')) {
      return reply.sendFile('index.html');
    }
    reply.code(404).send({ error: 'Не найдено' });
  });
}

// В dev слушаем только localhost; в проде (за прокси хостинга) — все интерфейсы.
const HOST = process.env.HOST ?? (process.env.SERVE_STATIC ? '0.0.0.0' : '127.0.0.1');

app
  .listen({ port: PORT, host: HOST })
  .then(() => app.log.info(`Сервер на http://${HOST}:${PORT}`))
  .catch((err) => {
    app.log.error(err);
    process.exit(1);
  });
