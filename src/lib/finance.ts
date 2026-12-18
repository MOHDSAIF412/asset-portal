import { addDays, daysBetween, parseIsoDate } from "./dates";

/** Rounds to cents without floating-point drift showing up in totals. */
export const cents = (n: number) => Math.round(n * 100) / 100;

export type Depreciation =
  | { known: false; missing: string[] }
  | {
      known: true;
      base: number;
      residual: number;
      annual: number;
      accumulated: number;
      bookValue: number;
      yearsElapsed: number;
      lifeYears: number;
      start: string;
      fullyDepreciatedOn: string;
    };

/**
 * Straight-line depreciation from the asset's capital cost over its useful life, down to a residual
 * value. Returns "unknown" with the missing inputs instead of guessing when cost, life or start date
 * is missing (the spec: never invent an age or a value).
 */
export function straightLine(i: { base: number | null; residualPct: number; lifeYears: number | null; start: string | null; asOf: string }): Depreciation {
  const missing: string[] = [];
  if (!i.base || i.base <= 0) missing.push("purchase cost");
  if (!i.lifeYears || i.lifeYears <= 0) missing.push("useful life");
  if (!i.start || !parseIsoDate(i.start)) missing.push("commissioning, in-service, installation or acquisition date");
  if (missing.length) return { known: false, missing };
  const base = i.base!;
  const life = i.lifeYears!;
  const start = i.start!;
  const residual = cents((base * Math.min(Math.max(i.residualPct, 0), 100)) / 100);
  const annual = cents((base - residual) / life);
  const days = Math.max(0, daysBetween(start, i.asOf) ?? 0);
  const yearsElapsed = Math.min(days / 365.25, life);
  const accumulated = cents(Math.min((base - residual) * (yearsElapsed / life), base - residual));
  return {
    known: true,
    base: cents(base),
    residual,
    annual,
    accumulated,
    bookValue: cents(base - accumulated),
    yearsElapsed: Math.round(yearsElapsed * 10) / 10,
    lifeYears: life,
    start,
    fullyDepreciatedOn: addDays(start, Math.round(life * 365.25))!,
  };
}

/** A cost estimate carried forward to a later year at a yearly escalation rate (percent). */
export const escalate = (cost: number, pct: number, years: number) => cents(cost * Math.pow(1 + pct / 100, Math.max(0, years)));
