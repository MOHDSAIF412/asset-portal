import Link from "next/link";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { can } from "@/server/actor";
import { DECISIONS, lifecycleDashboard, parseDashFilters } from "@/server/services/lifecycle-dashboard";
import { Card, LinkButton, PageHeader, Table, btnClass, cx, td, th } from "@/components/ui";
import { filterSelect } from "@/components/filter-bar";
import { HealthPill, HealthRing, RecBadge } from "@/components/health";
import { CriticalityBadge } from "@/components/status";
import { PrintButton } from "@/components/print-button";
import { CapexColumns, DecisionBar, DecisionDonut, HealthLifeScatter, Legend, LifeHistogram, LifeMeter, REC_COLOR, SectionTitle, STAGE_COLOR, STAGE_ORDER, pct } from "@/components/lifecycle-charts";
import { codeAndName, CRITICALITY } from "@/lib/domain";
import { RECOMMENDATION_LABEL, STAGE_LABEL, type Recommendation } from "@/lib/engine";
import { formatDate } from "@/lib/dates";
import { treeOrder } from "@/lib/tree";

export const metadata = { title: "Lifecycle" };

const plural = (n: number, w: string) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`;

export default async function LifecyclePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const actor = await requireActor("lifecycle:view");
  const sp = await searchParams;
  const f = parseDashFilters(sp);
  const group = sp.group === "category" ? "category" : "site";
  const d = await lifecycleDashboard(db, actor, f);
  // No money on this page by the user's choice: every figure is a count of assets.
  const capexAssets3 = d.capex ? d.capex.years.slice(0, 3).reduce((s, y) => s + y.estimateAssets + y.plans, 0) : 0;
  const base = [f.locationId && `locationId=${f.locationId}`, f.categoryId && `categoryId=${f.categoryId}`, f.criticality && `criticality=${f.criticality}`].filter(Boolean) as string[];
  const reg = (...extra: string[]) => `/assets?${[...base, ...extra].join("&")}`;
  const here = (key: string) => `/lifecycle?${[...base.filter((b) => !b.startsWith(key.split("=")[0] + "=")), key, ...(group === "category" ? ["group=category"] : [])].join("&")}#groups`;
  const scope = [d.filterLabels.location, d.filterLabels.category, f.criticality && `${CRITICALITY[f.criticality as keyof typeof CRITICALITY]} criticality`].filter(Boolean).join(" · ");
  const planAt = d.thresholds.planLifePct / 100;
  const siteName = new Map(d.filterOptions.locations.map((l) => [l.id, l.label]));
  const groups = { site: d.locations.map((l) => ({ ...l, label: siteName.get(l.key) ?? l.label })), category: d.categories };
  const toAct = d.kpi.replace + d.kpi.plan;
  const groupHref = (g: string) => `/lifecycle?${[...base, g === "category" && "group=category"].filter(Boolean).join("&")}#groups`;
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
        <form method="get" className="flex flex-wrap items-center gap-2 max-sm:grid max-sm:grid-cols-2 print:hidden">
          <select name="locationId" defaultValue={f.locationId ?? ""} aria-label="Location" className={cx(filterSelect, "max-sm:col-span-2")}>
            <option value="">Location: all</option>
            {treeOrder(d.filterOptions.locations.map((o) => ({ ...o, name: o.label }))).map((o) => (
              <option key={o.id} value={o.id}>{`${"\u00A0\u00A0".repeat(Math.max(0, o.depth))}${codeAndName(o.code, o.label)}`}</option>
            ))}
          </select>
          <select name="categoryId" defaultValue={f.categoryId ?? ""} aria-label="Category" className={filterSelect}>
            <option value="">Category: all</option>
            {d.filterOptions.categories.map((o) => (
              <option key={o.id} value={o.id}>{o.label.replace(/^· /, "\u00A0\u00A0")}</option>
            ))}
          </select>
          <select name="criticality" defaultValue={f.criticality ?? ""} aria-label="Criticality" className={filterSelect}>
            <option value="">Criticality: all</option>
            {Object.entries(CRITICALITY).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
          {group === "category" && <input type="hidden" name="group" value="category" />}
          <button className={btnClass("primary")}>Apply</button>
          {base.length > 0 && <Link href="/lifecycle" className={btnClass("ghost")}>Clear</Link>}
        </form>

        {/* Headline figures --------------------------------------------- */}
        <section className="flex flex-wrap items-center gap-x-10 gap-y-6 rounded-lg bg-brand-900 p-6 text-white sm:p-8 print:break-inside-avoid">
          <div className="flex items-center gap-5">
            <HealthRing h={d.kpi.avgHealth} size={132} className="max-sm:h-24 max-sm:w-24" onDark caption="health" />
            <p className="text-sm text-white/75 lg:hidden">Average health of {plural(d.kpi.scored, "scored asset")}</p>
          </div>
          <div className="grid min-w-0 flex-1 basis-72 grid-cols-2 gap-x-8 gap-y-6 lg:grid-cols-4">
            <Hero value={d.kpi.replace} label="Replace now" href={reg("recommendation=replace", "sort=risk", "dir=desc")} />
            <Hero value={d.kpi.plan} label="Plan replacement" note={d.kpi.plan ? `${d.kpi.planNoPlan} without a plan` : undefined} href={reg("recommendation=plan", "sort=risk", "dir=desc")} />
            <Hero value={d.kpi.beyondLife} label="Beyond design life" note={d.kpi.beyondCritical ? `${d.kpi.beyondCritical} critical or high` : undefined} href={reg("stage=beyond_design_life", "sort=risk", "dir=desc")} />
            {showCapex && <Hero value={capexAssets3} label="Due within 3 years" href="/replacement" />}
          </div>
        </section>

        {/* What to act on, next to the overall picture ------------------- */}
        <div className="grid items-start gap-5 min-[87.5rem]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <Card title="Highest risk first" pad={false} actions={toAct > 0 && <Link href={reg("sort=risk", "dir=desc")} className="text-[13px] font-medium text-brand-600 hover:underline print:hidden">See all by risk</Link>}>
            {d.top.length === 0 ? (
              <p className="p-5 text-sm text-muted">Nothing needs action under the current thresholds.</p>
            ) : (
              <Table stack className="stack-pairs">
                <thead>
                  <tr>
                    {["Asset", "Criticality", "Health", "Life used", "Decision"].map((h) => (
                      <th key={h} className={th}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {d.top.slice(0, 10).map((t) => (
                    <tr key={t.id}>
                      <td className={`${td} md:w-2/5`}>
                        <Link href={`/assets/${t.id}`} className="font-semibold hover:text-brand-600">{t.name}</Link>
                        <div className="truncate text-[13px] text-muted md:max-w-60" title={t.location}><span className="mr-2 whitespace-nowrap font-mono text-brand-600">{t.code}</span>{t.location}</div>
                      </td>
                      <td className={td} data-label="Criticality"><CriticalityBadge v={t.criticality} /></td>
                      <td className={td} data-label="Health"><HealthPill h={t.health} /></td>
                      <td className={`${td} whitespace-nowrap`} data-label="Life used">
                        <LifeMeter used={t.lifeUsed} plan={planAt} />
                        <div className="text-[13px] text-muted">{t.remaining == null ? "Life left unknown" : t.remaining <= 0 ? "Past its life" : `${plural(Math.round(t.remaining), "year")} left`}</div>
                      </td>
                      <td className={`${td} whitespace-nowrap`} data-label="Decision">
                        <RecBadge r={t.rec} />
                        {(t.planned || t.rec === "replace" || t.rec === "plan") && <div className={cx("mt-1 text-[13px]", t.planned ? "text-muted" : "font-medium text-red-700")}>{t.planned ? "Plan open" : "No plan yet"}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>

          <Panel className="grid gap-x-10 gap-y-7 md:grid-cols-2 min-[87.5rem]:grid-cols-1">
            <div>
            <SectionTitle>Assets by decision</SectionTitle>
            <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-4">
              <DecisionDonut data={d.byRec} total={d.active} href={(r) => reg(`recommendation=${r}`, "sort=risk", "dir=desc")} />
              <ul className="min-w-48 flex-1 space-y-1">
                {d.byRec.filter((r) => r.n > 0).map((r) => (
                  <li key={r.rec}>
                    <Link href={reg(`recommendation=${r.rec}`, "sort=risk", "dir=desc")} className="group flex items-center justify-between gap-2 rounded py-0.5 text-sm">
                      <span className="flex items-center gap-2 group-hover:text-brand-600"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: REC_COLOR[r.rec] }} aria-hidden />{RECOMMENDATION_LABEL[r.rec as Recommendation]}</span>
                      <span className="whitespace-nowrap"><strong>{r.n.toLocaleString()}</strong> <span className="inline-block w-9 text-right text-[13px] text-muted">{pct(r.n / Math.max(1, d.active))}</span></span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
            </div>
            <div className="border-line max-md:border-t max-md:pt-5 min-[87.5rem]:border-t min-[87.5rem]:pt-5">
            <SectionTitle>Assets by life stage</SectionTitle>
            <ul className="space-y-1">
              {STAGE_ORDER.filter((st) => d.byStage[st]).map((st) => (
                <li key={st}>
                  <Link href={reg(`stage=${st}`)} className="group grid grid-cols-[8rem_1fr_2.5rem] items-center gap-3 py-0.5 text-sm">
                    <span className="group-hover:text-brand-600">{STAGE_LABEL[st]}</span>
                    <span className="h-3 rounded-r" style={{ width: `${Math.max(2, (d.byStage[st] / Math.max(1, ...STAGE_ORDER.map((x) => d.byStage[x] ?? 0))) * 100)}%`, background: STAGE_COLOR[st] }} />
                    <strong className="text-right">{d.byStage[st].toLocaleString()}</strong>
                  </Link>
                </li>
              ))}
            </ul>
            {(d.kpi.notAssessed > 0 || d.unknownLife > 0) && (
              <div className="mt-5 border-t border-line pt-4 text-[13px] text-muted">
                <p className="font-medium text-ink">Not scored fully</p>
                {d.kpi.notAssessed > 0 && <p className="mt-1"><Link className="underline decoration-slate-300 underline-offset-4 hover:text-brand-600" href={reg("condition=not_assessed")}>{plural(d.kpi.notAssessed, "asset")} without a condition grade</Link></p>}
                {d.unknownLife > 0 && <p className="mt-1"><Link className="underline decoration-slate-300 underline-offset-4 hover:text-brand-600" href={reg("stage=unknown_age")}>{plural(d.unknownLife, "asset")} without an install date</Link></p>}
              </div>
            )}
            </div>
          </Panel>
        </div>

        {/* When: ten-year plan and remaining life ------------------------- */}
        <div className="grid gap-5 lg:grid-cols-[1.6fr_1fr]">
          <Panel>
            <SectionTitle note={showCapex ? "assets due each year" : undefined}>10-year replacement plan</SectionTitle>
            {showCapex && d.capex ? <CapexColumns years={d.capex.years} href={(y) => reg(`replacementYear=${y}`, "sort=risk", "dir=desc")} /> : <p className="text-sm text-muted">Your role can&apos;t see replacement planning.</p>}
          </Panel>
          <Panel>
            <SectionTitle note="assets by years left">Remaining life</SectionTitle>
            <LifeHistogram buckets={d.lifeHist} />
          </Panel>
        </div>

        {/* Where: one table, by site or by category ------------------------ */}
        <section id="groups" className="min-w-0 scroll-mt-20 overflow-hidden rounded-lg border border-line bg-white shadow-card">
          <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-line px-5 py-3.5">
            <h2 className="text-[15px] font-semibold">Where the risk sits</h2>
            <nav className="flex rounded-md bg-slate-100 p-0.5 text-[13px] font-medium print:hidden" aria-label="Group by">
              {([["site", `By ${d.locationGroupLabel}`], ["category", "By category"]] as const).map(([k, l]) => (
                <Link key={k} href={groupHref(k)} scroll={false} aria-current={group === k ? "true" : undefined} className={cx("rounded px-3 py-1.5", group === k ? "bg-white text-ink shadow-card" : "text-muted hover:text-ink")}>{l}</Link>
              ))}
            </nav>
          </header>
          <div className="px-5 pt-3.5"><Legend items={DECISIONS.map((r) => [REC_COLOR[r], RECOMMENDATION_LABEL[r]])} /></div>
          {(["site", "category"] as const).map((g) => (
            <div key={g} className={g === group ? undefined : "hidden print:block"}>
              <GroupTable name={g === "site" ? (d.locationGroupLabel === "site" ? "Site" : "Area") : "Category"} rows={groups[g]} here={here} planAt={planAt} />
            </div>
          ))}
        </section>

        {/* Scatter ------------------------------------------------------- */}
        <Panel>
          <SectionTitle note={`${plural(d.points.length, "asset")}, select a dot to open one`}>Health against life used</SectionTitle>
          <div className="mb-2"><Legend items={DECISIONS.map((r) => [REC_COLOR[r], RECOMMENDATION_LABEL[r]])} /></div>
          {d.points.length ? <div className="overflow-x-auto"><HealthLifeScatter points={d.points} overhaul={d.thresholds.overhaulLifePct / 100} plan={planAt} /></div> : <p className="text-sm text-muted">No asset has both a health score and a known age yet.</p>}
        </Panel>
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

const Panel = ({ children, className }: { children: React.ReactNode; className?: string }) => <section className={cx("min-w-0 rounded-lg border border-line bg-white p-5 shadow-card print:break-inside-avoid", className)}>{children}</section>;

type GroupRow = { key: string; label: string; href: string; assets: number; avgHealth: number | null; avgLifeUsed: number | null; action: number; mix: Record<string, number> };

function GroupTable({ name, rows, here, planAt }: { name: string; rows: GroupRow[]; here: (k: string) => string; planAt: number }) {
  const max = Math.max(1, ...rows.map((r) => r.assets));
  return (
    <Table stack>
      <thead>
        <tr>
          <th className={`${th} bg-white! sm:w-64`}>{name}</th>
          <th className={`${th} bg-white!`}>Assets by decision</th>
          <th className={`${th} bg-white! text-right!`}>To act on</th>
          <th className={`${th} bg-white!`}>Average health</th>
          <th className={`${th} bg-white!`}>Average life used</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <td className={`${td} font-semibold`}>{r.href ? <Link href={here(r.href)} className="hover:text-brand-600">{r.label}</Link> : r.label}</td>
            <td className={`${td} w-2/5`} data-label="Decisions"><DecisionBar mix={r.mix} total={r.assets} max={max} /></td>
            <td className={`${td} text-right`} data-label="To act on">{r.action ? <span><strong>{r.action}</strong> <span className="text-[13px] text-muted">{pct(r.action / r.assets)}</span></span> : <span className="text-muted">None</span>}</td>
            <td className={td} data-label="Health"><HealthPill h={r.avgHealth} /></td>
            <td className={td} data-label="Life used"><LifeMeter used={r.avgLifeUsed} plan={planAt} /></td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
