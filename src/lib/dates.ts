/**
 * Asset age and replacement-date rules. Pure functions, unit tested.
 * Dates are ISO "YYYY-MM-DD" strings (PostgreSQL `date`), compared in UTC to avoid timezone drift.
 */

export type AgeBasis = "commissioning" | "in_service" | "installation" | "acquisition";
export type AssetDates = {
  commissioningDate?: string | null;
  inServiceDate?: string | null;
  installationDate?: string | null;
  acquisitionDate?: string | null;
};

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function parseIsoDate(s: string | null | undefined): Date | null {
  if (!s || !ISO.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : d;
}

export const toIsoDate = (d: Date) => d.toISOString().slice(0, 10);
export const todayIso = () => toIsoDate(new Date());

/**
 * Age is measured from the best available start-of-service date:
 * commissioning, then in-service, then installation. Acquisition is a last resort because
 * equipment can sit in stores for months. No date → age is unknown (never invented).
 */
export function ageStart(d: AssetDates): { date: string; basis: AgeBasis } | null {
  const order: [AgeBasis, string | null | undefined][] = [
    ["commissioning", d.commissioningDate],
    ["in_service", d.inServiceDate],
    ["installation", d.installationDate],
    ["acquisition", d.acquisitionDate],
  ];
  for (const [basis, v] of order) if (parseIsoDate(v)) return { date: v as string, basis };
  return null;
}

/** Age in years (one decimal), or null when unknown or the start date is in the future. */
export function assetAgeYears(d: AssetDates, asOf: string = todayIso()): number | null {
  const start = ageStart(d);
  const s = start && parseIsoDate(start.date);
  const now = parseIsoDate(asOf);
  if (!s || !now || s > now) return null;
  // Calendar arithmetic (whole months completed), so anniversaries land exactly on whole years.
  const months =
    (now.getUTCFullYear() - s.getUTCFullYear()) * 12 + (now.getUTCMonth() - s.getUTCMonth()) - (now.getUTCDate() < s.getUTCDate() ? 1 : 0);
  return Math.floor((months / 12) * 10) / 10;
}

export function formatAge(years: number | null): string {
  if (years == null) return "Unknown";
  if (years < 1) return `${Math.round(years * 12)} months`;
  return `${years.toFixed(1)} years`;
}

/** Add a (possibly fractional) number of years to an ISO date. Clamps 29 Feb to 28 Feb. */
export function addYears(iso: string, years: number): string | null {
  const d = parseIsoDate(iso);
  if (!d) return null;
  const whole = Math.trunc(years);
  const months = Math.round((years - whole) * 12);
  const y = d.getUTCFullYear() + whole;
  const m = d.getUTCMonth() + months;
  const target = new Date(Date.UTC(y, m, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), lastDay));
  return toIsoDate(target);
}

/** Expected replacement date = service start + useful life, unless the user set one explicitly. */
export function expectedReplacementDate(d: AssetDates & { usefulLifeYears?: number | null; expectedReplacementDate?: string | null }): {
  date: string | null;
  source: "manual" | "calculated" | "unknown";
} {
  if (parseIsoDate(d.expectedReplacementDate)) return { date: d.expectedReplacementDate as string, source: "manual" };
  const start = ageStart(d);
  if (!start || !d.usefulLifeYears || d.usefulLifeYears <= 0) return { date: null, source: "unknown" };
  return { date: addYears(start.date, d.usefulLifeYears), source: "calculated" };
}

export type WarrantyStatus = "none" | "not_started" | "active" | "expiring" | "expired";
export function warrantyStatus(start: string | null | undefined, expiry: string | null | undefined, asOf = todayIso(), warnDays = 90): WarrantyStatus {
  const e = parseIsoDate(expiry);
  if (!e) return "none";
  const now = parseIsoDate(asOf)!;
  const s = parseIsoDate(start);
  if (s && s > now) return "not_started";
  if (e < now) return "expired";
  return (e.getTime() - now.getTime()) / 86400000 <= warnDays ? "expiring" : "active";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Display format used everywhere in the UI: day first, unambiguous ("10 Mar 2014"). */
export function formatDate(iso: string | null | undefined): string {
  const d = parseIsoDate(iso ?? null);
  if (!d) return iso ? String(iso) : "—";
  return `${String(d.getUTCDate()).padStart(2, "0")} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** Whole days from a to b (b - a). */
export function daysBetween(a: string, b: string): number | null {
  const x = parseIsoDate(a);
  const y = parseIsoDate(b);
  return x && y ? Math.round((y.getTime() - x.getTime()) / 86_400_000) : null;
}

/** Add whole months to an ISO date, clamping to the month end. */
export function addMonths(iso: string, months: number): string | null {
  const d = parseIsoDate(iso);
  if (!d) return null;
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), lastDay));
  return toIsoDate(target);
}

export function addDays(iso: string, days: number): string | null {
  const d = parseIsoDate(iso);
  if (!d) return null;
  d.setUTCDate(d.getUTCDate() + days);
  return toIsoDate(d);
}

/** Next date on a maintenance frequency ("Weekly", "Quarterly", …). Weekly and fortnightly step by days. */
export function addFrequency(iso: string, frequency: string): string | null {
  if (frequency === "Weekly") return addDays(iso, 7);
  if (frequency === "Fortnightly") return addDays(iso, 14);
  const months = { Monthly: 1, "Bi-monthly": 2, Quarterly: 3, "Four-monthly": 4, "Half-yearly": 6, Yearly: 12, "Two-yearly": 24, "Five-yearly": 60 }[frequency];
  return months ? addMonths(iso, months) : null;
}
