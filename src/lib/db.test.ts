import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync, mkdtempSync } from 'node:fs';
import { openDb } from './db.js';

function tmpFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'popolam-'));
  return join(dir, 'test.db');
}

test('база: трата переживает перезапуск, расчёт считается из базы', () => {
  const file = tmpFile();

  // 1-я сессия: создаём поездку, людей, трату
  let db = openDb(file);
  const trip = db.createTrip('Тбилиси', 'USD');
  const anya = db.addMember(trip.id, 'Аня');
  const borya = db.addMember(trip.id, 'Боря');
  db.addExpense(trip.id, {
    kind: 'single', currency: 'USD', date: '2026-11-01', rate: 1, payerId: anya.id,
    amount: 50, splitAmong: [anya.id, borya.id],
  });
  db.close();

  // 2-я сессия: заново открываем тот же файл
  db = openDb(file);
  const bundle = db.getTripBundle(trip.id);
  assert.ok(bundle);
  assert.equal(bundle!.trip.name, 'Тбилиси');
  assert.equal(bundle!.members.length, 2);
  assert.equal(bundle!.expenses.length, 1);
  // расчёт: Аня +2500, Боря −2500; перевод Боря→Аня 2500
  const bal = Object.fromEntries(bundle!.settlement.balances.map((b) => [b.memberId, b.balanceMinor]));
  assert.equal(bal[anya.id], 2500);
  assert.equal(bal[borya.id], -2500);
  assert.deepEqual(bundle!.settlement.transfers, [{ fromId: borya.id, toId: anya.id, amountMinor: 2500 }]);
  db.close();

  rmSync(file.replace(/test\.db$/, ''), { recursive: true, force: true });
});

test('база: itemized-трата и перевод сохраняются и учитываются', () => {
  const file = tmpFile();
  const db = openDb(file);
  const t = db.createTrip('Ужин', 'RUB');
  const a = db.addMember(t.id, 'A');
  const b = db.addMember(t.id, 'B');
  const c = db.addMember(t.id, 'C');
  db.addExpense(t.id, {
    kind: 'itemized', currency: 'RUB', date: '2026-11-02', rate: 1, payerId: a.id,
    items: [
      { name: 'Стейк', amount: 1800, ownerIds: [b.id] },
      { name: 'Салат', amount: 600, ownerIds: [c.id] },
    ],
    serviceCharge: 240, tip: 0,
  });
  // Боря отдал Ане часть
  db.addTransfer(t.id, b.id, a.id, 92000, true);

  const bundle = db.getTripBundle(t.id)!;
  assert.equal(bundle.expenses[0].kind, 'itemized');
  assert.equal(bundle.expenses[0].items!.length, 2);
  assert.equal(bundle.transfers.length, 1);
  assert.equal(bundle.transfers[0].done, true);
  // баланс Бори: −192000 + 92000 = −100000
  const bal = Object.fromEntries(bundle.settlement.balances.map((x) => [x.memberId, x.balanceMinor]));
  assert.equal(bal[b.id], -100000);
  db.close();
  rmSync(file.replace(/test\.db$/, ''), { recursive: true, force: true });
});
