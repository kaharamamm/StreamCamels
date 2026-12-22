/**
 * Editing a copy of something that can change underneath: the streamer types in a form while CamelBot, another tab or
 * another control on the same screen saves the same settings. What they changed stays theirs, field by field; everything
 * they did not touch follows what is saved, and only what they changed is sent.
 */

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (!isObject(a) || !isObject(b)) return false;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => same(a[k], b[k]));
}

/** `mine` was edited from `base`, and `now` is saved meanwhile: my changed fields over the saved ones. A list counts as one field. */
export function merge<T>(base: T, mine: T, now: T): T {
  if (same(base, mine)) return now;
  if (!isObject(base) || !isObject(mine) || !isObject(now)) return mine;
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(now), ...Object.keys(mine)])) {
    const v = merge(base[k], mine[k], now[k]);
    if (v !== undefined) out[k] = v;
  }
  return out as T;
}

/** The top-level fields that differ, as `mine` has them: what a save sends. */
export function changes<T extends object>(base: T, mine: T): Partial<T> {
  return Object.fromEntries(Object.entries(mine).filter(([k, v]) => !same((base as Record<string, unknown>)[k], v))) as Partial<T>;
}

export interface Draft<T> {
  /** What is saved, as far as this form knows. */
  base: T;
  /** The form. */
  mine: T;
}

/** The saved values changed: the form's untouched fields follow, the edited ones stay. */
export function follow<T>(d: Draft<T>, now: T): Draft<T> {
  if (same(d.base, now)) return d;
  return { base: now, mine: merge(d.base, d.mine, now) };
}

/** `sent` was saved (and came back as `now`, when the answer says so): only what was typed since is still unsaved. */
export function settle<T>(d: Draft<T>, sent: T, now: T = sent): Draft<T> {
  return { base: now, mine: merge(sent, d.mine, now) };
}
