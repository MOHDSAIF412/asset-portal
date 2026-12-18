import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { createHmac, randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { z } from "zod";
import { webhookDeliveries, webhooks } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { assertCan, type Actor } from "@/server/actor";
import { audit } from "@/server/audit";
import { conflict, invalid, notFound } from "@/server/errors";
import { seal, secretsAvailable, SECRETS_HINT, unseal } from "@/server/secrets";
import { zodFieldErrors } from "@/server/validation/asset";

/*
 * Outgoing webhooks. Changes write a delivery row in the same transaction (an outbox), so an event is
 * never sent for a change that rolled back and never lost for one that committed. A dispatcher sends
 * them with an HMAC signature and retries with back-off. Payloads are small (ids and key fields);
 * receivers fetch detail from the API with their own key.
 */

export { WEBHOOK_EVENTS, emitEvent } from "@/server/outbox";
import { WEBHOOK_EVENTS } from "@/server/outbox";

const BACKOFF_MIN = [1, 5, 30, 120, 720, 1440];
export const MAX_ATTEMPTS = BACKOFF_MIN.length + 1;
const DISABLE_AFTER = 50;

const allowHttp = () => process.env.WEBHOOK_ALLOW_HTTP === "true";
const allowPrivate = () => process.env.WEBHOOK_ALLOW_PRIVATE === "true";

const hookSchema = z.object({
  name: z.string().trim().min(3, "Name the receiving system").max(80),
  url: z
    .string()
    .trim()
    .max(2000)
    .refine((u) => {
      try {
        const p = new URL(u);
        return p.protocol === "https:" || (allowHttp() && p.protocol === "http:");
      } catch {
        return false;
      }
    }, "Enter an https:// address"),
  events: z.array(z.enum(Object.keys(WEBHOOK_EVENTS) as [keyof typeof WEBHOOK_EVENTS])).min(1, "Pick at least one event"),
});

const requireSecrets = () => {
  if (!secretsAvailable()) throw conflict(`Webhooks need a server secret. ${SECRETS_HINT}`);
};
const newSecret = () => `whsec_${randomBytes(24).toString("base64url")}`;

export async function createWebhook(db: DbOrTx, actor: Actor, input: unknown, ip?: string | null) {
  assertCan(actor, "integrations:manage");
  requireSecrets();
  const p = hookSchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the highlighted fields", zodFieldErrors(p.error));
  const secret = newSecret();
  const [row] = await db.insert(webhooks).values({ orgId: actor.orgId, name: p.data.name, url: p.data.url, events: p.data.events, secretEnc: seal(secret), createdBy: actor.userId }).returning();
  await audit(db, actor, { action: "webhook.create", entityType: "webhook", entityId: row.id, summary: `Added webhook "${row.name}" → ${new URL(row.url).host}`, meta: { events: row.events }, ip });
  return { row, secret };
}

async function load(db: DbOrTx, actor: Actor, id: string) {
  const [w] = await db.select().from(webhooks).where(and(eq(webhooks.id, id), eq(webhooks.orgId, actor.orgId)));
  if (!w) throw notFound();
  return w;
}

export async function updateWebhook(db: DbOrTx, actor: Actor, id: string, input: unknown, ip?: string | null) {
  assertCan(actor, "integrations:manage");
  const w = await load(db, actor, id);
  if (w.archivedAt) throw conflict("This webhook is archived");
  const p = hookSchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the highlighted fields", zodFieldErrors(p.error));
  const [row] = await db.update(webhooks).set({ name: p.data.name, url: p.data.url, events: p.data.events, updatedAt: new Date() }).where(eq(webhooks.id, id)).returning();
  await audit(db, actor, { action: "webhook.update", entityType: "webhook", entityId: id, summary: `Changed webhook "${row.name}"`, changes: w.url !== row.url ? { url: { from: w.url, to: row.url } } : undefined, ip });
  return row;
}

export async function setWebhookActive(db: DbOrTx, actor: Actor, id: string, active: boolean, ip?: string | null) {
  assertCan(actor, "integrations:manage");
  const w = await load(db, actor, id);
  if (w.archivedAt) throw conflict("This webhook is archived");
  const [row] = await db.update(webhooks).set({ active, disabledReason: null, consecutiveFailures: active ? 0 : w.consecutiveFailures, updatedAt: new Date() }).where(eq(webhooks.id, id)).returning();
  await audit(db, actor, { action: active ? "webhook.enable" : "webhook.disable", entityType: "webhook", entityId: id, summary: `${active ? "Enabled" : "Paused"} webhook "${w.name}"`, ip });
  return row;
}

export async function rotateWebhookSecret(db: DbOrTx, actor: Actor, id: string, ip?: string | null) {
  assertCan(actor, "integrations:manage");
  requireSecrets();
  const w = await load(db, actor, id);
  const secret = newSecret();
  await db.update(webhooks).set({ secretEnc: seal(secret), updatedAt: new Date() }).where(eq(webhooks.id, id));
  await audit(db, actor, { action: "webhook.rotate_secret", entityType: "webhook", entityId: id, summary: `New signing secret for webhook "${w.name}"`, ip });
  return secret;
}

export async function archiveWebhook(db: DbOrTx, actor: Actor, id: string, ip?: string | null) {
  assertCan(actor, "integrations:manage");
  const w = await load(db, actor, id);
  await db.update(webhooks).set({ archivedAt: new Date(), active: false, updatedAt: new Date() }).where(eq(webhooks.id, id));
  await db.update(webhookDeliveries).set({ status: "failed", error: "Webhook removed" }).where(and(eq(webhookDeliveries.webhookId, id), eq(webhookDeliveries.status, "pending")));
  await audit(db, actor, { action: "webhook.archive", entityType: "webhook", entityId: id, summary: `Removed webhook "${w.name}"`, ip });
}

export async function listWebhooks(db: DbOrTx, actor: Actor) {
  assertCan(actor, "integrations:manage");
  const rows = await db.select().from(webhooks).where(and(eq(webhooks.orgId, actor.orgId), isNull(webhooks.archivedAt))).orderBy(webhooks.name);
  const stats = rows.length
    ? await db
        .select({
          id: webhookDeliveries.webhookId,
          pending: sql<number>`count(*) filter (where ${webhookDeliveries.status} = 'pending')::int`,
          failed: sql<number>`count(*) filter (where ${webhookDeliveries.status} = 'failed' and ${webhookDeliveries.createdAt} > now() - interval '7 days')::int`,
          last: sql<Date | null>`max(${webhookDeliveries.deliveredAt})`,
        })
        .from(webhookDeliveries)
        .where(inArray(webhookDeliveries.webhookId, rows.map((r) => r.id)))
        .groupBy(webhookDeliveries.webhookId)
    : [];
  return rows.map(({ secretEnc: _s, ...w }) => {
    void _s;
    const st = stats.find((x) => x.id === w.id);
    return { ...w, pending: st?.pending ?? 0, failed7d: st?.failed ?? 0, lastDelivered: st?.last ? new Date(st.last) : null };
  });
}

export async function listDeliveries(db: DbOrTx, actor: Actor, webhookId: string, limit = 50) {
  assertCan(actor, "integrations:manage");
  await load(db, actor, webhookId);
  return db.select().from(webhookDeliveries).where(eq(webhookDeliveries.webhookId, webhookId)).orderBy(desc(webhookDeliveries.createdAt)).limit(limit);
}

export async function retryDelivery(db: DbOrTx, actor: Actor, deliveryId: string, ip?: string | null) {
  assertCan(actor, "integrations:manage");
  const [d] = await db.select().from(webhookDeliveries).where(and(eq(webhookDeliveries.id, deliveryId), eq(webhookDeliveries.orgId, actor.orgId)));
  if (!d) throw notFound();
  if (d.status !== "failed") throw conflict("Only failed deliveries can be retried");
  await db.update(webhookDeliveries).set({ status: "pending", attempts: 0, nextAttemptAt: new Date(), error: null }).where(eq(webhookDeliveries.id, deliveryId));
  await audit(db, actor, { action: "webhook.retry", entityType: "webhook", entityId: d.webhookId, summary: `Retrying ${d.event} delivery`, ip });
}

/** Queues a "ping" for one webhook so the receiver can check signatures. */
export async function sendTestEvent(db: DbOrTx, actor: Actor, id: string) {
  assertCan(actor, "integrations:manage");
  const w = await load(db, actor, id);
  if (w.archivedAt) throw conflict("This webhook is archived");
  await db.insert(webhookDeliveries).values({ orgId: actor.orgId, webhookId: id, event: "ping", payload: { event: "ping", occurredAt: new Date().toISOString(), data: { webhook: w.name, sentBy: actor.fullName } } });
}

/* Delivery ---------------------------------------------------------- */

// Loopback, private, link-local (cloud metadata), carrier-grade NAT, multicast and reserved ranges.
// BlockList also matches IPv4-mapped IPv6 forms such as ::ffff:a00:1 against the IPv4 rules.
const BLOCKED = (() => {
  const b = new BlockList();
  for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) b.addSubnet(net, bits, "ipv4");
  for (const [net, bits] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["64:ff9b::", 96]] as const) b.addSubnet(net, bits, "ipv6");
  return b;
})();
const isPrivateIp = (ip: string) => {
  const v = isIP(ip);
  return v === 0 || BLOCKED.check(ip, v === 4 ? "ipv4" : "ipv6");
};

/** Refuses addresses inside the server's own network unless WEBHOOK_ALLOW_PRIVATE=true. */
export async function assertPublicTarget(url: string) {
  if (allowPrivate()) return;
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  const addrs = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  if (!addrs.length || addrs.some(isPrivateIp)) throw new Error("Address resolves to a private network");
}

export function sign(secret: string, timestamp: number, body: string) {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

type Fetch = typeof fetch;

/** Sends due deliveries. Safe to run from several processes: rows are claimed with SKIP LOCKED. */
export async function dispatchWebhooks(db: DbOrTx, opts: { limit?: number; fetchImpl?: Fetch; now?: Date } = {}) {
  if (!secretsAvailable()) return { sent: 0, failed: 0 };
  const now = opts.now ?? new Date();
  const doFetch = opts.fetchImpl ?? fetch;
  const claimed = await db.execute<{ id: string }>(sql`
    update webhook_deliveries set next_attempt_at = ${new Date(now.getTime() + 5 * 60_000)}
    where id in (
      select id from webhook_deliveries where status = 'pending' and next_attempt_at <= ${now}
      order by next_attempt_at limit ${opts.limit ?? 25} for update skip locked
    ) returning id`);
  const ids = claimed.rows.map((r) => r.id);
  let sent = 0;
  let failed = 0;
  for (const id of ids) {
    const [d] = await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, id));
    const [w] = await db.select().from(webhooks).where(eq(webhooks.id, d.webhookId));
    if (!w || w.archivedAt || (!w.active && d.event !== "ping")) {
      await db.update(webhookDeliveries).set({ status: "failed", error: w?.archivedAt ? "Webhook removed" : "Webhook paused" }).where(eq(webhookDeliveries.id, id));
      continue;
    }
    const body = JSON.stringify({ id: d.id, ...d.payload });
    const ts = Math.floor(now.getTime() / 1000);
    let code: number | null = null;
    let error: string | null = null;
    try {
      await assertPublicTarget(w.url);
      const res = await doFetch(w.url, {
        method: "POST",
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
        headers: {
          "content-type": "application/json",
          "user-agent": "AssetPortal-Webhook/1",
          "x-portal-event": d.event,
          "x-portal-delivery": d.id,
          "x-portal-signature": `t=${ts},v1=${sign(unseal(w.secretEnc), ts, body)}`,
        },
        body,
      });
      code = res.status;
      if (res.status < 200 || res.status >= 300) error = `HTTP ${res.status}`;
    } catch (e) {
      error = (e as Error).message.slice(0, 300);
    }
    const attempts = d.attempts + 1;
    if (!error) {
      sent++;
      await db.update(webhookDeliveries).set({ status: "succeeded", attempts, responseCode: code, error: null, lastAttemptAt: now, deliveredAt: now }).where(eq(webhookDeliveries.id, id));
      if (w.consecutiveFailures) await db.update(webhooks).set({ consecutiveFailures: 0 }).where(eq(webhooks.id, w.id));
    } else {
      const final = attempts >= MAX_ATTEMPTS;
      if (final) failed++;
      await db
        .update(webhookDeliveries)
        .set({
          status: final ? "failed" : "pending",
          attempts,
          responseCode: code,
          error,
          lastAttemptAt: now,
          nextAttemptAt: new Date(now.getTime() + BACKOFF_MIN[Math.min(attempts - 1, BACKOFF_MIN.length - 1)] * 60_000),
        })
        .where(eq(webhookDeliveries.id, id));
      const fails = w.consecutiveFailures + 1;
      await db
        .update(webhooks)
        .set(fails >= DISABLE_AFTER ? { consecutiveFailures: fails, active: false, disabledReason: `Paused after ${fails} failed deliveries in a row. Last error: ${error}` } : { consecutiveFailures: fails })
        .where(eq(webhooks.id, w.id));
    }
  }
  return { sent, failed };
}
