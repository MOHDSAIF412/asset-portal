import { and, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { assetCategories, assetEvaluations, assets, locationNodes, organizations, replacementPlans } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, assertCan, can, scopeFilter } from "@/server/actor";
import { ageStart, todayIso } from "@/lib/dates";
import { cents, straightLine } from "@/lib/finance";
import type { Recommendation } from "@/lib/engine";
import { CRITICALITY } from "@/lib/domain";
import { loadEngineSettings, refreshStale } from "./lifecycle";
import { getFinancialSettings } from "./financials";
import { capexForecast, OPEN_PLAN } from "./replacement";

/*
 * The lifecycle dashboard: one pass over every in-scope asset with its engine evaluation, turned into
 * the figures, charts and findings on /lifecycle. Money is summed only in the organisation's default
 * currency; assets in other currencies are counted and called out, never converted.
 */

export const DECISIONS: Recommendation[] = ["replace", "plan", "overhaul", "monitor", "maintain"];
export type DashFilters = { locationId?: string; categoryId?: string; criticality?: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseDashFilters(sp: Record<string, string | string[] | undefined>): DashFilters {
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const f: DashFilters = {};
  if (one("locationId") && UUID.test(one("locationId")!)) f.locationId = one("locationId");
  if (one("categoryId") && UUID.test(one("categoryId")!)) f.categoryId = one("categoryId");
  if (one("criticality") && one("criticality")! in CRITICALITY) f.criticality = one("criticality");
  return f;
}

type Group = {
  key: string;
  label: string;
  href: string;
  assets: number;
  rcn: number;
  bookValue: number;
  bookKnown: number;
  lifeUsedSum: number;
  lifeUsedN: number;
  healthSum: number;
  healthN: number;
  action: number;
  actionRcn: number;
  mix: Record<string, number>;
};
const newGroup = (key: string, label: string, href: string): Group => ({ key, label, href, assets: 0, rcn: 0, bookValue: 0, bookKnown: 0, lifeUsedSum: 0, lifeUsedN: 0, healthSum: 0, healthN: 0, action: 0, actionRcn: 0, mix: {} });

const LIFE_BUCKETS = [
  { key: "overdue", label: "Past life", min: -Infinity, max: 0.5 },
  { key: "0-2", label: "< 2 yrs", min: 0.5, max: 2 },
  { key: "2-5", label: "2–5 yrs", min: 2, max: 5 },
  { key: "5-10", label: "5–10 yrs", min: 5, max: 10 },
  { key: "10-15", label: "10–15 yrs", min: 10, max: 15 },
  { key: "15+", label: "15+ yrs", min: 15, max: Infinity },
] as const;

export async function lifecycleDashboard(db: DbOrTx, actor: Actor, f: DashFilters = {}) {
  assertCan(actor, "lifecycle:view");
  await refreshStale(db, actor.orgId);
  const today = todayIso();
  const year = Number(today.slice(0, 4));
  const [org] = await db.select({ cur: organizations.defaultCurrency }).from(organizations).where(eq(organizations.id, actor.orgId));
  const currency = org?.cur ?? "AED";
  const settings = await loadEngineSettings(db, actor.orgId);
  const fin = await getFinancialSettings(db, actor.orgId);

  // Filters ------------------------------------------------------------
  const nodes = await db.select({ id: locationNodes.id, code: locationNodes.code, name: locationNodes.name, path: locationNodes.path, parentId: locationNodes.parentId }).from(locationNodes).where(eq(locationNodes.orgId, actor.orgId));
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const conds: (SQL | undefined)[] = [eq(assets.orgId, actor.orgId), isNull(assets.archivedAt), scopeFilter(actor, assets.locationPath)];
  let groupDepth = 2; // path segment index: 0 client, 1 contract/project, 2 site
  const locNode = f.locationId ? nodeById.get(f.locationId) : undefined;
  if (f.locationId) {
    if (!locNode) conds.push(sql`false`);
    else {
      conds.push(sql`${assets.locationPath} like ${locNode.path + "%"}`);
      groupDepth = Math.max(2, locNode.path.split("/").filter(Boolean).length);
    }
  }
  if (f.categoryId) conds.push(or(eq(assets.categoryId, f.categoryId), eq(assets.subcategoryId, f.categoryId), eq(assets.typeId, f.categoryId)));
  if (f.criticality) conds.push(eq(assets.criticality, f.criticality as keyof typeof CRITICALITY));
  const where = and(...conds);

  const cats = await db.select({ id: assetCategories.id, code: assetCategories.code, name: assetCategories.name, level: assetCategories.level, parentId: assetCategories.parentId }).from(assetCategories).where(eq(assetCategories.orgId, actor.orgId));
  const catById = new Map(cats.map((c) => [c.id, c]));
  const catFilter = f.categoryId ? catById.get(f.categoryId) : undefined;

  const rows = await db
    .select({
      id: assets.id,
      code: assets.assetCode,
      name: assets.name,
      path: assets.locationPath,
      categoryId: assets.categoryId,
      subcategoryId: assets.subcategoryId,
      typeId: assets.typeId,
      criticality: assets.criticality,
      currency: assets.currency,
      purchaseCost: assets.purchaseCost,
      installationCost: assets.installationCost,
      commissioningCost: assets.commissioningCost,
      replacementCost: assets.replacementCost,
      usefulLifeYears: assets.usefulLifeYears,
      acquisitionDate: assets.acquisitionDate,
      installationDate: assets.installationDate,
      commissioningDate: assets.commissioningDate,
      inServiceDate: assets.inServiceDate,
      health: assetEvaluations.health,
      stage: assetEvaluations.stage,
      rec: assetEvaluations.recommendation,
      risk: assetEvaluations.risk,
      lifeUsed: assetEvaluations.lifeUsed,
      remaining: assetEvaluations.remainingLifeYears,
      replacementYear: assetEvaluations.replacementYear,
      grade: assetEvaluations.conditionGrade,
      result: assetEvaluations.result,
    })
    .from(assets)
    .innerJoin(assetEvaluations, eq(assetEvaluations.assetId, assets.id))
    .where(where)
    .limit(50_000);

  const planned = new Set(
    (
      await db
        .select({ id: replacementPlans.assetId })
        .from(replacementPlans)
        .innerJoin(assets, eq(assets.id, replacementPlans.assetId))
        .where(and(where, inArray(replacementPlans.status, OPEN_PLAN)))
    ).map((r) => r.id),
  );

  // Group keys: by category one level below the category filter, by location one level below the location filter.
  const catGroupOf = (r: (typeof rows)[number]) => {
    const id = !catFilter ? r.categoryId : catFilter.level === "category" ? (r.subcategoryId ?? r.categoryId) : (r.typeId ?? r.subcategoryId ?? r.categoryId);
    return id ? catById.get(id) : undefined;
  };
  const locGroupOf = (path: string) => {
    const segs = path.split("/").filter(Boolean);
    const id = segs[Math.min(groupDepth, segs.length - 1)];
    return id ? nodeById.get(id) : undefined;
  };

  const active = rows.filter((r) => r.rec !== "retired");
  const byRec: Record<string, { n: number; rcn: number }> = {};
  const byStage: Record<string, number> = {};
  const byCat = new Map<string, Group>();
  const byLoc = new Map<string, Group>();
  const lifeHist = LIFE_BUCKETS.map((b) => ({ ...b, n: 0, rcn: 0, action: 0 }));
  let unknownLife = 0;
  let rcnTotal = 0;
  let rcnKnown = 0;
  let bookTotal = 0;
  let bookKnown = 0;
  let rcnWithBook = 0;
  let otherCurrency = 0;
  let healthSum = 0;
  let healthN = 0;
  let notAssessed = 0;
  let noCost = 0;
  let beyondLife = 0;
  let beyondCritical = 0;
  let replaceNoPlan = 0;
  let replaceNoPlanRcn = 0;
  let replaceRcn = 0;
  let planNoPlan = 0;
  const points: { id: string; code: string; name: string; x: number; y: number; rec: string; crit: string }[] = [];

  for (const r of active) {
    const same = r.currency === currency;
    if (!same) otherCurrency++;
    const rcn = same ? (r.replacementCost ?? r.purchaseCost ?? null) : null;
    if (r.replacementCost == null && r.purchaseCost == null) noCost++;
    const base = (r.purchaseCost ?? 0) + (r.installationCost ?? 0) + (r.commissioningCost ?? 0);
    const dep = same ? straightLine({ base: r.purchaseCost ? base : null, residualPct: fin.residualValuePct, lifeYears: r.usefulLifeYears, start: ageStart(r)?.date ?? null, asOf: today }) : null;
    const book = dep?.known ? dep.bookValue : null;
    if (rcn != null) {
      rcnTotal += rcn;
      rcnKnown++;
    }
    if (book != null) {
      bookTotal += book;
      bookKnown++;
      if (rcn != null) rcnWithBook += rcn;
    }
    const rec = r.rec;
    byRec[rec] ??= { n: 0, rcn: 0 };
    byRec[rec].n++;
    byRec[rec].rcn += rcn ?? 0;
    byStage[r.stage] = (byStage[r.stage] ?? 0) + 1;
    if (r.health != null) {
      healthSum += r.health;
      healthN++;
    }
    if (r.grade == null) notAssessed++;
    const isAction = rec === "replace" || rec === "plan";
    if (r.stage === "beyond_design_life") {
      beyondLife++;
      if (r.criticality === "critical" || r.criticality === "high") beyondCritical++;
    }
    if (rec === "plan" && !planned.has(r.id)) planNoPlan++;
    if (rec === "replace") {
      replaceRcn += rcn ?? 0;
      if (!planned.has(r.id)) {
        replaceNoPlan++;
        replaceNoPlanRcn += rcn ?? 0;
      }
    }
    // remaining-life histogram
    if (r.remaining == null) unknownLife++;
    else {
      const b = lifeHist.find((x) => r.remaining! >= x.min && r.remaining! < x.max) ?? lifeHist[0];
      b.n++;
      b.rcn += rcn ?? 0;
      if (isAction) b.action++;
    }
    const add = (map: Map<string, Group>, key: string, label: string, href: string) => {
      let g = map.get(key);
      if (!g) map.set(key, (g = newGroup(key, label, href)));
      g.assets++;
      g.rcn += rcn ?? 0;
      if (book != null) {
        g.bookValue += book;
        g.bookKnown++;
      }
      if (r.lifeUsed != null) {
        g.lifeUsedSum += r.lifeUsed;
        g.lifeUsedN++;
      }
      if (r.health != null) {
        g.healthSum += r.health;
        g.healthN++;
      }
      if (isAction) {
        g.action++;
        g.actionRcn += rcn ?? 0;
      }
      g.mix[rec] = (g.mix[rec] ?? 0) + 1;
    };
    const c = catGroupOf(r);
    add(byCat, c?.id ?? "none", c ? c.name : "Uncategorised", c ? `categoryId=${c.id}` : "");
    const l = locGroupOf(r.path);
    add(byLoc, l?.id ?? "none", l ? `${l.code} ${l.name}` : "Unknown", l ? `locationId=${l.id}` : "");
    if (r.lifeUsed != null && r.health != null) points.push({ id: r.id, code: r.code, name: r.name, x: Math.min(r.lifeUsed, 1.6), y: r.health, rec, crit: r.criticality });
  }

  const finish = (m: Map<string, Group>) =>
    [...m.values()]
      .map((g) => ({
        ...g,
        rcn: cents(g.rcn),
        bookValue: cents(g.bookValue),
        actionRcn: cents(g.actionRcn),
        avgLifeUsed: g.lifeUsedN ? g.lifeUsedSum / g.lifeUsedN : null,
        avgHealth: g.healthN ? Math.round(g.healthSum / g.healthN) : null,
      }))
      .sort((a, b) => b.actionRcn - a.actionRcn || b.action - a.action || b.rcn - a.rcn || b.assets - a.assets);

  const categories = finish(byCat);
  const locations = finish(byLoc);
  const capex = can(actor, "replacement:view") ? await capexForecast(db, actor, and(...conds.slice(3))) : null;

  const top = [...active]
    .filter((r) => r.rec !== "maintain")
    .sort((a, b) => (b.risk ?? -1) - (a.risk ?? -1))
    .slice(0, 12)
    .map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      rec: r.rec,
      health: r.health,
      criticality: r.criticality,
      lifeUsed: r.lifeUsed,
      remaining: r.remaining,
      replacementYear: r.replacementYear,
      rcn: r.currency === currency ? (r.replacementCost ?? r.purchaseCost ?? null) : null,
      planned: planned.has(r.id),
      location: locGroupOf(r.path)?.name ?? "",
      why: ((r.result as { reasons?: { text: string }[] }).reasons ?? []).map((x) => x.text)[0] ?? "",
    }));

  // Findings: plain sentences, ranked by what needs doing first.
  const n = active.length;
  const pctOf = (x: number) => (n ? Math.round((x / n) * 100) : 0);
  const findings: { tone: "red" | "orange" | "blue" | "green"; title: string; text: string; href?: string }[] = [];
  const q = (extra: string) => {
    const base = [f.locationId && `locationId=${f.locationId}`, f.categoryId && `categoryId=${f.categoryId}`, f.criticality && `criticality=${f.criticality}`].filter(Boolean).join("&");
    return `/assets?${[base, extra].filter(Boolean).join("&")}`;
  };
  if (replaceNoPlan)
    findings.push({ tone: "red", title: `Replace now, no plan yet (${replaceNoPlan})`, text: `The engine says replace now, but nobody has proposed a replacement. ${replaceNoPlanRcn ? `About ${currency} ${Math.round(replaceNoPlanRcn).toLocaleString("en-US")} of replacement cost.` : "No replacement costs recorded for them."}`, href: q("recommendation=replace&sort=risk&dir=desc") });
  const planN = byRec.plan?.n ?? 0;
  const money = (x: number) => `${currency} ${Math.round(x).toLocaleString("en-US")}`;
  if (planN)
    findings.push({
      tone: planNoPlan ? "orange" : "blue",
      title: planNoPlan ? `Plan replacement, no plan yet (${planNoPlan} of ${planN})` : `Plan replacement (${planN})`,
      text: `${planNoPlan ? "Due within the planning window and nobody has proposed a replacement yet." : "Due within the planning window; every one has an open plan."} ${byRec.plan.rcn ? `${money(byRec.plan.rcn)} to budget.` : "No replacement costs recorded for them."}`,
      href: q("recommendation=plan&sort=risk&dir=desc"),
    });
  if (beyondLife)
    findings.push({
      tone: "orange",
      title: `Beyond design life (${beyondLife})`,
      text: `${beyondCritical ? `${beyondCritical} of them are critical or high criticality. ` : ""}Running past design life is acceptable only with a recent condition grade.`,
      href: q("stage=beyond_design_life&sort=risk&dir=desc"),
    });
  if (notAssessed) findings.push({ tone: "blue", title: `No condition grade (${notAssessed}, ${pctOf(notAssessed)}%)`, text: "Their recommendation rests on age alone. A survey would firm up the plan.", href: q("condition=not_assessed") });
  if (noCost) findings.push({ tone: "blue", title: noCost === n ? "No costs recorded" : `No replacement or purchase cost (${noCost})`, text: noCost === n ? "None of these assets has a replacement or purchase cost, so the money figures can't be worked out. Add costs in the register or by re-import." : "Capital figures leave them out, so the real figure is higher.", href: `/reports/missing-information` });
  if (otherCurrency) findings.push({ tone: "blue", title: `Other currencies (${otherCurrency})`, text: `Money totals are in ${currency} only; nothing is converted.` });
  const worst = categories.find((c) => c.actionRcn > 0);
  if (worst) findings.push({ tone: "orange", title: `Largest exposure: ${worst.label}`, text: `${worst.action} ${worst.action === 1 ? "asset" : "assets"} to plan or replace, ${currency} ${Math.round(worst.actionRcn).toLocaleString("en-US")}.`, href: worst.href ? q(worst.href) : undefined });
  if (!findings.length) findings.push({ tone: "green", title: "Nothing needs action", text: "No asset is due for replacement or planning under the current thresholds." });

  return {
    currency,
    filters: f,
    filterLabels: { location: locNode ? `${locNode.code} ${locNode.name}` : null, category: catFilter?.name ?? null },
    total: rows.length,
    active: n,
    retired: rows.length - n,
    kpi: {
      rcn: cents(rcnTotal),
      rcnKnown,
      book: cents(bookTotal),
      bookKnown,
      bookPctOfNew: rcnWithBook ? bookTotal / rcnWithBook : null,
      avgHealth: healthN ? Math.round(healthSum / healthN) : null,
      scored: healthN,
      replace: byRec.replace?.n ?? 0,
      replaceRcn: cents(replaceRcn),
      plan: planN,
      planRcn: cents(byRec.plan?.rcn ?? 0),
      planNoPlan,
      beyondLife,
      beyondCritical,
      notAssessed,
      noCost,
      capex3: capex ? cents(capex.years.slice(0, 3).reduce((s, y) => s + y.committed + y.pending + y.estimate, 0)) : null,
      capex10: capex ? cents(capex.years.reduce((s, y) => s + y.committed + y.pending + y.estimate, 0)) : null,
    },
    byRec: DECISIONS.map((r) => ({ rec: r, n: byRec[r]?.n ?? 0, rcn: cents(byRec[r]?.rcn ?? 0) })),
    byStage,
    categories,
    locations,
    locationGroupLabel: groupDepth === 2 ? "site" : "area",
    lifeHist: lifeHist.map((b) => ({ key: b.key, label: b.label, n: b.n, rcn: cents(b.rcn), action: b.action })),
    unknownLife,
    points: points.sort((a, b) => (a.rec === "maintain" ? -1 : 0) - (b.rec === "maintain" ? -1 : 0)).slice(0, 1500),
    capex,
    top,
    findings: findings.slice(0, 6),
    thresholds: settings.thresholds,
    residualPct: fin.residualValuePct,
    escalationPct: fin.costEscalationPct,
    year,
    filterOptions: {
      locations: nodes
        .filter((x) => (actor.allLocations ? true : actor.scopePaths.some((p) => x.path.startsWith(p) || p.startsWith(x.path))))
        .map((x) => ({ id: x.id, label: x.name, code: x.code, depth: x.path.split("/").filter(Boolean).length - 1, path: x.path }))
        .sort((a, b) => a.path.localeCompare(b.path)),
      categories: cats
        .filter((c) => c.level === "category")
        .sort((a, b) => a.name.localeCompare(b.name))
        .flatMap((c) => [
          { id: c.id, label: c.name },
          ...cats
            .filter((s) => s.parentId === c.id && s.level === "subcategory")
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((s) => ({ id: s.id, label: `· ${s.name}` })),
        ]),
    },
  };
}
export type LifecycleDashboard = Awaited<ReturnType<typeof lifecycleDashboard>>;
