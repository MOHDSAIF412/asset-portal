/**
 * Lifecycle engine. Pure and deterministic: same inputs, same answer. Unit tested.
 *
 * Ported from the prototype's rules:
 * - Design life from the category (CIBSE Guide M / ASHRAE indicative values entered per category),
 *   shortened by an operating-environment factor (indoor 1.0, plant room/outdoor 0.9, harsh 0.8).
 * - Health score 0–100 = weighted mean of condition (40), life remaining (25), PPM compliance (20)
 *   and reliability (15). A component with no data is left out and the weights are re-normalised,
 *   so a missing input never counts as good or bad.
 * - Recommendation is the most severe rule that fires: replace > plan > overhaul > monitor > maintain.
 *   Every rule that fires is listed with its reason, so the result can be checked by hand.
 * - Wear trend (deterioration.ts) plans a replacement early when the asset's own grades are falling fast.
 * - Confidence says how much of the evidence the result needs is on record, and what is missing.
 */
import { addMonths, daysBetween, formatDate, parseIsoDate } from "./dates";
import { CLEAR_DROP, GRADE_LIFE_FACTOR, wearTrend, type GradePoint, type WearTrend } from "./deterioration";

export type Recommendation = "replace" | "plan" | "overhaul" | "monitor" | "maintain" | "retired";
export type Stage = "early_life" | "useful_life" | "ageing" | "end_of_life" | "beyond_design_life" | "unknown_age" | "retired";
export type Environment = "indoor" | "outdoor" | "harsh";
export type Criticality = "critical" | "high" | "medium" | "low";

export const RECOMMENDATION_LABEL: Record<Recommendation, string> = {
  replace: "Replace now",
  plan: "Plan replacement",
  overhaul: "Refurbish / overhaul",
  monitor: "Repair and monitor",
  maintain: "Keep in service",
  retired: "Retired",
};
export const STAGE_LABEL: Record<Stage, string> = {
  early_life: "Early life",
  useful_life: "Useful life",
  ageing: "Ageing",
  end_of_life: "End of life",
  beyond_design_life: "Beyond design life",
  unknown_age: "Age unknown",
  retired: "Retired",
};
export const CONDITION_GRADE_LABEL: Record<number, string> = { 1: "Very good", 2: "Good", 3: "Fair", 4: "Poor", 5: "Very poor" };
const RANK: Record<Recommendation, number> = { retired: -1, maintain: 0, monitor: 1, overhaul: 2, plan: 3, replace: 4 };

export type EngineSettings = {
  thresholds: {
    /** Plan replacement when this % of adjusted design life is used. */
    planLifePct: number;
    /** Replace now when 12-month repair spend reaches this % of replacement cost. */
    replaceCost12Pct: number;
    /** Plan replacement when 3-year repair spend reaches this % of replacement cost. */
    planCost36Pct: number;
    /** Plan replacement at this many breakdowns in 12 months. */
    planBreakdowns12: number;
    /** A fair asset below this % of life used is overhauled, not replaced. */
    overhaulLifePct: number;
    /** A condition grade older than this many days is flagged as stale. */
    staleConditionDays: number;
    /** Warranty within this many days of expiry is flagged. */
    warrantyWarnDays: number;
    /** Plan replacement when the asset's own grades show it reaching poor condition within this many months. */
    trendPlanMonths: number;
  };
  weights: { condition: number; life: number; ppm: number; reliability: number };
  environmentFactors: Record<Environment, number>;
  criticalityFactors: Record<Criticality, number>;
};

export const DEFAULT_ENGINE_SETTINGS: EngineSettings = {
  thresholds: { planLifePct: 85, replaceCost12Pct: 50, planCost36Pct: 30, planBreakdowns12: 4, overhaulLifePct: 70, staleConditionDays: 400, warrantyWarnDays: 90, trendPlanMonths: 24 },
  weights: { condition: 40, life: 25, ppm: 20, reliability: 15 },
  environmentFactors: { indoor: 1, outdoor: 0.9, harsh: 0.8 },
  criticalityFactors: { critical: 2, high: 1.5, medium: 1, low: 0.6 },
};

/** Merge stored (possibly partial or old) settings over the defaults. */
export function resolveSettings(stored: unknown): EngineSettings {
  const s = (stored && typeof stored === "object" ? stored : {}) as Partial<Record<keyof EngineSettings, Record<string, unknown>>>;
  const pick = <T extends Record<string, number>>(def: T, v: Record<string, unknown> | undefined): T =>
    Object.fromEntries(Object.entries(def).map(([k, d]) => [k, typeof v?.[k] === "number" && Number.isFinite(v[k]) ? (v[k] as number) : d])) as T;
  return {
    thresholds: pick(DEFAULT_ENGINE_SETTINGS.thresholds, s.thresholds),
    weights: pick(DEFAULT_ENGINE_SETTINGS.weights, s.weights),
    environmentFactors: pick(DEFAULT_ENGINE_SETTINGS.environmentFactors, s.environmentFactors),
    criticalityFactors: pick(DEFAULT_ENGINE_SETTINGS.criticalityFactors, s.criticalityFactors),
  };
}

export const FREQUENCY_MONTHS: Record<string, number> = {
  Weekly: 0.25,
  Fortnightly: 0.5,
  Monthly: 1,
  "Bi-monthly": 2,
  Quarterly: 3,
  "Four-monthly": 4,
  "Half-yearly": 6,
  Yearly: 12,
  "Two-yearly": 24,
  "Five-yearly": 60,
};

export type EngineInput = {
  today: string;
  /** Disposed, decommissioned, lost or archived assets get no score. */
  retired: boolean;
  maintainable: boolean;
  ppmRequired: boolean;
  maintenanceFrequency: string | null;
  serviceStart: string | null;
  designLifeYears: number | null;
  environment: Environment;
  conditionGrade: number | null;
  conditionDate: string | null;
  /** Every condition grade on record, for the wear trend. Leave out when only the current grade is known. */
  conditionHistory?: GradePoint[];
  criticality: Criticality;
  replacementCost: number | null;
  ppmDates: string[];
  breakdownDates: string[];
  repairCosts: { date: string; amount: number }[];
  warrantyEnd: string | null;
  lastInspection: { date: string; result: "pass" | "pass_with_observations" | "fail" } | null;
  overdueInspections: { type: string; due: string }[];
};

export type Reason = { level: Exclude<Recommendation, "retired">; text: string };
export type PpmStatus = { recorded: boolean; frequencyMonths: number; last: string | null; next: string | null; overdueDays: number | null; expected12: number; done12: number; compliance: number };

export type EvidenceKey = "condition" | "fresh" | "start" | "life" | "ppm" | "trend";
export type Confidence = { score: number; level: "high" | "medium" | "low"; missing: EvidenceKey[] };

export type EngineResult = {
  ageYears: number | null;
  designLifeYears: number | null;
  adjustedLifeYears: number | null;
  environmentFactor: number;
  lifeUsed: number | null;
  conditionGrade: number | null;
  remainingLifeYears: number | null;
  breakdowns12: number;
  repairCost12: number;
  repairCost36: number;
  ppm: PpmStatus | null;
  scores: { condition: number | null; life: number | null; ppm: number | null; reliability: number | null };
  health: number | null;
  stage: Stage;
  recommendation: Recommendation;
  reasons: Reason[];
  flags: string[];
  replacementYear: number | null;
  /** (100 − health) × criticality factor. Higher = look at it first. */
  risk: number | null;
  trend: WearTrend;
  confidence: Confidence | null;
};

const pct = (x: number) => `${Math.round(x * 100)}%`;
const aed = (n: number) => `AED ${Math.round(n).toLocaleString("en-US")}`;
/** Weighted mean of the scores that exist. Reliability alone is not enough to call an asset healthy. */
export function healthFromScores(scores: Record<keyof EngineSettings["weights"], number | null>, w: EngineSettings["weights"]): number | null {
  let wt = 0;
  let tot = 0;
  for (const [k, v] of Object.entries(scores) as [keyof typeof scores, number | null][]) {
    if (v == null) continue;
    wt += w[k];
    tot += w[k] * v;
  }
  const informative = scores.condition != null || scores.life != null || scores.ppm != null;
  return wt && informative ? tot / wt : null;
}

/** How much each piece of evidence matters to the result, in points. Pieces that don't apply are left out. */
const EVIDENCE: Record<EvidenceKey, number> = { condition: 30, start: 20, life: 15, ppm: 15, fresh: 10, trend: 10 };
function confidenceOf(have: Partial<Record<EvidenceKey, boolean>>): Confidence {
  const keys = (Object.keys(EVIDENCE) as EvidenceKey[]).filter((k) => have[k] !== undefined);
  const score = Math.round((keys.reduce((a, k) => a + (have[k] ? EVIDENCE[k] : 0), 0) / keys.reduce((a, k) => a + EVIDENCE[k], 0)) * 100);
  return { score, level: score >= 80 ? "high" : score >= 50 ? "medium" : "low", missing: keys.filter((k) => !have[k]) };
}

/** Calendar years between two dates (whole months plus the leftover days), so anniversaries are exact. */
function yearsBetween(a: string, b: string) {
  const x = parseIsoDate(a)!;
  const y = parseIsoDate(b)!;
  let months = (y.getUTCFullYear() - x.getUTCFullYear()) * 12 + (y.getUTCMonth() - x.getUTCMonth());
  if (y.getUTCDate() < x.getUTCDate()) months -= 1;
  const anchor = addMonths(a, months)!;
  return (months + (daysBetween(anchor, b) ?? 0) / 30.44) / 12;
}

export function evaluate(i: EngineInput, s: EngineSettings = DEFAULT_ENGINE_SETTINGS): EngineResult {
  const t = i.today;
  const th = s.thresholds;
  const envF = s.environmentFactors[i.environment] ?? 1;
  const start = parseIsoDate(i.serviceStart) && i.serviceStart! <= t ? i.serviceStart : null;
  const age = start ? Math.max(0, yearsBetween(start, t)) : null;
  const adjLife = i.designLifeYears && i.designLifeYears > 0 ? i.designLifeYears * envF : null;
  const lifeUsed = age != null && adjLife ? age / adjLife : null;
  const grade = i.conditionGrade && i.conditionGrade >= 1 && i.conditionGrade <= 5 ? Math.round(i.conditionGrade) : null;

  // Remaining life: age-based and condition-based estimates. Poor condition overrides age; otherwise average.
  const ageRul = age != null && adjLife ? Math.max(0, adjLife - age) : null;
  const condRul = grade && adjLife ? adjLife * GRADE_LIFE_FACTOR[grade] : null;
  const rul = ageRul == null ? condRul : condRul == null ? ageRul : grade! >= 4 ? Math.min(ageRul, condRul) : (ageRul + condRul) / 2;

  const within = (d: string, days: number) => {
    const n = daysBetween(d, t);
    return n != null && n >= 0 && n <= days;
  };
  const bd12 = i.breakdownDates.filter((d) => within(d, 365)).length;
  const c12 = i.repairCosts.filter((c) => within(c.date, 365)).reduce((a, c) => a + c.amount, 0);
  const c36 = i.repairCosts.filter((c) => within(c.date, 1096)).reduce((a, c) => a + c.amount, 0);
  const repl = i.replacementCost && i.replacementCost > 0 ? i.replacementCost : null;

  // PPM compliance: completions in the last 12 months vs. how many the frequency calls for.
  let ppm: PpmStatus | null = null;
  const freq = i.maintenanceFrequency ? FREQUENCY_MONTHS[i.maintenanceFrequency] : undefined;
  if (!i.retired && i.maintainable && i.ppmRequired && freq) {
    const dates = i.ppmDates.filter((d) => d <= t).sort();
    const last = dates.at(-1) ?? null;
    const base = last ?? start;
    const nextExact = !base ? null : freq < 1 ? isoPlusDays(base, Math.round(freq * 30.44)) : addMonths(base, freq);
    const overdue = nextExact ? daysBetween(nextExact, t) : null;
    const windowDays = start ? Math.min(365, Math.max(0, daysBetween(start, t) ?? 365)) : 365;
    const expected = Math.max(1, Math.floor(windowDays / (freq * 30.44)));
    const done = dates.filter((d) => within(d, 365)).length;
    ppm = { recorded: dates.length > 0, frequencyMonths: freq, last, next: nextExact, overdueDays: overdue, expected12: expected, done12: done, compliance: Math.min(1, done / expected) };
  }

  const scores = {
    condition: grade ? ((5 - grade) / 4) * 100 : null,
    life: lifeUsed == null ? null : Math.max(0, Math.min(1, 1 - lifeUsed)) * 100,
    // With no PPM ever recorded there is nothing to measure: leave PPM out of the score rather than score it 0.
    ppm: ppm?.recorded ? ppm.compliance * 100 : null,
    reliability: i.retired ? null : Math.max(0, 100 - bd12 * 20),
  };
  const raw = i.retired ? null : healthFromScores(scores, s.weights);
  const health = raw == null ? null : Math.round(raw);

  // The current grade is the last word: an edit made without an assessment still ends the history.
  const history = [...(i.conditionHistory ?? [])].sort((a, b) => a.date.localeCompare(b.date));
  if (grade && history.at(-1)?.grade !== grade) history.push({ date: i.conditionDate && i.conditionDate <= t && i.conditionDate >= (history.at(-1)?.date ?? "") ? i.conditionDate : t, grade });
  const trend = wearTrend(grade ? history : [], adjLife, t);

  const stage: Stage = i.retired
    ? "retired"
    : lifeUsed == null
      ? "unknown_age"
      : age! < 1
        ? "early_life"
        : lifeUsed < 0.6
          ? "useful_life"
          : lifeUsed < th.planLifePct / 100
            ? "ageing"
            : lifeUsed <= 1
              ? "end_of_life"
              : "beyond_design_life";

  const reasons: Reason[] = [];
  let rec: Recommendation = i.retired ? "retired" : "maintain";
  const fire = (level: Reason["level"], text: string) => {
    reasons.push({ level, text });
    if (RANK[level] > RANK[rec]) rec = level;
  };
  if (!i.retired) {
    const beyondAndPoor = lifeUsed != null && lifeUsed >= 1 && grade != null && grade >= 4;
    if (grade === 5) fire("replace", "Condition grade 5 (very poor): high risk of failure.");
    if (beyondAndPoor) fire("replace", `Beyond design life (${pct(lifeUsed!)} used) and in poor condition.`);
    const replNow = repl != null && c12 > 0 && c12 >= (th.replaceCost12Pct / 100) * repl;
    if (replNow) fire("replace", `Repairs in the last 12 months (${aed(c12)}) are ${pct(c12 / repl!)} of replacement cost; the limit is ${th.replaceCost12Pct}%.`);
    if (lifeUsed != null && lifeUsed >= th.planLifePct / 100 && !beyondAndPoor)
      fire("plan", `${pct(lifeUsed)} of adjusted design life used; planning starts at ${th.planLifePct}%.`);
    if (grade === 4) fire("plan", "Condition grade 4 (poor).");
    if (repl != null && c36 > 0 && c36 >= (th.planCost36Pct / 100) * repl && !replNow)
      fire("plan", `Repairs over 3 years (${aed(c36)}) are ${pct(c36 / repl)} of replacement cost; the trigger is ${th.planCost36Pct}%.`);
    if (bd12 >= th.planBreakdowns12) fire("plan", `${bd12} breakdowns in 12 months; the trigger is ${th.planBreakdowns12}.`);
    // Only on a clear fall in this asset's own grades; the design curve alone is already covered by the life rule.
    if (grade != null && grade <= 3 && trend.measuredRate && trend.drop >= CLEAR_DROP && trend.poorOn && trend.poorOn <= addMonths(t, th.trendPlanMonths)!)
      fire("plan", `Condition is falling fast: its last ${trend.points} grades point to poor condition by ${formatDate(trend.poorOn)}.`);
    if (grade === 3 && lifeUsed != null && lifeUsed < th.overhaulLifePct / 100)
      fire("overhaul", `Fair condition with ${pct(1 - lifeUsed)} of design life left: an overhaul should restore it.`);
    if (bd12 >= 2 && bd12 < th.planBreakdowns12) fire("monitor", `${bd12} breakdowns in 12 months: find the root cause.`);
    if (i.lastInspection?.result === "fail") fire("monitor", `Last inspection on ${formatDate(i.lastInspection.date)} failed: close out the findings.`);
    if (!reasons.length)
      reasons.push({ level: "maintain", text: i.maintainable ? "Condition, age and reliability are within limits. Keep to the PPM schedule." : "Condition and age are within limits." });
  }

  const flags: string[] = [];
  if (!i.retired) {
    if (ppm && !ppm.recorded) flags.push("No PPM completion recorded yet");
    else if (ppm) {
      if (ppm.overdueDays != null && ppm.overdueDays > 0) flags.push(`PPM overdue by ${ppm.overdueDays} days`);
      if (ppm.compliance < 0.8) flags.push(`PPM compliance ${pct(ppm.compliance)} in the last 12 months`);
    }
    for (const o of i.overdueInspections) flags.push(`${o.type} inspection overdue since ${formatDate(o.due)}`);
    if (i.warrantyEnd && i.warrantyEnd >= t) {
      const d = daysBetween(t, i.warrantyEnd)!;
      flags.push(d <= th.warrantyWarnDays ? `Warranty expires in ${d} days` : `Under warranty until ${formatDate(i.warrantyEnd)}`);
    }
    if (!grade) flags.push("No condition grade recorded");
    else if (i.conditionDate && (daysBetween(i.conditionDate, t) ?? 0) > th.staleConditionDays) flags.push("Condition grade is over a year old");
    if (!start) flags.push("No service start date: age unknown");
    if (!i.designLifeYears) flags.push("No design life: set one on the asset or its category");
  }

  const recommendation = rec as Recommendation;
  const year = Number(t.slice(0, 4));
  let replacementYear: number | null = null;
  if (!i.retired) {
    replacementYear = recommendation === "replace" ? year : rul != null ? year + Math.max(0, Math.floor(rul)) : null;
    if (recommendation === "plan" && replacementYear != null && replacementYear > year + 2) replacementYear = year + 2;
  }
  const risk = health == null ? null : Math.round((100 - health) * (s.criticalityFactors[i.criticality] ?? 1) * 100) / 100;

  return {
    ageYears: age == null ? null : Math.round(age * 10) / 10,
    designLifeYears: i.designLifeYears,
    adjustedLifeYears: adjLife == null ? null : Math.round(adjLife * 10) / 10,
    environmentFactor: envF,
    lifeUsed: lifeUsed == null ? null : Math.round(lifeUsed * 1000) / 1000,
    conditionGrade: grade,
    remainingLifeYears: rul == null ? null : Math.round(rul * 10) / 10,
    breakdowns12: bd12,
    repairCost12: c12,
    repairCost36: c36,
    ppm,
    scores: Object.fromEntries(Object.entries(scores).map(([k, v]) => [k, v == null ? null : Math.round(v)])) as EngineResult["scores"],
    health,
    stage,
    recommendation,
    reasons,
    flags,
    replacementYear,
    risk,
    trend,
    confidence: i.retired
      ? null
      : confidenceOf({
          condition: grade != null,
          fresh: grade != null && i.conditionDate != null && (daysBetween(i.conditionDate, t) ?? 0) <= th.staleConditionDays,
          start: start != null,
          life: Boolean(i.designLifeYears),
          ppm: ppm ? ppm.recorded : undefined,
          trend: trend.measuredRate != null,
        }),
  };
}

function isoPlusDays(iso: string, days: number) {
  const d = parseIsoDate(iso)!;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Asset condition enum ↔ 1–5 grade. */
export const CONDITION_TO_GRADE: Record<string, number | null> = { excellent: 1, good: 2, fair: 3, poor: 4, critical: 5, not_assessed: null };
export const GRADE_TO_CONDITION = { 1: "excellent", 2: "good", 3: "fair", 4: "poor", 5: "critical" } as const;
