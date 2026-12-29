/**
 * Breakdown and health forecasts. Pure, deterministic and unit tested; no outside service.
 *
 * Breakdown chance: a gamma-Poisson (empirical Bayes) model. Each asset starts from the breakdown rate of its
 * peers and moves towards its own record as its record grows, so one bad month on a new asset does not
 * outweigh ten years of similar equipment.
 */
import type { EngineResult, EngineSettings } from "./engine";
import { healthFromScores } from "./engine";
import { GRADE_LIFE_FACTOR, gradeForLifeLeft, type WearTrend } from "./deterioration";
import { daysBetween } from "./dates";

const YEAR = 365.25;
/** Only the last three years count: older breakdowns say little about the asset today. */
export const WINDOW_DAYS = 1096;
const MIN_PEERS = 5;
const MIN_PEER_YEARS = 5;
/** Below this many breakdowns in the whole register there is nothing to learn from. */
export const MIN_BREAKDOWNS = 5;

export type ReliabilityUnit = {
  id: string;
  /** Peer groups from closest to widest, e.g. [type, subcategory, category]. */
  groups: string[];
  serviceStart: string | null;
  breakdowns: string[];
};
export type BreakdownForecast = {
  /** Chance of at least one breakdown. */
  p90: number;
  p12: number;
  ratePerYear: number;
  peerRatePerYear: number;
  breakdowns: number;
  observedYears: number;
  peers: number;
  /** Index into the unit's groups, or -1 when the whole register is the peer group. */
  peerLevel: number;
};
type Obs = { n: number; t: number };

/** Rate and strength (in years of evidence) of a group's shared prior, by the method of moments. */
export function groupPrior(obs: Obs[]): { mean: number; years: number } {
  const T = obs.reduce((a, o) => a + o.t, 0);
  const N = obs.reduce((a, o) => a + o.n, 0);
  // Half a breakdown is added so a group with none yet is "rare", never "impossible".
  const mean = (N + 0.5) / T;
  const spread = obs.reduce((a, o) => a + o.t * (o.n / o.t - mean) ** 2, 0) - (obs.length - 1) * mean;
  const scale = T - obs.reduce((a, o) => a + o.t ** 2, 0) / T;
  const variance = scale > 0 ? spread / scale : 0;
  const years = variance > 0 ? mean / variance : 10;
  return { mean, years: Math.min(10, Math.max(0.5, years)) };
}

const chance = (alpha: number, beta: number, years: number) => 1 - (beta / (beta + years)) ** alpha;

/** `recordStart`: first day the register holds any maintenance history. Time before it is not "no breakdowns". */
export function forecastBreakdowns(units: ReliabilityUnit[], recordStart: string | null, asOf: string): Map<string, BreakdownForecast> {
  const out = new Map<string, BreakdownForecast>();
  if (!recordStart) return out;
  const obs = new Map<string, Obs>();
  for (const u of units) {
    const age = u.serviceStart ? daysBetween(u.serviceStart, asOf) : null;
    const days = Math.min(WINDOW_DAYS, daysBetween(recordStart, asOf) ?? 0, age ?? Infinity);
    if (days < 30) continue;
    const n = u.breakdowns.filter((d) => {
      const x = daysBetween(d, asOf);
      return x != null && x >= 0 && x <= days;
    }).length;
    obs.set(u.id, { n, t: days / YEAR });
  }
  const known = units.filter((u) => obs.has(u.id));
  if ([...obs.values()].reduce((a, o) => a + o.n, 0) < MIN_BREAKDOWNS) return out;

  const groups = new Map<string, Obs[]>([["*", [...obs.values()]]]);
  for (const u of known)
    for (const g of new Set(u.groups)) {
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g)!.push(obs.get(u.id)!);
    }
  const priors = new Map<string, ReturnType<typeof groupPrior>>();
  for (const [g, o] of groups) if (g === "*" || (o.length >= MIN_PEERS && o.reduce((a, x) => a + x.t, 0) >= MIN_PEER_YEARS)) priors.set(g, groupPrior(o));

  for (const u of known) {
    const level = u.groups.findIndex((g) => priors.has(g));
    const key = level < 0 ? "*" : u.groups[level];
    const p = priors.get(key)!;
    const o = obs.get(u.id)!;
    const alpha = p.mean * p.years + o.n;
    const beta = p.years + o.t;
    out.set(u.id, {
      p90: chance(alpha, beta, 90 / YEAR),
      p12: chance(alpha, beta, 1),
      ratePerYear: alpha / beta,
      peerRatePerYear: p.mean,
      breakdowns: o.n,
      observedYears: o.t,
      peers: groups.get(key)!.length,
      peerLevel: level,
    });
  }
  return out;
}

export type Backtest = { assets: number; expected: number; actual: number; top: number; topHits: number };
/** Forecast as it would have been a year ago, against what then happened. Null when the record is too short. */
export function backtest(units: ReliabilityUnit[], recordStart: string | null, today: string, yearAgo: string): Backtest | null {
  if (!recordStart || (daysBetween(recordStart, yearAgo) ?? 0) < 180) return null;
  const then = forecastBreakdowns(units.map((u) => ({ ...u, breakdowns: u.breakdowns.filter((d) => d <= yearAgo) })), recordStart, yearAgo);
  const rows = units.filter((u) => then.has(u.id)).map((u) => ({ id: u.id, p: then.get(u.id)!.p12, hit: u.breakdowns.some((d) => d > yearAgo && d <= today) }));
  if (rows.length < 20) return null;
  rows.sort((a, b) => b.p - a.p || a.id.localeCompare(b.id));
  const top = Math.max(5, Math.round(rows.length / 10));
  return { assets: rows.length, expected: rows.reduce((a, r) => a + r.p, 0), actual: rows.filter((r) => r.hit).length, top, topHits: rows.slice(0, top).filter((r) => r.hit).length };
}

/** Chance of seeing n or more events when `expected` were due (Poisson upper tail). */
export function poissonTail(n: number, expected: number): number {
  if (n <= 0) return 1;
  let term = Math.exp(-expected);
  let below = term;
  for (let k = 1; k < n; k++) {
    term *= expected / k;
    below += term;
  }
  return Math.max(0, 1 - below);
}

/* ------------------------------------------------------------------ */
/* What if: keep, overhaul or replace                                   */
/* ------------------------------------------------------------------ */

export type Scenario = "keep" | "overhaul" | "replace";
export type ScenarioLine = { scenario: Scenario; health: number[]; /** Years from now until health first drops below `limit`. */ belowIn: number | null };
export const LOW_HEALTH = 40;

/**
 * Health score for each of the next `years` years, scored with the same weights as today.
 *  keep: wear goes on at the asset's rate and breakdowns stay as they are;
 *  overhaul: condition returns to grade 2, breakdowns fall to the peer rate (or stay, if already lower), age is unchanged;
 *  replace: a new asset of the same kind, with peers' breakdown rate.
 * PPM compliance is held at today's level in all three.
 */
export function projectHealth(r: EngineResult, trend: WearTrend, s: EngineSettings, peerRate: number | null, years = 10): ScenarioLine[] {
  if (r.stage === "retired" || r.health == null || trend.lifeLeft == null || trend.rate == null || r.adjustedLifeYears == null) return [];
  const design = 1 / r.adjustedLifeYears;
  const rel = r.scores.reliability;
  const peerRel = peerRate == null ? rel : Math.max(0, 100 - peerRate * 20);
  const start = { keep: trend.lifeLeft, overhaul: GRADE_LIFE_FACTOR[2], replace: 1 };
  const wear = { keep: trend.rate, overhaul: Math.max(trend.rate, design), replace: design };
  const reliability = { keep: rel, overhaul: rel == null ? peerRel : Math.max(rel, peerRel ?? 0), replace: peerRel };
  return (["keep", "overhaul", "replace"] as const).map((scenario) => {
    const health = Array.from({ length: years + 1 }, (_, y) => {
      if (scenario === "keep" && y === 0) return r.health!;
      const grade = gradeForLifeLeft(Math.max(0, start[scenario] - wear[scenario] * y));
      const age = scenario === "replace" ? y : r.ageYears == null ? null : r.ageYears + y;
      const scores = { condition: ((5 - grade) / 4) * 100, life: age == null ? null : Math.max(0, 1 - age * design) * 100, ppm: r.scores.ppm, reliability: reliability[scenario] };
      return Math.round(healthFromScores(scores, s.weights) ?? 0);
    });
    const i = health.findIndex((h) => h < LOW_HEALTH);
    return { scenario, health, belowIn: i < 0 ? null : i };
  });
}
