import { and, asc, desc, eq, gte, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { assetEvaluations, assets, conditionAssessments, inspections, lifecycleEvents, organizations, warranties, workOrders } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, assertCan, scopeFilter } from "@/server/actor";
import { audit } from "@/server/audit";
import { invalid } from "@/server/errors";
import { ageStart, todayIso } from "@/lib/dates";
import { CONDITION_TO_GRADE, DEFAULT_ENGINE_SETTINGS, evaluate, resolveSettings, type EngineInput, type EngineResult, type EngineSettings } from "@/lib/engine";
import { INSPECTION_TYPE, REPAIR_WORK_TYPES } from "@/lib/domain";
import { diffRecords } from "@/lib/diff";

const RETIRED_STATUS = new Set(["disposed", "decommissioned", "lost"]);
const RETIRED_STAGE = new Set(["disposed", "decommissioned", "replaced"]);

export async function loadEngineSettings(db: DbOrTx, orgId: string): Promise<EngineSettings> {
  const [o] = await db.select({ s: organizations.engineSettings }).from(organizations).where(eq(organizations.id, orgId));
  return resolveSettings(o?.s);
}

/**
 * Breakdown dates per asset. A breakdown worked through the portal leaves a "breakdown reported" event. One typed in
 * afterwards as a past service record does not, so those are read from their work orders.
 */
export async function breakdownDates(db: DbOrTx, which: SQL | undefined, since = "1900-01-01"): Promise<{ assetId: string; date: string }[]> {
  const reported = await db
    .select({ assetId: lifecycleEvents.assetId, date: lifecycleEvents.eventDate })
    .from(lifecycleEvents)
    .innerJoin(assets, eq(assets.id, lifecycleEvents.assetId))
    .where(and(which, eq(lifecycleEvents.eventType, "breakdown_reported"), gte(lifecycleEvents.eventDate, since)));
  const past = await db
    .select({ assetId: workOrders.assetId, date: workOrders.reportedOn })
    .from(workOrders)
    .innerJoin(assets, eq(assets.id, workOrders.assetId))
    .where(and(which, eq(workOrders.isHistorical, true), eq(workOrders.status, "closed"), inArray(workOrders.workType, ["breakdown", "emergency"]), gte(workOrders.reportedOn, since)));
  // Someone who logged the event by hand as well still had one breakdown.
  const known = new Set(reported.map((r) => `${r.assetId} ${r.date}`));
  return [...reported, ...past.filter((p) => !known.has(`${p.assetId} ${p.date}`))];
}

/** Gather engine inputs for many assets with a fixed number of queries. */
async function buildInputs(db: DbOrTx, ids: string[], today: string) {
  if (!ids.length) return new Map<string, { input: EngineInput; orgId: string }>();
  const rows = await db.select().from(assets).where(inArray(assets.id, ids));
  const events = await db
    .select({ assetId: lifecycleEvents.assetId, type: lifecycleEvents.eventType, date: lifecycleEvents.eventDate })
    .from(lifecycleEvents)
    .where(and(inArray(lifecycleEvents.assetId, ids), inArray(lifecycleEvents.eventType, ["ppm_completed", "condition_assessed"])));
  const breakdowns = await breakdownDates(db, inArray(assets.id, ids));
  const grades = await db
    .select({ assetId: conditionAssessments.assetId, date: conditionAssessments.assessedOn, grade: conditionAssessments.grade })
    .from(conditionAssessments)
    .where(and(inArray(conditionAssessments.assetId, ids), isNull(conditionAssessments.voidedAt)))
    .orderBy(asc(conditionAssessments.assessedOn), asc(conditionAssessments.createdAt));
  const insp = await db
    .select()
    .from(inspections)
    .where(and(inArray(inspections.assetId, ids), isNull(inspections.voidedAt)))
    .orderBy(asc(inspections.inspectedOn), asc(inspections.createdAt));
  // Verified repair-type work orders are the repair spend the cost rules look at.
  const repairs = await db
    .select({ assetId: workOrders.assetId, date: workOrders.completedOn, amount: workOrders.totalCost })
    .from(workOrders)
    .where(and(inArray(workOrders.assetId, ids), eq(workOrders.status, "closed"), inArray(workOrders.workType, [...REPAIR_WORK_TYPES])));

  const out = new Map<string, { input: EngineInput; orgId: string }>();
  for (const a of rows) {
    const ev = events.filter((e) => e.assetId === a.id);
    const condDates = [...ev.filter((e) => e.type === "condition_assessed").map((e) => e.date), ...grades.filter((g) => g.assetId === a.id).map((g) => g.date)].sort();
    const ai = insp.filter((x) => x.assetId === a.id);
    // Latest inspection of each type decides whether that type is overdue.
    const latestByType = new Map<string, (typeof ai)[number]>();
    for (const x of ai) latestByType.set(x.inspectionType, x);
    const overdue = [...latestByType.values()].filter((x) => x.nextDueOn && x.nextDueOn < today).map((x) => ({ type: INSPECTION_TYPE[x.inspectionType], due: x.nextDueOn! }));
    const last = ai.at(-1);
    out.set(a.id, {
      orgId: a.orgId,
      input: {
        today,
        retired: Boolean(a.archivedAt) || RETIRED_STATUS.has(a.operationalStatus) || RETIRED_STAGE.has(a.lifecycleStage),
        maintainable: a.maintenanceClass === "maintainable",
        ppmRequired: a.ppmRequired,
        maintenanceFrequency: a.maintenanceFrequency,
        serviceStart: ageStart(a)?.date ?? null,
        designLifeYears: a.usefulLifeYears,
        environment: a.environment,
        conditionGrade: CONDITION_TO_GRADE[a.condition] ?? null,
        conditionDate: condDates.at(-1) ?? null,
        conditionHistory: grades.filter((g) => g.assetId === a.id).map(({ date, grade }) => ({ date, grade })),
        criticality: a.criticality,
        replacementCost: a.replacementCost ?? a.purchaseCost,
        ppmDates: ev.filter((e) => e.type === "ppm_completed").map((e) => e.date),
        breakdownDates: breakdowns.filter((b) => b.assetId === a.id).map((b) => b.date),
        repairCosts: repairs.filter((r) => r.assetId === a.id && r.date && r.amount).map((r) => ({ date: r.date!, amount: r.amount! })),
        warrantyEnd: a.warrantyExpiryDate,
        lastInspection: last ? { date: last.inspectedOn, result: last.result } : null,
        overdueInspections: overdue,
      },
    });
  }
  return out;
}

async function store(db: DbOrTx, assetId: string, orgId: string, r: EngineResult) {
  const values = {
    assetId,
    orgId,
    health: r.health,
    stage: r.stage,
    recommendation: r.recommendation,
    risk: r.risk,
    lifeUsed: r.lifeUsed,
    remainingLifeYears: r.remainingLifeYears,
    replacementYear: r.replacementYear,
    conditionGrade: r.conditionGrade,
    result: r as unknown as Record<string, unknown>,
    computedAt: new Date(),
  };
  await db.insert(assetEvaluations).values(values).onConflictDoUpdate({ target: assetEvaluations.assetId, set: values });
}

/** Recompute and store the evaluation for the given assets (same transaction as the change that caused it). */
export async function refreshEvaluations(db: DbOrTx, ids: string[], settings?: EngineSettings) {
  const today = todayIso();
  const inputs = await buildInputs(db, ids, today);
  const cache = new Map<string, EngineSettings>();
  for (const [id, { input, orgId }] of inputs) {
    let s = settings ?? cache.get(orgId);
    if (!s) {
      s = await loadEngineSettings(db, orgId);
      cache.set(orgId, s);
    }
    await store(db, id, orgId, evaluate(input, s));
  }
}
export const refreshEvaluation = (db: DbOrTx, id: string) => refreshEvaluations(db, [id]);

/** Results stored before the engine gained the wear trend and confidence. */
const outdated = sql`not (${assetEvaluations.result} ? 'confidence')`;

/** Age moves every day, so evaluations older than today (or missing) are refreshed in batches. */
export async function refreshStale(db: DbOrTx, orgId: string, limit = 2000) {
  const rows = await db
    .select({ id: assets.id })
    .from(assets)
    .leftJoin(assetEvaluations, eq(assetEvaluations.assetId, assets.id))
    .where(and(eq(assets.orgId, orgId), or(isNull(assetEvaluations.assetId), lt(assetEvaluations.computedAt, sql`date_trunc('day', now())`), outdated)))
    .limit(limit);
  if (!rows.length) return 0;
  const s = await loadEngineSettings(db, orgId);
  for (let i = 0; i < rows.length; i += 200) await refreshEvaluations(db, rows.slice(i, i + 200).map((r) => r.id), s);
  return rows.length;
}

export async function recomputeOrg(db: DbOrTx, orgId: string) {
  const ids = (await db.select({ id: assets.id }).from(assets).where(eq(assets.orgId, orgId))).map((r) => r.id);
  const s = await loadEngineSettings(db, orgId);
  for (let i = 0; i < ids.length; i += 200) await refreshEvaluations(db, ids.slice(i, i + 200), s);
  return ids.length;
}

export async function getEvaluation(db: DbOrTx, assetId: string) {
  const [e] = await db.select().from(assetEvaluations).where(eq(assetEvaluations.assetId, assetId));
  if (e && e.computedAt.toISOString().slice(0, 10) === todayIso() && "confidence" in e.result) return e.result as unknown as EngineResult;
  await refreshEvaluation(db, assetId);
  const [f] = await db.select().from(assetEvaluations).where(eq(assetEvaluations.assetId, assetId));
  return (f?.result ?? null) as unknown as EngineResult | null;
}

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

const num = (min: number, max: number, label: string) => z.coerce.number({ error: `${label} must be a number` }).min(min, `${label}: at least ${min}`).max(max, `${label}: at most ${max}`);
export const settingsSchema = z
  .object({
    thresholds: z.object({
      planLifePct: num(10, 200, "Plan at life used"),
      replaceCost12Pct: num(1, 500, "Replace at 12-month repair spend"),
      planCost36Pct: num(1, 500, "Plan at 3-year repair spend"),
      planBreakdowns12: num(1, 50, "Plan at breakdowns"),
      overhaulLifePct: num(1, 200, "Overhaul below life used"),
      staleConditionDays: num(30, 3650, "Condition grade goes stale after"),
      warrantyWarnDays: num(1, 730, "Warn before warranty expiry"),
      trendPlanMonths: num(1, 60, "Plan when grades point to poor within"),
    }),
    weights: z.object({ condition: num(0, 100, "Condition weight"), life: num(0, 100, "Life weight"), ppm: num(0, 100, "PPM weight"), reliability: num(0, 100, "Reliability weight") }),
    environmentFactors: z.object({ indoor: num(0.1, 1.5, "Indoor factor"), outdoor: num(0.1, 1.5, "Outdoor factor"), harsh: num(0.1, 1.5, "Harsh factor") }),
    criticalityFactors: z.object({ critical: num(0.1, 5, "Critical factor"), high: num(0.1, 5, "High factor"), medium: num(0.1, 5, "Medium factor"), low: num(0.1, 5, "Low factor") }),
  })
  .refine((s) => s.weights.condition + s.weights.life + s.weights.ppm + s.weights.reliability > 0, { message: "At least one weight must be above zero", path: ["weights", "condition"] });

export async function saveEngineSettings(db: DbOrTx, actor: Actor, input: unknown, ip?: string | null) {
  assertCan(actor, "settings:manage");
  const parsed = settingsSchema.safeParse(input);
  if (!parsed.success) {
    const fe: Record<string, string[]> = {};
    for (const i of parsed.error.issues) (fe[i.path.join(".")] ??= []).push(i.message);
    throw invalid("Please correct the settings", fe);
  }
  const before = await loadEngineSettings(db, actor.orgId);
  await db.update(organizations).set({ engineSettings: parsed.data, updatedAt: new Date() }).where(eq(organizations.id, actor.orgId));
  const flat = (s: EngineSettings) => Object.fromEntries(Object.entries(s).flatMap(([g, v]) => Object.entries(v).map(([k, x]) => [`${g}.${k}`, x])));
  await audit(db, actor, { action: "settings.engine", entityType: "settings", summary: "Changed lifecycle engine settings", changes: diffRecords(flat(before), flat(parsed.data)), ip });
  return recomputeOrg(db, actor.orgId);
}

export async function resetEngineSettings(db: DbOrTx, actor: Actor, ip?: string | null) {
  return saveEngineSettings(db, actor, DEFAULT_ENGINE_SETTINGS, ip);
}

/* ------------------------------------------------------------------ */
/* Portfolio views                                                     */
/* ------------------------------------------------------------------ */

export async function portfolioSummary(db: DbOrTx, actor: Actor) {
  assertCan(actor, "lifecycle:view");
  await refreshStale(db, actor.orgId);
  const scope = and(eq(assets.orgId, actor.orgId), isNull(assets.archivedAt), scopeFilter(actor, assets.locationPath));
  const byRec = await db
    .select({ rec: assetEvaluations.recommendation, n: sql<number>`count(*)::int` })
    .from(assetEvaluations)
    .innerJoin(assets, eq(assets.id, assetEvaluations.assetId))
    .where(scope)
    .groupBy(assetEvaluations.recommendation);
  const byStage = await db
    .select({ stage: assetEvaluations.stage, n: sql<number>`count(*)::int` })
    .from(assetEvaluations)
    .innerJoin(assets, eq(assets.id, assetEvaluations.assetId))
    .where(scope)
    .groupBy(assetEvaluations.stage);
  const [agg] = await db
    .select({ avg: sql<number | null>`round(avg(${assetEvaluations.health}))::int`, scored: sql<number>`count(${assetEvaluations.health})::int`, total: sql<number>`count(*)::int` })
    .from(assetEvaluations)
    .innerJoin(assets, eq(assets.id, assetEvaluations.assetId))
    .where(scope);
  const year = Number(todayIso().slice(0, 4));
  const horizon = await db
    .select({ year: assetEvaluations.replacementYear, n: sql<number>`count(*)::int`, cost: sql<number>`coalesce(sum(coalesce(${assets.replacementCost}, ${assets.purchaseCost})), 0)::float` })
    .from(assetEvaluations)
    .innerJoin(assets, eq(assets.id, assetEvaluations.assetId))
    .where(and(scope, sql`${assetEvaluations.replacementYear} between ${year} and ${year + 9}`))
    .groupBy(assetEvaluations.replacementYear)
    .orderBy(asc(assetEvaluations.replacementYear));
  const top = await db
    .select({
      id: assets.id,
      assetCode: assets.assetCode,
      name: assets.name,
      criticality: assets.criticality,
      health: assetEvaluations.health,
      recommendation: assetEvaluations.recommendation,
      risk: assetEvaluations.risk,
      replacementYear: assetEvaluations.replacementYear,
      result: assetEvaluations.result,
    })
    .from(assetEvaluations)
    .innerJoin(assets, eq(assets.id, assetEvaluations.assetId))
    .where(and(scope, inArray(assetEvaluations.recommendation, ["replace", "plan", "overhaul", "monitor"])))
    .orderBy(desc(assetEvaluations.risk))
    .limit(15);
  return {
    byRecommendation: Object.fromEntries(byRec.map((r) => [r.rec, r.n])) as Record<string, number>,
    byStage: Object.fromEntries(byStage.map((r) => [r.stage, r.n])) as Record<string, number>,
    averageHealth: agg?.avg ?? null,
    scored: agg?.scored ?? 0,
    total: agg?.total ?? 0,
    horizon: Array.from({ length: 10 }, (_, i) => {
      const h = horizon.find((r) => r.year === year + i);
      return { year: year + i, count: h?.n ?? 0, cost: h?.cost ?? 0 };
    }),
    top: top.map((t) => ({ ...t, reasons: ((t.result as { reasons?: { text: string }[] }).reasons ?? []).map((r) => r.text) })),
  };
}
