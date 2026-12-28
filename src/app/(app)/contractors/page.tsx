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
        title="Contractors"
        subtitle="Companies that work on your sites. Their staff see only the work orders given to them."
        actions={
          <>
            <LinkButton variant="ghost" href={sp.all === "1" ? "/contractors" : "/contractors?all=1"}>{sp.all === "1" ? "Hide inactive" : "Show inactive"}</LinkButton>
            {actor.permissions.has("contractors:create") && <LinkButton variant="primary" href="/contractors/new">Add contractor</LinkButton>}
          </>
        }
      />
      <Card pad={false}>
        {rows.length === 0 ? (
          <EmptyState title="No contractors yet">Add the companies you give work to. Then link their staff to them under Users.</EmptyState>
        ) : (
          <Table stack>
            <thead>
              <tr>
                <th className={th}>Contractor</th>
                <th className={th}>Trades</th>
                <th className={th}>Sites</th>
                <th className={th}>Licence and insurance</th>
                <th className={th}>Open work</th>
                <th className={th}>Staff</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td className={`${td} min-w-48`}>
                    <Link href={`/contractors/${c.id}`} className="font-semibold hover:text-brand-600">{c.name}</Link>
                    <div className="font-mono text-[13px] text-muted">{c.code}</div>
                    {!c.active && <Badge tone="gray">Inactive</Badge>}
                  </td>
                  <td className={td} data-label="Trades">{c.trades ?? "—"}</td>
                  <td className={`${td} max-w-64`} data-label="Sites">{c.sites.length ? c.sites.map((s) => s.label.split(" › ").slice(-1)[0]).join(", ") : "Any site"}</td>
                  <td className={`${td} space-y-1`} data-label="Licence, insurance">
                    {c.tradeLicenceExpiry || c.insuranceExpiry ? (
                      <>
                        <div><ExpiryBadge date={c.tradeLicenceExpiry} what="Licence" /></div>
                        <div><ExpiryBadge date={c.insuranceExpiry} what="Insurance" /></div>
                      </>
                    ) : (
                      <span className="text-muted">Not recorded</span>
                    )}
                  </td>
                  <td className={td} data-label="Open work">
                    {c.openWorkOrders ? <Link href={`/work-orders?contractorId=${c.id}`} className="text-brand-600 hover:underline">{c.openWorkOrders}</Link> : 0}
                  </td>
                  <td className={td} data-label="Staff">{c.users}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
