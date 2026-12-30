import { addFrequency, parseIsoDate } from "./dates";

/** Yearly planner rules. Pure functions, unit tested. */

export const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * Every date in `year` on which a schedule falls due, worked out the way the schedule itself moves on:
 * one visit is outstanding at a time, and the next one is the first step of the frequency after today.
 * So a schedule that is months late counts as one overdue visit, not a backlog.
 */
export function visitDates(nextDueOn: string, frequency: string, year: number, today: string): string[] {
  const first = `${year}-01-01`;
  const last = `${year}-12-31`;
  const out: string[] = [];
  let d: string | null = nextDueOn;
  // Weekly for 60 years is about 3,100 steps; the limit only guards against bad data.
  for (let i = 0; d && d <= last && i < 5000; i++) {
    if (d >= first && (i === 0 || d > today)) out.push(d);
    d = addFrequency(d, frequency);
  }
  return out;
}

/** The days of a month as weeks starting on Monday; null pads the first and last week. */
export function monthWeeks(year: number, month: number): (number | null)[][] {
  const lead = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: (number | null)[] = [...Array<null>(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}

export const monthOf = (iso: string) => Number(iso.slice(5, 7));
export const dayOf = (iso: string) => Number(iso.slice(8, 10));

/** Weekday of an ISO date, e.g. "Mon". */
export function weekday(iso: string) {
  const d = parseIsoDate(iso);
  return d ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()] : "";
}

/** Shade 0-4 for a day: relative to the busiest day, but never dark when the busiest day is quiet. */
export const dayLevel = (n: number, busiest: number) => (n <= 0 ? 0 : Math.min(4, Math.ceil((n / Math.max(4, busiest)) * 4)));
