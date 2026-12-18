import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { getDisposal } from "@/server/services/disposals";
import { ACCEPT_ATTR } from "@/server/services/documents";
import { AppError } from "@/server/errors";
import { Alert, Card, DL, PageHeader } from "@/components/ui";
import { DisposalStatusBadge, OpStatus, StageBadge, WorkStatusBadge } from "@/components/status";
import {
  ApproveDisposalButton,
  CancelDisposalButton,
  CompleteDisposalForm,
  DisposalUpload,
  RejectDisposalButton,
} from "@/components/finance-forms";
import { DISPOSAL_METHOD, DISPOSAL_REASON, DOCUMENT_KIND, FINANCIAL_ENTRY_TYPE } from "@/lib/domain";
import { formatDate, todayIso } from "@/lib/dates";

export const metadata = { title: "Disposal" };

const dt = (d: Date | null) => (d ? formatDate(d.toISOString().slice(0, 10)) : "—");

export default async function DisposalPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ requested?: string }> }) {
  const actor = await requireActor("disposal:view");
  const { id } = await params;
  const sp = await searchParams;
  const r = await getDisposal(db, actor, id).catch((e) => {
    if (e instanceof AppError && e.status === 404) notFound();
    throw e;
  });
  const { d, asset: a, names, actions } = r;
  const money = (n: string | number | null) => (n === null || n === undefined ? "—" : `${d.currency} ${Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 })}`);
  return (
    <>
      <PageHeader
        title={`Disposal of ${a.assetCode}`}
        crumbs={[{ href: "/disposals", label: "Disposals" }, { label: a.assetCode }]}
        subtitle={a.name}
        actions={<DisposalStatusBadge v={d.status} />}
      />
      <div className="space-y-4">
        {sp.requested && <Alert tone="green">Disposal requested. Someone with approval rights has been notified; you cannot approve your own request.</Alert>}
        {d.status === "approved" && <Alert tone="amber">Approved and decommissioned. Record the disposal once the asset has physically left; that is when it becomes Disposed.</Alert>}
        {d.status === "completed" && <Alert tone="blue">Disposed on {formatDate(d.disposedOn!)}. This record is now locked.</Alert>}
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <Card title="Request">
              <DL
                items={[
                  ["Reason", DISPOSAL_REASON[d.reason]],
                  ["Method", DISPOSAL_METHOD[d.method]],
                  ["Proposed date", d.proposedDate ? formatDate(d.proposedDate) : "—"],
                  ["Estimated proceeds", money(d.estimatedProceeds)],
                  ["Estimated cost", money(d.estimatedCost)],
                  ["Requested", `${names.requestedBy ?? "—"} · ${dt(d.createdAt)}`],
                ]}
              />
              <p className="mt-3 whitespace-pre-wrap text-sm">{d.justification}</p>
              {d.environmentalNotes && (
                <p className="mt-2 text-sm text-muted">
                  <span className="font-medium text-ink">Environmental and safety: </span>
                  {d.environmentalNotes}
                </p>
              )}
            </Card>
            {d.decidedAt && (
              <Card title={d.status === "rejected" ? "Rejected" : "Decision"}>
                <p className="text-sm">
                  {names.decidedBy} · {dt(d.decidedAt)}
                </p>
                {d.decisionNotes && <p className="mt-1 whitespace-pre-wrap text-sm text-muted">{d.decisionNotes}</p>}
              </Card>
            )}
            {d.status === "cancelled" && (
              <Card title="Cancelled">
                <p className="whitespace-pre-wrap text-sm">{d.cancelledReason}</p>
              </Card>
            )}
            {d.status === "completed" && (
              <Card title="Disposal record">
                <DL
                  items={[
                    ["Disposed on", formatDate(d.disposedOn!)],
                    ["Disposed to", d.disposedTo ?? "—"],
                    ["Certificate or reference", d.certificateRef ?? "—"],
                    ["Actual proceeds", money(d.actualProceeds)],
                    ["Actual cost", money(d.actualCost)],
                    ["Recorded by", names.completedBy ?? "—"],
                  ]}
                />
                {r.entries.length > 0 && (
                  <ul className="mt-3 space-y-1 border-t border-line pt-2 text-sm">
                    {r.entries.map((e) => (
                      <li key={e.id} className="flex justify-between gap-2">
                        <span>{FINANCIAL_ENTRY_TYPE[e.entryType]}</span>
                        <span className="tabular-nums">{money(e.amount)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            )}
            {actions.complete && (
              <Card title="Record the disposal">
                {r.openWorkOrders.length > 0 ? (
                  <div className="space-y-2">
                    <Alert tone="amber">Close or cancel these work orders first. An asset with live work cannot be disposed.</Alert>
                    <ul className="space-y-1 text-sm">
                      {r.openWorkOrders.map((w) => (
                        <li key={w.id} className="flex items-center gap-2">
                          <Link href={`/work-orders/${w.id}`} className="font-mono text-xs text-brand-600 hover:underline">{w.woNumber}</Link>
                          <WorkStatusBadge v={w.status} />
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <CompleteDisposalForm id={d.id} assetId={a.id} method={d.method} currency={d.currency} today={todayIso()} />
                )}
              </Card>
            )}
            <Card title="Certificates and documents">
              {r.documents.length === 0 ? (
                <p className="text-sm text-muted">None attached. Attach the waste transfer note, recycling certificate, sale invoice or write-off approval here.</p>
              ) : (
                <ul className="space-y-1 text-sm">
                  {r.documents.map((doc) => (
                    <li key={doc.id} className="flex flex-wrap items-center justify-between gap-2">
                      <a href={`/api/documents/${doc.id}`} target="_blank" rel="noopener" className="font-medium text-brand-600 hover:underline">{doc.title}</a>
                      <span className="text-xs text-muted">{DOCUMENT_KIND[doc.kind]} · {doc.fileName}</span>
                    </li>
                  ))}
                </ul>
              )}
              {actions.upload && (
                <div className="mt-3 border-t border-line pt-3">
                  <DisposalUpload id={d.id} assetId={a.id} accept={ACCEPT_ATTR} />
                </div>
              )}
            </Card>
          </div>
          <div className="space-y-4">
            <Card title="Asset">
              <Link href={`/assets/${a.id}?tab=finance`} className="font-mono text-xs text-brand-600 hover:underline">{a.assetCode}</Link>
              <p className="font-medium">{a.name}</p>
              <p className="text-xs text-muted">{a.locationLabel}</p>
              <div className="mt-2 flex flex-wrap gap-1">
                <OpStatus v={a.operationalStatus} />
                <StageBadge v={a.lifecycleStage} />
              </div>
            </Card>
            {(actions.approve || actions.reject || actions.cancel || actions.approveBlockedOwn) && (
              <Card title="Actions">
                <div className="flex flex-wrap gap-2">
                  {actions.approve && <ApproveDisposalButton id={d.id} assetId={a.id} />}
                  {actions.reject && <RejectDisposalButton id={d.id} assetId={a.id} />}
                  {actions.cancel && <CancelDisposalButton id={d.id} assetId={a.id} approved={d.status === "approved"} />}
                </div>
                {actions.approveBlockedOwn && <p className="mt-2 text-xs text-muted">You raised this request, so someone else has to approve it.</p>}
                {actions.approve && <p className="mt-2 text-xs text-muted">Approving decommissions the asset and archives its PPM schedules.</p>}
              </Card>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
