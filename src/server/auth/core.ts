import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import { sessions, users, userTokens } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { newToken, sha256, verifyPassword } from "./password";

export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MINUTES = 15;
export const SESSION_IDLE_HOURS = 12;
export const SESSION_ABSOLUTE_DAYS = 7;
export const INVITE_TTL_HOURS = 72;
export const RESET_TTL_HOURS = 2;
export const MFA_CHALLENGE_MINUTES = 5;
type TokenPurpose = "invite" | "reset" | "mfa";

export type LoginResult =
  | { ok: true; mfa: false; token: string; userId: string; mustChangePassword: boolean }
  /** Password was right but the account uses two-factor sign-in: no session yet, only a 5-minute challenge. */
  | { ok: true; mfa: true; challenge: string; userId: string }
  | { ok: false; reason: "invalid" | "locked" | "inactive" | "invited"; lockedUntil?: Date };

/** Finds a user by assigned User ID, employee ID or email (all case-insensitive). */
export async function findUserByIdentifier(db: DbOrTx, identifier: string) {
  const id = identifier.trim().toLowerCase();
  if (!id) return null;
  const [u] = await db
    .select()
    .from(users)
    .where(or(sql`lower(${users.userCode}) = ${id}`, sql`lower(${users.employeeId}) = ${id}`, sql`lower(${users.email}) = ${id}`))
    .limit(1);
  return u ?? null;
}

export async function authenticate(
  db: DbOrTx,
  input: { identifier: string; password: string; ip?: string | null; userAgent?: string | null },
  now = new Date(),
): Promise<LoginResult> {
  const user = await findUserByIdentifier(db, input.identifier);
  if (!user) {
    await verifyPassword(input.password, null); // equalise timing
    return { ok: false, reason: "invalid" };
  }
  if (user.lockedUntil && user.lockedUntil > now) return { ok: false, reason: "locked", lockedUntil: user.lockedUntil };

  const good = await verifyPassword(input.password, user.passwordHash);
  if (!good) {
    const failures = user.failedLoginCount + 1;
    const lock = failures >= MAX_FAILED_LOGINS ? new Date(now.getTime() + LOCKOUT_MINUTES * 60000) : null;
    await db
      .update(users)
      .set({ failedLoginCount: lock ? 0 : failures, lockedUntil: lock, updatedAt: now })
      .where(eq(users.id, user.id));
    return lock ? { ok: false, reason: "locked", lockedUntil: lock } : { ok: false, reason: "invalid" };
  }
  // Only reveal account state once the password is proven.
  if (user.status === "inactive") return { ok: false, reason: "inactive" };
  if (user.status === "invited") return { ok: false, reason: "invited" };

  if (user.mfaEnabledAt) {
    // The failure counter carries on into the code step, so guessing codes still ends in a lockout.
    const challenge = await issueUserToken(db, user.id, "mfa", null, now);
    return { ok: true, mfa: true, challenge, userId: user.id };
  }
  await db.update(users).set({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: now, updatedAt: now }).where(eq(users.id, user.id));
  const token = await createSession(db, user.id, input.ip, input.userAgent, now);
  return { ok: true, mfa: false, token, userId: user.id, mustChangePassword: user.mustChangePassword };
}

export async function createSession(db: DbOrTx, userId: string, ip?: string | null, userAgent?: string | null, now = new Date()) {
  const token = newToken();
  await db.insert(sessions).values({
    id: sha256(token),
    userId,
    expiresAt: new Date(now.getTime() + SESSION_IDLE_HOURS * 3600000),
    ip: ip?.slice(0, 64) ?? null,
    userAgent: userAgent?.slice(0, 500) ?? null,
    createdAt: now,
    lastSeenAt: now,
  });
  return token;
}

/** Validates a session token. Inactive users are rejected even if a session row survives. Sliding expiry, capped. */
export async function validateSession(db: DbOrTx, token: string | undefined | null, now = new Date()) {
  if (!token) return null;
  const id = sha256(token);
  const [row] = await db
    .select({ s: sessions, u: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, id), gt(sessions.expiresAt, now)))
    .limit(1);
  if (!row) return null;
  if (row.u.status !== "active") {
    await db.delete(sessions).where(eq(sessions.userId, row.u.id));
    return null;
  }
  const absoluteEnd = row.s.createdAt.getTime() + SESSION_ABSOLUTE_DAYS * 86400000;
  if (now.getTime() > absoluteEnd) {
    await db.delete(sessions).where(eq(sessions.id, id));
    return null;
  }
  if (now.getTime() - row.s.lastSeenAt.getTime() > 5 * 60000) {
    const next = Math.min(now.getTime() + SESSION_IDLE_HOURS * 3600000, absoluteEnd);
    await db.update(sessions).set({ lastSeenAt: now, expiresAt: new Date(next) }).where(eq(sessions.id, id));
  }
  return { sessionId: id, user: row.u };
}

export async function revokeSession(db: DbOrTx, token: string) {
  await db.delete(sessions).where(eq(sessions.id, sha256(token)));
}
export async function revokeAllSessions(db: DbOrTx, userId: string, exceptToken?: string) {
  await db
    .delete(sessions)
    .where(exceptToken ? and(eq(sessions.userId, userId), sql`${sessions.id} <> ${sha256(exceptToken)}`) : eq(sessions.userId, userId));
}

export async function issueUserToken(db: DbOrTx, userId: string, purpose: TokenPurpose, createdBy: string | null, now = new Date()) {
  // Any older unused token for the same purpose stops working.
  await db
    .update(userTokens)
    .set({ usedAt: now })
    .where(and(eq(userTokens.userId, userId), eq(userTokens.purpose, purpose), isNull(userTokens.usedAt)));
  const raw = newToken();
  const ttl = purpose === "invite" ? INVITE_TTL_HOURS : purpose === "reset" ? RESET_TTL_HOURS : MFA_CHALLENGE_MINUTES / 60;
  await db.insert(userTokens).values({ id: sha256(raw), userId, purpose, createdBy, expiresAt: new Date(now.getTime() + ttl * 3600000) });
  return raw;
}

export async function peekUserToken(db: DbOrTx, raw: string, purpose: TokenPurpose, now = new Date()) {
  const [t] = await db
    .select()
    .from(userTokens)
    .where(and(eq(userTokens.id, sha256(raw)), eq(userTokens.purpose, purpose), isNull(userTokens.usedAt), gt(userTokens.expiresAt, now)))
    .limit(1);
  return t ?? null;
}

export async function consumeUserToken(db: DbOrTx, raw: string, purpose: TokenPurpose, now = new Date()) {
  const t = await peekUserToken(db, raw, purpose, now);
  if (!t) return null;
  await db.update(userTokens).set({ usedAt: now }).where(eq(userTokens.id, t.id));
  return t.userId;
}
