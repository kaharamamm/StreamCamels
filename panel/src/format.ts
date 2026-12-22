import { usableZone } from "./zones";

/** 1:35:12 */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

/** 21:14 or 21:14:31 in the streamer's time zone (the PC's when that one cannot be used, so a line never breaks its screen). */
export function timeOf(at: number, timeZone: string | undefined, seconds = false): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: usableZone(timeZone),
    hour: "2-digit",
    minute: "2-digit",
    ...(seconds ? { second: "2-digit" } : {}),
    hourCycle: "h23",
  }).format(at);
}

export function money(usd: number): string {
  if (usd === 0) return "$0.00";
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(2)}`;
}

/** 483k, 5.7M */
export function compact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(Math.round(n));
}

export function thousands(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

/** "3 s ago", "4 min ago", "2 h ago" */
export function ago(at: number | null, now: number): string {
  if (!at) return "never";
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} d ago`;
}

export function modelName(id: string): string {
  const m = /^claude-(opus|sonnet|haiku|fable)-(\d+)-(\d+)$/.exec(id);
  if (m) return `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}.${m[3]}`;
  return id.replace(/^claude-/, "");
}

/**
 * Money in the King's currency (settings bot.currency, dollars by default): $5, ₺150, €2.50; whole amounts without
 * decimals. `compact` gives chart labels ($1.2K).
 */
export function cash(amount: number, currency = "USD", compact = false): string {
  const whole = compact || Math.abs(amount) >= 1000 || Math.abs(amount - Math.round(amount)) < 0.005;
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
      ...(compact ? { notation: "compact", maximumFractionDigits: 1 } : whole ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}),
    }).format(whole && !compact ? Math.round(amount) : amount);
  } catch {
    return `${Math.round(amount).toLocaleString("en-US")} ${currency}`;
  }
}

/** The currency's sign for a field label: $, ₺, €, or the code when it has none (CHF). */
export function currencySign(currency = "USD"): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay: "narrowSymbol" }).formatToParts(0).find((p) => p.type === "currency")?.value ?? currency;
  } catch {
    return currency;
  }
}

/** The currencies money can show in (the European Central Bank's daily rates), with their names. */
export const CURRENCIES = ["USD", "EUR", "TRY", "GBP", "AUD", "BRL", "CAD", "CHF", "CNY", "CZK", "DKK", "HKD", "HUF", "IDR", "ILS", "INR", "ISK", "JPY", "KRW", "MXN", "MYR", "NOK", "NZD", "PHP", "PLN", "RON", "SEK", "SGD", "THB", "ZAR"];
export function currencyName(code: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "currency" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Chat languages offered in Settings: Turkish and English are written by hand, the others translated by the AI once. */
export const HAND_WRITTEN = ["en", "tr"];
export const CHAT_LANGUAGES = [
  ...HAND_WRITTEN,
  ...["ar", "az", "bg", "bn", "cs", "da", "de", "el", "es", "fa", "fi", "fil", "fr", "he", "hi", "hr", "hu", "id", "it", "ja", "ka", "kk", "ko", "lt", "ms", "nl", "no", "pl", "pt", "pt-BR", "ro", "ru", "sk", "sr", "sv", "th", "uk", "ur", "uz", "vi", "zh-Hans", "zh-Hant"],
];
/** A language by its English name and its own ("de" → "German · Deutsch"). */
export function languageLabel(code: string): string {
  const name = (inLang: string) => {
    try {
      return new Intl.DisplayNames([inLang], { type: "language" }).of(code) ?? code;
    } catch {
      return code;
    }
  };
  const en = name("en");
  const own = name(code);
  return own && own.toLocaleLowerCase(code) !== en.toLocaleLowerCase("en") ? `${en} · ${own}` : en;
}

/** A built-in command as the chat knows it: its Turkish name in a Turkish chat, else its English one. */
export function chatCommand(language: string | undefined, tr: string, en: string): string {
  return `!${language === "tr" ? tr : en}`;
}
