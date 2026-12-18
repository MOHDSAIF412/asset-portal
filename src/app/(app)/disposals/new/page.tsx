import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { getAssetRow } from "@/server/services/assets";
import { listDisposals } from "@/server/services/disposals";
import { assetFinancials } from "@/server/services/financials";
import { pathLabels } from "@/server/services/locations";
import { AppError } from "@/server/errors";
import { Alert, Card, PageHeader } from "@/components/ui";
import { ConditionBadge, OpStatus } from "@/components/status";
import { RequestDisposalForm } from "@/components/finance-forms";
import { todayIso } from "@/lib/dates";

export const metadata = { title: "Request disposal" };

export default async function NewDisposal({ searchParams }: { searchParams: Promise<{ asset?: string }> }) {
  const actor = await requireActor("disposal:create");
  const sp = await searchParams;
  if (!sp.asset) redirect("/assets");
  const a = await getAssetRow(db, actor, sp.asset).catch((e) => {
    if (e instanceof AppError && e.status === 404) notFound();
    throw e;
  });
  const open = (await listDisposals(db, actor, { status: "open", assetId: a.id }))[0];
  if (open) redirect(`/disposals/${open.d.id}`);
  const fin = actor.permissions.has("financials:view") ? await assetFinancials(db, actor, a.id) : null;
  const labels = await pathLabels(db, [a.locationPath]);
  const m = (n: number) => `${a.currency} ${Math.round(n).toLocaleString("en-US")}`;
  return (
    <>
      <PageHeader title="Request disposal" crumbs={[{ href: "/disposals", label: "Disposals" }, { label: "Request" }]} subtitle="A second person approves it. Approval decommissions the asset; it is marked disposed when you record that it has left." />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          {a.archivedAt || a.operationalStatus === "disposed" ? (
            <Alert tone="amber">This asset is {a.archivedAt ? "archived" : "already disposed"}.</Alert>
          ) : (
            <RequestDisposalForm assetId={a.id} currency={a.currency} today={todayIso()} />
          )}
        </div>
        <Card title="Asset">
          <Link href={`/assets/${a.id}?tab=finance`} className="font-mono text-xs text-brand-600 hover:underline">{a.assetCode}</Link>
          <p className="font-medium">{a.name}</p>
          <p className="text-xs text-muted">{labels.get(a.locationPath)}</p>
          <div className="mt-2 flex flex-wrap gap-1"><OpStatus v={a.operationalStatus} /><ConditionBadge v={a.condition} /></div>
          {fin && (
            <dl className="mt-3 space-y-1 text-sm">
              <div className="flex justify-between gap-2"><dt className="text-muted">Book value</dt><dd className="tabular-nums">{fin.depreciation.known ? m(fin.depreciation.bookValue) : "Unknown"}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-muted">Maintenance, 12 months</dt><dd className="tabular-nums">{m(fin.maintenance.last12)}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-muted">Replacement cost</dt><dd className="tabular-nums">{fin.replacementCost ? m(fin.replacementCost) : "—"}</dd></div>
            </dl>
          )}
        </Card>
      </div>
    </>
  );
}
