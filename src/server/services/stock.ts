import { and, asc, count, desc, eq, gt, gte, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { assetCategories, assets, locationNodes, spareParts, stockMovements, users, workOrders } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, assertCan, can, canSeePath, scopeFilter } from "@/server/actor";
import { audit } from "@/server/audit";
import { conflict, forbidden, invalid, notFound } from "@/server/errors";
import { zodFieldErrors } from "@/server/validation/asset";
import { diffRecords } from "@/lib/diff";
import { addDays, todayIso } from "@/lib/dates";
import { keys, PART_UNIT, quantity, WORK_STATUS } from "@/lib/domain";
import { pathLabels } from "./locations";
import { notify, usersWhoCan } from "./notifications";
import { stockUsedOn } from "./stock-usage";
import { allowedActions, getMaintenanceSettings, loadWo, logUpdate } from "./work-orders";

/*
 * Spare parts stock. A count changes only through move(), which locks the part, writes the movement and
 * the new balance together, and refuses to go below zero.
 *
 * A part kept at a location follows the actor's location scope. A part without a location is in the
 * central store: anyone with stock access sees it and can use it on a job, but only people with access to
 * all locations can change it.
 */

type Part = typeof spareParts.$inferSelect;
const round = (n: number) => Math.round(n * 100) / 100;
const esc = (s: string) => `%${s.replace(/[%_\\]/g, (m) => "\\" + m)}%`;
export const CENTRAL_STORE = "Central store";

const visible = (actor: Actor): SQL | undefined => (actor.allLocations ? undefined : or(isNull(spareParts.locationId), scopeFilter(actor, locationNodes.path)));
const isShort = and(eq(spareParts.active, true), sql`${spareParts.onHand} < ${spareParts.minLevel}`);
/** May this person change the part itself (details, deliveries, counts), given where it is kept? */
const inCharge = (actor: Actor, path: string | null) => (path ? canSeePath(actor, path) : actor.allLocations);

async function loadPart(db: DbOrTx, actor: Actor, id: string, forUpdate = false) {
  assertCan(actor, "stock:view");
  if (!z.uuid().safeParse(id).success) throw notFound("Spare part not found");
  const q = db
    .select({ part: spareParts, path: locationNodes.path })
    .from(spareParts)
    .leftJoin(locationNodes, eq(locationNodes.id, spareParts.locationId))
    .where(and(eq(spareParts.id, id), eq(spareParts.orgId, actor.orgId), visible(actor)));
  const [row] = forUpdate ? await q.for("update", { of: spareParts }) : await q;
  if (!row) throw notFound("Spare part not found");
  return row;
}
async function loadForChange(db: DbOrTx, actor: Actor, id: string) {
  assertCan(actor, "stock:edit");
  const row = await loadPart(db, actor, id, true);
  if (!inCharge(actor, row.path)) throw forbidden("Only people with access to all locations can change the central store");
  return row;
}

type Move = { kind: (typeof stockMovements.$inferInsert)["kind"]; quantity: number; workOrderId?: string; reference?: string | null; note?: string | null };

/** `part` must have been read with a row lock in the same transaction. */
async function move(db: DbOrTx, actor: Actor, { part, path }: { part: Part; path: string | null }, m: Move) {
  const balance = round(part.onHand + m.quantity);
  if (balance < 0) throw invalid(`Only ${quantity(part.onHand, part.unit)} in stock`, { quantity: [`Only ${quantity(part.onHand, part.unit)} in stock`] });
  await db.insert(stockMovements).values({ ...m, sparePartId: part.id, balance, by: actor.userId });
  await db.update(spareParts).set({ onHand: balance, updatedAt: new Date() }).where(eq(spareParts.id, part.id));
  // Tell the people who can reorder, once, at the moment the count drops through the minimum.
  if (part.active && part.minLevel != null && part.onHand >= part.minLevel && balance < part.minLevel) {
    const to = (await usersWhoCan(db, actor.orgId, "stock:edit", path ?? "")).filter((u) => u !== actor.userId);
    await notify(db, actor.orgId, to, {
      kind: "stock_short",
      title: `${part.name} is below its minimum`,
      body: `${quantity(balance, part.unit)} left, minimum ${quantity(part.minLevel, part.unit)}`,
      link: `/spare-parts/${part.id}`,
    });
  }
  return balance;
}

/* ------------------------------------------------------------------ */
/* The list                                                            */
/* ------------------------------------------------------------------ */

const optText = (max: number) => z.string().trim().max(max, `At most ${max} characters`).nullish().transform((v) => v || null);
const optUuid = z.uuid().nullish().or(z.literal("")).transform((v) => v || null);
const twoDecimals = (v: number) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
const amount = z.coerce.number({ error: "Enter a number" }).max(1e6, "Too large").refine(twoDecimals, "At most 2 decimals");
/** An empty box means nothing was entered, never 0. */
const box = <T extends z.ZodType>(s: T) => z.preprocess((v) => (v == null || String(v).trim() === "" ? undefined : v), s);
const positive = box(amount.refine((v) => v > 0, "Must be more than 0"));
const optAmount = box(amount.refine((v) => v >= 0, "Can't be negative").optional()).transform((v) => v ?? null);

const partSchema = z.object({
  code: z.string().trim().min(1, "Enter a part number").max(40),
  name: z.string().trim().min(2, "Enter the name of the part").max(200),
  unit: z.enum(keys(PART_UNIT), { error: "Choose a unit" }),
  locationId: optUuid,
  shelf: optText(60),
  categoryId: optUuid,
  manufacturer: optText(200),
  supplier: optText(200),
  notes: optText(4000),
  minLevel: optAmount,
  /** Only read when the part is new. Afterwards the count changes through deliveries, use and counts. */
  opening: optAmount,
});

export async function saveSparePart(db: DbOrTx, actor: Actor, id: string | null, input: unknown, ip?: string | null) {
  assertCan(actor, id ? "stock:edit" : "stock:create");
  const before = id ? await loadForChange(db, actor, id) : null;
  const p = partSchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the highlighted fields", zodFieldErrors(p.error));
  const { opening, ...d } = p.data;
  let path: string | null = null;
  if (d.locationId) {
    const [n] = await db.select({ path: locationNodes.path, active: locationNodes.active }).from(locationNodes).where(and(eq(locationNodes.id, d.locationId), eq(locationNodes.orgId, actor.orgId)));
    if (!n || !canSeePath(actor, n.path) || (!n.active && d.locationId !== before?.part.locationId)) throw invalid("Unknown location", { locationId: ["Choose a location from the list"] });
    path = n.path;
  } else if (!actor.allLocations) throw invalid("Choose where it is kept", { locationId: ["Choose one of your locations"] });
  if (d.categoryId) {
    const [c] = await db.select({ id: assetCategories.id }).from(assetCategories).where(and(eq(assetCategories.id, d.categoryId), eq(assetCategories.orgId, actor.orgId)));
    if (!c) throw invalid("Unknown category", { categoryId: ["Choose a category from the list"] });
  }
  const [dup] = await db
    .select({ id: spareParts.id })
    .from(spareParts)
    .where(and(eq(spareParts.orgId, actor.orgId), sql`lower(${spareParts.code}) = lower(${d.code})`, d.locationId ? eq(spareParts.locationId, d.locationId) : isNull(spareParts.locationId), id ? sql`${spareParts.id} <> ${id}` : undefined));
  if (dup) throw invalid("That part number is already in this store", { code: ["Already in this store"] });
  if (before) {
    if (d.unit !== before.part.unit) {
      const [{ n }] = await db.select({ n: count() }).from(stockMovements).where(eq(stockMovements.sparePartId, before.part.id));
      if (n) throw invalid("The unit can't change once stock has moved", { unit: [`Already counted in ${before.part.unit}`] });
    }
    const [row] = await db.update(spareParts).set({ ...d, updatedAt: new Date() }).where(eq(spareParts.id, before.part.id)).returning();
    const changes = diffRecords(before.part as Record<string, unknown>, row as Record<string, unknown>, ["updatedAt", "createdAt"]);
    await audit(db, actor, { action: "spare_part.update", entityType: "spare_part", entityId: row.id, summary: `Updated spare part ${row.code} ${row.name}`, changes, ip });
    return row;
  }
  const [row] = await db.insert(spareParts).values({ ...d, orgId: actor.orgId, createdBy: actor.userId }).returning();
  if (opening) await move(db, actor, { part: row, path }, { kind: "opening", quantity: opening });
  await audit(db, actor, { action: "spare_part.create", entityType: "spare_part", entityId: row.id, summary: `Added spare part ${row.code} ${row.name}, ${quantity(opening ?? 0, row.unit)} in stock`, ip });
  return { ...row, onHand: opening ?? 0 };
}

export async function setSparePartActive(db: DbOrTx, actor: Actor, id: string, active: boolean, ip?: string | null) {
  const { part } = await loadForChange(db, actor, id);
  if (part.active === active) return part;
  if (!active && part.onHand > 0) throw conflict(`There are still ${quantity(part.onHand, part.unit)} in stock. Use them or count them to 0 first.`);
  const [row] = await db.update(spareParts).set({ active, updatedAt: new Date() }).where(eq(spareParts.id, id)).returning();
  await audit(db, actor, { action: active ? "spare_part.activate" : "spare_part.deactivate", entityType: "spare_part", entityId: id, summary: `${active ? "Brought back" : "Retired"} spare part ${part.code} ${part.name}`, ip });
  return row;
}

/* ------------------------------------------------------------------ */
/* Deliveries and counts                                               */
/* ------------------------------------------------------------------ */

const parse = <T extends z.ZodType>(s: T, input: unknown): z.output<T> => {
  const p = s.safeParse(input);
  if (!p.success) throw invalid("Please correct the highlighted fields", zodFieldErrors(p.error));
  return p.data;
};

export async function receiveStock(db: DbOrTx, actor: Actor, id: string, input: unknown, ip?: string | null) {
  const row = await loadForChange(db, actor, id);
  const d = parse(z.object({ quantity: positive, reference: optText(120), note: optText(1000) }), input);
  if (!row.part.active) throw conflict("This part is retired. Bring it back first.");
  const balance = await move(db, actor, row, { kind: "received", ...d });
  await audit(db, actor, { action: "stock.receive", entityType: "spare_part", entityId: id, summary: `Received ${quantity(d.quantity, row.part.unit)} of ${row.part.code} ${row.part.name}`, changes: { onHand: { from: row.part.onHand, to: balance } }, ip });
  return balance;
}

/** What was really on the shelf. The difference is recorded, and a difference needs a reason. */
export async function countStock(db: DbOrTx, actor: Actor, id: string, input: unknown, ip?: string | null) {
  const row = await loadForChange(db, actor, id);
  const d = parse(z.object({ counted: box(amount.refine((v) => v >= 0, "Can't be negative")), note: optText(1000) }), input);
  const diff = round(d.counted - row.part.onHand);
  if (diff && !d.note) throw invalid("Say why the count is different", { note: [`The portal has ${quantity(row.part.onHand, row.part.unit)}. Say why it differs.`] });
  await move(db, actor, row, { kind: "counted", quantity: diff, note: d.note });
  await audit(db, actor, { action: "stock.count", entityType: "spare_part", entityId: id, summary: `Counted ${quantity(d.counted, row.part.unit)} of ${row.part.code} ${row.part.name}${d.note ? `: ${d.note}` : ""}`, changes: diff ? { onHand: { from: row.part.onHand, to: d.counted } } : undefined, ip });
  return d.counted;
}

/* ------------------------------------------------------------------ */
/* Work orders                                                         */
/* ------------------------------------------------------------------ */

const useSchema = z.object({ sparePartId: z.uuid({ error: "Choose a part" }), quantity: positive });

/** The work order is always locked before the part, so two jobs can't deadlock. */
async function jobAnd(db: DbOrTx, actor: Actor, workOrderId: string) {
  assertCan(actor, "maintenance:edit");
  assertCan(actor, "stock:view");
  const { wo } = await loadWo(db, actor, workOrderId, true);
  return { wo, may: allowedActions(actor, wo, await getMaintenanceSettings(db, actor.orgId)) };
}

export async function takeForWorkOrder(db: DbOrTx, actor: Actor, workOrderId: string, input: unknown, ip?: string | null) {
  const { wo, may } = await jobAnd(db, actor, workOrderId);
  const d = parse(useSchema, input);
  if (!may.useParts) throw conflict(`This work order is ${WORK_STATUS[wo.status].toLowerCase()}, so no more parts can be taken for it`);
  const row = await loadPart(db, actor, d.sparePartId, true);
  if (!row.part.active) throw conflict("This part is retired");
  const balance = await move(db, actor, row, { kind: "used", quantity: -d.quantity, workOrderId: wo.id });
  const what = `${quantity(d.quantity, row.part.unit)} ${row.part.name}`;
  await logUpdate(db, actor, wo.id, "part", { note: `${what} taken from stock` });
  await audit(db, actor, { action: "stock.use", entityType: "spare_part", entityId: row.part.id, summary: `${what} (${row.part.code}) taken for ${wo.woNumber}`, changes: { onHand: { from: row.part.onHand, to: balance } }, meta: { workOrderId: wo.id }, ip });
  return balance;
}

export async function returnFromWorkOrder(db: DbOrTx, actor: Actor, workOrderId: string, input: unknown, ip?: string | null) {
  const { wo, may } = await jobAnd(db, actor, workOrderId);
  const d = parse(useSchema, input);
  if (!may.returnParts) throw conflict("This work order is closed. Correct the stock with a count instead.");
  const row = await loadPart(db, actor, d.sparePartId, true);
  const used = (await stockUsedOn(db, [wo.id])).find((u) => u.partId === row.part.id)?.used ?? 0;
  if (d.quantity > used) throw invalid("More than was taken", { quantity: [`This job took ${quantity(used, row.part.unit)}`] });
  const balance = await move(db, actor, row, { kind: "returned", quantity: d.quantity, workOrderId: wo.id });
  const what = `${quantity(d.quantity, row.part.unit)} ${row.part.name}`;
  await logUpdate(db, actor, wo.id, "part", { note: `${what} returned to stock` });
  await audit(db, actor, { action: "stock.return", entityType: "spare_part", entityId: row.part.id, summary: `${what} (${row.part.code}) returned from ${wo.woNumber}`, changes: { onHand: { from: row.part.onHand, to: balance } }, meta: { workOrderId: wo.id }, ip });
  return balance;
}

/** Parts in stock to pick from on a job. Those for this kind of asset come first. */
export async function partOptions(db: DbOrTx, actor: Actor, assetId: string) {
  assertCan(actor, "stock:view");
  const [a] = await db.select({ ids: sql<(string | null)[]>`array[${assets.categoryId}, ${assets.subcategoryId}, ${assets.typeId}]::text[]` }).from(assets).where(and(eq(assets.id, assetId), eq(assets.orgId, actor.orgId)));
  const rows = await db
    .select({ id: spareParts.id, code: spareParts.code, name: spareParts.name, unit: spareParts.unit, onHand: spareParts.onHand, categoryId: spareParts.categoryId, store: locationNodes.name })
    .from(spareParts)
    .leftJoin(locationNodes, eq(locationNodes.id, spareParts.locationId))
    .where(and(eq(spareParts.orgId, actor.orgId), eq(spareParts.active, true), gt(spareParts.onHand, 0), visible(actor)))
    .orderBy(asc(spareParts.name));
  return rows
    .map(({ categoryId, store, ...r }) => ({ ...r, store: store ?? CENTRAL_STORE, fits: Boolean(categoryId && a?.ids.includes(categoryId)) }))
    .sort((x, y) => Number(y.fits) - Number(x.fits));
}

export type Spare = { id: string; code: string; name: string; unit: string; onHand: number; short: boolean; store: string };
/** Active spares that could fit an asset: listed for its category, or for none. An empty shelf is included on purpose. */
export async function sparesForAsset(db: DbOrTx, actor: Actor, a: { categoryId: string | null; subcategoryId: string | null; typeId: string | null }): Promise<Spare[]> {
  assertCan(actor, "stock:view");
  const kinds = [a.categoryId, a.subcategoryId, a.typeId].filter((x): x is string => Boolean(x));
  const rows = await db
    .select({ id: spareParts.id, code: spareParts.code, name: spareParts.name, unit: spareParts.unit, onHand: spareParts.onHand, short: sql<boolean>`coalesce(${isShort}, false)`, store: locationNodes.name })
    .from(spareParts)
    .leftJoin(locationNodes, eq(locationNodes.id, spareParts.locationId))
    .where(and(eq(spareParts.orgId, actor.orgId), eq(spareParts.active, true), visible(actor), or(isNull(spareParts.categoryId), kinds.length ? inArray(spareParts.categoryId, kinds) : undefined)))
    .orderBy(asc(spareParts.name));
  return rows.map((r) => ({ ...r, store: r.store ?? CENTRAL_STORE }));
}

/* ------------------------------------------------------------------ */
/* Read                                                                */
/* ------------------------------------------------------------------ */

const listSchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  show: z.enum(["active", "short", "retired"]).catch("active").default("active"),
  categoryId: z.uuid().optional().catch(undefined),
  page: z.coerce.number().int().min(1).catch(1).default(1),
});
const PAGE_SIZE = 50;

export function parseStockQuery(params: Record<string, string | string[] | undefined>) {
  return listSchema.parse(Object.fromEntries(Object.entries(params).filter(([, v]) => typeof v === "string" && v !== "")));
}

export async function listSpareParts(db: DbOrTx, actor: Actor, input: z.input<typeof listSchema> = {}) {
  assertCan(actor, "stock:view");
  const q = listSchema.parse(input);
  const mine = and(eq(spareParts.orgId, actor.orgId), visible(actor));
  const where = and(
    mine,
    q.show === "short" ? isShort : eq(spareParts.active, q.show === "active"),
    q.categoryId ? eq(spareParts.categoryId, q.categoryId) : undefined,
    q.q ? or(...[spareParts.code, spareParts.name, spareParts.manufacturer, spareParts.supplier, spareParts.shelf].map((c) => ilike(c, esc(q.q!)))) : undefined,
  );
  const from = <T extends Parameters<typeof db.select>[0] & object>(sel: T) => db.select(sel).from(spareParts).leftJoin(locationNodes, eq(locationNodes.id, spareParts.locationId));
  const [{ total }] = await from({ total: count() }).where(where);
  const [totals] = await from({
    parts: sql<number>`count(*) filter (where ${spareParts.active})::int`,
    short: sql<number>`count(*) filter (where ${isShort})::int`,
    noMinimum: sql<number>`count(*) filter (where ${spareParts.active} and ${spareParts.minLevel} is null)::int`,
  }).where(mine);
  const rows = await db
    .select({ part: spareParts, path: locationNodes.path, category: assetCategories.name })
    .from(spareParts)
    .leftJoin(locationNodes, eq(locationNodes.id, spareParts.locationId))
    .leftJoin(assetCategories, eq(assetCategories.id, spareParts.categoryId))
    .where(where)
    // Short parts first, then by name.
    .orderBy(desc(sql`coalesce(${isShort}, false)`), asc(spareParts.name), asc(spareParts.id))
    .limit(PAGE_SIZE)
    .offset((q.page - 1) * PAGE_SIZE);
  const labels = await pathLabels(db, rows.flatMap((r) => (r.path ? [r.path] : [])));
  return { total, totals, page: q.page, pageSize: PAGE_SIZE, query: q, rows: rows.map((r) => ({ ...r.part, category: r.category, store: r.path ? (labels.get(r.path) ?? "") : null })) };
}

/** How many parts are below their minimum, for the dashboard. */
export async function stockShortCount(db: DbOrTx, actor: Actor) {
  assertCan(actor, "stock:view");
  const [{ n }] = await db.select({ n: count() }).from(spareParts).leftJoin(locationNodes, eq(locationNodes.id, spareParts.locationId)).where(and(eq(spareParts.orgId, actor.orgId), visible(actor), isShort));
  return n;
}

const HISTORY = 100;

export async function getSparePart(db: DbOrTx, actor: Actor, id: string) {
  const { part, path } = await loadPart(db, actor, id);
  const [category] = part.categoryId ? await db.select({ name: assetCategories.name }).from(assetCategories).where(eq(assetCategories.id, part.categoryId)) : [];
  const rows = await db
    .select({ m: stockMovements, by: users.fullName, woNumber: workOrders.woNumber, woTitle: workOrders.title, assetPath: assets.locationPath, contractorId: workOrders.contractorId, assigneeId: workOrders.assigneeId })
    .from(stockMovements)
    .innerJoin(users, eq(users.id, stockMovements.by))
    .leftJoin(workOrders, eq(workOrders.id, stockMovements.workOrderId))
    .leftJoin(assets, eq(assets.id, workOrders.assetId))
    .where(eq(stockMovements.sparePartId, part.id))
    .orderBy(desc(stockMovements.at))
    .limit(HISTORY + 1);
  const [year] = await db
    .select({ used: sql<number>`coalesce(-sum(${stockMovements.quantity}), 0)`.mapWith(Number) })
    .from(stockMovements)
    .where(and(eq(stockMovements.sparePartId, part.id), sql`${stockMovements.workOrderId} is not null`, gte(stockMovements.at, new Date(addDays(todayIso(), -365)!))));
  // The central store serves every site, so a job elsewhere is not named to someone who can't open it.
  const maySeeJob = (r: (typeof rows)[number]) => can(actor, "maintenance:view") && canSeePath(actor, r.assetPath ?? "") && (!actor.contractorId || r.contractorId === actor.contractorId || r.assigneeId === actor.userId);
  const manage = inCharge(actor, path);
  return {
    part,
    store: path ? ((await pathLabels(db, [path])).get(path) ?? "") : null,
    category: category?.name ?? null,
    short: part.active && part.minLevel != null && part.onHand < part.minLevel,
    usedLastYear: year.used,
    moreHistory: rows.length > HISTORY,
    history: rows.slice(0, HISTORY).map((r) => ({
      ...r.m,
      byName: r.by,
      job: !r.m.workOrderId ? null : maySeeJob(r) ? { id: r.m.workOrderId, number: r.woNumber!, title: r.woTitle! } : { id: null, number: "A job at another site", title: "" },
    })),
    canEdit: can(actor, "stock:edit") && manage,
  };
}
