import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { RECOMMENDATION_LABEL, type Recommendation } from "@/lib/engine";

/*
 * Server-rendered charts for the lifecycle dashboard: plain HTML/SVG, no chart library.
 * Colours were checked with the dataviz palette validator (no failures; the lighter hues carry
 * visible labels and every chart has a table on the same page).
 */

export const REC_COLOR: Record<string, string> = { replace: "#C4321F", plan: "#EA8A2F", overhaul: "#7A5CC9", monitor: "#D9AE1E", maintain: "#008F7A", retired: "#8D9B97" };
export const SERIES = { rcn: "#008F7A", pending: "#EA8A2F", estimate: "#1A8578", other: "#9CCFC6", action: "#EA8A2F" };
export const STAGE_ORDER = ["early_life", "useful_life", "ageing", "end_of_life", "beyond_design_life", "unknown_age"] as const;
export const STAGE_COLOR: Record<string, string> = { early_life: "#9CCFC6", useful_life: "#4FA99C", ageing: "#0B6B62", end_of_life: "#EA8A2F", beyond_design_life: "#C4321F", unknown_age: "#C3CECB" };
const ORDER = ["replace", "plan", "overhaul", "monitor", "maintain"] as const;

export const pct = (x: number | null | undefined) => (x == null ? "—" : `${Math.round(x * 100)}%`);

/** The whole portfolio as one bar, split by decision, with every part named and linked. For dark panels. */
export function DecisionBand({ counts }: { counts: Record<string, number> }) {
  const rows = ORDER.map((r) => ({ r, n: counts[r] ?? 0 }));
  const total = rows.reduce((a, x) => a + x.n, 0);
  if (!total) return null;
  const legend = rows.filter((x) => x.n || x.r === "replace");
  const href = (r: string) => `/assets?recommendation=${r}&sort=risk&dir=desc`;
  return (
    <div>
      <div className="flex h-10 gap-[3px] overflow-hidden rounded-md">
        {rows.filter((x) => x.n).map((x) => (
          <Link key={x.r} href={href(x.r)} title={`${RECOMMENDATION_LABEL[x.r]}: ${x.n}`} aria-label={`${RECOMMENDATION_LABEL[x.r]}: ${x.n}`} className="min-w-1.5 transition-opacity hover:opacity-85" style={{ flex: `${x.n} 1 0`, background: x.r === "maintain" ? "#3FB5A3" : REC_COLOR[x.r] }} />
        ))}
      </div>
      <ul className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-[repeat(var(--parts),minmax(0,1fr))]" style={{ "--parts": legend.length } as CSSProperties}>
        {legend.map((x) => (
          <li key={x.r}>
            <Link href={href(x.r)} className="group block">
              <span className="flex items-center gap-2 text-xl font-semibold leading-tight">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: x.r === "maintain" ? "#3FB5A3" : REC_COLOR[x.r] }} aria-hidden />
                {x.n.toLocaleString()}
              </span>
              <span className="mt-0.5 block text-[13px] leading-snug text-white/80 group-hover:text-white group-hover:underline">{RECOMMENDATION_LABEL[x.r]}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SectionTitle({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h2 className="text-[15px] font-semibold">{children}</h2>
      {note && <span className="text-[13px] text-muted">{note}</span>}
    </div>
  );
}

export function Legend({ items }: { items: [string, string][] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted">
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
      <circle cx="90" cy="90" r={R} fill="none" stroke="#EDF1F0" strokeWidth="20" />
      {data.map((d) => {
        if (!d.n) return null;
        const len = (d.n / sum) * C;
        const el = (
          <a key={d.rec} href={href(d.rec)}>
            <circle cx="90" cy="90" r={R} fill="none" stroke={REC_COLOR[d.rec]} strokeWidth="20" strokeDasharray={`${Math.max(0.5, len - gap)} ${C}`} strokeDashoffset={-offset} transform="rotate(-90 90 90)" className="transition-opacity hover:opacity-80">
              <title>{`${RECOMMENDATION_LABEL[d.rec as Recommendation]}: ${d.n} (${Math.round((d.n / sum) * 100)}%)`}</title>
            </circle>
          </a>
        );
        offset += len;
        return el;
      })}
      <text x="90" y="88" textAnchor="middle" className="fill-ink" style={{ fontSize: 32, fontWeight: 650 }}>{total.toLocaleString()}</text>
      <text x="90" y="108" textAnchor="middle" className="fill-slate-500" style={{ fontSize: 12 }}>active assets</text>
    </svg>
  );
}

/** One group's assets split by decision. The bar's length is its share of the largest group. */
export function DecisionBar({ mix, total, max }: { mix: Record<string, number>; total: number; max: number }) {
  return (
    <div className="flex items-center gap-2">
      <div className="flex h-3 gap-[2px] overflow-hidden rounded-r" style={{ width: `calc(${(total / Math.max(1, max)) * 100}% - ${(total / Math.max(1, max)) * 2.25}rem)`, minWidth: total ? 6 : 0 }}>
        {ORDER.map((k) => (mix[k] ? <span key={k} className="h-full min-w-[3px]" style={{ flex: `${mix[k]} 1 0`, background: REC_COLOR[k] }} title={`${RECOMMENDATION_LABEL[k as Recommendation]}: ${mix[k]}`} /> : null))}
      </div>
      <span className="text-[13px] font-semibold">{total.toLocaleString()}</span>
    </div>
  );
}

/** Share of design life used, on a track that runs to 150%. The tick is the end of design life. */
export function LifeMeter({ used, plan }: { used: number | null | undefined; plan: number }) {
  if (used == null) return <span className="text-[13px] text-muted">Age unknown</span>;
  const color = used >= 1 ? REC_COLOR.replace : used >= plan ? REC_COLOR.plan : SERIES.rcn;
  return (
    <span className="inline-flex items-center gap-2" title={`${pct(used)} of design life used`}>
      <span className="relative h-1.5 w-16 rounded-full bg-slate-200" aria-hidden>
        <span className="block h-full rounded-full" style={{ width: `${Math.min(used / 1.5, 1) * 100}%`, background: color }} />
        <span className="absolute -inset-y-[3px] left-2/3 w-px bg-slate-500" />
      </span>
      <span className="w-10 text-[13px] font-semibold">{pct(used)}</span>
    </span>
  );
}

/** Ten-year replacement plan: assets falling due per year (open plans vs engine estimate, counts only). */
export function CapexColumns({ years: raw, href }: { years: { year: number; estimateAssets: number; plans: number }[]; href: (y: number) => string }) {
  const years = raw.map((y) => ({ year: y.year, pending: y.plans, estimate: y.estimateAssets }));
  const max = Math.max(1, ...years.map((y) => y.pending + y.estimate));
  return (
    <div>
      <div className="flex h-48 items-end gap-1.5">
        {years.map((y) => {
          const t = y.pending + y.estimate;
          return (
            <Link key={y.year} href={href(y.year)} className="group flex h-full flex-1 flex-col items-center justify-end" title={`${y.year}: ${y.pending} open plans, ${y.estimate} assets due with no plan`}>
              <span className="mb-1 text-xs font-semibold tabular-nums text-ink">{t || ""}</span>
              <div className="flex w-full flex-col-reverse gap-[2px] group-hover:opacity-85" style={{ height: `${(t / max) * 80}%` }}>
                {y.pending > 0 && <div className={y.estimate ? "" : "rounded-t"} style={{ height: `${(y.pending / t) * 100}%`, background: SERIES.pending, minHeight: 2 }} />}
                {y.estimate > 0 && <div className="rounded-t" style={{ height: `${(y.estimate / t) * 100}%`, background: SERIES.estimate, minHeight: 2 }} />}
              </div>
              <span className="mt-1 text-xs tabular-nums text-muted">{y.year}</span>
            </Link>
          );
        })}
      </div>
      <div className="mt-2">
        <Legend items={[[SERIES.pending, "Open replacement plans"], [SERIES.estimate, "Due by the engine, no plan yet"]]} />
      </div>
    </div>
  );
}

/** Remaining-life histogram, split into assets to plan or replace vs the rest. */
export function LifeHistogram({ buckets }: { buckets: { key: string; label: string; n: number; action: number }[] }) {
  const max = Math.max(1, ...buckets.map((b) => b.n));
  return (
    <div>
      <div className="flex h-48 items-end gap-2">
        {buckets.map((b) => (
          <div key={b.key} className="flex h-full flex-1 flex-col items-center justify-end" title={`${b.label}: ${b.n} assets, ${b.action} to plan or replace`}>
            <span className="mb-1 text-xs font-semibold tabular-nums">{b.n || ""}</span>
            <div className="flex w-full flex-col-reverse gap-[2px]" style={{ height: `${(b.n / max) * 82}%` }}>
              {b.action > 0 && <div style={{ height: `${(b.action / b.n) * 100}%`, background: SERIES.action, minHeight: 2 }} className={b.action === b.n ? "rounded-t" : ""} />}
              {b.n - b.action > 0 && <div className="rounded-t" style={{ height: `${((b.n - b.action) / b.n) * 100}%`, background: SERIES.other, minHeight: 2 }} />}
            </div>
            <span className="mt-1 whitespace-nowrap text-xs text-muted">{b.label}</span>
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
  const H = 330;
  const L = 40;
  const B = 30;
  const T = 12;
  const Rr = 12;
  const sx = (v: number) => L + (Math.min(v, 1.6) / 1.6) * (W - L - Rr);
  const sy = (v: number) => T + (1 - v / 100) * (H - T - B);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full min-w-[44rem]" role="img" aria-label="Health score against design life used">
      <rect x={sx(1)} y={T} width={sx(1.6) - sx(1)} height={H - T - B} fill="#FBEFEC" />
      <rect x={sx(plan)} y={T} width={sx(1) - sx(plan)} height={H - T - B} fill="#FDF5EB" />
      {[0, 25, 50, 75, 100].map((v) => (
        <g key={v}>
          <line x1={L} x2={W - Rr} y1={sy(v)} y2={sy(v)} stroke="#E0E6E4" />
          <text x={L - 6} y={sy(v) + 3} textAnchor="end" style={{ fontSize: 12 }} className="fill-slate-500">{v}</text>
        </g>
      ))}
      {[overhaul, plan, 1].map((t) => (
        <line key={t} x1={sx(t)} x2={sx(t)} y1={T} y2={H - B} stroke="#8D9B97" strokeDasharray="4 3" />
      ))}
      {[0, 0.4, 0.8, 1.2, 1.6].map((t) => (
        <text key={t} x={sx(t)} y={H - B + 14} textAnchor="middle" style={{ fontSize: 12 }} className="fill-slate-500">{t === 1.6 ? "160%+" : `${Math.round(t * 100)}%`}</text>
      ))}
      <text x={(L + W) / 2} y={H - 2} textAnchor="middle" style={{ fontSize: 12, fontWeight: 600 }} className="fill-slate-600">Design life used (environment-adjusted)</text>
      <text x={10} y={(T + H - B) / 2} textAnchor="middle" transform={`rotate(-90 10 ${(T + H - B) / 2})`} style={{ fontSize: 12, fontWeight: 600 }} className="fill-slate-600">Health score</text>
      <text x={sx(1) + 8} y={T + 16} style={{ fontSize: 12, fontWeight: 600 }} className="fill-red-700">Beyond design life</text>
      <text x={sx(plan) + 6} y={T + 16} style={{ fontSize: 12, fontWeight: 600 }} className="fill-orange-700">Plan</text>
      {points.map((p) => (
        <a key={p.id} href={`/assets/${p.id}`}>
          <circle cx={sx(p.x)} cy={sy(p.y)} r="6" fill={REC_COLOR[p.rec] ?? "#6A7975"} stroke="#fff" strokeWidth="2" className="transition-[r] hover:[r:8]">
            <title>{`${p.code} ${p.name}\nHealth ${p.y} · ${Math.round(p.x * 100)}% of life used · ${RECOMMENDATION_LABEL[p.rec as Recommendation] ?? p.rec}`}</title>
          </circle>
        </a>
      ))}
    </svg>
  );
}
