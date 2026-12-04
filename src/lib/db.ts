// Хранилище (SQLite через better-sqlite3). Весь доступ к базе — только здесь,
// чтобы переезд на Postgres был локальным. Снаружи — доменные объекты из core/types.
import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import type { Trip, Member, Expense, Transfer, Settlement } from './core/types.js';
import { settle } from './core/settle.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS trips (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  base_currency TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS members (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL,
  name TEXT NOT NULL,
  payment_info TEXT
);
CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT,
  currency TEXT NOT NULL,
  date TEXT NOT NULL,
  rate REAL NOT NULL,
  payer_id TEXT NOT NULL,
  amount REAL,
  split_among TEXT,
  items TEXT,
  service_charge REAL,
  tip REAL,
  participant_ids TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS transfers (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL,
  from_id TEXT NOT NULL,
  to_id TEXT NOT NULL,
  amount_minor INTEGER NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_members_trip ON members(trip_id);
CREATE INDEX IF NOT EXISTS idx_expenses_trip ON expenses(trip_id);
CREATE INDEX IF NOT EXISTS idx_transfers_trip ON transfers(trip_id);
`;

type Row = Record<string, unknown>;
const jparse = <T>(s: unknown, fallback: T): T =>
  typeof s === 'string' && s ? (JSON.parse(s) as T) : fallback;

function rowToExpense(r: Row): Expense {
  return {
    id: r.id as string,
    tripId: r.trip_id as string,
    kind: r.kind as Expense['kind'],
    title: (r.title as string) ?? null,
    currency: r.currency as string,
    date: r.date as string,
    rate: r.rate as number,
    payerId: r.payer_id as string,
    amount: (r.amount as number) ?? undefined,
    splitAmong: jparse<string[] | undefined>(r.split_among, undefined),
    items: jparse<Expense['items']>(r.items, undefined),
    serviceCharge: (r.service_charge as number) ?? undefined,
    tip: (r.tip as number) ?? undefined,
    participantIds: jparse<string[] | null>(r.participant_ids, null),
    createdAt: r.created_at as string,
  };
}

function rowToTransfer(r: Row): Transfer {
  return {
    id: r.id as string,
    tripId: r.trip_id as string,
    fromId: r.from_id as string,
    toId: r.to_id as string,
    amountMinor: r.amount_minor as number,
    done: !!(r.done as number),
    createdAt: r.created_at as string,
  };
}

export interface TripProgress {
  /** Сколько всего было должно (до переводов), в минорных единицах. */
  grossOwedMinor: number;
  /** Сколько осталось закрыть сейчас. */
  remainingOwedMinor: number;
}

export interface TripBundle {
  trip: Trip;
  members: Member[];
  expenses: Expense[];
  transfers: Transfer[];
  settlement: Settlement;
  /** Прогресс погашения долгов (для полоски «погашено X%»). */
  progress: TripProgress;
}

export function openDb(file = 'popolam.db') {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);

  // Лёгкие миграции: доливаем новые колонки, если база создана старой версией.
  const ensureColumn = (table: string, col: string, decl: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${decl}`);
  };
  ensureColumn('members', 'tg_user_id', 'TEXT');
  ensureColumn('members', 'tg_username', 'TEXT');

  const nowIso = () => new Date().toISOString();

  return {
    raw: db,
    close: () => db.close(),

    // --- поездки ---
    createTrip(name: string, baseCurrency = 'USD'): Trip {
      const trip: Trip = { id: randomUUID(), name, baseCurrency, createdAt: nowIso() };
      db.prepare('INSERT INTO trips (id,name,base_currency,created_at) VALUES (?,?,?,?)').run(
        trip.id, trip.name, trip.baseCurrency, trip.createdAt,
      );
      return trip;
    },

    getTrip(id: string): Trip | null {
      const r = db.prepare('SELECT * FROM trips WHERE id=?').get(id) as Row | undefined;
      if (!r) return null;
      return { id: r.id as string, name: r.name as string, baseCurrency: r.base_currency as string, createdAt: r.created_at as string };
    },

    listTrips(): Trip[] {
      return (db.prepare('SELECT * FROM trips ORDER BY created_at DESC').all() as Row[]).map((r) => ({
        id: r.id as string, name: r.name as string, baseCurrency: r.base_currency as string, createdAt: r.created_at as string,
      }));
    },

    setBaseCurrency(tripId: string, baseCurrency: string): void {
      db.prepare('UPDATE trips SET base_currency=? WHERE id=?').run(baseCurrency, tripId);
    },

    // --- участники ---
    addMember(
      tripId: string,
      name: string,
      paymentInfo: string | null = null,
      tgUserId: string | null = null,
      tgUsername: string | null = null,
    ): Member {
      const m: Member = { id: randomUUID(), tripId, name, paymentInfo, tgUserId, tgUsername };
      db.prepare('INSERT INTO members (id,trip_id,name,payment_info,tg_user_id,tg_username) VALUES (?,?,?,?,?,?)').run(
        m.id, m.tripId, m.name, m.paymentInfo, m.tgUserId, m.tgUsername,
      );
      return m;
    },

    listMembers(tripId: string): Member[] {
      return (db.prepare('SELECT * FROM members WHERE trip_id=? ORDER BY rowid').all(tripId) as Row[]).map((r) => ({
        id: r.id as string, tripId: r.trip_id as string, name: r.name as string, paymentInfo: (r.payment_info as string) ?? null,
        tgUserId: (r.tg_user_id as string) ?? null, tgUsername: (r.tg_username as string) ?? null,
      }));
    },

    findMemberByTg(tripId: string, tgUserId: string): Member | null {
      const r = db.prepare('SELECT * FROM members WHERE trip_id=? AND tg_user_id=?').get(tripId, tgUserId) as Row | undefined;
      if (!r) return null;
      return {
        id: r.id as string, tripId: r.trip_id as string, name: r.name as string, paymentInfo: (r.payment_info as string) ?? null,
        tgUserId: (r.tg_user_id as string) ?? null, tgUsername: (r.tg_username as string) ?? null,
      };
    },

    /** Убедиться, что для этого Telegram-пользователя есть участник в поездке (идемпотентно). */
    ensureTelegramMember(
      tripId: string,
      tg: { id: string | number; first_name?: string; last_name?: string; username?: string },
    ): Member {
      const tgId = String(tg.id);
      const existing = this.findMemberByTg(tripId, tgId);
      if (existing) {
        // Освежаем имя/username, если в Telegram поменялись.
        const name = [tg.first_name, tg.last_name].filter(Boolean).join(' ') || tg.username || existing.name;
        if (name !== existing.name || (tg.username ?? null) !== existing.tgUsername) {
          db.prepare('UPDATE members SET name=?, tg_username=? WHERE id=?').run(name, tg.username ?? null, existing.id);
          return { ...existing, name, tgUsername: tg.username ?? null };
        }
        return existing;
      }
      const name = [tg.first_name, tg.last_name].filter(Boolean).join(' ') || tg.username || 'Без имени';
      return this.addMember(tripId, name, null, tgId, tg.username ?? null);
    },

    // --- траты ---
    addExpense(tripId: string, e: Omit<Expense, 'id' | 'tripId' | 'createdAt'>): Expense {
      const exp: Expense = { ...e, id: randomUUID(), tripId, createdAt: nowIso() };
      db.prepare(`INSERT INTO expenses
        (id,trip_id,kind,title,currency,date,rate,payer_id,amount,split_among,items,service_charge,tip,participant_ids,created_at)
        VALUES (@id,@trip_id,@kind,@title,@currency,@date,@rate,@payer_id,@amount,@split_among,@items,@service_charge,@tip,@participant_ids,@created_at)`).run({
        id: exp.id, trip_id: exp.tripId, kind: exp.kind, title: exp.title ?? null,
        currency: exp.currency, date: exp.date, rate: exp.rate, payer_id: exp.payerId,
        amount: exp.amount ?? null,
        split_among: exp.splitAmong ? JSON.stringify(exp.splitAmong) : null,
        items: exp.items ? JSON.stringify(exp.items) : null,
        service_charge: exp.serviceCharge ?? null, tip: exp.tip ?? null,
        participant_ids: exp.participantIds ? JSON.stringify(exp.participantIds) : null,
        created_at: exp.createdAt,
      });
      return exp;
    },

    deleteExpense(id: string): void {
      db.prepare('DELETE FROM expenses WHERE id=?').run(id);
    },

    listExpenses(tripId: string): Expense[] {
      return (db.prepare('SELECT * FROM expenses WHERE trip_id=? ORDER BY date, rowid').all(tripId) as Row[]).map(rowToExpense);
    },

    // --- переводы ---
    addTransfer(tripId: string, fromId: string, toId: string, amountMinor: number, done = false): Transfer {
      const t: Transfer = { id: randomUUID(), tripId, fromId, toId, amountMinor, done, createdAt: nowIso() };
      db.prepare('INSERT INTO transfers (id,trip_id,from_id,to_id,amount_minor,done,created_at) VALUES (?,?,?,?,?,?,?)').run(
        t.id, t.tripId, t.fromId, t.toId, t.amountMinor, t.done ? 1 : 0, t.createdAt,
      );
      return t;
    },

    setTransferDone(id: string, done: boolean): void {
      db.prepare('UPDATE transfers SET done=? WHERE id=?').run(done ? 1 : 0, id);
    },

    deleteTransfer(id: string): void {
      db.prepare('DELETE FROM transfers WHERE id=?').run(id);
    },

    listTransfers(tripId: string): Transfer[] {
      return (db.prepare('SELECT * FROM transfers WHERE trip_id=? ORDER BY rowid').all(tripId) as Row[]).map(rowToTransfer);
    },

    // --- всё по поездке + расчёт ---
    getTripBundle(tripId: string): TripBundle | null {
      const trip = this.getTrip(tripId);
      if (!trip) return null;
      const members = this.listMembers(tripId);
      const expenses = this.listExpenses(tripId);
      const transfers = this.listTransfers(tripId);
      const settlement = settle(trip.baseCurrency, members, expenses, transfers);

      // Прогресс погашения: сколько было должно до переводов vs сколько осталось.
      const sumPositive = (bals: { balanceMinor: number }[]) =>
        bals.reduce((s, b) => s + (b.balanceMinor > 0 ? b.balanceMinor : 0), 0);
      const gross = settle(trip.baseCurrency, members, expenses, []);
      const progress: TripProgress = {
        grossOwedMinor: sumPositive(gross.balances),
        remainingOwedMinor: sumPositive(settlement.balances),
      };

      return { trip, members, expenses, transfers, settlement, progress };
    },
  };
}

export type Db = ReturnType<typeof openDb>;
