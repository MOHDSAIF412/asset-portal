import Link from "next/link";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { can } from "@/server/actor";
import { DECISIONS, lifecycleDashboard, parseDashFilters } from "@/server/services/lifecycle-dashboard";
import { Table, btnClass, cx, inputBase, td, th } from "@/components/ui";
import { HealthPill } from "@/components/health";
import { CriticalityBadge } from "@/components/status";
import { PrintButton } from "@/components/print-button";
import { CapexColumns, DecisionChip, DecisionDonut, HealthLifeScatter, Legend, LifeBands, LifeHistogram, MixBar, NAVY, PairedBars, REC_COLOR, SERIES, SectionTitle, compact, pct } from "@/components/lifecycle-charts";
import { CRITICALITY } from "@/lib/domain";
import { RECOMMENDATION_LABEL, STAGE_LABEL } from "@/lib/engine";
import { formatDate } from "@/lib/dates";

export const metadata = { title: "Lifecycle Dashboard" };

const STAGE_ORDER = ["early_life", "useful_life", "ageing", "end_of_life", "beyond_design_life", "unknown_age"] as const;
const STAGE_COLOR: Record<string, string> = { early_life: "#5DB0F0", useful_life: "#3B9BE8", ageing: "#3F51A8", end_of_life: "#F07A2E", beyond_design_life: "#B71C1C", unknown_age: "#CBD5E1" };
const STRIPE = "linear-gradient(90deg,#EE6C2B 0 62%,#F2B51C 62% 74%,#1E9BD7 74% 87%,#2BA84A 87% 100%)";
const plural = (n: number, w: string) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`;
const TONE_BAR = { red: "#B71C1C", orange: "#EE6C2B", blue: "#1E88E5", green: "#2BA84A" } as const;

export default async function LifecyclePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const actor = await requireActor("lifecycle:view");
  const f = parseDashFilters(await searchParams);
  const d = await lifecycleDashboard(db, actor, f);
  const cur = d.currency;
  const money = (n: number) => `${cur} ${compact(n)}`;
  const costed = d.kpi.rcnKnown > 0;
  const capexAssets3 = d.capex ? d.capex.years.slice(0, 3).reduce((s, y) => s + y.estimateAssets + y.plans, 0) : 0;
  const base = [f.locationId && `locationId=${f.locationId}`, f.categoryId && `categoryId=${f.categoryId}`, f.criticality && `criticality=${f.criticality}`].filter(Boolean) as string[];
  const reg = (...extra: string[]) => `/assets?${[...base, ...extra].join("&")}`;
  const here = (key: string) => `/lifecycle?${[...base.filter((b) => !b.startsWith(key.split("=")[0] + "=")), key].join("&")}`;
  const th2 = th.replace("bg-slate-50", "").replace("text-muted", "text-white/90");
  const scope = [d.filterLabels.location, d.filterLabels.category, f.criticality && `${CRITICALITY[f.criticality as keyof typeof CRITICALITY]} criticality`].filter(Boolean).join(" · ");
  const first = d.findings[0];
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
          {costed ? (
            <>
              <Hero value={money(d.kpi.replaceRcn)} color="#FF7A6B" label={`replace now · ${plural(d.kpi.replace, "asset")}`} href={reg("recommendation=replace", "sort=risk", "dir=desc")} />
              <Hero value={money(d.kpi.planRcn)} color="#F7B267" label={`plan replacement · ${plural(d.kpi.plan, "asset")}`} href={reg("recommendation=plan", "sort=risk", "dir=desc")} />
            </>
          ) : (
            <>
              <Hero value={plural(d.kpi.replace, "asset")} color="#FF7A6B" label="replace now" href={reg("recommendation=replace", "sort=risk", "dir=desc")} />
              <Hero value={plural(d.kpi.plan, "asset")} color="#F7B267" label={`plan replacement · ${d.kpi.planNoPlan} without a plan`} href={reg("recommendation=plan", "sort=risk", "dir=desc")} />
            </>
          )}
          <Hero value={plural(d.kpi.beyondLife, "asset")} color="#FFFFFF" label={`beyond design life${d.kpi.beyondCritical ? ` · ${d.kpi.beyondCritical} critical or high` : ""}`} href={reg("stage=beyond_design_life", "sort=risk", "dir=desc")} />
          {costed && showCapex && d.kpi.capex10 != null ? (
            <Hero value={money(d.kpi.capex10)} color="#7CC4FA" label="capex next 10 years" href="/replacement" />
          ) : (
            <Hero value={d.kpi.avgHealth == null ? "—" : `${d.kpi.avgHealth}/100`} color="#7CC4FA" label={`average health · ${d.kpi.scored} scored`} />
          )}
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

        {/* First action + summary ---------------------------------------- */}
        {first && (
          <div className={cx("rounded-md border-l-4 p-4 text-sm", first.tone === "red" ? "border-red-700 bg-red-50 text-red-950" : first.tone === "green" ? "border-emerald-600 bg-emerald-50 text-emerald-950" : "border-orange-500 bg-orange-50 text-orange-950")}>
            <strong className={first.tone === "red" ? "text-red-800" : ""}>First action: {first.title.replace(/ \(\d+\)$/, "").toLowerCase()}.</strong> {first.text}{" "}
            {first.href && <Link href={first.href} className="font-semibold underline underline-offset-2">Open the list</Link>}
          </div>
        )}
        <div className="rounded-md border-l-4 p-4 text-sm leading-relaxed" style={{ borderColor: NAVY, background: "#EEF2FA", color: "#1e293b" }}>
          <strong>Summary.</strong> {d.active.toLocaleString()} active assets.{" "}
          {costed ? (
            <>
              Replacement cost new {money(d.kpi.rcn)} ({d.kpi.rcnKnown} costed); value in place {money(d.kpi.book)}
              {d.kpi.bookPctOfNew != null && <> ({pct(d.kpi.bookPctOfNew)} of new, for the {d.kpi.bookKnown} assets with a cost, life and start date)</>}.{" "}
            </>
          ) : (
            <>No replacement or purchase costs are recorded, so money figures are left out rather than shown as zero. </>
          )}
          The engine says <strong>replace {d.kpi.replace}</strong> now and <strong>plan {d.kpi.plan}</strong>
          {d.kpi.planNoPlan > 0 && <> ({d.kpi.planNoPlan} without a replacement plan)</>}
          {d.kpi.avgHealth != null && <>; average health is {d.kpi.avgHealth}/100 across {d.kpi.scored} scored assets</>}.
        </div>

        {/* KPI tiles ---------------------------------------------------- */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Tile color={NAVY} value={costed ? money(d.kpi.rcn) : "Not recorded"} label={`Replacement cost new · ${d.kpi.rcnKnown} of ${d.active} costed`} href={costed ? undefined : "/reports/missing-information"} />
          <Tile color="#3B9BE8" value={d.kpi.bookKnown ? money(d.kpi.book) : "Not known"} label={d.kpi.bookKnown ? `Value in place${d.kpi.bookPctOfNew != null ? ` · ${pct(d.kpi.bookPctOfNew)} of new` : ""}` : "Value in place · needs cost, life and start date"} />
          {showCapex ? (
            <Tile color="#F07A2E" value={costed ? money(d.kpi.capex3 ?? 0) : plural(capexAssets3, "asset")} label={costed ? "Capex next 3 years" : "Due for replacement in 3 years"} href="/replacement" />
          ) : (
            <Tile color="#F07A2E" value={plural(d.kpi.plan, "asset")} label="Plan replacement" />
          )}
          <Tile color="#7B4FC4" value={d.active ? `${Math.round(((d.active - d.kpi.notAssessed) / d.active) * 100)}%` : "—"} label={`Condition assessed · ${d.kpi.notAssessed} not yet`} href={reg("condition=not_assessed")} />
          <div className="flex items-center gap-3 rounded-md border-t-4 bg-white p-4 shadow-sm ring-1 ring-line" style={{ borderTopColor: "#2E9D4F" }}>
            <HealthPill h={d.kpi.avgHealth} size="lg" />
            <div className="text-[11px] font-bold uppercase leading-tight tracking-wide text-slate-600">Average health<br /><span className="font-normal normal-case tracking-normal text-muted">{d.kpi.scored} scored</span></div>
          </div>
        </div>

        {/* Findings + decision donut -------------------------------------- */}
        <div className="grid gap-6 lg:grid-cols-[1.15fr_1fr]">
          <div>
            <SectionTitle>Key findings</SectionTitle>
            <ul className="space-y-3">
              {d.findings.map((x) => (
                <li key={x.title} className="flex gap-3 text-sm">
                  <span className="mt-1.5 h-2.5 w-2.5 shrink-0" style={{ background: TONE_BAR[x.tone] }} />
                  <span>
                    <strong>{x.title}.</strong> {x.text} {x.href && <Link href={x.href} className="whitespace-nowrap text-brand-600 hover:underline">View →</Link>}
                  </span>
                </li>
              ))}
            </ul>
          </div>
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
                        <strong className="text-sm text-ink group-hover:text-brand-600">{r.n}</strong> <span className="text-muted">{r.rcn ? `· ${money(r.rcn)}` : ""}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
            <div className="mt-4">
              <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">Life stage</p>
              <div className="flex h-3 gap-[2px] overflow-hidden rounded">
                {STAGE_ORDER.map((s) =>
                  d.byStage[s] ? (
                    <Link key={s} href={reg(`stage=${s}`)} style={{ width: `${(d.byStage[s] / Math.max(1, d.active)) * 100}%`, background: STAGE_COLOR[s] }} title={`${STAGE_LABEL[s]}: ${d.byStage[s]}`} className="hover:opacity-80" />
                  ) : null,
                )}
              </div>
              <div className="mt-2"><Legend items={STAGE_ORDER.filter((s) => d.byStage[s]).map((s) => [STAGE_COLOR[s], `${STAGE_LABEL[s]} ${d.byStage[s]}`])} /></div>
            </div>
          </div>
        </div>

        {/* Value + life by category -------------------------------------- */}
        <div className="grid gap-6 lg:grid-cols-2">
          <Panel>
            <SectionTitle note={`${cur}, excl. VAT`}>Replacement cost vs value in place</SectionTitle>
            <div className="mb-3"><Legend items={[[SERIES.rcn, "Replacement cost new"], [SERIES.book, "Value in place (book)"]]} /></div>
            {!costed ? (
              <p className="rounded-md bg-slate-50 p-4 text-sm text-muted">
                No replacement or purchase costs recorded yet. Add them to see what each category would cost to renew and what it is worth today.{" "}
                <Link href="/reports/missing-information" className="text-brand-600 hover:underline">Missing information report</Link>
              </p>
            ) : (
            <PairedBars currency={cur} rows={d.categories.slice(0, 8).map((c) => ({ label: c.label, sub: `${c.assets} assets${c.action ? ` · ${c.action} to plan/replace` : ""}`, href: c.href ? here(c.href) : undefined, a: c.rcn, b: c.bookValue }))} />
            )}
            <p className="mt-3 text-xs text-muted">Value in place is what the assets are worth installed and working (book value). It is not cash: a sale as-is fetches far less.</p>
          </Panel>
          <Panel>
            <SectionTitle note="average share of design life used">Life used vs decision bands</SectionTitle>
            <LifeBands overhaul={d.thresholds.overhaulLifePct / 100} plan={d.thresholds.planLifePct / 100} rows={d.categories.slice(0, 8).map((c) => ({ label: c.label, href: c.href ? here(c.href) : undefined, value: c.avgLifeUsed, n: c.assets }))} />
            <p className="mt-3 text-xs text-muted">
              Dashed lines: {d.thresholds.overhaulLifePct}% (overhaul limit), {d.thresholds.planLifePct}% (start planning) and 100% of design life, adjusted for the operating environment. An average hides spread; the scatter below shows every asset.
            </p>
          </Panel>
        </div>

        {/* Capex + remaining life ------------------------------------------- */}
        <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
          {showCapex && d.capex ? (
            <Panel>
              <SectionTitle note={costed ? `escalated ${d.escalationPct}% a year` : "assets due per year (no costs recorded)"}>10-year capital plan</SectionTitle>
              <CapexColumns byCount={!costed} years={d.capex.years} currency={cur} href={(y) => reg(`replacementYear=${y}`, "sort=risk", "dir=desc")} />
              {d.capex.mixedCurrencies && <p className="mt-2 text-xs text-amber-800">Several currencies in scope; amounts are added without conversion.</p>}
            </Panel>
          ) : (
            <Panel>
              <SectionTitle>10-year capital plan</SectionTitle>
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
          <p className="mt-1 text-xs text-muted">Bottom right (old and unhealthy) is where replacements come from. Top right: past design life but still healthy, keep under watch. Bottom left: young but unhealthy, look for installation or usage problems.</p>
        </Panel>

        {/* Register by location ------------------------------------------- */}
        <div>
          <SectionTitle note={costed ? "highest value needing action first" : "most assets needing action first"}>Decision register by {d.locationGroupLabel}</SectionTitle>
          <RegisterTable costed={costed} rows={d.locations} money={money} here={here} th2={th2} />
        </div>
        <div>
          <SectionTitle note={costed ? "highest value needing action first" : "most assets needing action first"}>Decision register by category</SectionTitle>
          <RegisterTable costed={costed} rows={d.categories} money={money} here={here} th2={th2} />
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
                  {["Asset", "Location", "Health", "Life used", "Est. life left", "Replacement cost", "Plan", "Decision", "Why"].map((h) => (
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
                    <td className={`${td} text-right tabular-nums`}>{t.rcn == null ? "—" : Math.round(t.rcn).toLocaleString("en-US")}</td>
                    <td className={`${td} text-xs`}>{t.planned ? <span className="text-emerald-700">Open plan</span> : t.rec === "replace" || t.rec === "plan" ? <span className="font-semibold text-red-700">None</span> : "—"}</td>
                    <td className={td}><DecisionChip r={t.rec} /></td>
                    <td className={`${td} max-w-sm text-xs`}>{t.why}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </div>

        {/* Method ---------------------------------------------------------- */}
        <div className="grid gap-6 lg:grid-cols-2 print:break-inside-avoid">
          <div>
            <SectionTitle>Value logic (book value)</SectionTitle>
            <div className="grid grid-cols-[1fr_auto_1fr_auto_1fr] items-center gap-2 text-center text-xs">
              <Box dark title="Capital cost" sub="purchase + installation + commissioning" />
              <span className="font-bold text-muted">−</span>
              <Box dark title="Depreciation" sub={`straight line over useful life, to ${d.residualPct}% residual`} />
              <span className="font-bold text-muted">=</span>
              <Box accent title="Value in place" sub="per asset, never below residual" />
            </div>
            <p className="mt-2 text-xs text-muted">Replacement cost new = the asset&apos;s replacement cost, or its purchase cost when none is recorded. Residual and escalation are set in Financial Settings.</p>
          </div>
          <div>
            <SectionTitle>Decision rule</SectionTitle>
            <div className="grid grid-cols-2 gap-2 text-xs text-white sm:grid-cols-4">
              <Rule color="#2E9D4F" title="Maintain / monitor" sub={`below ${d.thresholds.overhaulLifePct}% of life, condition fair or better`} />
              <Rule color="#7B4FC4" title="Overhaul" sub={`fair condition, under ${d.thresholds.overhaulLifePct}% of life used`} />
              <Rule color="#F07A2E" title="Plan" sub={`≥ ${d.thresholds.planLifePct}% of life, grade 4, ${d.thresholds.planBreakdowns12}+ breakdowns or 3-yr repairs ≥ ${d.thresholds.planCost36Pct}%`} />
              <Rule color="#B71C1C" title="Replace" sub={`grade 5, beyond life and poor, or 12-month repairs ≥ ${d.thresholds.replaceCost12Pct}% of replacement cost`} />
            </div>
            <p className="mt-2 text-xs text-muted">Thresholds come from Lifecycle Settings. Design lives are CIBSE Guide M / ASHRAE indicative values, shortened for outdoor and harsh environments.</p>
          </div>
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

const Box = ({ title, sub, dark, accent }: { title: string; sub: string; dark?: boolean; accent?: boolean }) => (
  <div className="rounded p-3 text-white" style={{ background: accent ? "#EE6C2B" : dark ? NAVY : "#334155" }}>
    <div className="font-bold">{title}</div>
    <div className="mt-0.5 text-[11px] text-white/80">{sub}</div>
  </div>
);
const Rule = ({ color, title, sub }: { color: string; title: string; sub: string }) => (
  <div className="rounded p-3" style={{ background: color }}>
    <div className="font-bold uppercase">{title}</div>
    <div className="mt-0.5 text-[11px] text-white/90">{sub}</div>
  </div>
);

function RegisterTable({ rows, money, here, th2, costed }: { rows: { key: string; label: string; href: string; assets: number; rcn: number; bookValue: number; avgHealth: number | null; avgLifeUsed: number | null; action: number; actionRcn: number; mix: Record<string, number> }[]; money: (n: number) => string; here: (k: string) => string; th2: string; costed: boolean }) {
  const tot = rows.reduce((a, r) => ({ assets: a.assets + r.assets, rcn: a.rcn + r.rcn, book: a.book + r.bookValue, action: a.action + r.action, actionRcn: a.actionRcn + r.actionRcn }), { assets: 0, rcn: 0, book: 0, action: 0, actionRcn: 0 });
  return (
    <Table>
      <thead style={{ background: NAVY }}>
        <tr>
          {["Name", "Assets", ...(costed ? ["Replacement cost", "Value in place"] : []), "Health", "Life used", "Decision mix", "Plan / replace", ...(costed ? ["Cost to plan / replace"] : [])].map((h) => (
            <th key={h} className={`${th2.replace("whitespace-nowrap", "")} align-bottom`}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className="odd:bg-slate-50/60">
            <td className={`${td} min-w-44 font-medium`}>{r.href ? <Link href={here(r.href)} className="hover:text-brand-600">{r.label}</Link> : r.label}</td>
            <td className={`${td} text-right tabular-nums`}>{r.assets}</td>
            {costed && <td className={`${td} text-right tabular-nums`}>{r.rcn ? Math.round(r.rcn).toLocaleString("en-US") : "—"}</td>}
            {costed && <td className={`${td} text-right tabular-nums font-semibold`}>{r.bookValue ? Math.round(r.bookValue).toLocaleString("en-US") : "—"}</td>}
            <td className={td}><HealthPill h={r.avgHealth} /></td>
            <td className={`${td} text-right tabular-nums`}>{pct(r.avgLifeUsed)}</td>
            <td className={`${td} w-32`}><MixBar mix={r.mix} total={r.assets} /></td>
            <td className={`${td} text-right tabular-nums`}>{r.action || "—"}</td>
            {costed && <td className={`${td} text-right tabular-nums font-semibold`}>{r.actionRcn ? Math.round(r.actionRcn).toLocaleString("en-US") : "—"}</td>}
          </tr>
        ))}
        <tr className="bg-slate-100 font-bold">
          <td className={td}>Total</td>
          <td className={`${td} text-right tabular-nums`}>{tot.assets}</td>
          {costed && <td className={`${td} text-right tabular-nums`}>{tot.rcn ? Math.round(tot.rcn).toLocaleString("en-US") : "—"}</td>}
          {costed && <td className={`${td} text-right tabular-nums`}>{tot.book ? Math.round(tot.book).toLocaleString("en-US") : "—"}</td>}
          <td className={td} colSpan={3} />
          <td className={`${td} text-right tabular-nums`}>{tot.action}</td>
          {costed && <td className={`${td} text-right tabular-nums`} title={money(tot.actionRcn)}>{tot.actionRcn ? Math.round(tot.actionRcn).toLocaleString("en-US") : "—"}</td>}
        </tr>
      </tbody>
    </Table>
  );
}
