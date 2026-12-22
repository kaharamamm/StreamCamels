import { foldTr } from "../core/text.js";
import { chatLang } from "../i18n/i18n.js";

/**
 * Which language a line is in, Turkish or English, so CamelBot reads it with that side of its voice (owner, 3 Dec
 * 2026: every voice has a Turkish and an English side, picked by the message). Turkish letters and common Turkish
 * words against common English words; the chat language when it cannot tell ("Done, boss!" has neither).
 */

/** Common Turkish words, without Turkish letters (compared after folding, so "değil" and "degil" both count). */
const TR_WORDS = new Set(
  (
    "ve bir bu su o da de ne mi mu ben sen biz siz onlar cok icin ile gibi var yok degil ama fakat simdi artik hadi " +
    "kervan selam selamlar merhaba tesekkurler tesekkur sagol sagolun abi abla kanka nasil nasilsin neden niye evet hayir " +
    "tamam iyi kotu guzel oyun oyna oynuyor kral olsun oldu olur misin musun miyim yapma yap bak bence belki hic hep " +
    "daha en sonra once bugun yarin dun aga lan valla vallahi insallah mashallah masallah helal harika super efsane " +
    "kazandik kaybettik geldi gitti git gel gelsin ol bana sana ona beni seni onu bizi sizi kim nerede hangi kac"
  ).split(" "),
);

/** Common English words (compared as written, so a Turkish "iş" is never the English "is"). */
const EN_WORDS = new Set(
  (
    "the and you your is are was were i i'm im me my to of in it it's that this what with for have has had not don't " +
    "dont can can't will would should just so be been how why who where when yes please thanks thank hello hey good " +
    "nice great love game play playing he she they we our us there their here today tonight let's lets come go going " +
    "do does did got get very really all about from but or if then than more no"
  ).split(" "),
);

const TR_LETTERS = /[çğıöşüÇĞİÖŞÜ]/;

export type SpokenLanguage = "tr" | "en";

export function spokenLanguage(text: string): SpokenLanguage {
  const raw = text.toLocaleLowerCase("en").match(/[\p{L}']+/gu) ?? [];
  let tr = TR_LETTERS.test(text) ? 2 : 0;
  let en = 0;
  for (const w of raw) {
    if (EN_WORDS.has(w)) en++;
    else if (TR_WORDS.has(foldTr(w))) tr++;
  }
  if (en !== tr) return en > tr ? "en" : "tr";
  return chatLang() === "tr" ? "tr" : "en";
}
