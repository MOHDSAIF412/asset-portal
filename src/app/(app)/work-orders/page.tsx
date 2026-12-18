import Link from "next/link";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { listWorkOrders, maintenanceStats, parseWoQuery } from "@/server/services/work-orders";
import { ensurePpmGenerated } from "@/server/services/ppm";
import { contractorOptions } from "@/server/services/contractors";
import { Badge, Card, EmptyState, LinkButton, PageHeader, Pagination, Table, td, th, inputClass, btnClass, cx } from "@/components/ui";
import { PriorityBadge, WorkStatusBadge, workTypeLabel } from "@/components/status";
import { WORK_PRIORITY, WORK_STATUS, WORK_TYPE } from "@/lib/domain";
import { formatDate } from "@/lib/dates";

export const metadata = { title: "Work Orders" };
type SP = Record<string, string | string[] | undefined>;

const shortLoc = (l: string) => {
  const parts = l.split(" › ");
  const rest = parts.length > 3 ? parts.slice(2) : parts;
  return rest.length > 3 ? `${rest[0]} › … › ${rest.slice(-2).join(" › ")}` : rest.join(" › ");
};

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
  const chip = (label: string, n: number, over: Record<string, string | undefined>, tone: string) => (
    <Link href={`/work-orders${params({ ...Object.fromEntries(Object.keys(over).map((k) => [k, undefined])), mine: undefined, overdue: undefined, status: "active", ...over, page: 1 })}`} className={cx("rounded-lg border border-line bg-white px-3 py-2 hover:border-brand-500", tone)}>
      <p className="text-xs text-muted">{label}</p>
      <p className="text-xl font-semibold tabular-nums">{n}</p>
    </Link>
  );
  const sel = (name: string, label: string, opts: [string, string][], value?: string) => (
    <select name={name} defaultValue={value ?? ""} aria-label={label} className={`${inputClass} w-auto`}>
      <option value="">{label}: all</option>
      {opts.map(([k, l]) => (
        <option key={k} value={k}>{l}</option>
      ))}
    </select>
  );
  return (
    <>
      <PageHeader
        title="Work Orders"
        subtitle={actor.contractorId ? "Work given to your company" : "Reactive, corrective and planned work across your sites"}
        actions={actor.permissions.has("maintenance:create") && !actor.contractorId && <LinkButton variant="primary" href="/work-orders/new">Raise work order</LinkButton>}
      />
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {chip("Open", stats.open, {}, "")}
        {chip("Overdue", stats.overdue, { overdue: "1" }, stats.overdue ? "text-red-700" : "")}
        {chip("Awaiting verification", stats.awaiting, { status: "completed" }, "")}
        {chip("Assigned to me", stats.mine, { mine: "1" }, "")}
      </div>
      <Card pad={false}>
        <form className="flex flex-wrap items-end gap-2 border-b border-line p-3">
          <input name="q" defaultValue={q.q} placeholder="WO no., title, asset…" className={`${inputClass} w-56`} aria-label="Search" />
          <select name="status" defaultValue={q.status} aria-label="Status" className={`${inputClass} w-auto`}>
            <option value="active">Open, in progress, on hold</option>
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
          <button className={btnClass("primary")}>Apply</button>
          {(q.q || q.workType || q.priority || q.contractorId || q.mine || q.overdue || q.status !== "active") && <Link href="/work-orders" className="px-2 py-1.5 text-sm text-muted hover:text-ink">Clear</Link>}
        </form>
        {res.rows.length === 0 ? (
          <EmptyState title={q.status === "active" && !q.q ? "No open work orders" : "Nothing matches"}>
            {q.status === "active" && !q.q ? "Raise one from here or from an asset's Maintenance tab. PPM schedules raise their own." : "Try another filter."}
          </EmptyState>
        ) : (
          <>
            <ul className="divide-y divide-line md:hidden">
              {res.rows.map((r) => (
                <li key={r.wo.id}>
                  <Link href={`/work-orders/${r.wo.id}`} className="block px-3 py-3 hover:bg-slate-50">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs text-brand-600">{r.wo.woNumber}</span>
                      <WorkStatusBadge v={r.wo.status} />
                    </div>
                    <p className="mt-1 font-medium">{r.wo.title}</p>
                    <p className="text-xs text-muted">{r.assetCode} · {r.assetName}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                      <PriorityBadge v={r.wo.priority} />
                      {r.wo.dueBy && <span className={r.overdue ? "font-medium text-red-700" : "text-muted"}>Due {formatDate(r.wo.dueBy)}</span>}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="hidden md:block">
              <Table>
                <thead>
                  <tr>
                    <th className={th}>WO</th>
                    <th className={th}>Job</th>
                    <th className={th}>Asset</th>
                    <th className={th}>Priority</th>
                    <th className={th}>Status</th>
                    <th className={th}>Due</th>
                    <th className={th}>Who</th>
                  </tr>
                </thead>
                <tbody>
                  {res.rows.map((r) => (
                    <tr key={r.wo.id} className="hover:bg-slate-50">
                      <td className={td}>
                        <Link href={`/work-orders/${r.wo.id}`} className="font-mono text-xs text-brand-600 hover:underline">{r.wo.woNumber}</Link>
                        {r.wo.ppmScheduleId && <div><Badge tone="blue">PPM</Badge></div>}
                      </td>
                      <td className={td}>
                        <Link href={`/work-orders/${r.wo.id}`} className="font-medium hover:underline">{r.wo.title}</Link>
                        <div className="text-xs text-muted">{workTypeLabel(r.wo.workType)}</div>
                      </td>
                      <td className={td}>
                        <span className="font-mono text-xs">{r.assetCode}</span>
                        <div className="max-w-64 truncate text-xs text-muted" title={r.locationLabel}>{r.assetName} · {shortLoc(r.locationLabel)}</div>
                      </td>
                      <td className={td}><PriorityBadge v={r.wo.priority} /></td>
                      <td className={td}><WorkStatusBadge v={r.wo.status} /></td>
                      <td className={`${td} whitespace-nowrap tabular-nums`}>
                        {r.wo.status === "closed" ? <span className="text-muted">Done {formatDate(r.wo.completedOn)}</span> : r.wo.dueBy ? <span className={r.overdue ? "font-medium text-red-700" : ""}>{formatDate(r.wo.dueBy)}{r.overdue && " · overdue"}</span> : "—"}
                      </td>
                      <td className={`${td} text-xs`}>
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
