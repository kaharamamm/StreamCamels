/**
 * The secret that encrypts CamelBot's stored keys and sign-ins (src/util/secretBox.ts): made once, kept in
 * app-secret.bin, encrypted by the system (Windows' DPAPI, the Linux keyring). A system that lost its own key (a reset
 * Windows password, a data folder copied from another PC, a new keyring) can no longer read it, ever; the streamer can
 * then start with a new one and sign in again.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/** Electron's safeStorage, as much of it as this needs (tests bring their own). */
export interface SystemKey {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(text: string): Promise<Buffer>;
  decryptStringAsync(data: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
}

/** The key file is there and the system cannot read it: trying again may help, a new key always does. */
export class KeyUnreadable extends Error {}

/** A secret as it is written where the system has no encryption: 32 bytes in base64. */
const PLAIN = /^[A-Za-z0-9+/]{43}=$/;

function writeWhole(file: string, data: Buffer): void {
  writeFileSync(`${file}.tmp`, data);
  renameSync(`${file}.tmp`, file);
}

async function sealed(secret: string, system: SystemKey): Promise<Buffer> {
  return (await system.isAsyncEncryptionAvailable()) ? system.encryptStringAsync(secret) : Buffer.from(secret, "utf8");
}

/** Reads the secret, or makes it on the first start (`made`). Throws KeyUnreadable when the system cannot read it. */
export async function loadSecret(file: string, system: SystemKey): Promise<{ secret: string; made: boolean }> {
  if (!existsSync(file)) {
    const secret = randomBytes(32).toString("base64");
    writeWhole(file, await sealed(secret, system));
    return { secret, made: true };
  }
  const raw = readFileSync(file);
  const encrypted = await system.isAsyncEncryptionAvailable();
  // Written while the system had no encryption (Linux without a keyring); encrypted now if it has.
  const plain = raw.toString("utf8");
  if (PLAIN.test(plain)) {
    if (encrypted) writeWhole(file, await system.encryptStringAsync(plain));
    return { secret: plain, made: false };
  }
  if (!encrypted) throw new KeyUnreadable("the system's encryption is not available");
  let read: { result: string; shouldReEncrypt: boolean };
  try {
    read = await system.decryptStringAsync(raw);
  } catch (err) {
    throw new KeyUnreadable((err as Error).message);
  }
  if (read.shouldReEncrypt) writeWhole(file, await system.encryptStringAsync(read.result));
  return { secret: read.result, made: false };
}

/**
 * A new secret in place of one that cannot be read. The old file stays beside it under another name, should the system
 * ever read it again. The new one is written whole first, so a full disk leaves everything as it was. Returns the old
 * file's new name.
 */
export async function replaceSecret(file: string, system: SystemKey, now = new Date()): Promise<string> {
  const fresh = `${file}.new`;
  writeFileSync(fresh, await sealed(randomBytes(32).toString("base64"), system));
  const kept = join(dirname(file), `${basename(file, ".bin")}-old-${now.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15)}.bin`);
  if (existsSync(file)) renameSync(file, kept);
  renameSync(fresh, file);
  return kept;
}
