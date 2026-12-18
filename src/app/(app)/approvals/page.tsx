import Link from "next/link";
import { redirect } from "next/navigation";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { approvalInbox, canSeeApprovals } from "@/server/services/approvals";
import { Badge, Card, EmptyState, PageHeader, Table, td, th } from "@/components/ui";
import { workTypeLabel } from "@/components/status";
import { ApproveEventButton } from "@/components/asset-actions";
import { DISPOSAL_METHOD, DISPOSAL_REASON, LIFECYCLE_EVENT, label } from "@/lib/domain";
import { ApprovePlanButton } from "@/components/finance-forms";
import { PlanPriorityBadge, PlanStatusBadge } from "@/components/status";
import { formatDate } from "@/lib/dates";

export const metadata = { title: "Approvals" };
const money = (v: number | null, cur: string) => (v ? `${cur} ${v.toLocaleString("en-US", { minimumFractionDigits: 2 })}` : "—");

export default async function ApprovalsPage() {
  const actor = await requireActor();
  if (!canSeeApprovals(actor)) redirect("/forbidden");
  const box = await approvalInbox(db, actor);
  return (
    <>
      <PageHeader title="Approvals" subtitle="Completed work waiting for verification, replacement plans, disposals, and lifecycle events that need a second person's approval." />
      <div className="space-y-4">
        {actor.permissions.has("maintenance:approve") && (
          <Card title={`Work orders to verify (${box.workOrders.length})`} pad={false}>
            {box.workOrders.length === 0 ? (
              <EmptyState title="Nothing waiting">Completed work orders appear here until someone verifies them.</EmptyState>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <th className={th}>WO</th>
                    <th className={th}>Job</th>
                    <th className={th}>Asset</th>
                    <th className={th}>Completed</th>
                    <th className={th}>Cost</th>
                    <th className={th}></th>
                  </tr>
                </thead>
                <tbody>
                  {box.workOrders.map((w) => (
                    <tr key={w.wo.id}>
                      <td className={td}><Link href={`/work-orders/${w.wo.id}`} className="font-mono text-xs text-brand-600 hover:underline">{w.wo.woNumber}</Link></td>
                      <td className={td}>
                        <div className="font-medium">{w.wo.title}</div>
                        <div className="text-xs text-muted">{workTypeLabel(w.wo.workType)}</div>
                      </td>
                      <td className={td}>
                        <span className="font-mono text-xs">{w.assetCode}</span>
                        <div className="text-xs text-muted">{w.assetName}</div>
                      </td>
                      <td className={`${td} text-sm`}>{formatDate(w.wo.completedOn)}<div className="text-xs text-muted">{w.completedByName}</div></td>
                      <td className={`${td} tabular-nums`}>{money(w.wo.totalCost, w.wo.currency)}</td>
                      <td className={td}>{w.own ? <Badge tone="gray">You completed it</Badge> : <Link href={`/work-orders/${w.wo.id}`} className="text-sm font-medium text-brand-600 hover:underline">Review</Link>}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        )}
        {actor.permissions.has("lifecycle:approve") && (
          <Card title={`Lifecycle events to approve (${box.events.length})`} pad={false}>
            {box.events.length === 0 ? (
              <EmptyState title="Nothing waiting">Disposal, replacement and permanent decommissioning need a second person&apos;s approval.</EmptyState>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <th className={th}>Event</th>
                    <th className={th}>Asset</th>
                    <th className={th}>Recorded</th>
                    <th className={th}></th>
                  </tr>
                </thead>
                <tbody>
                  {box.events.map((e) => (
                    <tr key={e.e.id}>
                      <td className={td}>
                        <div className="font-medium">{label(LIFECYCLE_EVENT, e.e.eventType)}</div>
                        <div className="text-xs text-muted">{e.e.description}</div>
                      </td>
                      <td className={td}>
                        <Link href={`/assets/${e.e.assetId}?tab=lifecycle`} className="font-mono text-xs text-brand-600 hover:underline">{e.assetCode}</Link>
                        <div className="text-xs text-muted">{e.assetName}</div>
                      </td>
                      <td className={`${td} text-sm`}>{formatDate(e.e.eventDate)}<div className="text-xs text-muted">{e.recordedByName}</div></td>
                      <td className={td}>{e.own ? <Badge tone="gray">You recorded it</Badge> : <ApproveEventButton eventId={e.e.id} assetId={e.e.assetId} />}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        )}
        {actor.permissions.has("replacement:approve") && (
          <Card title={`Replacement plans to approve (${box.plans.length})`} pad={false}>
            {box.plans.length === 0 ? (
              <EmptyState title="Nothing waiting">Proposed and deferred replacement plans appear here.</EmptyState>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <th className={th}>Year</th>
                    <th className={th}>Asset</th>
                    <th className={th}>Why</th>
                    <th className={th}>Estimate</th>
                    <th className={th}></th>
                  </tr>
                </thead>
                <tbody>
                  {box.plans.map((x) => (
                    <tr key={x.p.id}>
                      <td className={`${td} tabular-nums`}>
                        {x.p.plannedYear}
                        <div className="mt-1 flex gap-1"><PlanStatusBadge v={x.p.status} /><PlanPriorityBadge v={x.p.priority} /></div>
                      </td>
                      <td className={td}>
                        <Link href={`/assets/${x.p.assetId}?tab=finance`} className="font-mono text-xs text-brand-600 hover:underline">{x.assetCode}</Link>
                        <div className="text-xs text-muted">{x.assetName}</div>
                      </td>
                      <td className={`${td} text-sm`}>{x.p.justification}<div className="text-xs text-muted">{x.byName}</div></td>
                      <td className={`${td} tabular-nums`}>{money(x.p.estimatedCost, x.p.currency)}</td>
                      <td className={td}>{x.own ? <Badge tone="gray">You proposed it</Badge> : <ApprovePlanButton id={x.p.id} assetId={x.p.assetId} />}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        )}
        {actor.permissions.has("disposal:approve") && (
          <Card title={`Disposals to approve (${box.disposals.length})`} pad={false}>
            {box.disposals.length === 0 ? (
              <EmptyState title="Nothing waiting">Disposal requests appear here until someone approves or rejects them.</EmptyState>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <th className={th}>Asset</th>
                    <th className={th}>Reason and method</th>
                    <th className={th}>Requested</th>
                    <th className={th}></th>
                  </tr>
                </thead>
                <tbody>
                  {box.disposals.map((x) => (
                    <tr key={x.d.id}>
                      <td className={td}>
                        <span className="font-mono text-xs">{x.assetCode}</span>
                        <div className="text-xs text-muted">{x.assetName}</div>
                      </td>
                      <td className={`${td} text-sm`}>
                        {DISPOSAL_REASON[x.d.reason]} · {DISPOSAL_METHOD[x.d.method]}
                        <div className="text-xs text-muted">{x.d.justification}</div>
                      </td>
                      <td className={`${td} text-sm`}>{formatDate(x.d.createdAt.toISOString().slice(0, 10))}<div className="text-xs text-muted">{x.byName}</div></td>
                      <td className={td}>{x.own ? <Badge tone="gray">You requested it</Badge> : <Link href={`/disposals/${x.d.id}`} className="text-sm font-medium text-brand-600 hover:underline">Review</Link>}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        )}
      </div>
    </>
  );
}
