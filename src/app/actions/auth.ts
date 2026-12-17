"use server";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { db } from "@/server/db";
import { authenticate, revokeSession } from "@/server/auth/core";
import { audit } from "@/server/audit";
import { clearSessionCookie, clientIp, getSessionToken, requireActor, runTx, setSessionCookie, type ActionState } from "@/server/request";
import { changeOwnPassword, completeTokenPassword } from "@/server/services/users";
import { findUserByIdentifier } from "@/server/auth/core";

export async function loginAction(_: ActionState, form: FormData): Promise<ActionState> {
  const identifier = String(form.get("identifier") ?? "");
  const password = String(form.get("password") ?? "");
  if (!identifier || !password) return { error: "Enter your User ID and password" };
  const ip = await clientIp();
  const r = await authenticate(db, { identifier, password, ip, userAgent: (await headers()).get("user-agent") });
  const u = await findUserByIdentifier(db, identifier);
  await audit(db, u ? { userId: u.id, orgId: u.orgId } : null, {
    action: r.ok ? "auth.login" : `auth.login_failed.${r.reason}`,
    entityType: "user",
    entityId: u?.id ?? null,
    summary: r.ok ? "Signed in" : `Sign-in refused (${r.reason})`,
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
  await setSessionCookie(r.token);
  redirect(r.mustChangePassword ? "/account/password" : "/");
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
