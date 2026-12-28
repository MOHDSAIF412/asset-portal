import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { and, eq } from "drizzle-orm";
import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { SMTPServer } from "smtp-server";
import { db, closeDb } from "@/server/db";
import { apiKeys, auditLogs, emailOutbox, sessions, users, webhookDeliveries, webhooks } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { createAsset } from "@/server/services/assets";
import { createApiKey, revokeApiKey, authenticateApiKey } from "@/server/services/api-keys";
import { archiveWebhook, assertPublicTarget, createWebhook, dispatchWebhooks, retryDelivery, sendTestEvent, MAX_ATTEMPTS } from "@/server/services/webhooks";
import { dispatchEmails } from "@/server/services/email";
import { notify } from "@/server/services/notifications";
import { requestPasswordReset } from "@/server/services/password-reset";
import { beginMfaSetup, completeMfaLogin, confirmMfaSetup, adminResetMfa, mfaStatus } from "@/server/services/mfa";
import { getUser, setUserActive } from "@/server/services/users";
import { authenticate, peekUserToken } from "@/server/auth/core";
import { sha256 } from "@/server/auth/password";
import { totpAt, stepAt } from "@/lib/totp";
import { toAppError } from "@/server/errors";
import { GET as listAssetsRoute, POST as createAssetRoute } from "@/app/api/v1/assets/route";
import { resetDatabase, makeUser, actorFor, buildFixture, baseAsset, PASSWORD } from "./helpers";

let orgId: string;
let admin: Actor;
let orgAdminB: Actor;
let am: Actor;
let tech: Actor;
let f: Awaited<ReturnType<typeof buildFixture>>;
let a1: { id: string };
let b1: { id: string };

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    const a = toAppError(e);
    return a.code === "internal" ? (e as Error).message : a.code;
  }
};
const dbError = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    const c = (e as { cause?: { message?: string } }).cause;
    return c?.message ?? (e as Error).message;
  }
};

const ENV = { ...process.env };
beforeAll(async () => {
  process.env.APP_SECRET = "test-secret-0123456789-0123456789-abcdef";
  process.env.SMTP_HOST = "127.0.0.1";
  process.env.SMTP_FROM = "portal@example.test";
  process.env.APP_URL = "https://portal.example.test";
  delete process.env.WEBHOOK_ALLOW_PRIVATE;
  delete process.env.WEBHOOK_ALLOW_HTTP;
  const org = await resetDatabase();
  orgId = org.id;
  admin = await actorFor((await makeUser(orgId, "super_admin", { allLocations: true })).id);
  f = await buildFixture(orgId, admin);
  orgAdminB = await actorFor((await makeUser(orgId, "org_admin", { scopes: [f.siteB.id] })).id);
  am = await actorFor((await makeUser(orgId, "asset_manager", { allLocations: true })).id);
  tech = await actorFor((await makeUser(orgId, "technician", { scopes: [f.siteA.id] })).id);
  a1 = await createAsset(db, admin, baseAsset(f, { name: "Key test A", serialNumber: "K-A-1" }));
  b1 = await createAsset(db, admin, baseAsset(f, { name: "Key test B", locationId: f.roomB.id, serialNumber: "K-B-1" }));
});
afterAll(async () => {
  process.env = ENV;
  await closeDb();
});

const req = (url: string, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}) =>
  new NextRequest(new URL(url, "http://portal.local"), {
    method: init.method ?? "GET",
    headers: { "content-type": "application/json", ...(init.headers ?? {}) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
const noParams = { params: Promise.resolve({}) };

describe("A42 API keys", () => {
  it("are shown once and stored only as a hash; creating needs integrations:create", async () => {
    const { key, row } = await createApiKey(db, orgAdminB, { name: "Power BI", readOnly: true, expiresInDays: 30 });
    expect(key).toMatch(/^ap_[A-Za-z0-9_-]{40}$/);
    const [stored] = await db.select().from(apiKeys).where(eq(apiKeys.id, row.id));
    expect(stored.keyHash).toBe(sha256(key));
    expect(JSON.stringify(stored)).not.toContain(key.slice(11));
    expect(stored.prefix).toBe(key.slice(0, 11));
    expect(await code(createApiKey(db, tech, { name: "Sneaky", readOnly: true }))).toBe("forbidden");
    expect(await code(createApiKey(db, am, { name: "x", readOnly: true }))).toBe("forbidden");
    expect(await code(createApiKey(db, orgAdminB, { name: "ab", readOnly: true }))).toBe("validation_error");
  });

  it("act as their owner: same location scope, read-only keys can't write, bad keys get 401", async () => {
    const ro = await createApiKey(db, orgAdminB, { name: "Reporting", readOnly: true });
    const rw = await createApiKey(db, orgAdminB, { name: "CAFM sync", readOnly: false });
    const res = await listAssetsRoute(req("/api/v1/assets?pageSize=100", { headers: { authorization: `Bearer ${ro.key}` } }), noParams);
    expect(res.status).toBe(200);
    const ids = ((await res.json()).data.rows as { id: string }[]).map((r) => r.id);
    expect(ids).toContain(b1.id);
    expect(ids).not.toContain(a1.id); // site A is outside the owner's scope
    const viaHeader = await listAssetsRoute(req("/api/v1/assets", { headers: { "x-api-key": ro.key } }), noParams);
    expect(viaHeader.status).toBe(200);

    const write = await createAssetRoute(req("/api/v1/assets", { method: "POST", headers: { authorization: `Bearer ${ro.key}` }, body: {} }), noParams);
    expect(write.status).toBe(403);
    expect((await write.json()).error.message).toMatch(/read-only/);
    // a read-write key passes authentication with no Origin header (it is not a browser); the body is then validated
    const write2 = await createAssetRoute(req("/api/v1/assets", { method: "POST", headers: { authorization: `Bearer ${rw.key}` }, body: {} }), noParams);
    expect(write2.status).toBe(422);
    // and with a cookie instead of a key, a write without a matching Origin is refused
    const csrf = await createAssetRoute(req("/api/v1/assets", { method: "POST", body: {} }), noParams);
    expect(csrf.status).toBe(403);

    const bad = await listAssetsRoute(req("/api/v1/assets", { headers: { authorization: `Bearer ap_${"x".repeat(40)}` } }), noParams);
    expect(bad.status).toBe(401);
    await revokeApiKey(db, orgAdminB, ro.row.id);
    expect((await listAssetsRoute(req("/api/v1/assets", { headers: { authorization: `Bearer ${ro.key}` } }), noParams)).status).toBe(401);
  });

  it("expire, stop working when the owner is deactivated, and record last use", async () => {
    const u = await makeUser(orgId, "org_admin", { allLocations: true });
    const owner = await actorFor(u.id);
    const k = await createApiKey(db, owner, { name: "Short lived", readOnly: true, expiresInDays: 1 });
    expect(await authenticateApiKey(db, k.key, "203.0.113.9")).not.toBeNull();
    const [used] = await db.select().from(apiKeys).where(eq(apiKeys.id, k.row.id));
    expect(used.lastUsedIp).toBe("203.0.113.9");
    expect(used.lastUsedAt).not.toBeNull();
    expect(await authenticateApiKey(db, k.key, null, new Date(Date.now() + 2 * 86400_000))).toBeNull();
    await setUserActive(db, admin, u.id, false);
    expect(await authenticateApiKey(db, k.key)).toBeNull();
  });

  it("only the owner or an integrations manager can revoke; the database refuses deletes and edits", async () => {
    const k = await createApiKey(db, orgAdminB, { name: "Guarded", readOnly: true });
    const other = await actorFor((await makeUser(orgId, "org_admin", { allLocations: true })).id);
    expect(await code(revokeApiKey(db, other, k.row.id))).toBe("forbidden");
    expect(await dbError(db.delete(apiKeys).where(eq(apiKeys.id, k.row.id)))).toMatch(/cannot be deleted|not allowed|refuse/i);
    expect(await dbError(db.update(apiKeys).set({ readOnly: false }).where(eq(apiKeys.id, k.row.id)))).not.toBe("ok");
    expect(await dbError(db.update(apiKeys).set({ keyHash: sha256("ap_other") }).where(eq(apiKeys.id, k.row.id)))).not.toBe("ok");
    await revokeApiKey(db, admin, k.row.id);
    expect(await dbError(db.update(apiKeys).set({ revokedAt: null }).where(eq(apiKeys.id, k.row.id)))).not.toBe("ok");
    const audits = await db.select().from(auditLogs).where(and(eq(auditLogs.entityId, k.row.id), eq(auditLogs.entityType, "api_key")));
    expect(audits.map((a) => a.action).sort()).toEqual(["api_key.create", "api_key.revoke"]);
  });
});

describe("A43 webhooks", () => {
  let hookId: string;
  let secret: string;
  type Sent = { url: string; headers: Record<string, string>; body: string };
  const sent: Sent[] = [];
  let status = 200;
  const fakeFetch = (async (url: string, init: RequestInit) => {
    sent.push({ url, headers: init.headers as Record<string, string>, body: String(init.body) });
    return new Response("ok", { status });
  }) as unknown as typeof fetch;

  it("only integrations managers add them; https only; the secret is shown once and stored encrypted", async () => {
    expect(await code(createWebhook(db, orgAdminB, { name: "CAFM", url: "https://cafm.example.com/hook", events: ["asset.created"] }))).toBe("forbidden");
    expect(await code(createWebhook(db, admin, { name: "CAFM", url: "http://cafm.example.com/hook", events: ["asset.created"] }))).toBe("validation_error");
    expect(await code(createWebhook(db, admin, { name: "CAFM", url: "https://cafm.example.com/hook", events: [] }))).toBe("validation_error");
    const r = await createWebhook(db, admin, { name: "CAFM", url: "https://cafm.example.com/hook", events: ["asset.created", "asset.updated"] });
    hookId = r.row.id;
    secret = r.secret;
    expect(secret).toMatch(/^whsec_/);
    const [w] = await db.select().from(webhooks).where(eq(webhooks.id, hookId));
    expect(w.secretEnc.startsWith("v1:")).toBe(true);
    expect(w.secretEnc).not.toContain(secret.slice(6));
    const saved = process.env.APP_SECRET;
    delete process.env.APP_SECRET;
    expect(await code(createWebhook(db, admin, { name: "No secret", url: "https://x.example.com", events: ["asset.created"] }))).toBe("conflict");
    process.env.APP_SECRET = saved;
  });

  it("events are queued in the same transaction as the change, and vanish with a rollback", async () => {
    const before = (await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.webhookId, hookId))).length;
    await db
      .transaction(async (tx) => {
        await createAsset(tx, admin, baseAsset(f, { name: "Rolled back", serialNumber: "RB-1" }));
        throw new Error("rollback");
      })
      .catch(() => {});
    expect((await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.webhookId, hookId))).length).toBe(before);
    const a = await db.transaction((tx) => createAsset(tx, admin, baseAsset(f, { name: "Announced", serialNumber: "AN-1" })));
    const rows = await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.webhookId, hookId));
    expect(rows.length).toBe(before + 1);
    const d = rows.find((x) => (x.payload as { data: { id: string } }).data.id === a.id)!;
    expect(d.event).toBe("asset.created");
    expect(d.status).toBe("pending");
  });

  it("deliveries are signed with HMAC-SHA256 over timestamp.body", async () => {
    process.env.WEBHOOK_ALLOW_PRIVATE = "true"; // no DNS in tests; the private-address check is tested below
    sent.length = 0;
    status = 200;
    const r = await dispatchWebhooks(db, { fetchImpl: fakeFetch });
    expect(r.sent).toBeGreaterThan(0);
    const m = sent[sent.length - 1];
    expect(m.url).toBe("https://cafm.example.com/hook");
    const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(m.headers["x-portal-signature"])!;
    expect(createHmac("sha256", secret).update(`${t}.${m.body}`).digest("hex")).toBe(v1);
    const body = JSON.parse(m.body);
    expect(body.event).toBe(m.headers["x-portal-event"]);
    expect(body.id).toBe(m.headers["x-portal-delivery"]);
    expect(body.data.entityType).toBe("asset");
    const left = await db.select().from(webhookDeliveries).where(and(eq(webhookDeliveries.webhookId, hookId), eq(webhookDeliveries.status, "pending")));
    expect(left.length).toBe(0);
  });

  it("failures back off, give up after the last attempt, and can be retried by hand", async () => {
    await sendTestEvent(db, admin, hookId);
    status = 500;
    // A second ahead: the database stamps the delivery in microseconds, so "now" in milliseconds can fall just before it.
    let now = new Date(Date.now() + 1000);
    for (let i = 1; i <= MAX_ATTEMPTS; i++) {
      await dispatchWebhooks(db, { fetchImpl: fakeFetch, now });
      const [d] = await db.select().from(webhookDeliveries).where(and(eq(webhookDeliveries.webhookId, hookId), eq(webhookDeliveries.event, "ping")));
      expect(d.attempts).toBe(i);
      expect(d.responseCode).toBe(500);
      if (i === 1) expect(d.nextAttemptAt.getTime() - now.getTime()).toBe(60_000);
      if (i < MAX_ATTEMPTS) {
        expect(d.status).toBe("pending");
        // not sent again before its time
        await dispatchWebhooks(db, { fetchImpl: fakeFetch, now: new Date(d.nextAttemptAt.getTime() - 1000) });
        expect((await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, d.id)))[0].attempts).toBe(i);
        now = new Date(d.nextAttemptAt.getTime() + 1000);
      } else expect(d.status).toBe("failed");
    }
    const [failed] = await db.select().from(webhookDeliveries).where(and(eq(webhookDeliveries.webhookId, hookId), eq(webhookDeliveries.event, "ping")));
    await retryDelivery(db, admin, failed.id);
    status = 202;
    await dispatchWebhooks(db, { fetchImpl: fakeFetch, now: new Date(Date.now() + 1000) });
    const [ok] = await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, failed.id));
    expect(ok.status).toBe("succeeded");
    const [w] = await db.select().from(webhooks).where(eq(webhooks.id, hookId));
    expect(w.consecutiveFailures).toBe(0);
  });

  it("only subscribed events are queued, and a removed webhook gets nothing", async () => {
    const other = await createWebhook(db, admin, { name: "WO only", url: "https://wo.example.com", events: ["work_order.raised"] });
    await createAsset(db, admin, baseAsset(f, { name: "Not for WO hook", serialNumber: "NW-1" }));
    expect((await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.webhookId, other.row.id))).length).toBe(0);
    await archiveWebhook(db, admin, hookId);
    await createAsset(db, admin, baseAsset(f, { name: "After removal", serialNumber: "AR-1" }));
    const pending = await db.select().from(webhookDeliveries).where(and(eq(webhookDeliveries.webhookId, hookId), eq(webhookDeliveries.status, "pending")));
    expect(pending.length).toBe(0);
    expect(await dbError(db.delete(webhooks).where(eq(webhooks.id, hookId)))).not.toBe("ok");
  });

  it("refuses private and loopback addresses unless allowed", async () => {
    delete process.env.WEBHOOK_ALLOW_PRIVATE;
    for (const u of ["https://127.0.0.1/x", "https://10.1.2.3/", "https://192.168.1.5/", "https://169.254.169.254/latest", "https://[::1]/", "https://[::ffff:10.0.0.1]/", "https://[fd00::1]/", "https://0.0.0.0/"]) {
      await expect(assertPublicTarget(u)).rejects.toThrow(/private/);
    }
    await expect(assertPublicTarget("https://8.8.8.8/")).resolves.toBeUndefined();
  });
});

describe("A44 email", () => {
  it("notifications are emailed to users with an address who haven't opted out", async () => {
    const withMail = await makeUser(orgId, "facilities_manager", { email: "fm.mail@example.test", scopes: [f.siteA.id] });
    const optedOut = await makeUser(orgId, "facilities_manager", { email: "fm.quiet@example.test", scopes: [f.siteA.id] });
    const noMail = await makeUser(orgId, "facilities_manager", { scopes: [f.siteA.id] });
    await db.update(users).set({ emailNotifications: false }).where(eq(users.id, optedOut.id));
    await notify(db, orgId, [withMail.id, optedOut.id, noMail.id], { kind: "test", title: "PPM due on AHU-1", link: "/work-orders/x" });
    const mails = await db.select().from(emailOutbox).where(eq(emailOutbox.kind, "notify:test"));
    expect(mails.map((m) => m.toAddress)).toEqual(["fm.mail@example.test"]);
    expect(mails[0].body).toContain("https://portal.example.test/work-orders/x");
  });

  it("are delivered through SMTP and retried when the server fails", async () => {
    const got: string[] = [];
    const server = new SMTPServer({
      authOptional: true,
      disabledCommands: ["STARTTLS", "AUTH"],
      onData(stream, session, cb) {
        let s = "";
        stream.on("data", (c) => (s += c));
        stream.on("end", () => {
          got.push(s);
          cb();
        });
      },
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.server.address() as { port: number }).port;
    process.env.SMTP_PORT = String(port);
    process.env.SMTP_SECURE = "false";
    try {
      const r = await dispatchEmails(db);
      expect(r.sent).toBeGreaterThan(0);
      expect(got.join("\n")).toContain("PPM due on AHU-1");
      const left = await db.select().from(emailOutbox).where(eq(emailOutbox.status, "pending"));
      expect(left.length).toBe(0);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
    // a failing transport: retried later, then given up
    await db.insert(emailOutbox).values({ orgId, toAddress: "x@example.test", subject: "Will fail", body: "b", kind: "test_fail" });
    const failing = { sendMail: async () => Promise.reject(new Error("421 try later")) };
    let now = new Date(Date.now() + 1000);
    for (let i = 0; i < 5; i++) {
      await dispatchEmails(db, { transport: failing, now });
      const [m] = await db.select().from(emailOutbox).where(eq(emailOutbox.kind, "test_fail"));
      expect(m.attempts).toBe(i + 1);
      expect(m.error).toContain("421");
      now = new Date(m.nextAttemptAt.getTime() + 1000);
    }
    const [m] = await db.select().from(emailOutbox).where(eq(emailOutbox.kind, "test_fail"));
    expect(m.status).toBe("failed");
  });

  it("self-service reset: same answer for every account, a working link, at most 3 an hour", async () => {
    const u = await makeUser(orgId, "technician", { email: "tech.reset@example.test", scopes: [f.siteA.id] });
    await requestPasswordReset(db, "nobody-here");
    await requestPasswordReset(db, "tech.reset@example.test", "198.51.100.7");
    const mails = await db.select().from(emailOutbox).where(and(eq(emailOutbox.userId, u.id), eq(emailOutbox.kind, "password_reset")));
    expect(mails.length).toBe(1);
    const token = /\/reset\/([A-Za-z0-9_-]+)/.exec(mails[0].body)![1];
    expect(await peekUserToken(db, token, "reset")).not.toBeNull();
    await requestPasswordReset(db, u.userCode);
    await requestPasswordReset(db, u.userCode);
    await requestPasswordReset(db, u.userCode);
    expect((await db.select().from(emailOutbox).where(and(eq(emailOutbox.userId, u.id), eq(emailOutbox.kind, "password_reset")))).length).toBe(3);
    const throttled = await db.select().from(auditLogs).where(and(eq(auditLogs.entityId, u.id), eq(auditLogs.action, "auth.reset_throttled")));
    expect(throttled.length).toBe(1);
    // nothing is queued for an account with no email or when SMTP isn't set up
    const noMail = await makeUser(orgId, "technician", { scopes: [f.siteA.id] });
    await requestPasswordReset(db, noMail.userCode);
    expect((await db.select().from(emailOutbox).where(eq(emailOutbox.userId, noMail.id))).length).toBe(0);
    const host = process.env.SMTP_HOST;
    delete process.env.SMTP_HOST;
    const u2 = await makeUser(orgId, "technician", { email: "t2@example.test", scopes: [f.siteA.id] });
    await requestPasswordReset(db, u2.userCode);
    expect((await db.select().from(emailOutbox).where(eq(emailOutbox.userId, u2.id))).length).toBe(0);
    process.env.SMTP_HOST = host;
  });
});

describe("A45 two-factor sign-in", () => {
  let user: Awaited<ReturnType<typeof makeUser>>;
  let actor: Actor;
  let secret: string;
  let recovery: string[];
  const login = async () => {
    const r = await authenticate(db, { identifier: user.userCode, password: PASSWORD });
    if (!r.ok || !r.mfa) throw new Error("expected an MFA challenge");
    return r.challenge;
  };

  beforeAll(async () => {
    user = await makeUser(orgId, "facilities_manager", { scopes: [f.siteA.id] });
    actor = await actorFor(user.id);
  });

  it("needs APP_SECRET, and only switches on after a correct code", async () => {
    const saved = process.env.APP_SECRET;
    delete process.env.APP_SECRET;
    expect(await code(beginMfaSetup(db, actor))).toBe("conflict");
    process.env.APP_SECRET = saved;
    const s = await beginMfaSetup(db, actor);
    secret = s.secret.replace(/\s/g, "");
    expect(s.uri).toContain("otpauth://totp/");
    expect(s.qrSvg).toContain("<svg");
    const [row] = await db.select().from(users).where(eq(users.id, user.id));
    expect(row.mfaSecretEnc).not.toContain(secret);
    expect(await code(confirmMfaSetup(db, actor, "000000"))).toBe("validation_error");
    expect((await mfaStatus(db, actor)).enabled).toBe(false);
    recovery = await confirmMfaSetup(db, actor, totpAt(secret, stepAt(Date.now())));
    expect(recovery).toHaveLength(10);
    expect((await mfaStatus(db, actor)).enabled).toBe(true);
    const shown = await getUser(db, admin, user.id);
    expect(Object.keys(shown)).not.toContain("mfaSecretEnc");
    expect(Object.keys(shown)).not.toContain("mfaRecoveryHashes");
    expect(shown.mfaEnabled).toBe(true);
  });

  it("the password alone gives a challenge, not a session; a used code can't be replayed", async () => {
    const before = (await db.select().from(sessions).where(eq(sessions.userId, user.id))).length;
    const ch = await login();
    expect((await db.select().from(sessions).where(eq(sessions.userId, user.id))).length).toBe(before);
    const now = new Date(Date.now() + 30_000); // next step: the setup code used the current one
    const c = totpAt(secret, stepAt(now.getTime()));
    const r = await completeMfaLogin(db, ch, c, null, null, now);
    expect(r.ok && r.via).toBe("totp");
    expect(await completeMfaLogin(db, ch, c, null, null, now)).toMatchObject({ ok: false, reason: "expired" });
    const ch2 = await login();
    expect(await completeMfaLogin(db, ch2, c, null, null, now)).toMatchObject({ ok: false, reason: "wrong" });
  });

  it("a recovery code works once", async () => {
    const ch = await login();
    const r = await completeMfaLogin(db, ch, recovery[0].toUpperCase());
    expect(r.ok && r.via).toBe("recovery");
    expect((await mfaStatus(db, actor)).recoveryLeft).toBe(9);
    const ch2 = await login();
    expect(await completeMfaLogin(db, ch2, recovery[0])).toMatchObject({ ok: false, reason: "wrong" });
  });

  it("wrong codes lock the account like wrong passwords", async () => {
    await db.update(users).set({ failedLoginCount: 0, lockedUntil: null }).where(eq(users.id, user.id));
    const failsBefore = (await db.select().from(auditLogs).where(and(eq(auditLogs.entityId, user.id), eq(auditLogs.action, "auth.login_failed.mfa")))).length;
    const ch = await login();
    for (let i = 1; i < 5; i++) expect(await completeMfaLogin(db, ch, "000000")).toMatchObject({ ok: false, reason: "wrong" });
    expect(await completeMfaLogin(db, ch, "000000")).toMatchObject({ ok: false, reason: "locked", lockedNow: true });
    expect(await authenticate(db, { identifier: user.userCode, password: PASSWORD })).toMatchObject({ ok: false, reason: "locked" });
    const fails = await db.select().from(auditLogs).where(and(eq(auditLogs.entityId, user.id), eq(auditLogs.action, "auth.login_failed.mfa")));
    expect(fails.length - failsBefore).toBe(5);
  });

  it("an administrator can switch it off for someone else, which signs them out", async () => {
    await db.update(users).set({ failedLoginCount: 0, lockedUntil: null }).where(eq(users.id, user.id));
    expect(await code(adminResetMfa(db, am, user.id))).toBe("forbidden");
    expect(await code(adminResetMfa(db, admin, admin.userId))).toBe("conflict");
    await adminResetMfa(db, admin, user.id);
    expect((await mfaStatus(db, actor)).enabled).toBe(false);
    const live = await db.select().from(sessions).where(eq(sessions.userId, user.id));
    expect(live.length).toBe(0);
    const r = await authenticate(db, { identifier: user.userCode, password: PASSWORD });
    expect(r.ok && !r.mfa).toBe(true);
  });
});
