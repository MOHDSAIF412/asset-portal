import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { assigneeOptions, getWorkOrder } from "@/server/services/work-orders";
import { contractorOptions } from "@/server/services/contractors";
import { ACCEPT_ATTR } from "@/server/services/documents";
import { partOptions } from "@/server/services/stock";
import { AppError } from "@/server/errors";
import { Alert, Badge, Card, DL, PageHeader, Stat, StatStrip } from "@/components/ui";
import { CriticalityBadge, OpStatus, PriorityBadge, WorkStatusBadge, workTypeLabel } from "@/components/status";
import { AssignDialog, CancelButton, CompleteForm, HoldButton, NoteForm, RejectButton, StartButton, VerifyForm, WorkOrderUpload } from "@/components/maintenance-forms";
import { ReturnPartDialog, TakePartDialog } from "@/components/stock-forms";
import { DOCUMENT_KIND, WORK_STATUS, label, quantity } from "@/lib/domain";
import { formatDate, todayIso } from "@/lib/dates";

export const metadata = { title: "Work order" };

const dt = (d: Date) => d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dubai" });
const money = (v: number | null | undefined, cur: string) => (v == null ? null : `${cur} ${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
/** Only the rows that were filled in, so a short job reads as a short record. */
const recorded = (items: [string, React.ReactNode][]) => items.filter(([, v]) => v != null && v !== "");
const num = (v: number | null | undefined, unit: string) => (v == null ? null : `${v.toLocaleString("en-US")} ${unit}`);
const UPDATE_LABEL: Record<string, string> = { created: "Raised", status: "Status", assigned: "Assigned", note: "Note", part: "Parts", correction: "Correction" };

export default async function WorkOrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ raised?: string }> }) {
  const actor = await requireActor("maintenance:view");
  const { id } = await params;
  const sp = await searchParams;
  const d = await getWorkOrder(db, actor, id).catch((e) => {
    if (e instanceof AppError && e.status === 404) notFound();
    throw e;
  });
  const { wo, asset, actions } = d;
  const today = todayIso();
  const [contractors, people] = actions.assign ? await Promise.all([contractorOptions(db, actor), assigneeOptions(db, actor, asset.id)]) : [[], []];
  const stock = actions.useParts ? await partOptions(db, actor, asset.id) : [];
  const seesStock = actor.permissions.has("stock:view");
  const closed = wo.status === "closed" || wo.status === "cancelled";
  const photos = d.documents.filter((x) => x.contentType.startsWith("image/"));
  const files = d.documents.filter((x) => !x.contentType.startsWith("image/"));
  return (
    <>
      <PageHeader
        crumbs={[{ href: "/work-orders", label: "Work orders" }, { label: wo.woNumber }]}
        title={
          <span className="flex flex-wrap items-center gap-2">
            {wo.title}
            {wo.isHistorical && <Badge tone="gray">Entered after the fact</Badge>}
          </span>
        }
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono">{wo.woNumber}</span>
            {wo.externalRef && <span>· {wo.externalRef}</span>}
            <span>· {workTypeLabel(wo.workType)}</span>
          </span>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            {actions.assign && <AssignDialog id={wo.id} contractors={contractors} people={people} contractorId={wo.contractorId} assigneeId={wo.assigneeId} canChangeContractor={actions.changeContractor} />}
            {actions.hold && wo.status === "in_progress" && <HoldButton id={wo.id} />}
            {actions.cancel && <CancelButton id={wo.id} />}
          </div>
        }
      />
      {sp.raised && <div className="mb-4"><Alert tone="green">Work order {wo.woNumber} raised.</Alert></div>}
      {wo.status === "on_hold" && wo.holdReason && <div className="mb-4"><Alert tone="amber">On hold: {wo.holdReason}</Alert></div>}
      {wo.status === "cancelled" && <div className="mb-4"><Alert tone="amber">Cancelled: {wo.cancelledReason}</Alert></div>}
      {d.overdue && <div className="mb-4"><Alert>Overdue: was due {formatDate(wo.dueBy)}.</Alert></div>}

      <StatStrip>
        {(
          [
            ["Status", <WorkStatusBadge key="s" v={wo.status} />],
            ["Priority", <PriorityBadge key="p" v={wo.priority} />],
            ["Due", <span key="d" className={`text-sm font-semibold ${d.overdue ? "text-red-700" : ""}`}>{wo.dueBy ? formatDate(wo.dueBy) : "—"}</span>],
            ["Who", <span key="w" className="text-sm">{d.contractor?.name ?? "In-house"}{d.names.assignee ? ` · ${d.names.assignee}` : ""}</span>],
          ] as const
        ).map(([k, v]) => (
          <Stat key={k} label={k} value={v} small />
        ))}
      </StatStrip>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          {(actions.start || actions.complete || actions.verify || actions.reject || actions.verifyBlockedOwn) && (
            <Card title="Next step">
              {wo.status === "open" && actions.start && (
                <div className="flex flex-wrap items-center gap-3">
                  <StartButton id={wo.id} />
                  <span className="text-sm text-muted">Records today as the attendance date. You can also complete it directly below.</span>
                </div>
              )}
              {wo.status === "on_hold" && actions.start && <StartButton id={wo.id} label="Resume work" />}
              {actions.complete && (
                <details className="mt-3 group" open={wo.status === "in_progress"}>
                  <summary className="cursor-pointer text-sm font-medium text-brand-700">Complete this work order</summary>
                  <div className="mt-3">
                    <CompleteForm id={wo.id} today={today} needsRootCause={wo.workType === "breakdown" || wo.workType === "emergency"} defaults={{ attendedOn: wo.attendedOn, technician: wo.technician ?? d.names.assignee }} />
                  </div>
                </details>
              )}
              {wo.status === "completed" && (
                <div className="space-y-3">
                  <p className="text-sm">Completed by <strong>{d.names.completedBy}</strong> on {formatDate(wo.completedOn)}. It becomes part of the asset&apos;s service history once verified.</p>
                  {actions.verify && <VerifyForm id={wo.id} />}
                  {actions.verifyBlockedOwn && <Alert tone="amber">You completed this, so someone else verifies it. An administrator can change that in Maintenance rules.</Alert>}
                  {actions.reject && <RejectButton id={wo.id} />}
                  {!actions.verify && !actions.reject && <p className="text-sm text-muted">Waiting for the client&apos;s facilities team to verify.</p>}
                </div>
              )}
            </Card>
          )}

          <Card title="Job">
            <DL
              cols={2}
              items={[
                ["Problem reported", wo.problem ? <span className="whitespace-pre-wrap">{wo.problem}</span> : null],
                ["Reported", `${formatDate(wo.reportedOn)}${wo.reportedBy ? ` by ${wo.reportedBy}` : ""}`],
                ["Raised by", d.names.raisedBy],
                ["Scheduled for", wo.scheduledFor ? formatDate(wo.scheduledFor) : null],
                ...(d.schedule ? ([["PPM schedule", `${d.schedule.title} (${d.schedule.frequency})`]] as [string, string][]) : []),
                ...(d.schedule?.tasks && d.schedule.tasks.trim() !== wo.problem?.trim() ? ([["Tasks", <span key="t" className="whitespace-pre-wrap">{d.schedule.tasks}</span>]] as [string, React.ReactNode][]) : []),
              ]}
            />
          </Card>

          {(d.parts.length > 0 || actions.useParts) && (
            <Card title="Parts from stock" actions={actions.useParts && stock.length > 0 && <TakePartDialog workOrderId={wo.id} parts={stock} />}>
              {d.parts.length === 0 ? (
                <p className="text-sm text-muted">{stock.length ? "None taken yet." : "Nothing is in stock at the moment."}</p>
              ) : (
                <ul className="-my-2 divide-y divide-line text-sm">
                  {d.parts.map((p) => (
                    <li key={p.partId} className="flex min-h-12 flex-wrap items-center gap-x-4 gap-y-1 py-2">
                      <span className="min-w-0 flex-1">
                        {seesStock ? <Link href={`/spare-parts/${p.partId}`} className="font-medium hover:text-brand-600">{p.name}</Link> : <span className="font-medium">{p.name}</span>}
                        <span className="block font-mono text-[13px] text-muted">{p.code}</span>
                      </span>
                      <span className="font-semibold tabular-nums">{quantity(p.used, p.unit)}</span>
                      {actions.returnParts && <ReturnPartDialog workOrderId={wo.id} part={p} />}
                    </li>
                  ))}
                </ul>
              )}
              {wo.status === "cancelled" && d.parts.length > 0 && actions.returnParts && <p className="mt-3 text-sm text-muted">This job was cancelled. Return anything that was not fitted.</p>}
            </Card>
          )}

          {(wo.completedOn || wo.workPerformed) && (
            <Card title="Service record">
              <DL
                cols={2}
                items={recorded([
                  ["Attended", wo.attendedOn ? formatDate(wo.attendedOn) : null],
                  ["Completed", wo.completedOn ? `${formatDate(wo.completedOn)}${d.names.completedBy ? ` by ${d.names.completedBy}` : ""}` : null],
                  ["Technician", wo.technician],
                  ["Work performed", wo.workPerformed ? <span key="wp" className="whitespace-pre-wrap">{wo.workPerformed}</span> : null],
                  ["Root cause", wo.rootCause],
                  ["Action taken", wo.actionTaken],
                  ["Parts replaced", wo.partsReplaced],
                  ["Materials", wo.materials],
                  ["Labour", num(wo.labourHours, "hours")],
                  ["Downtime", num(wo.downtimeHours, "hours")],
                  ["Labour cost", money(wo.labourCost, wo.currency)],
                  ["Parts and materials", money(wo.partsCost, wo.currency)],
                  ["Contractor invoice", money(wo.contractorCost, wo.currency)],
                  ["Total cost", wo.totalCost ? <strong key="tc">{money(wo.totalCost, wo.currency)}</strong> : null],
                  ["Recommendations", wo.recommendations],
                  ["Next service", wo.nextServiceOn ? formatDate(wo.nextServiceOn) : null],
                  ["Verified", wo.verifiedAt ? `${dt(wo.verifiedAt)} by ${d.names.verifiedBy}${wo.verificationNotes ? `. ${wo.verificationNotes}` : ""}` : null],
                ])}
              />
            </Card>
          )}

          <Card title="Photos and files">
            {d.documents.length === 0 && <p className="mb-4 text-sm text-muted">No photos or reports yet.</p>}
            {photos.length > 0 && (
              <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {photos.map((p) => (
                  <a key={p.id} href={`/api/documents/${p.id}`} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-md border border-line">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/documents/${p.id}`} alt={p.title} className="aspect-square w-full object-cover" />
                    <span className="block truncate px-2 py-1 text-xs">{label(DOCUMENT_KIND, p.kind)}</span>
                  </a>
                ))}
              </div>
            )}
            {files.length > 0 && (
              <ul className="mb-3 space-y-1 text-sm">
                {files.map((f) => (
                  <li key={f.id}>
                    <a href={`/api/documents/${f.id}`} className="text-brand-600 hover:underline">{f.title}</a> <span className="text-xs text-muted">{label(DOCUMENT_KIND, f.kind)}</span>
                  </li>
                ))}
              </ul>
            )}
            {actions.upload && !closed && <WorkOrderUpload id={wo.id} assetId={asset.id} accept={ACCEPT_ATTR} />}
          </Card>
        </div>

        <div className="space-y-4">
          <Card title="Asset">
            <Link href={`/assets/${asset.id}`} className="group block">
              <span className="block font-semibold group-hover:text-brand-600">{asset.name}</span>
              <span className="block font-mono text-[13px] text-brand-600">{asset.assetCode}</span>
            </Link>
            <p className="mt-1 text-[13px] text-muted">{asset.locationLabel}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <OpStatus v={asset.operationalStatus} />
              <CriticalityBadge v={asset.criticality} />
            </div>
            {d.contractor?.phone && <p className="mt-2 text-sm">Contractor phone: <a href={`tel:${d.contractor.phone}`} className="text-brand-600">{d.contractor.phone}</a></p>}
          </Card>
          <Card title="Activity">
            <ol className="space-y-3 text-sm">
              {d.updates.map((u) => (
                <li key={u.id} className="border-l-2 border-line pl-3">
                  <p className="text-xs text-muted">{dt(u.at)} · {u.byName}</p>
                  <p>
                    <span className="font-medium">{u.kind === "status" && u.toStatus ? WORK_STATUS[u.toStatus] : UPDATE_LABEL[u.kind] ?? u.kind}</span>
                    {u.note && <span className={u.kind === "correction" ? "text-orange-800" : "text-muted"}> · {u.note}</span>}
                  </p>
                </li>
              ))}
            </ol>
            {actions.note && (closed ? actor.permissions.has("maintenance:approve") : true) && (
              <div className="mt-4 border-t border-line pt-3">
                <NoteForm id={wo.id} correction={closed} />
              </div>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
