/**
 * How fast an asset wears, from its own condition grades. Pure and unit tested.
 *
 * Grades are turned into "share of life left" with the same table the engine uses for remaining life, so the
 * two always agree. Two estimates of the wear rate are combined:
 *  - design: one full life over the environment-adjusted design life;
 *  - measured: a straight line through this asset's own grades since it was last improved.
 * The longer the measured period, the more it counts (2 years of grades = half the weight).
 */
import { addDays, daysBetween, parseIsoDate } from "./dates";

/** Share of design life an asset in this grade still has. */
export const GRADE_LIFE_FACTOR: Record<number, number> = { 1: 0.9, 2: 0.7, 3: 0.45, 4: 0.2, 5: 0.05 };
const POOR = GRADE_LIFE_FACTOR[4];
/** Grades closer together than this say more about the surveyor than about the asset. */
const MIN_SPAN_DAYS = 180;
const HALF_WEIGHT_YEARS = 2;
const HORIZON_YEARS = 40;
/** Grades that must be lost before the trend may change a decision or be called unusual. */
export const CLEAR_DROP = 2;

export type GradePoint = { date: string; grade: number };
export type WearTrend = {
  /** Grades used: those since the asset last improved (for example after an overhaul). */
  points: number;
  /** Grades lost between the first and last of them. One grade can be rounding or a different surveyor. */
  drop: number;
  /** Share of life lost per year. */
  designRate: number | null;
  measuredRate: number | null;
  rate: number | null;
  /** Share of life left today, carried forward from the last grade. */
  lifeLeft: number | null;
  /** When the asset is expected to reach grade 4 (poor). Null when it is there already or can't be estimated. */
  poorOn: string | null;
  /** The same date from each estimate alone. Only set when both exist. */
  poorRange: [string, string] | null;
};

/** Continuous grade (1 to 5) for a share of life left. */
export function gradeForLifeLeft(f: number): number {
  for (let g = 1; g < 5; g++) {
    const hi = GRADE_LIFE_FACTOR[g];
    const lo = GRADE_LIFE_FACTOR[g + 1];
    if (f >= hi) return g;
    if (f > lo) return g + (hi - f) / (hi - lo);
  }
  return 5;
}

export function wearTrend(history: GradePoint[], adjustedLifeYears: number | null, today: string): WearTrend {
  const all = history.filter((p) => parseIsoDate(p.date) && p.date <= today && GRADE_LIFE_FACTOR[p.grade]).sort((a, b) => a.date.localeCompare(b.date));
  let from = 0;
  for (let i = 1; i < all.length; i++) if (all[i].grade < all[i - 1].grade) from = i;
  const pts = all.slice(from);
  const designRate = adjustedLifeYears && adjustedLifeYears > 0 ? 1 / adjustedLifeYears : null;
  const none: WearTrend = { points: pts.length, drop: 0, designRate, measuredRate: null, rate: designRate, lifeLeft: null, poorOn: null, poorRange: null };
  const last = pts.at(-1);
  if (!last) return none;

  const years = (d: string) => (daysBetween(pts[0].date, d) ?? 0) / 365.25;
  const span = years(last.date);
  let measuredRate: number | null = null;
  if (span * 365.25 >= MIN_SPAN_DAYS) {
    const xs = pts.map((p) => years(p.date));
    const ys = pts.map((p) => GRADE_LIFE_FACTOR[p.grade]);
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const my = ys.reduce((a, b) => a + b, 0) / ys.length;
    const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
    measuredRate = Math.max(0, -xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / sxx);
  }
  const w = measuredRate == null ? 0 : designRate == null ? 1 : span / (span + HALF_WEIGHT_YEARS);
  const rate = measuredRate == null ? designRate : w * measuredRate + (1 - w) * (designRate ?? 0);
  const since = (daysBetween(last.date, today) ?? 0) / 365.25;
  const f0 = GRADE_LIFE_FACTOR[last.grade];
  const lifeLeft = rate == null ? f0 : Math.max(0, f0 - rate * since);

  const poorAt = (r: number | null) => {
    if (!r || last.grade >= 4) return null;
    const y = (f0 - POOR) / r;
    if (y - since > HORIZON_YEARS) return null;
    const d = addDays(last.date, Math.round(y * 365.25))!;
    return d < today ? today : d;
  };
  const a = poorAt(measuredRate);
  const b = poorAt(designRate);
  return { points: pts.length, drop: last.grade - pts[0].grade, designRate, measuredRate, rate, lifeLeft, poorOn: poorAt(rate), poorRange: a && b ? (a < b ? [a, b] : [b, a]) : null };
}
