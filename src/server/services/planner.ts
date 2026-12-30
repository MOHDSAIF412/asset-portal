import { and, eq, gte, inArray, isNotNull, isNull, lte, ne, notInArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { assetEvaluations, assets, contractors, locationNodes, ppmSchedules, replacementPlans, warranties, workOrders } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, can, scopeFilter } from "@/server/actor";
import { forbidden } from "@/server/errors";
import { todayIso } from "@/lib/dates";
import { PLANNED_WORK_TYPES, type ReplacementStatus } from "@/lib/domain";
import { dayOf, monthOf, visitDates } from "@/lib/planner";
import { pathLabels } from "./locations";
import { OPEN_PLAN } from "./replacement";

/** done: closed. check: finished, awaiting verification. raised: work order open. planned: not raised yet. */
export type VisitState = "done" | "check" | "raised" | "planned" | "overdue";
export type PlannerItem = {
  key: string;
  kind: "maintenance" | "warranty";
  date: string;
  title: string;
  assetId: string;
  assetCode: string;
  assetName: string;
  criticality: string;
  locationPath: string;
  who: string | null;
  state: VisitState | null;
  workOrder: { id: string; woNumber: string } | null;
};

export const PLANNER_BACK = 5;
export const PLANNER_AHEAD = 10;
export const PLANNER_PAGE = 25;

/** Bad values fall back to the default instead of failing the page. */
export function parsePlannerQuery(sp: Record<string, string | string[] | undefined>, today = todayIso()) {
  const thisYear = Number(today.slice(0, 4));
  const year = z.coerce.number().int().min(thisYear - PLANNER_BACK).max(thisYear + PLANNER_AHEAD).catch(thisYear).parse(sp.year);
  return {
    year,
    month: z.coerce.number().int().min(1).max(12).catch(year === thisYear ? monthOf(today) : 1).parse(sp.month),
    show: z.enum(["all", "maintenance", "warranty"]).catch("all").parse(sp.show),
    locationId: z.uuid().optional().catch(undefined).parse(sp.locationId || undefined),
    page: z.coerce.number().int().min(1).max(10_000).catch(1).parse(sp.page),
  };
}
export type PlannerQuery = ReturnType<typeof parsePlannerQuery>;

export const canSeePlanner = (a: Actor) => can(a, "ppm:view") || can(a, "warranty:view") || can(a, "replacement:view");

/**
 * One year on one page: maintenance visits, warranties ending and replacements. Each part follows the
 * permission of its own page, so nobody sees more here than they can elsewhere.
 */
export async function yearPlanner(db: DbOrTx, actor: Actor, q: PlannerQuery, today = todayIso()) {
  if (!canSeePlanner(actor)) throw forbidden();
  const { year } = q;
  const thisYear = Number(today.slice(0, 4));
  const first = `${year}-01-01`;
  const last = `${year}-12-31`;

  const [node] = q.locationId ? await db.select({ path: locationNodes.path }).from(locationNodes).where(and(eq(locationNodes.id, q.locationId), eq(locationNodes.orgId, actor.orgId))) : [];
  const place = and(
    eq(assets.orgId, actor.orgId),
    scopeFilter(actor, assets.locationPath),
    q.locationId ? (node ? sql`${assets.locationPath} like ${node.path + "%"}` : sql`false`) : undefined,
  );
  const inScope = and(place, isNull(assets.archivedAt));
  const assetCols = { assetId: assets.id, assetCode: assets.assetCode, assetName: assets.name, criticality: assets.criticality, locationPath: assets.locationPath };

  const see = {
    maintenance: can(actor, "ppm:view") && q.show !== "warranty",
    warranties: can(actor, "warranty:view") && q.show !== "maintenance",
    replacements: can(actor, "replacement:view") && q.show === "all",
  };
  const [visits, ending, replacements] = await Promise.all([
    see.maintenance ? maintenance() : { items: [], carriedOver: 0 },
    see.warranties ? warrantyEnds() : [],
    see.replacements ? replacementsDue() : [],
  ]);

  async function maintenance(): Promise<{ items: PlannerItem[]; carriedOver: number }> {
    const due = sql<string>`coalesce(${workOrders.dueBy}, ${workOrders.scheduledFor})::text`;
    const [orders, schedules] = await Promise.all([
      db
        .select({ ...assetCols, id: workOrders.id, woNumber: workOrders.woNumber, status: workOrders.status, title: workOrders.title, scheduleId: workOrders.ppmScheduleId, date: due, contractor: contractors.name })
        .from(workOrders)
        .innerJoin(assets, eq(assets.id, workOrders.assetId))
        .leftJoin(contractors, eq(contractors.id, workOrders.contractorId))
        .where(
          and(
            inScope,
            ne(workOrders.status, "cancelled"),
            // Planned jobs raised by hand belong to the work order list, so they need its permission.
            or(isNotNull(workOrders.ppmScheduleId), can(actor, "maintenance:view") ? inArray(workOrders.workType, [...PLANNED_WORK_TYPES]) : sql`false`),
            sql`coalesce(${workOrders.dueBy}, ${workOrders.scheduledFor}) between ${first} and ${last}`,
            actor.contractorId ? or(eq(workOrders.contractorId, actor.contractorId), eq(workOrders.assigneeId, actor.userId)) : undefined,
          ),
        ),
      db
        .select({ ...assetCols, id: ppmSchedules.id, title: ppmSchedules.title, frequency: ppmSchedules.frequency, nextDueOn: ppmSchedules.nextDueOn, contractor: contractors.name })
        .from(ppmSchedules)
        .innerJoin(assets, eq(assets.id, ppmSchedules.assetId))
        .leftJoin(contractors, eq(contractors.id, ppmSchedules.contractorId))
        .where(
          and(
            inScope,
            eq(ppmSchedules.active, true),
            isNull(ppmSchedules.archivedAt),
            // The same assets the scheduler raises work orders for.
            eq(assets.maintenanceClass, "maintainable"),
            notInArray(assets.operationalStatus, ["disposed", "decommissioned", "lost"]),
            lte(ppmSchedules.nextDueOn, last),
            actor.contractorId ? eq(ppmSchedules.contractorId, actor.contractorId) : undefined,
          ),
        ),
    ]);
    const items: PlannerItem[] = [];
    const raised = new Set<string>();
    for (const { id, woNumber, status, scheduleId, contractor, ...o } of orders) {
      if (scheduleId) raised.add(`${scheduleId}|${o.date}`);
      items.push({ ...o, key: id, kind: "maintenance", who: contractor ?? "In-house", state: status === "closed" ? "done" : status === "completed" ? "check" : o.date < today ? "overdue" : "raised", workOrder: { id, woNumber } });
    }
    for (const { id, frequency, nextDueOn, contractor, ...s } of schedules)
      for (const date of visitDates(nextDueOn, frequency, year, today))
        if (!raised.has(`${id}|${date}`)) items.push({ ...s, key: `${id}|${date}`, kind: "maintenance", date, who: contractor ?? "In-house", state: date < today ? "overdue" : "planned", workOrder: null });
    return { items, carriedOver: year === thisYear ? schedules.filter((s) => s.nextDueOn < first).length : 0 };
  }

  async function warrantyEnds(): Promise<PlannerItem[]> {
    const rows = await db
      .select({ ...assetCols, id: warranties.id, provider: warranties.provider, date: warranties.endDate })
      .from(warranties)
      .innerJoin(assets, eq(assets.id, warranties.assetId))
      .where(and(inScope, isNull(warranties.archivedAt), gte(warranties.endDate, first), lte(warranties.endDate, last)));
    return rows.map(({ id, provider, ...r }) => ({ ...r, key: id, kind: "warranty", title: "Warranty ends", who: provider, state: null, workOrder: null }));
  }

  /** Replacements are planned by year, not by day, so they are listed beside the calendar and never given a made-up date. */
  async function replacementsDue() {
    const open = inArray(replacementPlans.status, OPEN_PLAN);
    const cols = { ...assetCols, status: replacementPlans.status, plannedYear: replacementPlans.plannedYear, completedOn: replacementPlans.completedOn };
    const [plans, engine] = await Promise.all([
      db
        .select(cols)
        .from(replacementPlans)
        .innerJoin(assets, eq(assets.id, replacementPlans.assetId))
        .where(
          and(
            place,
            or(
              and(eq(replacementPlans.status, "completed"), gte(replacementPlans.completedOn, first), lte(replacementPlans.completedOn, last)),
              // Open plans from earlier years still have to happen, so they count in the current year.
              year < thisYear ? sql`false` : and(open, isNull(assets.archivedAt), year === thisYear ? lte(replacementPlans.plannedYear, year) : eq(replacementPlans.plannedYear, year)),
            ),
          ),
        ),
      year < thisYear
        ? []
        : db
            .select({ ...assetCols, plannedYear: assetEvaluations.replacementYear, risk: assetEvaluations.risk })
            .from(assetEvaluations)
            .innerJoin(assets, eq(assets.id, assetEvaluations.assetId))
            .where(
              and(
                inScope,
                ne(assets.operationalStatus, "disposed"),
                ne(assetEvaluations.recommendation, "retired"),
                year === thisYear ? lte(assetEvaluations.replacementYear, year) : eq(assetEvaluations.replacementYear, year),
                sql`not exists (select 1 from ${replacementPlans} rp where rp.asset_id = ${assets.id} and rp.status in ('proposed','approved','ordered','deferred'))`,
              ),
            ),
    ]);
    const rank: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
    const byCriticality = (a: { criticality: string; assetName: string }, b: { criticality: string; assetName: string }) => rank[a.criticality] - rank[b.criticality] || a.assetName.localeCompare(b.assetName, "en", { numeric: true });
    return [
      ...plans.sort(byCriticality).map((p) => ({ ...p, status: p.status as ReplacementStatus | null })),
      ...engine.sort((a, b) => byCriticality(a, b) || (b.risk ?? 0) - (a.risk ?? 0)).map((e) => ({ ...e, status: null, completedOn: null })),
    ];
  }

  const months = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, visits: 0, done: 0, overdue: 0, warranties: 0, days: {} as Record<number, { visits: number; overdue: number; warranties: number }> }));
  for (const it of [...visits.items, ...ending]) {
    const m = months[monthOf(it.date) - 1];
    const d = (m.days[dayOf(it.date)] ??= { visits: 0, overdue: 0, warranties: 0 });
    if (it.kind === "warranty") {
      m.warranties++;
      d.warranties++;
      continue;
    }
    m.visits++;
    d.visits++;
    if (it.state === "done") m.done++;
    if (it.state === "overdue") {
      m.overdue++;
      d.overdue++;
    }
  }

  const list = [...visits.items, ...ending]
    .filter((it) => monthOf(it.date) === q.month)
    .sort((a, b) => a.date.localeCompare(b.date) || b.kind.localeCompare(a.kind) || a.assetCode.localeCompare(b.assetCode) || a.key.localeCompare(b.key));
  const page = Math.min(q.page, Math.max(1, Math.ceil(list.length / PLANNER_PAGE)));
  const rows = list.slice((page - 1) * PLANNER_PAGE, page * PLANNER_PAGE);
  const labels = await pathLabels(db, rows.map((r) => r.locationPath));
  return {
    year,
    thisYear,
    today,
    see,
    months,
    busiestDay: Math.max(0, ...months.flatMap((m) => Object.values(m.days).map((d) => d.visits))),
    carriedOver: visits.carriedOver,
    total: list.length,
    page,
    items: rows.map((r) => ({ ...r, locationLabel: labels.get(r.locationPath) ?? "" })),
    replacements,
  };
}
