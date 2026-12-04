// Доменная модель приложения: поездка, участники, траты, переводы, расчёт.
// Деньги расчёта — в МИНОРНЫХ единицах валюты поездки (целые, напр. копейки/центы),
// чтобы не было ошибок округления. Суммы трат вводятся в КРУПНЫХ единицах валюты
// самой траты (напр. 58900 IDR, 420.50 RUB) и переводятся в минор поездки по курсу.

export type Currency = string; // ISO-код (RUB, IDR, USD…) или 'USDT'

export interface Trip {
  id: string;
  name: string;
  /** Валюта поездки — в неё сводится итог. По умолчанию USD, но изменяема. */
  baseCurrency: Currency;
  createdAt: string; // ISO-дата
}

export interface Member {
  id: string;
  tripId: string;
  name: string;
  /** Лёгкие реквизиты (СБП / банк / USDT-адрес) — одно поле, MVP. */
  paymentInfo?: string | null;
  /** Привязка к Telegram-аккаунту (если участник пришёл по ссылке/открыл в Telegram). */
  tgUserId?: string | null;
  tgUsername?: string | null;
}

export type ExpenseKind = 'single' | 'itemized';

export interface ExpenseItem {
  name: string;
  /** Сумма позиции в валюте траты, крупные единицы. */
  amount: number;
  /** Кто делит эту позицию. Пусто => делится между участниками чека. */
  ownerIds: string[];
}

export interface Expense {
  id: string;
  tripId: string;
  kind: ExpenseKind;
  title?: string | null;
  /** Валюта, в которой оплачена трата. */
  currency: Currency;
  /** Дата траты YYYY-MM-DD — по ней берётся курс. */
  date: string;
  /** Курс: сколько единиц валюты ПОЕЗДКИ за 1 единицу валюты ТРАТЫ. */
  rate: number;
  /** Кто заплатил (id участника). */
  payerId: string;

  // --- kind='single' (такси, перевод — делим целиком) ---
  /** Полная сумма в валюте траты. */
  amount?: number;
  /** Между кем делим. Пусто => все участники поездки. */
  splitAmong?: string[];

  // --- kind='itemized' (ресторан, доставка — делим по позициям) ---
  items?: ExpenseItem[];
  /** Сервисный сбор в валюте траты, делится поровну между участниками. */
  serviceCharge?: number;
  /** Чаевые в валюте траты, делятся поровну между участниками. */
  tip?: number;
  /**
   * Участники чека (для сервиса/чая и позиций без владельца).
   * Пусто => объединение владельцев всех позиций; если и там пусто => все участники поездки.
   */
  participantIds?: string[] | null;

  createdAt?: string;
}

export interface Transfer {
  id: string;
  tripId: string;
  fromId: string; // кто перевёл
  toId: string; // кому
  /** Сумма в минорных единицах валюты поездки. */
  amountMinor: number;
  /** Статус «перевёл / не перевёл» (для UI). В расчёте учитываются все переводы. */
  done?: boolean;
  createdAt?: string;
}

export interface Balance {
  memberId: string;
  /** >0: участнику должны; <0: должен он. В минорных единицах валюты поездки. */
  balanceMinor: number;
}

export interface SuggestedTransfer {
  fromId: string;
  toId: string;
  amountMinor: number;
}

export interface Settlement {
  baseCurrency: Currency;
  /** Сумма всех трат в валюте поездки (минор). */
  totalSpentMinor: number;
  /** Баланс каждого участника. */
  balances: Balance[];
  /** Минимальный набор переводов, чтобы всё закрыть (≤ N−1). */
  transfers: SuggestedTransfer[];
}
