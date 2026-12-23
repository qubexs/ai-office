import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Encryption at rest for API keys, tokens and signing secrets (AES-256-GCM).
 * The key comes from OFFICE_SECRET_KEY, which must be the same for the web app, the workers and
 * the extension service, and must be kept apart from database backups. Without it, values are
 * stored as typed, as before.
 */
const PREFIX = "enc:v1:";

/** Columns that hold secrets. The database layer decrypts these when reading. */
export const SECRET_COLUMNS: Record<string, string[]> = {
  ai_providers: ["api_key"],
  social_channels: ["token"],
  extensions: ["token", "secret", "config"],
};
export const SECRET_COLUMN_NAMES = [...new Set(Object.values(SECRET_COLUMNS).flat())];

const key = (): Buffer | null => {
  const value = process.env.OFFICE_SECRET_KEY;
  if (!value) return null;
  if (value.length < 32) throw new Error("OFFICE_SECRET_KEY must be at least 32 characters");
  return createHash("sha256").update(value).digest();
};

export const encryptionEnabled = () => key() !== null;

/** Encrypt a value before saving it. Empty values stay empty, so "keep the old one" SQL still works. */
export function seal(value: string): string {
  const k = key();
  if (!k || !value || value === "{}" || value.startsWith(PREFIX)) return value;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", k, iv);
  const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}

/** Decrypt a saved value. Values saved before encryption was switched on pass through unchanged. */
export function unseal(value: string): string {
  if (!value.startsWith(PREFIX)) return value;
  const k = key();
  if (!k) throw new Error("the database has encrypted values: set OFFICE_SECRET_KEY to the key that saved them");
  const raw = Buffer.from(value.slice(PREFIX.length), "base64");
  const decipher = createDecipheriv("aes-256-gcm", k, raw.subarray(0, 12), { authTagLength: 16 });
  decipher.setAuthTag(raw.subarray(12, 28));
  try {
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("cannot decrypt a saved secret: OFFICE_SECRET_KEY is not the key that saved it");
  }
}
