// Проверка подписи Telegram Mini App (initData).
// Telegram подписывает данные открывшего приложение пользователя секретом из токена бота.
// Проверяем подпись на сервере — только так можно доверять «кто это».
// Док: https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
import crypto from 'node:crypto';

export interface TgUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
}

export interface VerifyResult {
  ok: boolean;
  user?: TgUser;
  startParam?: string;
  reason?: string;
}

function hmacHex(key: crypto.BinaryLike | crypto.KeyObject, data: string): string {
  return crypto.createHmac('sha256', key).update(data).digest('hex');
}

function timingEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

/**
 * Проверяет initData из Telegram.WebApp.initData.
 * @param maxAgeSec окно свежести auth_date (0 — не проверять). По умолчанию сутки.
 */
export function verifyInitData(initData: string, botToken: string, maxAgeSec = 86400): VerifyResult {
  if (!initData) return { ok: false, reason: 'пустой initData' };
  if (!botToken) return { ok: false, reason: 'нет токена бота' };

  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return { ok: false, reason: 'нет hash' };
  params.delete('hash');

  // Секрет = HMAC("WebAppData", токен бота).
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();

  // data_check_string: все поля, кроме hash, в виде key=value, отсортированные по ключу, через \n.
  const entries = [...params.entries()];
  const buildCheck = (skipSignature: boolean) =>
    entries
      .filter(([k]) => (skipSignature ? k !== 'signature' : true))
      .map(([k, v]) => `${k}=${v}`)
      .sort()
      .join('\n');

  // Новые версии добавляют поле signature (для сторонней проверки) — его могут не учитывать в hash.
  // Поэтому принимаем, если сошлось с учётом signature ИЛИ без него.
  const okHash =
    timingEqualHex(hmacHex(secret, buildCheck(false)), hash) ||
    (params.has('signature') && timingEqualHex(hmacHex(secret, buildCheck(true)), hash));
  if (!okHash) return { ok: false, reason: 'подпись не сошлась' };

  // Свежесть.
  const authDate = Number(params.get('auth_date') ?? 0);
  if (maxAgeSec > 0 && authDate > 0 && Date.now() / 1000 - authDate > maxAgeSec) {
    return { ok: false, reason: 'initData устарела' };
  }

  let user: TgUser | undefined;
  const userRaw = params.get('user');
  if (userRaw) {
    try {
      user = JSON.parse(userRaw) as TgUser;
    } catch {
      return { ok: false, reason: 'не разобрать user' };
    }
  }

  return { ok: true, user, startParam: params.get('start_param') ?? undefined };
}
