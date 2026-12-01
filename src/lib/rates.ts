// Авто-курс валют. Источник — бесплатный fawazahmed0/currency-api: фиат + крипта (USDT),
// исторические курсы по дате, без ключа. Работает из настоящей сети (Мак/хостинг).
// Если источник недоступен (нет сети / режется прокси) — бросаем ошибку, и фронт
// спокойно даёт ввести курс вручную.
const cache = new Map<string, number>();

function hosts(from: string, date: string): string[] {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : 'latest';
  return [
    `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${d}/v1/currencies/${from}.min.json`,
    `https://${d}.currency-api.pages.dev/v1/currencies/${from}.min.json`,
    `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/${from}.min.json`,
  ];
}

/** Курс: сколько единиц `to` за 1 единицу `from` на дату `date` (YYYY-MM-DD). */
export async function getRate(from: string, to: string, date: string): Promise<number> {
  from = from.toLowerCase();
  to = to.toLowerCase();
  if (from === to) return 1;
  const key = `${from}-${to}-${date}`;
  const hit = cache.get(key);
  if (hit != null) return hit;

  for (const url of hosts(from, date)) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
      if (!res.ok) continue;
      const data = (await res.json()) as Record<string, Record<string, number>>;
      const rate = data?.[from]?.[to];
      if (typeof rate === 'number' && rate > 0) {
        cache.set(key, rate);
        return rate;
      }
    } catch {
      // источник недоступен — пробуем следующий
    }
  }
  throw new Error(`Курс ${from.toUpperCase()} → ${to.toUpperCase()} не найден`);
}
