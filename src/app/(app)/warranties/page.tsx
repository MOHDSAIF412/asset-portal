import { db } from "@/server/db";
import { AssetCell } from "@/components/asset-cell";
import { requireActor } from "@/server/request";
import { expiringWarranties } from "@/server/services/warranties";
import { Badge, Card, PageHeader, Table, td, th } from "@/components/ui";
import { FilterBar, filterSelect } from "@/components/filter-bar";
import { Place } from "@/components/place";
import { daysBetween, formatDate, todayIso } from "@/lib/dates";

export const metadata = { title: "Warranties" };

export default async function Warranties({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const actor = await requireActor("warranty:view");
  const sp = await searchParams;
  const days = [30, 90, 180, 365].includes(Number(sp.days)) ? Number(sp.days) : 90;
  const rows = await expiringWarranties(db, actor, days);
  const today = todayIso();
  return (
    <>
      <PageHeader title="Warranties" subtitle={`Ending in the next ${days} days, and ended in the last 30 days`} />
      <Card pad={false}>
        <FilterBar>
          <select name="days" defaultValue={String(days)} className={filterSelect} aria-label="Look ahead">
            {[30, 90, 180, 365].map((d) => (
              <option key={d} value={d}>Next {d} days</option>
            ))}
          </select>
        </FilterBar>
        {rows.length === 0 ? (
          <p className="p-5 text-sm text-muted">No warranties end in this window. Warranties are added on each asset&apos;s Warranty tab.</p>
        ) : (
          <Table stack>
            <thead>
              <tr>
                <th className={th}>Ends</th>
                <th className={th}>Asset</th>
                <th className={th}>Provider</th>
                <th className={th}>Reference</th>
                <th className={th}>Location</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const d = daysBetween(today, r.endDate) ?? 0;
                return (
                  <tr key={r.id}>
                    <td className={td}>
                      <div className="tabular-nums">{formatDate(r.endDate)}</div>
                      {r.expired ? <Badge tone="red">Ended {-d} days ago</Badge> : <Badge tone={d <= 30 ? "orange" : "amber"}>in {d} days</Badge>}
                    </td>
                    <td className={td}>
                      <AssetCell href={`/assets/${r.assetId}?tab=warranty`} code={r.assetCode} name={r.name} criticality={r.criticality} />
                    </td>
                    <td className={td} data-label="Provider">{r.provider}</td>
                    <td className={td} data-label="Reference">{r.reference ?? "—"}</td>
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
