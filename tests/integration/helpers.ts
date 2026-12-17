import { sql, eq, and } from "drizzle-orm";
import { db } from "@/server/db";
import { runMigrations } from "../../scripts/migrate";
import { ensureOrganization } from "@/server/bootstrap";
import { roles, userRoles, users, userScopes, locationLevels } from "@/db/schema";
import { hashPassword } from "@/server/auth/password";
import { loadActor, type Actor } from "@/server/actor";
import { createNode } from "@/server/services/locations";
import { saveCategory } from "@/server/services/categories";

export const PASSWORD = "Test-Passw0rd!";

export async function resetDatabase() {
  const url = process.env.DATABASE_URL!;
  if (!/test/i.test(url)) throw new Error(`Refusing to wipe a database whose URL does not contain "test": ${url}`);
  await db.execute(sql`drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;`);
  await runMigrations(url);
  return ensureOrganization(db, { code: "TEST", name: "Test Org", prefix: "TST" });
}

let n = 0;
export async function makeUser(orgId: string, roleCode: string, opts: { allLocations?: boolean; scopes?: string[]; status?: "active" | "inactive" | "invited"; employeeId?: string; email?: string } = {}) {
  n++;
  const [role] = await db.select().from(roles).where(and(eq(roles.orgId, orgId), eq(roles.code, roleCode)));
  const [u] = await db
    .insert(users)
    .values({
      orgId,
      userCode: `${roleCode}${n}`,
      employeeId: opts.employeeId ?? null,
      email: opts.email ?? null,
      fullName: `${roleCode} user ${n}`,
      passwordHash: await hashPassword(PASSWORD),
      status: opts.status ?? "active",
      allLocations: opts.allLocations ?? !opts.scopes,
    })
    .returning();
  await db.insert(userRoles).values({ userId: u.id, roleId: role.id });
  for (const s of opts.scopes ?? []) await db.insert(userScopes).values({ userId: u.id, locationId: s });
  return u;
}

export const actorFor = async (userId: string) => (await loadActor(db, userId)) as Actor;

/** Client → Project → two Sites each with Building → Floor → Room, and a category tree. */
export async function buildFixture(orgId: string, admin: Actor) {
  const levels = await db.select().from(locationLevels).where(eq(locationLevels.orgId, orgId)).orderBy(locationLevels.depth);
  const L = (d: number) => levels[d - 1].id;
  const client = await createNode(db, admin, { parentId: null, levelId: L(1), code: "CL1", name: "Client One" });
  const project = await createNode(db, admin, { parentId: client.id, levelId: L(2), code: "PRJ1", name: "Project One" });
  const siteA = await createNode(db, admin, { parentId: project.id, levelId: L(3), code: "SITEA", name: "Site A" });
  const siteB = await createNode(db, admin, { parentId: project.id, levelId: L(3), code: "SITEB", name: "Site B" });
  const roomA = await createNode(db, admin, { parentId: siteA.id, levelId: L(7), code: "RA1", name: "Room A1" });
  const roomA2 = await createNode(db, admin, { parentId: siteA.id, levelId: L(7), code: "RA2", name: "Room A2" });
  const roomB = await createNode(db, admin, { parentId: siteB.id, levelId: L(7), code: "RB1", name: "Room B1" });
  const hvac = await saveCategory(db, admin, null, { code: "HVAC", name: "HVAC", parentId: null, disciplineId: null, defaultUsefulLifeYears: 20, active: true });
  const ahu = await saveCategory(db, admin, null, { code: "HVAC-AHU", name: "AHU", parentId: hvac.id, disciplineId: null, defaultUsefulLifeYears: 18, active: true });
  const ff = await saveCategory(db, admin, null, { code: "FF", name: "Furniture", parentId: null, disciplineId: null, defaultUsefulLifeYears: 10, active: true });
  return { client, project, siteA, siteB, roomA, roomA2, roomB, hvac, ahu, ff };
}

export const baseAsset = (f: Awaited<ReturnType<typeof buildFixture>>, extra: Record<string, unknown> = {}) => ({
  name: "AHU 1",
  categoryId: f.hvac.id,
  subcategoryId: f.ahu.id,
  locationId: f.roomA.id,
  maintenanceClass: "maintainable",
  maintenanceStrategy: "ppm",
  ppmRequired: true,
  maintenanceFrequency: "Monthly",
  ...extra,
});
