import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Encryption for secrets the server must read back (TOTP secrets, webhook signing secrets).
 * AES-256-GCM with a key derived from APP_SECRET. Without APP_SECRET those features stay off:
 * a database dump alone must not be enough to forge sign-in codes or webhook signatures.
 */
const key = () => {
  const s = process.env.APP_SECRET;
  if (!s || s.length < 32) return null;
  return createHash("sha256").update(`asset-portal:${s}`).digest();
};

export const secretsAvailable = () => key() !== null;
export const SECRETS_HINT = "Set APP_SECRET (32+ random characters, e.g. `openssl rand -base64 32`) in the server environment and restart.";

export function seal(plain: string): string {
  const k = key();
  if (!k) throw new Error("APP_SECRET is not set");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k, iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), body.toString("base64")].join(":");
}

export function unseal(sealed: string): string {
  const k = key();
  if (!k) throw new Error("APP_SECRET is not set");
  const [v, iv, tag, body] = sealed.split(":");
  if (v !== "v1" || !iv || !tag || !body) throw new Error("Unreadable secret");
  const d = createDecipheriv("aes-256-gcm", k, Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(body, "base64")), d.final()]).toString("utf8");
}
