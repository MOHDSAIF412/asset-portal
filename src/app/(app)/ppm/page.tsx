import Link from "next/link";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { ensurePpmGenerated, listSchedules, ppmStats, scheduleListSchema } from "@/server/services/ppm";
import { Badge, Card, EmptyState, PageHeader, Table, td, th, inputClass, btnClass, cx } from "@/components/ui";
import { CriticalityBadge, WorkStatusBadge, workTypeLabel } from "@/components/status";
import { daysBetween, formatDate, todayIso } from "@/lib/dates";

export const metadata = { title: "PPM Schedules" };

const pct = (x: number | null) => (x == null ? "—" : `${Math.round(x * 100)}%`);
const WINDOWS = [
  ["overdue", "Overdue"],
  ["30", "Due in 30 days"],
  ["90", "Due in 90 days"],
  ["all", "All active"],
  ["paused", "Paused"],
] as const;

export default async function PpmPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requireActor("ppm:view");
  const sp = await searchParams;
  const q = scheduleListSchema.safeParse({ due: sp.due || undefined, q: sp.q || undefined }).data ?? scheduleListSchema.parse({});
  await db.transaction((tx) => ensurePpmGenerated(tx, actor.orgId));
  const [rows, stats] = await Promise.all([listSchedules(db, actor, q), ppmStats(db, actor)]);
  const today = todayIso();
  return (
    <>
      <PageHeader title="PPM Schedules" subtitle="Planned maintenance for maintainable assets. Work orders are raised automatically before each due date." />
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(
          [
            ["Active schedules", stats.active, ""],
            ["Overdue", stats.overdue, stats.overdue ? "text-red-700" : ""],
            ["Due in 30 days", stats.due30, ""],
            ["Completed, last 12 months", `${pct(stats.compliance)}`, ""],
          ] as const
        ).map(([k, v, tone]) => (
          <div key={k} className="rounded-lg border border-line bg-white px-3 py-2">
            <p className="text-xs text-muted">{k}</p>
            <p className={cx("text-xl font-semibold tabular-nums", tone)}>{v}</p>
            {k.startsWith("Completed") && <p className="text-xs text-muted">{stats.done12} of {stats.due12} PPM visits due · {pct(stats.onTimeRate)} on time</p>}
          </div>
        ))}
      </div>
      <Card pad={false}>
        <form className="flex flex-wrap items-end gap-2 border-b border-line p-3">
          <select name="due" defaultValue={q.due} className={`${inputClass} w-auto`} aria-label="Show">
            {WINDOWS.map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </select>
          <input name="q" defaultValue={q.q} placeholder="Asset or schedule" className={`${inputClass} w-56`} aria-label="Search" />
          <button className={btnClass("primary")}>Apply</button>
        </form>
        {rows.length === 0 ? (
          <EmptyState title="No schedules in this view">PPM schedules are added on each maintainable asset&apos;s Maintenance tab.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <th className={th}>Next due</th>
                <th className={th}>Schedule</th>
                <th className={th}>Asset</th>
                <th className={th}>Who</th>
                <th className={th}>Work order</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const d = daysBetween(today, r.s.nextDueOn) ?? 0;
                return (
                  <tr key={r.s.id}>
                    <td className={`${td} whitespace-nowrap`}>
                      <div className="tabular-nums">{formatDate(r.s.nextDueOn)}</div>
                      {!r.s.active ? <Badge tone="gray">Paused</Badge> : r.overdue ? <Badge tone="red">{-d} days overdue</Badge> : <span className="text-xs text-muted">in {d} days</span>}
                    </td>
                    <td className={td}>
                      <div className="font-medium">{r.s.title}</div>
                      <div className="text-xs text-muted">{r.s.frequency} · {workTypeLabel(r.s.workType)}</div>
                      {!r.s.active && r.s.pausedReason && <div className="text-xs text-amber-800">{r.s.pausedReason}</div>}
                    </td>
                    <td className={td}>
                      <Link href={`/assets/${r.s.assetId}?tab=maintenance`} className="font-mono text-xs text-brand-600 hover:underline">{r.assetCode}</Link>
                      <div className="text-sm">{r.assetName}</div>
                      <CriticalityBadge v={r.criticality} />
                    </td>
                    <td className={`${td} text-xs`}>{r.contractorName ?? "In-house"}</td>
                    <td className={td}>
                      {r.openWorkOrder ? (
                        <Link href={`/work-orders/${r.openWorkOrder.id}`} className="inline-flex items-center gap-2 text-sm text-brand-600 hover:underline">
                          <span className="font-mono text-xs">{r.openWorkOrder.woNumber}</span>
                          <WorkStatusBadge v={r.openWorkOrder.status} />
                        </Link>
                      ) : (
                        <span className="text-xs text-muted">Raised {r.s.leadDays} days before due</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
