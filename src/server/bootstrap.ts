import { and, eq } from "drizzle-orm";
import { locationLevels, organizations, rolePermissions, roles, userRoles, users } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { ROLE_UPGRADES, SYSTEM_ROLES } from "@/lib/permissions";
import { DEFAULT_LEVELS } from "./services/locations";
import { hashPassword, passwordProblem } from "./auth/password";
import { audit } from "./audit";

/** Idempotent: creates the organisation, the default hierarchy levels and the starter roles. */
export async function ensureOrganization(db: DbOrTx, opts: { code: string; name: string; prefix?: string }) {
  let [org] = await db.select().from(organizations).where(eq(organizations.code, opts.code));
  if (!org) [org] = await db.insert(organizations).values({ code: opts.code, name: opts.name, assetCodePrefix: opts.prefix ?? "AST" }).returning();
  const levels = await db.select().from(locationLevels).where(eq(locationLevels.orgId, org.id));
  if (!levels.length)
    await db.insert(locationLevels).values(DEFAULT_LEVELS.map((name, i) => ({ orgId: org.id, name, depth: i + 1, allowAssets: i >= 2 })));
  const existing = await db.select().from(roles).where(eq(roles.orgId, org.id));
  for (const t of SYSTEM_ROLES) {
    if (existing.some((r) => r.code === t.code)) continue;
    const [r] = await db.insert(roles).values({ orgId: org.id, code: t.code, name: t.name, description: t.description, isSystem: true }).returning();
    await db.insert(rolePermissions).values(t.permissions.map((p) => ({ roleId: r.id, module: p.split(":")[0], action: p.split(":")[1] })));
  }
  // Roles created just now already have everything; older organisations get later additions once.
  const target = Math.max(0, ...ROLE_UPGRADES.map((u) => u.level));
  if (org.roleUpgradeLevel < target) {
    const all = await db.select().from(roles).where(and(eq(roles.orgId, org.id), eq(roles.isSystem, true)));
    for (const u of ROLE_UPGRADES.filter((x) => x.level > org.roleUpgradeLevel)) {
      const r = all.find((x) => x.code === u.role && existing.some((e) => e.id === x.id));
      if (!r) continue;
      await db
        .insert(rolePermissions)
        .values(u.permissions.map((p) => ({ roleId: r.id, module: p.split(":")[0], action: p.split(":")[1] })))
        .onConflictDoNothing();
    }
    [org] = await db.update(organizations).set({ roleUpgradeLevel: target }).where(eq(organizations.id, org.id)).returning();
  }
  return org;
}

export async function ensureSuperAdmin(db: DbOrTx, orgId: string, opts: { userCode: string; password: string; email?: string | null; fullName?: string }) {
  const any = await db.select({ id: users.id }).from(users).where(eq(users.orgId, orgId)).limit(1);
  if (any.length) return null;
  const problem = passwordProblem(opts.password);
  if (problem) throw new Error(`SEED_ADMIN_PASSWORD: ${problem}`);
  const [role] = await db.select().from(roles).where(and(eq(roles.orgId, orgId), eq(roles.code, "super_admin")));
  const [u] = await db
    .insert(users)
    .values({
      orgId,
      userCode: opts.userCode.toLowerCase(),
      email: opts.email || null,
      fullName: opts.fullName ?? "System Administrator",
      passwordHash: await hashPassword(opts.password),
      status: "active",
      allLocations: true,
      mustChangePassword: true,
    })
    .returning();
  await db.insert(userRoles).values({ userId: u.id, roleId: role.id });
  await audit(db, null, { action: "user.bootstrap", entityType: "user", entityId: u.id, summary: `Created initial super administrator ${u.userCode}` });
  return u;
}
