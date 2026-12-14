/**
 * Turning a key press into a global shortcut key (an Electron accelerator, src/settings/settings.ts SHORTCUT_KEY) and
 * back into words for the key boxes. No imports, so the server's tests can load it.
 */

export interface KeyPress {
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

/** null: keep waiting (only a modifier so far); key: the accelerator; problem: why this key can't be a shortcut. */
export type KeyResult = null | { key: string } | { problem: string };

const NUMPAD: Record<string, string> = { NumpadAdd: "numadd", NumpadSubtract: "numsub", NumpadMultiply: "nummult", NumpadDivide: "numdiv", NumpadDecimal: "numdec" };
const MEDIA: Record<string, string> = {
  MediaPlayPause: "MediaPlayPause",
  MediaTrackNext: "MediaNextTrack",
  MediaTrackPrevious: "MediaPreviousTrack",
  MediaStop: "MediaStop",
  AudioVolumeUp: "VolumeUp",
  AudioVolumeDown: "VolumeDown",
  AudioVolumeMute: "VolumeMute",
};
/** Keys that type or move the cursor: on their own they would stop working in every program. */
const NEEDS_MODIFIER: Record<string, string> = {
  Space: "Space",
  Tab: "Tab",
  Enter: "Return",
  Backspace: "Backspace",
  Delete: "Delete",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backslash: "\\",
  Backquote: "`",
};
const MODIFIER_CODES = /^(Control|Alt|Shift|Meta|OS)(Left|Right)?$/;

export function keyFromPress(e: KeyPress): KeyResult {
  if (MODIFIER_CODES.test(e.code)) return null;
  const mods = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Super"].filter(Boolean) as string[];
  const withKey = (k: string) => ({ key: [...mods, k].join("+") });
  // A real modifier (not Shift, which only makes a capital letter or a symbol).
  const held = e.ctrlKey || e.altKey || e.metaKey;
  let m: RegExpMatchArray | null;
  if ((m = /^F([1-9]|1\d|2[0-4])$/.exec(e.code))) return withKey(`F${m[1]}`);
  if ((m = /^Numpad(\d)$/.exec(e.code))) return withKey(`num${m[1]}`);
  if (NUMPAD[e.code]) return withKey(NUMPAD[e.code]!);
  if (MEDIA[e.code]) return withKey(MEDIA[e.code]!);
  if (e.code === "Insert") return withKey("Insert");
  if (e.code === "NumpadEnter") return { problem: "Numpad Enter can't be told apart from Enter. Pick another key." };
  const typing = (m = /^Key([A-Z])$/.exec(e.code)) ? m[1]! : (m = /^Digit(\d)$/.exec(e.code)) ? m[1]! : NEEDS_MODIFIER[e.code];
  if (!typing) return { problem: "This key can't be a shortcut. Try F13–F24, a numpad key, or Ctrl or Alt with a key." };
  if (!held) return { problem: "Hold Ctrl or Alt with this key: on its own it would stop typing it in every program." };
  return withKey(typing);
}

const WORDS: Record<string, string> = {
  Super: "Win",
  numadd: "Num +",
  numsub: "Num −",
  nummult: "Num *",
  numdiv: "Num /",
  numdec: "Num .",
  MediaPlayPause: "Play/Pause",
  MediaNextTrack: "Next track",
  MediaPreviousTrack: "Previous track",
  MediaStop: "Stop media",
  VolumeUp: "Volume up",
  VolumeDown: "Volume down",
  VolumeMute: "Mute key",
  Return: "Enter",
  Up: "↑",
  Down: "↓",
  Left: "←",
  Right: "→",
};

/** The key boxes for a shortcut key: "Ctrl+Alt+num1" → ["Ctrl", "Alt", "Num 1"]. */
export function keyParts(key: string): string[] {
  if (!key) return [];
  const parts = key.endsWith("++") ? [...key.slice(0, -2).split("+"), "+"] : key.split("+");
  return parts.map((p) => WORDS[p] ?? (/^num\d$/.test(p) ? `Num ${p.slice(3)}` : p));
}

/** The same key written two ways (num1 and Num1) counts once. */
export function sameKey(a: string, b: string): boolean {
  return Boolean(a) && a.toLowerCase() === b.toLowerCase();
}
