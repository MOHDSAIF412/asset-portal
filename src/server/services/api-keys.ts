import { and, desc, eq, isNull } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { apiKeys, users } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { assertCan, can, loadActor, type Actor } from "@/server/actor";
import { audit } from "@/server/audit";
import { conflict, forbidden, invalid, notFound } from "@/server/errors";
import { sha256 } from "@/server/auth/password";
import { zodFieldErrors } from "@/server/validation/asset";

/*
 * API keys for other systems (CAFM, Power BI, scripts). A key acts as the person who created it, with
 * that person's live permissions and location scope, so a key can never do more than its owner. If the
 * owner is deactivated or loses a permission, the key loses it too. Keys are read-only unless created
 * otherwise. Only the SHA-256 is stored; the key is shown once.
 */

const keySchema = z.object({
  name: z.string().trim().min(3, "Name the system that will use it").max(80),
  readOnly: z.preprocess((v) => v === true || v === "on" || v === "true", z.boolean()),
  expiresInDays: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number().int().min(1, "1 to 730 days").max(730, "1 to 730 days").nullable()),
});

export async function createApiKey(db: DbOrTx, actor: Actor, input: unknown, ip?: string | null) {
  assertCan(actor, "integrations:create");
  const p = keySchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the highlighted fields", zodFieldErrors(p.error));
  const active = await db.select({ id: apiKeys.id }).from(apiKeys).where(and(eq(apiKeys.userId, actor.userId), isNull(apiKeys.revokedAt)));
  if (active.length >= 20) throw conflict("You already have 20 active keys. Revoke one first.");
  const raw = `ap_${randomBytes(30).toString("base64url")}`;
  const expiresAt = p.data.expiresInDays ? new Date(Date.now() + p.data.expiresInDays * 86400_000) : null;
  const [row] = await db
    .insert(apiKeys)
    .values({ orgId: actor.orgId, userId: actor.userId, name: p.data.name, prefix: raw.slice(0, 11), keyHash: sha256(raw), readOnly: p.data.readOnly, expiresAt })
    .returning();
  await audit(db, actor, { action: "api_key.create", entityType: "api_key", entityId: row.id, summary: `Created ${row.readOnly ? "read-only " : ""}API key "${row.name}" (${row.prefix}…)`, ip });
  return { key: raw, row };
}

export async function listApiKeys(db: DbOrTx, actor: Actor, opts: { everyone?: boolean } = {}) {
  assertCan(actor, "integrations:view");
  const everyone = opts.everyone && can(actor, "integrations:manage");
  return db
    .select({ k: apiKeys, ownerName: users.fullName })
    .from(apiKeys)
    .innerJoin(users, eq(users.id, apiKeys.userId))
    .where(and(eq(apiKeys.orgId, actor.orgId), everyone ? undefined : eq(apiKeys.userId, actor.userId)))
    .orderBy(desc(apiKeys.createdAt));
}

export async function revokeApiKey(db: DbOrTx, actor: Actor, id: string, ip?: string | null) {
  const [k] = await db.select().from(apiKeys).where(and(eq(apiKeys.id, id), eq(apiKeys.orgId, actor.orgId)));
  if (!k) throw notFound();
  if (k.userId !== actor.userId && !can(actor, "integrations:manage")) throw forbidden();
  if (k.revokedAt) return k;
  const [row] = await db.update(apiKeys).set({ revokedAt: new Date(), revokedBy: actor.userId }).where(eq(apiKeys.id, id)).returning();
  await audit(db, actor, { action: "api_key.revoke", entityType: "api_key", entityId: id, summary: `Revoked API key "${k.name}" (${k.prefix}…)`, ip });
  return row;
}

const BEARER = /^Bearer\s+(ap_[A-Za-z0-9_-]{20,})$/;

/** Pulls a key from `Authorization: Bearer ap_…` or `X-API-Key: ap_…`. */
export function keyFromHeaders(h: Headers): string | null {
  const auth = h.get("authorization");
  const m = auth ? BEARER.exec(auth.trim()) : null;
  if (m) return m[1];
  const x = h.get("x-api-key")?.trim();
  return x && x.startsWith("ap_") ? x : null;
}

/** True when the caller is trying to use an API key (other Authorization schemes, e.g. a proxy's Basic auth, are left alone). */
export const hasKeyHeader = (h: Headers) => Boolean(h.get("x-api-key")) || /^Bearer\s+ap_/i.test(h.get("authorization")?.trim() ?? "");

/** Returns the actor the key acts as, or null when the key is unknown, revoked, expired or its owner can't sign in. */
export async function authenticateApiKey(db: DbOrTx, raw: string | null, ip?: string | null, now = new Date()) {
  if (!raw) return null;
  const [k] = await db.select().from(apiKeys).where(eq(apiKeys.keyHash, sha256(raw)));
  if (!k || k.revokedAt || (k.expiresAt && k.expiresAt <= now)) return null;
  const actor = await loadActor(db, k.userId);
  if (!actor || actor.orgId !== k.orgId) return null;
  if (!can(actor, "integrations:view")) return null;
  // Usage stamp at most once a minute per key, to keep reads cheap.
  if (!k.lastUsedAt || now.getTime() - k.lastUsedAt.getTime() > 60_000 || k.lastUsedIp !== (ip ?? null)) {
    await db.update(apiKeys).set({ lastUsedAt: now, lastUsedIp: ip ?? null }).where(eq(apiKeys.id, k.id));
  }
  return { actor, key: k };
}
