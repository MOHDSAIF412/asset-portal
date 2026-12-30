import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { getAssetProfile } from "@/server/services/assets";
import { AppError } from "@/server/errors";
import { Alert, Badge, Card, DL, EmptyState, LinkButton, PageHeader, Stat, StatStrip, Table, td, th, cx } from "@/components/ui";
import { ClassBadge, ConditionBadge, CriticalityBadge, OpStatus, StageBadge } from "@/components/status";
import { AddEventForm, ApproveEventButton, ArchiveButton } from "@/components/asset-actions";
import { ASSESSMENT_METHOD, DOCUMENT_KIND, ENVIRONMENT, INSPECTION_RESULT, INSPECTION_TYPE, LIFECYCLE_EVENT, MAINTENANCE_STRATEGY, OWNERSHIP, WARRANTY_CLAIM_STATUS, label } from "@/lib/domain";
import { ageStart, formatAge, formatDate, todayIso } from "@/lib/dates";
import { CONDITION_GRADE_LABEL, RECOMMENDATION_LABEL, STAGE_LABEL } from "@/lib/engine";
import { getEvaluation, loadEngineSettings } from "@/server/services/lifecycle";
import { assetForecast } from "@/server/services/insights";
import { assetParts } from "@/server/services/parts";
import { needsAction, PART_MODELS, partsSummary } from "@/lib/parts";
import { PartsViewer } from "@/components/parts/parts-viewer";
import { AssetForecastPanel } from "@/components/asset-forecast";
import { listAssessments } from "@/server/services/condition";
import { listInspections } from "@/server/services/inspections";
import { ACCEPT_ATTR, ACCEPTED_FILES, listDocuments } from "@/server/services/documents";
import { listWarranties } from "@/server/services/warranties";
import { HealthRing, REC_TONE, healthHex } from "@/components/health";
import { REC_COLOR } from "@/components/lifecycle-charts";
import { canDrawLife, LifeLine } from "@/components/life-line";
import { placeParts } from "@/components/place";
import { tabClass } from "@/components/tab-class";
import {
  ArchiveDocumentButton,
  ArchiveWarrantyButton,
  AssessmentForm,
  ClaimDialog,
  ClaimUpdateDialog,
  InspectionForm,
  TakePhotoForm,
  UploadForm,
  VoidButton,
  WarrantyDialog,
} from "@/components/lifecycle-forms";
import { listWorkOrders } from "@/server/services/work-orders";
import { listSchedules, scheduleDefaults } from "@/server/services/ppm";
import { contractorOptions } from "@/server/services/contractors";
import { assigneeOptions } from "@/server/services/work-orders";
import { PriorityBadge, WorkStatusBadge, workTypeLabel } from "@/components/status";
import { assetFinancials } from "@/server/services/financials";
import { planDefaults, plansForAsset, replacementAssetOptions } from "@/server/services/replacement";
import { listDisposals } from "@/server/services/disposals";
import { DisposalStatusBadge, PlanPriorityBadge, PlanStatusBadge } from "@/components/status";
import { ApprovePlanButton, CancelPlanButton, CompletePlanDialog, DeferPlanDialog, FinancialEntryDialog, OrderPlanButton, PlanDialog, VoidEntryButton } from "@/components/finance-forms";
import { DISPOSAL_METHOD, DISPOSAL_REASON, FINANCIAL_ENTRY_TYPE } from "@/lib/domain";
import { ArchiveScheduleButton, PastServiceDialog, PauseScheduleButton, ResumeScheduleButton, ScheduleDialog } from "@/components/maintenance-forms";

export const metadata = { title: "Asset" };

const TABS = [
  ["overview", "Overview", "assets:view"],
  ["parts", "3D parts", "condition:view"],
  ["forecast", "Forecast", "lifecycle:view"],
  ["details", "Details", "assets:view"],
  ["maintenance", "Maintenance", "maintenance:view"],
  ["condition", "Condition", "condition:view"],
  ["inspections", "Inspections", "inspections:view"],
  ["documents", "Documents", "documents:view"],
  ["warranty", "Warranty", "warranty:view"],
  ["finance", "Finance", "financials:view"],
  ["lifecycle", "Timeline", "assets:view"],
  ["history", "History", "assets:view"],
] as const;
const kb = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const RESULT_TONE = { pass: "green", pass_with_observations: "amber", fail: "red" } as const;
const CLAIM_TONE = { open: "blue", accepted: "green", rejected: "red", closed: "gray" } as const;

const money = (v: number | null, cur: string) => (v == null ? null : `${cur} ${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const dt = (d: Date) => d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dubai" });
const BASIS = { commissioning: "commissioning date", in_service: "in-service date", installation: "installation date", acquisition: "acquisition date" };
const STARTED = { commissioning: "Commissioned", in_service: "In service", installation: "Installed", acquisition: "Acquired" };
const WARRANTY = { none: ["No warranty recorded", "gray"], not_started: ["Not started", "blue"], active: ["Active", "green"], expiring: ["Expires within 90 days", "amber"], expired: ["Expired", "red"] } as const;

export default async function AssetProfile({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; saved?: string }> }) {
  const actor = await requireActor("assets:view");
  const { id } = await params;
  const sp = await searchParams;
  const tabs = TABS.filter(([, , perm]) => actor.permissions.has(perm));
  const tab = tabs.some(([k]) => k === sp.tab) ? sp.tab! : "overview";
  const p = await getAssetProfile(db, actor, id).catch((e) => {
    if (e instanceof AppError && e.status === 404) notFound();
    throw e;
  });
  const a = p.asset;
  const lastOf = (...types: string[]) => p.events.find((e) => types.includes(e.eventType))?.eventDate ?? null;
  const w = WARRANTY[p.derived.warranty];
  const cfLabel = (k: string) => p.fieldDefs.find((f) => f.key === k)?.label ?? k;
  const today = todayIso();
  const can = (perm: string) => actor.permissions.has(perm as never) && !a.archivedAt;
  const ev = tab === "overview" && actor.permissions.has("lifecycle:view") ? await getEvaluation(db, a.id) : null;
  const parts = (tab === "overview" || tab === "parts") && actor.permissions.has("condition:view") ? await assetParts(db, actor, a.id) : null;
  const started = ageStart(a);
  const lifeDrawn = Boolean(ev && ev.recommendation !== "retired" && canDrawLife(started?.date, today, ev.adjustedLifeYears));
  const planAt = lifeDrawn ? (await loadEngineSettings(db, actor.orgId)).thresholds.planLifePct / 100 : 1;
  const assessments = tab === "condition" ? await listAssessments(db, actor, a.id) : [];
  const insp = tab === "inspections" || tab === "documents" ? (actor.permissions.has("inspections:view") ? await listInspections(db, actor, a.id) : []) : [];
  const docs = tab === "documents" ? await listDocuments(db, actor, a.id) : [];
  const showMaint = tab === "maintenance" || tab === "overview";
  const schedules = showMaint && actor.permissions.has("ppm:view") ? await listSchedules(db, actor, { assetId: a.id, due: "all" }) : [];
  const wos = tab === "maintenance" && actor.permissions.has("maintenance:view") ? await listWorkOrders(db, actor, { assetId: a.id, status: "all", pageSize: 100 }) : null;
  const lastWo = tab === "overview" && actor.permissions.has("maintenance:view") ? (await listWorkOrders(db, actor, { assetId: a.id, status: "closed", pageSize: 1 })).rows[0] ?? null : null;
  const maintCanEdit = tab === "maintenance" && can("ppm:edit");
  const [contractorOpts, people, defaults] = tab === "maintenance" && (maintCanEdit || can("service_records:create"))
    ? await Promise.all([contractorOptions(db, actor), maintCanEdit ? assigneeOptions(db, actor, a.id) : Promise.resolve([]), scheduleDefaults(db, actor)])
    : [[], [], { leadDays: 7 }];
  const fin = tab === "finance" ? await assetFinancials(db, actor, a.id) : null;
  const plans = tab === "finance" && actor.permissions.has("replacement:view") ? await plansForAsset(db, actor, a.id) : [];
  const openPlan = plans.find((x) => ["proposed", "approved", "ordered", "deferred"].includes(x.p.status)) ?? null;
  const planDef = tab === "finance" && !openPlan && can("replacement:create") ? await planDefaults(db, actor, a.id) : null;
  const replOpts = openPlan?.actions.complete ? await replacementAssetOptions(db, actor, a.id) : [];
  const disposals = tab === "finance" && actor.permissions.has("disposal:view") ? await listDisposals(db, actor, { status: "all", assetId: a.id }) : [];
  const openDisposal = disposals.find((x) => x.d.status === "requested" || x.d.status === "approved") ?? null;
  const nextPpm = schedules.filter((x) => x.s.active).sort((x, y) => x.s.nextDueOn.localeCompare(y.s.nextDueOn))[0] ?? null;
  const wars = tab === "warranty" || tab === "documents" ? (actor.permissions.has("warranty:view") ? await listWarranties(db, actor, a.id) : []) : [];

  return (
    <>
      <PageHeader
        crumbs={[{ href: "/assets", label: "Asset register" }, { label: a.assetCode }]}
        title={
          <span className="flex flex-wrap items-center gap-2">
            {a.name}
            {a.archivedAt && <Badge tone="red">Archived</Badge>}
            {a.isCriticalEquipment && <Badge tone="red">Critical equipment</Badge>}
          </span>
        }
        subtitle={<span title={p.locationLabel}>{placeParts(p.locationLabel).join(" › ")}</span>}
        actions={
          <>
            {!a.archivedAt && <LinkButton href={`/assets/labels?id=${a.id}`}>QR label</LinkButton>}
            {actor.permissions.has("assets:edit") && !a.archivedAt && <LinkButton href={`/assets/${a.id}/edit`}>Edit</LinkButton>}
            {actor.permissions.has("assets:delete") && <ArchiveButton id={a.id} code={a.assetCode} archived={Boolean(a.archivedAt)} />}
          </>
        }
      />
      {sp.saved && <div className="mb-4"><Alert tone="green">Saved.</Alert></div>}
      {a.archivedAt && <div className="mb-4"><Alert tone="amber">Archived on {dt(a.archivedAt)}: {a.archivedReason}</Alert></div>}

      <StatStrip>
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
          <Stat key={k} label={k} value={v} small />
        ))}
      </StatStrip>

      <nav className="mb-5 flex overflow-x-auto border-b border-line [scrollbar-width:none]" aria-label="Asset sections">
        {tabs.map(([k, l]) => (
          <Link key={k} href={`/assets/${a.id}${k === "overview" ? "" : `?tab=${k}`}`} aria-current={tab === k ? "page" : undefined} className={tabClass(tab === k)}>
            {l}
          </Link>
        ))}
      </nav>

      {tab === "overview" && (
        <div className="grid gap-5 lg:grid-cols-3">
          {parts?.parts.some(needsAction) && (
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-lg bg-brand-950 px-5 py-4 text-white shadow-card lg:col-span-3">
              <p className="min-w-0 text-sm"><strong className="font-semibold">Parts:</strong> {partsSummary(parts.parts)}</p>
              <LinkButton href={`/assets/${a.id}?tab=parts`}>See them in 3D</LinkButton>
            </div>
          )}
          {ev && (
            <Card title="Lifecycle assessment" className="lg:col-span-3">
              {lifeDrawn && (
                <div className="mb-6 border-b border-line pb-5">
                  <LifeLine
                    start={started!.date}
                    startLabel={STARTED[started!.basis]}
                    lifeLabel={ev.environmentFactor === 1 ? "Design life" : "Adjusted life"}
                    today={today}
                    lifeYears={ev.adjustedLifeYears!}
                    planAt={planAt}
                    replaceYear={ev.replacementYear}
                    breakdowns={p.events.filter((e) => e.eventType === "breakdown_reported" && e.eventDate >= started!.date && e.eventDate <= today).map((e) => ({ date: e.eventDate, label: e.description }))}
                  />
                </div>
              )}
              <div className="flex flex-col gap-6 md:flex-row md:gap-10">
                <div className="flex shrink-0 items-center gap-4 md:w-44 md:flex-col md:items-start">
                  <HealthRing h={ev.health} size={112} caption="health" />
                  <div>
                    <Badge tone={REC_TONE[ev.recommendation]}>{RECOMMENDATION_LABEL[ev.recommendation]}</Badge>
                    <p className="mt-1 text-sm text-muted">{STAGE_LABEL[ev.stage]}</p>
                    {!lifeDrawn && ev.replacementYear && ev.recommendation !== "retired" && <p className="mt-1 text-sm">Replace by <strong>{ev.replacementYear}</strong></p>}
                  </div>
                </div>
                <ul className="shrink-0 space-y-3 md:w-52" aria-label="What the score is made of">
                  {([["Condition", ev.scores.condition], ["Life left", ev.scores.life], ["PPM", ev.scores.ppm], ["Reliability", ev.scores.reliability]] as const).map(([k, v]) => (
                    <li key={k} className="text-[13px]" title={v == null ? "No data yet, so it is left out of the score" : undefined}>
                      <span className="flex justify-between"><span className="text-muted">{k}</span><span className="font-semibold">{v == null ? <span className="font-normal text-muted">No data</span> : Math.round(v)}</span></span>
                      <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-slate-100"><span className="block h-full rounded-full" style={{ width: `${v ?? 0}%`, background: healthHex(v) }} /></span>
                    </li>
                  ))}
                </ul>
                <div className="min-w-0 flex-1 space-y-4">
                  <ul className="space-y-1.5 text-sm">
                    {ev.reasons.map((r, i) => (
                      <li key={i} className="flex gap-2.5">
                        <span className="mt-[7px] h-2 w-2 shrink-0 rounded-full" style={{ background: REC_COLOR[r.level] }} aria-hidden />
                        <span>
                          {r.text}
                          {r.level !== ev.recommendation && <span className="text-muted"> {RECOMMENDATION_LABEL[r.level]}.</span>}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {ev.flags.length > 0 && (
                    <ul className="flex flex-wrap gap-1.5">
                      {ev.flags.map((f) => (
                        <li key={f}>
                          {/* Being under warranty is good news; every other flag asks for something. */}
                          <Badge tone={f.startsWith("Under warranty") ? "gray" : "amber"}>{f}</Badge>
                        </li>
                      ))}
                    </ul>
                  )}
                  <DL
                    items={[
                      ["Condition", ev.conditionGrade ? `Grade ${ev.conditionGrade} (${CONDITION_GRADE_LABEL[ev.conditionGrade]})` : "Not assessed"],
                      ["Life used", ev.lifeUsed != null ? `${Math.round(ev.lifeUsed * 100)}% of ${ev.adjustedLifeYears} years` : "Unknown"],
                      ["Remaining life (est.)", ev.remainingLifeYears != null ? `${ev.remainingLifeYears} years` : "Unknown"],
                      ["Environment", `${label(ENVIRONMENT, a.environment)} (×${ev.environmentFactor})`],
                      ["PPM compliance (12 months)", ev.ppm && !ev.ppm.recorded ? "No data yet" : ev.ppm ? `${Math.round(ev.ppm.compliance * 100)}% (${ev.ppm.done12} done, ${ev.ppm.expected12} due)` : "Not applicable"],
                      ["Breakdowns (12 months)", String(ev.breakdowns12)],
                    ]}
                  />
                </div>
              </div>
            </Card>
          )}
          <Card title="Key dates" className="lg:col-span-2">
            <DL
              items={[
                ["Age basis", p.derived.ageBasis ? `From ${BASIS[p.derived.ageBasis]}` : "Unknown: no service date recorded"],
                ["Expected useful life", a.usefulLifeYears ? `${a.usefulLifeYears} years` : null],
                [p.derived.replacement.source === "calculated" ? "Design life ends" : "Planned replacement (set manually)", p.derived.replacement.date ? formatDate(p.derived.replacement.date) : "Unknown"],
                ["Warranty", <Badge key="w" tone={w[1]}>{w[0]}</Badge>],
                ...(a.warrantyExpiryDate ? ([["Warranty expiry", formatDate(a.warrantyExpiryDate)]] as [string, string][]) : []),
                ["Last maintenance recorded", (() => {
                  const ev = lastOf("ppm_completed", "repair_completed", "component_replaced", "refurbished");
                  const wo = lastWo?.wo.completedOn ?? null;
                  const d = [ev, wo].filter(Boolean).sort().pop();
                  return d ? formatDate(d) : "None recorded";
                })()],
                ["Last condition assessment", lastOf("condition_assessed") ? formatDate(lastOf("condition_assessed")) : "None recorded"],
                ["Last inspection", lastOf("inspection_recorded") ? formatDate(lastOf("inspection_recorded")) : "None recorded"],
                ["Next PPM", a.maintenanceClass === "non_maintainable" ? "Not applicable" : nextPpm ? formatDate(nextPpm.s.nextDueOn) : actor.permissions.has("ppm:view") ? "No active PPM schedule" : null],
                ["Maintenance strategy", label(MAINTENANCE_STRATEGY, a.maintenanceStrategy)],
              ]}
            />
          </Card>
          <Card title="Identity">
            <DL
              cols={1}
              items={[
                ...(a.locationDetail ? ([["Exact location", a.locationDetail]] as [string, string][]) : []),
                ["Category", [p.category?.name, p.subcategory?.name, p.type?.name].filter(Boolean).join(" › ")],
                ...(p.discipline ? ([["Discipline", p.discipline.name]] as [string, string][]) : []),
                ["Make / model", [a.manufacturer, a.modelNumber].filter(Boolean).join(" ")],
                ["Serial number", a.serialNumber],
              ]}
            />
          </Card>
          {(p.parent || p.children.length > 0) && (
            <Card title="Parent and child assets" className="lg:col-span-3">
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
            </Card>
          )}
        </div>
      )}

      {tab === "parts" && (parts ? (
        <PartsViewer asset={{ id: a.id, code: a.assetCode, name: a.name }} model={parts.model} parts={parts.parts} today={today} canRecord={can("condition:create")} canVoid={can("condition:edit")} canRaise={can("maintenance:create")} />
      ) : (
        <Card>
          <EmptyState title="No 3D drawing for this kind of asset" action={actor.permissions.has("assets:edit") && !a.archivedAt ? <LinkButton href={`/assets/${a.id}/edit`}>Change the category</LinkButton> : undefined}>
            Drawings are chosen from the category and the name. There are drawings for {PART_MODELS.map((m) => m.name.replace(/^(?!UPS)./, (c) => c.toLowerCase())).join(", ")}.
          </EmptyState>
        </Card>
      ))}

      {tab === "forecast" && <AssetForecastPanel assetId={a.id} f={await assetForecast(db, actor, a.id)} />}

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
                ["Acquisition", a.acquisitionDate ? formatDate(a.acquisitionDate) : null],
                ["Installation", a.installationDate ? formatDate(a.installationDate) : null],
                ["Commissioning", a.commissioningDate ? formatDate(a.commissioningDate) : null],
                ["In service", a.inServiceDate ? formatDate(a.inServiceDate) : null],
                ["Useful life", a.usefulLifeYears ? `${a.usefulLifeYears} years` : null],
                ["Environment", label(ENVIRONMENT, a.environment)],
                ["Expected replacement", p.derived.replacement.date ? formatDate(p.derived.replacement.date) : null],
                ["Warranty start", a.warrantyStartDate ? formatDate(a.warrantyStartDate) : null],
                ["Warranty expiry", a.warrantyExpiryDate ? formatDate(a.warrantyExpiryDate) : null],
                ["Decommissioning", a.decommissioningDate ? formatDate(a.decommissioningDate) : null],
                ["Disposal", a.disposalDate ? formatDate(a.disposalDate) : null],
              ]}
            />
          </Card>
          <Card title="Procurement, ownership and cost">
            <DL
              items={[
                ["Supplier", a.supplier],
                ["PO number", a.purchaseOrderNo],
                ["Procurement date", a.procurementDate ? formatDate(a.procurementDate) : null],
                ["Purchase cost", money(a.purchaseCost, a.currency)],
                ["Installation cost", money(a.installationCost, a.currency)],
                ["Commissioning cost", money(a.commissioningCost, a.currency)],
                ["Replacement cost", money(a.replacementCost, a.currency)],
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

      {tab === "condition" && (
        <div className="grid items-start gap-5 lg:grid-cols-3">
          <Card title="Condition history" className="lg:col-span-2" pad={false}>
            {assessments.length === 0 ? (
              <p className="p-5 text-sm text-muted">No condition assessments yet. Record one to give the asset a dated, evidenced grade.</p>
            ) : (
              <ul className="divide-y divide-line">
                {assessments.map(({ a: x, by }) => (
                  <li key={x.id} className={`flex gap-3 px-5 py-3.5 text-sm ${x.voidedAt ? "opacity-60" : ""}`}>
                    <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-base font-semibold ${x.voidedAt ? "bg-slate-200 line-through" : x.grade >= 4 ? "bg-red-100 text-red-800" : x.grade === 3 ? "bg-amber-100 text-amber-900" : "bg-brand-100 text-brand-700"}`}>{x.grade}</span>
                    <div className="min-w-0 flex-1">
                      <p className={x.voidedAt ? "line-through" : "font-medium"}>
                        {CONDITION_GRADE_LABEL[x.grade]} · {formatDate(x.assessedOn)} · {label(ASSESSMENT_METHOD, x.method)}
                      </p>
                      {x.notes && <p className="mt-0.5">{x.notes}</p>}
                      <p className="mt-0.5 text-xs text-muted">
                        {x.assessor ? `${x.assessor} · ` : ""}recorded by {by ?? "—"} {dt(x.createdAt)}
                      </p>
                      {x.voidedAt && <p className="mt-0.5 text-xs text-red-700">Voided {dt(x.voidedAt)}: {x.voidReason}</p>}
                    </div>
                    {!x.voidedAt && can("condition:edit") && <VoidButton kind="assessment" id={x.id} assetId={a.id} />}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {can("condition:create") && (
            <Card title="Record a condition assessment">
              <AssessmentForm assetId={a.id} today={today} />
              <p className="mt-3 text-xs text-muted">The newest assessment sets the asset&apos;s condition.</p>
            </Card>
          )}
        </div>
      )}

      {tab === "inspections" && (
        <div className="grid items-start gap-5 lg:grid-cols-3">
          <Card title="Inspections" className="lg:col-span-2" pad={false}>
            {insp.length === 0 ? (
              <p className="p-5 text-sm text-muted">No inspections recorded.</p>
            ) : (
              <ul className="divide-y divide-line">
                {insp.map(({ i: x, by }) => (
                  <li key={x.id} className={`flex gap-3 px-5 py-3.5 text-sm ${x.voidedAt ? "opacity-60" : ""}`}>
                    <div className="min-w-0 flex-1">
                      <div className={`flex flex-wrap items-center gap-2 ${x.voidedAt ? "line-through" : ""}`}>
                        <span className="font-medium">{INSPECTION_TYPE[x.inspectionType]}</span>
                        <span className="text-muted">{formatDate(x.inspectedOn)}</span>
                        <Badge tone={RESULT_TONE[x.result]}>{INSPECTION_RESULT[x.result]}</Badge>
                        {x.nextDueOn && !x.voidedAt && <Badge tone={x.nextDueOn < today ? "red" : "gray"}>Next due {formatDate(x.nextDueOn)}</Badge>}
                      </div>
                      {x.findings && <p className="mt-0.5">{x.findings}</p>}
                      <p className="mt-0.5 text-xs text-muted">
                        {[x.company, x.inspector, x.certificateNo && `Cert ${x.certificateNo}`].filter(Boolean).join(" · ")}
                        {(x.company || x.inspector || x.certificateNo) && " · "}recorded by {by ?? "—"}
                      </p>
                      {x.voidedAt && <p className="mt-0.5 text-xs text-red-700">Voided {dt(x.voidedAt)}: {x.voidReason}</p>}
                    </div>
                    {!x.voidedAt && can("inspections:edit") && <VoidButton kind="inspection" id={x.id} assetId={a.id} />}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {can("inspections:create") && (
            <Card title="Record an inspection">
              <InspectionForm assetId={a.id} today={today} />
              <p className="mt-3 text-xs text-muted">Attach the certificate on the Documents tab and link it to this inspection.</p>
            </Card>
          )}
        </div>
      )}

      {tab === "documents" && (
        <div className="grid items-start gap-5 lg:grid-cols-3">
          <Card title="Documents and photos" className="lg:col-span-2" pad={false}>
            {docs.length === 0 ? (
              <p className="p-5 text-sm text-muted">No documents yet.</p>
            ) : (
              <>
                {docs.some((d) => d.d.contentType.startsWith("image/") && d.d.contentType !== "image/heic") && (
                  <div className="grid grid-cols-3 gap-2 border-b border-line p-3 sm:grid-cols-4">
                    {docs
                      .filter((d) => d.d.contentType.startsWith("image/") && d.d.contentType !== "image/heic")
                      .map(({ d }) => (
                        <a key={d.id} href={`/api/documents/${d.id}`} target="_blank" rel="noopener" className="block aspect-square overflow-hidden rounded-md border border-line bg-slate-50">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={`/api/documents/${d.id}`} alt={d.title} loading="lazy" className="h-full w-full object-cover" />
                        </a>
                      ))}
                  </div>
                )}
                <ul className="divide-y divide-line">
                  {docs.map(({ d, by }) => (
                    <li key={d.id} className="flex items-center gap-3 px-5 py-3 text-sm">
                      <div className="min-w-0 flex-1">
                        <a href={`/api/documents/${d.id}`} target="_blank" rel="noopener" className="font-medium text-brand-600 hover:underline">
                          {d.title}
                        </a>
                        <p className="text-xs text-muted">
                          {DOCUMENT_KIND[d.kind]} · {d.fileName} · {kb(d.sizeBytes)} · {by ?? "—"} {dt(d.createdAt)}
                        </p>
                      </div>
                      <a href={`/api/documents/${d.id}?download=1`} className="text-xs text-brand-600 hover:underline">Download</a>
                      {can("documents:delete") && <ArchiveDocumentButton id={d.id} assetId={a.id} title={d.title} />}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Card>
          {can("documents:create") && (
            <div className="space-y-4">
              <Card title="Site photo">
                <TakePhotoForm assetId={a.id} />
              </Card>
              <Card title="Upload documents">
                <UploadForm
                  assetId={a.id}
                  accept={ACCEPT_ATTR}
                  acceptedText={ACCEPTED_FILES}
                  inspections={insp.filter((x) => !x.i.voidedAt).map((x) => [x.i.id, `${INSPECTION_TYPE[x.i.inspectionType]} ${formatDate(x.i.inspectedOn)}`] as [string, string])}
                  warranties={wars.filter((x) => !x.archivedAt).map((x) => [x.id, `${x.provider} to ${formatDate(x.endDate)}`] as [string, string])}
                />
              </Card>
            </div>
          )}
        </div>
      )}

      {tab === "maintenance" && (
        <div className="space-y-4">
          <div className="flex flex-wrap justify-end gap-2">
            {can("service_records:create") && <PastServiceDialog assetId={a.id} contractors={contractorOpts} today={today} maintainable={a.maintenanceClass === "maintainable"} />}
            {can("maintenance:create") && <LinkButton variant="primary" href={`/work-orders/new?asset=${a.id}`}>Raise work order</LinkButton>}
          </div>
          {actor.permissions.has("ppm:view") && (
            <Card
              title="PPM schedules"
              pad={false}
              actions={maintCanEdit && a.maintenanceClass === "maintainable" ? <ScheduleDialog assetId={a.id} contractors={contractorOpts} people={people} leadDays={defaults.leadDays} today={today} /> : undefined}
            >
              {a.maintenanceClass !== "maintainable" ? (
                <p className="p-5 text-sm text-muted">This asset is non-maintainable, so it gets no planned maintenance. Breakdowns and inspections can still be recorded as work orders.</p>
              ) : schedules.length === 0 ? (
                <p className="p-5 text-sm text-muted">No PPM schedule yet.{maintCanEdit ? " Add one to have work orders raised automatically before each due date." : ""}</p>
              ) : (
                <ul className="divide-y divide-line">
                  {schedules.map((r) => (
                    <li key={r.s.id} className="flex flex-wrap items-center gap-3 px-5 py-3.5 text-sm">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium">
                          {r.s.title} {!r.s.active && <Badge tone="gray">Paused</Badge>} {r.overdue && <Badge tone="red">Overdue</Badge>}
                        </p>
                        <p className="text-xs text-muted">
                          {r.s.frequency} · {workTypeLabel(r.s.workType)} · next due {formatDate(r.s.nextDueOn)} · {r.contractorName ?? "In-house"}
                        </p>
                        {!r.s.active && r.s.pausedReason && <p className="text-xs text-amber-800">{r.s.pausedReason}</p>}
                        {r.openWorkOrder && (
                          <Link href={`/work-orders/${r.openWorkOrder.id}`} className="mt-1 inline-flex items-center gap-2 text-xs text-brand-600 hover:underline">
                            <span className="font-mono">{r.openWorkOrder.woNumber}</span> <WorkStatusBadge v={r.openWorkOrder.status} />
                          </Link>
                        )}
                      </div>
                      {maintCanEdit && (
                        <div className="flex items-center gap-1">
                          <ScheduleDialog
                            assetId={a.id}
                            schedule={{ id: r.s.id, title: r.s.title, workType: r.s.workType, frequency: r.s.frequency, nextDueOn: r.s.nextDueOn, leadDays: r.s.leadDays, contractorId: r.s.contractorId, assigneeId: r.s.assigneeId, tasks: r.s.tasks, estimatedHours: r.s.estimatedHours }}
                            contractors={contractorOpts}
                            people={people}
                            leadDays={defaults.leadDays}
                            today={today}
                          />
                          {r.s.active ? <PauseScheduleButton id={r.s.id} assetId={a.id} /> : <ResumeScheduleButton id={r.s.id} assetId={a.id} />}
                          <ArchiveScheduleButton id={r.s.id} assetId={a.id} />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
          <Card title="Work orders and service history" pad={false} actions={wos && wos.total > wos.rows.length ? <Link href={`/work-orders?assetId=${a.id}&status=all`} className="text-sm text-brand-600 hover:underline">All {wos.total}</Link> : undefined}>
            {!wos || wos.rows.length === 0 ? (
              <p className="p-5 text-sm text-muted">No work orders or service records for this asset yet.</p>
            ) : (
              <ul className="divide-y divide-line">
                {wos.rows.map((r) => (
                  <li key={r.wo.id}>
                    <Link href={`/work-orders/${r.wo.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3.5 text-sm hover:bg-slate-50">
                      <span className="font-mono text-xs text-brand-600">{r.wo.woNumber}</span>
                      <span className="min-w-0 flex-1 font-medium">{r.wo.title}</span>
                      <span className="text-xs text-muted">{workTypeLabel(r.wo.workType)}</span>
                      <PriorityBadge v={r.wo.priority} />
                      <WorkStatusBadge v={r.wo.status} />
                      {r.overdue && <Badge tone="red">Overdue</Badge>}
                      <span className="w-full text-xs text-muted">
                        Reported {formatDate(r.wo.reportedOn)}
                        {r.wo.completedOn && ` · completed ${formatDate(r.wo.completedOn)}`}
                        {r.wo.isHistorical && " · past record"}
                        {Number(r.wo.totalCost) > 0 && ` · ${money(Number(r.wo.totalCost), r.wo.currency)}`}
                        {r.contractorName && ` · ${r.contractorName}`}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}

      {tab === "finance" && fin && (
        <div className="space-y-4">
          <StatStrip className="mb-0">
            {(
              [
                ["Capital cost", fin.capital.known ? money(fin.capital.total, fin.currency) : "Unknown", fin.capital.known ? "Purchase + installation + commissioning" : "No purchase cost on the asset"],
                [
                  "Book value today",
                  fin.depreciation.known ? money(fin.depreciation.bookValue, fin.currency) : "Unknown",
                  fin.depreciation.known
                    ? `Straight line, ${money(fin.depreciation.annual, fin.currency)} a year, ${fin.depreciation.yearsElapsed} of ${fin.depreciation.lifeYears} years`
                    : `Needs ${fin.depreciation.missing.join(", ")}`,
                ],
                [
                  "Maintenance, last 12 months",
                  fin.maintenance.lifetime ? money(fin.maintenance.last12, fin.currency) : "None recorded",
                  fin.maintenance.lifetime ? `${money(fin.maintenance.lifetime, fin.currency)} over ${fin.maintenance.workOrders} verified work order${fin.maintenance.workOrders === 1 ? "" : "s"}` : "Comes from verified work orders",
                ],
                [
                  "Repair spend vs replacement",
                  fin.repairRatio12 == null ? "—" : `${fin.repairRatio12}%`,
                  fin.replacementCost ? `Of ${money(fin.replacementCost, fin.currency)} (${fin.replacementCostSource}), last 12 months` : "No replacement or purchase cost",
                ],
                ["Total cost of ownership", fin.totalCostOfOwnership || fin.capital.known ? money(fin.totalCostOfOwnership, fin.currency) : "Unknown", "Capital, upgrades, maintenance and other costs, less income"],
              ] as const
            ).map(([k, v, note]) => (
              <Stat key={k} label={k} value={<span className="text-xl">{v}</span>} note={note} />
            ))}
          </StatStrip>

          <div className="grid items-start gap-5 lg:grid-cols-3">
            <Card title="Costs by year" pad={false} className="lg:col-span-2">
              {!fin.byYear.some((y) => y.maintenance || y.otherCosts || y.income) ? (
                <p className="p-5 text-sm text-muted">Nothing spent on this asset yet. Verified work orders and recorded costs are added up here by year.</p>
              ) : (
              <Table>
                <thead>
                  <tr>
                    <th className={th}>Year</th>
                    <th className={`${th} text-right`}>Maintenance (work orders)</th>
                    <th className={`${th} text-right`}>Other costs</th>
                    <th className={`${th} text-right`}>Income</th>
                  </tr>
                </thead>
                <tbody>
                  {fin.byYear.slice(fin.byYear.findIndex((y) => y.maintenance || y.otherCosts || y.income)).map((y) => (
                    <tr key={y.year}>
                      <td className={td}>{y.year}</td>
                      <td className={`${td} text-right`}>{y.maintenance ? money(y.maintenance, fin.currency) : "—"}{y.workOrders ? <span className="ml-1 text-xs text-muted">({y.workOrders})</span> : null}</td>
                      <td className={`${td} text-right`}>{y.otherCosts ? money(y.otherCosts, fin.currency) : "—"}</td>
                      <td className={`${td} text-right`}>{y.income ? money(y.income, fin.currency) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              )}
            </Card>

            <div className="space-y-4">
              {actor.permissions.has("replacement:view") && (
                <Card title="Replacement plan" actions={!openPlan && planDef && a.operationalStatus !== "disposed" ? <PlanDialog assetId={a.id} defaults={planDef} currency={a.currency} /> : undefined}>
                  {openPlan ? (
                    <div className="space-y-2 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <PlanStatusBadge v={openPlan.p.status} /> <PlanPriorityBadge v={openPlan.p.priority} />
                        <span className="font-medium tabular-nums">{openPlan.p.plannedYear}</span>
                        <span className="tabular-nums">{money(openPlan.p.estimatedCost, openPlan.p.currency)}</span>
                      </div>
                      <p>{openPlan.p.justification}</p>
                      {openPlan.p.statusReason && <p className="text-xs text-amber-800">{openPlan.p.statusReason}</p>}
                      <p className="text-xs text-muted">
                        Proposed by {openPlan.proposedByName ?? "—"}
                        {openPlan.approvedByName && ` · approved by ${openPlan.approvedByName}`}
                        {openPlan.p.budgetRef && ` · ${openPlan.p.budgetRef}`}
                      </p>
                      {openPlan.actions.approveBlockedOwn && <p className="text-xs text-amber-800">You proposed this, so someone else approves it.</p>}
                      <div className="flex flex-wrap gap-1 pt-1">
                        {openPlan.actions.approve && <ApprovePlanButton id={openPlan.p.id} assetId={a.id} />}
                        {openPlan.actions.order && <OrderPlanButton id={openPlan.p.id} assetId={a.id} />}
                        {openPlan.actions.complete && <CompletePlanDialog id={openPlan.p.id} assetId={a.id} today={today} candidates={replOpts} />}
                        {openPlan.actions.edit && (
                          <PlanDialog assetId={a.id} currency={openPlan.p.currency} plan={{ id: openPlan.p.id, plannedYear: openPlan.p.plannedYear, estimatedCost: openPlan.p.estimatedCost, priority: openPlan.p.priority, justification: openPlan.p.justification, proposedSpec: openPlan.p.proposedSpec, budgetRef: openPlan.p.budgetRef }} />
                        )}
                        {openPlan.actions.defer && <DeferPlanDialog id={openPlan.p.id} assetId={a.id} year={openPlan.p.plannedYear} />}
                        {openPlan.actions.cancel && <CancelPlanButton id={openPlan.p.id} assetId={a.id} />}
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-muted">No open replacement plan.{planDef ? ` The engine puts replacement around ${planDef.plannedYear}.` : ""}</p>
                  )}
                  {plans.filter((x) => x !== openPlan).length > 0 && (
                    <ul className="mt-3 space-y-1 border-t border-line pt-2 text-xs text-muted">
                      {plans
                        .filter((x) => x !== openPlan)
                        .map((x) => (
                          <li key={x.p.id}>
                            <PlanStatusBadge v={x.p.status} /> {x.p.plannedYear} · {money(x.p.actualCost ?? x.p.estimatedCost, x.p.currency)}
                            {x.p.statusReason && ` · ${x.p.statusReason}`}
                          </li>
                        ))}
                    </ul>
                  )}
                </Card>
              )}
              {actor.permissions.has("disposal:view") && (
                <Card
                  title="Disposal"
                  actions={!openDisposal && a.operationalStatus !== "disposed" && can("disposal:create") ? <LinkButton href={`/disposals/new?asset=${a.id}`} size="sm">Request disposal</LinkButton> : undefined}
                >
                  {disposals.length === 0 ? (
                    <p className="text-sm text-muted">No disposal requested.</p>
                  ) : (
                    <ul className="space-y-2 text-sm">
                      {disposals.map((x) => (
                        <li key={x.d.id}>
                          <Link href={`/disposals/${x.d.id}`} className="flex flex-wrap items-center gap-2 hover:underline">
                            <DisposalStatusBadge v={x.d.status} />
                            <span>{DISPOSAL_REASON[x.d.reason]}</span>
                            <span className="text-xs text-muted">· {DISPOSAL_METHOD[x.d.method]} · {formatDate(x.d.disposedOn ?? x.d.createdAt.toISOString().slice(0, 10))}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              )}
            </div>
          </div>

          <Card title="Financial records" pad={false} actions={can("financials:create") ? <FinancialEntryDialog assetId={a.id} currency={a.currency} today={today} /> : undefined}>
            {fin.entries.length === 0 ? (
              <p className="p-5 text-sm text-muted">No costs recorded beyond the purchase and work orders.</p>
            ) : (
              <ul className="divide-y divide-line">
                {fin.entries.map((e) => (
                  <li key={e.id} className={cx("flex flex-wrap items-center gap-3 px-5 py-3 text-sm", e.voidedAt && "opacity-60")}>
                    <div className="min-w-0 flex-1">
                      <p className={cx("font-medium", e.voidedAt && "line-through")}>
                        {FINANCIAL_ENTRY_TYPE[e.entryType]} · <span className="tabular-nums">{e.entryType === "disposal_proceeds" ? "+" : ""}{money(e.amount, e.currency)}</span>
                      </p>
                      <p className="text-xs text-muted">
                        {formatDate(e.entryDate)} · {e.description}
                        {e.reference && ` · ${e.reference}`}
                        {e.supplier && ` · ${e.supplier}`} · {e.byName}
                      </p>
                      {e.voidedAt && <p className="text-xs text-red-700">Voided: {e.voidReason}</p>}
                      {e.otherCurrency && <p className="text-xs text-amber-800">In {e.currency}, not added to the totals</p>}
                    </div>
                    {!e.voidedAt && !e.disposalId && can("financials:edit") && <VoidEntryButton id={e.id} assetId={a.id} />}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <p className="text-xs text-muted">
            Book value is straight-line from the capital cost over the asset&apos;s useful life to a {fin.residualValuePct}% residual (Financial rules). Capital improvements are counted in the cost of ownership, not depreciated separately.
          </p>
        </div>
      )}

      {tab === "warranty" && (
        <div className="space-y-4">
          {can("warranty:create") && (
            <div className="flex justify-end">
              <WarrantyDialog assetId={a.id} />
            </div>
          )}
          {wars.length === 0 && <Card><p className="text-sm text-muted">No warranty records. The asset&apos;s warranty dates can still be set on the asset form until the first record is added; after that they follow these records.</p></Card>}
          {wars.map((x) => {
            const state = x.archivedAt ? ["Archived", "gray"] : x.endDate < today ? ["Expired", "red"] : x.startDate > today ? ["Not started", "blue"] : ["Active", "green"];
            return (
              <Card
                key={x.id}
                title={
                  <span className="flex flex-wrap items-center gap-2">
                    {x.provider} <Badge tone={state[1] as "gray"}>{state[0]}</Badge>
                  </span>
                }
                actions={
                  !x.archivedAt && (
                    <div className="flex gap-1">
                      {can("warranty:create") && x.endDate >= today && x.startDate <= today && <ClaimDialog assetId={a.id} warrantyId={x.id} today={today} />}
                      {can("warranty:edit") && <WarrantyDialog assetId={a.id} w={x} />}
                      {can("warranty:delete") && <ArchiveWarrantyButton id={x.id} assetId={a.id} />}
                    </div>
                  )
                }
              >
                <DL items={[["Period", `${formatDate(x.startDate)} to ${formatDate(x.endDate)}`], ["Reference", x.reference], ["Claims contact", x.contact], ["Coverage", x.coverage], ["Notes", x.notes]]} />
                {x.claims.length > 0 && (
                  <div className="mt-4">
                    <h4 className="mb-1 text-sm font-semibold">Claims</h4>
                    <ul className="divide-y divide-line rounded-md border border-line">
                      {x.claims.map((c) => (
                        <li key={c.id} className="flex gap-3 px-3 py-2 text-sm">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span>{formatDate(c.raisedOn)}</span>
                              <Badge tone={CLAIM_TONE[c.status]}>{WARRANTY_CLAIM_STATUS[c.status]}</Badge>
                              {c.claimRef && <span className="text-xs text-muted">Ref {c.claimRef}</span>}
                            </div>
                            <p>{c.description}</p>
                            {c.outcome && <p className="text-xs text-muted">Outcome: {c.outcome}{c.closedOn ? ` (${formatDate(c.closedOn)})` : ""}</p>}
                          </div>
                          {can("warranty:edit") && c.status !== "closed" && <ClaimUpdateDialog assetId={a.id} claim={c} />}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {tab === "lifecycle" && (
        <div className="grid gap-5 lg:grid-cols-3">
          <Card title="Timeline" className="lg:col-span-2">
            <ol className="relative space-y-4 border-l border-line pl-5">
              {p.events.map((e) => (
                <li key={e.id} className="relative">
                  <span className="absolute -left-[25px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-brand-500 ring-1 ring-line" />
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{LIFECYCLE_EVENT[e.eventType]}</span>
                    <span className="text-xs text-muted">{formatDate(e.eventDate)}</span>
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
            <p className="p-5 text-sm text-muted">No changes recorded.</p>
          ) : (
            <ul className="divide-y divide-line">
              {p.history.map((h) => (
                <li key={h.id} className="px-5 py-3.5 text-sm">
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
