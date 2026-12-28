import { db } from "@/server/db";
import { AssetCell } from "@/components/asset-cell";
import { requireActor } from "@/server/request";
import { dueInspections } from "@/server/services/inspections";
import { Badge, Card, PageHeader, Table, td, th } from "@/components/ui";
import { INSPECTION_RESULT, INSPECTION_TYPE } from "@/lib/domain";
import { FilterBar, filterSelect } from "@/components/filter-bar";
import { Place } from "@/components/place";
import { daysBetween, formatDate, todayIso } from "@/lib/dates";

export const metadata = { title: "Inspections" };

export default async function InspectionsDue({ searchParams }: { searchParams: Promise<{ days?: string; type?: string }> }) {
  const actor = await requireActor("inspections:view");
  const sp = await searchParams;
  const days = [30, 60, 90, 180].includes(Number(sp.days)) ? Number(sp.days) : 60;
  const rows = await dueInspections(db, actor, { days, type: sp.type });
  const today = todayIso();
  const overdue = rows.filter((r) => r.overdue).length;
  return (
    <>
      <PageHeader title="Inspections" subtitle={`${overdue} overdue · ${rows.length - overdue} due in the next ${days} days`} />
      <Card pad={false}>
        <FilterBar>
          <select name="type" defaultValue={sp.type ?? ""} className={filterSelect} aria-label="Inspection type">
            <option value="">All types</option>
            {Object.entries(INSPECTION_TYPE).map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </select>
          <select name="days" defaultValue={String(days)} className={filterSelect} aria-label="Look ahead">
            {[30, 60, 90, 180].map((d) => (
              <option key={d} value={d}>Next {d} days</option>
            ))}
          </select>
        </FilterBar>
        {rows.length === 0 ? (
          <p className="p-5 text-sm text-muted">Nothing due. Inspections appear here once one has been recorded with a next due date.</p>
        ) : (
          <Table stack>
            <thead>
              <tr>
                <th className={th}>Due</th>
                <th className={th}>Asset</th>
                <th className={th}>Type</th>
                <th className={th}>Last result</th>
                <th className={th}>Location</th>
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
                      <AssetCell href={`/assets/${r.assetId}?tab=inspections`} code={r.assetCode} name={r.name} criticality={r.criticality} />
                    </td>
                    <td className={`${td} whitespace-nowrap`} data-label="Type">{INSPECTION_TYPE[r.inspectionType]}</td>
                    <td className={`${td} min-w-32`} data-label="Last result">
                      <span className={r.result === "fail" ? "font-semibold text-red-700" : undefined}>{INSPECTION_RESULT[r.result]}</span>
                      <div className="text-[13px] text-muted">{formatDate(r.inspectedOn)}{r.company ? `, ${r.company}` : ""}</div>
                    </td>
                    <td className={`${td} max-w-60`}><Place label={r.locationLabel} /></td>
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
