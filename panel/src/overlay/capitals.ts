/**
 * Which language a text drawn in capitals should follow. The overlay pages take the chat language, so on a Turkish
 * stream CSS capitals turn every i into a dotted İ: right for Turkish words, wrong for an English design word
 * ("THANKS FOR WATCHİNG"), a song title or the channel's web address ("KİCK.COM/..."). On a Turkish stream a text
 * keeps Turkish capitals only when it has a letter only Turkish uses; anything else gets plain English capitals.
 */
export function capsLang(text: string, chatLang: string | undefined): string | undefined {
  if (!chatLang?.toLowerCase().startsWith("tr")) return chatLang;
  return /[çğıöşüÇĞİÖŞÜ]/.test(text) ? chatLang : "en";
}

