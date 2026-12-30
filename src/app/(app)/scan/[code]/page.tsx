import Link from "next/link";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { AppError } from "@/server/errors";
import { assetByCode } from "@/server/services/labels";
import { pathLabels } from "@/server/services/locations";
import { listWorkOrders } from "@/server/services/work-orders";
import { Alert, Card, EmptyState, LinkButton } from "@/components/ui";
import { ConditionBadge, OpStatus, PriorityBadge, WorkStatusBadge } from "@/components/status";
import { TakePhotoForm } from "@/components/lifecycle-forms";
import { ReportFaultForm } from "@/components/scan-forms";
import { shortPlace } from "@/components/place";

export const metadata = { title: "Scanned asset" };

/** What someone standing at the equipment needs, sized for a phone. Reached from a printed label through /q/<code>. */
export default async function ScannedAsset({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ raised?: string }> }) {
  const actor = await requireActor("assets:view");
  const code = decodeURIComponent((await params).code);
  const { raised } = await searchParams;
  const a = await assetByCode(db, actor, code).catch((e) => {
    if (e instanceof AppError && e.status === 404) return null;
    throw e;
  });
  if (!a)
    return (
      <Card className="mx-auto max-w-lg">
        <EmptyState title="This label doesn't open an asset for you" action={<LinkButton href="/assets">Open the asset register</LinkButton>}>
          Either {code} is not in the register, or it is on a site you are not assigned to. Ask your administrator if you should see it.
        </EmptyState>
      </Card>
    );
  const [labels, open] = await Promise.all([
    pathLabels(db, [a.locationPath]),
    actor.permissions.has("maintenance:view") ? listWorkOrders(db, actor, { assetId: a.id, status: "active", pageSize: 5 }) : null,
  ]);
  const gone = Boolean(a.archivedAt) || ["disposed", "decommissioned", "lost"].includes(a.operationalStatus);
  const canReport = !gone && actor.permissions.has("maintenance:create");
  const canPhoto = !a.archivedAt && actor.permissions.has("documents:create");
  return (
    <div className="mx-auto max-w-lg space-y-4">
      <div>
        <p className="font-mono text-sm text-brand-600">{a.assetCode}</p>
        <h1 className="text-2xl font-semibold leading-tight tracking-[-0.01em]">{a.name}</h1>
        <p className="mt-1 text-sm text-muted">{shortPlace(labels.get(a.locationPath) ?? "")}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <OpStatus v={a.operationalStatus} />
          <ConditionBadge v={a.condition} />
        </div>
      </div>
      {raised && /^[\w-]{1,30}$/.test(raised) && <Alert tone="green">Fault reported as {raised}.</Alert>}
      {a.archivedAt && <Alert tone="amber">This asset is archived, so nothing can be reported on it.</Alert>}
      <LinkButton href={`/assets/${a.id}`} className="w-full">Open the full record</LinkButton>
      {open && open.rows.length > 0 && (
        <Card title={open.total === 1 ? "1 open job on this asset" : `${open.total} open jobs on this asset`} pad={false}>
          <ul className="divide-y divide-line">
            {open.rows.map(({ wo }) => (
              <li key={wo.id}>
                <Link href={`/work-orders/${wo.id}`} className="block space-y-1.5 px-5 py-3 text-sm hover:bg-slate-50">
                  <span className="block font-medium">{wo.title}</span>
                  <span className="flex flex-wrap items-center gap-2"><span className="font-mono text-[13px] text-brand-600">{wo.woNumber}</span><WorkStatusBadge v={wo.status} /><PriorityBadge v={wo.priority} /></span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {canReport && (
        <Card title="Report a fault">
          {/* A new key after each report gives an empty form again. */}
          <ReportFaultForm key={raised ?? "new"} assetId={a.id} assetCode={a.assetCode} photos={canPhoto} />
        </Card>
      )}
      {canPhoto && (
        <Card title="Add a photo to the asset">
          <TakePhotoForm assetId={a.id} />
        </Card>
      )}
    </div>
  );
}
