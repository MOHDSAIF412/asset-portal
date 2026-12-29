import Link from "next/link";
import { ArrowRight, Copy, Gauge, Layers, RotateCcw, Search, TrendingDown, TriangleAlert, Wrench } from "lucide-react";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { askRegister, getInsights, type Answer, type PatternKind } from "@/server/services/insights";
import { Card, PageHeader, Table, btnClass, cx, inputBase, td, th } from "@/components/ui";
import { HealthPill, RecBadge } from "@/components/health";
import { CriticalityBadge } from "@/components/status";
import { chanceText } from "@/components/asset-forecast";
import { formatAge, formatDate } from "@/lib/dates";

export const metadata = { title: "Insights" };

const EXAMPLES = ["Which critical assets are most likely to fail?", "Assets beyond design life with no replacement plan", "Breakdowns by site", "How many assets are due for replacement in the next 3 years?"];
const ICON: Record<PatternKind, typeof Layers> = { model: Layers, outlier: TriangleAlert, comeback: RotateCcw, ppm: Wrench, mismatch: Gauge, wear: TrendingDown, duplicate: Copy };
const SHOWN = 8;

export default async function InsightsPage({ searchParams }: { searchParams: Promise<{ q?: string | string[]; all?: string }> }) {
  const actor = await requireActor("lifecycle:view");
  const sp = await searchParams;
  const q = (typeof sp.q === "string" ? sp.q : "").trim();
  const canAsk = actor.permissions.has("assets:view");
  const answer = q && canAsk ? await askRegister(db, actor, q) : null;
  const d = await getInsights(db, actor);
  const patterns = sp.all ? d.patterns : d.patterns.slice(0, SHOWN);
  return (
    <>
      <PageHeader title="Insights" subtitle="Worked out from your own records on this server. Nothing is sent outside." />
      <div className="space-y-5">
        {canAsk && (
          <section className="rounded-lg bg-brand-900 p-5 text-white sm:p-7">
            <form action="/insights" role="search" className="flex flex-col gap-3 sm:flex-row">
              <label htmlFor="ask" className="sr-only">Ask about your assets</label>
              <div className="relative min-w-0 flex-1">
                <Search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden />
                <input id="ask" name="q" defaultValue={q} maxLength={300} required placeholder="Ask about your assets" className={cx(inputBase, "w-full !pl-11 text-ink sm:!min-h-12 sm:!text-base")} />
              </div>
              <button className={cx(btnClass("primary"), "sm:min-h-12 sm:px-6")}>Ask</button>
            </form>
            {!answer && (
              <ul className="mt-4 flex flex-wrap gap-2" aria-label="Example questions">
                {EXAMPLES.map((e) => (
                  <li key={e}><Link href={`/insights?q=${encodeURIComponent(e)}`} className="block rounded-full border border-white/25 px-3.5 py-1.5 text-[13px] text-white/90 hover:bg-white/10">{e}</Link></li>
                ))}
              </ul>
            )}
          </section>
        )}
        {answer && <AnswerCard a={answer} />}

        <div className="grid items-start gap-5 xl:grid-cols-2">
          <Card title="Most likely to break down next" pad={false} actions={d.likely.length > 0 && <span className="text-[13px] text-muted">weighted by criticality</span>}>
            {d.likely.length === 0 ? (
              <p className="p-5 text-sm text-muted">There are too few breakdowns on record to learn from. Forecasts start once five have been logged.</p>
            ) : (
              <>
                <Table>
                  <thead>
                    <tr><th className={th}>Asset</th><th className={cx(th, "max-sm:hidden")}>Criticality</th><th className={th}>Next 90 days</th><th className={cx(th, "text-right")}>12 months</th></tr>
                  </thead>
                  <tbody>
                    {d.likely.map((l) => (
                      <tr key={l.id}>
                        <td className={td}>
                          <Link href={`/assets/${l.id}?tab=forecast`} className="font-semibold hover:text-brand-600">{l.name}</Link>
                          <div className="text-[13px] text-muted"><span className="font-mono text-brand-600">{l.code}</span> <span className="whitespace-nowrap">{l.breakdowns} breakdown{l.breakdowns === 1 ? "" : "s"} in {l.observedYears.toFixed(1).replace(".0", "")} years</span></div>
                        </td>
                        <td className={cx(td, "max-sm:hidden")}><CriticalityBadge v={l.criticality} /></td>
                        <td className={td}>
                          <span className="flex items-center gap-2.5 whitespace-nowrap font-semibold">
                            <span className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-200 max-sm:hidden" aria-hidden><span className="block h-full rounded-full bg-brand-500" style={{ width: `${l.p90 * 100}%` }} /></span>
                            {chanceText(l.p90)}
                          </span>
                        </td>
                        <td className={cx(td, "whitespace-nowrap text-right tabular-nums")}>{chanceText(l.p12)}</td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                {d.check && (
                  <p className="border-t border-line px-5 py-3.5 text-[13px] text-muted">
                    <span className="font-semibold text-ink">Tested on last year:</span> it would have expected {Math.round(d.check.expected)} of {d.check.assets} assets to break down, and {d.check.actual} did. Of its top {d.check.top}, {d.check.topHits} did.
                  </p>
                )}
              </>
            )}
          </Card>

          <Card title="Unusual patterns" pad={false} actions={d.patterns.length > SHOWN && !sp.all ? <Link href={`/insights?all=1${q ? `&q=${encodeURIComponent(q)}` : ""}`} className="text-[13px] font-medium text-brand-600 hover:underline">Show all {d.patterns.length}</Link> : undefined}>
            {patterns.length === 0 ? (
              <p className="p-5 text-sm text-muted">Nothing stands out in the records.</p>
            ) : (
              <ul className="divide-y divide-line">
                {patterns.map((p) => {
                  const Icon = ICON[p.kind];
                  return (
                    <li key={`${p.kind}-${p.assets[0].id}`} className="flex gap-3.5 px-5 py-4">
                      <Icon size={18} strokeWidth={1.75} className="mt-0.5 shrink-0 text-slate-500" aria-hidden />
                      <div className="min-w-0">
                        <p className="font-semibold leading-snug">{p.title}</p>
                        <p className="mt-1 text-sm text-muted">{p.evidence}</p>
                        <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[13px]">
                          {p.assets.slice(0, 6).map((a) => <Link key={a.id} href={`/assets/${a.id}?tab=${p.kind === "mismatch" || p.kind === "wear" ? "condition" : p.kind === "duplicate" ? "details" : "maintenance"}`} title={a.name} className="font-mono text-brand-600 hover:underline">{a.code}</Link>)}
                          {p.assets.length > 6 && <span className="text-muted">and {p.assets.length - 6} more</span>}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
        <p className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
          <span className="font-semibold text-ink">Confidence in the data</span>
          <span>{d.confidence.high} high</span><span>{d.confidence.medium} medium</span><span>{d.confidence.low} low</span>
          {d.recordStart && <span>Maintenance records start {formatDate(d.recordStart)}</span>}
        </p>
      </div>
    </>
  );
}

function AnswerCard({ a }: { a: Answer }) {
  const n = a.total.toLocaleString();
  const one = a.intent === "explain" ? a.rows[0] : null;
  const headline =
    a.intent === "unclear"
      ? "I couldn't tell what to look for"
      : a.average
        ? a.average.value == null
          ? `No ${a.average.what} is known for these assets`
          : `Average ${a.average.what}: ${a.average.what === "age" ? formatAge(a.average.value) : Math.round(a.average.value)}`
        : a.total === 0
          ? "No assets match"
          : a.groups.length
            ? `${n} asset${a.total === 1 ? "" : "s"} in ${a.groups.length} group${a.groups.length === 1 ? "" : "s"}`
            : `${n} asset${a.total === 1 ? "" : "s"}`;
  if (one)
    return (
      <Card title={<Link href={`/assets/${one.id}`} className="hover:text-brand-600">{one.name}</Link>} actions={<span className="font-mono text-[13px] text-brand-600">{one.code}</span>}>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2"><RecBadge r={one.recommendation} /><HealthPill h={one.health} />{one.fail12 != null && <span className="text-sm">{chanceText(one.fail12)} chance of a breakdown in 12 months</span>}</div>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm">{one.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
        <Link href={`/assets/${one.id}?tab=forecast`} className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline">See its forecast <ArrowRight size={15} aria-hidden /></Link>
      </Card>
    );
  return (
    <Card pad={false} title={headline} actions={a.average && a.average.value != null ? <span className="text-[13px] text-muted">from {a.average.known} of {n} assets</span> : a.rows.length < a.total && a.rows.length > 0 ? <span className="text-[13px] text-muted">first {a.rows.length} shown</span> : undefined}>
      {(a.understood.length > 0 || a.unused.length > 0 || a.intent === "unclear") && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-3 text-[13px]">
          {a.understood.map((u) => <span key={u} className="rounded-full bg-brand-50 px-2.5 py-1 font-medium text-brand-700">{u}</span>)}
          {a.unused.length > 0 && <span className="text-amber-900">Not understood, so ignored: {a.unused.map((u) => `“${u}”`).join(", ")}</span>}
          {a.intent === "unclear" && <span className="text-muted">Try a category, site, condition, age or decision, or an asset code.</span>}
        </div>
      )}
      {a.groups.length > 0 && (
        <Table stack>
          <thead><tr>{["Group", "Assets", "Health", "To plan or replace", "Breakdowns, 12 months"].map((h, i) => <th key={h} className={cx(th, i > 0 && i !== 2 && "text-right")}>{h}</th>)}</tr></thead>
          <tbody>
            {a.groups.map((g) => (
              <tr key={g.label}>
                <td className={cx(td, "font-medium")}>{g.label}</td>
                <td data-label="Assets" className={cx(td, "text-right tabular-nums")}>{g.n}</td>
                <td data-label="Health" className={td}><HealthPill h={g.health == null ? null : Math.round(g.health)} /></td>
                <td data-label="To plan or replace" className={cx(td, "text-right tabular-nums")}>{g.toReplace || "—"}</td>
                <td data-label="Breakdowns, 12 months" className={cx(td, "text-right tabular-nums")}>{g.breakdowns || "—"}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {a.rows.length > 0 && (
        <Table stack>
          <thead><tr>{["Asset", "Location", "Criticality", "Age", "Health", "Breakdown, 12 months", "Decision"].map((h) => <th key={h} className={cx(th, h === "Location" && "max-md:hidden")}>{h}</th>)}</tr></thead>
          <tbody>
            {a.rows.map((r) => (
              <tr key={r.id}>
                <td className={cx(td, "min-w-44")}><Link href={`/assets/${r.id}`} className="font-semibold hover:text-brand-600">{r.name}</Link><div className="font-mono text-[13px] text-brand-600">{r.code}</div></td>
                <td data-label="Location" className={cx(td, "max-w-64 text-[13px] max-md:hidden")}>{r.location}</td>
                <td data-label="Criticality" className={td}><CriticalityBadge v={r.criticality} /></td>
                <td data-label="Age" className={cx(td, "whitespace-nowrap")}>{formatAge(r.ageYears)}</td>
                <td data-label="Health" className={td}><HealthPill h={r.health} /></td>
                <td data-label="Breakdown, 12 months" className={cx(td, "tabular-nums")}>{r.fail12 == null ? "—" : chanceText(r.fail12)}</td>
                <td data-label="Decision" className={td} title={r.reasons.join(" ")}><RecBadge r={r.recommendation} /></td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}
