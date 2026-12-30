import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { listNodes } from "@/server/services/locations";
import { canSeePlanner, parsePlannerQuery, PLANNER_AHEAD, PLANNER_BACK, PLANNER_PAGE, yearPlanner, type PlannerItem } from "@/server/services/planner";
import { Alert, Badge, btnClass, Card, cx, EmptyState, PageHeader, Pagination, Stat, StatStrip, Table, td, th } from "@/components/ui";
import { AssetCell } from "@/components/asset-cell";
import { FilterBar, filterSelect } from "@/components/filter-bar";
import { Place, shortPlace } from "@/components/place";
import { PlanStatusBadge } from "@/components/status";
import { YearCalendar } from "@/components/year-calendar";
import { daysBetween, formatDate } from "@/lib/dates";
import { MONTH_NAMES, weekday } from "@/lib/planner";
import { treeOrder } from "@/lib/tree";

export const metadata = { title: "Yearly planner" };

const REPLACEMENTS_SHOWN = 10;

function State({ it, today }: { it: PlannerItem; today: string }) {
  const d = daysBetween(today, it.date) ?? 0;
  if (it.kind === "warranty") return d < 0 ? <Badge>Ended</Badge> : <Badge tone={d <= 90 ? "orange" : "gray"}>{d === 0 ? "Ends today" : d === 1 ? "Ends tomorrow" : `Ends in ${d} days`}</Badge>;
  if (it.state === "overdue") return <Badge tone="red">{d === -1 ? "1 day" : `${-d} days`} overdue</Badge>;
  if (it.state === "check") return <Badge tone="orange">Awaiting verification</Badge>;
  return <Badge tone={it.state === "done" ? "green" : it.state === "raised" ? "blue" : "gray"}>{it.state === "done" ? "Done" : it.state === "raised" ? "Work order open" : "Planned"}</Badge>;
}

export default async function PlannerPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const actor = await requireActor();
  if (!canSeePlanner(actor)) redirect("/forbidden");
  const q = parsePlannerQuery(await searchParams);
  const [p, nodes] = await Promise.all([yearPlanner(db, actor, q), actor.permissions.has("locations:view") ? listNodes(db, actor) : []]);
  const sites = treeOrder(nodes.filter((n) => n.depth === 3));
  const canOpenWork = actor.permissions.has("maintenance:view");

  const href = (set: Partial<Record<"year" | "month" | "page", number>>, hash = "") => {
    const u = new URLSearchParams({ year: String(q.year) });
    if (q.locationId) u.set("locationId", q.locationId);
    if (q.show !== "all") u.set("show", q.show);
    for (const [k, v] of Object.entries(set)) u.set(k, String(v));
    return `/planner?${u}${hash}`;
  };

  const sum = (k: "visits" | "done" | "overdue" | "warranties") => p.months.reduce((n, m) => n + m[k], 0);
  const visits = sum("visits");
  const overdue = sum("overdue");
  const busiest = p.months.reduce((a, b) => (b.visits > a.visits ? b : a));
  const noPlan = p.replacements.filter((r) => !r.status).length;
  const monthName = `${MONTH_NAMES[q.month - 1]} ${q.year}`;
  const calendar = p.see.maintenance || p.see.warranties;
  const arrow = cx(btnClass("secondary"), "w-10 px-0!");

  return (
    <>
      <PageHeader
        title="Yearly planner"
        subtitle="Maintenance visits, warranties ending and replacements in one year."
        actions={
          <nav className="flex items-center gap-2" aria-label="Year">
            {q.year > p.thisYear - PLANNER_BACK && <Link href={href({ year: q.year - 1 })} className={arrow} aria-label={`${q.year - 1}`}><ChevronLeft size={18} aria-hidden /></Link>}
            <span className="min-w-16 text-center text-lg font-semibold">{q.year}</span>
            {q.year < p.thisYear + PLANNER_AHEAD && <Link href={href({ year: q.year + 1 })} className={arrow} aria-label={`${q.year + 1}`}><ChevronRight size={18} aria-hidden /></Link>}
          </nav>
        }
      />
      {p.carriedOver > 0 && (
        <div className="mb-5">
          <Alert tone="amber">
            {p.carriedOver === 1 ? "1 visit is" : `${p.carriedOver} visits are`} still overdue from before {q.year}. <Link href="/ppm?due=overdue" className="font-medium underline">Show overdue visits</Link>
          </Alert>
        </div>
      )}
      <StatStrip>
        {p.see.maintenance && <Stat label="Maintenance visits" value={visits.toLocaleString("en-US")} note={sum("done") ? `${sum("done").toLocaleString("en-US")} done` : undefined} />}
        {overdue > 0 && <Stat label="Overdue" value={overdue} alert href="/ppm?due=overdue" />}
        {visits > 0 && <Stat label="Busiest month" value={MONTH_NAMES[busiest.month - 1]} note={busiest.visits === 1 ? "1 visit" : `${busiest.visits.toLocaleString("en-US")} visits`} href={href({ month: busiest.month }, "#month")} />}
        {p.see.warranties && <Stat label="Warranties ending" value={sum("warranties")} />}
        {p.see.replacements && <Stat label={q.year < p.thisYear ? "Assets replaced" : "Replacements due"} value={p.replacements.length} note={noPlan ? `${noPlan} with no plan yet` : undefined} href={p.replacements.length ? "#replacements" : undefined} />}
      </StatStrip>

      {calendar && (
        <>
          <YearCalendar year={q.year} months={p.months} busiestDay={p.busiestDay} today={p.today} selected={q.month} href={(m) => href({ month: m }, "#month")} maintenance={p.see.maintenance} warranties={p.see.warranties}>
            <FilterBar>
              <input type="hidden" name="year" value={q.year} />
              <input type="hidden" name="month" value={q.month} />
              {sites.length > 1 && (
                <select name="locationId" defaultValue={q.locationId ?? ""} className={filterSelect} aria-label="Site">
                  <option value="">Site: all</option>
                  {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              )}
              {actor.permissions.has("ppm:view") && actor.permissions.has("warranty:view") && (
                <select name="show" defaultValue={q.show} className={filterSelect} aria-label="Show">
                  <option value="all">Show: everything</option>
                  <option value="maintenance">Maintenance only</option>
                  <option value="warranty">Warranties only</option>
                </select>
              )}
            </FilterBar>
          </YearCalendar>
          <div id="month" className="mb-5 scroll-mt-20">
            <Card title={monthName} pad={false}>
              {p.items.length === 0 ? (
                <EmptyState title={`Nothing planned in ${monthName}`}>Visits come from PPM schedules, and warranty dates from each asset&apos;s Warranty tab.</EmptyState>
              ) : (
                <>
                  <Table stack>
                    <thead>
                      <tr>
                        <th className={th}>Date</th>
                        <th className={th}>What</th>
                        <th className={th}>Asset</th>
                        <th className={cx(th, "max-xl:hidden!")}>Location</th>
                        <th className={th}>Who</th>
                        <th className={th}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {p.items.map((it) => (
                        <tr key={it.key}>
                          <td className={cx(td, "whitespace-nowrap")}><span className="text-muted">{weekday(it.date)}</span> {formatDate(it.date).slice(0, 6)}</td>
                          <td className={cx(td, "min-w-40 font-medium")}>{it.title.replace(`: ${it.assetName}`, "")}</td>
                          <td className={td}><AssetCell href={`/assets/${it.assetId}?tab=${it.kind}`} code={it.assetCode} name={it.assetName} criticality={it.criticality} note={<span className="xl:hidden">{shortPlace(it.locationLabel)}</span>} /></td>
                          <td className={cx(td, "max-w-52 max-xl:hidden!")}><Place label={it.locationLabel} /></td>
                          <td className={cx(td, "min-w-24")} data-label="Who">{it.who}</td>
                          <td className={td} data-label="Status">
                            <State it={it} today={p.today} />
                            {it.workOrder && canOpenWork && <Link href={`/work-orders/${it.workOrder.id}`} className="mt-1 block whitespace-nowrap font-mono text-[13px] text-brand-600 hover:underline">{it.workOrder.woNumber}</Link>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                  {p.total > PLANNER_PAGE && <Pagination page={p.page} pageSize={PLANNER_PAGE} total={p.total} href={(n) => href({ month: q.month, page: n }, "#month")} />}
                </>
              )}
            </Card>
          </div>
        </>
      )}

      {p.see.replacements && p.replacements.length > 0 && (
        <div id="replacements" className="scroll-mt-20">
          <Card title={q.year < p.thisYear ? `Replaced in ${q.year}` : `Replacements for ${q.year}`} actions={<span className="text-[13px] text-muted">planned by year, not by day</span>} pad={false}>
            <Table stack>
              <thead>
                <tr>
                  <th className={th}>Asset</th>
                  <th className={th}>Planned for</th>
                  <th className={th}>Status</th>
                </tr>
              </thead>
              <tbody>
                {p.replacements.slice(0, REPLACEMENTS_SHOWN).map((r) => (
                  <tr key={`${r.assetId}${r.status}`}>
                    <td className={td}><AssetCell href={`/assets/${r.assetId}?tab=finance`} code={r.assetCode} name={r.assetName} criticality={r.criticality} /></td>
                    <td className={td} data-label="Planned for">{r.completedOn ? formatDate(r.completedOn) : r.plannedYear}</td>
                    <td className={td} data-label="Status">{r.status ? <PlanStatusBadge v={r.status} /> : <Badge tone="orange">Due, no plan yet</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
            {p.replacements.length > REPLACEMENTS_SHOWN && (
              <p className="border-t border-line px-5 py-3 text-sm">
                <Link href="/replacement" className="font-medium text-brand-600 hover:underline">{p.replacements.length - REPLACEMENTS_SHOWN} more on the Replacement page</Link>
              </p>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
