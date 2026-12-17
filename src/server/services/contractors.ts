import { and, asc, count, eq, inArray, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { contractorSites, contractors, locationNodes, users, workOrders } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, assertCan, can, canSeePath } from "@/server/actor";
import { audit } from "@/server/audit";
import { conflict, forbidden, invalid, notFound } from "@/server/errors";
import { zodFieldErrors } from "@/server/validation/asset";
import { diffRecords } from "@/lib/diff";
import { parseIsoDate } from "@/lib/dates";
import { pathLabels } from "./locations";

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);
const optDate = z
  .string()
  .trim()
  .nullish()
  .transform((v) => v || null)
  .refine((v) => v == null || parseIsoDate(v) != null, "Enter a valid date");

const contractorSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2, "Code must be at least 2 characters")
    .max(20)
    .regex(/^[A-Za-z0-9._-]+$/, "Letters, numbers, dot, dash, underscore"),
  name: z.string().trim().min(2, "Name is required").max(200),
  trades: optText(300),
  contactName: optText(120),
  phone: optText(40),
  email: optText(254).refine((v) => v == null || z.email().safeParse(v).success, "Enter a valid email"),
  tradeLicenceNo: optText(60),
  tradeLicenceExpiry: optDate,
  insuranceExpiry: optDate,
  notes: optText(4000),
  locationIds: z.array(z.uuid()).default([]),
});

async function siteRows(db: DbOrTx, ids: string[]) {
  if (!ids.length) return [];
  return db
    .select({ contractorId: contractorSites.contractorId, locationId: locationNodes.id, path: locationNodes.path, name: locationNodes.name })
    .from(contractorSites)
    .innerJoin(locationNodes, eq(locationNodes.id, contractorSites.locationId))
    .where(inArray(contractorSites.contractorId, ids));
}

export async function listContractors(db: DbOrTx, actor: Actor, opts: { includeInactive?: boolean } = {}) {
  assertCan(actor, "contractors:view");
  const rows = await db
    .select()
    .from(contractors)
    .where(and(eq(contractors.orgId, actor.orgId), opts.includeInactive ? undefined : eq(contractors.active, true)))
    .orderBy(asc(contractors.name));
  const ids = rows.map((r) => r.id);
  const sites = await siteRows(db, ids);
  const open = ids.length
    ? await db
        .select({ id: workOrders.contractorId, n: count() })
        .from(workOrders)
        .where(and(inArray(workOrders.contractorId, ids), notInArray(workOrders.status, ["closed", "cancelled"])))
        .groupBy(workOrders.contractorId)
    : [];
  const people = ids.length
    ? await db.select({ id: users.contractorId, n: count() }).from(users).where(inArray(users.contractorId, ids)).groupBy(users.contractorId)
    : [];
  const labels = await pathLabels(db, sites.map((s) => s.path));
  return rows.map((r) => ({
    ...r,
    sites: sites.filter((s) => s.contractorId === r.id).map((s) => ({ id: s.locationId, label: labels.get(s.path) ?? s.name })),
    openWorkOrders: open.find((o) => o.id === r.id)?.n ?? 0,
    users: people.find((p) => p.id === r.id)?.n ?? 0,
  }));
}

/** Contractors to pick from on work orders and schedules (needs no contractor-module rights). */
export async function contractorOptions(db: DbOrTx, actor: Actor) {
  if (!can(actor, "maintenance:view") && !can(actor, "ppm:view") && !can(actor, "contractors:view") && !can(actor, "users:view")) throw forbidden();
  const rows = await db
    .select({ id: contractors.id, name: contractors.name, code: contractors.code })
    .from(contractors)
    .where(and(eq(contractors.orgId, actor.orgId), eq(contractors.active, true), actor.contractorId ? eq(contractors.id, actor.contractorId) : undefined))
    .orderBy(asc(contractors.name));
  return rows;
}

export async function getContractor(db: DbOrTx, actor: Actor, id: string) {
  assertCan(actor, "contractors:view");
  if (!z.uuid().safeParse(id).success) throw notFound("Contractor not found");
  const [c] = await db.select().from(contractors).where(and(eq(contractors.id, id), eq(contractors.orgId, actor.orgId)));
  if (!c) throw notFound("Contractor not found");
  const sites = await siteRows(db, [id]);
  const labels = await pathLabels(db, sites.map((s) => s.path));
  const staff = await db
    .select({ id: users.id, fullName: users.fullName, userCode: users.userCode, status: users.status })
    .from(users)
    .where(eq(users.contractorId, id))
    .orderBy(asc(users.fullName));
  return { ...c, sites: sites.map((s) => ({ id: s.locationId, label: labels.get(s.path) ?? s.name })), staff };
}

/** True if the contractor is engaged on the site containing this location path (no sites set = anywhere). */
export async function contractorCovers(db: DbOrTx, contractorId: string, path: string) {
  const sites = await siteRows(db, [contractorId]);
  return !sites.length || sites.some((s) => path.startsWith(s.path));
}

export async function saveContractor(db: DbOrTx, actor: Actor, id: string | null, input: unknown, ip?: string | null) {
  assertCan(actor, id ? "contractors:edit" : "contractors:create");
  const p = contractorSchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the highlighted fields", zodFieldErrors(p.error));
  const { locationIds, ...data } = p.data;
  const nodes = locationIds.length
    ? await db.select().from(locationNodes).where(and(eq(locationNodes.orgId, actor.orgId), inArray(locationNodes.id, locationIds)))
    : [];
  if (nodes.length !== new Set(locationIds).size) throw invalid("Unknown location", { locationIds: ["One of the sites does not exist"] });
  if (nodes.some((n) => !canSeePath(actor, n.path))) throw forbidden("You can only assign sites you can access");
  const dup = await db
    .select({ id: contractors.id })
    .from(contractors)
    .where(and(eq(contractors.orgId, actor.orgId), sql`lower(${contractors.code}) = lower(${data.code})`, id ? sql`${contractors.id} <> ${id}` : undefined));
  if (dup.length) throw conflict("That contractor code is already used");
  let row;
  if (id) {
    const [before] = await db.select().from(contractors).where(and(eq(contractors.id, id), eq(contractors.orgId, actor.orgId)));
    if (!before) throw notFound("Contractor not found");
    [row] = await db.update(contractors).set({ ...data, updatedAt: new Date() }).where(eq(contractors.id, id)).returning();
    const beforeSites = (await siteRows(db, [id])).map((s) => s.locationId).sort();
    await db.delete(contractorSites).where(eq(contractorSites.contractorId, id));
    const changes = diffRecords(before as Record<string, unknown>, row as Record<string, unknown>, ["updatedAt", "createdAt"]);
    const afterSites = [...new Set(locationIds)].sort();
    if (beforeSites.join() !== afterSites.join()) changes.sites = { from: beforeSites, to: afterSites };
    await audit(db, actor, { action: "contractor.update", entityType: "contractor", entityId: id, summary: `Updated contractor ${row.name}`, changes, ip });
  } else {
    [row] = await db.insert(contractors).values({ ...data, orgId: actor.orgId, createdBy: actor.userId }).returning();
    await audit(db, actor, { action: "contractor.create", entityType: "contractor", entityId: row.id, summary: `Added contractor ${row.name}`, meta: { sites: locationIds }, ip });
  }
  if (locationIds.length) await db.insert(contractorSites).values([...new Set(locationIds)].map((locationId) => ({ contractorId: row.id, locationId })));
  return row;
}

export async function setContractorActive(db: DbOrTx, actor: Actor, id: string, active: boolean, ip?: string | null) {
  assertCan(actor, "contractors:edit");
  if (!z.uuid().safeParse(id).success) throw notFound("Contractor not found");
  const [c] = await db.select().from(contractors).where(and(eq(contractors.id, id), eq(contractors.orgId, actor.orgId)));
  if (!c) throw notFound("Contractor not found");
  if (c.active === active) return c;
  if (!active) {
    const [{ n }] = await db
      .select({ n: count() })
      .from(workOrders)
      .where(and(eq(workOrders.contractorId, id), notInArray(workOrders.status, ["closed", "cancelled", "completed"])));
    if (n) throw conflict(`${c.name} still has ${n} open work order(s). Reassign or finish them first.`);
  }
  const [row] = await db.update(contractors).set({ active, updatedAt: new Date() }).where(eq(contractors.id, id)).returning();
  await audit(db, actor, { action: active ? "contractor.activate" : "contractor.deactivate", entityType: "contractor", entityId: id, summary: `${active ? "Reactivated" : "Deactivated"} contractor ${c.name}`, ip });
  return row;
}
