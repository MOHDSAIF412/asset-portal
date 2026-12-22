import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { getAssetRow, searchAssetsBrief } from "@/server/services/assets";
import { assigneeOptions } from "@/server/services/work-orders";
import { contractorOptions } from "@/server/services/contractors";
import { pathLabels } from "@/server/services/locations";
import { AppError } from "@/server/errors";
import { Card, PageHeader, btnClass, inputClass } from "@/components/ui";
import { OpStatus } from "@/components/status";
import { RaiseWorkOrderForm } from "@/components/maintenance-forms";
import { todayIso } from "@/lib/dates";

export const metadata = { title: "Raise work order" };

export default async function NewWorkOrder({ searchParams }: { searchParams: Promise<{ asset?: string; q?: string }> }) {
  const actor = await requireActor("maintenance:create");
  const sp = await searchParams;
  const crumbs = [{ href: "/work-orders", label: "Work orders" }, { label: "Raise" }];
  if (!sp.asset) {
    const results = sp.q ? await searchAssetsBrief(db, actor, sp.q, 30) : [];
    return (
      <>
        <PageHeader title="Raise work order" crumbs={crumbs} subtitle="First find the asset." />
        <Card>
          <form className="flex gap-2">
            <input name="q" defaultValue={sp.q} autoFocus placeholder="Asset code or name" className={inputClass} aria-label="Find asset" />
            <button className={btnClass("primary")}>Find</button>
          </form>
          {sp.q && (
            <ul className="mt-3 divide-y divide-line rounded-md border border-line">
              {results.length === 0 && <li className="p-3 text-sm text-muted">No asset matches &quot;{sp.q}&quot; in your sites.</li>}
              {results.map((r) => (
                <li key={r.id}>
                  <Link href={`/work-orders/new?asset=${r.id}`} className="flex gap-3 px-3 py-2 text-sm hover:bg-slate-50">
                    <span className="font-mono text-xs text-brand-600">{r.assetCode}</span>
                    <span>{r.name}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </>
    );
  }
  const asset = await getAssetRow(db, actor, sp.asset).catch((e) => {
    if (e instanceof AppError && e.status === 404) notFound();
    throw e;
  });
  const [contractors, people, labels] = await Promise.all([contractorOptions(db, actor), assigneeOptions(db, actor, asset.id), pathLabels(db, [asset.locationPath])]);
  return (
    <>
      <PageHeader title="Raise work order" crumbs={crumbs} />
      <Card className="mb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <Link href={`/assets/${asset.id}`} className="font-mono text-xs text-brand-600 hover:underline">{asset.assetCode}</Link>
            <p className="font-medium">{asset.name}</p>
            <p className="text-xs text-muted">{labels.get(asset.locationPath)}</p>
          </div>
          <div className="flex items-center gap-3">
            <OpStatus v={asset.operationalStatus} />
            <Link href="/work-orders/new" className="text-sm text-muted hover:text-ink">Change asset</Link>
          </div>
        </div>
      </Card>
      <RaiseWorkOrderForm assetId={asset.id} maintainable={asset.maintenanceClass === "maintainable"} contractors={contractors} people={people} today={todayIso()} lockContractor={actor.contractorId} />
    </>
  );
}
