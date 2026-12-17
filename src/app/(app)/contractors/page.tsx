import Link from "next/link";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { listContractors } from "@/server/services/contractors";
import { Badge, Card, EmptyState, LinkButton, PageHeader, Table, td, th } from "@/components/ui";
import { ExpiryBadge } from "@/components/status";

export const metadata = { title: "Contractors" };

export default async function ContractorsPage({ searchParams }: { searchParams: Promise<{ all?: string }> }) {
  const actor = await requireActor("contractors:view");
  const sp = await searchParams;
  const rows = await listContractors(db, actor, { includeInactive: sp.all === "1" });
  return (
    <>
      <PageHeader
        title="Contractors and Service Providers"
        subtitle="Companies that work on your sites. Their staff see only the work orders given to them."
        actions={actor.permissions.has("contractors:create") && <LinkButton variant="primary" href="/contractors/new">Add contractor</LinkButton>}
      />
      <Card pad={false}>
        <div className="flex justify-end border-b border-line px-3 py-2 text-sm">
          {sp.all === "1" ? <Link href="/contractors" className="text-brand-600">Hide inactive</Link> : <Link href="/contractors?all=1" className="text-brand-600">Show inactive</Link>}
        </div>
        {rows.length === 0 ? (
          <EmptyState title="No contractors yet">Add the companies you give work to. Then link their staff to them under Users.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <th className={th}>Contractor</th>
                <th className={th}>Trades</th>
                <th className={th}>Sites</th>
                <th className={th}>Compliance</th>
                <th className={th}>Open work</th>
                <th className={th}>Staff</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td className={td}>
                    <Link href={`/contractors/${c.id}`} className="font-medium text-brand-600 hover:underline">{c.name}</Link>
                    <div className="font-mono text-xs text-muted">{c.code}</div>
                    {!c.active && <Badge tone="gray">Inactive</Badge>}
                  </td>
                  <td className={`${td} text-sm`}>{c.trades ?? "—"}</td>
                  <td className={`${td} max-w-64 text-xs text-muted`}>{c.sites.length ? c.sites.map((s) => s.label.split(" › ").slice(-1)[0]).join(", ") : "Any site"}</td>
                  <td className={`${td} space-y-1`}>
                    <div><ExpiryBadge date={c.tradeLicenceExpiry} what="Licence" /></div>
                    <div><ExpiryBadge date={c.insuranceExpiry} what="Insurance" /></div>
                  </td>
                  <td className={`${td} tabular-nums`}>
                    {c.openWorkOrders ? <Link href={`/work-orders?contractorId=${c.id}`} className="text-brand-600 hover:underline">{c.openWorkOrders}</Link> : 0}
                  </td>
                  <td className={`${td} tabular-nums`}>{c.users}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
