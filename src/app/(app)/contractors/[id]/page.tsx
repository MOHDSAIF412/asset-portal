import Link from "next/link";
import { codeAndName } from "@/lib/domain";
import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { getContractor } from "@/server/services/contractors";
import { listNodes } from "@/server/services/locations";
import { listWorkOrders } from "@/server/services/work-orders";
import { AppError } from "@/server/errors";
import { Badge, Card, DL, PageHeader } from "@/components/ui";
import { ExpiryBadge, WorkStatusBadge } from "@/components/status";
import { ContractorActiveButton, ContractorForm } from "@/components/maintenance-forms";
import { formatDate } from "@/lib/dates";

export const metadata = { title: "Contractor" };

export default async function ContractorPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor("contractors:view");
  const { id } = await params;
  const c = await getContractor(db, actor, id).catch((e) => {
    if (e instanceof AppError && e.status === 404) notFound();
    throw e;
  });
  const canEdit = actor.permissions.has("contractors:edit");
  const [nodes, work] = await Promise.all([
    canEdit ? listNodes(db, actor) : Promise.resolve([]),
    actor.permissions.has("maintenance:view") ? listWorkOrders(db, actor, { contractorId: id, status: "all", pageSize: 20 }) : Promise.resolve(null),
  ]);
  const sites = nodes.filter((n) => n.inScope).map((n) => ({ id: n.id, label: `${codeAndName(n.code, n.name)} (${n.levelName})`, depth: n.path.split("/").filter(Boolean).length - 1 }));
  return (
    <>
      <PageHeader
        crumbs={[{ href: "/contractors", label: "Contractors" }, { label: c.code }]}
        title={
          <span className="flex items-center gap-2">
            {c.name}
            {!c.active && <Badge tone="gray">Inactive</Badge>}
          </span>
        }
        subtitle={c.trades ?? undefined}
        actions={canEdit && <ContractorActiveButton id={c.id} active={c.active} name={c.name} />}
      />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          {canEdit ? (
            <ContractorForm contractor={{ ...c, siteIds: c.sites.map((s) => s.id) }} sites={sites} />
          ) : (
            <Card title="Details">
              <DL items={[["Contact", c.contactName], ["Phone", c.phone], ["Email", c.email], ["Trade licence", c.tradeLicenceNo], ["Sites", c.sites.map((s) => s.label).join("; ") || "Any site"], ["Notes", c.notes]]} />
            </Card>
          )}
        </div>
        <div className="space-y-4">
          <Card title="Compliance">
            <div className="space-y-2">
              <div><ExpiryBadge date={c.tradeLicenceExpiry} what="Trade licence" /></div>
              <div><ExpiryBadge date={c.insuranceExpiry} what="Insurance" /></div>
            </div>
          </Card>
          <Card title={`Staff (${c.staff.length})`}>
            {c.staff.length === 0 ? (
              <p className="text-sm text-muted">No users linked. Invite their staff under Users and pick this company.</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {c.staff.map((s) => (
                  <li key={s.id}>
                    {actor.permissions.has("users:view") ? <Link href={`/admin/users/${s.id}`} className="text-brand-600 hover:underline">{s.fullName}</Link> : s.fullName} <span className="text-xs text-muted">{s.userCode}{s.status !== "active" ? ` · ${s.status}` : ""}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {work && (
            <Card title="Recent work orders" actions={<Link href={`/work-orders?contractorId=${c.id}&status=all`} className="text-xs text-brand-600">All</Link>}>
              {work.rows.length === 0 ? (
                <p className="text-sm text-muted">None yet.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {work.rows.map((r) => (
                    <li key={r.wo.id} className="flex items-start justify-between gap-2">
                      <Link href={`/work-orders/${r.wo.id}`} className="hover:underline">
                        <span className="font-mono text-xs text-brand-600">{r.wo.woNumber}</span> {r.wo.title}
                        <span className="block text-xs text-muted">{r.assetCode} · {formatDate(r.wo.completedOn ?? r.wo.reportedOn)}</span>
                      </Link>
                      <WorkStatusBadge v={r.wo.status} />
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
