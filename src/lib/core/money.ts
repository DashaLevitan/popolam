// Деньги: перевод в минорные единицы валюты поездки и честное деление на доли.
import { round2 } from '../receipt/numbers.js';

/**
 * Крупные единицы валюты траты → минорные единицы валюты поездки по курсу.
 * Пример: 420.50 RUB, курс 1 → 42050; 58900 IDR, курс 0.000064 → 377.
 * round2 убирает хвосты float до «копеек» до перевода в целые минорные единицы.
 */
export function toBaseMinor(amountLarge: number, rate: number): number {
  return Math.round(round2(amountLarge * rate) * 100);
}

/**
 * Поделить целую минорную сумму на n равных долей без потери копеек.
 * Остаток в 1 копейку раздаётся первым участникам по порядку —
 * сумма долей ТОЧНО равна исходной сумме.
 * Пример: splitEvenly(100, 3) → [34, 33, 33]; splitEvenly(1000, 3) → [334, 333, 333].
 */
export function splitEvenly(amountMinor: number, n: number): number[] {
  if (n <= 0) return [];
  const base = Math.trunc(amountMinor / n);
  const rem = amountMinor - base * n; // для положительных сумм это 0..n-1
  const out: number[] = new Array(n).fill(base);
  const add = rem >= 0 ? 1 : -1;
  for (let i = 0; i < Math.abs(rem); i++) out[i] += add;
  return out;
}

/** Раздать минорную сумму конкретным участникам (в порядке списка). */
export function distributeAmong(amountMinor: number, memberIds: string[]): Map<string, number> {
  const parts = splitEvenly(amountMinor, memberIds.length);
  const m = new Map<string, number>();
  memberIds.forEach((id, i) => m.set(id, (m.get(id) ?? 0) + parts[i]));
  return m;
}
