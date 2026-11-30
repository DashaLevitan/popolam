import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitEvenly, toBaseMinor, distributeAmong } from './money.js';
import { expenseShares, computeBalances, minimizeTransfers, settle } from './settle.js';
import type { Member, Expense, Transfer, Balance } from './types.js';

// --- участники-помощники ---
const members: Member[] = [
  { id: 'A', tripId: 't', name: 'Аня' },
  { id: 'B', tripId: 't', name: 'Боря' },
  { id: 'C', tripId: 't', name: 'Вера' },
];
const bal = (s: { balances: Balance[] }) =>
  Object.fromEntries(s.balances.map((b) => [b.memberId, b.balanceMinor]));

// ---------- money ----------
test('splitEvenly раздаёт остаток первым, сумма точная', () => {
  assert.deepEqual(splitEvenly(100, 3), [34, 33, 33]);
  assert.deepEqual(splitEvenly(1000, 3), [334, 333, 333]);
  assert.deepEqual(splitEvenly(10, 4), [3, 3, 2, 2]);
  assert.deepEqual(splitEvenly(42050, 1), [42050]);
  for (const [amt, n] of [[100, 3], [1, 7], [9999, 4], [5, 5]] as const) {
    assert.equal(splitEvenly(amt, n).reduce((a, b) => a + b, 0), amt);
  }
});

test('toBaseMinor: курс и округление до копеек', () => {
  assert.equal(toBaseMinor(420.5, 1), 42050); // рубли 1:1
  assert.equal(toBaseMinor(58900, 0.000064), 377); // 58900 IDR → 3.77 USD → 377
  assert.equal(toBaseMinor(100, 1), 10000);
});

test('distributeAmong: суммы долей = исходной', () => {
  const m = distributeAmong(1000, ['A', 'B', 'C']);
  assert.equal([...m.values()].reduce((a, b) => a + b, 0), 1000);
  assert.deepEqual([...m.values()], [334, 333, 333]);
});

// ---------- одна сумма (single) ----------
test('single: Аня платит 30, делим на троих', () => {
  const e: Expense[] = [
    { id: 'e1', tripId: 't', kind: 'single', currency: 'USD', date: '2026-11-01', rate: 1, payerId: 'A', amount: 30, splitAmong: ['A', 'B', 'C'] },
  ];
  const s = settle('USD', members, e, []);
  assert.equal(s.totalSpentMinor, 3000);
  // Аня: +3000 заплатила − 1000 своя доля = +2000; Боря/Вера по −1000
  assert.deepEqual(bal(s), { A: 2000, B: -1000, C: -1000 });
  // минимум переводов: Боря→Аня 1000, Вера→Аня 1000
  assert.deepEqual(s.transfers, [
    { fromId: 'B', toId: 'A', amountMinor: 1000 },
    { fromId: 'C', toId: 'A', amountMinor: 1000 },
  ]);
});

test('single без splitAmong делится на всех участников поездки', () => {
  const e: Expense[] = [
    { id: 'e1', tripId: 't', kind: 'single', currency: 'USD', date: '2026-11-01', rate: 1, payerId: 'A', amount: 9 },
  ];
  const { shares, totalMinor } = expenseShares(e[0], ['A', 'B', 'C']);
  assert.equal(totalMinor, 900);
  assert.deepEqual([...shares.values()].reduce((a, b) => a + b, 0), 900);
});

// ---------- по позициям (itemized) ----------
test('itemized: позиции по владельцам + сервис поровну', () => {
  const e: Expense[] = [
    {
      id: 'e1', tripId: 't', kind: 'itemized', currency: 'RUB', date: '2026-11-01', rate: 1, payerId: 'A',
      items: [
        { name: 'Стейк', amount: 1800, ownerIds: ['B'] },
        { name: 'Салат', amount: 600, ownerIds: ['C'] },
      ],
      serviceCharge: 240, // делится поровну между участниками {B,C}
      tip: 0,
    },
  ];
  const s = settle('RUB', members, e, []);
  // Боря: 180000 (стейк) + 12000 (пол-сервиса) = 192000; Вера: 60000 + 12000 = 72000
  // Аня заплатила 264000, своей доли нет
  assert.equal(s.totalSpentMinor, 264000);
  assert.deepEqual(bal(s), { A: 264000, B: -192000, C: -72000 });
  assert.deepEqual(s.transfers, [
    { fromId: 'B', toId: 'A', amountMinor: 192000 },
    { fromId: 'C', toId: 'A', amountMinor: 72000 },
  ]);
});

test('itemized: общая позиция без владельца делится между участниками чека', () => {
  const e: Expense[] = [
    {
      id: 'e1', tripId: 't', kind: 'itemized', currency: 'USD', date: '2026-11-01', rate: 1, payerId: 'A',
      items: [
        { name: 'Пицца на всех', amount: 30, ownerIds: [] }, // общая
      ],
      participantIds: ['A', 'B', 'C'],
    },
  ];
  const { shares, totalMinor } = expenseShares(e[0], ['A', 'B', 'C']);
  assert.equal(totalMinor, 3000);
  assert.deepEqual(Object.fromEntries(shares), { A: 1000, B: 1000, C: 1000 });
});

// ---------- мультивалютность ----------
test('мультивалюта: траты в разных валютах сводятся в валюту поездки', () => {
  const e: Expense[] = [
    { id: 'e1', tripId: 't', kind: 'single', currency: 'USD', date: '2026-11-01', rate: 1, payerId: 'A', amount: 10, splitAmong: ['A', 'B'] },
    { id: 'e2', tripId: 't', kind: 'single', currency: 'IDR', date: '2026-11-02', rate: 0.000064, payerId: 'B', amount: 58900, splitAmong: ['A', 'B'] },
  ];
  const s = settle('USD', members.slice(0, 2), e, []);
  // e1: 1000 минор, пополам → по 500. e2: 377 минор, пополам → [189,188]
  // Аня: заплатила 1000 − 500(e1) − 189(e2) = +311 ; Боря: 377 − 500 − 188 = −311
  assert.equal(s.totalSpentMinor, 1377);
  const b = bal(s);
  assert.equal(b.A + b.B, 0); // балансы сходятся в ноль
  assert.equal(b.A, 311);
  assert.equal(b.B, -311);
});

// ---------- учёт уже сделанных переводов ----------
test('переводы уменьшают долг и не предлагаются повторно', () => {
  const e: Expense[] = [
    { id: 'e1', tripId: 't', kind: 'single', currency: 'USD', date: '2026-11-01', rate: 1, payerId: 'A', amount: 30, splitAmong: ['A', 'B', 'C'] },
  ];
  // Боря уже перевёл Ане 1000 (всю свою долю)
  const tr: Transfer[] = [{ id: 'x', tripId: 't', fromId: 'B', toId: 'A', amountMinor: 1000 }];
  const s = settle('USD', members, e, tr);
  assert.deepEqual(bal(s), { A: 1000, B: 0, C: -1000 });
  // остаётся только Вера→Аня 1000
  assert.deepEqual(s.transfers, [{ fromId: 'C', toId: 'A', amountMinor: 1000 }]);
});

// ---------- минимизация числа переводов ----------
test('minimizeTransfers: не больше N−1 перевода, балансы закрываются', () => {
  const balances: Balance[] = [
    { memberId: 'A', balanceMinor: 5000 },
    { memberId: 'B', balanceMinor: -2000 },
    { memberId: 'C', balanceMinor: -3000 },
  ];
  const tr = minimizeTransfers(balances);
  assert.ok(tr.length <= 2);
  // применяем переводы к балансам — всё должно обнулиться
  const after = new Map(balances.map((b) => [b.memberId, b.balanceMinor]));
  for (const t of tr) {
    after.set(t.fromId, (after.get(t.fromId) ?? 0) + t.amountMinor);
    after.set(t.toId, (after.get(t.toId) ?? 0) - t.amountMinor);
  }
  for (const v of after.values()) assert.equal(v, 0);
});

test('пустая поездка: нулевой расчёт', () => {
  const s = settle('USD', members, [], []);
  assert.equal(s.totalSpentMinor, 0);
  assert.deepEqual(s.transfers, []);
  assert.deepEqual(bal(s), { A: 0, B: 0, C: 0 });
});
