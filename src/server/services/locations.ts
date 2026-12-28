import { and, asc, count, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { assets, locationLevels, locationNodes } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, assertCan, canSeePath, scopeFilter } from "@/server/actor";
import { audit } from "@/server/audit";
import { conflict, invalid, notFound, forbidden } from "@/server/errors";
import { diffRecords } from "@/lib/diff";
import { treeOrder } from "@/lib/tree";

export const DEFAULT_LEVELS = ["Client", "Contract / Project", "Property / Site", "Building", "Floor", "Zone / Area", "Room / Location"];

export async function listLevels(db: DbOrTx, actor: Actor) {
  assertCan(actor, "locations:view");
  return db.select().from(locationLevels).where(eq(locationLevels.orgId, actor.orgId)).orderBy(asc(locationLevels.depth));
}

const levelSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(60),
  allowAssets: z.boolean(),
  active: z.boolean(),
});

export async function addLevel(db: DbOrTx, actor: Actor, input: unknown) {
  assertCan(actor, "locations:manage");
  const data = levelSchema.parse(input);
  const [{ max }] = await db
    .select({ max: sql<number>`coalesce(max(${locationLevels.depth}), 0)` })
    .from(locationLevels)
    .where(eq(locationLevels.orgId, actor.orgId));
  const [row] = await db.insert(locationLevels).values({ ...data, orgId: actor.orgId, depth: Number(max) + 1 }).returning();
  await audit(db, actor, { action: "location_level.create", entityType: "location_level", entityId: row.id, summary: `Added level "${row.name}"` });
  return row;
}

export async function updateLevel(db: DbOrTx, actor: Actor, id: string, input: unknown) {
  assertCan(actor, "locations:manage");
  const data = levelSchema.parse(input);
  const [before] = await db.select().from(locationLevels).where(and(eq(locationLevels.id, id), eq(locationLevels.orgId, actor.orgId)));
  if (!before) throw notFound("Level not found");
  if (!data.active && before.active) {
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(locationNodes)
      .where(and(eq(locationNodes.levelId, id), eq(locationNodes.active, true)));
    if (n > 0) throw conflict(`"${before.name}" still has ${n} active location(s). Deactivate them first.`);
  }
  const [row] = await db.update(locationLevels).set({ ...data, updatedAt: new Date() }).where(eq(locationLevels.id, id)).returning();
  await audit(db, actor, {
    action: "location_level.update",
    entityType: "location_level",
    entityId: id,
    summary: `Updated level "${row.name}"`,
    changes: diffRecords(before, row, ["updatedAt", "createdAt"]),
  });
  return row;
}

/**
 * Locations the actor may see: everything inside their scope, plus the ancestors of their scoped
 * nodes (shown for context so the tree makes sense, but not selectable for new assets).
 */
export async function listNodes(db: DbOrTx, actor: Actor, opts: { includeInactive?: boolean } = {}) {
  assertCan(actor, "locations:view");
  const ancestorIds = actor.allLocations
    ? []
    : [...new Set(actor.scopePaths.flatMap((p) => p.split("/").filter(Boolean)))];
  const scoped = scopeFilter(actor, locationNodes.path);
  const visibility = actor.allLocations ? undefined : or(scoped, ancestorIds.length ? inArray(locationNodes.id, ancestorIds) : sql`false`);
  const rows = await db
    .select({
      id: locationNodes.id,
      parentId: locationNodes.parentId,
      levelId: locationNodes.levelId,
      levelName: locationLevels.name,
      depth: locationLevels.depth,
      allowAssets: locationLevels.allowAssets,
      code: locationNodes.code,
      name: locationNodes.name,
      description: locationNodes.description,
      path: locationNodes.path,
      active: locationNodes.active,
      gpsLat: locationNodes.gpsLat,
      gpsLng: locationNodes.gpsLng,
    })
    .from(locationNodes)
    .innerJoin(locationLevels, eq(locationLevels.id, locationNodes.levelId))
    .where(and(eq(locationNodes.orgId, actor.orgId), visibility, opts.includeInactive ? undefined : eq(locationNodes.active, true)))
    .orderBy(asc(locationNodes.path));
  return treeOrder(rows).map((r) => ({ ...r, inScope: canSeePath(actor, r.path) }));
}

/** Assets in each location, everything inside it included, keyed by location id. */
export async function assetCountsByNode(db: DbOrTx, actor: Actor) {
  assertCan(actor, "locations:view");
  const rows = await db
    .select({ path: assets.locationPath, n: count() })
    .from(assets)
    .where(and(eq(assets.orgId, actor.orgId), isNull(assets.archivedAt), scopeFilter(actor, assets.locationPath)))
    .groupBy(assets.locationPath);
  const out = new Map<string, number>();
  for (const r of rows) for (const id of r.path.split("/").filter(Boolean)) out.set(id, (out.get(id) ?? 0) + r.n);
  return out;
}

export type LocationNodeRow = Awaited<ReturnType<typeof listNodes>>[number];

/** Human-readable breadcrumb for a materialised path, e.g. "Client A › Tower 1 › L03". */
export async function pathLabels(db: DbOrTx, paths: string[]) {
  const ids = [...new Set(paths.flatMap((p) => p.split("/").filter(Boolean)))];
  if (!ids.length) return new Map<string, string>();
  const rows = await db.select({ id: locationNodes.id, name: locationNodes.name, code: locationNodes.code }).from(locationNodes).where(inArray(locationNodes.id, ids));
  const byId = new Map(rows.map((r) => [r.id, r]));
  return new Map(
    paths.map((p) => [
      p,
      p
        .split("/")
        .filter(Boolean)
        .map((id) => byId.get(id)?.name ?? "?")
        .join(" › "),
    ]),
  );
}

/** Code path ("CL1/PRJ1/SITE1") for every node, used by imports and exports. */
export async function codePaths(db: DbOrTx, orgId: string) {
  const rows = await db.select({ id: locationNodes.id, code: locationNodes.code, path: locationNodes.path, active: locationNodes.active }).from(locationNodes).where(eq(locationNodes.orgId, orgId));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out = new Map<string, { id: string; codePath: string; path: string; active: boolean }>();
  for (const r of rows) {
    const codePath = r.path
      .split("/")
      .filter(Boolean)
      .map((id) => byId.get(id)?.code ?? "?")
      .join("/");
    out.set(r.id, { id: r.id, codePath, path: r.path, active: r.active });
  }
  return out;
}

const nodeSchema = z.object({
  parentId: z.uuid().nullable(),
  levelId: z.uuid("Choose a level"),
  code: z
    .string()
    .trim()
    .min(1, "Code is required")
    .max(40)
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, "Use letters, numbers, dot, dash or underscore (no spaces or slashes)")
    .transform((s) => s.toUpperCase()),
  name: z.string().trim().min(1, "Name is required").max(200),
  description: z.string().trim().max(1000).nullish().transform((v) => v || null),
  gpsLat: z.number().min(-90).max(90).nullish().transform((v) => v ?? null),
  gpsLng: z.number().min(-180).max(180).nullish().transform((v) => v ?? null),
});

export async function createNode(db: DbOrTx, actor: Actor, input: unknown) {
  assertCan(actor, "locations:create");
  const data = nodeSchema.parse(input);
  const [level] = await db.select().from(locationLevels).where(and(eq(locationLevels.id, data.levelId), eq(locationLevels.orgId, actor.orgId)));
  if (!level || !level.active) throw invalid("That level is not available");

  let parentPath = "/";
  if (data.parentId) {
    const [parent] = await db
      .select({ n: locationNodes, depth: locationLevels.depth })
      .from(locationNodes)
      .innerJoin(locationLevels, eq(locationLevels.id, locationNodes.levelId))
      .where(and(eq(locationNodes.id, data.parentId), eq(locationNodes.orgId, actor.orgId)));
    if (!parent) throw notFound("Parent location not found");
    if (!canSeePath(actor, parent.n.path)) throw forbidden("You can only add locations inside your assigned sites");
    if (!parent.n.active) throw invalid("The parent location is inactive");
    if (level.depth <= parent.depth) throw invalid(`A ${level.name} cannot sit under a level at the same depth or deeper`);
    parentPath = parent.n.path;
  } else {
    if (!actor.allLocations) throw forbidden("Only users with access to all locations can add top-level locations");
    const [{ min }] = await db
      .select({ min: sql<number>`min(${locationLevels.depth})` })
      .from(locationLevels)
      .where(and(eq(locationLevels.orgId, actor.orgId), eq(locationLevels.active, true)));
    if (level.depth !== Number(min)) throw invalid("Top-level locations must be at the first level of the hierarchy");
  }

  const id = crypto.randomUUID();
  const [row] = await db
    .insert(locationNodes)
    .values({ ...data, id, orgId: actor.orgId, path: `${parentPath}${id}/` })
    .returning();
  await audit(db, actor, { action: "location.create", entityType: "location", entityId: id, summary: `Added ${level.name} ${row.code} – ${row.name}` });
  return row;
}

const nodeUpdateSchema = nodeSchema.pick({ code: true, name: true, description: true, gpsLat: true, gpsLng: true }).extend({ active: z.boolean() });

export async function updateNode(db: DbOrTx, actor: Actor, id: string, input: unknown) {
  assertCan(actor, "locations:edit");
  const data = nodeUpdateSchema.parse(input);
  const [before] = await db.select().from(locationNodes).where(and(eq(locationNodes.id, id), eq(locationNodes.orgId, actor.orgId)));
  if (!before || !canSeePath(actor, before.path)) throw notFound("Location not found");
  if (before.active && !data.active) {
    const [{ kids }] = await db
      .select({ kids: sql<number>`count(*)::int` })
      .from(locationNodes)
      .where(and(eq(locationNodes.parentId, id), eq(locationNodes.active, true)));
    if (kids > 0) throw conflict("Deactivate the locations inside it first");
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(assets)
      .where(and(eq(assets.locationId, id), isNull(assets.archivedAt)));
    if (n > 0) throw conflict(`${n} active asset(s) are still at this location. Move or archive them first.`);
  }
  if (!before.active && data.active && before.parentId) {
    const [parent] = await db.select({ active: locationNodes.active }).from(locationNodes).where(eq(locationNodes.id, before.parentId));
    if (!parent?.active) throw conflict("Reactivate the parent location first");
  }
  const [row] = await db.update(locationNodes).set({ ...data, updatedAt: new Date() }).where(eq(locationNodes.id, id)).returning();
  await audit(db, actor, {
    action: "location.update",
    entityType: "location",
    entityId: id,
    summary: `Updated location ${row.code}`,
    changes: diffRecords(before, row, ["updatedAt", "createdAt"]),
  });
  return row;
}

/** Load a node for asset placement: must exist, be active, allow assets and be inside the actor's scope. */
export async function nodeForAsset(db: DbOrTx, actor: Actor, id: string) {
  const [row] = await db
    .select({ n: locationNodes, allowAssets: locationLevels.allowAssets, levelName: locationLevels.name })
    .from(locationNodes)
    .innerJoin(locationLevels, eq(locationLevels.id, locationNodes.levelId))
    .where(and(eq(locationNodes.id, id), eq(locationNodes.orgId, actor.orgId)));
  if (!row || !canSeePath(actor, row.n.path)) throw invalid("Location not found or outside your assigned sites", { locationId: ["Choose a location you have access to"] });
  if (!row.n.active) throw invalid("That location is inactive", { locationId: ["That location is inactive"] });
  if (!row.allowAssets) throw invalid(`Assets cannot be placed directly at ${row.levelName} level`, { locationId: [`Assets cannot be placed at ${row.levelName} level`] });
  return row.n;
}
