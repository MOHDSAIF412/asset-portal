import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronRight, CircleCheck } from "lucide-react";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { registerSummary } from "@/server/services/dashboard";
import { portfolioSummary } from "@/server/services/lifecycle";
import { maintenanceStats } from "@/server/services/work-orders";
import { ppmStats } from "@/server/services/ppm";
import { dueInspections } from "@/server/services/inspections";
import { stockShortCount } from "@/server/services/stock";
import { disposalStats } from "@/server/services/disposals";
import { HealthRing } from "@/components/health";
import { DecisionBand, STAGE_COLOR, STAGE_ORDER } from "@/components/lifecycle-charts";
import { Alert, Card, cx, EmptyState, LinkButton, PageHeader, Stat, StatStrip } from "@/components/ui";
import { ConditionMatrix } from "@/components/condition-matrix";
import { OPERATIONAL_STATUS } from "@/lib/domain";
import { STAGE_LABEL } from "@/lib/engine";

export const metadata = { title: "Dashboard" };

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** Horizontal bars; the longest bar fills the track so small registers still read clearly. */
function Bars({ rows, hrefFor, color }: { rows: { key: string; label: string; title?: string; n: number }[]; hrefFor: (k: string) => string; color?: Record<string, string> }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <ul className="-mx-2">
      {rows.map((r) => (
        <li key={r.key}>
          <Link href={hrefFor(r.key)} title={r.title} className="grid grid-cols-[minmax(0,8.5rem)_minmax(0,1fr)_2.5rem] items-center gap-3 rounded-md px-2 py-1.5 text-sm leading-snug hover:bg-slate-50 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_2.5rem]">
            <span className="line-clamp-2">{r.label}</span>
            <span className="h-2.5"><span className="block h-full min-w-1 rounded-r" style={{ width: `${(r.n / max) * 100}%`, background: color?.[r.key] ?? "#1A8578" }} /></span>
            <span className="text-right font-semibold">{r.n.toLocaleString()}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

const STATUS_COLOR = { standby: "#8D9B97", under_repair: "#D9AE1E", out_of_service: "#C4321F", decommissioned: "#C3CECB", disposed: "#C3CECB", lost: "#7A5CC9" };

type Task = { n: number; label: string; href: string; late?: boolean };

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ pw?: string }> }) {
  const actor = await requireActor();
  if (!actor.permissions.has("dashboard:view")) redirect(actor.permissions.has("assets:view") ? "/assets" : "/forbidden");
  const has = (p: Parameters<typeof actor.permissions.has>[0]) => actor.permissions.has(p);
  const s = await registerSummary(db, actor);
  const life = has("lifecycle:view") ? await portfolioSummary(db, actor) : null;
  const due = has("inspections:view") ? await dueInspections(db, actor, { days: 30 }) : null;
  const mnt = has("maintenance:view") ? await maintenanceStats(db, actor) : null;
  const ppm = has("ppm:view") ? await ppmStats(db, actor) : null;
  const disp = has("disposal:view") ? await disposalStats(db, actor) : null;
  const short = has("stock:view") ? await stockShortCount(db, actor) : 0;
  const sp = await searchParams;
  const t = s.totals.total;
  const fromMap = (m: Record<string, number>, labels: Record<string, string>) => Object.entries(labels).map(([key, label]) => ({ key, label, n: m[key] ?? 0 })).filter((r) => r.n > 0);

  // Only what needs someone to act. Zeros are left out, so a short list means a quiet day.
  const tasks: Task[] = [
    { n: mnt?.overdue ?? 0, label: "Work orders overdue", href: "/work-orders?overdue=1", late: true },
    { n: ppm?.overdue ?? 0, label: "PPM visits overdue", href: "/ppm?due=overdue", late: true },
    { n: due?.filter((d) => d.overdue).length ?? 0, label: "Inspections overdue", href: "/inspections", late: true },
    { n: s.byStatus.out_of_service ?? 0, label: "Assets out of service", href: "/assets?operationalStatus=out_of_service", late: true },
    { n: s.byCondition.critical ?? 0, label: "Assets in critical condition", href: "/assets?condition=critical", late: true },
    { n: life?.byRecommendation.replace ?? 0, label: "Assets to replace now", href: "/assets?recommendation=replace&sort=risk&dir=desc", late: true },
    { n: s.byStatus.under_repair ?? 0, label: "Assets under repair", href: "/assets?operationalStatus=under_repair" },
    { n: short, label: "Spare parts below minimum", href: "/spare-parts?show=short" },
    { n: mnt?.awaiting ?? 0, label: "Jobs awaiting verification", href: "/work-orders?status=completed" },
    { n: disp?.requested ?? 0, label: "Disposals awaiting approval", href: "/disposals?status=requested" },
    { n: due?.filter((d) => !d.overdue).length ?? 0, label: "Inspections due in 30 days", href: "/inspections?days=30" },
    { n: life?.byStage.beyond_design_life ?? 0, label: "Assets beyond design life", href: "/assets?stage=beyond_design_life&sort=risk&dir=desc" },
    { n: s.totals.warrantyExpiring, label: "Warranties ending in 90 days", href: "/assets?warranty=expiring" },
  ].filter((x) => x.n > 0);
  const gaps = [
    { n: s.byCondition.not_assessed ?? 0, label: "condition grade", href: "/assets?condition=not_assessed" },
    { n: s.totals.noDates, label: "service date", href: "/assets?missing=dates" },
    { n: s.totals.noLife, label: "useful life", href: "/assets?missing=life" },
    { n: s.totals.noSerial, label: "serial number", href: "/assets?missing=serial" },
    { n: s.totals.noMake, label: "manufacturer", href: "/assets?missing=manufacturer" },
  ].filter((x) => x.n > 0);
  const nonMaint = s.byClass.non_maintainable ?? 0;

  return (
    <>
      <PageHeader title="Dashboard" subtitle={actor.allLocations ? undefined : "Your assigned locations"} actions={has("assets:create") ? <LinkButton variant="primary" href="/assets/new">Add asset</LinkButton> : undefined} />
      {sp.pw && <div className="mb-4"><Alert tone="green">Password changed.</Alert></div>}
      {t === 0 ? (
        <Card>
          <EmptyState title="The asset register is empty" action={has("import_export:create") ? <LinkButton variant="primary" href="/assets/import">Import your register</LinkButton> : undefined}>
            Set up locations and categories, then add assets one by one or import them from Excel or CSV.
          </EmptyState>
        </Card>
      ) : (
        <div className="space-y-5">
          <div className="grid gap-5 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
            <section className="flex flex-col justify-between gap-8 rounded-lg bg-brand-900 p-6 text-white sm:p-8">
              <div className="flex items-center justify-between gap-4 sm:gap-6">
                <div className="min-w-0">
                  <Link href="/assets" className="group block">
                    <p className="text-sm text-white/75">Total assets</p>
                    <p className="mt-1 text-5xl font-semibold leading-none tracking-[-0.03em] group-hover:text-brand-200 sm:text-6xl">{t.toLocaleString()}</p>
                  </Link>
                  <p className="mt-3 text-sm text-white/75">
                    <Link href="/assets?maintenanceClass=maintainable" className="hover:text-white hover:underline">{(s.byClass.maintainable ?? 0).toLocaleString()} maintainable</Link>
                    {nonMaint > 0 && <>, <Link href="/assets?maintenanceClass=non_maintainable" className="hover:text-white hover:underline">{nonMaint.toLocaleString()} non-maintainable</Link></>}
                    {s.totals.criticalEquip > 0 && <>, <Link href="/assets?criticalEquipment=yes" className="hover:text-white hover:underline">{s.totals.criticalEquip.toLocaleString()} critical equipment</Link></>}
                  </p>
                </div>
                {life && <HealthRing h={life.averageHealth} size={132} className="max-sm:h-24 max-sm:w-24" onDark caption="health" />}
              </div>
              {life && <DecisionBand counts={life.byRecommendation} />}
            </section>

            <Card title="Needs attention" pad={false}>
              {tasks.length === 0 ? (
                <div className="flex items-center gap-3 px-5 py-8 text-sm">
                  <CircleCheck className="text-brand-500" aria-hidden /> Nothing is overdue or waiting for you.
                </div>
              ) : (
                <ul className="divide-y divide-line">
                  {tasks.slice(0, 7).map((x) => (
                    <li key={x.label}>
                      <Link href={x.href} className="group flex min-h-12 items-center gap-3 px-5 py-2 text-sm hover:bg-slate-50">
                        <span className={cx("grid h-7 min-w-8 place-items-center rounded-md px-1.5 font-semibold", x.late ? "bg-red-600 text-white" : "bg-slate-100 text-ink")}>{x.n.toLocaleString()}</span>
                        <span className="flex-1">{x.label}</span>
                        <ChevronRight size={16} className="text-slate-400 group-hover:text-brand-600" aria-hidden />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          {(mnt || ppm) && (
            <StatStrip>
              {mnt && <Stat label="Open work orders" value={mnt.open.toLocaleString()} href="/work-orders" />}
              {ppm && <Stat label="PPM due in 30 days" value={ppm.due30.toLocaleString()} href="/ppm?due=30" />}
              {ppm && <Stat label="PPM compliance, 12 months" value={ppm.compliance == null ? "–" : `${Math.round(ppm.compliance * 100)}%`} note={ppm.due12 ? `${ppm.done12} of ${ppm.due12} done` : "No PPM due yet"} href="/ppm" />}
              {mnt && <Stat label="Breakdowns, 12 months" value={mnt.breakdowns12.toLocaleString()} href="/work-orders?workType=breakdown&status=all" />}
              {mnt && <Stat label="Downtime, 12 months" value={`${Math.round(mnt.downtime12).toLocaleString()} h`} href="/work-orders?status=closed" />}
            </StatStrip>
          )}

          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="Condition by criticality">
              <ConditionMatrix cells={s.matrix} />
            </Card>
            <Card title="Operational status">
              <Bars rows={fromMap(s.byStatus, OPERATIONAL_STATUS)} color={STATUS_COLOR} hrefFor={(k) => `/assets?operationalStatus=${k}`} />
              {life && (
                <>
                  <h2 className="mb-2.5 mt-4 border-t border-line pt-4 text-[15px] font-semibold">Life stage</h2>
                  <Bars rows={STAGE_ORDER.map((k) => ({ key: k, label: STAGE_LABEL[k], n: life.byStage[k] ?? 0 })).filter((r) => r.n > 0)} color={STAGE_COLOR} hrefFor={(k) => `/assets?stage=${k}&sort=risk&dir=desc`} />
                </>
              )}
            </Card>
            <Card title="Assets by category">
              <Bars rows={s.byCategory.map((c) => ({ key: c.id, label: c.name, n: c.n }))} hrefFor={(k) => `/assets?categoryId=${k}`} />
            </Card>
            <Card title="Assets by site">
              <Bars rows={s.bySite.map((c) => ({ key: c.locationId, label: c.label.split(" › ").pop()!, title: c.label, n: c.n }))} hrefFor={(k) => `/assets?locationId=${k}`} />
            </Card>
          </div>

          {gaps.length > 0 && (
            <p className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-muted">
              <span className="font-semibold text-ink">Gaps in the register</span>
              {gaps.map((g) => (
                <Link key={g.label} href={g.href} className="py-1 underline decoration-slate-300 underline-offset-4 hover:text-brand-600 hover:decoration-brand-500">{count(g.n, "asset")} without a {g.label}</Link>
              ))}
            </p>
          )}
        </div>
      )}
    </>
  );
}
