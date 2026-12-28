import { and, asc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { assetCategories, assetEvaluations, assets, inspections, lifecycleEvents, locationLevels, locationNodes, replacementPlans, workOrders } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, assertCan, can, scopeFilter } from "@/server/actor";
import { addDays, addMonths, ageStart, assetAgeYears, daysBetween, formatDate, todayIso } from "@/lib/dates";
import { CONDITION_TO_GRADE, type EngineResult } from "@/lib/engine";
import { REPAIR_WORK_TYPES } from "@/lib/domain";
import { CLEAR_DROP } from "@/lib/deterioration";
import { applyFilters, parseQuestion, sortFacts, type Fact, type Question } from "@/lib/ask";
import { backtest, forecastBreakdowns, poissonTail, projectHealth, type Backtest, type BreakdownForecast, type ReliabilityUnit } from "@/lib/forecast";
import { getAssetRow } from "./assets";
import { breakdownDates, getEvaluation, loadEngineSettings, refreshStale } from "./lifecycle";

/**
 * Forecasts, patterns and questions over the register. Everything is worked out here from the portal's own
 * records: no outside service is called and nothing leaves the server.
 *
 * Breakdown rates are learned from the whole organisation, because a site alone rarely has enough history.
 * What is shown is always limited to the assets the signed-in person may see.
 */

/** Same definition of retired as the engine (services/lifecycle.ts), read from its stored result. */
const active = and(isNull(assets.archivedAt), sql`${assets.operationalStatus} not in ('disposed','decommissioned','lost')`, sql`${assets.lifecycleStage} not in ('disposed','decommissioned','replaced')`);

/** Peer groups need the same exact model of rates everywhere, so one function builds the units. */
async function reliability(db: DbOrTx, orgId: string, today: string) {
  const rows = await db
    .select({
      id: assets.id,
      typeId: assets.typeId,
      subcategoryId: assets.subcategoryId,
      categoryId: assets.categoryId,
      commissioningDate: assets.commissioningDate,
      inServiceDate: assets.inServiceDate,
      installationDate: assets.installationDate,
      acquisitionDate: assets.acquisitionDate,
    })
    .from(assets)
    .where(and(eq(assets.orgId, orgId), active, eq(assets.maintenanceClass, "maintainable")));
  // Four years: three for the forecast and one more so last year's forecast can be checked.
  const events = await breakdownDates(db, eq(assets.orgId, orgId), addMonths(today, -48)!);
  const [first] = await db
    .select({ d: sql<string | null>`min(${lifecycleEvents.eventDate})` })
    .from(lifecycleEvents)
    .innerJoin(assets, eq(assets.id, lifecycleEvents.assetId))
    .where(and(eq(assets.orgId, orgId), inArray(lifecycleEvents.eventType, ["breakdown_reported", "ppm_completed", "repair_completed"])));
  const byAsset = new Map<string, string[]>();
  for (const e of events) byAsset.set(e.assetId, [...(byAsset.get(e.assetId) ?? []), e.date]);
  const units: ReliabilityUnit[] = rows.map((r) => ({
    id: r.id,
    groups: [r.typeId, r.subcategoryId, r.categoryId].filter((x): x is string => Boolean(x)),
    serviceStart: ageStart(r)?.date ?? null,
    breakdowns: byAsset.get(r.id) ?? [],
  }));
  return { units, recordStart: first?.d ?? null, forecasts: forecastBreakdowns(units, first?.d ?? null, today) };
}

type Loaded = Fact & { serial: string | null; model: string | null; subcategoryId: string | null; result: EngineResult };

async function loadFacts(db: DbOrTx, actor: Actor, forecasts: Map<string, BreakdownForecast>): Promise<{ facts: Loaded[]; nodes: Map<string, { id: string; code: string; name: string; level: string }>; categories: { id: string; code: string; name: string }[] }> {
  const rows = await db
    .select({ a: assets, result: assetEvaluations.result })
    .from(assets)
    .innerJoin(assetEvaluations, eq(assetEvaluations.assetId, assets.id))
    .where(and(eq(assets.orgId, actor.orgId), isNull(assets.archivedAt), scopeFilter(actor, assets.locationPath)))
    .orderBy(asc(assets.assetCode));
  const nodes = new Map(
    (
      await db
        .select({ id: locationNodes.id, code: locationNodes.code, name: locationNodes.name, level: locationLevels.name })
        .from(locationNodes)
        .innerJoin(locationLevels, eq(locationLevels.id, locationNodes.levelId))
        .where(eq(locationNodes.orgId, actor.orgId))
    ).map((n) => [n.id, n]),
  );
  const categories = await db.select({ id: assetCategories.id, code: assetCategories.code, name: assetCategories.name }).from(assetCategories).where(eq(assetCategories.orgId, actor.orgId));
  const catName = new Map(categories.map((c) => [c.id, c.name]));
  const planned = can(actor, "replacement:view")
    ? new Set((await db.select({ id: replacementPlans.assetId }).from(replacementPlans).innerJoin(assets, eq(assets.id, replacementPlans.assetId)).where(and(eq(assets.orgId, actor.orgId), inArray(replacementPlans.status, ["proposed", "approved", "ordered", "deferred"])))).map((p) => p.id))
    : null;
  const facts = rows.map(({ a, result }): Loaded => {
    const r = result as unknown as EngineResult;
    const path = a.locationPath.split("/").filter(Boolean);
    return {
      id: a.id,
      code: a.assetCode,
      name: a.name,
      path,
      location: path.slice(2).map((id) => nodes.get(id)?.name).filter(Boolean).join(" › ") || (nodes.get(path.at(-1) ?? "")?.name ?? ""),
      categoryIds: [a.categoryId, a.subcategoryId, a.typeId].filter((x): x is string => Boolean(x)),
      category: catName.get(a.subcategoryId ?? a.categoryId) ?? "",
      manufacturer: a.manufacturer,
      criticality: a.criticality,
      condition: a.condition,
      status: a.operationalStatus,
      maintenanceClass: a.maintenanceClass,
      ageYears: assetAgeYears(a),
      health: r.health,
      recommendation: r.recommendation,
      stage: r.stage,
      risk: r.risk,
      replacementYear: r.replacementYear,
      breakdowns12: r.breakdowns12,
      ppmOverdue: Boolean(r.ppm?.recorded && (r.ppm.overdueDays ?? 0) > 0),
      warrantyEnd: a.warrantyExpiryDate,
      fail12: forecasts.get(a.id)?.p12 ?? null,
      poorOn: r.trend?.poorOn ?? null,
      hasPlan: planned ? planned.has(a.id) : null,
      reasons: r.reasons.map((x) => x.text),
      serial: a.serialNumber,
      model: a.modelNumber,
      subcategoryId: a.subcategoryId ?? a.categoryId,
      result: r,
    };
  });
  return { facts, nodes, categories };
}

/* ------------------------------------------------------------------ */
/* Patterns                                                            */
/* ------------------------------------------------------------------ */

export type PatternKind = "model" | "outlier" | "comeback" | "ppm" | "mismatch" | "wear" | "duplicate";
export type Pattern = { kind: PatternKind; title: string; evidence: string; assets: { id: string; code: string; name: string }[]; weight: number };

/** Odds this small are needed before a cluster is called unusual, because hundreds are checked at once. */
const UNUSUAL = 0.005;
const CRIT: Record<string, number> = { critical: 2, high: 1.5, medium: 1, low: 0.6 };
const times = (x: number) => (x >= 10 ? "over 10" : x.toFixed(1).replace(/\.0$/, ""));
const count = (n: number, w: string) => `${n.toLocaleString("en-US")} ${w}${n === 1 ? "" : "s"}`;
const ref = (f: Loaded) => ({ id: f.id, code: f.code, name: f.name });

async function findPatterns(db: DbOrTx, actor: Actor, facts: Loaded[], fc: Map<string, BreakdownForecast>, today: string): Promise<Pattern[]> {
  const out: Pattern[] = [];
  const live = facts.filter((f) => f.recommendation !== "retired");
  const seen = live.filter((f) => fc.has(f.id));
  const obs = (fs: Loaded[]) => fs.reduce((a, f) => ({ n: a.n + fc.get(f.id)!.breakdowns, t: a.t + fc.get(f.id)!.observedYears }), { n: 0, t: 0 });
  const weight = (fs: Loaded[]) => Math.max(...fs.map((f) => CRIT[f.criticality] ?? 1));

  // One model breaking down more than the rest of its kind.
  const models = new Map<string, Loaded[]>();
  for (const f of seen) if (f.manufacturer && f.model) models.set(`${f.subcategoryId}|${f.manufacturer.trim().toLowerCase()}|${f.model.trim().toLowerCase()}`, [...(models.get(`${f.subcategoryId}|${f.manufacturer.trim().toLowerCase()}|${f.model.trim().toLowerCase()}`) ?? []), f]);
  const inModel = new Set<string>();
  for (const group of models.values()) {
    const others = seen.filter((f) => f.subcategoryId === group[0].subcategoryId && !group.includes(f));
    if (group.length < 3 || others.length < 3) continue;
    const g = obs(group);
    const o = obs(others);
    const expected = ((o.n + 0.5) / o.t) * g.t;
    const hit = group.filter((f) => fc.get(f.id)!.breakdowns > 0);
    if (hit.length < 2 || g.n < 3 || poissonTail(g.n, expected) >= UNUSUAL) continue;
    group.forEach((f) => inModel.add(f.id));
    out.push({
      kind: "model",
      title: `${group[0].manufacturer} ${group[0].model} breaks down ${times(g.n / expected)} times as often as other ${group[0].category.toLowerCase()}`,
      evidence: `${count(g.n, "breakdown")} on ${group.length} units where ${expected.toFixed(1)} would be normal. ${hit.length} of the ${group.length} are affected, so look at the model, not one unit.`,
      assets: hit.map(ref),
      weight: 3 * weight(hit),
    });
  }
  // One asset breaking down more than its peers.
  for (const f of seen) {
    const x = fc.get(f.id)!;
    const peers = seen.filter((p) => p.subcategoryId === f.subcategoryId && p.id !== f.id);
    if (x.breakdowns < 3 || peers.length < 4) continue;
    const o = obs(peers);
    const expected = ((o.n + 0.5) / o.t) * x.observedYears;
    if (poissonTail(x.breakdowns, expected) >= UNUSUAL) continue;
    out.push({
      kind: "outlier",
      title: `${f.name} breaks down far more than similar assets`,
      evidence: `${count(x.breakdowns, "breakdown")} in ${x.observedYears.toFixed(1)} years. The other ${peers.length} ${f.category.toLowerCase()} would give ${expected.toFixed(1)}.`,
      assets: [ref(f)],
      weight: (inModel.has(f.id) ? 1.5 : 2.5) * weight([f]),
    });
  }
  // Up-to-date servicing that isn't preventing breakdowns.
  for (const f of live) {
    const p = f.result.ppm;
    if (p?.recorded && p.compliance >= 0.8 && f.breakdowns12 >= 3)
      out.push({ kind: "ppm", title: `PPM is not protecting ${f.name}`, evidence: `${p.done12} of ${p.expected12} visits done, yet ${count(f.breakdowns12, "breakdown")} in 12 months. Check that the task list covers what is failing.`, assets: [ref(f)], weight: 2 * weight([f]) });
  }
  // Records that contradict each other.
  const failed = new Map<string, string>();
  if (can(actor, "inspections:view")) {
    const last = await db
      .selectDistinctOn([inspections.assetId], { id: inspections.assetId, result: inspections.result, on: inspections.inspectedOn })
      .from(inspections)
      .innerJoin(assets, eq(assets.id, inspections.assetId))
      .where(and(eq(assets.orgId, actor.orgId), isNull(inspections.voidedAt)))
      .orderBy(inspections.assetId, sql`${inspections.inspectedOn} desc`, sql`${inspections.createdAt} desc`);
    for (const i of last) if (i.result === "fail") failed.set(i.id, i.on);
  }
  for (const f of live) {
    const g = CONDITION_TO_GRADE[f.condition];
    if (g == null || g > 2) continue;
    const why = f.breakdowns12 >= 3 ? `it had ${count(f.breakdowns12, "breakdown")} in 12 months` : failed.has(f.id) ? `its last inspection failed on ${formatDate(failed.get(f.id))}` : null;
    if (why) out.push({ kind: "mismatch", title: `${f.name} is graded ${f.condition}, but the records disagree`, evidence: `${why[0].toUpperCase()}${why.slice(1)}. Its health score of ${f.health ?? "–"} is probably too high until it is graded again.`, assets: [ref(f)], weight: 2 * weight([f]) });
  }
  // Wearing out faster than its design life allows for.
  for (const f of live) {
    const t = f.result.trend;
    if (!t?.measuredRate || !t.designRate || t.drop < CLEAR_DROP || t.measuredRate < 1.75 * t.designRate) continue;
    out.push({ kind: "wear", title: `${f.name} is wearing ${times(t.measuredRate / t.designRate)} times faster than designed`, evidence: `Based on its last ${t.points} condition grades.${t.poorOn ? ` Expected in poor condition by ${formatDate(t.poorOn)}.` : ""}`, assets: [ref(f)], weight: 1.8 * weight([f]) });
  }
  // Same serial number twice.
  const serials = new Map<string, Loaded[]>();
  for (const f of live) if (f.serial?.trim()) serials.set(`${(f.manufacturer ?? "").trim().toLowerCase()}|${f.serial.trim().toLowerCase()}`, [...(serials.get(`${(f.manufacturer ?? "").trim().toLowerCase()}|${f.serial.trim().toLowerCase()}`) ?? []), f]);
  for (const s of serials.values()) if (s.length > 1) out.push({ kind: "duplicate", title: `Serial number ${s[0].serial} is on ${s.length} assets`, evidence: "Probably one asset entered twice, which splits its history.", assets: s.map(ref), weight: 1 });

  // Broke down again soon after a repair. Work orders have their own access rule, and contractor staff see only their jobs.
  if (can(actor, "maintenance:view") && !actor.contractorId) {
    const jobs = await db
      .select({ assetId: workOrders.assetId, type: workOrders.workType, reported: workOrders.reportedOn, completed: workOrders.completedOn, number: workOrders.woNumber })
      .from(workOrders)
      .innerJoin(assets, eq(assets.id, workOrders.assetId))
      .where(and(eq(workOrders.orgId, actor.orgId), scopeFilter(actor, assets.locationPath), inArray(workOrders.workType, [...REPAIR_WORK_TYPES]), sql`${workOrders.status} <> 'cancelled'`, gte(workOrders.reportedOn, addMonths(today, -12)!)))
      .orderBy(asc(workOrders.reportedOn));
    const byAsset = new Map<string, typeof jobs>();
    for (const j of jobs) byAsset.set(j.assetId, [...(byAsset.get(j.assetId) ?? []), j]);
    for (const f of live) {
      const list = byAsset.get(f.id) ?? [];
      const back = list.flatMap((j) => {
        if (j.type !== "breakdown" && j.type !== "emergency") return [];
        const prev = list.filter((p) => p !== j && p.reported < j.reported && p.completed && p.completed <= j.reported && daysBetween(p.completed, j.reported)! <= 30).at(-1);
        return prev ? [{ prev, j, days: daysBetween(prev.completed!, j.reported)! }] : [];
      });
      if (!back.length) continue;
      const last = back.at(-1)!;
      out.push({
        kind: "comeback",
        title: `Repairs on ${f.name} are not holding`,
        evidence: `${last.j.number} came ${last.days ? `${count(last.days, "day")} after` : "the same day as"} ${last.prev.number} was completed.${back.length > 1 ? ` It has happened ${back.length} times in 12 months.` : ""}`,
        assets: [ref(f)],
        weight: (1.6 + 0.4 * back.length) * weight([f]),
      });
    }
  }
  return out.sort((a, b) => b.weight - a.weight || a.title.localeCompare(b.title));
}

/* ------------------------------------------------------------------ */
/* Insights page                                                       */
/* ------------------------------------------------------------------ */

export type Likely = { id: string; code: string; name: string; location: string; criticality: string; p90: number; p12: number; breakdowns: number; observedYears: number };
export type Insights = { likely: Likely[]; forecastable: number; recordStart: string | null; check: Backtest | null; patterns: Pattern[]; confidence: { high: number; medium: number; low: number } };

export async function getInsights(db: DbOrTx, actor: Actor): Promise<Insights> {
  assertCan(actor, "lifecycle:view");
  await refreshStale(db, actor.orgId);
  const today = todayIso();
  const rel = await reliability(db, actor.orgId, today);
  const { facts } = await loadFacts(db, actor, rel.forecasts);
  const likely = facts
    .filter((f) => rel.forecasts.has(f.id))
    .map((f): Likely => {
      const x = rel.forecasts.get(f.id)!;
      return { id: f.id, code: f.code, name: f.name, location: f.location, criticality: f.criticality, p90: x.p90, p12: x.p12, breakdowns: x.breakdowns, observedYears: x.observedYears };
    })
    .sort((a, b) => b.p90 * (CRIT[b.criticality] ?? 1) - a.p90 * (CRIT[a.criticality] ?? 1) || a.code.localeCompare(b.code));
  const confidence = { high: 0, medium: 0, low: 0 };
  for (const f of facts) if (f.result.confidence) confidence[f.result.confidence.level]++;
  return {
    likely: likely.slice(0, 10),
    forecastable: likely.length,
    recordStart: rel.recordStart,
    // Counts only, and only for people who see the whole organisation the check is made on.
    check: actor.allLocations ? backtest(rel.units, rel.recordStart, today, addDays(today, -365)!) : null,
    patterns: await findPatterns(db, actor, facts, rel.forecasts, today),
    confidence,
  };
}

/* ------------------------------------------------------------------ */
/* Ask                                                                 */
/* ------------------------------------------------------------------ */

export type AnswerRow = Pick<Fact, "id" | "code" | "name" | "location" | "criticality" | "condition" | "ageYears" | "health" | "recommendation" | "breakdowns12" | "fail12" | "reasons">;
export type Answer = {
  question: string;
  intent: Question["intent"];
  understood: string[];
  unused: string[];
  sort: Question["sort"];
  total: number;
  average: { what: "health" | "age"; value: number | null; known: number } | null;
  groups: { label: string; n: number; health: number | null; toReplace: number; breakdowns: number }[];
  rows: AnswerRow[];
};
const SORT_LABEL: Record<Question["sort"], string> = { risk: "Highest risk first", health: "Lowest health first", age: "Oldest first", young: "Newest first", breakdowns: "Most breakdowns first", fail: "Most likely to break down first" };

export async function askRegister(db: DbOrTx, actor: Actor, question: string): Promise<Answer> {
  assertCan(actor, "lifecycle:view");
  assertCan(actor, "assets:view");
  const text = question.trim().slice(0, 300);
  await refreshStale(db, actor.orgId);
  const today = todayIso();
  const rel = await reliability(db, actor.orgId, today);
  const { facts, nodes, categories } = await loadFacts(db, actor, rel.forecasts);
  // Only names from places this person can see: the answer must not confirm that others exist.
  const visible = new Set(facts.flatMap((f) => f.path));
  const usedCats = new Set(facts.flatMap((f) => f.categoryIds));
  const q = parseQuestion(
    text,
    {
      locations: [...nodes.values()].filter((n) => visible.has(n.id)),
      categories: categories.filter((c) => usedCats.has(c.id)),
      manufacturers: [...new Set(facts.map((f) => f.manufacturer).filter((m): m is string => Boolean(m)))],
      assets: facts,
    },
    today,
  );
  const base: Answer = { question: text, intent: q.intent, understood: q.filters.map((f) => f.label), unused: q.unused, sort: q.sort, total: 0, average: null, groups: [], rows: [] };
  if (q.intent === "unclear") return base;
  const row = (f: Loaded): AnswerRow => ({ id: f.id, code: f.code, name: f.name, location: f.location, criticality: f.criticality, condition: f.condition, ageYears: f.ageYears, health: f.health, recommendation: f.recommendation, breakdowns12: f.breakdowns12, fail12: f.fail12, reasons: f.reasons });
  if (q.assetId) return { ...base, total: 1, rows: facts.filter((f) => f.id === q.assetId).map(row) };

  const match = sortFacts(applyFilters(facts, q.filters), q.sort) as Loaded[];
  if (q.sorted) base.understood.push(SORT_LABEL[q.sort]);
  const mean = (xs: (number | null)[]) => {
    const k = xs.filter((x): x is number => x != null);
    return { value: k.length ? k.reduce((a, b) => a + b, 0) / k.length : null, known: k.length };
  };
  if (q.average) base.average = { what: q.average, ...mean(match.map((f) => (q.average === "age" ? f.ageYears : f.health))) };
  if (q.group) {
    const g = q.group;
    const keyOf = (f: Loaded) => {
      if (g.by !== "location") return f[g.by] || "Not recorded";
      return nodes.get(f.path.find((id) => nodes.get(id)?.level === g.level) ?? "")?.name ?? `No ${g.level.toLowerCase()}`;
    };
    const m = new Map<string, Loaded[]>();
    for (const f of match) m.set(keyOf(f), [...(m.get(keyOf(f)) ?? []), f]);
    base.groups = [...m].map(([label, fs]) => ({ label, n: fs.length, health: mean(fs.map((f) => f.health)).value, toReplace: fs.filter((f) => f.recommendation === "replace" || f.recommendation === "plan").length, breakdowns: fs.reduce((a, f) => a + f.breakdowns12, 0) }));
    base.groups.sort((a, b) => (q.sort === "breakdowns" ? b.breakdowns - a.breakdowns : q.sort === "health" ? (a.health ?? 101) - (b.health ?? 101) : 0) || b.n - a.n || a.label.localeCompare(b.label));
  }
  return { ...base, total: match.length, rows: q.group ? [] : match.slice(0, q.limit ?? 25).map(row) };
}

/* ------------------------------------------------------------------ */
/* One asset                                                           */
/* ------------------------------------------------------------------ */

export async function assetForecast(db: DbOrTx, actor: Actor, assetId: string) {
  assertCan(actor, "lifecycle:view");
  const a = await getAssetRow(db, actor, assetId);
  const result = (await getEvaluation(db, a.id))!;
  const today = todayIso();
  const breakdown = result.recommendation === "retired" ? null : ((await reliability(db, actor.orgId, today)).forecasts.get(a.id) ?? null);
  const peerId = breakdown && breakdown.peerLevel >= 0 ? [a.typeId, a.subcategoryId, a.categoryId].filter(Boolean)[breakdown.peerLevel] : null;
  const [peer] = peerId ? await db.select({ name: assetCategories.name }).from(assetCategories).where(eq(assetCategories.id, peerId)) : [];
  const settings = await loadEngineSettings(db, actor.orgId);
  return {
    recommendation: result.recommendation,
    maintainable: a.maintenanceClass === "maintainable",
    trend: result.trend,
    confidence: result.confidence,
    breakdown: breakdown ? { ...breakdown, peerName: peer?.name ?? null } : null,
    startYear: Number(today.slice(0, 4)),
    scenarios: projectHealth(result, result.trend, settings, breakdown?.peerRatePerYear ?? null),
  };
}
export type AssetForecast = Awaited<ReturnType<typeof assetForecast>>;
