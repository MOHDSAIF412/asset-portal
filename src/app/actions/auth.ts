"use server";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { db } from "@/server/db";
import { authenticate, revokeSession } from "@/server/auth/core";
import { completeMfaLogin } from "@/server/services/mfa";
import { requestPasswordReset } from "@/server/services/password-reset";
import { audit } from "@/server/audit";
import { IP_WINDOW_MINUTES, loginThrottle } from "@/server/auth/throttle";
import { clearMfaCookie, clearSessionCookie, clientIp, getMfaCookie, getSessionToken, requireActor, runTx, setMfaCookie, setSessionCookie, type ActionState } from "@/server/request";
import { changeOwnPassword, completeTokenPassword } from "@/server/services/users";
import { findUserByIdentifier } from "@/server/auth/core";
import { scanReturn } from "@/lib/labels";

export async function loginAction(_: ActionState, form: FormData): Promise<ActionState> {
  const identifier = String(form.get("identifier") ?? "");
  const password = String(form.get("password") ?? "");
  const next = scanReturn(form.get("next"));
  if (!identifier || !password) return { error: "Enter your User ID and password" };
  const ip = await clientIp();
  if (!loginThrottle.take(ip)) return { error: `Too many failed sign-ins from this network. Wait ${IP_WINDOW_MINUTES} minutes and try again.` };
  const r = await authenticate(db, { identifier, password, ip, userAgent: (await headers()).get("user-agent") });
  if (r.ok) loginThrottle.refund(ip);
  const u = await findUserByIdentifier(db, identifier);
  await audit(db, u ? { userId: u.id, orgId: u.orgId } : null, {
    action: r.ok ? (r.mfa ? "auth.password_ok_mfa_pending" : "auth.login") : `auth.login_failed.${r.reason}`,
    entityType: "user",
    entityId: u?.id ?? null,
    summary: r.ok ? (r.mfa ? "Password accepted; waiting for the two-factor code" : "Signed in") : `Sign-in refused (${r.reason})`,
    meta: u ? undefined : { identifier: identifier.slice(0, 60) },
    ip,
  });
  if (!r.ok) {
    if (r.reason === "locked")
      return { error: `Too many failed attempts. This account is locked until ${r.lockedUntil?.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Dubai" })} (Gulf time). Ask an administrator to unlock it sooner.` };
    if (r.reason === "inactive") return { error: "This account has been deactivated. Contact your administrator." };
    if (r.reason === "invited") return { error: "This account hasn't been activated. Use the invitation link you were sent." };
    return { error: "User ID or password is incorrect" };
  }
  if (r.mfa) {
    await setMfaCookie(r.challenge);
    redirect(next ? `/login/mfa?next=${encodeURIComponent(next)}` : "/login/mfa");
  }
  await setSessionCookie(r.token);
  redirect(r.mustChangePassword ? "/account/password" : (next ?? "/"));
}

/** Second step of sign-in for accounts with two-factor on. Wrong codes count towards the same lockout as passwords. */
export async function mfaLoginAction(_: ActionState, form: FormData): Promise<ActionState> {
  const raw = await getMfaCookie();
  const ip = await clientIp();
  const ua = (await headers()).get("user-agent");
  const r = await db.transaction((tx) => completeMfaLogin(tx, raw, String(form.get("code") ?? ""), ip, ua));
  if (!r.ok) {
    switch (r.reason) {
      case "expired":
        await clearMfaCookie();
        return { error: "This sign-in has expired. Start again with your password." };
      case "inactive":
        return { error: "This account can't sign in." };
      case "locked":
        if (r.lockedNow) await clearMfaCookie();
        return { error: r.lockedNow ? "Too many failed attempts. This account is locked for 15 minutes." : "Too many failed attempts. This account is locked for now; try again later or ask an administrator." };
      case "empty":
        return { fieldErrors: { code: ["Enter the 6-digit code"] } };
      default:
        return { fieldErrors: { code: ["That code didn't match. Use the newest code from your app, or a recovery code."] } };
    }
  }
  await clearMfaCookie();
  await setSessionCookie(r.token);
  redirect(r.mustChangePassword ? "/account/password" : r.via === "recovery" ? "/account/security?recovery=1" : (scanReturn(form.get("next")) ?? "/"));
}

export async function forgotPasswordAction(_: ActionState, form: FormData): Promise<ActionState> {
  const identifier = String(form.get("identifier") ?? "").trim();
  if (!identifier) return { fieldErrors: { identifier: ["Enter your user ID, employee ID or email"] } };
  const ip = await clientIp();
  await db.transaction((tx) => requestPasswordReset(tx, identifier, ip));
  return { ok: true, message: "If that account exists and has an email address, a reset link is on its way. It is valid for 2 hours." };
}

export async function logoutAction() {
  const token = await getSessionToken();
  if (token) {
    const actor = await requireActor(undefined, { allowPasswordChange: true }).catch(() => null);
    await revokeSession(db, token);
    if (actor) await audit(db, actor, { action: "auth.logout", entityType: "user", entityId: actor.userId, summary: "Signed out" });
  }
  await clearSessionCookie();
  redirect("/login");
}

export async function setPasswordFromTokenAction(_: ActionState, form: FormData): Promise<ActionState> {
  const token = String(form.get("token") ?? "");
  const purpose = form.get("purpose") === "invite" ? "invite" : "reset";
  const pw = String(form.get("password") ?? "");
  if (pw !== String(form.get("confirm") ?? "")) return { fieldErrors: { confirm: ["Passwords don't match"] } };
  const res = await runTx(async (tx) => {
    await completeTokenPassword(tx, token, purpose, pw);
  });
  if (!res.ok) return res;
  redirect("/login?set=1");
}

export async function changePasswordAction(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await requireActor(undefined, { allowPasswordChange: true });
  const next = String(form.get("password") ?? "");
  if (next !== String(form.get("confirm") ?? "")) return { fieldErrors: { confirm: ["Passwords don't match"] } };
  const res = await runTx(async (tx) => {
    await changeOwnPassword(tx, actor, String(form.get("current") ?? ""), next, (await getSessionToken()) ?? undefined);
  });
  if (!res.ok) return res;
  redirect("/?pw=1");
}
