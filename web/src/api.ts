// Тонкий клиент к серверному API. Фронт не знает про базу — только HTTP+JSON.
import type { Trip, Member, Expense, Transfer, Settlement } from '../../src/lib/core/types';
import { tgInitData } from './tg';

export type { Trip, Member, Expense, Transfer, Settlement };

export interface TripProgress {
  grossOwedMinor: number;
  remainingOwedMinor: number;
}

export interface TripBundle {
  trip: Trip;
  members: Member[];
  expenses: Expense[];
  transfers: Transfer[];
  settlement: Settlement;
  progress: TripProgress;
}

async function j<T>(r: Response): Promise<T> {
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data as { error?: string }).error ?? `Ошибка сервера (${r.status})`);
  return data as T;
}

// Заголовки каждого запроса: JSON + подписанные данные Telegram (если открыто в Telegram).
// Вне Telegram initData пустой — заголовок не добавляем, сервер работает как обычно.
function headers(json = true): Record<string, string> {
  const h: Record<string, string> = {};
  if (json) h['content-type'] = 'application/json';
  const init = tgInitData();
  if (init) h['x-telegram-init-data'] = init;
  return h;
}
const get = <T>(url: string) => fetch(url, { headers: headers(false) }).then(j<T>);
const del = <T>(url: string) => fetch(url, { method: 'DELETE', headers: headers(false) }).then(j<T>);
const post = <T>(url: string, body: unknown) =>
  fetch(url, { method: 'POST', headers: headers(), body: JSON.stringify(body) }).then(j<T>);
const patch = <T>(url: string, body: unknown) =>
  fetch(url, { method: 'PATCH', headers: headers(), body: JSON.stringify(body) }).then(j<T>);

export const api = {
  createTrip: (name: string, baseCurrency: string) =>
    post<Trip>('/api/trips', { name, baseCurrency }),

  listTrips: () => get<Trip[]>('/api/trips'),

  getTrip: (id: string) => get<TripBundle>(`/api/trips/${id}`),

  /** Авто-курс: сколько `to` за 1 `from` на дату. Бросает, если источник недоступен. */
  getRate: (from: string, to: string, date: string) =>
    get<{ rate: number }>(`/api/rate?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&date=${date}`)
      .then((r) => r.rate),

  setBaseCurrency: (tripId: string, baseCurrency: string) =>
    patch<{ ok: true }>(`/api/trips/${tripId}`, { baseCurrency }),

  addMember: (tripId: string, name: string) =>
    post<Member>(`/api/trips/${tripId}/members`, { name }),

  /** Вступить в поездку как Telegram-пользователь (идемпотентно). Нужен запуск в Telegram. */
  joinTrip: (tripId: string) =>
    post<{ member: Member; me: string }>(`/api/trips/${tripId}/join`, {}),

  addExpense: (tripId: string, expense: Omit<Expense, 'id' | 'tripId' | 'createdAt'>) =>
    post<Expense>(`/api/trips/${tripId}/expenses`, expense),

  deleteExpense: (id: string) => del<{ ok: true }>(`/api/expenses/${id}`),

  addTransfer: (tripId: string, fromId: string, toId: string, amountMinor: number, done = false) =>
    post<Transfer>(`/api/trips/${tripId}/transfers`, { fromId, toId, amountMinor, done }),

  deleteTransfer: (id: string) => del<{ ok: true }>(`/api/transfers/${id}`),

  // Распознавание чека: отправляем фото как multipart, получаем позиции + флаги сверки.
  recognize: (files: File[]) => {
    const fd = new FormData();
    for (const f of files) fd.append('image', f);
    // content-type не ставим — его с boundary выставит сам FormData; initData прокидываем.
    return fetch('/api/recognize', { method: 'POST', headers: headers(false), body: fd }).then(j<RecognizedReceipt>);
  },
};

// Форма ответа распознавания (чтобы не тащить весь модуль receipt во фронт).
export interface RecognizedItem {
  name: string;
  amount: number;
  quantity: number;
  ownerIds: string[];
}
export interface RecognizedReceipt {
  kind: 'single' | 'itemized';
  currency: string | null;
  currencyGuessed: boolean;
  date: string | null;
  items: RecognizedItem[];
  total: number | null;
  serviceCharge: number;
  tip: number;
  needsReview: boolean;
  reviewReasons: string[];
}

// --- форматирование денег для экрана ---
export function formatMinor(minor: number, currency: string): string {
  const major = minor / 100;
  try {
    return new Intl.NumberFormat('ru-RU', { style: 'currency', currency }).format(major);
  } catch {
    return `${major.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
  }
}
export function formatLarge(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('ru-RU', { style: 'currency', currency }).format(amount);
  } catch {
    return `${amount.toLocaleString('ru-RU')} ${currency}`;
  }
}
