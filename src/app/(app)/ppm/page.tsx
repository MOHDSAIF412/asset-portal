import Link from "next/link";
import { db } from "@/server/db";
import { AssetCell } from "@/components/asset-cell";
import { requireActor } from "@/server/request";
import { ensurePpmGenerated, listSchedules, ppmStats, scheduleListSchema } from "@/server/services/ppm";
import { Badge, btnClass, Card, EmptyState, inputBase, PageHeader, Stat, StatStrip, Table, td, th } from "@/components/ui";
import { CriticalityBadge, WorkStatusBadge, workTypeLabel } from "@/components/status";
import { daysBetween, formatDate, todayIso } from "@/lib/dates";

export const metadata = { title: "PPM Schedules" };

const pct = (x: number | null) => (x == null ? "–" : `${Math.round(x * 100)}%`);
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
      <PageHeader title="PPM schedules" subtitle="Work orders are raised automatically before each due date." />
      <StatStrip>
        {(
          [
            ["Active schedules", stats.active, ""],
            ["Overdue", stats.overdue, stats.overdue ? "alert" : ""],
            ["Due in 30 days", stats.due30, ""],
            ["Completed, last 12 months", `${pct(stats.compliance)}`, ""],
          ] as const
        ).map(([k, v, tone]) => (
          <Stat key={k} label={k} value={v} alert={tone === "alert"} note={k.startsWith("Completed") && stats.due12 ? `${stats.done12} of ${stats.due12} visits, ${pct(stats.onTimeRate)} on time` : k.startsWith("Completed") && !stats.due12 ? "No PPM due yet" : undefined} />
        ))}
      </StatStrip>
      <Card pad={false}>
        <form className="flex flex-wrap items-end gap-2 border-b border-line p-4">
          <select name="due" defaultValue={q.due} className={`${inputBase} w-auto`} aria-label="Show">
            {WINDOWS.map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </select>
          <input name="q" defaultValue={q.q} placeholder="Asset or schedule" className={`${inputBase} w-56`} aria-label="Search" />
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
                <th className={th}>Criticality</th>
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
                    <td className={`${td} min-w-44`}>
                      <div className="font-medium">{r.s.title}</div>
                      <div className="text-[13px] text-muted">{r.s.frequency} · {workTypeLabel(r.s.workType)}</div>
                      {!r.s.active && r.s.pausedReason && <div className="text-xs text-amber-800">{r.s.pausedReason}</div>}
                    </td>
                    <td className={td}>
                      <AssetCell href={`/assets/${r.s.assetId}?tab=maintenance`} code={r.assetCode} name={r.assetName} />
                    </td>
                    <td className={td}>
                      <CriticalityBadge v={r.criticality} />
                    </td>
                    <td className={td}>{r.contractorName ?? "In-house"}</td>
                    <td className={td}>
                      {r.openWorkOrder ? (
                        <Link href={`/work-orders/${r.openWorkOrder.id}`} className="inline-flex items-center gap-2 text-sm text-brand-600 hover:underline">
                          <span className="whitespace-nowrap font-mono text-[13px]">{r.openWorkOrder.woNumber}</span>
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
