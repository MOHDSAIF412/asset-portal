import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { AppError } from "@/server/errors";
import { canSeeCalls, equipmentFor, getCall } from "@/server/services/cafm-calls";
import { listNodes } from "@/server/services/locations";
import { Card, DL, PageHeader, btnClass, inputClass } from "@/components/ui";
import { CallPlaceDialog, NoAssetButton, RecordCallForm } from "@/components/call-forms";
import { gulfDay } from "@/lib/cafm";
import { formatDate } from "@/lib/dates";
import { WORK_TYPE } from "@/lib/domain";

export const metadata = { title: "CAFM call" };

export default async function CallPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ q?: string | string[] }> }) {
  const actor = await requireActor("maintenance:view");
  if (!canSeeCalls(actor)) redirect("/forbidden");
  const { id } = await params;
  const { q } = await searchParams;
  const term = typeof q === "string" ? q.trim().slice(0, 100) : "";
  const c = await getCall(db, actor, id).catch((e) => {
    if (e instanceof AppError && e.status === 404) notFound();
    throw e;
  });
  const { call, place } = c;
  const choosing = c.canRecord && !call.noAsset;
  const equipment = choosing ? await equipmentFor(db, actor, c.path, term) : [];
  const nodes = c.canPlace && actor.permissions.has("locations:view") ? (await listNodes(db, actor)).filter((n) => n.inScope) : [];
  return (
    <>
      <PageHeader title={<span dir="auto">{call.title}</span>} subtitle={`CAFM call ${call.number}`} crumbs={[{ href: "/calls", label: "CAFM calls" }, { label: call.number }]} />
      <div className="space-y-4">
        <Card title="From the CAFM">
          <DL
            items={[
              ["Status", call.status],
              ["Reported", formatDate(gulfDay(call.reportedAt))],
              ["Finished", call.completedAt ? formatDate(gulfDay(call.completedAt)) : "—"],
              ["Priority", call.priority ?? "—"],
              ["Technician", call.technician ?? "—"],
              ["Place", place ? (place.name && place.name !== place.reference ? `${place.name} (${place.reference})` : place.reference) : "Not given"],
              ["Description", <span key="d" dir="auto">{call.description ?? "—"}</span>],
              ["Work note", <span key="n" dir="auto">{call.note ?? "—"}</span>],
            ]}
          />
        </Card>
        {place && (
          <Card title="Location in this portal" actions={nodes.length > 0 && <CallPlaceDialog id={id} reference={place.reference} current={place.locationId} locations={nodes.map((n) => [n.id, `${"\u00a0\u00a0".repeat(n.depth - 1)}${n.name} (${n.code})`])} />}>
            <p className="text-sm">{c.location ?? <span className="text-muted">Not known. No single location has the code {place.reference}.</span>}</p>
          </Card>
        )}
        <Card title="Equipment">
          {c.record ? (
            <p className="text-sm">
              In the history of <Link href={`/assets/${c.record.assetId}`} className="font-semibold text-brand-600 hover:underline">{c.record.assetName} ({c.record.assetCode})</Link> as{" "}
              <Link href={`/work-orders/${c.record.id}`} className="text-brand-600 hover:underline">{c.record.woNumber}</Link>, {WORK_TYPE[c.record.workType].toLowerCase()}.
            </p>
          ) : call.workOrderId ? (
            <p className="text-sm text-muted">In the history of equipment on another site.</p>
          ) : call.noAsset ? (
            <div className="space-y-3">
              <p className="text-sm">Marked as not about registered equipment.</p>
              {actor.permissions.has("service_records:create") && <NoAssetButton id={id} noAsset={false} />}
            </div>
          ) : choosing ? (
            <div className="max-w-xl space-y-4">
              <form className="flex gap-2">
                <input name="q" defaultValue={term} placeholder="Find by code or name" aria-label="Find equipment" className={inputClass} />
                <button className={btnClass("secondary")}>Find</button>
              </form>
              {equipment.length > 0 ? (
                <RecordCallForm key={term} id={id} equipment={equipment} suggested={equipment.find((a) => a.assetCode.toLowerCase() === place?.reference.toLowerCase())?.id ?? (equipment.length === 1 ? equipment[0].id : undefined)} />
              ) : (
                <p className="text-sm text-muted">{term ? `Nothing matches "${term}" in your sites.` : c.path ? "No equipment is registered at this location. Search for it instead." : "Search for the equipment."}</p>
              )}
              <div className="border-t border-line pt-4"><NoAssetButton id={id} noAsset /></div>
            </div>
          ) : (
            <p className="text-sm text-muted">Can be matched once the call is finished in the CAFM.</p>
          )}
        </Card>
      </div>
    </>
  );
}
