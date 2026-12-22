import { db } from "@/server/db";
import { AssetCell } from "@/components/asset-cell";
import { requireActor } from "@/server/request";
import { disposalListSchema, disposalStats, listDisposals } from "@/server/services/disposals";
import { btnClass, Card, EmptyState, inputBase, PageHeader, Stat, StatStrip, Table, td, th } from "@/components/ui";
import { DisposalStatusBadge } from "@/components/status";
import { DISPOSAL_METHOD, DISPOSAL_REASON, DISPOSAL_STATUS } from "@/lib/domain";
import { formatDate } from "@/lib/dates";

export const metadata = { title: "Disposals" };

export default async function DisposalsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requireActor("disposal:view");
  const sp = await searchParams;
  const q = disposalListSchema.safeParse({ status: sp.status || undefined, q: sp.q || undefined }).data ?? disposalListSchema.parse({});
  const [rows, stats] = await Promise.all([listDisposals(db, actor, q), disposalStats(db, actor)]);
  return (
    <>
      <PageHeader title="Disposals" subtitle="Request a disposal from the asset's Finance tab." />
      <StatStrip>
        {(
          [
            ["Awaiting approval", stats.requested, "/disposals?status=requested"],
            ["Approved, not yet gone", stats.approved, "/disposals?status=approved"],
            ["Disposed this year", stats.disposedThisYear, "/disposals?status=completed"],
            // Shown only once something has been sold; a zero here says nothing.
            ...(stats.proceedsThisYear > 0 ? [["Sale proceeds this year", Math.round(stats.proceedsThisYear).toLocaleString("en-US"), "/disposals?status=completed"] as const] : []),
          ] as const
        ).map(([k, v, href]) => (
          <Stat key={k} label={k} value={v} href={href} />
        ))}
      </StatStrip>
      <Card pad={false}>
        <form className="flex flex-wrap items-end gap-2 border-b border-line p-4">
          <select name="status" defaultValue={q.status} className={`${inputBase} w-auto`} aria-label="Status">
            <option value="open">In progress</option>
            <option value="all">All</option>
            {Object.entries(DISPOSAL_STATUS).map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </select>
          <input name="q" defaultValue={q.q} placeholder="Asset code or name" className={`${inputBase} w-56`} aria-label="Search" />
          <button className={btnClass("primary")}>Apply</button>
        </form>
        {rows.length === 0 ? (
          <EmptyState title="No disposals in this view">Requests appear here once raised on an asset.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <th className={th}>Asset</th>
                <th className={th}>Reason and method</th>
                <th className={th}>Requested</th>
                <th className={th}>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.d.id}>
                  <td className={td}>
                    <AssetCell href={`/disposals/${r.d.id}`} code={r.assetCode} name={r.assetName} note={r.locationLabel} />
                  </td>
                  <td className={`${td} text-sm`}>
                    {DISPOSAL_REASON[r.d.reason]}
                    <div className="text-xs text-muted">{DISPOSAL_METHOD[r.d.method]}{r.d.disposedTo ? ` · ${r.d.disposedTo}` : ""}</div>
                  </td>
                  <td className={`${td} text-sm`}>
                    {formatDate(r.d.createdAt.toISOString().slice(0, 10))}
                    <div className="text-xs text-muted">{r.requestedByName}</div>
                  </td>
                  <td className={td}>
                    <DisposalStatusBadge v={r.d.status} />
                    {r.d.disposedOn && <div className="text-xs text-muted">{formatDate(r.d.disposedOn)}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
