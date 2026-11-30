// Движок расчёта: из трат и переводов считает баланс каждого и минимальный
// набор переводов «кто кому сколько». Чистая логика — не знает про базу и экран.
import type {
  Member,
  Expense,
  Transfer,
  Balance,
  SuggestedTransfer,
  Settlement,
} from './types.js';
import { toBaseMinor, distributeAmong } from './money.js';

/** Уникализировать список id, сохранив порядок. */
function uniq(ids: string[]): string[] {
  return [...new Set(ids)];
}

/**
 * Разложить одну трату по участникам в минорных единицах валюты поездки.
 * Возвращает, сколько должен каждый участник (shares) и общую сумму траты (totalMinor).
 * Сумма shares ТОЧНО равна totalMinor.
 */
export function expenseShares(
  expense: Expense,
  allMemberIds: string[],
): { totalMinor: number; shares: Map<string, number> } {
  const shares = new Map<string, number>();
  const add = (id: string, minor: number) => shares.set(id, (shares.get(id) ?? 0) + minor);
  const rate = expense.rate;

  if (expense.kind === 'single') {
    const among = uniq(
      expense.splitAmong && expense.splitAmong.length ? expense.splitAmong : allMemberIds,
    );
    const totalMinor = toBaseMinor(expense.amount ?? 0, rate);
    for (const [id, minor] of distributeAmong(totalMinor, among)) add(id, minor);
    return { totalMinor, shares };
  }

  // kind === 'itemized'
  const items = expense.items ?? [];
  // Участники чека: явные → объединение владельцев позиций → все участники поездки.
  const ownersUnion = uniq(items.flatMap((it) => it.ownerIds));
  const participants = uniq(
    expense.participantIds && expense.participantIds.length
      ? expense.participantIds
      : ownersUnion.length
        ? ownersUnion
        : allMemberIds,
  );

  let totalMinor = 0;

  // Позиции: каждая делится между своими владельцами (или между участниками, если владельцев нет).
  for (const it of items) {
    const itemMinor = toBaseMinor(it.amount, rate);
    totalMinor += itemMinor;
    const owners = uniq(it.ownerIds.length ? it.ownerIds : participants);
    for (const [id, minor] of distributeAmong(itemMinor, owners)) add(id, minor);
  }

  // Сервисный сбор и чаевые — поровну между участниками чека.
  for (const extra of [expense.serviceCharge ?? 0, expense.tip ?? 0]) {
    if (!extra) continue;
    const extraMinor = toBaseMinor(extra, rate);
    totalMinor += extraMinor;
    for (const [id, minor] of distributeAmong(extraMinor, participants)) add(id, minor);
  }

  return { totalMinor, shares };
}

/** Баланс каждого участника: заплатил − своя доля + отправил переводов − получил. */
export function computeBalances(
  members: Member[],
  expenses: Expense[],
  transfers: Transfer[],
): { balances: Balance[]; totalSpentMinor: number } {
  const allIds = members.map((m) => m.id);
  const bal = new Map<string, number>(allIds.map((id) => [id, 0]));
  const addBal = (id: string, minor: number) => {
    if (bal.has(id)) bal.set(id, (bal.get(id) ?? 0) + minor);
  };

  let totalSpentMinor = 0;
  for (const e of expenses) {
    const { totalMinor, shares } = expenseShares(e, allIds);
    totalSpentMinor += totalMinor;
    addBal(e.payerId, totalMinor); // плательщику должны полную сумму
    for (const [id, minor] of shares) addBal(id, -minor); // каждый должен свою долю
  }

  for (const t of transfers) {
    addBal(t.fromId, t.amountMinor); // отправитель закрыл часть долга
    addBal(t.toId, -t.amountMinor);
  }

  const balances: Balance[] = allIds.map((id) => ({ memberId: id, balanceMinor: bal.get(id) ?? 0 }));
  return { balances, totalSpentMinor };
}

/**
 * Минимальный набор переводов, чтобы обнулить все балансы (жадный алгоритм).
 * Крупнейший должник платит крупнейшему кредитору. Переводов не больше N−1.
 */
export function minimizeTransfers(balances: Balance[]): SuggestedTransfer[] {
  const creditors = balances
    .filter((b) => b.balanceMinor > 0)
    .map((b) => ({ id: b.memberId, amt: b.balanceMinor }))
    .sort((a, b) => b.amt - a.amt);
  const debtors = balances
    .filter((b) => b.balanceMinor < 0)
    .map((b) => ({ id: b.memberId, amt: -b.balanceMinor }))
    .sort((a, b) => b.amt - a.amt);

  const res: SuggestedTransfer[] = [];
  let i = 0;
  let j = 0;
  while (i < creditors.length && j < debtors.length) {
    const c = creditors[i];
    const d = debtors[j];
    const pay = Math.min(c.amt, d.amt);
    if (pay > 0) res.push({ fromId: d.id, toId: c.id, amountMinor: pay });
    c.amt -= pay;
    d.amt -= pay;
    if (c.amt === 0) i++;
    if (d.amt === 0) j++;
  }
  return res;
}

/** Полный расчёт по поездке. */
export function settle(
  baseCurrency: string,
  members: Member[],
  expenses: Expense[],
  transfers: Transfer[],
): Settlement {
  const { balances, totalSpentMinor } = computeBalances(members, expenses, transfers);
  return {
    baseCurrency,
    totalSpentMinor,
    balances,
    transfers: minimizeTransfers(balances),
  };
}
