import Link from "next/link";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { listWorkOrders, maintenanceStats, parseWoQuery } from "@/server/services/work-orders";
import { ensurePpmGenerated } from "@/server/services/ppm";
import { contractorOptions } from "@/server/services/contractors";
import { Card, EmptyState, LinkButton, PageHeader, Pagination, Stat, StatStrip, Table, td, th } from "@/components/ui";
import { PriorityBadge, WorkStatusBadge, workTypeLabel } from "@/components/status";
import { WORK_PRIORITY, WORK_STATUS, WORK_TYPE } from "@/lib/domain";
import { formatDate } from "@/lib/dates";
import { FilterBar, filterSelect } from "@/components/filter-bar";
import { Place, placeParts } from "@/components/place";

export const metadata = { title: "Work orders" };
type SP = Record<string, string | string[] | undefined>;

export default async function WorkOrdersPage({ searchParams }: { searchParams: Promise<SP> }) {
  const actor = await requireActor("maintenance:view");
  const q = parseWoQuery(await searchParams);
  await db.transaction((tx) => ensurePpmGenerated(tx, actor.orgId));
  const [res, stats, contractors] = await Promise.all([listWorkOrders(db, actor, q), maintenanceStats(db, actor), contractorOptions(db, actor)]);
  const params = (over: Record<string, string | number | undefined>) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...q, ...over })) if (v !== undefined && v !== "" && !(k === "page" && v === 1) && !(k === "pageSize" && v === 50) && !(k === "status" && v === "active")) u.set(k, String(v));
    const s = u.toString();
    return s ? `?${s}` : "";
  };
  const chip = (label: string, n: number, over: Record<string, string | undefined>, alert = false) => (
    <Stat label={label} value={n.toLocaleString()} alert={alert} href={`/work-orders${params({ ...Object.fromEntries(Object.keys(over).map((k) => [k, undefined])), mine: undefined, overdue: undefined, status: "active", ...over, page: 1 })}`} />
  );
  const sel = (name: string, label: string, opts: [string, string][], value?: string) => (
    <select name={name} defaultValue={value ?? ""} aria-label={label} className={filterSelect}>
      <option value="">{label}: all</option>
      {opts.map(([k, l]) => (
        <option key={k} value={k}>{l}</option>
      ))}
    </select>
  );
  return (
    <>
      <PageHeader
        title="Work orders"
        subtitle={actor.contractorId ? "Work given to your company" : undefined}
        actions={actor.permissions.has("maintenance:create") && !actor.contractorId && <LinkButton variant="primary" href="/work-orders/new">Raise work order</LinkButton>}
      />
      <StatStrip>
        {chip("Open", stats.open, {})}
        {chip("Overdue", stats.overdue, { overdue: "1" }, stats.overdue > 0)}
        {chip("Awaiting verification", stats.awaiting, { status: "completed" })}
        {chip("Assigned to me", stats.mine, { mine: "1" })}
      </StatStrip>
      <Card pad={false}>
        <FilterBar
          q={q.q ?? ""}
          placeholder="WO no., title, asset…"
          active={[q.workType, q.priority, q.contractorId, q.status !== "active" && q.status].filter(Boolean).length}
          clearHref={q.q || q.workType || q.priority || q.contractorId || q.mine || q.overdue || q.status !== "active" ? "/work-orders" : undefined}
        >
          <select name="status" defaultValue={q.status} aria-label="Status" className={filterSelect}>
            <option value="active">Not finished</option>
            <option value="all">All statuses</option>
            {Object.entries(WORK_STATUS).map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </select>
          {sel("workType", "Type", Object.entries(WORK_TYPE), q.workType)}
          {sel("priority", "Priority", Object.entries(WORK_PRIORITY), q.priority)}
          {!actor.contractorId && contractors.length > 0 && sel("contractorId", "Contractor", contractors.map((c) => [c.id, c.name]), q.contractorId)}
          {q.mine && <input type="hidden" name="mine" value="1" />}
          {q.overdue && <input type="hidden" name="overdue" value="1" />}
        </FilterBar>
        {res.rows.length === 0 ? (
          <EmptyState title={q.status === "active" && !q.q ? "No open work orders" : "Nothing matches"}>
            {q.status === "active" && !q.q ? "Raise one from here or from an asset's Maintenance tab. PPM schedules raise their own." : "Try another filter."}
          </EmptyState>
        ) : (
          <>
            <ul className="divide-y divide-line xl:hidden">
              {res.rows.map((r) => (
                <li key={r.wo.id}>
                  <Link href={`/work-orders/${r.wo.id}`} className="block px-5 py-3.5 hover:bg-slate-50">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[13px] text-brand-600">{r.wo.woNumber}</span>
                      <WorkStatusBadge v={r.wo.status} />
                    </div>
                    <p className="mt-1 font-medium">{r.wo.title}</p>
                    <p className="text-[13px] text-muted">{r.assetName}, {placeParts(r.locationLabel)[0]}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[13px]">
                      <PriorityBadge v={r.wo.priority} />
                      {r.wo.dueBy && <span className={r.overdue ? "font-medium text-red-700" : "text-muted"}>Due {formatDate(r.wo.dueBy)}{r.overdue && ", overdue"}</span>}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="hidden xl:block">
              <Table>
                <thead>
                  <tr>
                    <th className={th}>WO</th>
                    <th className={th}>Job</th>
                    <th className={th}>Asset</th>
                    <th className={th}>Location</th>
                    <th className={th}>Status, priority</th>
                    <th className={th}>Due</th>
                    <th className={th}>Who</th>
                  </tr>
                </thead>
                <tbody>
                  {res.rows.map((r) => (
                    <tr key={r.wo.id} className="hover:bg-slate-50">
                      <td className={td}>
                        <Link href={`/work-orders/${r.wo.id}`} className="whitespace-nowrap font-mono text-[13px] text-brand-600 hover:underline">{r.wo.woNumber}</Link>
                      </td>
                      <td className={`${td} min-w-56`}>
                        <Link href={`/work-orders/${r.wo.id}`} className="font-semibold hover:text-brand-600">{r.wo.title}</Link>
                        <div className="text-[13px] text-muted">{workTypeLabel(r.wo.workType)}</div>
                      </td>
                      <td className={td}>
                        <div>{r.assetName}</div>
                        <div className="font-mono text-[13px] text-muted">{r.assetCode}</div>
                      </td>
                      <td className={`${td} max-w-44`}><Place label={r.locationLabel} /></td>
                      <td className={`${td} space-y-1`}>
                        <div><WorkStatusBadge v={r.wo.status} /></div>
                        <div><PriorityBadge v={r.wo.priority} /></div>
                      </td>
                      <td className={`${td} whitespace-nowrap tabular-nums`}>
                        {r.wo.status === "closed" ? <span className="text-muted">Done {formatDate(r.wo.completedOn)}</span> : r.wo.dueBy ? <span className={r.overdue ? "font-medium text-red-700" : ""}>{formatDate(r.wo.dueBy)}{r.overdue && <span className="block text-[13px]">Overdue</span>}</span> : "—"}
                      </td>
                      <td className={`${td} text-[13px]`}>
                        {r.contractorName && <div>{r.contractorName}</div>}
                        <div className="text-muted">{r.assigneeName ?? (r.contractorName ? "" : "Unassigned")}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
            <Pagination page={res.page} pageSize={res.pageSize} total={res.total} href={(p) => `/work-orders${params({ page: p })}`} />
          </>
        )}
      </Card>
    </>
  );
}
