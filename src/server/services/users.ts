import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { contractors, locationNodes, rolePermissions, roles, sessions, userRoles, users, userScopes } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, assertCan, canSeePath } from "@/server/actor";
import { audit } from "@/server/audit";
import { conflict, forbidden, invalid, notFound } from "@/server/errors";
import { zodFieldErrors } from "@/server/validation/asset";
import { hashPassword, passwordProblem, verifyPassword } from "@/server/auth/password";
import { consumeUserToken, issueUserToken, revokeAllSessions } from "@/server/auth/core";
import { diffRecords } from "@/lib/diff";
import { ACTIONS, MODULES, isChecked, isPermission } from "@/lib/permissions";

const optStr = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);

const userSchema = z.object({
  userCode: z
    .string()
    .trim()
    .min(2, "User ID must be at least 2 characters")
    .max(40)
    .regex(/^[A-Za-z0-9._-]+$/, "User ID: letters, numbers, dot, dash, underscore")
    .transform((s) => s.toLowerCase()),
  employeeId: optStr(40),
  email: z
    .string()
    .trim()
    .max(254)
    .nullish()
    .transform((v) => v || null)
    .refine((v) => v == null || z.email().safeParse(v).success, "Enter a valid email"),
  fullName: z.string().trim().min(2, "Full name is required").max(120),
  jobTitle: optStr(120),
  roleIds: z.array(z.uuid()).min(1, "Assign at least one role"),
  allLocations: z.boolean(),
  locationIds: z.array(z.uuid()).default([]),
  /** The contractor company this person works for. Contractor staff only see that company's work orders. */
  contractorId: z.uuid().nullish().or(z.literal("")).transform((v) => v || null),
});

async function assertContractor(db: DbOrTx, actor: Actor, data: { contractorId: string | null; roleIds: string[] }, roleRows: { code: string }[]) {
  if (data.contractorId) {
    const [c] = await db.select().from(contractors).where(and(eq(contractors.id, data.contractorId), eq(contractors.orgId, actor.orgId)));
    if (!c) throw invalid("Unknown contractor", { contractorId: ["Choose a contractor from the list"] });
  } else if (roleRows.some((r) => r.code === "contractor")) {
    throw invalid("Choose the contractor company", { contractorId: ["People with the Contractor role must belong to a contractor company"] });
  }
}

/** A user may only hand out permissions they themselves hold. Prevents privilege escalation. */
export async function assertCanGrantRoles(db: DbOrTx, actor: Actor, roleIds: string[]) {
  const rows = await db.select().from(roles).where(and(eq(roles.orgId, actor.orgId), inArray(roles.id, roleIds)));
  if (rows.length !== new Set(roleIds).size) throw invalid("Unknown role", { roleIds: ["One of the roles does not exist"] });
  const perms = await db.select().from(rolePermissions).where(inArray(rolePermissions.roleId, roleIds));
  const missing = perms.filter((p) => !actor.permissions.has(`${p.module}:${p.action}`));
  if (missing.length) throw forbidden("You can't assign a role that has more permissions than you do");
  return rows;
}

async function assertScopes(db: DbOrTx, actor: Actor, data: { allLocations: boolean; locationIds: string[] }) {
  if (data.allLocations) {
    if (!actor.allLocations) throw forbidden("You can't grant access to all locations because you don't have it");
    return;
  }
  if (!data.locationIds.length) throw invalid("Choose the sites this user can access", { locationIds: ["Choose at least one location, or tick All locations"] });
  const nodes = await db.select().from(locationNodes).where(and(eq(locationNodes.orgId, actor.orgId), inArray(locationNodes.id, data.locationIds)));
  if (nodes.length !== new Set(data.locationIds).size) throw invalid("Unknown location", { locationIds: ["One of the locations does not exist"] });
  if (nodes.some((n) => !canSeePath(actor, n.path))) throw forbidden("You can only grant access to locations you can access");
}

export async function listUsers(db: DbOrTx, actor: Actor) {
  assertCan(actor, "users:view");
  const rows = await db.select().from(users).where(eq(users.orgId, actor.orgId)).orderBy(asc(users.fullName));
  const ur = await db
    .select({ userId: userRoles.userId, id: roles.id, name: roles.name })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(eq(roles.orgId, actor.orgId))
    .orderBy(asc(roles.name));
  const sc = await db
    .select({ userId: userScopes.userId, name: locationNodes.name })
    .from(userScopes)
    .innerJoin(locationNodes, eq(locationNodes.id, userScopes.locationId))
    .where(eq(locationNodes.orgId, actor.orgId))
    .orderBy(asc(locationNodes.name));
  return rows.map(({ passwordHash: _ph, mfaSecretEnc: _m, mfaRecoveryHashes: _r, mfaLastStep: _l, ...u }) => {
    void _m;
    void _r;
    void _l;
    return { ...u, hasPassword: Boolean(_ph), mfaEnabled: Boolean(u.mfaEnabledAt), roles: ur.filter((r) => r.userId === u.id).map(({ id, name }) => ({ id, name })), locations: sc.filter((s) => s.userId === u.id).map((s) => s.name) };
  });
}

export async function getUser(db: DbOrTx, actor: Actor, id: string) {
  assertCan(actor, "users:view");
  if (!z.uuid().safeParse(id).success) throw notFound("User not found");
  const [u] = await db.select().from(users).where(and(eq(users.id, id), eq(users.orgId, actor.orgId)));
  if (!u) throw notFound("User not found");
  const r = await db.select({ roleId: userRoles.roleId }).from(userRoles).where(eq(userRoles.userId, id));
  const s = await db.select({ locationId: userScopes.locationId }).from(userScopes).where(eq(userScopes.userId, id));
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(sessions).where(and(eq(sessions.userId, id), sql`${sessions.expiresAt} > now()`));
  const { passwordHash, mfaSecretEnc: _m, mfaRecoveryHashes: _r, mfaLastStep: _l, ...rest } = u;
  void _m;
  void _r;
  void _l;
  return { ...rest, hasPassword: Boolean(passwordHash), mfaEnabled: Boolean(u.mfaEnabledAt), roleIds: r.map((x) => x.roleId), locationIds: s.map((x) => x.locationId), activeSessions: n };
}

/** Creates the account in "invited" state and returns a one-time link for the user to set their password. */
export async function inviteUser(db: DbOrTx, actor: Actor, input: unknown, ip?: string | null) {
  assertCan(actor, "users:create");
  const parsed = userSchema.safeParse(input);
  if (!parsed.success) throw invalid("Please correct the highlighted fields", zodFieldErrors(parsed.error));
  const data = parsed.data;
  const roleRows = await assertCanGrantRoles(db, actor, data.roleIds);
  await assertScopes(db, actor, data);
  await assertContractor(db, actor, data, roleRows);
  const [u] = await db
    .insert(users)
    .values({
      orgId: actor.orgId,
      userCode: data.userCode,
      employeeId: data.employeeId,
      email: data.email,
      fullName: data.fullName,
      jobTitle: data.jobTitle,
      allLocations: data.allLocations,
      contractorId: data.contractorId,
      status: "invited",
    })
    .returning();
  await db.insert(userRoles).values(data.roleIds.map((roleId) => ({ userId: u.id, roleId })));
  if (!data.allLocations) await db.insert(userScopes).values(data.locationIds.map((locationId) => ({ userId: u.id, locationId })));
  const token = await issueUserToken(db, u.id, "invite", actor.userId);
  await audit(db, actor, { action: "user.invite", entityType: "user", entityId: u.id, summary: `Invited ${u.fullName} (${u.userCode})`, meta: { roleIds: data.roleIds, allLocations: data.allLocations, locationIds: data.locationIds }, ip });
  return { user: u, token };
}

export async function updateUser(db: DbOrTx, actor: Actor, id: string, input: unknown, ip?: string | null) {
  assertCan(actor, "users:edit");
  const parsed = userSchema.safeParse(input);
  if (!parsed.success) throw invalid("Please correct the highlighted fields", zodFieldErrors(parsed.error));
  const data = parsed.data;
  const before = await getUser(db, actor, id);
  if (id === actor.userId && (data.roleIds.sort().join() !== before.roleIds.sort().join() || data.allLocations !== before.allLocations))
    throw forbidden("You can't change your own roles or location access. Ask another administrator.");
  const roleRows = await assertCanGrantRoles(db, actor, data.roleIds);
  await assertContractor(db, actor, data, roleRows);
  // The actor must also hold every permission of the roles being removed, or they could strip a more senior admin.
  await assertCanGrantRoles(db, actor, before.roleIds);
  await assertScopes(db, actor, data);
  const [u] = await db
    .update(users)
    .set({ userCode: data.userCode, employeeId: data.employeeId, email: data.email, fullName: data.fullName, jobTitle: data.jobTitle, allLocations: data.allLocations, contractorId: data.contractorId, updatedAt: new Date() })
    .where(eq(users.id, id))
    .returning();
  await db.delete(userRoles).where(eq(userRoles.userId, id));
  await db.insert(userRoles).values(data.roleIds.map((roleId) => ({ userId: id, roleId })));
  await db.delete(userScopes).where(eq(userScopes.userId, id));
  if (!data.allLocations) await db.insert(userScopes).values(data.locationIds.map((locationId) => ({ userId: id, locationId })));
  const changes = diffRecords(
    { ...before, roleIds: [...before.roleIds].sort(), locationIds: [...before.locationIds].sort() },
    { ...u, roleIds: [...data.roleIds].sort(), locationIds: data.allLocations ? [] : [...data.locationIds].sort() },
    ["updatedAt", "createdAt", "activeSessions", "hasPassword", "passwordHash", "lastLoginAt", "failedLoginCount", "lockedUntil"],
  );
  await audit(db, actor, { action: "user.update", entityType: "user", entityId: id, summary: `Updated ${u.fullName}`, changes, ip });
  return u;
}

export async function setUserActive(db: DbOrTx, actor: Actor, id: string, active: boolean, ip?: string | null) {
  assertCan(actor, "users:manage");
  if (id === actor.userId) throw forbidden("You can't deactivate your own account");
  const before = await getUser(db, actor, id);
  await assertCanGrantRoles(db, actor, before.roleIds);
  if (active && !before.hasPassword) throw conflict("This user hasn't set a password yet. Send a new invitation instead.");
  await db.update(users).set({ status: active ? "active" : "inactive", updatedAt: new Date() }).where(eq(users.id, id));
  if (!active) await revokeAllSessions(db, id);
  await audit(db, actor, { action: active ? "user.activate" : "user.deactivate", entityType: "user", entityId: id, summary: `${active ? "Activated" : "Deactivated"} ${before.fullName}`, ip });
}

export async function unlockUser(db: DbOrTx, actor: Actor, id: string, ip?: string | null) {
  assertCan(actor, "users:edit");
  const u = await getUser(db, actor, id);
  await db.update(users).set({ lockedUntil: null, failedLoginCount: 0, updatedAt: new Date() }).where(eq(users.id, id));
  await audit(db, actor, { action: "user.unlock", entityType: "user", entityId: id, summary: `Unlocked ${u.fullName}`, ip });
}

/** Admin-issued reset: returns a one-time link valid for 2 hours. Existing sessions are signed out. */
export async function adminIssueReset(db: DbOrTx, actor: Actor, id: string, ip?: string | null) {
  assertCan(actor, "users:edit");
  const u = await getUser(db, actor, id);
  await assertCanGrantRoles(db, actor, u.roleIds);
  if (u.status === "inactive") throw conflict("Activate the account first");
  const purpose = u.status === "invited" ? "invite" : "reset";
  const token = await issueUserToken(db, id, purpose, actor.userId);
  if (purpose === "reset") await revokeAllSessions(db, id);
  await audit(db, actor, { action: purpose === "invite" ? "user.reinvite" : "user.reset_issued", entityType: "user", entityId: id, summary: `${purpose === "invite" ? "Re-sent invitation to" : "Issued password reset for"} ${u.fullName}`, ip });
  return { token, purpose };
}

/** Used by /invite/[token] and /reset/[token]. */
export async function completeTokenPassword(db: DbOrTx, raw: string, purpose: "invite" | "reset", password: string) {
  const problem = passwordProblem(password);
  if (problem) throw invalid(problem, { password: [problem] });
  const userId = await consumeUserToken(db, raw, purpose);
  if (!userId) throw invalid("This link has expired or was already used. Ask your administrator for a new one.");
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  if (!u || u.status === "inactive") throw invalid("This account is not active");
  await db
    .update(users)
    .set({ passwordHash: await hashPassword(password), status: "active", mustChangePassword: false, failedLoginCount: 0, lockedUntil: null, updatedAt: new Date() })
    .where(eq(users.id, userId));
  await revokeAllSessions(db, userId);
  await audit(db, { userId, orgId: u.orgId }, { action: purpose === "invite" ? "user.activated_via_invite" : "user.password_reset", entityType: "user", entityId: userId, summary: `${u.fullName} set a password` });
  return u;
}

export async function changeOwnPassword(db: DbOrTx, actor: Actor, current: string, next: string, keepToken?: string) {
  const [u] = await db.select().from(users).where(eq(users.id, actor.userId));
  if (!u || !(await verifyPassword(current, u.passwordHash))) throw invalid("Current password is incorrect", { current: ["Current password is incorrect"] });
  const problem = passwordProblem(next);
  if (problem) throw invalid(problem, { password: [problem] });
  if (current === next) throw invalid("Choose a different password", { password: ["New password must be different"] });
  await db.update(users).set({ passwordHash: await hashPassword(next), mustChangePassword: false, updatedAt: new Date() }).where(eq(users.id, u.id));
  await revokeAllSessions(db, u.id, keepToken);
  await audit(db, actor, { action: "user.password_change", entityType: "user", entityId: u.id, summary: "Changed own password" });
}

/* Roles and the permission matrix ---------------------------------- */

export async function listRoles(db: DbOrTx, actor: Actor) {
  assertCan(actor, "users:view");
  const rs = await db.select().from(roles).where(eq(roles.orgId, actor.orgId)).orderBy(asc(roles.name));
  const ps = rs.length ? await db.select().from(rolePermissions).where(inArray(rolePermissions.roleId, rs.map((r) => r.id))) : [];
  const counts = await db
    .select({ roleId: userRoles.roleId, n: sql<number>`count(*)::int` })
    .from(userRoles)
    .groupBy(userRoles.roleId);
  return rs.map((r) => ({
    ...r,
    permissions: ps.filter((p) => p.roleId === r.id).map((p) => `${p.module}:${p.action}`),
    userCount: counts.find((c) => c.roleId === r.id)?.n ?? 0,
  }));
}

const roleSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(300).nullish().transform((v) => v || null),
  permissions: z.array(z.string()).refine((ps) => ps.every(isPermission), "Unknown permission"),
});

export async function saveRole(db: DbOrTx, actor: Actor, id: string | null, input: unknown, ip?: string | null) {
  assertCan(actor, "users:manage");
  const data = roleSchema.parse(input);
  const notHeld = data.permissions.filter((p) => !actor.permissions.has(p));
  if (notHeld.length) throw forbidden("You can't grant permissions you don't hold yourself");
  if (!id) {
    const code = data.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || "role";
    const [r] = await db.insert(roles).values({ orgId: actor.orgId, code, name: data.name, description: data.description }).returning();
    if (data.permissions.length)
      await db.insert(rolePermissions).values(data.permissions.map((p) => ({ roleId: r.id, module: p.split(":")[0], action: p.split(":")[1] })));
    await audit(db, actor, { action: "role.create", entityType: "role", entityId: r.id, summary: `Created role ${r.name}`, meta: { permissions: data.permissions }, ip });
    return r;
  }
  const [before] = await db.select().from(roles).where(and(eq(roles.id, id), eq(roles.orgId, actor.orgId)));
  if (!before) throw notFound("Role not found");
  if (before.code === "super_admin") throw forbidden("The System Super Administrator role always has every permission");
  const old = (await db.select().from(rolePermissions).where(eq(rolePermissions.roleId, id))).map((p) => `${p.module}:${p.action}`);
  // Permissions nothing checks yet have no tick box, so the form can't send them. Keep them as they were.
  const permissions = [...new Set([...data.permissions, ...old.filter((p) => !isChecked(p))])];
  const removedNotHeld = old.filter((p) => !permissions.includes(p) && !actor.permissions.has(p));
  if (removedNotHeld.length) throw forbidden("You can't remove permissions you don't hold yourself");
  const [r] = await db.update(roles).set({ name: data.name, description: data.description, updatedAt: new Date() }).where(eq(roles.id, id)).returning();
  await db.delete(rolePermissions).where(eq(rolePermissions.roleId, id));
  if (permissions.length)
    await db.insert(rolePermissions).values(permissions.map((p) => ({ roleId: id, module: p.split(":")[0], action: p.split(":")[1] })));
  const added = permissions.filter((p) => !old.includes(p));
  const removed = old.filter((p) => !permissions.includes(p));
  await audit(db, actor, { action: "role.update", entityType: "role", entityId: id, summary: `Updated role ${r.name}`, meta: { added, removed }, ip });
  return r;
}

/** Removes a role made here. The ten starter roles stay, and so does any role someone still has. */
export async function deleteRole(db: DbOrTx, actor: Actor, id: string, ip?: string | null) {
  assertCan(actor, "users:manage");
  if (!z.uuid().safeParse(id).success) throw notFound("Role not found");
  // The row lock makes a simultaneous assignment wait, so the count below can't go stale.
  const [r] = await db.select().from(roles).where(and(eq(roles.id, id), eq(roles.orgId, actor.orgId))).for("update");
  if (!r) throw notFound("Role not found");
  if (r.isSystem) throw forbidden("Built-in roles can't be deleted");
  await assertCanGrantRoles(db, actor, [id]);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(userRoles).where(eq(userRoles.roleId, id));
  if (n) throw conflict(`${n} user${n === 1 ? " has" : "s have"} this role. Give them another role first.`);
  await db.delete(rolePermissions).where(eq(rolePermissions.roleId, id));
  await db.delete(roles).where(eq(roles.id, id));
  await audit(db, actor, { action: "role.delete", entityType: "role", entityId: id, summary: `Deleted role ${r.name}`, ip });
}

export const PERMISSION_CATALOGUE = { modules: MODULES, actions: ACTIONS };
