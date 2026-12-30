"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/server/db";
import { clientIp, requireActor, runTx, type ActionState } from "@/server/request";
import { adminIssueReset, deleteRole, getUser, inviteUser, saveRole, setUserActive, unlockUser, updateUser } from "@/server/services/users";
import { emailInvitation, emailResetLink } from "@/server/services/password-reset";
import { adminResetMfa } from "@/server/services/mfa";

const appUrl = () => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");

function userPayload(f: FormData) {
  const s = (k: string) => (typeof f.get(k) === "string" ? String(f.get(k)).trim() : "");
  return {
    userCode: s("userCode"),
    employeeId: s("employeeId") || null,
    email: s("email") || null,
    fullName: s("fullName"),
    jobTitle: s("jobTitle") || null,
    roleIds: f.getAll("roleIds").map(String),
    allLocations: f.get("allLocations") === "on",
    locationIds: f.getAll("locationIds").map(String),
    contractorId: s("contractorId") || null,
  };
}

export async function inviteUserAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("users:create");
  return runTx(async (tx) => {
    const { user, token } = await inviteUser(tx, actor, userPayload(f), await clientIp());
    const emailed = await emailInvitation(tx, user, token, actor.fullName);
    revalidatePath("/admin/users");
    return { ok: true, message: `Invited ${user.fullName}.${emailed ? ` The link has also been emailed to ${user.email}.` : ""}`, data: { link: `${appUrl()}/invite/${token}`, userId: user.id } };
  });
}

export async function updateUserAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("users:edit");
  const id = String(f.get("id"));
  const res = await runTx(async (tx) => {
    await updateUser(tx, actor, id, userPayload(f), await clientIp());
    return { ok: true, message: "Saved. Changes apply on the user's next page load." };
  });
  revalidatePath(`/admin/users/${id}`);
  return res;
}

export async function setActiveAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("users:manage");
  const id = String(f.get("id"));
  const res = await runTx(async (tx) => {
    await setUserActive(tx, actor, id, f.get("active") === "true", await clientIp());
  });
  revalidatePath(`/admin/users/${id}`);
  return res;
}

export async function unlockAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("users:edit");
  const id = String(f.get("id"));
  const res = await runTx(async (tx) => {
    await unlockUser(tx, actor, id, await clientIp());
  });
  revalidatePath(`/admin/users/${id}`);
  return res;
}

export async function resetLinkAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("users:edit");
  const id = String(f.get("id"));
  return runTx(async (tx) => {
    const { token, purpose } = await adminIssueReset(tx, actor, id, await clientIp());
    const u = await getUser(tx, actor, id);
    const emailed = purpose === "invite" ? await emailInvitation(tx, u, token, actor.fullName) : await emailResetLink(tx, u, token);
    revalidatePath(`/admin/users/${id}`);
    const sent = emailed ? ` Also emailed to ${u.email}.` : "";
    return { ok: true, message: purpose === "invite" ? `New invitation link (valid 72 hours).${sent}` : `Password reset link (valid 2 hours). The user has been signed out everywhere.${sent}`, data: { link: `${appUrl()}/${purpose}/${token}` } };
  });
}

export async function saveRoleAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("users:manage");
  const id = (f.get("id") as string) || null;
  let created = "";
  const res = await runTx(async (tx) => {
    const r = await saveRole(tx, actor, id, { name: String(f.get("name") ?? ""), description: String(f.get("description") ?? ""), permissions: f.getAll("perm").map(String) }, await clientIp());
    if (!id) created = r.id;
    return { ok: true, message: "Role saved. Users with this role get the new permissions on their next page load." };
  });
  revalidatePath("/admin/roles");
  if (res.ok && created) redirect(`/admin/roles?role=${created}&created=1`);
  return res;
}

export async function deleteRoleAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("users:manage");
  const res = await runTx(async (tx) => {
    await deleteRole(tx, actor, String(f.get("id")), await clientIp());
    return { ok: true };
  });
  if (!res.ok) return res;
  revalidatePath("/admin/roles");
  redirect("/admin/roles?deleted=1");
}

export async function resetMfaAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("users:edit");
  const id = String(f.get("id"));
  const res = await runTx(async (tx) => {
    await adminResetMfa(tx, actor, id, await clientIp());
    return { ok: true, message: "Two-factor sign-in switched off. They can set it up again after signing in." };
  });
  revalidatePath(`/admin/users/${id}`);
  return res;
}
