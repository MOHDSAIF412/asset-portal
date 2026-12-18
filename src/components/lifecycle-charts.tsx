import Link from "next/link";
import type { ReactNode } from "react";
import { RECOMMENDATION_LABEL, type Recommendation } from "@/lib/engine";

/*
 * Server-rendered charts for the lifecycle dashboard: plain HTML/SVG, no chart library.
 * Colours were checked with the dataviz palette validator (no failures; the lighter hues carry
 * visible labels and every chart has a table on the same page).
 */

export const REC_COLOR: Record<string, string> = { replace: "#B71C1C", plan: "#F07A2E", overhaul: "#7B4FC4", monitor: "#D9A400", maintain: "#2E9D4F", retired: "#94A3B8" };
export const REC_INK: Record<string, string> = { replace: "#fff", plan: "#fff", overhaul: "#fff", monitor: "#1f2937", maintain: "#fff", retired: "#fff" };
export const SERIES = { rcn: "#3F51A8", book: "#3B9BE8", committed: "#3F51A8", pending: "#F07A2E", estimate: "#5DB0F0", other: "#3B9BE8", action: "#F07A2E" };
export const NAVY = "#24346B";

export const compact = (n: number) => (Math.abs(n) >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : Math.abs(n) >= 1e3 ? `${(n / 1e3).toFixed(Math.abs(n) >= 1e5 ? 0 : 1)}k` : `${Math.round(n)}`);
export const pct = (x: number | null | undefined) => (x == null ? "—" : `${Math.round(x * 100)}%`);

export function DecisionChip({ r, children }: { r: string; children?: ReactNode }) {
  return (
    <span className="inline-flex items-center whitespace-nowrap rounded px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider" style={{ background: REC_COLOR[r] ?? "#64748b", color: REC_INK[r] ?? "#fff" }}>
      {children ?? RECOMMENDATION_LABEL[r as Recommendation] ?? r}
    </span>
  );
}

export function SectionTitle({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="text-sm font-extrabold uppercase tracking-[0.12em]" style={{ color: NAVY }}>{children}</h2>
      {note && <span className="text-xs text-muted">{note}</span>}
    </div>
  );
}

export function Legend({ items }: { items: [string, string][] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
      {items.map(([c, l]) => (
        <span key={l} className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: c }} />
          {l}
        </span>
      ))}
    </div>
  );
}

/** Donut of assets by decision; each arc links to the filtered register. */
export function DecisionDonut({ data, total, href }: { data: { rec: string; n: number }[]; total: number; href: (r: string) => string }) {
  const R = 64;
  const C = 2 * Math.PI * R;
  const sum = data.reduce((s, d) => s + d.n, 0);
  let offset = 0;
  const gap = sum > 0 && data.filter((d) => d.n).length > 1 ? 2.5 : 0;
  return (
    <svg viewBox="0 0 180 180" className="h-44 w-44 shrink-0" role="img" aria-label={`${total} assets by decision`}>
      <circle cx="90" cy="90" r={R} fill="none" stroke="#EEF2F7" strokeWidth="24" />
      {data.map((d) => {
        if (!d.n) return null;
        const len = (d.n / sum) * C;
        const el = (
          <a key={d.rec} href={href(d.rec)}>
            <circle cx="90" cy="90" r={R} fill="none" stroke={REC_COLOR[d.rec]} strokeWidth="24" strokeDasharray={`${Math.max(0.5, len - gap)} ${C}`} strokeDashoffset={-offset} transform="rotate(-90 90 90)" className="transition-opacity hover:opacity-80">
              <title>{`${RECOMMENDATION_LABEL[d.rec as Recommendation]}: ${d.n} (${Math.round((d.n / sum) * 100)}%)`}</title>
            </circle>
          </a>
        );
        offset += len;
        return el;
      })}
      <text x="90" y="88" textAnchor="middle" className="fill-ink" style={{ fontSize: 30, fontWeight: 800 }}>{total.toLocaleString()}</text>
      <text x="90" y="108" textAnchor="middle" className="fill-slate-500" style={{ fontSize: 11 }}>active assets</text>
    </svg>
  );
}

/** Two bars per row (replacement cost new vs value in place), report-style. */
export function PairedBars({ rows, currency }: { rows: { label: string; sub?: string; href?: string; a: number; b: number }[]; currency: string }) {
  const max = Math.max(1, ...rows.flatMap((r) => [r.a, r.b]));
  return (
    <div className="space-y-3">
      {rows.map((r) => (
        <div key={r.label} className="grid grid-cols-[minmax(7rem,11rem)_1fr] items-center gap-3">
          <div className="min-w-0 text-xs">
            {r.href ? <Link href={r.href} className="font-semibold text-ink hover:text-brand-600">{r.label}</Link> : <span className="font-semibold">{r.label}</span>}
            {r.sub && <div className="truncate text-[11px] text-muted">{r.sub}</div>}
          </div>
          <div className="space-y-0.5">
            {([["a", SERIES.rcn, "Replacement cost new"], ["b", SERIES.book, "Value in place"]] as const).map(([k, c, l]) => (
              <div key={k} className="flex items-center gap-1.5" title={`${l}: ${currency} ${Math.round(r[k]).toLocaleString("en-US")}`}>
                <div className="h-3 rounded-r" style={{ width: `${(r[k] / max) * 85}%`, minWidth: r[k] ? 2 : 0, background: c }} />
                <span className="text-[11px] font-semibold tabular-nums text-ink">{r[k] ? compact(r[k]) : "—"}</span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Average life used per group against the decision bands (keep / watch / plan / beyond life). */
export function LifeBands({ rows, overhaul, plan }: { rows: { label: string; href?: string; value: number | null; n: number }[]; overhaul: number; plan: number }) {
  const MAX = 1.5;
  const x = (v: number) => `${(Math.min(v, MAX) / MAX) * 100}%`;
  const band = (v: number) => (v >= 1 ? REC_COLOR.replace : v >= plan ? REC_COLOR.plan : v >= overhaul ? REC_COLOR.monitor : SERIES.rcn);
  return (
    <div>
      <div className="mb-3">
        <Legend items={[[SERIES.rcn, `Keep < ${Math.round(overhaul * 100)}%`], [REC_COLOR.monitor, `Watch ${Math.round(overhaul * 100)}–${Math.round(plan * 100)}%`], [REC_COLOR.plan, `Plan ${Math.round(plan * 100)}–100%`], [REC_COLOR.replace, "Beyond design life"]]} />
      </div>
      <div className="space-y-2">
        {rows.map((r) => (
          <div key={r.label} className="grid grid-cols-[minmax(7rem,11rem)_1fr] items-center gap-3">
            <div className="min-w-0 truncate text-xs font-semibold">{r.href ? <Link href={r.href} className="hover:text-brand-600">{r.label}</Link> : r.label}</div>
            <div className="relative h-6">
              <div className="absolute inset-y-0 rounded-l bg-slate-50" style={{ left: 0, width: x(overhaul) }} />
              <div className="absolute inset-y-0 bg-amber-50" style={{ left: x(overhaul), width: `calc(${x(plan)} - ${x(overhaul)})` }} />
              <div className="absolute inset-y-0 bg-orange-50" style={{ left: x(plan), width: `calc(${x(1)} - ${x(plan)})` }} />
              <div className="absolute inset-y-0 rounded-r bg-red-50" style={{ left: x(1), right: 0 }} />
              {[overhaul, plan, 1].map((t) => (
                <div key={t} className="absolute inset-y-0 border-l border-dashed border-slate-400" style={{ left: x(t) }} />
              ))}
              {r.value != null ? (
                <div className="absolute top-1.5 flex h-3 items-center" style={{ left: 0, width: x(r.value) }} title={`${r.label}: ${pct(r.value)} of adjusted design life used on average (${r.n} assets)`}>
                  <div className="h-3 w-full rounded-r" style={{ background: band(r.value) }} />
                  <span className="absolute left-full ml-1.5 text-[11px] font-bold tabular-nums text-ink">{pct(r.value)}</span>
                </div>
              ) : (
                <span className="absolute left-1 top-1 text-[11px] text-muted">age unknown</span>
              )}
            </div>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-[minmax(7rem,11rem)_1fr] gap-3 pt-1 text-[10px] text-muted">
        <span />
        <div className="relative h-3">
          {[0, overhaul, plan, 1, 1.5].map((t) => (
            <span key={t} className="absolute -translate-x-1/2 tabular-nums" style={{ left: x(t) }}>{Math.round(t * 100)}%</span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Ten-year capex: stacked committed / pending / engine estimate per year. */
export function CapexColumns({ years: raw, currency, href, byCount }: { years: { year: number; committed: number; pending: number; estimate: number; estimateAssets: number; plans: number }[]; currency: string; href: (y: number) => string; byCount?: boolean }) {
  // Without costs, show how many assets fall due each year instead (plans as pending, the rest as engine estimate).
  const years = byCount ? raw.map((y) => ({ ...y, committed: 0, pending: y.plans, estimate: y.estimateAssets })) : raw;
  const max = Math.max(1, ...years.map((y) => y.committed + y.pending + y.estimate));
  return (
    <div>
      <div className="flex h-48 items-end gap-1.5">
        {years.map((y) => {
          const t = y.committed + y.pending + y.estimate;
          return (
            <Link key={y.year} href={href(y.year)} className="group flex h-full flex-1 flex-col items-center justify-end" title={byCount ? `${y.year}: ${y.plans} open plans, ${y.estimateAssets} assets due with no plan` : `${y.year}: ${currency} ${Math.round(t).toLocaleString("en-US")} (committed ${compact(y.committed)}, pending ${compact(y.pending)}, estimate ${compact(y.estimate)} for ${y.estimateAssets} assets)`}>
              <span className="mb-1 text-[10px] font-semibold tabular-nums text-ink">{t ? (byCount ? t : compact(t)) : ""}</span>
              <div className="flex w-full flex-col-reverse gap-[2px] group-hover:opacity-85" style={{ height: `${(t / max) * 80}%` }}>
                {([["committed", SERIES.committed], ["pending", SERIES.pending], ["estimate", SERIES.estimate]] as const).map(([k, c], i, arr) =>
                  y[k] > 0 ? <div key={k} className={i === arr.length - 1 || arr.slice(i + 1).every(([kk]) => !y[kk]) ? "rounded-t" : ""} style={{ height: `${(y[k] / t) * 100}%`, background: c, minHeight: 2 }} /> : null,
                )}
              </div>
              <span className="mt-1 text-[10px] tabular-nums text-muted">{y.year}</span>
            </Link>
          );
        })}
      </div>
      <div className="mt-2">
        <Legend items={byCount ? [[SERIES.pending, "Open replacement plans"], [SERIES.estimate, "Due by the engine, no plan yet"]] : [[SERIES.committed, "Committed (approved / ordered)"], [SERIES.pending, "Pending approval"], [SERIES.estimate, "Engine estimate, no plan yet"]]} />
      </div>
    </div>
  );
}

/** Remaining-life histogram, split into assets to plan or replace vs the rest. */
export function LifeHistogram({ buckets }: { buckets: { key: string; label: string; n: number; action: number }[] }) {
  const max = Math.max(1, ...buckets.map((b) => b.n));
  return (
    <div>
      <div className="flex h-40 items-end gap-2">
        {buckets.map((b) => (
          <div key={b.key} className="flex h-full flex-1 flex-col items-center justify-end" title={`${b.label}: ${b.n} assets, ${b.action} to plan or replace`}>
            <span className="mb-1 text-[11px] font-semibold tabular-nums">{b.n || ""}</span>
            <div className="flex w-full flex-col-reverse gap-[2px]" style={{ height: `${(b.n / max) * 82}%` }}>
              {b.action > 0 && <div style={{ height: `${(b.action / b.n) * 100}%`, background: SERIES.action, minHeight: 2 }} className={b.action === b.n ? "rounded-t" : ""} />}
              {b.n - b.action > 0 && <div className="rounded-t" style={{ height: `${((b.n - b.action) / b.n) * 100}%`, background: SERIES.other, minHeight: 2 }} />}
            </div>
            <span className="mt-1 whitespace-nowrap text-[10px] text-muted">{b.label}</span>
          </div>
        ))}
      </div>
      <div className="mt-2"><Legend items={[[SERIES.action, "Plan or replace"], [SERIES.other, "Other"]]} /></div>
    </div>
  );
}

/** Health score against share of design life used; every dot links to its asset. */
export function HealthLifeScatter({ points, overhaul, plan }: { points: { id: string; code: string; name: string; x: number; y: number; rec: string }[]; overhaul: number; plan: number }) {
  const W = 1100;
  const H = 380;
  const L = 40;
  const B = 30;
  const T = 12;
  const Rr = 12;
  const sx = (v: number) => L + (Math.min(v, 1.6) / 1.6) * (W - L - Rr);
  const sy = (v: number) => T + (1 - v / 100) * (H - T - B);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Health score against design life used">
      <rect x={sx(1)} y={T} width={sx(1.6) - sx(1)} height={H - T - B} fill="#FEF2F2" />
      <rect x={sx(plan)} y={T} width={sx(1) - sx(plan)} height={H - T - B} fill="#FFF7ED" />
      {[0, 25, 50, 75, 100].map((v) => (
        <g key={v}>
          <line x1={L} x2={W - Rr} y1={sy(v)} y2={sy(v)} stroke="#E5E7EB" />
          <text x={L - 6} y={sy(v) + 3} textAnchor="end" style={{ fontSize: 11 }} className="fill-slate-500">{v}</text>
        </g>
      ))}
      {[overhaul, plan, 1].map((t) => (
        <line key={t} x1={sx(t)} x2={sx(t)} y1={T} y2={H - B} stroke="#94A3B8" strokeDasharray="4 3" />
      ))}
      {[0, 0.4, 0.8, 1.2, 1.6].map((t) => (
        <text key={t} x={sx(t)} y={H - B + 14} textAnchor="middle" style={{ fontSize: 11 }} className="fill-slate-500">{t === 1.6 ? "160%+" : `${Math.round(t * 100)}%`}</text>
      ))}
      <text x={(L + W) / 2} y={H - 2} textAnchor="middle" style={{ fontSize: 12, fontWeight: 600 }} className="fill-slate-600">Design life used (environment-adjusted)</text>
      <text x={10} y={(T + H - B) / 2} textAnchor="middle" transform={`rotate(-90 10 ${(T + H - B) / 2})`} style={{ fontSize: 12, fontWeight: 600 }} className="fill-slate-600">Health score</text>
      <text x={sx(1) + 8} y={T + 16} style={{ fontSize: 11, fontWeight: 700, letterSpacing: 1 }} className="fill-red-700">BEYOND DESIGN LIFE</text>
      <text x={sx(plan) + 6} y={T + 16} style={{ fontSize: 11, fontWeight: 700, letterSpacing: 1 }} className="fill-orange-700">PLAN</text>
      {points.map((p) => (
        <a key={p.id} href={`/assets/${p.id}`}>
          <circle cx={sx(p.x)} cy={sy(p.y)} r="6" fill={REC_COLOR[p.rec] ?? "#64748b"} stroke="#fff" strokeWidth="2" className="transition-[r] hover:[r:8]">
            <title>{`${p.code} ${p.name}\nHealth ${p.y} · ${Math.round(p.x * 100)}% of life used · ${RECOMMENDATION_LABEL[p.rec as Recommendation] ?? p.rec}`}</title>
          </circle>
        </a>
      ))}
    </svg>
  );
}

/** 100% bar of the decision mix for one row of the register. */
export function MixBar({ mix, total }: { mix: Record<string, number>; total: number }) {
  return (
    <div className="flex h-2.5 w-full min-w-24 gap-[2px] overflow-hidden rounded">
      {["replace", "plan", "overhaul", "monitor", "maintain"].map((r) =>
        mix[r] ? <div key={r} style={{ width: `${(mix[r] / total) * 100}%`, background: REC_COLOR[r] }} title={`${RECOMMENDATION_LABEL[r as Recommendation]}: ${mix[r]}`} /> : null,
      )}
    </div>
  );
}
