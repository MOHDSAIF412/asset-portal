import Link from "next/link";
import { redirect } from "next/navigation";
import { db } from "@/server/db";
import { AssetCell } from "@/components/asset-cell";
import { requireActor } from "@/server/request";
import { approvalInbox, canSeeApprovals } from "@/server/services/approvals";
import { Badge, Card, EmptyState, LinkButton, PageHeader, Table, td, th } from "@/components/ui";
import { workTypeLabel } from "@/components/status";
import { ApproveEventButton } from "@/components/asset-actions";
import { DISPOSAL_METHOD, DISPOSAL_REASON, LIFECYCLE_EVENT, label } from "@/lib/domain";
import { ApprovePlanButton } from "@/components/finance-forms";
import { PlanPriorityBadge, PlanStatusBadge } from "@/components/status";
import { formatDate } from "@/lib/dates";

export const metadata = { title: "Approvals" };
/** When every item in a queue is the reader's own, say it once instead of on every row. */
const OwnNote = ({ what }: { what: string }) => <p className="border-b border-line bg-amber-50 px-5 py-2.5 text-sm text-amber-900">You {what} all of these, so someone else has to check them.</p>;
const money = (v: number | null, cur: string) => (v ? `${cur} ${v.toLocaleString("en-US", { minimumFractionDigits: 2 })}` : "—");

export default async function ApprovalsPage() {
  const actor = await requireActor();
  if (!canSeeApprovals(actor)) redirect("/forbidden");
  const box = await approvalInbox(db, actor);
  const queues = {
    workOrders: actor.permissions.has("maintenance:approve") && box.workOrders.length > 0,
    events: actor.permissions.has("lifecycle:approve") && box.events.length > 0,
    plans: actor.permissions.has("replacement:approve") && box.plans.length > 0,
    disposals: actor.permissions.has("disposal:approve") && box.disposals.length > 0,
  };
  const allOwn = { workOrders: box.workOrders.every((w) => w.own), plans: box.plans.every((x) => x.own), disposals: box.disposals.every((x) => x.own), events: box.events.every((e) => e.own) };
  const woCosts = box.workOrders.some((w) => w.wo.totalCost);
  const planCosts = box.plans.some((x) => x.p.estimatedCost);
  return (
    <>
      <PageHeader title="Approvals" subtitle="Everything that needs a second person to check it." />
      {!Object.values(queues).some(Boolean) && (
        <Card pad={false}>
          <EmptyState title="Nothing waiting for you">Completed work orders, disposals, replacement plans and permanent decommissioning appear here until a second person approves them.</EmptyState>
        </Card>
      )}
      <div className="space-y-4">
        {queues.workOrders && (
          <Card title={`Work orders to verify (${box.workOrders.length})`} pad={false}>
            {allOwn.workOrders && <OwnNote what="completed" />}
            <Table stack>
                <thead>
                  <tr>
                    <th className={th}>WO</th>
                    <th className={th}>Job</th>
                    <th className={th}>Asset</th>
                    <th className={th}>Completed</th>
                    {woCosts && <th className={th}>Cost</th>}
                    {!allOwn.workOrders && <th className={th}></th>}
                  </tr>
                </thead>
                <tbody>
                  {box.workOrders.map((w) => (
                    <tr key={w.wo.id}>
                      <td className={td}><Link href={`/work-orders/${w.wo.id}`} className="font-mono text-[13px] text-brand-600 hover:underline">{w.wo.woNumber}</Link></td>
                      <td className={td}>
                        <div className="font-medium">{w.wo.title}</div>
                        <div className="text-[13px] text-muted">{workTypeLabel(w.wo.workType)}</div>
                      </td>
                      <td className={td}>
                        <div>{w.assetName}</div>
                        <div className="font-mono text-[13px] text-muted">{w.assetCode}</div>
                      </td>
                      <td className={td} data-label="Completed">{formatDate(w.wo.completedOn)}<div className="text-[13px] text-muted">{w.completedByName}</div></td>
                      {woCosts && <td className={td} data-label="Cost">{money(w.wo.totalCost, w.wo.currency)}</td>}
                      {!allOwn.workOrders && <td className={td}>{w.own ? <Badge tone="gray">You completed it</Badge> : <LinkButton size="sm" href={`/work-orders/${w.wo.id}`}>Review</LinkButton>}</td>}
                    </tr>
                  ))}
                </tbody>
              </Table>
          </Card>
        )}
        {queues.events && (
          <Card title={`Lifecycle events to approve (${box.events.length})`} pad={false}>
            {allOwn.events && <OwnNote what="recorded" />}
            <Table stack>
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
                        <div className="text-[13px] text-muted">{e.e.description}</div>
                      </td>
                      <td className={td}>
                        <AssetCell href={`/assets/${e.e.assetId}?tab=lifecycle`} code={e.assetCode} name={e.assetName} />
                      </td>
                      <td className={td} data-label="Recorded">{formatDate(e.e.eventDate)}<div className="text-[13px] text-muted">{e.recordedByName}</div></td>
                      <td className={td}>{e.own ? <Badge tone="gray">You recorded it</Badge> : <ApproveEventButton eventId={e.e.id} assetId={e.e.assetId} />}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
          </Card>
        )}
        {queues.plans && (
          <Card title={`Replacement plans to approve (${box.plans.length})`} pad={false}>
            {allOwn.plans && <OwnNote what="proposed" />}
            <Table stack>
                <thead>
                  <tr>
                    <th className={th}>Year</th>
                    <th className={th}>Asset</th>
                    <th className={th}>Why</th>
                    {planCosts && <th className={th}>Estimate</th>}
                    {!allOwn.plans && <th className={th}></th>}
                  </tr>
                </thead>
                <tbody>
                  {box.plans.map((x) => (
                    <tr key={x.p.id}>
                      <td className={`${td} font-semibold`}>
                        {x.p.plannedYear}
                        <div className="mt-1 flex gap-1 font-normal"><PlanStatusBadge v={x.p.status} /><PlanPriorityBadge v={x.p.priority} /></div>
                      </td>
                      <td className={td}>
                        <AssetCell href={`/assets/${x.p.assetId}?tab=finance`} code={x.assetCode} name={x.assetName} />
                      </td>
                      <td className={`${td} text-sm`}>{x.p.justification}<div className="text-[13px] text-muted">{x.byName}</div></td>
                      {planCosts && <td className={td} data-label="Estimate">{money(x.p.estimatedCost, x.p.currency)}</td>}
                      {!allOwn.plans && <td className={td}>{x.own ? <Badge tone="gray">You proposed it</Badge> : <ApprovePlanButton id={x.p.id} assetId={x.p.assetId} />}</td>}
                    </tr>
                  ))}
                </tbody>
              </Table>
          </Card>
        )}
        {queues.disposals && (
          <Card title={`Disposals to approve (${box.disposals.length})`} pad={false}>
            {allOwn.disposals && <OwnNote what="requested" />}
            <Table stack>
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
                        <div>{x.assetName}</div>
                        <div className="font-mono text-[13px] text-muted">{x.assetCode}</div>
                      </td>
                      <td className={`${td} text-sm`}>
                        {DISPOSAL_REASON[x.d.reason]} · {DISPOSAL_METHOD[x.d.method]}
                        <div className="text-[13px] text-muted">{x.d.justification}</div>
                      </td>
                      <td className={td} data-label="Requested">{formatDate(x.d.createdAt.toISOString().slice(0, 10))}<div className="text-[13px] text-muted">{x.byName}</div></td>
                      <td className={td}>{x.own ? <Badge tone="gray">You requested it</Badge> : <LinkButton size="sm" href={`/disposals/${x.d.id}`}>Review</LinkButton>}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
          </Card>
        )}
      </div>
    </>
  );
}
