import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { getAssetProfile } from "@/server/services/assets";
import { AppError } from "@/server/errors";
import { Alert, Badge, Card, DL, LinkButton, PageHeader, cx } from "@/components/ui";
import { ClassBadge, ConditionBadge, CriticalityBadge, OpStatus, StageBadge } from "@/components/status";
import { AddEventForm, ApproveEventButton, ArchiveButton } from "@/components/asset-actions";
import { LIFECYCLE_EVENT, MAINTENANCE_STRATEGY, OWNERSHIP, label } from "@/lib/domain";
import { formatAge, todayIso } from "@/lib/dates";

export const metadata = { title: "Asset" };

const TABS = [
  ["overview", "Overview"],
  ["details", "Details"],
  ["lifecycle", "Lifecycle timeline"],
  ["history", "Audit history"],
] as const;

const money = (v: number | null, cur: string) => (v == null ? null : `${cur} ${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const dt = (d: Date) => d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dubai" });
const BASIS = { commissioning: "commissioning date", in_service: "in-service date", installation: "installation date", acquisition: "acquisition date" };
const WARRANTY = { none: ["No warranty recorded", "gray"], not_started: ["Not started", "blue"], active: ["Active", "green"], expiring: ["Expires within 90 days", "amber"], expired: ["Expired", "red"] } as const;

export default async function AssetProfile({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; saved?: string }> }) {
  const actor = await requireActor("assets:view");
  const { id } = await params;
  const sp = await searchParams;
  const tab = TABS.some(([k]) => k === sp.tab) ? sp.tab! : "overview";
  const p = await getAssetProfile(db, actor, id).catch((e) => {
    if (e instanceof AppError && e.status === 404) notFound();
    throw e;
  });
  const a = p.asset;
  const lastOf = (...types: string[]) => p.events.find((e) => types.includes(e.eventType))?.eventDate ?? null;
  const w = WARRANTY[p.derived.warranty];
  const cfLabel = (k: string) => p.fieldDefs.find((f) => f.key === k)?.label ?? k;

  return (
    <>
      <PageHeader
        crumbs={[{ href: "/assets", label: "Asset Register" }, { label: a.assetCode }]}
        title={
          <span className="flex flex-wrap items-center gap-2">
            {a.name}
            {a.archivedAt && <Badge tone="red">Archived</Badge>}
            {a.isCriticalEquipment && <Badge tone="red">Critical equipment</Badge>}
          </span>
        }
        subtitle={<span className="font-mono">{a.assetCode}</span>}
        actions={
          <>
            {actor.permissions.has("assets:edit") && !a.archivedAt && <LinkButton variant="primary" href={`/assets/${a.id}/edit`}>Edit</LinkButton>}
            {actor.permissions.has("assets:delete") && <ArchiveButton id={a.id} code={a.assetCode} archived={Boolean(a.archivedAt)} />}
          </>
        }
      />
      {sp.saved && <div className="mb-4"><Alert tone="green">Saved.</Alert></div>}
      {a.archivedAt && <div className="mb-4"><Alert tone="amber">Archived on {dt(a.archivedAt)}: {a.archivedReason}</Alert></div>}

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {(
          [
            ["Operational status", <OpStatus key="o" v={a.operationalStatus} />],
            ["Condition", <ConditionBadge key="c" v={a.condition} />],
            ["Maintenance class", <ClassBadge key="m" v={a.maintenanceClass} />],
            ["Criticality", <CriticalityBadge key="k" v={a.criticality} />],
            ["Lifecycle stage", <StageBadge key="s" v={a.lifecycleStage} />],
            ["Age", <span key="a" className="text-sm font-semibold" title={p.derived.ageBasis ? `From ${BASIS[p.derived.ageBasis]}` : "No service date recorded"}>{formatAge(p.derived.ageYears)}</span>],
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="rounded-lg border border-line bg-white px-3 py-2.5">
            <p className="mb-1 text-xs text-muted">{k}</p>
            {v}
          </div>
        ))}
      </div>

      <nav className="mb-4 flex gap-1 overflow-x-auto border-b border-line" aria-label="Asset sections">
        {TABS.map(([k, l]) => (
          <Link key={k} href={`/assets/${a.id}${k === "overview" ? "" : `?tab=${k}`}`} aria-current={tab === k ? "page" : undefined} className={cx("-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm", tab === k ? "border-brand-600 font-medium text-brand-700" : "border-transparent text-muted hover:text-ink")}>
            {l}
            {k === "lifecycle" && <span className="ml-1 text-xs text-muted">({p.events.length})</span>}
          </Link>
        ))}
      </nav>

      {tab === "overview" && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="Key dates" className="lg:col-span-2">
            <DL
              items={[
                ["Age basis", p.derived.ageBasis ? `From ${BASIS[p.derived.ageBasis]}` : "Unknown: no service date recorded"],
                ["Expected useful life", a.usefulLifeYears ? `${a.usefulLifeYears} years` : null],
                ["Expected replacement", p.derived.replacement.date ? `${p.derived.replacement.date}${p.derived.replacement.source === "calculated" ? " (calculated)" : " (set manually)"}` : "Unknown"],
                ["Warranty", <Badge key="w" tone={w[1]}>{w[0]}</Badge>],
                ["Warranty expiry", a.warrantyExpiryDate],
                ["Last maintenance recorded", lastOf("ppm_completed", "repair_completed", "component_replaced", "refurbished") ?? "None recorded"],
                ["Last inspection / assessment", lastOf("condition_assessed") ?? "None recorded"],
                ["Next PPM", a.maintenanceClass === "non_maintainable" ? "Not applicable" : "Not scheduled yet (PPM scheduling is Phase 3)"],
                ["Maintenance strategy", label(MAINTENANCE_STRATEGY, a.maintenanceStrategy)],
              ]}
            />
          </Card>
          <Card title="Where and what">
            <DL
              cols={1}
              items={[
                ["Location", p.locationLabel],
                ["Exact location", a.locationDetail],
                ["Category", [p.category?.name, p.subcategory?.name, p.type?.name].filter(Boolean).join(" › ")],
                ["Discipline", p.discipline?.name],
                ["Make / model", [a.manufacturer, a.modelNumber].filter(Boolean).join(" ")],
                ["Serial number", a.serialNumber],
              ]}
            />
          </Card>
          <Card title="Parent and child assets" className="lg:col-span-3">
            {!p.parent && !p.children.length ? (
              <p className="text-sm text-muted">This asset has no parent or child assets.</p>
            ) : (
              <div className="space-y-2 text-sm">
                {p.parent && (
                  <p>
                    Part of <Link className="font-mono text-brand-600 hover:underline" href={`/assets/${p.parent.id}`}>{p.parent.assetCode}</Link> {p.parent.name}
                  </p>
                )}
                {p.children.length > 0 && (
                  <ul className="list-inside list-disc">
                    {p.children.map((c) => (
                      <li key={c.id}>
                        <Link className="font-mono text-brand-600 hover:underline" href={`/assets/${c.id}`}>{c.assetCode}</Link> {c.name} {c.archivedAt && <Badge tone="red">archived</Badge>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </Card>
          <p className="text-xs text-muted lg:col-span-3">
            PPM history, work orders, service records, inspections, condition assessments and documents get their own sections as those modules are built (Phases 2–3). Until then, record them as lifecycle events.
          </p>
        </div>
      )}

      {tab === "details" && (
        <div className="space-y-4">
          <Card title="Identification">
            <DL
              items={[
                ["Asset code", <span key="c" className="font-mono">{a.assetCode}</span>],
                ["System ID", <span key="i" className="font-mono text-xs">{a.id}</span>],
                ["QR / barcode ref", a.qrRef],
                ["Asset tag", a.assetTag],
                ["Legacy ID", a.legacyId],
                ["Critical equipment", a.isCriticalEquipment ? "Yes" : "No"],
                ["Description", a.description],
              ]}
            />
          </Card>
          <Card title="Technical specifications">
            <DL
              items={[
                ["Manufacturer", a.manufacturer],
                ["Brand", a.brand],
                ["Model number", a.modelNumber],
                ["Serial number", a.serialNumber],
                ["Capacity", a.capacity],
                ["Rating", a.rating],
                ["Power supply", a.powerSupply],
                ["Meter type", a.meterType],
                ...Object.entries(a.customFields ?? {}).map(([k, v]) => [cfLabel(k), typeof v === "boolean" ? (v ? "Yes" : "No") : String(v)] as [string, string]),
                ["Technical specifications", a.technicalSpecs],
                ["Installation details", a.installationDetails],
                ["Operating parameters", a.operatingParameters],
              ]}
            />
          </Card>
          <Card title="Location">
            <DL items={[["Location", p.locationLabel], ["Exact location", a.locationDetail], ["GPS", a.gpsLat != null ? `${a.gpsLat}, ${a.gpsLng}` : null]]} />
          </Card>
          <Card title="Maintenance configuration">
            <DL
              items={[
                ["Maintainable", a.maintenanceClass === "maintainable" ? "Yes" : "No"],
                ["Strategy", label(MAINTENANCE_STRATEGY, a.maintenanceStrategy)],
                ["PPM required", a.ppmRequired ? "Yes" : "No"],
                ["Frequency", a.maintenanceFrequency],
                ["Responsibility", a.maintenanceResponsibility],
                ["Contractor", a.maintenanceContractor],
                ["Service contract", a.serviceContractRef],
              ]}
            />
          </Card>
          <Card title="Dates, warranty and replacement">
            <DL
              items={[
                ["Acquisition", a.acquisitionDate],
                ["Installation", a.installationDate],
                ["Commissioning", a.commissioningDate],
                ["In service", a.inServiceDate],
                ["Useful life", a.usefulLifeYears ? `${a.usefulLifeYears} years` : null],
                ["Expected replacement", p.derived.replacement.date],
                ["Warranty start", a.warrantyStartDate],
                ["Warranty expiry", a.warrantyExpiryDate],
                ["Decommissioning", a.decommissioningDate],
                ["Disposal", a.disposalDate],
              ]}
            />
          </Card>
          <Card title="Procurement, ownership and cost">
            <DL
              items={[
                ["Supplier", a.supplier],
                ["PO number", a.purchaseOrderNo],
                ["Procurement date", a.procurementDate],
                ["Purchase cost", money(a.purchaseCost, a.currency)],
                ["Installation cost", money(a.installationCost, a.currency)],
                ["Commissioning cost", money(a.commissioningCost, a.currency)],
                ["Ownership", a.ownership ? label(OWNERSHIP, a.ownership) : null],
                ["Responsible department", a.responsibleDepartment],
                ["Responsible team", a.responsibleTeam],
                ["Assigned contractor", a.assignedContractor],
              ]}
            />
          </Card>
          <p className="text-xs text-muted">
            Created {dt(a.createdAt)}{p.createdByName ? ` by ${p.createdByName}` : ""} · Last updated {dt(a.updatedAt)}{p.updatedByName ? ` by ${p.updatedByName}` : ""} · Version {a.version}
          </p>
        </div>
      )}

      {tab === "lifecycle" && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="Timeline" className="lg:col-span-2">
            <ol className="relative space-y-4 border-l border-line pl-5">
              {p.events.map((e) => (
                <li key={e.id} className="relative">
                  <span className="absolute -left-[25px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-brand-500 ring-1 ring-line" />
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{LIFECYCLE_EVENT[e.eventType]}</span>
                    <span className="text-xs text-muted">{e.eventDate}</span>
                    {e.approvalRequired && (e.approvedAt ? <Badge tone="green">Approved by {e.approvedByName}</Badge> : <Badge tone="amber">Awaiting approval</Badge>)}
                  </div>
                  <p className="mt-0.5 text-sm">{e.description}</p>
                  <p className="mt-0.5 text-xs text-muted">
                    {e.recordedByName ?? "System"} · recorded {dt(e.createdAt)}
                    {e.relatedReference && ` · Ref ${e.relatedReference}`}
                  </p>
                  {e.approvalRequired && !e.approvedAt && actor.permissions.has("lifecycle:approve") && e.recordedBy !== actor.userId && (
                    <div className="mt-1.5"><ApproveEventButton eventId={e.id} assetId={a.id} /></div>
                  )}
                </li>
              ))}
            </ol>
          </Card>
          {actor.permissions.has("lifecycle:create") && !a.archivedAt && (
            <Card title="Record an event">
              <AddEventForm assetId={a.id} today={todayIso()} currentStatus={a.operationalStatus} />
            </Card>
          )}
        </div>
      )}

      {tab === "history" && (
        <Card title="Audit history" pad={false}>
          {p.history.length === 0 ? (
            <p className="p-4 text-sm text-muted">No changes recorded.</p>
          ) : (
            <ul className="divide-y divide-line">
              {p.history.map((h) => (
                <li key={h.id} className="px-4 py-3 text-sm">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span className="font-medium">{h.summary ?? h.action}</span>
                    <span className="text-xs text-muted">{dt(h.createdAt)} · {h.actorName ?? "System"}</span>
                  </div>
                  {h.changes && (
                    <table className="mt-2 w-full text-xs">
                      <tbody>
                        {Object.entries(h.changes).map(([k, c]) => (
                          <tr key={k} className="align-top">
                            <td className="w-48 py-0.5 pr-3 text-muted">{k}</td>
                            <td className="py-0.5 pr-3 text-red-700 line-through decoration-red-300">{JSON.stringify(c.from)}</td>
                            <td className="py-0.5 text-emerald-700">{JSON.stringify(c.to)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </>
  );
}
