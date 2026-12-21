import Link from "next/link";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { can } from "@/server/actor";
import { DECISIONS, lifecycleDashboard, parseDashFilters } from "@/server/services/lifecycle-dashboard";
import { Table, btnClass, cx, inputBase, td, th } from "@/components/ui";
import { HealthPill } from "@/components/health";
import { CriticalityBadge } from "@/components/status";
import { PrintButton } from "@/components/print-button";
import { CapexColumns, CategoryMix, DecisionChip, DecisionDonut, HealthLifeScatter, Legend, LifeBands, LifeHistogram, MixBar, NAVY, REC_COLOR, SectionTitle, pct } from "@/components/lifecycle-charts";
import { CRITICALITY } from "@/lib/domain";
import { RECOMMENDATION_LABEL, STAGE_LABEL } from "@/lib/engine";
import { formatDate } from "@/lib/dates";

export const metadata = { title: "Lifecycle Dashboard" };

const STAGE_ORDER = ["early_life", "useful_life", "ageing", "end_of_life", "beyond_design_life", "unknown_age"] as const;
const STAGE_COLOR: Record<string, string> = { early_life: "#5DB0F0", useful_life: "#3B9BE8", ageing: "#3F51A8", end_of_life: "#F07A2E", beyond_design_life: "#B71C1C", unknown_age: "#CBD5E1" };
const STRIPE = "linear-gradient(90deg,#EE6C2B 0 62%,#F2B51C 62% 74%,#1E9BD7 74% 87%,#2BA84A 87% 100%)";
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
  const th2 = th.replace("bg-slate-50", "").replace("text-muted", "text-white/90");
  const scope = [d.filterLabels.location, d.filterLabels.category, f.criticality && `${CRITICALITY[f.criticality as keyof typeof CRITICALITY]} criticality`].filter(Boolean).join(" · ");
  const showCapex = Boolean(d.capex) && can(actor, "replacement:view");

  return (
    <div className="lifecycle-dash -mx-4 -mt-4 md:-mx-6 md:-mt-6">
      {/* Cover band ------------------------------------------------------ */}
      <section className="px-6 pb-6 pt-7 text-white print:break-inside-avoid" style={{ background: NAVY }}>
        <p className="text-[11px] font-bold uppercase tracking-[0.25em] text-sky-300">Asset lifecycle · portfolio view</p>
        <div className="mt-1 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-3xl font-extrabold tracking-tight">Lifecycle Dashboard</h1>
            <p className="mt-1 text-sm text-white/75">
              {d.active.toLocaleString()} active assets{scope ? ` · ${scope}` : " · whole portfolio"} · as of {formatDate(new Date().toISOString().slice(0, 10))}
              {d.retired > 0 && <> · {d.retired} retired not counted</>}
            </p>
          </div>
          <div className="flex gap-2 print:hidden">
            <Link href="/reports/end-of-life" className="rounded-md bg-white/10 px-3 py-1.5 text-sm font-medium ring-1 ring-white/25 hover:bg-white/20">End-of-life report</Link>
            <PrintButton className="rounded-md bg-white/10 px-3 py-1.5 text-sm font-medium ring-1 ring-white/25 hover:bg-white/20" />
          </div>
        </div>
        <div className="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 lg:grid-cols-4">
          <Hero value={plural(d.kpi.replace, "asset")} color="#FF7A6B" label="replace now" href={reg("recommendation=replace", "sort=risk", "dir=desc")} />
          <Hero value={plural(d.kpi.plan, "asset")} color="#F7B267" label={`plan replacement · ${d.kpi.planNoPlan} without a plan`} href={reg("recommendation=plan", "sort=risk", "dir=desc")} />
          <Hero value={plural(d.kpi.beyondLife, "asset")} color="#FFFFFF" label={`beyond design life${d.kpi.beyondCritical ? ` · ${d.kpi.beyondCritical} critical or high` : ""}`} href={reg("stage=beyond_design_life", "sort=risk", "dir=desc")} />
          <Hero value={d.kpi.avgHealth == null ? "—" : `${d.kpi.avgHealth}/100`} color="#7CC4FA" label={`average health · ${d.kpi.scored} scored`} />
        </div>
      </section>
      <div className="h-1.5" style={{ background: STRIPE }} />

      <div className="space-y-6 px-4 py-5 sm:px-6">
        {/* Filters ------------------------------------------------------- */}
        <form method="get" className="flex flex-wrap items-end gap-3 rounded-lg border border-line bg-white p-3 print:hidden">
          <label className="text-xs text-muted">
            Location
            <select name="locationId" defaultValue={f.locationId ?? ""} className={`${inputBase} mt-1 block w-64`}>
              <option value="">All locations</option>
              {d.filterOptions.locations.map((o) => (
                <option key={o.id} value={o.id}>{`${"· ".repeat(Math.max(0, o.depth))}${o.code} ${o.label}`}</option>
              ))}
            </select>
          </label>
          <label className="text-xs text-muted">
            Category
            <select name="categoryId" defaultValue={f.categoryId ?? ""} className={`${inputBase} mt-1 block w-56`}>
              <option value="">All categories</option>
              {d.filterOptions.categories.map((o) => (
                <option key={o.id} value={o.id}>{o.label}</option>
              ))}
            </select>
          </label>
          <label className="text-xs text-muted">
            Criticality
            <select name="criticality" defaultValue={f.criticality ?? ""} className={`${inputBase} mt-1 block w-40`}>
              <option value="">All</option>
              {Object.entries(CRITICALITY).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
          </label>
          <button className={btnClass("primary")}>Apply</button>
          {base.length > 0 && <Link href="/lifecycle" className="pb-2 text-sm text-muted hover:text-brand-600">Clear</Link>}
        </form>

        {/* KPI tiles ---------------------------------------------------- */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Tile color={NAVY} value={plural(d.kpi.replace + d.kpi.plan, "asset")} label={`To plan or replace · ${d.active ? pct((d.kpi.replace + d.kpi.plan) / d.active) : "—"} of active`} />
          <Tile color="#3B9BE8" value={plural(d.unknownLife, "asset")} label="Age unknown · add install date" href={reg("stage=unknown_age")} />
          {showCapex ? (
            <Tile color="#F07A2E" value={plural(capexAssets3, "asset")} label="Due for replacement in 3 years" href="/replacement" />
          ) : (
            <Tile color="#F07A2E" value={plural(d.kpi.plan, "asset")} label="Plan replacement" />
          )}
          <Tile color="#7B4FC4" value={d.active ? `${Math.round(((d.active - d.kpi.notAssessed) / d.active) * 100)}%` : "—"} label={`Condition assessed · ${d.kpi.notAssessed} not yet`} href={reg("condition=not_assessed")} />
          <div className="flex items-center gap-3 rounded-md border-t-4 bg-white p-4 shadow-sm ring-1 ring-line" style={{ borderTopColor: "#2E9D4F" }}>
            <HealthPill h={d.kpi.avgHealth} size="lg" />
            <div className="text-[11px] font-bold uppercase leading-tight tracking-wide text-slate-600">Average health<br /><span className="font-normal normal-case tracking-normal text-muted">{d.kpi.scored} scored</span></div>
          </div>
        </div>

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
                      <DecisionChip r={r.rec} />
                      <span className="text-right text-xs tabular-nums">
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
                    <span className="h-3 rounded-r" style={{ width: `${Math.max(2, (d.byStage[st] / Math.max(1, ...STAGE_ORDER.map((x) => d.byStage[x] ?? 0))) * 100)}%`, background: STAGE_COLOR[st] }} />
                    <strong className="text-right tabular-nums">{d.byStage[st]}</strong>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          </div>
        </Panel>

        {/* Value + life by category -------------------------------------- */}
        <div className="grid gap-6 lg:grid-cols-2">
          <Panel>
            <SectionTitle note="number of assets by decision">Decisions by category</SectionTitle>
            <CategoryMix rows={d.categories.slice(0, 8).map((c) => ({ label: c.label, href: c.href ? here(c.href) : undefined, mix: c.mix, total: c.assets }))} />
          </Panel>
          <Panel>
            <SectionTitle note="average share of design life used">Life used vs decision bands</SectionTitle>
            <LifeBands overhaul={d.thresholds.overhaulLifePct / 100} plan={d.thresholds.planLifePct / 100} rows={d.categories.slice(0, 8).map((c) => ({ label: c.label, href: c.href ? here(c.href) : undefined, value: c.avgLifeUsed, n: c.assets }))} />
          </Panel>
        </div>

        {/* Capex + remaining life ------------------------------------------- */}
        <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
          {showCapex && d.capex ? (
            <Panel>
              <SectionTitle note="number of assets due each year">10-year replacement plan</SectionTitle>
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
          <SectionTitle note={`${d.points.length} assets with both a health score and a known age · click a dot to open it`}>Health vs life used</SectionTitle>
          <div className="mb-2"><Legend items={DECISIONS.map((r) => [REC_COLOR[r], RECOMMENDATION_LABEL[r]])} /></div>
          {d.points.length ? <HealthLifeScatter points={d.points} overhaul={d.thresholds.overhaulLifePct / 100} plan={d.thresholds.planLifePct / 100} /> : <p className="text-sm text-muted">No asset has both a health score and a known age yet.</p>}
        </Panel>

        {/* Register by location ------------------------------------------- */}
        <div>
          <SectionTitle note="most assets needing action first">Decision register by {d.locationGroupLabel}</SectionTitle>
          <RegisterTable rows={d.locations} here={here} th2={th2} />
        </div>
        <div>
          <SectionTitle note="most assets needing action first">Decision register by category</SectionTitle>
          <RegisterTable rows={d.categories} here={here} th2={th2} />
        </div>

        {/* Highest risk ---------------------------------------------------- */}
        <div>
          <SectionTitle note="risk = (100 − health) × criticality factor">Highest risk first</SectionTitle>
          {d.top.length === 0 ? (
            <p className="rounded-md border border-line bg-white p-4 text-sm text-muted">Nothing needs action under the current thresholds.</p>
          ) : (
            <Table>
              <thead style={{ background: NAVY }}>
                <tr>
                  {["Asset", "Location", "Health", "Life used", "Est. life left", "Plan", "Decision"].map((h) => (
                    <th key={h} className={th2}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {d.top.map((t) => (
                  <tr key={t.id} className="odd:bg-slate-50/60">
                    <td className={td}>
                      <Link href={`/assets/${t.id}`} className="font-mono text-xs text-brand-600 hover:underline">{t.code}</Link>
                      <div className="font-medium">{t.name}</div>
                      <CriticalityBadge v={t.criticality} />
                    </td>
                    <td className={`${td} text-xs`}>{t.location}</td>
                    <td className={td}><HealthPill h={t.health} /></td>
                    <td className={`${td} tabular-nums`}>{pct(t.lifeUsed)}</td>
                    <td className={`${td} tabular-nums`}>{t.remaining == null ? "—" : `${Math.round(t.remaining)} yrs`}</td>
                    <td className={`${td} text-xs`}>{t.planned ? <span className="text-emerald-700">Open plan</span> : t.rec === "replace" || t.rec === "plan" ? <span className="font-semibold text-red-700">None</span> : "—"}</td>
                    <td className={td}><DecisionChip r={t.rec} /></td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </div>

      </div>
    </div>
  );
}

function Hero({ value, label, color, href }: { value: string; label: string; color: string; href?: string }) {
  const body = (
    <>
      <div className="text-2xl font-extrabold tabular-nums sm:text-3xl" style={{ color }}>{value}</div>
      <div className="mt-0.5 text-xs text-white/75">{label}</div>
    </>
  );
  return href ? <Link href={href} className="block rounded hover:bg-white/5">{body}</Link> : <div>{body}</div>;
}

function Tile({ value, label, color, href }: { value: string; label: string; color: string; href?: string }) {
  const body = (
    <>
      <div className="text-2xl font-extrabold tabular-nums" style={{ color: color === "#3B9BE8" ? "#1d6fc2" : color === "#F07A2E" ? "#c2410c" : color === "#7B4FC4" ? "#5b3aa0" : color }}>{value}</div>
      <div className="mt-1 text-[11px] font-bold uppercase leading-tight tracking-wide text-slate-600">{label}</div>
    </>
  );
  const cls = "block rounded-md border-t-4 bg-white p-4 shadow-sm ring-1 ring-line";
  return href ? (
    <Link href={href} className={`${cls} hover:ring-brand-300`} style={{ borderTopColor: color }}>{body}</Link>
  ) : (
    <div className={cls} style={{ borderTopColor: color }}>{body}</div>
  );
}

const Panel = ({ children }: { children: React.ReactNode }) => <section className="rounded-lg bg-white p-5 shadow-sm ring-1 ring-line print:break-inside-avoid">{children}</section>;

function RegisterTable({ rows, here, th2 }: { rows: { key: string; label: string; href: string; assets: number; avgHealth: number | null; avgLifeUsed: number | null; action: number; mix: Record<string, number> }[]; here: (k: string) => string; th2: string }) {
  const tot = rows.reduce((a, r) => ({ assets: a.assets + r.assets, action: a.action + r.action }), { assets: 0, action: 0 });
  return (
    <Table>
      <thead style={{ background: NAVY }}>
        <tr>
          {["Name", "Assets", "Health", "Life used", "Decision mix", "Plan / replace"].map((h) => (
            <th key={h} className={`${th2.replace("whitespace-nowrap", "")} align-bottom`}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className="odd:bg-slate-50/60">
            <td className={`${td} min-w-44 font-medium`}>{r.href ? <Link href={here(r.href)} className="hover:text-brand-600">{r.label}</Link> : r.label}</td>
            <td className={`${td} text-right tabular-nums`}>{r.assets}</td>
            <td className={td}><HealthPill h={r.avgHealth} /></td>
            <td className={`${td} text-right tabular-nums`}>{pct(r.avgLifeUsed)}</td>
            <td className={`${td} w-32`}><MixBar mix={r.mix} total={r.assets} /></td>
            <td className={`${td} text-right tabular-nums`}>{r.action || "—"}</td>
          </tr>
        ))}
        <tr className="bg-slate-100 font-bold">
          <td className={td}>Total</td>
          <td className={`${td} text-right tabular-nums`}>{tot.assets}</td>
          <td className={td} colSpan={3} />
          <td className={`${td} text-right tabular-nums`}>{tot.action}</td>
        </tr>
      </tbody>
    </Table>
  );
}
