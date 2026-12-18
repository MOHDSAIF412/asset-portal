import { eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import QRCode from "qrcode";
import { users } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { assertCan, type Actor } from "@/server/actor";
import { audit } from "@/server/audit";
import { conflict, invalid, notFound } from "@/server/errors";
import { seal, secretsAvailable, SECRETS_HINT, unseal } from "@/server/secrets";
import { sha256, verifyPassword } from "@/server/auth/password";
import { consumeUserToken, createSession, LOCKOUT_MINUTES, MAX_FAILED_LOGINS, peekUserToken, revokeAllSessions } from "@/server/auth/core";
import { newTotpSecret, otpauthUri, verifyTotp } from "@/lib/totp";
import { assertCanGrantRoles, getUser } from "./users";

/*
 * Optional two-factor sign-in with any authenticator app (Microsoft/Google Authenticator, 1Password…).
 * The secret is encrypted with APP_SECRET. Ten one-time recovery codes are shown once and stored hashed.
 * An administrator can switch it off for someone who lost their phone (audited, signs them out).
 */

const ISSUER = () => process.env.MFA_ISSUER || "Asset Portal";
const normRecovery = (c: string) => c.toLowerCase().replace(/[^a-z0-9]/g, "");

async function me(db: DbOrTx, actor: Actor) {
  const [u] = await db.select().from(users).where(eq(users.id, actor.userId));
  if (!u) throw notFound();
  return u;
}

export const mfaAvailable = secretsAvailable;

export async function mfaStatus(db: DbOrTx, actor: Actor) {
  const u = await me(db, actor);
  return { enabled: Boolean(u.mfaEnabledAt), enabledAt: u.mfaEnabledAt, recoveryLeft: u.mfaRecoveryHashes.length, available: secretsAvailable() };
}

/** Starts (or restarts) setup: a new secret, not active until a code from the app confirms it. */
export async function beginMfaSetup(db: DbOrTx, actor: Actor) {
  if (!secretsAvailable()) throw conflict(`Two-factor sign-in needs a server secret. ${SECRETS_HINT}`);
  const u = await me(db, actor);
  if (u.mfaEnabledAt) throw conflict("Two-factor sign-in is already on");
  const secret = newTotpSecret();
  await db.update(users).set({ mfaSecretEnc: seal(secret), updatedAt: new Date() }).where(eq(users.id, u.id));
  return setupView(secret, u.userCode);
}

async function setupView(secret: string, account: string) {
  const uri = otpauthUri(secret, account, ISSUER());
  const qrSvg = await QRCode.toString(uri, { type: "svg", margin: 1, width: 192, errorCorrectionLevel: "M" });
  return { secret: secret.replace(/(.{4})/g, "$1 ").trim(), uri, qrSvg };
}

/** The setup in progress, if any, so a page refresh doesn't lose the QR code. */
export async function pendingMfaSetup(db: DbOrTx, actor: Actor) {
  const u = await me(db, actor);
  if (u.mfaEnabledAt || !u.mfaSecretEnc || !secretsAvailable()) return null;
  return setupView(unseal(u.mfaSecretEnc), u.userCode);
}

function newRecoveryCodes() {
  return Array.from({ length: 10 }, () => {
    const s = randomBytes(5).toString("hex");
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  });
}

export async function confirmMfaSetup(db: DbOrTx, actor: Actor, code: string, ip?: string | null) {
  const u = await me(db, actor);
  if (u.mfaEnabledAt) throw conflict("Two-factor sign-in is already on");
  if (!u.mfaSecretEnc) throw conflict("Start the setup first");
  const step = verifyTotp(unseal(u.mfaSecretEnc), code);
  if (step === null) throw invalid("That code didn't match. Check the phone's clock and try the newest code.", { code: ["Code didn't match"] });
  const codes = newRecoveryCodes();
  await db
    .update(users)
    .set({ mfaEnabledAt: new Date(), mfaLastStep: step, mfaRecoveryHashes: codes.map((c) => sha256(normRecovery(c))), updatedAt: new Date() })
    .where(eq(users.id, u.id));
  await audit(db, actor, { action: "user.mfa_enabled", entityType: "user", entityId: u.id, summary: "Turned on two-factor sign-in", ip });
  return codes;
}

/**
 * Checks a sign-in code: a current authenticator code (not reused), or an unused recovery code, which
 * is then spent. Returns how the user got in, or null.
 */
export async function checkSecondFactor(db: DbOrTx, userId: string, code: string, nowMs = Date.now()): Promise<"totp" | "recovery" | null> {
  // Row lock: two requests with the same code can't both pass the replay check.
  const [u] = await db.select().from(users).where(eq(users.id, userId)).for("update");
  if (!u?.mfaEnabledAt || !u.mfaSecretEnc) return null;
  const c = code.trim();
  if (/^\d{3}\s?\d{3}$/.test(c)) {
    const step = verifyTotp(unseal(u.mfaSecretEnc), c, nowMs, u.mfaLastStep);
    if (step === null) return null;
    await db.update(users).set({ mfaLastStep: step }).where(eq(users.id, u.id));
    return "totp";
  }
  const h = sha256(normRecovery(c));
  if (!u.mfaRecoveryHashes.includes(h)) return null;
  await db.update(users).set({ mfaRecoveryHashes: u.mfaRecoveryHashes.filter((x) => x !== h) }).where(eq(users.id, u.id));
  return "recovery";
}

export async function disableMfa(db: DbOrTx, actor: Actor, password: string, code: string, ip?: string | null) {
  const u = await me(db, actor);
  if (!u.mfaEnabledAt) throw conflict("Two-factor sign-in is not on");
  if (!(await verifyPassword(password, u.passwordHash))) throw invalid("Password is incorrect", { password: ["Password is incorrect"] });
  if (!(await checkSecondFactor(db, u.id, code))) throw invalid("Code didn't match", { code: ["Code didn't match"] });
  await db.update(users).set({ mfaEnabledAt: null, mfaSecretEnc: null, mfaLastStep: null, mfaRecoveryHashes: [], updatedAt: new Date() }).where(eq(users.id, u.id));
  await audit(db, actor, { action: "user.mfa_disabled", entityType: "user", entityId: u.id, summary: "Turned off two-factor sign-in", ip });
}

export async function regenerateRecoveryCodes(db: DbOrTx, actor: Actor, code: string, ip?: string | null) {
  const u = await me(db, actor);
  if (!u.mfaEnabledAt) throw conflict("Two-factor sign-in is not on");
  if ((await checkSecondFactor(db, u.id, code)) !== "totp") throw invalid("Enter a code from your authenticator app", { code: ["Code didn't match"] });
  const codes = newRecoveryCodes();
  await db.update(users).set({ mfaRecoveryHashes: codes.map((c) => sha256(normRecovery(c))) }).where(eq(users.id, u.id));
  await audit(db, actor, { action: "user.mfa_recovery_regenerated", entityType: "user", entityId: u.id, summary: "Made new recovery codes", ip });
  return codes;
}

/** For someone who lost their phone and recovery codes. Signs them out everywhere. */
export async function adminResetMfa(db: DbOrTx, actor: Actor, userId: string, ip?: string | null) {
  assertCan(actor, "users:edit");
  const u = await getUser(db, actor, userId);
  if (u.id === actor.userId) throw conflict("Turn off your own two-factor sign-in from your account page");
  await assertCanGrantRoles(db, actor, u.roleIds);
  const [row] = await db.select({ on: users.mfaEnabledAt }).from(users).where(eq(users.id, u.id));
  if (!row?.on) throw conflict("Two-factor sign-in is not on for this user");
  await db.update(users).set({ mfaEnabledAt: null, mfaSecretEnc: null, mfaLastStep: null, mfaRecoveryHashes: [], updatedAt: new Date() }).where(eq(users.id, u.id));
  await revokeAllSessions(db, u.id);
  await audit(db, actor, { action: "user.mfa_reset", entityType: "user", entityId: u.id, summary: `Switched off two-factor sign-in for ${u.fullName} (signed out everywhere)`, ip });
}

export type MfaLoginResult =
  | { ok: true; token: string; via: "totp" | "recovery"; mustChangePassword: boolean }
  | { ok: false; reason: "expired" | "inactive" | "locked" | "empty" | "wrong"; lockedNow?: boolean };

/**
 * Second step of sign-in. Wrong codes count towards the same lockout as wrong passwords
 * (MAX_FAILED_LOGINS, then LOCKOUT_MINUTES), and a lockout ends the challenge.
 */
export async function completeMfaLogin(db: DbOrTx, challenge: string | null | undefined, code: string, ip?: string | null, userAgent?: string | null, now = new Date()): Promise<MfaLoginResult> {
  const t = challenge ? await peekUserToken(db, challenge, "mfa", now) : null;
  if (!t) return { ok: false, reason: "expired" };
  const [u] = await db.select().from(users).where(eq(users.id, t.userId));
  if (!u || u.status !== "active") return { ok: false, reason: "inactive" };
  if (u.lockedUntil && u.lockedUntil > now) return { ok: false, reason: "locked" };
  if (!code.trim()) return { ok: false, reason: "empty" };
  const via = await checkSecondFactor(db, u.id, code, now.getTime());
  if (!via) {
    const [cur] = await db.select({ n: users.failedLoginCount }).from(users).where(eq(users.id, u.id)).for("update");
    const failures = (cur?.n ?? 0) + 1;
    const lock = failures >= MAX_FAILED_LOGINS ? new Date(now.getTime() + LOCKOUT_MINUTES * 60000) : null;
    await db.update(users).set({ failedLoginCount: lock ? 0 : failures, lockedUntil: lock }).where(eq(users.id, u.id));
    await audit(db, { userId: u.id, orgId: u.orgId }, { action: "auth.login_failed.mfa", entityType: "user", entityId: u.id, summary: lock ? "Wrong two-factor code; account locked" : "Wrong two-factor code", ip });
    if (lock) await consumeUserToken(db, challenge!, "mfa", now);
    return { ok: false, reason: lock ? "locked" : "wrong", lockedNow: Boolean(lock) };
  }
  await consumeUserToken(db, challenge!, "mfa", now);
  await db.update(users).set({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: now, updatedAt: now }).where(eq(users.id, u.id));
  const token = await createSession(db, u.id, ip, userAgent, now);
  await audit(db, { userId: u.id, orgId: u.orgId }, { action: "auth.login", entityType: "user", entityId: u.id, summary: via === "recovery" ? "Signed in with a recovery code" : "Signed in (two-factor)", meta: { mfa: via }, ip });
  return { ok: true, token, via, mustChangePassword: u.mustChangePassword };
}
