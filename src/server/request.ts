import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { db, type Tx } from "@/server/db";
import { loadActor, type Actor } from "@/server/actor";
import { validateSession, SESSION_ABSOLUTE_DAYS } from "@/server/auth/core";
import type { Permission } from "@/lib/permissions";
import { toAppError } from "@/server/errors";

export const SESSION_COOKIE = "fmp_session";

export const getSessionToken = async () => (await cookies()).get(SESSION_COOKIE)?.value ?? null;

/** The signed-in user for this request, re-read from the database (roles and scopes take effect immediately). */
export const getActor = cache(async (): Promise<Actor | null> => {
  const token = await getSessionToken();
  const s = await validateSession(db, token);
  return s ? loadActor(db, s.user.id) : null;
});

/** For pages and server actions: sign-in required, forced password change honoured, permission checked. */
export async function requireActor(perm?: Permission, opts: { allowPasswordChange?: boolean } = {}) {
  const actor = await getActor();
  if (!actor) redirect("/login");
  if (actor.mustChangePassword && !opts.allowPasswordChange) redirect("/account/password");
  if (perm && !actor.permissions.has(perm)) redirect("/forbidden");
  return actor;
}

export async function setSessionCookie(token: string) {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "true",
    path: "/",
    maxAge: SESSION_ABSOLUTE_DAYS * 86400,
  });
}
export const MFA_COOKIE = "fmp_mfa";
export async function setMfaCookie(token: string) {
  (await cookies()).set(MFA_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.COOKIE_SECURE === "true", path: "/", maxAge: 5 * 60 });
}
export const getMfaCookie = async () => (await cookies()).get(MFA_COOKIE)?.value ?? null;
export async function clearMfaCookie() {
  (await cookies()).delete(MFA_COOKIE);
}
export async function clearSessionCookie() {
  (await cookies()).delete(SESSION_COOKIE);
}

export async function clientIp() {
  const h = await headers();
  return (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "").trim() || null;
}

import type { ActionState } from "@/lib/action-state";
export type { ActionState };

/** Runs a server action body and turns failures into a form-friendly result instead of a crash page. */
export async function runAction(fn: () => Promise<ActionState | void>): Promise<ActionState> {
  try {
    return (await fn()) ?? { ok: true };
  } catch (e) {
    // Next.js uses thrown errors for redirect()/notFound(); let those through.
    if (e && typeof e === "object" && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_")) throw e;
    const err = toAppError(e);
    if (err.status >= 500) console.error(e);
    return { ok: false, error: err.message, fieldErrors: err.fieldErrors };
  }
}

/** runAction inside one database transaction: the change, its lifecycle events and its audit rows commit together or not at all. */
export function runTx(fn: (tx: Tx) => Promise<ActionState | void>) {
  return runAction(() => db.transaction(fn));
}
