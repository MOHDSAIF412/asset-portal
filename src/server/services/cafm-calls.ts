import { and, asc, count, desc, eq, ilike, isNull, lt, min, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { assets, cafmCalls, cafmPlaces, cafmSync, locationNodes, organizations, workOrders } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, assertCan, can, canSeePath, scopeFilter } from "@/server/actor";
import { audit } from "@/server/audit";
import { cafmSetup, fetchWorkOrders } from "@/server/cafm";
import { conflict, forbidden, invalid, notFound, toAppError } from "@/server/errors";
import { callState, codesFor, gulfDay, isReactive, toCall, type CafmCall } from "@/lib/cafm";
import { todayIso } from "@/lib/dates";
import { getAssetRow } from "./assets";
import { pathLabels } from "./locations";
import { recordPastService } from "./work-orders";

const DAY = 86_400_000;
/** The first read goes back a year, because the lifecycle rules count breakdowns over 12 months. */
const FIRST_READ_DAYS = 365;
/** Later reads go back a month, or to the oldest call still open, to pick up status changes. */
const REREAD_DAYS = 30;
/** A read that died with its process stops blocking new ones after this long. */
const STUCK_MS = 30 * 60_000;

/** Contractor staff see only their own work orders, and a CAFM call does not say whose it is. */
export const canSeeCalls = (actor: Actor) => can(actor, "maintenance:view") && !actor.contractorId;
function assertSees(actor: Actor) {
  if (!canSeeCalls(actor)) throw forbidden();
}
/** Calls at a place nobody has tied to a location could be on any site, so only people with every site see them. */
const visible = (actor: Actor) => and(eq(cafmCalls.orgId, actor.orgId), scopeFilter(actor, locationNodes.path));

/* ------------------------------------------------------------------ */
/* Reading the CAFM                                                    */
/* ------------------------------------------------------------------ */

async function claim(db: DbOrTx, orgId: string, notSince?: Date) {
  await db.insert(cafmSync).values({ orgId }).onConflictDoNothing();
  const stuck = new Date(Date.now() - STUCK_MS);
  const [row] = await db
    .update(cafmSync)
    .set({ running: true, startedAt: new Date() })
    .where(
      and(
        eq(cafmSync.orgId, orgId),
        or(eq(cafmSync.running, false), isNull(cafmSync.startedAt), lt(cafmSync.startedAt, stuck)),
        notSince ? or(isNull(cafmSync.startedAt), lt(cafmSync.startedAt, notSince)) : undefined,
      ),
    )
    .returning();
  return row ?? null;
}

async function readFrom(db: DbOrTx, orgId: string, everRead: boolean) {
  const now = Date.now();
  if (!everRead) return new Date(now - FIRST_READ_DAYS * DAY);
  const [o] = await db
    .select({ at: min(cafmCalls.reportedAt) })
    .from(cafmCalls)
    .where(and(eq(cafmCalls.orgId, orgId), sql`lower(${cafmCalls.status}) not in ('completed', 'closed')`, sql`lower(${cafmCalls.status}) !~ '^(cancel|reject)'`));
  const month = now - REREAD_DAYS * DAY;
  return new Date(Math.max(now - FIRST_READ_DAYS * DAY, Math.min(month, o?.at ? o.at.getTime() : month)));
}

/** Files each CAFM place once and ties it to a location when exactly one active location has its code. */
async function savePlaces(tx: DbOrTx, orgId: string, calls: CafmCall[]) {
  const found = new Map(calls.flatMap((c) => (c.place ? [[c.place.reference, c.place.name] as const] : [])));
  for (const [reference, name] of found)
    await tx
      .insert(cafmPlaces)
      .values({ orgId, reference, name })
      .onConflictDoUpdate({ target: [cafmPlaces.orgId, cafmPlaces.reference], set: { name, updatedAt: new Date() } });
  const places = await tx.select().from(cafmPlaces).where(eq(cafmPlaces.orgId, orgId));
  const open = places.filter((p) => !p.locationId && !p.linkedBy);
  if (open.length) {
    const nodes = await tx.select({ id: locationNodes.id, code: locationNodes.code }).from(locationNodes).where(and(eq(locationNodes.orgId, orgId), eq(locationNodes.active, true)));
    for (const p of open) {
      for (const code of codesFor(p.reference)) {
        const hits = nodes.filter((n) => n.code.toLowerCase() === code);
        if (hits.length === 1) await tx.update(cafmPlaces).set({ locationId: hits[0].id }).where(eq(cafmPlaces.id, p.id));
        if (hits.length) break;
      }
    }
  }
  return new Map(places.map((p) => [p.reference, p.id]));
}

async function saveCalls(tx: DbOrTx, orgId: string, calls: CafmCall[]) {
  const places = await savePlaces(tx, orgId, calls);
  const now = new Date();
  for (let i = 0; i < calls.length; i += 500) {
    const x = (c: string) => sql.raw(`excluded.${c}`);
    await tx
      .insert(cafmCalls)
      .values(calls.slice(i, i + 500).map(({ place, ...c }) => ({ ...c, orgId, placeId: place ? places.get(place.reference)! : null, syncedAt: now })))
      .onConflictDoUpdate({
        target: [cafmCalls.orgId, cafmCalls.externalId],
        set: {
          number: x("number"),
          status: x("status"),
          title: x("title"),
          description: x("description"),
          note: x("note"),
          priority: x("priority"),
          technician: x("technician"),
          placeId: x("place_id"),
          reportedAt: x("reported_at"),
          completedAt: x("completed_at"),
          syncedAt: now,
        },
      });
  }
}

export type SyncResult = { read: number; reactive: number; unreadable: number };

/** Null when another read is already running (or, with notSince, one started recently enough). */
async function sync(db: DbOrTx, orgId: string, notSince?: Date): Promise<SyncResult | null> {
  const setup = cafmSetup();
  if ("off" in setup) throw conflict(setup.off);
  const state = await claim(db, orgId, notSince);
  if (!state) return null;
  try {
    const from = await readFrom(db, orgId, Boolean(state.succeededAt));
    const records = await fetchWorkOrders(setup.config, from, new Date(Date.now() + DAY));
    const reactive = records.filter(isReactive);
    // The list can shift between pages, so the same call may come twice.
    const calls = [...new Map(reactive.map(toCall).filter((c) => c != null).map((c) => [c.externalId, c])).values()];
    await db.transaction((tx) => saveCalls(tx, orgId, calls));
    await db.update(cafmSync).set({ running: false, succeededAt: new Date(), error: null }).where(eq(cafmSync.orgId, orgId));
    return { read: records.length, reactive: calls.length, unreadable: reactive.filter((r) => !toCall(r)).length };
  } catch (e) {
    const err = toAppError(e);
    if (err.status === 500) console.error("[cafm]", e);
    await db.update(cafmSync).set({ running: false, error: err.message }).where(eq(cafmSync.orgId, orgId));
    throw err;
  }
}

/** "Read now" on the calls page. Runs outside a transaction: it waits on the CAFM. */
export async function syncCafmNow(db: DbOrTx, actor: Actor, ip?: string | null) {
  assertSees(actor);
  assertCan(actor, "maintenance:edit");
  const r = await sync(db, actor.orgId);
  if (!r) throw conflict("The CAFM is being read right now. Refresh in a minute.");
  await audit(db, actor, { action: "cafm.read", entityType: "organization", entityId: actor.orgId, summary: `Read ${r.reactive} reactive calls from the CAFM`, meta: r, ip });
  return r;
}

/** Called by the background jobs every few seconds; reads once per CAFM_SYNC_MINUTES. Failures wait for the next turn. */
export async function syncCafmIfDue(db: DbOrTx) {
  if ("off" in cafmSetup()) return null;
  const minutes = Math.max(5, Number(process.env.CAFM_SYNC_MINUTES) || 60);
  // The connection is one company's, so its calls go to the portal's first organisation.
  const [org] = await db.select({ id: organizations.id }).from(organizations).orderBy(asc(organizations.createdAt)).limit(1);
  if (!org) return null;
  return sync(db, org.id, new Date(Date.now() - minutes * 60_000)).catch(() => null);
}

/* ------------------------------------------------------------------ */
/* Showing calls                                                       */
/* ------------------------------------------------------------------ */

const SHOW = ["todo", "open", "all"] as const;
const listSchema = z.object({
  q: z.string().trim().max(100).optional(),
  show: z.enum(SHOW).default("todo"),
  page: z.coerce.number().int().min(1).default(1),
});
export function parseCallQuery(params: Record<string, string | string[] | undefined>) {
  const p = listSchema.safeParse(Object.fromEntries(Object.entries(params).filter(([, v]) => typeof v === "string" && v !== "")));
  return p.success ? p.data : listSchema.parse({});
}

const DONE = sql`lower(${cafmCalls.status}) in ('completed', 'closed')`;
const DROPPED = sql`lower(${cafmCalls.status}) ~ '^(cancel|reject)'`;
const OPEN = sql`not (${DONE}) and not (${DROPPED})`;
/** Finished in the CAFM, and nobody has said yet which equipment it was. */
const TODO = and(DONE, isNull(cafmCalls.workOrderId), eq(cafmCalls.noAsset, false)) as SQL;
const PAGE_SIZE = 50;

export async function listCalls(db: DbOrTx, actor: Actor, q: z.output<typeof listSchema>) {
  assertSees(actor);
  const like = `%${(q.q ?? "").replace(/[%_\\]/g, (m) => "\\" + m)}%`;
  const where = and(
    visible(actor),
    q.show === "todo" ? TODO : q.show === "open" ? OPEN : undefined,
    q.q ? or(...[cafmCalls.number, cafmCalls.title, cafmCalls.description, cafmPlaces.reference, cafmPlaces.name].map((c) => ilike(c, like))) : undefined,
  );
  const from = <T extends Record<string, unknown>>(fields: T) =>
    db
      .select(fields as never)
      .from(cafmCalls)
      .leftJoin(cafmPlaces, eq(cafmPlaces.id, cafmCalls.placeId))
      .leftJoin(locationNodes, eq(locationNodes.id, cafmPlaces.locationId))
      .$dynamic();
  const [totals] = (await from({
    all: count(),
    open: sql<number>`count(*) filter (where ${OPEN})::int`,
    todo: sql<number>`count(*) filter (where ${TODO})::int`,
  }).where(visible(actor))) as unknown as { all: number; open: number; todo: number }[];
  const [{ total }] = (await from({ total: count() }).where(where)) as unknown as { total: number }[];
  const rows = await db
    .select({ call: cafmCalls, place: cafmPlaces, path: locationNodes.path, woNumber: workOrders.woNumber, assetCode: assets.assetCode })
    .from(cafmCalls)
    .leftJoin(cafmPlaces, eq(cafmPlaces.id, cafmCalls.placeId))
    .leftJoin(locationNodes, eq(locationNodes.id, cafmPlaces.locationId))
    .leftJoin(workOrders, eq(workOrders.id, cafmCalls.workOrderId))
    .leftJoin(assets, eq(assets.id, workOrders.assetId))
    .where(where)
    .orderBy(desc(cafmCalls.reportedAt), desc(cafmCalls.number))
    .limit(PAGE_SIZE)
    .offset((q.page - 1) * PAGE_SIZE);
  return { rows, total, totals, page: q.page, pageSize: PAGE_SIZE };
}

export async function syncState(db: DbOrTx, actor: Actor) {
  assertSees(actor);
  const setup = cafmSetup();
  const [s] = await db.select().from(cafmSync).where(eq(cafmSync.orgId, actor.orgId));
  return { off: "off" in setup ? setup.off : null, lastRead: s?.succeededAt ?? null, error: s?.error ?? null };
}

async function loadCall(db: DbOrTx, actor: Actor, id: string, forUpdate = false) {
  assertSees(actor);
  if (!z.uuid().safeParse(id).success) throw notFound("Call not found");
  // Taken first and alone: two people answering the same call must not both write history.
  if (forUpdate) await db.select({ id: cafmCalls.id }).from(cafmCalls).where(eq(cafmCalls.id, id)).for("update");
  const [row] = await db
    .select({ call: cafmCalls, place: cafmPlaces, path: locationNodes.path })
    .from(cafmCalls)
    .leftJoin(cafmPlaces, eq(cafmPlaces.id, cafmCalls.placeId))
    .leftJoin(locationNodes, eq(locationNodes.id, cafmPlaces.locationId))
    .where(and(eq(cafmCalls.id, id), visible(actor)));
  if (!row) throw notFound("Call not found");
  return row;
}

export async function getCall(db: DbOrTx, actor: Actor, id: string) {
  const row = await loadCall(db, actor, id);
  const [record] = row.call.workOrderId
    ? await db
        .select({ id: workOrders.id, woNumber: workOrders.woNumber, workType: workOrders.workType, assetId: assets.id, assetCode: assets.assetCode, assetName: assets.name, path: assets.locationPath })
        .from(workOrders)
        .innerJoin(assets, eq(assets.id, workOrders.assetId))
        .where(eq(workOrders.id, row.call.workOrderId))
    : [];
  return {
    ...row,
    location: row.path ? ((await pathLabels(db, [row.path])).get(row.path) ?? null) : null,
    record: record && canSeePath(actor, record.path) ? record : null,
    canRecord: can(actor, "service_records:create") && can(actor, "assets:view") && callState(row.call.status) === "done" && !row.call.workOrderId,
    canPlace: Boolean(row.place) && can(actor, "locations:edit"),
  };
}

/** Equipment to choose from: what stands at the call's place, or a search across the actor's sites. */
export async function equipmentFor(db: DbOrTx, actor: Actor, path: string | null, term: string) {
  assertCan(actor, "assets:view");
  if (!term && !path) return [];
  const like = `%${term.replace(/[%_\\]/g, (m) => "\\" + m)}%`;
  return db
    .select({ id: assets.id, assetCode: assets.assetCode, name: assets.name })
    .from(assets)
    .where(
      and(
        eq(assets.orgId, actor.orgId),
        isNull(assets.archivedAt),
        scopeFilter(actor, assets.locationPath),
        term ? or(ilike(assets.assetCode, like), ilike(assets.name, like)) : ilike(assets.locationPath, `${path}%`),
      ),
    )
    .orderBy(asc(assets.name), asc(assets.assetCode))
    .limit(100);
}

/* ------------------------------------------------------------------ */
/* Tying calls to equipment                                            */
/* ------------------------------------------------------------------ */

const recordSchema = z.object({
  assetId: z.uuid({ error: "Choose the equipment" }),
  stopped: z.enum(["yes", "no"], { error: "Say whether it had stopped working" }),
});

/** Puts a finished call into one asset's history as a past service record. A stoppage counts as a breakdown. */
export async function recordCall(db: DbOrTx, actor: Actor, id: string, input: unknown, ip?: string | null) {
  assertCan(actor, "service_records:create");
  const p = recordSchema.safeParse(input);
  if (!p.success) throw invalid("Please answer both questions", z.flattenError(p.error).fieldErrors);
  const { call } = await loadCall(db, actor, id, true);
  if (call.workOrderId) throw conflict("This call is already in an asset's history");
  if (callState(call.status) !== "done") throw conflict(`This call is ${call.status.toLowerCase()} in the CAFM. Record it once it is finished.`);
  const asset = await getAssetRow(db, actor, p.data.assetId);
  // Someone may have typed this job in by hand from its CAFM number.
  const [typed] = await db.select({ id: workOrders.id, n: workOrders.woNumber }).from(workOrders).where(and(eq(workOrders.assetId, asset.id), eq(workOrders.externalRef, call.number)));
  // The portal's own "today" is UTC, up to four hours behind the Gulf date, and it refuses future dates.
  const day = (d: Date) => [gulfDay(d), todayIso()].sort()[0];
  const reportedOn = day(call.reportedAt);
  const wo =
    typed ??
    (await recordPastService(
      db,
      actor,
      {
        assetId: asset.id,
        workType: p.data.stopped === "yes" ? "breakdown" : "reactive",
        title: call.title.length >= 3 ? call.title : `Reactive call ${call.number}`,
        externalRef: call.number,
        reportedOn,
        completedOn: call.completedAt ? day(call.completedAt) : reportedOn,
        technician: call.technician,
        workPerformed: call.note && call.note.length >= 3 ? call.note : `Closed in the CAFM as call ${call.number}. No work note was written there.`,
      },
      ip,
    ));
  await db.update(cafmCalls).set({ workOrderId: wo.id, noAsset: false }).where(eq(cafmCalls.id, id));
  await audit(db, actor, { action: "cafm.record", entityType: "cafm_call", entityId: id, summary: `CAFM call ${call.number} put in the history of ${asset.assetCode}`, meta: { assetId: asset.id, workOrderId: wo.id }, ip });
}

/** A door or a wall is not in the register. Marks the call as needing no equipment, or takes that back. */
export async function setNoAsset(db: DbOrTx, actor: Actor, id: string, noAsset: boolean, ip?: string | null) {
  assertCan(actor, "service_records:create");
  const { call } = await loadCall(db, actor, id, true);
  if (call.workOrderId) throw conflict("This call is already in an asset's history");
  await db.update(cafmCalls).set({ noAsset }).where(eq(cafmCalls.id, id));
  await audit(db, actor, { action: "cafm.no_asset", entityType: "cafm_call", entityId: id, summary: `CAFM call ${call.number} marked as ${noAsset ? "not about registered equipment" : "still to be matched"}`, ip });
}

/** Says which portal location a CAFM place is. Applies to every call there, past and future. */
export async function setCallPlace(db: DbOrTx, actor: Actor, id: string, locationId: string, ip?: string | null) {
  assertCan(actor, "locations:edit");
  const { place } = await loadCall(db, actor, id);
  if (!place) throw conflict("The CAFM gives no place for this call");
  const [node] = z.uuid().safeParse(locationId).success
    ? await db.select().from(locationNodes).where(and(eq(locationNodes.id, locationId), eq(locationNodes.orgId, actor.orgId), eq(locationNodes.active, true)))
    : [];
  if (!node || !canSeePath(actor, node.path)) throw invalid("Choose a location", { locationId: ["Choose a location from the list"] });
  await db.update(cafmPlaces).set({ locationId: node.id, linkedBy: actor.userId, updatedAt: new Date() }).where(eq(cafmPlaces.id, place.id));
  await audit(db, actor, { action: "cafm.place", entityType: "cafm_place", entityId: place.id, summary: `CAFM place ${place.reference} is ${node.name}`, changes: { locationId: { from: place.locationId, to: node.id } }, ip });
}
