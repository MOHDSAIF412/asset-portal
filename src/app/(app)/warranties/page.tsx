import Link from "next/link";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { expiringWarranties } from "@/server/services/warranties";
import { Badge, Card, PageHeader, Table, td, th, inputClass, btnClass } from "@/components/ui";
import { CriticalityBadge } from "@/components/status";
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
        <form className="flex flex-wrap items-end gap-2 border-b border-line p-3">
          <select name="days" defaultValue={String(days)} className={`${inputClass} w-auto`} aria-label="Look ahead">
            {[30, 90, 180, 365].map((d) => (
              <option key={d} value={d}>Next {d} days</option>
            ))}
          </select>
          <button className={btnClass("primary")}>Apply</button>
        </form>
        {rows.length === 0 ? (
          <p className="p-4 text-sm text-muted">No warranties end in this window. Warranties are added on each asset&apos;s Warranty tab.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <th className={th}>Ends</th>
                <th className={th}>Asset</th>
                <th className={th}>Provider</th>
                <th className={th}>Reference</th>
                <th className={th}>Location</th>
                <th className={th}>Criticality</th>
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
                      <Link href={`/assets/${r.assetId}?tab=warranty`} className="font-mono text-xs text-brand-600 hover:underline">{r.assetCode}</Link>
                      <div className="font-medium">{r.name}</div>
                    </td>
                    <td className={td}>{r.provider}</td>
                    <td className={td}>{r.reference ?? "—"}</td>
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
