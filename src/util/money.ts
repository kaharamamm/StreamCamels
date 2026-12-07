/**
 * Money in the King's own currency (settings: bot.currency; dollars by default, owner 6 Dec 2026). The choice is the
 * currencies the European Central Bank publishes daily rates for, so every one of them converts.
 */
export const CURRENCIES = ["USD", "EUR", "TRY", "GBP", "AUD", "BRL", "CAD", "CHF", "CNY", "CZK", "DKK", "HKD", "HUF", "IDR", "ILS", "INR", "ISK", "JPY", "KRW", "MXN", "MYR", "NOK", "NZD", "PHP", "PLN", "RON", "SEK", "SGD", "THB", "ZAR"] as const;
export type Currency = (typeof CURRENCIES)[number];

/** "TL" is how Turkish platforms often write the lira. */
export function currencyCode(currency: string): string {
  const cur = currency.trim().toUpperCase();
  return cur === "TL" ? "TRY" : cur;
}

/**
 * $5, ₺150, €2.50, ¥1,200: whole amounts without decimals. `locale` is the reader's (chat lines are Turkish:
 * "tr-TR"). An unknown code shows as "12 ABC".
 */
export function money(amount: number, currency: string, locale = "en-US"): string {
  const cur = currencyCode(currency);
  const whole = Math.abs(amount) >= 1000 || Math.abs(amount - Math.round(amount)) < 0.005;
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: cur,
      currencyDisplay: "narrowSymbol",
      ...(whole ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}),
    }).format(whole ? Math.round(amount) : amount);
  } catch {
    return `${amount.toLocaleString(locale, { maximumFractionDigits: 2 })} ${cur}`;
  }
}

/** A converted price rounded to two significant digits (₺50 → $1.2 → 1.2; $10 → ₺426 → 430). */
export function roundPrice(n: number): number {
  return n > 0 ? Number(n.toPrecision(2)) : 0;
}
