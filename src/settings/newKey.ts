import type { Database } from "../db/database.js";
import { kvGet, kvSet } from "../db/kv.js";
import type { SecretBox } from "../util/secretBox.js";

const DONE_KEY = "secrets.keyFrom";

/**
 * After the streamer started with a new key (desktop/appSecret.ts), what the old one encrypted can no longer be read:
 * the Kick sign-ins, the AI, voice and Discord keys. Those rows go aside, so StreamCamels starts signed out instead of
 * failing on them; a copy stays in kv (still encrypted), should the old key ever turn up. `keyFrom` says which new key:
 * each channel's database does this once per new key. Returns how many rows went aside.
 */
export function setAsideSealed(db: Database, box: SecretBox, keyFrom: string, now = Date.now()): number {
  if (kvGet(db, DONE_KEY) === keyFrom) return 0;
  const opens = (sealed: string) => {
    if (!sealed) return true;
    try {
      box.open(sealed);
      return true;
    } catch {
      return false;
    }
  };
  const tokens = (db.prepare("SELECT * FROM kick_tokens").all() as Array<{ account: string; access_token: string; refresh_token: string }>).filter((t) => !opens(t.access_token) || !opens(t.refresh_token));
  const secrets = (db.prepare("SELECT * FROM secrets").all() as Array<{ name: string; sealed: string }>).filter((s) => !opens(s.sealed));
  db.exec("BEGIN");
  try {
    if (tokens.length + secrets.length) kvSet(db, `secrets.old.${now}`, JSON.stringify({ tokens, secrets }), now);
    for (const t of tokens) db.prepare("DELETE FROM kick_tokens WHERE account = ?").run(t.account);
    for (const s of secrets) db.prepare("DELETE FROM secrets WHERE name = ?").run(s.name);
    kvSet(db, DONE_KEY, keyFrom, now);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return tokens.length + secrets.length;
}
