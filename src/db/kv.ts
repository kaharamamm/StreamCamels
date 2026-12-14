import type { Database } from "./database.js";

/** A small value kept in the kv table (state that must outlive a restart); null when there is none. */
export function kvGet(db: Database, key: string): string | null {
  const row = db.prepare("SELECT value FROM kv WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

/** Saves a value in the kv table; null removes it. */
export function kvSet(db: Database, key: string, value: string | null, now = Date.now()): void {
  if (value === null) db.prepare("DELETE FROM kv WHERE key = ?").run(key);
  else
    db.prepare("INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(key, value, now);
}
