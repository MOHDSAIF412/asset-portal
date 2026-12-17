import Link from "next/link";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { portfolioSummary } from "@/server/services/lifecycle";
import { Card, PageHeader, Table, td, th } from "@/components/ui";
import { HealthPill, RecBadge } from "@/components/health";
import { CriticalityBadge } from "@/components/status";
import { RECOMMENDATION_LABEL, STAGE_LABEL, type Recommendation } from "@/lib/engine";

export const metadata = { title: "Lifecycle & Replacement" };

const REC_ORDER: Recommendation[] = ["replace", "plan", "overhaul", "monitor", "maintain"];
const STAGE_ORDER = ["early_life", "useful_life", "ageing", "end_of_life", "beyond_design_life", "unknown_age"] as const;
const money = (n: number) => (n >= 1e6 ? `AED ${(n / 1e6).toFixed(2)}M` : n >= 1e4 ? `AED ${Math.round(n / 1e3)}k` : `AED ${Math.round(n).toLocaleString("en-US")}`);

export default async function LifecyclePage() {
  const actor = await requireActor("lifecycle:view");
  const s = await portfolioSummary(db, actor);
  const active = s.total - (s.byRecommendation.retired ?? 0);
  const maxYear = Math.max(1, ...s.horizon.map((h) => h.count));
  return (
    <>
      <PageHeader title="Lifecycle & Replacement" subtitle={`${active.toLocaleString()} active assets · ${s.scored.toLocaleString()} with enough data to score`} />
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="flex items-center gap-3 rounded-lg border border-line bg-white p-4">
          <HealthPill h={s.averageHealth} size="lg" />
          <div>
            <p className="text-xs font-medium text-muted">Average health</p>
            <p className="text-xs text-muted">of scored assets</p>
          </div>
        </div>
        {REC_ORDER.map((r) => (
          <Link key={r} href={`/assets?recommendation=${r}&sort=risk&dir=desc`} className="rounded-lg border border-line bg-white p-4 hover:border-brand-500">
            <p className="text-xs font-medium text-muted">{RECOMMENDATION_LABEL[r]}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{(s.byRecommendation[r] ?? 0).toLocaleString()}</p>
          </Link>
        ))}
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-3">
        <Card title="Replacement horizon (10 years)" className="lg:col-span-2" actions={<span className="text-xs text-muted">Count and replacement cost where recorded</span>}>
          <div className="flex h-44 items-end gap-2">
            {s.horizon.map((h) => (
              <Link key={h.year} href={`/assets?replacementYear=${h.year}&sort=risk&dir=desc`} className="group flex h-full flex-1 flex-col items-center justify-end" title={`${h.count} assets · ${money(h.cost)}`}>
                <span className="mb-1 text-xs tabular-nums text-muted group-hover:text-ink">{h.count || ""}</span>
                <div className="w-full rounded-t bg-brand-500 group-hover:bg-brand-600" style={{ height: `${(h.count / maxYear) * 100}%`, minHeight: h.count ? 3 : 0 }} />
                <span className="mt-1 text-xs text-muted">{h.year}</span>
              </Link>
            ))}
          </div>
          <p className="mt-3 text-sm">
            Next 3 years: <strong>{s.horizon.slice(0, 3).reduce((a, h) => a + h.count, 0)}</strong> assets, <strong>{money(s.horizon.slice(0, 3).reduce((a, h) => a + h.cost, 0))}</strong> recorded replacement cost.
            <span className="text-muted"> Assets without a replacement or purchase cost add to the count but not the total.</span>
          </p>
        </Card>
        <Card title="Life stage">
          <ul className="space-y-2">
            {STAGE_ORDER.map((st) => {
              const n = s.byStage[st] ?? 0;
              return (
                <li key={st}>
                  <Link href={`/assets?stage=${st}`} className="group block">
                    <div className="flex justify-between text-sm">
                      <span className="group-hover:text-brand-600">{STAGE_LABEL[st]}</span>
                      <span className="tabular-nums text-muted">{n}</span>
                    </div>
                    <div className="mt-1 h-1.5 rounded bg-slate-100">
                      <div className={`h-1.5 rounded ${st === "beyond_design_life" ? "bg-red-600" : st === "end_of_life" ? "bg-orange-500" : st === "unknown_age" ? "bg-slate-300" : "bg-brand-500"}`} style={{ width: `${active ? (n / active) * 100 : 0}%` }} />
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>
      </div>

      <Card title="Highest risk first" pad={false} actions={<span className="text-xs text-muted">Risk = (100 − health) × criticality</span>}>
        {s.top.length === 0 ? (
          <p className="p-4 text-sm text-muted">Nothing needs action. Assets that need replacement, overhaul or monitoring appear here.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <th className={th}>Asset</th>
                <th className={th}>Health</th>
                <th className={th}>Recommendation</th>
                <th className={th}>Why</th>
                <th className={th}>Criticality</th>
                <th className={th}>Replace by</th>
              </tr>
            </thead>
            <tbody>
              {s.top.map((t) => (
                <tr key={t.id}>
                  <td className={td}>
                    <Link href={`/assets/${t.id}`} className="font-mono text-xs text-brand-600 hover:underline">{t.assetCode}</Link>
                    <div className="font-medium">{t.name}</div>
                  </td>
                  <td className={td}><HealthPill h={t.health} /></td>
                  <td className={td}><RecBadge r={t.recommendation} /></td>
                  <td className={`${td} max-w-md text-xs`}>{t.reasons.join(" ")}</td>
                  <td className={td}><CriticalityBadge v={t.criticality} /></td>
                  <td className={`${td} tabular-nums`}>{t.replacementYear ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      <p className="mt-3 text-xs text-muted">
        Rules: grade 5 or beyond life in poor condition → replace; {"≥"} the planning share of design life, grade 4, or repeated breakdowns → plan; fair with plenty of life left → overhaul. Thresholds are set in Lifecycle Settings.
      </p>
    </>
  );
}
