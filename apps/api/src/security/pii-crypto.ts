import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Field-level encryption for passport PII (AES-256-GCM) — encryption-at-rest that survives
 * a leaked database dump or backup, independent of disk encryption.
 *
 * Blob layout (v1):  0x01 || iv(12) || authTag(16) || ciphertext
 *   • the leading version byte lets us rotate keys / algorithms without a flag-day migration;
 *   • `aad` (additional authenticated data) binds a ciphertext to its row + column, so an
 *     attacker with DB write access cannot swap one passenger's encrypted passport into another.
 *
 * In production the 32-byte keys should come from a KMS (AWS KMS / GCP KMS / Vault) rather than
 * env vars — `loadKey` is the single seam to replace.
 */

const VERSION = 0x01;
const IV_LEN = 12;
const TAG_LEN = 16;

const DEV_KEY_FILE = process.env.DEV_KEY_FILE ?? resolve(__dirname, "../../../../.dev-keys.json");

/**
 * Key resolution:
 *   • env var set  → use it (this is the only mode allowed in production; source it from a KMS/secret manager);
 *   • tests        → a fresh random key (nothing outlives the process);
 *   • development  → generated once and kept in a git-ignored file (.dev-keys.json) so data in the dev database stays
 *                    readable across API restarts. A throw-away key would silently destroy stored passport data.
 */
export function loadKey(b64: string | undefined, name: string, _opts?: unknown): Buffer {
  if (b64 && !b64.startsWith("REPLACE_")) {
    const key = Buffer.from(b64, "base64");
    if (key.length !== 32) throw new Error(`${name} must be 32 bytes, base64-encoded (got ${key.length})`);
    return key;
  }
  return Buffer.from(devSecret(name, () => randomBytes(32).toString("base64")), "base64");
}

/**
 * Development-only secrets (generated keys, the dev staff password) kept in a git-ignored file so they are STABLE across
 * restarts — data in the dev database stays readable and logins keep working. Tests get a fresh value every time;
 * production refuses to use this and requires real configuration.
 */
export function devSecret(name: string, generate: () => string): string {
  if (process.env.NODE_ENV === "production") throw new Error(`${name} is required in production`);
  if (process.env.NODE_ENV === "test") return generate();

  let store: Record<string, string> = {};
  try {
    store = JSON.parse(readFileSync(DEV_KEY_FILE, "utf8")) as Record<string, string>;
  } catch {
    /* first run */
  }
  if (!store[name]) {
    store[name] = generate();
    writeFileSync(DEV_KEY_FILE, JSON.stringify(store, null, 2), { mode: 0o600 });
    // eslint-disable-next-line no-console
    console.warn(`[dev-secrets] ${name} not set — generated one in ${DEV_KEY_FILE} (git-ignored). Set the env var for anything shared.`);
  }
  return store[name]!;
}

export function encryptField(plaintext: string, key: Buffer, aad: string): Buffer {
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), ct]);
}

export function decryptField(blob: Buffer, key: Buffer, aad: string): string {
  if (blob.length < 1 + IV_LEN + TAG_LEN || blob[0] !== VERSION) throw new Error("unsupported or corrupt ciphertext");
  const iv = blob.subarray(1, 1 + IV_LEN);
  const tag = blob.subarray(1 + IV_LEN, 1 + IV_LEN + TAG_LEN);
  const ct = blob.subarray(1 + IV_LEN + TAG_LEN);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8"); // throws if tampered
}

/**
 * Deterministic HMAC-SHA256 "blind index": lets staff/borders search or de-duplicate by passport
 * number without ever decrypting the column. Uses a SEPARATE key from encryption.
 */
export function blindIndex(value: string, key: Buffer): Buffer {
  return createHmac("sha256", key).update(value.trim().toUpperCase()).digest();
}

export function blindIndexEquals(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Storage object key for an uploaded passport image. The user's file name (which may itself contain a
 * name or passport number — "JOHN_SMITH_X123456.jpg") is never used: the key is an HMAC of it plus
 * random bytes, partitioned by month so the retention worker can sweep a prefix.
 */
export function passportObjectKey(originalName: string, key: Buffer, now = new Date()): string {
  const h = createHmac("sha256", key).update(originalName).update(randomBytes(8)).digest("hex").slice(0, 40);
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `pp/${yyyy}/${mm}/${h}.enc`;
}
