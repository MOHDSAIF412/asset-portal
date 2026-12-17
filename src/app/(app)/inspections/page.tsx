import Link from "next/link";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { dueInspections } from "@/server/services/inspections";
import { Badge, Card, PageHeader, Table, td, th, inputClass, btnClass } from "@/components/ui";
import { CriticalityBadge } from "@/components/status";
import { INSPECTION_RESULT, INSPECTION_TYPE } from "@/lib/domain";
import { daysBetween, formatDate, todayIso } from "@/lib/dates";

export const metadata = { title: "Inspections Due" };

export default async function InspectionsDue({ searchParams }: { searchParams: Promise<{ days?: string; type?: string }> }) {
  const actor = await requireActor("inspections:view");
  const sp = await searchParams;
  const days = [30, 60, 90, 180].includes(Number(sp.days)) ? Number(sp.days) : 60;
  const rows = await dueInspections(db, actor, { days, type: sp.type });
  const today = todayIso();
  const overdue = rows.filter((r) => r.overdue).length;
  return (
    <>
      <PageHeader title="Inspections Due" subtitle={`${overdue} overdue · ${rows.length - overdue} due in the next ${days} days`} />
      <Card pad={false}>
        <form className="flex flex-wrap items-end gap-2 border-b border-line p-3">
          <select name="type" defaultValue={sp.type ?? ""} className={`${inputClass} w-auto`} aria-label="Inspection type">
            <option value="">All types</option>
            {Object.entries(INSPECTION_TYPE).map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </select>
          <select name="days" defaultValue={String(days)} className={`${inputClass} w-auto`} aria-label="Look ahead">
            {[30, 60, 90, 180].map((d) => (
              <option key={d} value={d}>Next {d} days</option>
            ))}
          </select>
          <button className={btnClass("primary")}>Apply</button>
        </form>
        {rows.length === 0 ? (
          <p className="p-4 text-sm text-muted">Nothing due. Inspections appear here once one has been recorded with a next due date.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <th className={th}>Due</th>
                <th className={th}>Asset</th>
                <th className={th}>Type</th>
                <th className={th}>Last result</th>
                <th className={th}>Location</th>
                <th className={th}>Criticality</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const d = daysBetween(today, r.nextDueOn!) ?? 0;
                return (
                  <tr key={r.id}>
                    <td className={td}>
                      <div className="tabular-nums">{formatDate(r.nextDueOn)}</div>
                      {r.overdue ? <Badge tone="red">{-d} days overdue</Badge> : <span className="text-xs text-muted">in {d} days</span>}
                    </td>
                    <td className={td}>
                      <Link href={`/assets/${r.assetId}?tab=inspections`} className="font-mono text-xs text-brand-600 hover:underline">{r.assetCode}</Link>
                      <div className="font-medium">{r.name}</div>
                    </td>
                    <td className={td}>{INSPECTION_TYPE[r.inspectionType]}</td>
                    <td className={td}>
                      {INSPECTION_RESULT[r.result]} <span className="text-xs text-muted">{formatDate(r.inspectedOn)}{r.company ? ` · ${r.company}` : ""}</span>
                    </td>
                    <td className={`${td} max-w-64 text-xs text-muted`}>{r.locationLabel.split(" › ").slice(2).join(" › ") || r.locationLabel}</td>
                    <td className={td}><CriticalityBadge v={r.criticality} /></td>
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
