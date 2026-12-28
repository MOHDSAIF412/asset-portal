import Link from "next/link";
import { Card, Stat, StatStrip, Table, cx, td, th } from "./ui";
import { Legend, REC_COLOR } from "./lifecycle-charts";
import { formatDate } from "@/lib/dates";
import { LOW_HEALTH, type Scenario, type ScenarioLine } from "@/lib/forecast";
import type { EvidenceKey } from "@/lib/engine";
import type { AssetForecast } from "@/server/services/insights";

const SCENARIO: Record<Scenario, { label: string; color: string }> = {
  keep: { label: "Keep as it is", color: REC_COLOR.maintain },
  overhaul: { label: "Overhaul now", color: REC_COLOR.overhaul },
  replace: { label: "Replace now", color: REC_COLOR.replace },
};
const CONFIDENCE = { high: "High", medium: "Medium", low: "Low" };
/** What to record next, most useful first, and where. */
const MISSING: Record<EvidenceKey, { text: string; to: string }> = {
  condition: { text: "Record a condition grade", to: "?tab=condition" },
  start: { text: "Add the commissioning or installation date", to: "/edit" },
  life: { text: "Set the useful life", to: "/edit" },
  ppm: { text: "Record a completed PPM visit", to: "?tab=maintenance" },
  fresh: { text: "Grade the condition again, the last grade is old", to: "?tab=condition" },
  trend: { text: "Record a second condition grade, six months or more after the first", to: "?tab=condition" },
};

/** "Under 1%" and "over 95%" keep a forecast from sounding like a certainty. */
export const chanceText = (p: number) => (p < 0.01 ? "Under 1%" : p > 0.95 ? "Over 95%" : `${Math.round(p * 100)}%`);

/** Health for ten years under three choices. Labels sit at the line ends, moved apart when the lines finish close together. */
function ScenarioChart({ lines, startYear, small }: { lines: ScenarioLine[]; startYear: number; small?: boolean }) {
  // On a phone the legend above names the lines, which leaves the full width for the plot.
  const W = small ? 340 : 760;
  const H = small ? 220 : 300;
  const [L, R, T, B] = [34, small ? 16 : 118, 12, 28];
  const n = lines[0].health.length - 1;
  const x = (i: number) => L + (i / n) * (W - L - R);
  const y = (v: number) => T + (1 - v / 100) * (H - T - B);
  const ends = lines.map((l) => ({ l, y: y(l.health[n]) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 17);
  const over = Math.max(0, (ends.at(-1)?.y ?? 0) - (H - B));
  for (const e of ends) e.y -= over;
  const step = (W - L - R) / n;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={small ? "w-full sm:hidden" : "w-full max-sm:hidden"} role="img" aria-label="Health score for the next ten years if the asset is kept, overhauled or replaced">
      <rect x={L} y={y(LOW_HEALTH)} width={W - L - R} height={H - B - y(LOW_HEALTH)} fill="#FBEFEC" />
      {[0, 25, 50, 75, 100].map((v) => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="#E0E6E4" />
          <text x={L - 8} y={y(v) + 4} textAnchor="end" style={{ fontSize: 12 }} className="fill-slate-500">{v}</text>
        </g>
      ))}
      {Array.from({ length: n + 1 }, (_, i) => i).filter((i) => i % 2 === 0).map((i) => (
        <text key={i} x={x(i)} y={H - 8} textAnchor="middle" style={{ fontSize: 12 }} className="fill-slate-500">{startYear + i}</text>
      ))}
      {[...lines].reverse().map((l) => (
        <polyline key={l.scenario} points={l.health.map((h, i) => `${x(i)},${y(h)}`).join(" ")} fill="none" stroke={SCENARIO[l.scenario].color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      ))}
      {ends.map((e) => (
        <g key={e.l.scenario}>
          <circle cx={x(n)} cy={y(e.l.health[n])} r="4" fill={SCENARIO[e.l.scenario].color} stroke="#fff" strokeWidth="2" />
          {!small && <text x={x(n) + 10} y={e.y + 4} style={{ fontSize: 13, fontWeight: 600 }} className="fill-ink">{SCENARIO[e.l.scenario].label}</text>}
        </g>
      ))}
      {lines[0].health.map((_, i) => (
        <g key={i} className="group">
          <line x1={x(i)} x2={x(i)} y1={T} y2={H - B} stroke="#8D9B97" className="opacity-0 group-hover:opacity-100" />
          {lines.map((l) => <circle key={l.scenario} cx={x(i)} cy={y(l.health[i])} r="4" fill={SCENARIO[l.scenario].color} stroke="#fff" strokeWidth="2" className="opacity-0 group-hover:opacity-100" />)}
          <rect x={x(i) - step / 2} y={T} width={step} height={H - T - B} fill="transparent">
            <title>{`${startYear + i}\n${lines.map((l) => `${SCENARIO[l.scenario].label}: ${l.health[i]}`).join("\n")}`}</title>
          </rect>
        </g>
      ))}
    </svg>
  );
}

export function AssetForecastPanel({ assetId, f }: { assetId: string; f: AssetForecast }) {
  if (f.recommendation === "retired") return <Card><p className="text-sm text-muted">This asset is retired, so there is nothing to forecast.</p></Card>;
  const b = f.breakdown;
  const c = f.confidence;
  const peers = b ? (b.peerName ? `${b.peers} ${b.peerName.toLowerCase()}` : `all ${b.peers} maintainable assets`) : "";
  return (
    <>
      <StatStrip>
        {f.maintainable && <Stat label="Chance of a breakdown, 90 days" value={b ? chanceText(b.p90) : "–"} note={b ? `${chanceText(b.p12)} within 12 months` : "Not enough breakdowns recorded yet"} />}
        <Stat
          label="Poor condition expected"
          value={f.trend.points === 0 ? "–" : f.trend.lifeLeft != null && f.trend.lifeLeft <= 0.2 ? "Now" : f.trend.poorOn ? formatDate(f.trend.poorOn).slice(3) : "–"}
          note={f.trend.points === 0 ? "Needs a condition grade" : f.trend.poorRange ? `Between ${f.trend.poorRange.map((d) => d.slice(0, 4)).join(" and ")}` : f.trend.poorOn ? "From design life only" : undefined}
        />
        {c && <Stat label="Confidence" value={CONFIDENCE[c.level]} note={`${c.score}% of the evidence is on record`} />}
      </StatStrip>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card title="Health if you keep, overhaul or replace it">
          {f.scenarios.length === 0 ? (
            <p className="text-sm text-muted">This needs a condition grade and a useful life.</p>
          ) : (
            <>
              <Legend items={f.scenarios.map((l) => [SCENARIO[l.scenario].color, SCENARIO[l.scenario].label])} />
              <div className="mt-3"><ScenarioChart lines={f.scenarios} startYear={f.startYear} /><ScenarioChart lines={f.scenarios} startYear={f.startYear} small /></div>
              <ul className="mt-4 grid gap-3 border-t border-line pt-4 text-sm sm:grid-cols-3">
                {f.scenarios.map((l) => (
                  <li key={l.scenario}>
                    <span className="block text-[13px] text-muted">{SCENARIO[l.scenario].label}</span>
                    <strong>{l.belowIn === 0 ? `Already below ${LOW_HEALTH}` : l.belowIn == null ? `Above ${LOW_HEALTH} past ${f.startYear + l.health.length - 1}` : `Below ${LOW_HEALTH} in ${f.startYear + l.belowIn}`}</strong>
                  </li>
                ))}
              </ul>
              <details className="mt-4 text-sm">
                <summary className="cursor-pointer text-[13px] font-medium text-brand-600">Figures and assumptions</summary>
                <div className="mt-3">
                  <Table>
                    <thead><tr><th className={th}>Year</th>{f.scenarios.map((l) => <th key={l.scenario} className={cx(th, "text-right")}>{SCENARIO[l.scenario].label}</th>)}</tr></thead>
                    <tbody>
                      {f.scenarios[0].health.map((_, i) => (
                        <tr key={i}><td className={td}>{f.startYear + i}</td>{f.scenarios.map((l) => <td key={l.scenario} className={cx(td, "text-right tabular-nums")}>{l.health[i]}</td>)}</tr>
                      ))}
                    </tbody>
                  </Table>
                </div>
                <p className="mt-3 text-muted">An overhaul is taken to bring the condition back to Good without changing the age. PPM compliance stays at today&apos;s level in every case.</p>
              </details>
            </>
          )}
        </Card>
        <div className="space-y-5">
          {b && (
            <Card title="Breakdown record">
              <p className="text-sm">
                <strong>{b.breakdowns}</strong> in the last {b.observedYears.toFixed(1)} years, or {b.ratePerYear.toFixed(1)} a year after allowing for similar assets. The average for {peers} is {b.peerRatePerYear.toFixed(1)} a year.
              </p>
            </Card>
          )}
          {c && c.missing.length > 0 && (
            <Card title="Makes this forecast better">
              <ul className="space-y-2 text-sm">
                {c.missing.map((k) => (
                  <li key={k}><Link href={`/assets/${assetId}${MISSING[k].to}`} className="text-brand-600 hover:underline">{MISSING[k].text}</Link></li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
