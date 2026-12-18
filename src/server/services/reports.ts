import { and, asc, eq, gte, ilike, isNotNull, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  assetCategories,
  assetDisposals,
  assetEvaluations,
  assets,
  conditionAssessments,
  contractors,
  financialEntries,
  locationNodes,
  workOrders,
} from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { assertCan, can, scopeFilter, type Actor } from "@/server/actor";
import { forbidden, notFound } from "@/server/errors";
import { audit } from "@/server/audit";
import { pathLabels } from "./locations";
import { restrictedFilter } from "./work-orders";
import { addDays, todayIso } from "@/lib/dates";
import { cents } from "@/lib/finance";
import type { Permission } from "@/lib/permissions";
import {
  CONDITION,
  CRITICALITY,
  DISPOSAL_METHOD,
  DISPOSAL_REASON,
  OPERATIONAL_STATUS,
  WORK_PRIORITY,
  WORK_STATUS,
  WORK_TYPE,
} from "@/lib/domain";
import { RECOMMENDATION_LABEL, STAGE_LABEL, type Recommendation, type Stage } from "@/lib/engine";

/*
 * Reports. Each report is a definition: what it needs permission for, which filters apply, its
 * columns, and a query that returns plain rows. The page, the Excel/CSV export and the JSON API all
 * run the same definition, so a figure on screen is the figure in the file. Every row that is about an
 * asset carries its id so the page can drill down to the asset record.
 */

export type ColKind = "text" | "int" | "money" | "date" | "pct" | "hours";
export type ReportCol = { key: string; label: string; kind?: ColKind; total?: boolean };
export type ReportRow = Record<string, string | number | null> & { _asset?: string | null; _wo?: string | null };
export type FilterKey = "location" | "category" | "workType" | "woStatus" | "condition" | "criticality" | "maintenanceClass";

type Range = { kind: "past" | "future"; days: number; label: string } | null;
type Def = {
  key: string;
  title: string;
  group: "Maintenance" | "Condition and lifecycle" | "Money" | "Data quality";
  description: string;
  perms: Permission[];
  range: Range;
  filters: FilterKey[];
  columns: ReportCol[];
  /** Asset profile tab to open when drilling down. */
  tab?: string;
  run: (db: DbOrTx, actor: Actor, f: Filters, where: SQL | undefined) => Promise<ReportRow[]>;
};

const iso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const filterSchema = z.object({
  from: iso.optional(),
  to: iso.optional(),
  locationId: z.uuid().optional(),
  categoryId: z.uuid().optional(),
  q: z.string().trim().max(100).optional(),
  workType: z.enum(Object.keys(WORK_TYPE) as [keyof typeof WORK_TYPE]).optional(),
  woStatus: z.enum(["all", "active", ...(Object.keys(WORK_STATUS) as (keyof typeof WORK_STATUS)[])]).optional(),
  condition: z.enum(Object.keys(CONDITION) as [keyof typeof CONDITION]).optional(),
  criticality: z.enum(Object.keys(CRITICALITY) as [keyof typeof CRITICALITY]).optional(),
  maintenanceClass: z.enum(["maintainable", "non_maintainable"]).optional(),
  sort: z.string().max(40).optional(),
  dir: z.enum(["asc", "desc"]).optional(),
});
export type Filters = z.output<typeof filterSchema> & { from: string; to: string };

/** Ignores empty and malformed values one by one, so a bad filter never hides the whole report. */
export function parseFilters(def: Pick<Def, "range">, params: Record<string, string | string[] | undefined>): Filters {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params)) {
    if (typeof v !== "string" || v === "" || !(k in filterSchema.shape)) continue;
    const one = (filterSchema.shape as Record<string, z.ZodType>)[k].safeParse(v);
    if (one.success) out[k] = one.data;
  }
  const today = todayIso();
  const r = def.range;
  let from = (out.from as string | undefined) ?? (r ? (r.kind === "past" ? addDays(today, -r.days)! : today) : "2000-01-01");
  let to = (out.to as string | undefined) ?? (r ? (r.kind === "past" ? today : addDays(today, r.days)!) : "2100-12-31");
  if (from > to) [from, to] = [to, from];
  return { ...(out as z.output<typeof filterSchema>), from, to };
}

const esc = (s: string) => `%${s.replace(/[%_\\]/g, (m) => "\\" + m)}%`;

async function assetWhere(db: DbOrTx, actor: Actor, f: Filters, opts: { includeArchived?: boolean } = {}) {
  const conds: (SQL | undefined)[] = [eq(assets.orgId, actor.orgId), scopeFilter(actor, assets.locationPath)];
  if (!opts.includeArchived) conds.push(isNull(assets.archivedAt));
  if (f.locationId) {
    const [n] = await db.select({ path: locationNodes.path }).from(locationNodes).where(and(eq(locationNodes.id, f.locationId), eq(locationNodes.orgId, actor.orgId)));
    conds.push(n ? sql`${assets.locationPath} like ${n.path + "%"}` : sql`false`);
  }
  if (f.categoryId) conds.push(or(eq(assets.categoryId, f.categoryId), eq(assets.subcategoryId, f.categoryId), eq(assets.typeId, f.categoryId)));
  if (f.q) conds.push(or(ilike(assets.assetCode, esc(f.q)), ilike(assets.name, esc(f.q)), ilike(assets.serialNumber, esc(f.q))));
  if (f.condition) conds.push(eq(assets.condition, f.condition));
  if (f.criticality) conds.push(eq(assets.criticality, f.criticality));
  if (f.maintenanceClass) conds.push(eq(assets.maintenanceClass, f.maintenanceClass));
  return and(...conds);
}

const assetCols = {
  _asset: assets.id,
  assetCode: assets.assetCode,
  assetName: assets.name,
  locationPath: assets.locationPath,
  category: assetCategories.name,
};

/** Replaces the location path with a readable breadcrumb. */
async function withLocations<T extends { locationPath: string }>(db: DbOrTx, rows: T[]) {
  const labels = await pathLabels(db, rows.map((r) => r.locationPath));
  return rows.map(({ locationPath, ...r }) => ({ ...r, location: labels.get(locationPath) ?? "" }));
}

const n = (v: unknown) => (v == null ? 0 : Number(v));
const ACTIVE_WO = ["open", "in_progress", "on_hold", "completed"] as const;

const ASSET_HEAD: ReportCol[] = [
  { key: "assetCode", label: "Asset code" },
  { key: "assetName", label: "Asset" },
  { key: "location", label: "Location" },
  { key: "category", label: "Category" },
];

const DEFS: Def[] = [
  {
    key: "maintenance-cost",
    title: "Maintenance cost and downtime",
    group: "Maintenance",
    description: "Verified (closed) work orders per asset: jobs, breakdowns, labour, parts, contractor cost and downtime, by completion date.",
    perms: ["maintenance:view"],
    range: { kind: "past", days: 365, label: "Completed between" },
    filters: ["location", "category", "workType", "criticality"],
    tab: "maintenance",
    columns: [
      ...ASSET_HEAD,
      { key: "jobs", label: "Jobs", kind: "int", total: true },
      { key: "breakdowns", label: "Breakdowns", kind: "int", total: true },
      { key: "labourHours", label: "Labour hours", kind: "hours", total: true },
      { key: "labour", label: "Labour", kind: "money", total: true },
      { key: "parts", label: "Parts", kind: "money", total: true },
      { key: "contractor", label: "Contractor", kind: "money", total: true },
      { key: "total", label: "Total cost", kind: "money", total: true },
      { key: "downtime", label: "Downtime (h)", kind: "hours", total: true },
      { key: "currency", label: "Currency" },
    ],
    run: async (db, actor, f, where) => {
      const rows = await db
        .select({
          ...assetCols,
          currency: workOrders.currency,
          jobs: sql<number>`count(*)::int`,
          breakdowns: sql<number>`count(*) filter (where ${workOrders.workType} in ('breakdown','emergency'))::int`,
          labourHours: sql<number>`coalesce(sum(${workOrders.labourHours}),0)::float`,
          labour: sql<number>`coalesce(sum(${workOrders.labourCost}),0)::float`,
          parts: sql<number>`coalesce(sum(${workOrders.partsCost}),0)::float`,
          contractor: sql<number>`coalesce(sum(${workOrders.contractorCost}),0)::float`,
          total: sql<number>`coalesce(sum(${workOrders.totalCost}),0)::float`,
          downtime: sql<number>`coalesce(sum(${workOrders.downtimeHours}),0)::float`,
        })
        .from(workOrders)
        .innerJoin(assets, eq(assets.id, workOrders.assetId))
        .innerJoin(assetCategories, eq(assetCategories.id, assets.categoryId))
        .where(
          and(
            where,
            eq(workOrders.orgId, actor.orgId),
            restrictedFilter(actor),
            eq(workOrders.status, "closed"),
            gte(workOrders.completedOn, f.from),
            lte(workOrders.completedOn, f.to),
            f.workType ? eq(workOrders.workType, f.workType) : undefined,
          ),
        )
        .groupBy(assets.id, assetCategories.name, workOrders.currency)
        .orderBy(sql`sum(${workOrders.totalCost}) desc nulls last`);
      return withLocations(db, rows);
    },
  },
  {
    key: "work-orders",
    title: "Work orders",
    group: "Maintenance",
    description: "Every work order reported in the period, with status, due date, completion, cost and downtime.",
    perms: ["maintenance:view"],
    range: { kind: "past", days: 90, label: "Reported between" },
    filters: ["location", "category", "workType", "woStatus"],
    tab: "maintenance",
    columns: [
      { key: "woNumber", label: "Work order" },
      { key: "assetCode", label: "Asset code" },
      { key: "assetName", label: "Asset" },
      { key: "location", label: "Location" },
      { key: "title", label: "Title" },
      { key: "workType", label: "Type" },
      { key: "priority", label: "Priority" },
      { key: "status", label: "Status" },
      { key: "reportedOn", label: "Reported", kind: "date" },
      { key: "dueBy", label: "Due", kind: "date" },
      { key: "completedOn", label: "Completed", kind: "date" },
      { key: "overdue", label: "Overdue" },
      { key: "contractorName", label: "Contractor" },
      { key: "total", label: "Total cost", kind: "money", total: true },
      { key: "downtime", label: "Downtime (h)", kind: "hours", total: true },
    ],
    run: async (db, actor, f, where) => {
      const today = todayIso();
      const st = f.woStatus ?? "all";
      const rows = await db
        .select({
          _wo: workOrders.id,
          ...assetCols,
          woNumber: workOrders.woNumber,
          title: workOrders.title,
          workType: workOrders.workType,
          priority: workOrders.priority,
          status: workOrders.status,
          reportedOn: workOrders.reportedOn,
          dueBy: workOrders.dueBy,
          completedOn: workOrders.completedOn,
          contractorName: contractors.name,
          total: workOrders.totalCost,
          downtime: workOrders.downtimeHours,
        })
        .from(workOrders)
        .innerJoin(assets, eq(assets.id, workOrders.assetId))
        .innerJoin(assetCategories, eq(assetCategories.id, assets.categoryId))
        .leftJoin(contractors, eq(contractors.id, workOrders.contractorId))
        .where(
          and(
            where,
            eq(workOrders.orgId, actor.orgId),
            restrictedFilter(actor),
            gte(workOrders.reportedOn, f.from),
            lte(workOrders.reportedOn, f.to),
            f.workType ? eq(workOrders.workType, f.workType) : undefined,
            st === "all" ? undefined : st === "active" ? sql`${workOrders.status} in ('open','in_progress','on_hold','completed')` : eq(workOrders.status, st),
          ),
        )
        .orderBy(sql`${workOrders.reportedOn} desc`, sql`${workOrders.woNumber} desc`);
      return (await withLocations(db, rows)).map((r) => ({
        ...r,
        workType: WORK_TYPE[r.workType],
        priority: WORK_PRIORITY[r.priority],
        status: WORK_STATUS[r.status],
        overdue: (ACTIVE_WO as readonly string[]).includes(r.status) && r.dueBy && r.dueBy < today ? "Yes" : "",
        contractorName: r.contractorName ?? "",
      }));
    },
  },
  {
    key: "ppm-compliance",
    title: "PPM compliance",
    group: "Maintenance",
    description: "Planned visits that fell due in the period, per asset: done on time, done late, still outstanding, and compliance.",
    perms: ["ppm:view", "maintenance:view"],
    range: { kind: "past", days: 365, label: "Due between" },
    filters: ["location", "category", "criticality"],
    tab: "maintenance",
    columns: [
      ...ASSET_HEAD,
      { key: "due", label: "Visits due", kind: "int", total: true },
      { key: "onTime", label: "On time", kind: "int", total: true },
      { key: "late", label: "Late", kind: "int", total: true },
      { key: "outstanding", label: "Outstanding", kind: "int", total: true },
      { key: "cancelled", label: "Cancelled", kind: "int", total: true },
      { key: "compliance", label: "Compliance", kind: "pct" },
    ],
    run: async (db, actor, f, where) => {
      const done = sql`${workOrders.status} in ('completed','closed')`;
      const rows = await db
        .select({
          ...assetCols,
          due: sql<number>`count(*) filter (where ${workOrders.status} <> 'cancelled')::int`,
          onTime: sql<number>`count(*) filter (where ${done} and ${workOrders.completedOn} <= ${workOrders.dueBy})::int`,
          late: sql<number>`count(*) filter (where ${done} and ${workOrders.completedOn} > ${workOrders.dueBy})::int`,
          outstanding: sql<number>`count(*) filter (where ${workOrders.status} in ('open','in_progress','on_hold'))::int`,
          cancelled: sql<number>`count(*) filter (where ${workOrders.status} = 'cancelled')::int`,
        })
        .from(workOrders)
        .innerJoin(assets, eq(assets.id, workOrders.assetId))
        .innerJoin(assetCategories, eq(assetCategories.id, assets.categoryId))
        .where(and(where, eq(workOrders.orgId, actor.orgId), restrictedFilter(actor), isNotNull(workOrders.ppmScheduleId), gte(workOrders.dueBy, f.from), lte(workOrders.dueBy, f.to)))
        .groupBy(assets.id, assetCategories.name)
        .orderBy(asc(assets.assetCode));
      return (await withLocations(db, rows)).map((r) => ({ ...r, compliance: r.due ? Math.round((r.onTime / r.due) * 1000) / 10 : null }));
    },
  },
  {
    key: "condition",
    title: "Asset condition",
    group: "Condition and lifecycle",
    description: "Current condition, criticality, health score and recommendation for every asset, with the latest assessment and how many were done in the period.",
    perms: ["assets:view", "lifecycle:view"],
    range: { kind: "past", days: 365, label: "Assessments between" },
    filters: ["location", "category", "condition", "criticality", "maintenanceClass"],
    tab: "condition",
    columns: [
      ...ASSET_HEAD,
      { key: "condition", label: "Condition" },
      { key: "criticality", label: "Criticality" },
      { key: "status", label: "Operational status" },
      { key: "health", label: "Health score", kind: "int" },
      { key: "recommendation", label: "Recommendation" },
      { key: "lastAssessed", label: "Last assessed", kind: "date" },
      { key: "assessments", label: "Assessments in period", kind: "int", total: true },
    ],
    run: async (db, actor, f, where) => {
      const rows = await db
        .select({
          ...assetCols,
          condition: assets.condition,
          criticality: assets.criticality,
          status: assets.operationalStatus,
          health: assetEvaluations.health,
          recommendation: assetEvaluations.recommendation,
          lastAssessed: sql<string | null>`(select max(${conditionAssessments.assessedOn}) from ${conditionAssessments} where ${conditionAssessments.assetId} = ${assets.id} and ${conditionAssessments.voidedAt} is null)`,
          assessments: sql<number>`(select count(*) from ${conditionAssessments} where ${conditionAssessments.assetId} = ${assets.id} and ${conditionAssessments.voidedAt} is null and ${conditionAssessments.assessedOn} between ${f.from} and ${f.to})::int`,
        })
        .from(assets)
        .innerJoin(assetCategories, eq(assetCategories.id, assets.categoryId))
        .leftJoin(assetEvaluations, eq(assetEvaluations.assetId, assets.id))
        .where(where)
        .orderBy(sql`array_position(array['critical','poor','fair','good','excellent','not_assessed']::text[], ${assets.condition}::text)`, asc(assets.assetCode));
      return (await withLocations(db, rows)).map((r) => ({
        ...r,
        condition: CONDITION[r.condition],
        criticality: CRITICALITY[r.criticality],
        status: OPERATIONAL_STATUS[r.status],
        recommendation: r.recommendation ? RECOMMENDATION_LABEL[r.recommendation as Recommendation] : "",
      }));
    },
  },
  {
    key: "end-of-life",
    title: "Assets approaching end of life",
    group: "Condition and lifecycle",
    description: "Assets the lifecycle engine expects to replace in the period, with remaining life, health and replacement cost.",
    perms: ["assets:view", "lifecycle:view"],
    range: { kind: "future", days: 5 * 365, label: "Replacement due between" },
    filters: ["location", "category", "criticality", "maintenanceClass"],
    tab: "finance",
    columns: [
      ...ASSET_HEAD,
      { key: "criticality", label: "Criticality" },
      { key: "stage", label: "Life stage" },
      { key: "replacementYear", label: "Replacement year", kind: "int" },
      { key: "remainingLife", label: "Remaining life (years)", kind: "hours" },
      { key: "health", label: "Health score", kind: "int" },
      { key: "recommendation", label: "Recommendation" },
      { key: "replacementCost", label: "Replacement cost", kind: "money", total: true },
      { key: "currency", label: "Currency" },
    ],
    run: async (db, actor, f, where) => {
      const fy = Number(f.from.slice(0, 4));
      const ty = Number(f.to.slice(0, 4));
      // Anything already overdue counts in the first year, so an asset past its life isn't dropped.
      const thisYear = Number(todayIso().slice(0, 4));
      const rows = await db
        .select({
          ...assetCols,
          criticality: assets.criticality,
          stage: assetEvaluations.stage,
          replacementYear: assetEvaluations.replacementYear,
          remainingLife: assetEvaluations.remainingLifeYears,
          health: assetEvaluations.health,
          recommendation: assetEvaluations.recommendation,
          replacementCost: sql<number | null>`coalesce(${assets.replacementCost}, ${assets.purchaseCost})::float`,
          currency: assets.currency,
        })
        .from(assets)
        .innerJoin(assetCategories, eq(assetCategories.id, assets.categoryId))
        .innerJoin(assetEvaluations, eq(assetEvaluations.assetId, assets.id))
        .where(
          and(
            where,
            sql`${assets.operationalStatus} <> 'disposed'`,
            sql`${assetEvaluations.recommendation} <> 'retired'`,
            fy <= thisYear ? lte(assetEvaluations.replacementYear, ty) : and(gte(assetEvaluations.replacementYear, fy), lte(assetEvaluations.replacementYear, ty)),
          ),
        )
        .orderBy(asc(assetEvaluations.replacementYear), sql`${assetEvaluations.risk} desc nulls last`);
      return (await withLocations(db, rows)).map((r) => ({
        ...r,
        criticality: CRITICALITY[r.criticality],
        stage: STAGE_LABEL[r.stage as Stage] ?? r.stage,
        recommendation: RECOMMENDATION_LABEL[r.recommendation as Recommendation] ?? r.recommendation,
      }));
    },
  },
  {
    key: "warranty",
    title: "Warranty expiry",
    group: "Condition and lifecycle",
    description: "Assets whose warranty ends in the period. Choose a past period to list warranties that have already expired.",
    perms: ["assets:view", "warranty:view"],
    range: { kind: "future", days: 180, label: "Warranty ends between" },
    filters: ["location", "category", "criticality"],
    tab: "warranty",
    columns: [
      ...ASSET_HEAD,
      { key: "criticality", label: "Criticality" },
      { key: "warrantyStart", label: "Warranty start", kind: "date" },
      { key: "warrantyExpiry", label: "Warranty end", kind: "date" },
      { key: "daysLeft", label: "Days left", kind: "int" },
      { key: "supplier", label: "Supplier" },
    ],
    run: async (db, actor, f, where) => {
      const rows = await db
        .select({
          ...assetCols,
          criticality: assets.criticality,
          warrantyStart: assets.warrantyStartDate,
          warrantyExpiry: assets.warrantyExpiryDate,
          daysLeft: sql<number>`(${assets.warrantyExpiryDate} - current_date)::int`,
          supplier: assets.supplier,
        })
        .from(assets)
        .innerJoin(assetCategories, eq(assetCategories.id, assets.categoryId))
        .where(and(where, gte(assets.warrantyExpiryDate, f.from), lte(assets.warrantyExpiryDate, f.to)))
        .orderBy(asc(assets.warrantyExpiryDate));
      return (await withLocations(db, rows)).map((r) => ({ ...r, criticality: CRITICALITY[r.criticality], supplier: r.supplier ?? "" }));
    },
  },
  {
    key: "cost-of-ownership",
    title: "Cost of ownership",
    group: "Money",
    description: "Capital cost per asset, plus maintenance (verified work orders) and other recorded costs in the period, less disposal income.",
    perms: ["financials:view"],
    range: { kind: "past", days: 365, label: "Costs between" },
    filters: ["location", "category", "criticality", "maintenanceClass"],
    tab: "finance",
    columns: [
      ...ASSET_HEAD,
      { key: "capital", label: "Capital cost", kind: "money", total: true },
      { key: "maintenance", label: "Maintenance in period", kind: "money", total: true },
      { key: "other", label: "Other costs in period", kind: "money", total: true },
      { key: "income", label: "Income in period", kind: "money", total: true },
      { key: "tco", label: "Capital + period costs", kind: "money", total: true },
      { key: "currency", label: "Currency" },
    ],
    run: async (db, actor, f, where) => {
      const rows = await db
        .select({
          ...assetCols,
          currency: assets.currency,
          capital: sql<number>`(coalesce(${assets.purchaseCost},0) + coalesce(${assets.installationCost},0) + coalesce(${assets.commissioningCost},0))::float`,
          maintenance: sql<number>`coalesce((select sum(${workOrders.totalCost}) from ${workOrders} where ${workOrders.assetId} = ${assets.id} and ${workOrders.status} = 'closed' and ${workOrders.currency} = ${assets.currency} and ${workOrders.completedOn} between ${f.from} and ${f.to}),0)::float`,
          other: sql<number>`coalesce((select sum(${financialEntries.amount}) from ${financialEntries} where ${financialEntries.assetId} = ${assets.id} and ${financialEntries.voidedAt} is null and ${financialEntries.currency} = ${assets.currency} and ${financialEntries.entryType} <> 'disposal_proceeds' and ${financialEntries.entryDate} between ${f.from} and ${f.to}),0)::float`,
          income: sql<number>`coalesce((select sum(${financialEntries.amount}) from ${financialEntries} where ${financialEntries.assetId} = ${assets.id} and ${financialEntries.voidedAt} is null and ${financialEntries.currency} = ${assets.currency} and ${financialEntries.entryType} = 'disposal_proceeds' and ${financialEntries.entryDate} between ${f.from} and ${f.to}),0)::float`,
        })
        .from(assets)
        .innerJoin(assetCategories, eq(assetCategories.id, assets.categoryId))
        .where(where)
        .orderBy(asc(assets.assetCode));
      return (await withLocations(db, rows))
        .map((r) => ({ ...r, tco: cents(r.capital + r.maintenance + r.other - r.income) }))
        .sort((a, b) => b.tco - a.tco);
    },
  },
  {
    key: "disposals",
    title: "Disposals",
    group: "Money",
    description: "Assets disposed of in the period: reason, method, who received them, certificate, proceeds and cost.",
    perms: ["disposal:view"],
    range: { kind: "past", days: 365, label: "Disposed between" },
    filters: ["location", "category"],
    tab: "finance",
    columns: [
      ...ASSET_HEAD,
      { key: "disposedOn", label: "Disposed on", kind: "date" },
      { key: "reason", label: "Reason" },
      { key: "method", label: "Method" },
      { key: "disposedTo", label: "Received by" },
      { key: "certificateRef", label: "Certificate" },
      { key: "proceeds", label: "Proceeds", kind: "money", total: true },
      { key: "cost", label: "Disposal cost", kind: "money", total: true },
      { key: "currency", label: "Currency" },
    ],
    run: async (db, actor, f, where) => {
      const rows = await db
        .select({
          ...assetCols,
          disposedOn: assetDisposals.disposedOn,
          reason: assetDisposals.reason,
          method: assetDisposals.method,
          disposedTo: assetDisposals.disposedTo,
          certificateRef: assetDisposals.certificateRef,
          proceeds: assetDisposals.actualProceeds,
          cost: assetDisposals.actualCost,
          currency: assetDisposals.currency,
        })
        .from(assetDisposals)
        .innerJoin(assets, eq(assets.id, assetDisposals.assetId))
        .innerJoin(assetCategories, eq(assetCategories.id, assets.categoryId))
        .where(and(where, eq(assetDisposals.orgId, actor.orgId), eq(assetDisposals.status, "completed"), gte(assetDisposals.disposedOn, f.from), lte(assetDisposals.disposedOn, f.to)))
        .orderBy(sql`${assetDisposals.disposedOn} desc`);
      return (await withLocations(db, rows)).map((r) => ({
        ...r,
        reason: DISPOSAL_REASON[r.reason],
        method: DISPOSAL_METHOD[r.method],
        disposedTo: r.disposedTo ?? "",
        certificateRef: r.certificateRef ?? "",
      }));
    },
  },
  {
    key: "missing-information",
    title: "Missing asset information",
    group: "Data quality",
    description: "Assets with gaps that weaken the lifecycle engine and reports: no service date, no useful life, no serial number, no manufacturer, no cost, never assessed.",
    perms: ["assets:view"],
    range: null,
    filters: ["location", "category", "criticality", "maintenanceClass"],
    tab: "overview",
    columns: [
      ...ASSET_HEAD,
      { key: "criticality", label: "Criticality" },
      { key: "gaps", label: "Gaps", kind: "int", total: true },
      { key: "noDate", label: "No service date" },
      { key: "noLife", label: "No useful life" },
      { key: "noSerial", label: "No serial (maintainable)" },
      { key: "noMake", label: "No manufacturer" },
      { key: "noCost", label: "No purchase or replacement cost" },
      { key: "notAssessed", label: "Condition not assessed" },
    ],
    run: async (db, actor, f, where) => {
      const flags = {
        noDate: sql<boolean>`coalesce(${assets.commissioningDate}, ${assets.inServiceDate}, ${assets.installationDate}, ${assets.acquisitionDate}) is null`,
        noLife: sql<boolean>`${assets.usefulLifeYears} is null`,
        noSerial: sql<boolean>`(${assets.maintenanceClass} = 'maintainable' and ${assets.serialNumber} is null)`,
        noMake: sql<boolean>`${assets.manufacturer} is null`,
        noCost: sql<boolean>`(${assets.purchaseCost} is null and ${assets.replacementCost} is null)`,
        notAssessed: sql<boolean>`${assets.condition} = 'not_assessed'`,
      };
      const rows = await db
        .select({ ...assetCols, criticality: assets.criticality, ...flags })
        .from(assets)
        .innerJoin(assetCategories, eq(assetCategories.id, assets.categoryId))
        .where(and(where, or(...Object.values(flags))))
        .orderBy(sql`array_position(array['critical','high','medium','low']::text[], ${assets.criticality}::text)`, asc(assets.assetCode));
      const keys = Object.keys(flags) as (keyof typeof flags)[];
      return (await withLocations(db, rows)).map((r): ReportRow => {
        const out: ReportRow = { _asset: r._asset, assetCode: r.assetCode, assetName: r.assetName, location: r.location, category: r.category, criticality: CRITICALITY[r.criticality], gaps: keys.filter((k) => r[k]).length };
        for (const k of keys) out[k] = r[k] ? "Missing" : "";
        return out;
      });
    },
  },
];

export const REPORTS = DEFS;
export const REPORT_GROUPS = ["Maintenance", "Condition and lifecycle", "Money", "Data quality"] as const;
export const MAX_ROWS = 20000;

export const canRun = (actor: Actor, def: Pick<Def, "perms">) => can(actor, "reports:view") && def.perms.every((p) => can(actor, p));
export const visibleReports = (actor: Actor) => DEFS.filter((d) => canRun(actor, d));

export function reportDef(key: string) {
  const d = DEFS.find((x) => x.key === key);
  if (!d) throw notFound("Report not found");
  return d;
}

export type ReportResult = {
  def: Omit<Def, "run">;
  filters: Filters;
  rows: ReportRow[];
  truncated: boolean;
  totals: Record<string, number> | null;
  currencies: string[];
};

export async function runReport(db: DbOrTx, actor: Actor, key: string, params: Record<string, string | string[] | undefined>): Promise<ReportResult> {
  assertCan(actor, "reports:view");
  const def = reportDef(key);
  if (!canRun(actor, def)) throw forbidden("You don't have access to this report");
  const f = parseFilters(def, params);
  const where = await assetWhere(db, actor, f, { includeArchived: def.key === "disposals" });
  let rows = (await def.run(db, actor, f, where)) as ReportRow[];
  if (f.sort && def.columns.some((c) => c.key === f.sort)) {
    const k = f.sort;
    const dir = f.dir === "desc" ? -1 : 1;
    rows = [...rows].sort((a, b) => {
      const x = a[k];
      const y = b[k];
      if (x == null || x === "") return 1;
      if (y == null || y === "") return -1;
      return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "en", { numeric: true })) * dir;
    });
  }
  const truncated = rows.length > MAX_ROWS;
  if (truncated) rows = rows.slice(0, MAX_ROWS);
  const currencies = [...new Set(rows.map((r) => r.currency).filter((c): c is string => typeof c === "string" && c !== ""))];
  const sumCols = def.columns.filter((c) => c.total && (c.kind !== "money" || currencies.length <= 1));
  const totals = sumCols.length ? Object.fromEntries(sumCols.map((c) => [c.key, cents(rows.reduce((s, r) => s + n(r[c.key]), 0))])) : null;
  const { run: _run, ...meta } = def;
  void _run;
  return { def: meta, filters: f, rows, truncated, totals, currencies };
}

/** Excel or CSV of exactly what the report shows, including the filters used. Audited. */
export async function exportReport(db: DbOrTx, actor: Actor, key: string, params: Record<string, string | string[] | undefined>, format: "xlsx" | "csv", ip?: string | null) {
  assertCan(actor, "reports:export");
  const r = await runReport(db, actor, key, params);
  const cols = r.def.columns;
  const value = (row: ReportRow, c: ReportCol) => {
    const v = row[c.key];
    if (v == null) return "";
    return v;
  };
  await audit(db, actor, { action: "report.export", entityType: "report", summary: `Exported report "${r.def.title}" (${r.rows.length} rows) as ${format.toUpperCase()}`, meta: { key, filters: r.filters }, ip });
  const name = `${key}-${todayIso()}.${format}`;
  if (format === "csv") {
    const Papa = (await import("papaparse")).default;
    const body = "\uFEFF" + Papa.unparse({ fields: cols.map((c) => c.label), data: r.rows.map((row) => cols.map((c) => value(row, c))) });
    return { body: Buffer.from(body, "utf8"), name, type: "text/csv; charset=utf-8" };
  }
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(r.def.title.slice(0, 31));
  ws.addRow(cols.map((c) => c.label)).font = { bold: true };
  for (const row of r.rows) ws.addRow(cols.map((c) => value(row, c)));
  if (r.totals) {
    const t = ws.addRow(cols.map((c, i) => (i === 0 ? "Total" : (r.totals![c.key] ?? ""))));
    t.font = { bold: true };
  }
  cols.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    col.width = c.kind ? 14 : c.key === "location" ? 40 : 22;
    if (c.kind === "money") col.numFmt = "#,##0.00";
    if (c.kind === "pct") col.numFmt = '0.0"%"';
  });
  ws.views = [{ state: "frozen", ySplit: 1 }];
  const info = wb.addWorksheet("Filters");
  info.addRow(["Report", r.def.title]);
  info.addRow(["Generated", new Date().toISOString()]);
  info.addRow(["By", actor.fullName]);
  if (r.def.range) info.addRow([r.def.range.label, `${r.filters.from} to ${r.filters.to}`]);
  for (const k of ["locationId", "categoryId", "q", "workType", "woStatus", "condition", "criticality", "maintenanceClass"] as const) {
    if (r.filters[k]) info.addRow([k, String(r.filters[k])]);
  }
  if (r.truncated) info.addRow(["Note", `Only the first ${MAX_ROWS} rows are included. Narrow the filters.`]);
  info.getColumn(1).width = 22;
  info.getColumn(2).width = 50;
  return { body: Buffer.from(await wb.xlsx.writeBuffer()), name, type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
}
