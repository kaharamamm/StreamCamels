import { useCallback, useEffect, useState } from "react";
import { follow, same, settle, type Draft } from "./draft";
import { useUnsaved } from "./unsaved";

/**
 * A form over saved values that can change while it is open (panel/src/draft.ts). `saved` may be a new object every
 * time; only its values count. Leaving the screen with changes in it asks first (panel/src/unsaved.tsx).
 */
export function useEdited<T>(saved: T) {
  const [d, setD] = useState<Draft<T>>({ base: saved, mine: saved });
  useEffect(() => setD((x) => follow(x, saved)), [saved]);
  const dirty = !same(d.base, d.mine);
  useUnsaved(dirty);
  const set = useCallback((next: T | ((mine: T) => T)) => setD((x) => ({ ...x, mine: typeof next === "function" ? (next as (mine: T) => T)(x.mine) : next })), []);
  /** What `sent` holds is saved now; `now` is what the server kept, when it says. */
  const saveDone = useCallback((sent: T, now?: T) => setD((x) => settle(x, sent, now)), []);
  const undo = useCallback(() => setD((x) => ({ ...x, mine: x.base })), []);
  return { draft: d.mine, base: d.base, dirty, set, saveDone, undo };
}
