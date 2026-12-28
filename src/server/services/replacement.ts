import { and, asc, desc, eq, inArray, isNull, notInArray, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { assetEvaluations, assets, replacementPlans, users } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, assertCan, can, scopeFilter } from "@/server/actor";
import { audit } from "@/server/audit";
import { conflict, forbidden, invalid, notFound } from "@/server/errors";
import { zodFieldErrors } from "@/server/validation/asset";
import { todayIso } from "@/lib/dates";
import { REPLACEMENT_PRIORITY, REPLACEMENT_STATUS, keys, type ReplacementStatus } from "@/lib/domain";
import { cents, escalate } from "@/lib/finance";
import { getAssetRow, recordEvent } from "./assets";
import { pathLabels } from "./locations";
import { notify, usersWhoCan } from "./notifications";
import { getFinancialSettings } from "./financials";
import { refreshEvaluation } from "./lifecycle";

type Plan = typeof replacementPlans.$inferSelect;
export const OPEN_PLAN: ReplacementStatus[] = ["proposed", "approved", "ordered", "deferred"];

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);
const thisYear = () => Number(todayIso().slice(0, 4));

const planSchema = z.object({
  plannedYear: z.coerce.number({ error: "Enter the year" }).int("Enter a year"),
  estimatedCost: z.coerce.number({ error: "Enter the estimated cost" }).min(0, "Cannot be negative").max(1_000_000_000_000),
  priority: z.enum(keys(REPLACEMENT_PRIORITY)).default("medium"),
  justification: z.string().trim().min(10, "Explain why in a sentence or two").max(4000),
  proposedSpec: optText(4000),
  budgetRef: optText(80),
});

function checkYear(y: number) {
  const now = thisYear();
  if (y < now || y > now + 30) throw invalid(`Planned year must be between ${now} and ${now + 30}`, { plannedYear: [`${now} to ${now + 30}`] });
}

async function loadPlan(db: DbOrTx, actor: Actor, id: string, forUpdate = false) {
  assertCan(actor, "replacement:view");
  if (!z.uuid().safeParse(id).success) throw notFound("Replacement plan not found");
  const q = db.select().from(replacementPlans).where(and(eq(replacementPlans.id, id), eq(replacementPlans.orgId, actor.orgId)));
  const [plan] = forUpdate ? await q.for("update") : await q;
  if (!plan) throw notFound("Replacement plan not found");
  const asset = await getAssetRow(db, actor, plan.assetId);
  return { plan, asset };
}

/** What the actor may do next with a plan. The service functions enforce the same rules. */
export function planActions(actor: Actor, p: Pick<Plan, "status" | "proposedBy">) {
  const edit = can(actor, "replacement:edit");
  const approve = can(actor, "replacement:approve");
  const open = OPEN_PLAN.includes(p.status);
  return {
    edit: (edit || (p.proposedBy === actor.userId && can(actor, "replacement:create"))) && (p.status === "proposed" || p.status === "deferred"),
    approve: approve && (p.status === "proposed" || p.status === "deferred") && p.proposedBy !== actor.userId,
    approveBlockedOwn: approve && (p.status === "proposed" || p.status === "deferred") && p.proposedBy === actor.userId,
    order: edit && p.status === "approved",
    complete: edit && (p.status === "approved" || p.status === "ordered"),
    defer: edit && (p.status === "proposed" || p.status === "approved" || p.status === "ordered"),
    cancel: open && (edit || approve || (p.proposedBy === actor.userId && can(actor, "replacement:create"))),
  };
}

async function setStatus(db: DbOrTx, plan: Plan, set: Partial<typeof replacementPlans.$inferInsert>) {
  const [row] = await db
    .update(replacementPlans)
    .set({ ...set, version: plan.version + 1, updatedAt: new Date() })
    .where(and(eq(replacementPlans.id, plan.id), eq(replacementPlans.version, plan.version)))
    .returning();
  if (!row) throw conflict("Someone else changed this plan at the same moment. Reload and try again.");
  return row;
}

/* ------------------------------------------------------------------ */
/* Write                                                               */
/* ------------------------------------------------------------------ */

export async function proposePlan(db: DbOrTx, actor: Actor, assetId: string, input: unknown, ip?: string | null) {
  assertCan(actor, "replacement:create");
  const p = planSchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the highlighted fields", zodFieldErrors(p.error));
  checkYear(p.data.plannedYear);
  const asset = await getAssetRow(db, actor, assetId);
  if (asset.archivedAt) throw conflict("This asset is archived");
  if (asset.operationalStatus === "disposed") throw conflict("This asset has been disposed");
  const [open] = await db.select({ id: replacementPlans.id }).from(replacementPlans).where(and(eq(replacementPlans.assetId, assetId), inArray(replacementPlans.status, OPEN_PLAN)));
  if (open) throw conflict("This asset already has an open replacement plan. Edit or cancel that one.");
  const [row] = await db
    .insert(replacementPlans)
    .values({ ...p.data, estimatedCost: cents(p.data.estimatedCost), orgId: actor.orgId, assetId, currency: asset.currency, proposedBy: actor.userId })
    .returning();
  await audit(db, actor, {
    action: "replacement.propose",
    entityType: "asset",
    entityId: assetId,
    summary: `Replacement of ${asset.assetCode} proposed for ${row.plannedYear}${Number(row.estimatedCost) > 0 ? ` (${asset.currency} ${row.estimatedCost})` : ""}`,
    meta: { planId: row.id },
    ip,
  });
  const approvers = await usersWhoCan(db, actor.orgId, "replacement:approve", asset.locationPath);
  await notify(db, actor.orgId, approvers.filter((u) => u !== actor.userId), {
    kind: "replacement.proposed",
    title: `Replacement proposed: ${asset.assetCode} ${asset.name}`,
    body: `${row.plannedYear}, ${asset.currency} ${row.estimatedCost.toLocaleString("en-US")}. ${row.justification}`,
    link: `/replacement?plan=${row.id}`,
  });
  return row;
}

export async function updatePlan(db: DbOrTx, actor: Actor, id: string, input: unknown, ip?: string | null) {
  const { plan, asset } = await loadPlan(db, actor, id, true);
  if (!planActions(actor, plan).edit) throw forbidden(plan.status === "proposed" || plan.status === "deferred" ? undefined : "Only proposed or deferred plans can be edited. Defer it first.");
  const p = planSchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the highlighted fields", zodFieldErrors(p.error));
  checkYear(p.data.plannedYear);
  const row = await setStatus(db, plan, { ...p.data, estimatedCost: cents(p.data.estimatedCost) });
  const changes = Object.fromEntries(
    (["plannedYear", "estimatedCost", "priority", "justification", "proposedSpec", "budgetRef"] as const).filter((k) => plan[k] !== row[k]).map((k) => [k, { from: plan[k], to: row[k] }]),
  );
  await audit(db, actor, { action: "replacement.update", entityType: "asset", entityId: asset.id, summary: `Replacement plan for ${asset.assetCode} edited`, changes, meta: { planId: id }, ip });
  return row;
}

export async function approvePlan(db: DbOrTx, actor: Actor, id: string, notes: string | null, ip?: string | null) {
  const { plan, asset } = await loadPlan(db, actor, id, true);
  const acts = planActions(actor, plan);
  if (acts.approveBlockedOwn) throw forbidden("You proposed this replacement, so someone else approves it");
  if (!acts.approve) throw forbidden(plan.status === "proposed" || plan.status === "deferred" ? undefined : "Only proposed or deferred plans can be approved");
  checkYear(plan.plannedYear);
  const row = await setStatus(db, plan, { status: "approved", approvedBy: actor.userId, approvedAt: new Date(), approvalNotes: notes?.trim() || null, statusReason: null });
  await audit(db, actor, { action: "replacement.approve", entityType: "asset", entityId: asset.id, summary: `Replacement of ${asset.assetCode} approved for ${row.plannedYear}`, meta: { planId: id }, ip });
  await notify(db, actor.orgId, [plan.proposedBy], { kind: "replacement.approved", title: `Replacement approved: ${asset.assetCode}`, body: notes || null, link: `/replacement?plan=${id}` });
  return row;
}

export async function markOrdered(db: DbOrTx, actor: Actor, id: string, budgetRef: string | null, ip?: string | null) {
  const { plan, asset } = await loadPlan(db, actor, id, true);
  if (!planActions(actor, plan).order) throw forbidden("Only approved plans can be marked as ordered");
  const row = await setStatus(db, plan, { status: "ordered", budgetRef: budgetRef?.trim() || plan.budgetRef });
  await audit(db, actor, { action: "replacement.order", entityType: "asset", entityId: asset.id, summary: `Replacement of ${asset.assetCode} ordered`, meta: { planId: id, budgetRef: row.budgetRef }, ip });
  return row;
}

const deferSchema = z.object({
  plannedYear: z.coerce.number({ error: "Enter the new year" }).int(),
  reason: z.string().trim().min(5, "Say why it is deferred").max(1000),
});

export async function deferPlan(db: DbOrTx, actor: Actor, id: string, input: unknown, ip?: string | null) {
  const { plan, asset } = await loadPlan(db, actor, id, true);
  if (!planActions(actor, plan).defer) throw forbidden("This plan can't be deferred");
  const p = deferSchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the highlighted fields", zodFieldErrors(p.error));
  checkYear(p.data.plannedYear);
  if (p.data.plannedYear <= plan.plannedYear) throw invalid("Deferring moves the plan to a later year", { plannedYear: [`After ${plan.plannedYear}`] });
  // A deferred plan needs approving again: the money moved to another year's budget.
  const row = await setStatus(db, plan, { status: "deferred", plannedYear: p.data.plannedYear, statusReason: p.data.reason, approvedBy: null, approvedAt: null });
  await audit(db, actor, {
    action: "replacement.defer",
    entityType: "asset",
    entityId: asset.id,
    summary: `Replacement of ${asset.assetCode} deferred from ${plan.plannedYear} to ${row.plannedYear}: ${p.data.reason}`,
    changes: { plannedYear: { from: plan.plannedYear, to: row.plannedYear }, status: { from: plan.status, to: "deferred" } },
    meta: { planId: id },
    ip,
  });
  return row;
}

const completeSchema = z.object({
  completedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date it was replaced"),
  actualCost: z
    .union([z.literal(""), z.null(), z.undefined(), z.coerce.number({ error: "Enter the cost" }).min(0)])
    .optional()
    .transform((v) => (v === "" || v == null ? null : cents(v as number))),
  replacementAssetId: z
    .uuid()
    .nullish()
    .or(z.literal(""))
    .transform((v) => v || null),
});

/** The old asset is marked replaced (lifecycle stage and timeline). Disposing of it is a separate, approved step. */
export async function completePlan(db: DbOrTx, actor: Actor, id: string, input: unknown, ip?: string | null) {
  const { plan, asset } = await loadPlan(db, actor, id, true);
  if (!planActions(actor, plan).complete) throw forbidden("Only approved or ordered plans can be completed");
  const p = completeSchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the highlighted fields", zodFieldErrors(p.error));
  if (p.data.completedOn > todayIso()) throw invalid("Cannot be in the future", { completedOn: ["Cannot be in the future"] });
  let newAsset: Awaited<ReturnType<typeof getAssetRow>> | null = null;
  if (p.data.replacementAssetId) {
    if (p.data.replacementAssetId === asset.id) throw invalid("Choose the new asset, not this one", { replacementAssetId: ["Same asset"] });
    newAsset = await getAssetRow(db, actor, p.data.replacementAssetId).catch(() => {
      throw invalid("New asset not found in your sites", { replacementAssetId: ["Not found"] });
    });
  }
  const row = await setStatus(db, plan, { status: "completed", completedOn: p.data.completedOn, actualCost: p.data.actualCost, replacementAssetId: newAsset?.id ?? null });
  await recordEvent(db, actor, {
    assetId: asset.id,
    eventType: "replaced",
    eventDate: p.data.completedOn,
    description: newAsset ? `Replaced by ${newAsset.assetCode} ${newAsset.name} under the approved replacement plan` : "Replaced under the approved replacement plan",
    details: { planId: id, replacementAssetId: newAsset?.id ?? null, actualCost: p.data.actualCost },
  });
  if (newAsset)
    await recordEvent(db, actor, {
      assetId: newAsset.id,
      eventType: "note",
      eventDate: p.data.completedOn,
      description: `Installed as the replacement for ${asset.assetCode} ${asset.name}`,
      details: { planId: id, replacedAssetId: asset.id },
    });
  if (asset.lifecycleStage !== "replaced") {
    await db.update(assets).set({ lifecycleStage: "replaced", version: asset.version + 1, updatedBy: actor.userId, updatedAt: new Date() }).where(eq(assets.id, asset.id));
    await audit(db, actor, {
      action: "asset.update",
      entityType: "asset",
      entityId: asset.id,
      summary: `Lifecycle stage of ${asset.assetCode} set to Replaced`,
      changes: { lifecycleStage: { from: asset.lifecycleStage, to: "replaced" } },
      meta: { source: "replacement_plan", planId: id },
    });
  }
  await audit(db, actor, { action: "replacement.complete", entityType: "asset", entityId: asset.id, summary: `Replacement of ${asset.assetCode} completed`, meta: { planId: id }, ip });
  await refreshEvaluation(db, asset.id);
  return row;
}

export async function cancelPlan(db: DbOrTx, actor: Actor, id: string, reason: string, ip?: string | null) {
  const { plan, asset } = await loadPlan(db, actor, id, true);
  if (!planActions(actor, plan).cancel) throw forbidden("This plan can't be cancelled");
  const r = z.string().trim().min(5, "Give a reason of at least 5 characters").max(1000).safeParse(reason);
  if (!r.success) throw invalid("A reason is required", { reason: [r.error.issues[0].message] });
  const row = await setStatus(db, plan, { status: "cancelled", statusReason: r.data });
  await audit(db, actor, { action: "replacement.cancel", entityType: "asset", entityId: asset.id, summary: `Replacement plan for ${asset.assetCode} cancelled: ${r.data}`, meta: { planId: id }, ip });
  return row;
}

/* ------------------------------------------------------------------ */
/* Read                                                                */
/* ------------------------------------------------------------------ */

export const planListSchema = z.object({
  status: z.enum(["open", "all", ...keys(REPLACEMENT_STATUS)]).default("open"),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  q: z.string().trim().max(100).optional(),
  assetId: z.uuid().optional(),
});

const proposer = alias(users, "proposer");
const approver = alias(users, "approver");

export async function listPlans(db: DbOrTx, actor: Actor, input: z.input<typeof planListSchema> = {}) {
  assertCan(actor, "replacement:view");
  const q = planListSchema.safeParse(input).data ?? planListSchema.parse({});
  const rows = await db
    .select({
      p: replacementPlans,
      assetCode: assets.assetCode,
      assetName: assets.name,
      criticality: assets.criticality,
      locationPath: assets.locationPath,
      proposedByName: proposer.fullName,
      approvedByName: approver.fullName,
      health: assetEvaluations.health,
      recommendation: assetEvaluations.recommendation,
    })
    .from(replacementPlans)
    .innerJoin(assets, eq(assets.id, replacementPlans.assetId))
    .leftJoin(proposer, eq(proposer.id, replacementPlans.proposedBy))
    .leftJoin(approver, eq(approver.id, replacementPlans.approvedBy))
    .leftJoin(assetEvaluations, eq(assetEvaluations.assetId, assets.id))
    .where(
      and(
        eq(replacementPlans.orgId, actor.orgId),
        scopeFilter(actor, assets.locationPath),
        q.status === "open" ? inArray(replacementPlans.status, OPEN_PLAN) : q.status === "all" ? undefined : eq(replacementPlans.status, q.status),
        q.year ? eq(replacementPlans.plannedYear, q.year) : undefined,
        q.assetId ? eq(replacementPlans.assetId, q.assetId) : undefined,
        q.q ? sql`(${assets.assetCode} ilike ${"%" + q.q + "%"} or ${assets.name} ilike ${"%" + q.q + "%"})` : undefined,
      ),
    )
    .orderBy(asc(replacementPlans.plannedYear), sql`array_position(array['urgent','high','medium','low']::replacement_priority[], ${replacementPlans.priority})`, desc(replacementPlans.createdAt));
  const labels = await pathLabels(db, rows.map((r) => r.locationPath));
  return rows.map(({ locationPath, ...r }) => ({ ...r, locationLabel: labels.get(locationPath) ?? "", actions: planActions(actor, r.p) }));
}

/**
 * Capital expenditure by year for the next ten years: open replacement plans (approved or ordered
 * counted as committed, proposed or deferred as pending), plus the engine's replacement year for
 * assets that have no plan yet, at their replacement cost escalated to that year. Anything planned
 * for an earlier year that is still open is counted in the current year.
 */
export async function capexForecast(db: DbOrTx, actor: Actor, extra?: SQL) {
  assertCan(actor, "replacement:view");
  const year = thisYear();
  const { costEscalationPct } = await getFinancialSettings(db, actor.orgId);
  const scope = and(eq(assets.orgId, actor.orgId), isNull(assets.archivedAt), scopeFilter(actor, assets.locationPath), extra);
  const plans = await db
    .select({ y: replacementPlans.plannedYear, status: replacementPlans.status, cost: replacementPlans.estimatedCost, currency: replacementPlans.currency })
    .from(replacementPlans)
    .innerJoin(assets, eq(assets.id, replacementPlans.assetId))
    .where(and(scope, inArray(replacementPlans.status, OPEN_PLAN)));
  const planned = new Set(
    (
      await db
        .select({ id: replacementPlans.assetId })
        .from(replacementPlans)
        .innerJoin(assets, eq(assets.id, replacementPlans.assetId))
        .where(and(scope, inArray(replacementPlans.status, OPEN_PLAN)))
    ).map((r) => r.id),
  );
  const engine = await db
    .select({ id: assets.id, y: assetEvaluations.replacementYear, cost: sql<number | null>`coalesce(${assets.replacementCost}, ${assets.purchaseCost})::float`, currency: assets.currency })
    .from(assetEvaluations)
    .innerJoin(assets, eq(assets.id, assetEvaluations.assetId))
    .where(and(scope, notInArray(assets.operationalStatus, ["disposed"]), sql`${assetEvaluations.replacementYear} <= ${year + 9}`, sql`${assetEvaluations.recommendation} <> 'retired'`));
  const currencies = new Set([...plans.map((p) => p.currency), ...engine.map((e) => e.currency)]);
  const years = Array.from({ length: 10 }, (_, i) => ({ year: year + i, committed: 0, pending: 0, plans: 0, estimate: 0, estimateAssets: 0, noCost: 0 }));
  for (const p of plans) {
    const b = years[Math.max(0, Math.min(9, p.y - year))];
    if (p.y > year + 9) continue;
    if (p.status === "approved" || p.status === "ordered") b.committed += p.cost;
    else b.pending += p.cost;
    b.plans++;
  }
  for (const e of engine) {
    if (planned.has(e.id) || e.y == null) continue;
    const b = years[Math.max(0, e.y - year)];
    b.estimateAssets++;
    if (e.cost == null) b.noCost++;
    else b.estimate += escalate(e.cost, costEscalationPct, Math.max(0, e.y - year));
  }
  for (const b of years) {
    b.committed = cents(b.committed);
    b.pending = cents(b.pending);
    b.estimate = cents(b.estimate);
  }
  return { years, costEscalationPct, currencies: [...currencies], mixedCurrencies: currencies.size > 1 };
}

/** Assets the engine says to replace or plan for that have no open replacement plan yet. */
export async function replacementCandidates(db: DbOrTx, actor: Actor, limit = 50) {
  assertCan(actor, "replacement:view");
  const rows = await db
    .select({
      id: assets.id,
      assetCode: assets.assetCode,
      name: assets.name,
      criticality: assets.criticality,
      currency: assets.currency,
      cost: sql<number | null>`coalesce(${assets.replacementCost}, ${assets.purchaseCost})::float`,
      recommendation: assetEvaluations.recommendation,
      replacementYear: assetEvaluations.replacementYear,
      health: assetEvaluations.health,
      risk: assetEvaluations.risk,
    })
    .from(assetEvaluations)
    .innerJoin(assets, eq(assets.id, assetEvaluations.assetId))
    .where(
      and(
        eq(assets.orgId, actor.orgId),
        isNull(assets.archivedAt),
        scopeFilter(actor, assets.locationPath),
        inArray(assetEvaluations.recommendation, ["replace", "plan"]),
        sql`not exists (select 1 from replacement_plans rp where rp.asset_id = ${assets.id} and rp.status in ('proposed','approved','ordered','deferred'))`,
      ),
    )
    .orderBy(desc(assetEvaluations.risk))
    .limit(limit);
  return rows;
}

/** The asset's open plan (if any) and earlier ones, for the asset page. */
export async function plansForAsset(db: DbOrTx, actor: Actor, assetId: string) {
  return listPlans(db, actor, { assetId, status: "all" });
}

/** Defaults for a new plan on an asset: the engine's year and the replacement cost escalated to it. */
export async function planDefaults(db: DbOrTx, actor: Actor, assetId: string) {
  const a = await getAssetRow(db, actor, assetId);
  const [ev] = await db.select({ y: assetEvaluations.replacementYear }).from(assetEvaluations).where(eq(assetEvaluations.assetId, assetId));
  const { costEscalationPct } = await getFinancialSettings(db, actor.orgId);
  const year = Math.max(thisYear(), ev?.y ?? thisYear() + 1);
  const base = a.replacementCost ?? a.purchaseCost ?? null;
  return { plannedYear: year, baseCost: base, escalationPct: costEscalationPct, fromYear: thisYear(), currency: a.currency };
}

/** Assets that could be the replacement: same location, not this one, not disposed, newest first. */
export async function replacementAssetOptions(db: DbOrTx, actor: Actor, assetId: string): Promise<[string, string][]> {
  const a = await getAssetRow(db, actor, assetId);
  const rows = await db
    .select({ id: assets.id, code: assets.assetCode, name: assets.name })
    .from(assets)
    .where(and(eq(assets.orgId, actor.orgId), eq(assets.locationId, a.locationId), sql`${assets.id} <> ${a.id}`, isNull(assets.archivedAt), notInArray(assets.operationalStatus, ["disposed"]), scopeFilter(actor, assets.locationPath)))
    .orderBy(desc(assets.createdAt))
    .limit(50);
  return rows.map((r) => [r.id, `${r.code} ${r.name}`]);
}

/** Capex workbook: the ten-year forecast and every plan in scope. Needs replacement:export. */
export async function exportReplacementXlsx(db: DbOrTx, actor: Actor, ip?: string | null) {
  assertCan(actor, "replacement:export");
  const ExcelJS = (await import("exceljs")).default;
  const [fc, plans] = await Promise.all([capexForecast(db, actor), listPlans(db, actor, { status: "all" })]);
  const wb = new ExcelJS.Workbook();
  const f = wb.addWorksheet("Capex forecast");
  f.addRow(["Year", "Committed (approved / ordered)", "Pending (proposed / deferred)", "Plans", "Engine estimate (no plan)", "Assets in estimate", "Assets with no cost"]).font = { bold: true };
  fc.years.forEach((y) => f.addRow([y.year, y.committed, y.pending, y.plans, y.estimate, y.estimateAssets, y.noCost]));
  f.addRow([]);
  f.addRow([`Engine estimates escalated at ${fc.costEscalationPct}% a year. Open plans for earlier years are counted in the first year.`]);
  f.columns.forEach((c) => (c.width = 24));
  const p = wb.addWorksheet("Plans");
  p.addRow(["Asset code", "Asset", "Location", "Status", "Priority", "Planned year", "Estimated cost", "Currency", "Actual cost", "Budget ref", "Justification", "Proposed by", "Approved by", "Completed on"]).font = { bold: true };
  plans.forEach((r) =>
    p.addRow([r.assetCode, r.assetName, r.locationLabel, REPLACEMENT_STATUS[r.p.status], REPLACEMENT_PRIORITY[r.p.priority], r.p.plannedYear, r.p.estimatedCost, r.p.currency, r.p.actualCost ?? "", r.p.budgetRef ?? "", r.p.justification, r.proposedByName ?? "", r.approvedByName ?? "", r.p.completedOn ?? ""]),
  );
  p.views = [{ state: "frozen", ySplit: 1 }];
  p.columns.forEach((c) => (c.width = 18));
  await audit(db, actor, { action: "replacement.export", entityType: "replacement_plan", summary: `Exported capex forecast and ${plans.length} plan(s)`, ip });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
