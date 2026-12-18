import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { assetDisposals, assets, documents, ppmSchedules, users, workOrders } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, assertCan, can, scopeFilter } from "@/server/actor";
import { audit } from "@/server/audit";
import { conflict, forbidden, invalid, notFound } from "@/server/errors";
import { zodFieldErrors } from "@/server/validation/asset";
import { todayIso } from "@/lib/dates";
import { DISPOSAL_METHOD, DISPOSAL_REASON, DISPOSAL_STATUS, keys, type DisposalStatus } from "@/lib/domain";
import { cents } from "@/lib/finance";
import { getAssetRow, recordEvent } from "./assets";
import { pathLabels } from "./locations";
import { notify, usersWhoCan } from "./notifications";
import { entriesForDisposal, insertSystemEntry } from "./financials";
import { refreshEvaluation } from "./lifecycle";

type Disposal = typeof assetDisposals.$inferSelect;
export const OPEN_DISPOSAL: DisposalStatus[] = ["requested", "approved"];
/** Methods where something leaves to someone: record who received it. */
const NEEDS_RECIPIENT = ["sale", "scrap_recycle", "donation", "return_to_supplier", "trade_in", "transfer"];

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);
const optMoney = z
  .union([z.literal(""), z.null(), z.undefined(), z.coerce.number({ error: "Enter an amount" }).min(0, "Cannot be negative").max(1_000_000_000_000)])
  .optional()
  .transform((v) => (v === "" || v == null ? null : cents(v as number)));
const optDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date")
  .or(z.literal(""))
  .nullish()
  .transform((v) => v || null);

async function loadDisposal(db: DbOrTx, actor: Actor, id: string, forUpdate = false) {
  assertCan(actor, "disposal:view");
  if (!z.uuid().safeParse(id).success) throw notFound("Disposal not found");
  const q = db.select().from(assetDisposals).where(and(eq(assetDisposals.id, id), eq(assetDisposals.orgId, actor.orgId)));
  const [d] = forUpdate ? await q.for("update") : await q;
  if (!d) throw notFound("Disposal not found");
  const asset = await getAssetRow(db, actor, d.assetId);
  return { d, asset };
}

/** What the actor may do next. The service functions enforce the same rules. */
export function disposalActions(actor: Actor, d: Pick<Disposal, "status" | "requestedBy">) {
  const approve = can(actor, "disposal:approve");
  const edit = can(actor, "disposal:edit");
  const own = d.requestedBy === actor.userId;
  return {
    approve: approve && d.status === "requested" && !own,
    approveBlockedOwn: approve && d.status === "requested" && own,
    reject: approve && d.status === "requested" && !own,
    complete: edit && d.status === "approved",
    cancel: OPEN_DISPOSAL.includes(d.status) && (approve || edit || (own && can(actor, "disposal:create"))),
    upload: can(actor, "documents:create") && d.status !== "rejected" && d.status !== "cancelled",
  };
}

async function setDisposal(db: DbOrTx, d: Disposal, set: Partial<typeof assetDisposals.$inferInsert>) {
  const [row] = await db
    .update(assetDisposals)
    .set({ ...set, version: d.version + 1, updatedAt: new Date() })
    .where(and(eq(assetDisposals.id, d.id), eq(assetDisposals.version, d.version)))
    .returning();
  if (!row) throw conflict("Someone else changed this disposal at the same moment. Reload and try again.");
  return row;
}

const OPEN_WO = ["open", "in_progress", "on_hold", "completed"] as const;
async function openWorkOrders(db: DbOrTx, assetId: string) {
  return db
    .select({ id: workOrders.id, woNumber: workOrders.woNumber, status: workOrders.status })
    .from(workOrders)
    .where(and(eq(workOrders.assetId, assetId), inArray(workOrders.status, [...OPEN_WO])));
}

/* ------------------------------------------------------------------ */
/* Write                                                               */
/* ------------------------------------------------------------------ */

const requestSchema = z.object({
  reason: z.enum(keys(DISPOSAL_REASON), { error: "Choose the reason" }),
  method: z.enum(keys(DISPOSAL_METHOD), { error: "Choose how it will be disposed of" }),
  justification: z.string().trim().min(10, "Explain in a sentence or two").max(4000),
  proposedDate: optDate,
  estimatedProceeds: optMoney,
  estimatedCost: optMoney,
  environmentalNotes: optText(4000),
});

export async function requestDisposal(db: DbOrTx, actor: Actor, assetId: string, input: unknown, ip?: string | null) {
  assertCan(actor, "disposal:create");
  const p = requestSchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the highlighted fields", zodFieldErrors(p.error));
  const asset = await getAssetRow(db, actor, assetId);
  if (asset.archivedAt) throw conflict("This asset is archived");
  if (asset.operationalStatus === "disposed") throw conflict("This asset is already disposed");
  const [open] = await db.select({ id: assetDisposals.id }).from(assetDisposals).where(and(eq(assetDisposals.assetId, assetId), inArray(assetDisposals.status, OPEN_DISPOSAL)));
  if (open) throw conflict("This asset already has a disposal in progress");
  const [row] = await db
    .insert(assetDisposals)
    .values({ ...p.data, orgId: actor.orgId, assetId, currency: asset.currency, requestedBy: actor.userId })
    .returning();
  await recordEvent(db, actor, {
    assetId,
    eventType: "note",
    description: `Disposal requested (${DISPOSAL_REASON[row.reason]}, ${DISPOSAL_METHOD[row.method]}): ${row.justification}`,
    details: { disposalId: row.id },
  });
  await audit(db, actor, { action: "disposal.request", entityType: "asset", entityId: assetId, summary: `Disposal of ${asset.assetCode} requested`, meta: { disposalId: row.id }, ip });
  const approvers = await usersWhoCan(db, actor.orgId, "disposal:approve", asset.locationPath);
  await notify(db, actor.orgId, approvers.filter((u) => u !== actor.userId), {
    kind: "disposal.requested",
    title: `Disposal awaiting approval: ${asset.assetCode} ${asset.name}`,
    body: `${DISPOSAL_REASON[row.reason]}. ${row.justification}`,
    link: `/disposals/${row.id}`,
  });
  return row;
}

/**
 * Approval decommissions the asset straight away (status and lifecycle stage, timeline entry) and
 * stops its planned maintenance, so no more PPM is raised for something that is leaving.
 */
export async function approveDisposal(db: DbOrTx, actor: Actor, id: string, notes: string | null, ip?: string | null) {
  const { d, asset } = await loadDisposal(db, actor, id, true);
  const acts = disposalActions(actor, d);
  if (acts.approveBlockedOwn) throw forbidden("You requested this disposal, so someone else approves it");
  if (!acts.approve) throw forbidden(d.status === "requested" ? undefined : "Only requested disposals can be approved");
  const today = todayIso();
  const row = await setDisposal(db, d, { status: "approved", decidedBy: actor.userId, decidedAt: new Date(), decisionNotes: notes?.trim() || null });
  const set = { operationalStatus: "decommissioned" as const, lifecycleStage: "decommissioned" as const, decommissioningDate: asset.decommissioningDate ?? today };
  await db.update(assets).set({ ...set, version: asset.version + 1, updatedBy: actor.userId, updatedAt: new Date() }).where(eq(assets.id, asset.id));
  await recordEvent(db, actor, {
    assetId: asset.id,
    eventType: "permanently_decommissioned",
    eventDate: set.decommissioningDate,
    description: `Permanently decommissioned: disposal approved${notes ? ` (${notes.trim()})` : ""}`,
    details: { disposalId: id, field: "operationalStatus", from: asset.operationalStatus, to: "decommissioned" },
  });
  const schedules = await db
    .update(ppmSchedules)
    .set({ archivedAt: new Date(), archivedBy: actor.userId, active: false, pausedReason: "Asset approved for disposal", updatedAt: new Date() })
    .where(and(eq(ppmSchedules.assetId, asset.id), isNull(ppmSchedules.archivedAt)))
    .returning({ id: ppmSchedules.id, title: ppmSchedules.title });
  await audit(db, actor, {
    action: "disposal.approve",
    entityType: "asset",
    entityId: asset.id,
    summary: `Disposal of ${asset.assetCode} approved; asset decommissioned${schedules.length ? `, ${schedules.length} PPM schedule(s) archived` : ""}`,
    changes: {
      operationalStatus: { from: asset.operationalStatus, to: set.operationalStatus },
      lifecycleStage: { from: asset.lifecycleStage, to: set.lifecycleStage },
      ...(asset.decommissioningDate ? {} : { decommissioningDate: { from: null, to: set.decommissioningDate } }),
    },
    meta: { disposalId: id, archivedSchedules: schedules.map((s) => s.id) },
    ip,
  });
  await refreshEvaluation(db, asset.id);
  await notify(db, actor.orgId, [d.requestedBy], { kind: "disposal.approved", title: `Disposal approved: ${asset.assetCode}`, body: notes || null, link: `/disposals/${id}` });
  return row;
}

export async function rejectDisposal(db: DbOrTx, actor: Actor, id: string, reason: string, ip?: string | null) {
  const { d, asset } = await loadDisposal(db, actor, id, true);
  if (!disposalActions(actor, d).reject) throw forbidden(d.requestedBy === actor.userId ? "You requested this disposal, so someone else decides" : "Only requested disposals can be rejected");
  const r = z.string().trim().min(5, "Give a reason of at least 5 characters").max(1000).safeParse(reason);
  if (!r.success) throw invalid("A reason is required", { reason: [r.error.issues[0].message] });
  const row = await setDisposal(db, d, { status: "rejected", decidedBy: actor.userId, decidedAt: new Date(), decisionNotes: r.data });
  await recordEvent(db, actor, { assetId: asset.id, eventType: "note", description: `Disposal request rejected: ${r.data}`, details: { disposalId: id } });
  await audit(db, actor, { action: "disposal.reject", entityType: "asset", entityId: asset.id, summary: `Disposal of ${asset.assetCode} rejected: ${r.data}`, meta: { disposalId: id }, ip });
  await notify(db, actor.orgId, [d.requestedBy], { kind: "disposal.rejected", title: `Disposal rejected: ${asset.assetCode}`, body: r.data, link: `/disposals/${id}` });
  return row;
}

const completeSchema = z.object({
  disposedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date it left"),
  method: z.enum(keys(DISPOSAL_METHOD), { error: "Choose the method" }),
  disposedTo: optText(300),
  actualProceeds: optMoney,
  actualCost: optMoney,
  certificateRef: optText(120),
});

export async function completeDisposal(db: DbOrTx, actor: Actor, id: string, input: unknown, ip?: string | null) {
  const { d, asset } = await loadDisposal(db, actor, id, true);
  if (!disposalActions(actor, d).complete) throw forbidden("Only approved disposals can be completed");
  const p = completeSchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the highlighted fields", zodFieldErrors(p.error));
  const v = p.data;
  if (v.disposedOn > todayIso()) throw invalid("Cannot be in the future", { disposedOn: ["Cannot be in the future"] });
  if (v.disposedOn < d.createdAt.toISOString().slice(0, 10)) throw invalid("Cannot be before the request", { disposedOn: ["Before the request date"] });
  if (NEEDS_RECIPIENT.includes(v.method) && !v.disposedTo) throw invalid("Record who received it", { disposedTo: ["Buyer, recycler, supplier or receiving entity"] });
  if (v.method === "sale" && !v.actualProceeds) throw invalid("Enter the sale proceeds", { actualProceeds: ["Required for a sale"] });
  const open = await openWorkOrders(db, asset.id);
  if (open.length)
    throw conflict(`Close or cancel the open work orders first: ${open.map((w) => w.woNumber).join(", ")}`);

  const row = await setDisposal(db, d, { ...v, status: "completed", completedBy: actor.userId });
  // The completed disposal row is what lets the database accept the "disposed" status below.
  await db
    .update(assets)
    .set({ operationalStatus: "disposed", lifecycleStage: "disposed", disposalDate: v.disposedOn, version: asset.version + 1, updatedBy: actor.userId, updatedAt: new Date() })
    .where(eq(assets.id, asset.id));
  await recordEvent(db, actor, {
    assetId: asset.id,
    eventType: "disposed",
    eventDate: v.disposedOn,
    description: `Disposed: ${DISPOSAL_METHOD[v.method]}${v.disposedTo ? ` to ${v.disposedTo}` : ""}${v.certificateRef ? `, certificate ${v.certificateRef}` : ""}`,
    details: { disposalId: id, field: "operationalStatus", from: asset.operationalStatus, to: "disposed" },
  });
  if (v.actualProceeds)
    await insertSystemEntry(db, actor, { assetId: asset.id, entryType: "disposal_proceeds", entryDate: v.disposedOn, amount: v.actualProceeds, currency: d.currency, description: `Proceeds from disposal (${DISPOSAL_METHOD[v.method]})`, supplier: v.disposedTo, reference: v.certificateRef, disposalId: id });
  if (v.actualCost)
    await insertSystemEntry(db, actor, { assetId: asset.id, entryType: "disposal_cost", entryDate: v.disposedOn, amount: v.actualCost, currency: d.currency, description: `Cost of disposal (${DISPOSAL_METHOD[v.method]})`, supplier: v.disposedTo, reference: v.certificateRef, disposalId: id });
  await db
    .update(ppmSchedules)
    .set({ archivedAt: new Date(), archivedBy: actor.userId, active: false, pausedReason: "Asset disposed", updatedAt: new Date() })
    .where(and(eq(ppmSchedules.assetId, asset.id), isNull(ppmSchedules.archivedAt)));
  await audit(db, actor, {
    action: "disposal.complete",
    entityType: "asset",
    entityId: asset.id,
    summary: `${asset.assetCode} disposed (${DISPOSAL_METHOD[v.method]})`,
    changes: {
      operationalStatus: { from: asset.operationalStatus, to: "disposed" },
      lifecycleStage: { from: asset.lifecycleStage, to: "disposed" },
      disposalDate: { from: asset.disposalDate, to: v.disposedOn },
    },
    meta: { disposalId: id },
    ip,
  });
  await refreshEvaluation(db, asset.id);
  await notify(db, actor.orgId, [d.requestedBy, d.decidedBy].filter((u) => u !== actor.userId), { kind: "disposal.completed", title: `${asset.assetCode} disposed`, link: `/disposals/${id}` });
  return row;
}

export async function cancelDisposal(db: DbOrTx, actor: Actor, id: string, reason: string, ip?: string | null) {
  const { d, asset } = await loadDisposal(db, actor, id, true);
  if (!disposalActions(actor, d).cancel) throw forbidden("This disposal can't be cancelled");
  const r = z.string().trim().min(5, "Give a reason of at least 5 characters").max(1000).safeParse(reason);
  if (!r.success) throw invalid("A reason is required", { reason: [r.error.issues[0].message] });
  const row = await setDisposal(db, d, { status: "cancelled", cancelledReason: r.data });
  await recordEvent(db, actor, {
    assetId: asset.id,
    eventType: "note",
    description: `Disposal cancelled: ${r.data}${d.status === "approved" ? ". The asset stays decommissioned; change its status on the asset if it returns to service." : ""}`,
    details: { disposalId: id },
  });
  await audit(db, actor, { action: "disposal.cancel", entityType: "asset", entityId: asset.id, summary: `Disposal of ${asset.assetCode} cancelled: ${r.data}`, meta: { disposalId: id }, ip });
  return row;
}

/* ------------------------------------------------------------------ */
/* Read                                                                */
/* ------------------------------------------------------------------ */

export const disposalListSchema = z.object({
  status: z.enum(["open", "all", ...keys(DISPOSAL_STATUS)]).default("open"),
  q: z.string().trim().max(100).optional(),
});

const requester = alias(users, "requester");
const decider = alias(users, "decider");

export async function listDisposals(db: DbOrTx, actor: Actor, input: z.input<typeof disposalListSchema> & { assetId?: string } = {}) {
  assertCan(actor, "disposal:view");
  const q = disposalListSchema.safeParse(input).data ?? disposalListSchema.parse({});
  const assetId = input.assetId === undefined ? undefined : z.uuid().safeParse(input.assetId).data ?? "00000000-0000-0000-0000-000000000000";
  const rows = await db
    .select({ d: assetDisposals, assetCode: assets.assetCode, assetName: assets.name, locationPath: assets.locationPath, requestedByName: requester.fullName, decidedByName: decider.fullName })
    .from(assetDisposals)
    .innerJoin(assets, eq(assets.id, assetDisposals.assetId))
    .leftJoin(requester, eq(requester.id, assetDisposals.requestedBy))
    .leftJoin(decider, eq(decider.id, assetDisposals.decidedBy))
    .where(
      and(
        eq(assetDisposals.orgId, actor.orgId),
        scopeFilter(actor, assets.locationPath),
        assetId ? eq(assetDisposals.assetId, assetId) : undefined,
        q.status === "open" ? inArray(assetDisposals.status, OPEN_DISPOSAL) : q.status === "all" ? undefined : eq(assetDisposals.status, q.status),
        q.q ? sql`(${assets.assetCode} ilike ${"%" + q.q + "%"} or ${assets.name} ilike ${"%" + q.q + "%"})` : undefined,
      ),
    )
    .orderBy(sql`array_position(array['requested','approved','completed','rejected','cancelled']::disposal_status[], ${assetDisposals.status})`, desc(assetDisposals.createdAt));
  const labels = await pathLabels(db, rows.map((r) => r.locationPath));
  return rows.map(({ locationPath, ...r }) => ({ ...r, locationLabel: labels.get(locationPath) ?? "" }));
}

export async function getDisposal(db: DbOrTx, actor: Actor, id: string) {
  const { d, asset } = await loadDisposal(db, actor, id);
  const ids = [d.requestedBy, d.decidedBy, d.completedBy].filter(Boolean) as string[];
  const names = await db.select({ id: users.id, n: users.fullName }).from(users).where(inArray(users.id, ids));
  const nameOf = (x: string | null) => (x ? (names.find((n) => n.id === x)?.n ?? "Unknown user") : null);
  const docs = can(actor, "documents:view")
    ? await db.select().from(documents).where(and(eq(documents.disposalId, id), isNull(documents.archivedAt))).orderBy(asc(documents.createdAt))
    : [];
  const labels = await pathLabels(db, [asset.locationPath]);
  return {
    d,
    asset: { id: asset.id, assetCode: asset.assetCode, name: asset.name, operationalStatus: asset.operationalStatus, lifecycleStage: asset.lifecycleStage, locationLabel: labels.get(asset.locationPath) ?? "", currency: asset.currency, purchaseCost: asset.purchaseCost },
    names: { requestedBy: nameOf(d.requestedBy), decidedBy: nameOf(d.decidedBy), completedBy: nameOf(d.completedBy) },
    documents: docs,
    entries: d.status === "completed" ? await entriesForDisposal(db, id) : [],
    openWorkOrders: d.status === "approved" ? await openWorkOrders(db, asset.id) : [],
    actions: disposalActions(actor, d),
  };
}

export async function disposalStats(db: DbOrTx, actor: Actor) {
  assertCan(actor, "disposal:view");
  const yearStart = `${todayIso().slice(0, 4)}-01-01`;
  const [r] = await db
    .select({
      requested: sql<number>`count(*) filter (where ${assetDisposals.status} = 'requested')::int`,
      approved: sql<number>`count(*) filter (where ${assetDisposals.status} = 'approved')::int`,
      disposedThisYear: sql<number>`count(*) filter (where ${assetDisposals.status} = 'completed' and ${assetDisposals.disposedOn} >= ${yearStart})::int`,
      proceedsThisYear: sql<number>`coalesce(sum(${assetDisposals.actualProceeds}) filter (where ${assetDisposals.status} = 'completed' and ${assetDisposals.disposedOn} >= ${yearStart}), 0)::float`,
    })
    .from(assetDisposals)
    .innerJoin(assets, eq(assets.id, assetDisposals.assetId))
    .where(and(eq(assetDisposals.orgId, actor.orgId), scopeFilter(actor, assets.locationPath)));
  return r;
}
