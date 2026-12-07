/**
 * The streamer's pronouns for CamelBot's character (owner, 7 Dec 2026: he or she, no other choice). The prompts are
 * written for "he" and "the King"; for "she" they are turned into "she" and "the Queen". Only text CamelBot's own
 * code writes goes through this, never what viewers or the streamer typed.
 */
export type Pronoun = "he" | "she";

const SHE: Array<[RegExp, string]> = [
  [/\bhimself\b/g, "herself"],
  [/\bHimself\b/g, "Herself"],
  [/\bhim\b/g, "her"],
  [/\bhis\b/g, "her"],
  [/\bHis\b/g, "Her"],
  [/\bhe\b/g, "she"],
  [/\bHe\b/g, "She"],
  [/\bKing\b/g, "Queen"],
  [/\bking\b(?!")/g, "queen"],
];

export function forPronoun(text: string, pronoun: Pronoun | undefined): string {
  if (pronoun !== "she") return text;
  return SHE.reduce((s, [re, to]) => s.replace(re, to), text);
}
