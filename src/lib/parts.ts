/**
 * Part life rules. Pure and deterministic, unit tested.
 *
 * One rule matters more than the rest: age never says a part is broken. A part past its standard
 * life is "past standard life", an estimate. Only a person who checked it can call it poor or not
 * usable. The screen draws the two differently, so `evidence` travels with every status.
 */
import { addMonths, daysBetween, formatDate, parseIsoDate } from "./dates";
import { LIFE_SOURCES, MODEL_RULES, PART_MODELS, type LifeSource, type ModelDef, type PartDef } from "./part-catalogue";

export const PART_STATE = { good: "Good", worn: "Worn", poor: "Poor", not_usable: "Not usable" } as const;
export type PartState = keyof typeof PART_STATE;

export type PartRecord = { id: string; partKey: string; kind: "check" | "replacement"; state: PartState | null; doneOn: string; notes: string | null; by: string | null; reference: string | null };
export type PartStatus = "not_usable" | "poor" | "past_life" | "worn" | "due_soon" | "good" | "within_life" | "unknown";

export const PART_STATUS_LABEL: Record<PartStatus, string> = {
  not_usable: "Not usable",
  poor: "Poor",
  past_life: "Past standard life",
  worn: "Worn",
  due_soon: "Near end of life",
  good: "Good",
  within_life: "Within standard life",
  unknown: "Age unknown",
};
/** A code test that has come round is not a worn-out part, so it gets its own words. */
export const statusLabel = (p: { status: PartStatus; interval?: boolean }) => (p.interval && p.status === "past_life" ? "Test interval passed" : p.interval && p.status === "due_soon" ? "Test due soon" : p.interval && p.status === "within_life" ? "Within test interval" : PART_STATUS_LABEL[p.status]);
export const RANK: PartStatus[] = ["not_usable", "poor", "past_life", "worn", "due_soon", "unknown", "within_life", "good"];
/** Statuses that ask someone to do something. */
export const NEEDS_ACTION = new Set<PartStatus>(["not_usable", "poor", "past_life", "worn", "due_soon"]);

export type PartResult = Omit<PartDef, "words" | "years"> & {
  status: PartStatus;
  evidence: "checked" | "age" | "none";
  /** Standard life after the environment factor. */
  lifeYears: number;
  standardYears: number;
  fittedOn: string | null;
  replaced: boolean;
  ageYears: number | null;
  lifeUsed: number | null;
  /** Years past the standard life, or null. */
  overYears: number | null;
  endsOn: string | null;
  check: PartRecord | null;
  staleCheck: boolean;
  why: string;
};

/** Finds the drawing for an asset. Texts go from most to least specific; the first text that matches wins. */
export function matchModel(texts: (string | null | undefined)[]): ModelDef | null {
  // The lift drawing is a traction lift. These have no ropes or counterweight, so no drawing beats a wrong one.
  if (texts.some((t) => t && /lift|elevator/i.test(t)) && texts.some((t) => t && /hydraulic|scissor|dock|platform|wheelchair|stair/i.test(t))) return null;
  for (const t of texts) {
    if (!t) continue;
    const s = t.toLowerCase().replace(/[_/-]+/g, " ");
    const hit = MODEL_RULES.find(([re]) => re.test(s));
    if (hit) return PART_MODELS.find((m) => m.key === hit[1]) ?? null;
  }
  return null;
}

/** Powder extinguishers have longer intervals than CO2 and water ones. */
function partsFor(model: ModelDef, name: string): PartDef[] {
  if (model.key !== "extinguisher" || !/powder|dry chem|\bdcp\b|\babc\b/i.test(name)) return model.parts;
  return model.parts.map((p) => (p.key === "cylinder" ? { ...p, years: 12 } : p.key === "agent" ? { ...p, years: 6 } : p));
}

const r1 = (n: number) => Math.round(n * 10) / 10;
/** Rounded down, so nothing is called older than it is. The small term absorbs binary rounding (0.6999… is 0.7). */
const f1 = (n: number) => Math.floor(n * 10 + 1e-6) / 10;
/** Whole months completed from a to b. */
function monthsBetween(a: string, b: string) {
  const [x, y] = [parseIsoDate(a)!, parseIsoDate(b)!];
  return (y.getUTCFullYear() - x.getUTCFullYear()) * 12 + y.getUTCMonth() - x.getUTCMonth() - (y.getUTCDate() < x.getUTCDate() ? 1 : 0);
}
export const yearsText = (n: number) => (n < 1 ? `${Math.max(1, Math.round(n * 12))} month${Math.round(n * 12) > 1 ? "s" : ""}` : `${f1(n)} year${f1(n) === 1 ? "" : "s"}`);

export type AssessInput = {
  model: ModelDef;
  assetName: string;
  /** Start of service of the asset, or null when no date is recorded. */
  start: string | null;
  /** Today, or the day the asset was taken out of use. */
  asOf: string;
  designLifeYears: number | null;
  environmentFactor: number;
  /** Share of life after which a part is near its end, 0 to 1. */
  dueAt: number;
  staleCheckDays: number;
  /** Voided records left out. */
  records: PartRecord[];
};

export function assessParts(i: AssessInput): PartResult[] {
  return partsFor(i.model, i.assetName).map((def) => {
    const { words: _words, years, ...info } = def;
    const mine = i.records.filter((r) => r.partKey === def.key && r.doneOn <= i.asOf).sort((a, b) => a.doneOn.localeCompare(b.doneOn));
    const lastNew = mine.filter((r) => r.kind === "replacement").at(-1) ?? null;
    // A check made before the part was replaced describes a part that is gone.
    const check = mine.filter((r) => r.kind === "check" && (!lastNew || r.doneOn >= lastNew.doneOn)).at(-1) ?? null;
    const ownLife = def.followsAsset && i.designLifeYears ? i.designLifeYears : null;
    const standardYears = ownLife ?? years;
    const source: LifeSource = def.followsAsset && !ownLife ? "estimate" : def.source;
    const factor = def.interval ? 1 : i.environmentFactor;
    const lifeYears = r1(standardYears * factor);
    const withAsset = parseIsoDate(i.start) && i.start! <= i.asOf ? i.start : null;
    // Filters and belts have been changed many times on an old asset. Without a record their age is not known.
    const changedSince = Boolean(def.routine && withAsset && addMonths(withAsset, Math.round(lifeYears * 12))! <= i.asOf);
    const fittedOn = lastNew?.doneOn ?? (changedSince ? null : withAsset);
    // The same whole-month age the rest of the asset page shows, so the two never disagree.
    const months = fittedOn ? monthsBetween(fittedOn, i.asOf) : null;
    const ageYears = months == null ? null : f1(months / 12);
    const lifeUsed = months == null ? null : months / 12 / lifeYears;
    const endsOn = fittedOn ? addMonths(fittedOn, Math.round(lifeYears * 12)) : null;
    const over = months != null && endsOn! <= i.asOf ? Math.max(1 / 12, months / 12 - lifeYears) : null;
    const byAge: PartStatus = lifeUsed == null ? "unknown" : over != null ? "past_life" : lifeUsed >= i.dueAt ? "due_soon" : "within_life";
    const staleCheck = Boolean(check && (daysBetween(check.doneOn, i.asOf) ?? 0) > i.staleCheckDays);
    // An old "good" does not outweigh age for ever. An old "poor" stays: parts do not mend themselves.
    const useAge = !check || (staleCheck && RANK.indexOf(byAge) < RANK.indexOf(check.state!));
    const status: PartStatus = useAge ? byAge : check!.state!;

    const lifeWord = def.interval ? "interval" : "standard life";
    const sum = `${yearsText(lifeYears)}${factor !== 1 ? ` (${standardYears} × ${factor} for its surroundings)` : ""}`;
    const age =
      ageYears == null
        ? changedSince
          ? `Normally changed at PPM, about every ${yearsText(lifeYears)}. No change is recorded here, so its age is unknown.`
          : "No service date is recorded, so its age is unknown."
        : `${lastNew ? `Replaced on ${formatDate(fittedOn)}` : `As old as the asset, from ${formatDate(fittedOn)}`}: ${yearsText(months! / 12)} against a ${lifeWord} of ${sum}${over != null ? `, so ${yearsText(over)} over` : ""}.`;
    const found = check ? `Checked on ${formatDate(check.doneOn)}${check.by ? ` by ${check.by}` : ""}: ${PART_STATE[check.state!].toLowerCase()}${check.notes ? `. ${check.notes.replace(/[.\s]+$/, "")}` : ""}.` : null;
    const old = check && useAge ? " That check is too old to rely on, so the part is rated by age again." : "";
    const note = !check && over != null ? " Nobody has recorded a check, so this is an estimate from age, not a fault." : "";
    return {
      ...info,
      source,
      status,
      evidence: !useAge ? "checked" : ageYears == null ? "none" : "age",
      lifeYears,
      standardYears,
      fittedOn,
      replaced: Boolean(lastNew),
      ageYears,
      lifeUsed,
      overYears: over == null ? null : f1(over),
      endsOn,
      check,
      staleCheck,
      why: found ? `${found}${old} ${age}` : age + note,
    };
  });
}

/** Worst first. Parts with the same status go by how far through their life they are. */
export const worstFirst = (parts: PartResult[]) => [...parts].sort((a, b) => RANK.indexOf(a.status) - RANK.indexOf(b.status) || (b.lifeUsed ?? 0) - (a.lifeUsed ?? 0));

/** One plain sentence for the asset: what was found, then what is only estimated. */
export function partsSummary(parts: PartResult[]): string {
  const n = (f: (p: PartResult) => boolean) => parts.filter(f).length;
  const s = (k: number) => (k === 1 ? "part" : "parts");
  const bad = n((p) => p.status === "not_usable");
  const poor = n((p) => p.status === "poor");
  const past = n((p) => p.status === "past_life");
  const soon = n((p) => p.status === "due_soon" || p.status === "worn");
  const bits = [bad && `${bad} ${s(bad)} found not usable`, poor && `${poor} found poor`, past && `${past} past standard life by age`, soon && `${soon} worn or near the end`].filter(Boolean) as string[];
  if (bits.length) return `${bits.join(", ")}, out of ${parts.length}.`;
  if (parts.every((p) => p.status === "unknown")) return "No service date is recorded, so part ages cannot be worked out.";
  return `All ${parts.length} parts are within their standard life or were found good.`;
}

/** Parts a finished job mentions, for "was this replaced?" hints. Never changes a status by itself. */
export function partsMentioned(model: ModelDef, text: string | null | undefined): string[] {
  if (!text) return [];
  return model.parts.filter((p) => new RegExp(`\\b(?:${p.words})`, "i").test(text)).map((p) => p.key);
}

export { LIFE_SOURCES, PART_MODELS };
export type { LifeSource, ModelDef, PartDef };
