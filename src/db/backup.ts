import { mkdirSync, readdirSync, renameSync, rmSync, statfsSync, statSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

/** Copies kept per database, besides the newest one from before the last change of the tables; the oldest go first. */
const KEEP_BACKUPS = 3;

export interface BackupLog {
  info(data: object, message: string): void;
  warn(data: object, message: string): void;
}

/** "backups/camelbot-v20-20261222-141503.db" beside the database: the schema it holds, and when it was made. */
function backupName(file: string, version: number, at: Date): string {
  const time = at.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  return `${basename(file, extname(file))}-v${version}-${time}.db`;
}

/**
 * A whole copy of the database in the backups folder beside it, made at the first start of an update, before it changes anything. SQLite
 * makes the copy itself (VACUUM INTO), so what still sits in the WAL file is in it and it opens on its own. Written
 * under another name first and renamed when whole, so a half copy never counts as one. About 100 MB a second. It never
 * throws: without room on the disk, or when the copy fails, the start goes on and the log says so.
 */
export function backupDatabase(db: DatabaseSync, file: string, version: number, log?: BackupLog, now: () => number = Date.now): string | null {
  const dir = join(dirname(file), "backups");
  const name = backupName(file, version, new Date(now()));
  const target = join(dir, name);
  const part = `${target}.part`;
  const began = performance.now();
  try {
    mkdirSync(dir, { recursive: true });
    const size = statSync(file).size;
    const disk = statfsSync(dir);
    // The copy, and as much again for the update itself.
    if (disk.bavail * disk.bsize < size * 2) throw new Error("not enough room on the disk");
    rmSync(part, { force: true });
    db.prepare("VACUUM INTO ?").run(part);
    renameSync(part, target);
    log?.info({ file: target, ms: Math.round(performance.now() - began) }, "Database copied before the update changes it");
  } catch (err) {
    try {
      rmSync(part, { force: true });
    } catch {
      // still held: the next backup's clean-up takes it
    }
    log?.warn({ err }, "The database could not be copied before the update; starting without the copy");
    return null;
  }
  // Only once the new copy is whole: the oldest ones over the limit go (and halves a crash left).
  try {
    const own = `${basename(file, extname(file))}-v`;
    const mine = readdirSync(dir).filter((f) => f.startsWith(own));
    for (const f of mine.filter((f) => f.endsWith(".part"))) rmSync(join(dir, f), { force: true });
    const whole = mine.filter((f) => f.endsWith(".db")).sort((a, b) => a.slice(-18).localeCompare(b.slice(-18)));
    // A few quick updates must not push out the last copy an older version can still open.
    const schema = (f: string) => Number(f.slice(own.length).split("-")[0]);
    const older = whole.filter((f) => schema(f) < schema(whole.at(-1)!)).at(-1);
    for (const f of whole.slice(0, -KEEP_BACKUPS)) if (f !== older) rmSync(join(dir, f), { force: true });
  } catch (err) {
    log?.warn({ err }, "Old database copies could not be removed");
  }
  return target;
}
