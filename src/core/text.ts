const FOLD: Record<string, string> = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u", â: "a", î: "i", û: "u" };

/**
 * Lower-cases with Turkish rules (İ→i, I→ı) and drops Turkish diacritics,
 * so "!YARDIM", "!yardım" and "!yardim" all match the same command.
 */
export function foldTr(text: string): string {
  return text
    .toLocaleLowerCase("tr-TR")
    .normalize("NFC")
    .replace(/[çğıöşüâîû]/g, (ch) => FOLD[ch] ?? ch)
    .replace(/̇/g, "");
}
