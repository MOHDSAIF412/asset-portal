import Link from "next/link";
import { redirect } from "next/navigation";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { registerSummary } from "@/server/services/dashboard";
import { Alert, Card, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { CONDITION, CRITICALITY, OPERATIONAL_STATUS, LIFECYCLE_STAGE } from "@/lib/domain";

export const metadata = { title: "Dashboard" };

function Kpi({ label, value, href, note }: { label: string; value: number; href?: string; note?: string }) {
  const body = (
    <>
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value.toLocaleString()}</p>
      {note && <p className="mt-0.5 text-xs text-muted">{note}</p>}
    </>
  );
  return href ? (
    <Link href={href} className="rounded-lg border border-line bg-white p-4 transition-colors hover:border-brand-500">{body}</Link>
  ) : (
    <div className="rounded-lg border border-line bg-white p-4">{body}</div>
  );
}

function Bars({ rows, total, hrefFor }: { rows: { key: string; label: string; n: number }[]; total: number; hrefFor: (k: string) => string }) {
  if (!total) return <p className="text-sm text-muted">No assets yet.</p>;
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.key}>
          <Link href={hrefFor(r.key)} className="group block">
            <div className="flex justify-between text-sm">
              <span className="group-hover:text-brand-600">{r.label}</span>
              <span className="tabular-nums text-muted">{r.n.toLocaleString()}</span>
            </div>
            <div className="mt-1 h-1.5 rounded bg-slate-100">
              <div className="h-1.5 rounded bg-brand-500" style={{ width: `${total ? Math.max(1, (r.n / total) * 100) : 0}%` }} />
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ pw?: string }> }) {
  const actor = await requireActor();
  if (!actor.permissions.has("dashboard:view")) redirect(actor.permissions.has("assets:view") ? "/assets" : "/forbidden");
  const s = await registerSummary(db, actor);
  const sp = await searchParams;
  const t = s.totals.total;
  const fromMap = (m: Record<string, number>, labels: Record<string, string>) => Object.entries(labels).map(([key, label]) => ({ key, label, n: m[key] ?? 0 })).filter((r) => r.n > 0);
  return (
    <>
      <PageHeader title="Dashboard" subtitle={actor.allLocations ? "All locations" : "Your assigned locations"} actions={actor.permissions.has("assets:create") ? <LinkButton variant="primary" href="/assets/new">Add asset</LinkButton> : undefined} />
      {sp.pw && <div className="mb-4"><Alert tone="green">Password changed.</Alert></div>}
      {t === 0 ? (
        <Card>
          <EmptyState title="The asset register is empty" action={actor.permissions.has("import_export:create") ? <LinkButton variant="primary" href="/assets/import">Import your register</LinkButton> : undefined}>
            Set up locations and categories, then add assets one by one or import them from Excel or CSV.
          </EmptyState>
        </Card>
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
            <Kpi label="Total assets" value={t} href="/assets" />
            <Kpi label="Maintainable" value={s.byClass.maintainable ?? 0} href="/assets?maintenanceClass=maintainable" />
            <Kpi label="Non-maintainable" value={s.byClass.non_maintainable ?? 0} href="/assets?maintenanceClass=non_maintainable" />
            <Kpi label="Criticality: critical" value={s.byCriticality.critical ?? 0} href="/assets?criticality=critical" />
            <Kpi label="Under repair" value={s.byStatus.under_repair ?? 0} href="/assets?operationalStatus=under_repair" />
            <Kpi label="Out of service" value={s.byStatus.out_of_service ?? 0} href="/assets?operationalStatus=out_of_service" />
            <Kpi label="Condition not assessed" value={s.byCondition.not_assessed ?? 0} href="/assets?condition=not_assessed" />
            <Kpi label="Poor condition" value={s.byCondition.poor ?? 0} href="/assets?condition=poor" />
            <Kpi label="Critical condition" value={s.byCondition.critical ?? 0} href="/assets?condition=critical" />
            <Kpi label="Warranty expired" value={s.totals.warrantyExpired} href="/assets?warranty=expired" />
            <Kpi label="Warranty ending ≤ 90 days" value={s.totals.warrantyExpiring} href="/assets?warranty=expiring" />
            <Kpi label="Critical equipment" href="/assets?criticalEquipment=yes" note="Flagged on the asset" value={s.totals.criticalEquip} />
          </div>
          <div className="grid gap-5 lg:grid-cols-3">
            <Card title="Operational status">
              <Bars rows={fromMap(s.byStatus, OPERATIONAL_STATUS)} total={t} hrefFor={(k) => `/assets?operationalStatus=${k}`} />
            </Card>
            <Card title="Physical condition">
              <Bars rows={fromMap(s.byCondition, CONDITION)} total={t} hrefFor={(k) => `/assets?condition=${k}`} />
            </Card>
            <Card title="Criticality">
              <Bars rows={fromMap(s.byCriticality, CRITICALITY)} total={t} hrefFor={(k) => `/assets?criticality=${k}`} />
            </Card>
            <Card title="By category">
              <Bars rows={s.byCategory.map((c) => ({ key: c.id, label: c.name, n: c.n }))} total={t} hrefFor={(k) => `/assets?categoryId=${k}`} />
            </Card>
            <Card title="By site">
              <Bars rows={s.bySite.map((c) => ({ key: c.locationId, label: c.label, n: c.n }))} total={t} hrefFor={(k) => `/assets?locationId=${k}`} />
            </Card>
            <Card title="Lifecycle stage">
              <Bars rows={fromMap(s.byStage, LIFECYCLE_STAGE)} total={t} hrefFor={(k) => `/assets?lifecycleStage=${k}`} />
            </Card>
          </div>
          <Card title="Missing information">
            <ul className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <li><Link href="/assets?missing=dates" className="hover:text-brand-600"><span className="font-semibold tabular-nums">{s.totals.noDates}</span> <span className="text-muted">without any service date</span></Link></li>
              <li><Link href="/assets?missing=life" className="hover:text-brand-600"><span className="font-semibold tabular-nums">{s.totals.noLife}</span> <span className="text-muted">without a useful life</span></Link></li>
              <li><Link href="/assets?missing=serial" className="hover:text-brand-600"><span className="font-semibold tabular-nums">{s.totals.noSerial}</span> <span className="text-muted">maintainable without a serial number</span></Link></li>
              <li><Link href="/assets?missing=manufacturer" className="hover:text-brand-600"><span className="font-semibold tabular-nums">{s.totals.noMake}</span> <span className="text-muted">without a manufacturer</span></Link></li>
            </ul>
            <p className="mt-3 text-xs text-muted">PPM due/overdue, maintenance cost, downtime and replacement forecast appear once maintenance records and the lifecycle engine arrive (Phases 2–4).</p>
          </Card>
        </div>
      )}
    </>
  );
}
