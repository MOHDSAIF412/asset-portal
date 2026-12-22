import Link from "next/link";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { can } from "@/server/actor";
import { DECISIONS, lifecycleDashboard, parseDashFilters } from "@/server/services/lifecycle-dashboard";
import { Card, LinkButton, PageHeader, Table, btnClass, cx, inputBase, td, th } from "@/components/ui";
import { HealthPill, HealthRing, RecBadge } from "@/components/health";
import { CriticalityBadge } from "@/components/status";
import { PrintButton } from "@/components/print-button";
import { CapexColumns, CategoryMix, DecisionDonut, HealthLifeScatter, Legend, LifeBands, LifeHistogram, MixBar, REC_COLOR, SectionTitle, pct } from "@/components/lifecycle-charts";
import { CRITICALITY } from "@/lib/domain";
import { RECOMMENDATION_LABEL, STAGE_LABEL, type Recommendation } from "@/lib/engine";
import { formatDate } from "@/lib/dates";

export const metadata = { title: "Lifecycle" };

const STAGE_ORDER = ["early_life", "useful_life", "ageing", "end_of_life", "beyond_design_life", "unknown_age"] as const;
const STAGE_COLOR: Record<string, string> = { early_life: "#9CCFC6", useful_life: "#4FA99C", ageing: "#0B6B62", end_of_life: "#EA8A2F", beyond_design_life: "#C4321F", unknown_age: "#C3CECB" };
const plural = (n: number, w: string) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`;

export default async function LifecyclePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const actor = await requireActor("lifecycle:view");
  const f = parseDashFilters(await searchParams);
  const d = await lifecycleDashboard(db, actor, f);
  // No money on this page by the user's choice: every figure is a count of assets.
  const capexAssets3 = d.capex ? d.capex.years.slice(0, 3).reduce((s, y) => s + y.estimateAssets + y.plans, 0) : 0;
  const base = [f.locationId && `locationId=${f.locationId}`, f.categoryId && `categoryId=${f.categoryId}`, f.criticality && `criticality=${f.criticality}`].filter(Boolean) as string[];
  const reg = (...extra: string[]) => `/assets?${[...base, ...extra].join("&")}`;
  const here = (key: string) => `/lifecycle?${[...base.filter((b) => !b.startsWith(key.split("=")[0] + "=")), key].join("&")}`;
  const scope = [d.filterLabels.location, d.filterLabels.category, f.criticality && `${CRITICALITY[f.criticality as keyof typeof CRITICALITY]} criticality`].filter(Boolean).join(" · ");
  const showCapex = Boolean(d.capex) && can(actor, "replacement:view");

  return (
    <div className="lifecycle-dash">
      <PageHeader
        title="Lifecycle"
        subtitle={<>{d.active.toLocaleString()} active assets{scope ? `, ${scope}` : ""}{d.retired > 0 && `, ${d.retired} retired not counted`}<span className="hidden print:inline">, as of {formatDate(new Date().toISOString().slice(0, 10))}</span></>}
        actions={
          <div className="flex gap-2 print:hidden">
            <LinkButton href="/reports/end-of-life">End-of-life report</LinkButton>
            <PrintButton className={btnClass("secondary")} />
          </div>
        }
      />
      <div className="space-y-5">
        {/* Filters ------------------------------------------------------- */}
        <form method="get" className="grid grid-cols-2 items-end gap-3 rounded-lg border border-line bg-white p-4 shadow-card sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_minmax(0,1fr)_auto] xl:grid-cols-[16rem_14rem_10rem_auto_1fr] print:hidden">
          <label className="col-span-2 text-[13px] font-medium text-slate-700 sm:col-span-1">
            Location
            <select name="locationId" defaultValue={f.locationId ?? ""} className={`${inputBase} mt-1.5 w-full`}>
              <option value="">All locations</option>
              {d.filterOptions.locations.map((o) => (
                <option key={o.id} value={o.id}>{`${"· ".repeat(Math.max(0, o.depth))}${o.code} ${o.label}`}</option>
              ))}
            </select>
          </label>
          <label className="min-w-0 text-[13px] font-medium text-slate-700">
            Category
            <select name="categoryId" defaultValue={f.categoryId ?? ""} className={`${inputBase} mt-1.5 w-full`}>
              <option value="">All categories</option>
              {d.filterOptions.categories.map((o) => (
                <option key={o.id} value={o.id}>{o.label}</option>
              ))}
            </select>
          </label>
          <label className="min-w-0 text-[13px] font-medium text-slate-700">
            Criticality
            <select name="criticality" defaultValue={f.criticality ?? ""} className={`${inputBase} mt-1.5 w-full`}>
              <option value="">All</option>
              {Object.entries(CRITICALITY).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
          </label>
          <button className={`${btnClass("primary")} max-sm:justify-self-start`}>Apply</button>
          {base.length > 0 && <Link href="/lifecycle" className="pb-2 text-sm text-muted hover:text-brand-600">Clear</Link>}
        </form>

        {/* Headline figures --------------------------------------------- */}
        <section className="flex flex-wrap items-center gap-x-10 gap-y-7 rounded-lg bg-brand-900 p-6 text-white sm:p-8 print:break-inside-avoid">
          <HealthRing h={d.kpi.avgHealth} size={132} onDark caption="health" />
          <div className="grid min-w-0 flex-1 basis-72 grid-cols-2 gap-x-8 gap-y-6 lg:grid-cols-4">
            <Hero value={d.kpi.replace} label="Replace now" href={reg("recommendation=replace", "sort=risk", "dir=desc")} />
            <Hero value={d.kpi.plan} label="Plan replacement" note={d.kpi.plan ? `${d.kpi.planNoPlan} without a plan` : undefined} href={reg("recommendation=plan", "sort=risk", "dir=desc")} />
            <Hero value={d.kpi.beyondLife} label="Beyond design life" note={d.kpi.beyondCritical ? `${d.kpi.beyondCritical} critical or high` : undefined} href={reg("stage=beyond_design_life", "sort=risk", "dir=desc")} />
            {showCapex && <Hero value={capexAssets3} label="Due within 3 years" href="/replacement" />}
          </div>
        </section>
        {(d.kpi.notAssessed > 0 || d.unknownLife > 0) && (
          <p className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
            <span className="font-semibold text-ink">Not scored fully</span>
            {d.kpi.notAssessed > 0 && <Link className="underline decoration-slate-300 underline-offset-4 hover:text-brand-600" href={reg("condition=not_assessed")}>{plural(d.kpi.notAssessed, "asset")} without a condition grade</Link>}
            {d.unknownLife > 0 && <Link className="underline decoration-slate-300 underline-offset-4 hover:text-brand-600" href={reg("stage=unknown_age")}>{plural(d.unknownLife, "asset")} without an install date</Link>}
          </p>
        )}

        {/* Decision donut + life stage ---------------------------------- */}
        <Panel>
          <div className="grid gap-8 lg:grid-cols-[1.2fr_1fr]">
          <div>
            <SectionTitle>Assets by decision</SectionTitle>
            <div className="flex flex-wrap items-center gap-5">
              <DecisionDonut data={d.byRec} total={d.active} href={(r) => reg(`recommendation=${r}`, "sort=risk", "dir=desc")} />
              <ul className="min-w-44 flex-1 space-y-2">
                {d.byRec.map((r) => (
                  <li key={r.rec}>
                    <Link href={reg(`recommendation=${r.rec}`, "sort=risk", "dir=desc")} className="group flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 text-sm"><span className="h-2.5 w-2.5 rounded-full" style={{ background: REC_COLOR[r.rec] }} aria-hidden />{RECOMMENDATION_LABEL[r.rec as Recommendation]}</span>
                      <span className="text-right text-[13px]">
                        <strong className="text-sm text-ink group-hover:text-brand-600">{r.n}</strong> <span className="text-muted">{d.active ? `· ${pct(r.n / d.active)}` : ""}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <div>
            <SectionTitle>Assets by life stage</SectionTitle>
            <ul className="space-y-2.5">
              {STAGE_ORDER.filter((st) => d.byStage[st]).map((st) => (
                <li key={st}>
                  <Link href={reg(`stage=${st}`)} className="group grid grid-cols-[8rem_1fr_2rem] items-center gap-3 text-sm">
                    <span className="text-slate-700 group-hover:text-brand-600">{STAGE_LABEL[st]}</span>
                    <span className="h-3.5 rounded-r" style={{ width: `${Math.max(2, (d.byStage[st] / Math.max(1, ...STAGE_ORDER.map((x) => d.byStage[x] ?? 0))) * 100)}%`, background: STAGE_COLOR[st] }} />
                    <strong className="text-right tabular-nums">{d.byStage[st]}</strong>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          </div>
        </Panel>

        {/* Value + life by category -------------------------------------- */}
        <div className="grid gap-5 lg:grid-cols-2">
          <Panel>
            <SectionTitle>Decisions by category</SectionTitle>
            <CategoryMix rows={d.categories.slice(0, 8).map((c) => ({ label: c.label, href: c.href ? here(c.href) : undefined, mix: c.mix, total: c.assets }))} />
          </Panel>
          <Panel>
            <SectionTitle note="average share of design life">Life used</SectionTitle>
            <LifeBands overhaul={d.thresholds.overhaulLifePct / 100} plan={d.thresholds.planLifePct / 100} rows={d.categories.slice(0, 8).map((c) => ({ label: c.label, href: c.href ? here(c.href) : undefined, value: c.avgLifeUsed, n: c.assets }))} />
          </Panel>
        </div>

        {/* Capex + remaining life ------------------------------------------- */}
        <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
          {showCapex && d.capex ? (
            <Panel>
              <SectionTitle note="assets due each year">10-year replacement plan</SectionTitle>
              <CapexColumns years={d.capex.years} href={(y) => reg(`replacementYear=${y}`, "sort=risk", "dir=desc")} />
            </Panel>
          ) : (
            <Panel>
              <SectionTitle>10-year replacement plan</SectionTitle>
              <p className="text-sm text-muted">Your role can&apos;t see replacement planning.</p>
            </Panel>
          )}
          <Panel>
            <SectionTitle note={d.unknownLife ? `${d.unknownLife} with unknown age left out` : undefined}>Remaining life</SectionTitle>
            <LifeHistogram buckets={d.lifeHist} />
          </Panel>
        </div>

        {/* Scatter ------------------------------------------------------- */}
        <Panel>
          <SectionTitle note={`${d.points.length} assets, select a dot to open one`}>Health against life used</SectionTitle>
          <div className="mb-2"><Legend items={DECISIONS.map((r) => [REC_COLOR[r], RECOMMENDATION_LABEL[r]])} /></div>
          {d.points.length ? <HealthLifeScatter points={d.points} overhaul={d.thresholds.overhaulLifePct / 100} plan={d.thresholds.planLifePct / 100} /> : <p className="text-sm text-muted">No asset has both a health score and a known age yet.</p>}
        </Panel>

        {/* Register by location ------------------------------------------- */}
        <div className="grid items-start gap-5 xl:grid-cols-2">
        <Card title={<>By {d.locationGroupLabel}</>} pad={false}>
          <RegisterTable rows={d.locations} here={here} />
        </Card>
        <Card title={<>By category</>} pad={false}>
          <RegisterTable rows={d.categories} here={here} />
        </Card>
        </div>

        {/* Highest risk ---------------------------------------------------- */}
        <Card title="Highest risk first" pad={false} actions={<span className="text-[13px] text-muted">from health and criticality</span>}>
          {d.top.length === 0 ? (
            <p className="p-5 text-sm text-muted">Nothing needs action under the current thresholds.</p>
          ) : (
            <Table>
              <thead>
                <tr>
                  {["Asset", "Criticality", "Location", "Health", "Life used", "Est. life left", "Plan", "Decision"].map((h) => (
                    <th key={h} className={th}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {d.top.map((t) => (
                  <tr key={t.id}>
                    <td className={td}>
                      <Link href={`/assets/${t.id}`} className="font-semibold hover:text-brand-600">{t.name}</Link>
                      <div className="font-mono text-[13px] text-brand-600">{t.code}</div>
                    </td>
                    <td className={td}><CriticalityBadge v={t.criticality} /></td>
                    <td className={td}>{t.location}</td>
                    <td className={td}><HealthPill h={t.health} /></td>
                    <td className={`${td} tabular-nums`}>{pct(t.lifeUsed)}</td>
                    <td className={`${td} tabular-nums`}>{t.remaining == null ? "—" : `${Math.round(t.remaining)} yrs`}</td>
                    <td className={`${td} whitespace-nowrap`}>{t.planned ? "Open plan" : t.rec === "replace" || t.rec === "plan" ? <span className="font-semibold text-red-700">No plan</span> : "—"}</td>
                    <td className={td}><RecBadge r={t.rec} /></td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
    </div>
  );
}

function Hero({ value, label, note, href }: { value: number; label: string; note?: string; href: string }) {
  return (
    <Link href={href} className="group block">
      <span className="block text-4xl font-semibold leading-none tracking-[-0.02em]">{value.toLocaleString()}</span>
      <span className="mt-2 block text-sm font-medium group-hover:underline">{label}</span>
      {note && <span className="block text-[13px] text-white/75">{note}</span>}
    </Link>
  );
}

const Panel = ({ children }: { children: React.ReactNode }) => <section className="min-w-0 rounded-lg border border-line bg-white p-5 shadow-card print:break-inside-avoid">{children}</section>;

function RegisterTable({ rows, here }: { rows: { key: string; label: string; href: string; assets: number; avgHealth: number | null; avgLifeUsed: number | null; action: number; mix: Record<string, number> }[]; here: (k: string) => string }) {
  const tot = rows.reduce((a, r) => ({ assets: a.assets + r.assets, action: a.action + r.action }), { assets: 0, action: 0 });
  return (
    <Table>
      <thead>
        <tr>
          {["Name", "Assets", "Health", "Life used", "Decision mix", "To act on"].map((h) => (
            <th key={h} className={cx(th, ["Assets", "Life used", "To act on"].includes(h) && "text-right")}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <td className={`${td} font-medium`}>{r.href ? <Link href={here(r.href)} className="hover:text-brand-600">{r.label}</Link> : r.label}</td>
            <td className={`${td} text-right tabular-nums`}>{r.assets}</td>
            <td className={td}><HealthPill h={r.avgHealth} /></td>
            <td className={`${td} text-right tabular-nums`}>{pct(r.avgLifeUsed)}</td>
            <td className={`${td} w-28`}><div className="pt-1.5"><MixBar mix={r.mix} total={r.assets} /></div></td>
            <td className={`${td} text-right tabular-nums`}>{r.action || "—"}</td>
          </tr>
        ))}
        <tr className="bg-slate-50 font-semibold">
          <td className={td}>Total</td>
          <td className={`${td} text-right tabular-nums`}>{tot.assets}</td>
          <td className={td} colSpan={3} />
          <td className={`${td} text-right tabular-nums`}>{tot.action}</td>
        </tr>
      </tbody>
    </Table>
  );
}
