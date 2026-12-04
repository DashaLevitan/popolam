import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyInitData } from './telegram.js';

const TOKEN = '123456:TEST-TOKEN-abcdef';

// Собираем валидный initData тем же алгоритмом, что и Telegram, чтобы проверить верификатор.
function makeInitData(fields: Record<string, string>, token = TOKEN): string {
  const entries = Object.entries(fields);
  const dataCheckString = entries
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = crypto.createHmac('sha256', secret).update(dataCheckString).digest('hex');
  const p = new URLSearchParams(fields);
  p.set('hash', hash);
  return p.toString();
}

const now = Math.floor(Date.now() / 1000);
const user = { id: 777, first_name: 'Даша', username: 'dasha' };

test('валидный initData проходит и отдаёт пользователя', () => {
  const initData = makeInitData({
    auth_date: String(now),
    user: JSON.stringify(user),
    start_param: 'trip-abc',
  });
  const r = verifyInitData(initData, TOKEN);
  assert.equal(r.ok, true);
  assert.equal(r.user?.id, 777);
  assert.equal(r.user?.first_name, 'Даша');
  assert.equal(r.startParam, 'trip-abc');
});

test('подделанное поле — подпись не сходится', () => {
  const initData = makeInitData({ auth_date: String(now), user: JSON.stringify(user) });
  const tampered = initData.replace(/dasha/, 'hacker');
  const r = verifyInitData(tampered, TOKEN);
  assert.equal(r.ok, false);
});

test('чужой токен — подпись не сходится', () => {
  const initData = makeInitData({ auth_date: String(now), user: JSON.stringify(user) }, 'другой:токен');
  const r = verifyInitData(initData, TOKEN);
  assert.equal(r.ok, false);
});

test('устаревший auth_date отклоняется при окне свежести', () => {
  const old = now - 100000; // больше суток назад
  const initData = makeInitData({ auth_date: String(old), user: JSON.stringify(user) });
  const r = verifyInitData(initData, TOKEN, 86400);
  assert.equal(r.ok, false);
});

test('пустой initData — не ок', () => {
  assert.equal(verifyInitData('', TOKEN).ok, false);
});
