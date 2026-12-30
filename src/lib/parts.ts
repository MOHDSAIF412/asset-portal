/**
 * Part life rules. Pure and deterministic, unit tested.
 *
 * One rule matters more than the rest: age never says a part is broken. A part past its standard
 * life is "past standard life", an estimate. Only a person who checked it can call it poor or not
 * usable. The screen draws the two differently, so `evidence` travels with every status.
 */
import { addMonths, daysBetween, formatDate, parseIsoDate } from "./dates";
import { LIFE_SOURCES, MODEL_RULES, PART_MODELS, type LifeSource, type ComponentDef, type ModelDef, type PartDef } from "./part-catalogue";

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

export type PartResult = Omit<PartDef, "words" | "years" | "components"> & {
  /** Set on a component: the key of the part it sits in. Its own key is then "part.component". */
  parent: string | null;
  /** A component with no life and no record of its own: it shows whatever the whole part shows. */
  follows: boolean;
  components: PartResult[];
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

/** "Starter panel, contactors". Short forms such as "DC capacitors" keep their capitals. */
export const fullName = (part: string, component: string) => `${part}, ${/^[A-Z][a-z]/.test(component) ? component.charAt(0).toLowerCase() + component.slice(1) : component}`;
/** The key a component is recorded under. */
export const componentKey = (part: string, component: string) => `${part}.${component}`;

export function assessParts(i: AssessInput): PartResult[] {
  return partsFor(i.model, i.assetName).map((def) => {
    const part = assess(i, def);
    return { ...part, components: def.components.map((c) => assessComponent(i, def, part, c)) };
  });
}

function assessComponent(i: AssessInput, def: PartDef, part: PartResult, c: ComponentDef): PartResult {
  const key = componentKey(def.key, c.key);
  const partNewOn = part.replaced ? part.fittedOn : null;
  const recorded = i.records.some((r) => r.partKey === key && r.doneOn <= i.asOf && (!partNewOn || r.doneOn >= partNewOn));
  const base = { ...def, key, name: c.name, does: "", look: c.look, risk: c.risk, words: c.words, components: [] };
  if (c.years) return assess(i, { ...base, years: c.years, source: c.source!, routine: c.routine, interval: false, followsAsset: false }, part);
  const own = assess(i, base, part);
  if (recorded) return own;
  const says = statusLabel(part).toLowerCase();
  return { ...own, status: part.status, evidence: part.evidence, staleCheck: part.staleCheck, follows: true, why: part.status === "unknown" ? part.why : `Nothing is recorded on this piece alone, so it shows the same as the whole part: ${says}. ${part.why}` };
}

/** One part, or one component when `part` is what it sits in. */
function assess(i: AssessInput, def: PartDef, part?: PartResult): PartResult {
  const { words: _words, years, components: _components, ...info } = def;
  const mine = i.records.filter((r) => r.partKey === def.key && r.doneOn <= i.asOf).sort((a, b) => a.doneOn.localeCompare(b.doneOn));
  const ownNew = mine.filter((r) => r.kind === "replacement").at(-1)?.doneOn ?? null;
  // A new compressor comes with new bearings, so replacing the part restarts everything in it.
  const partNew = part?.replaced ? part.fittedOn : null;
  const lastNew = ownNew && partNew ? (ownNew >= partNew ? ownNew : partNew) : (ownNew ?? partNew);
  // A check made before the part was replaced describes a part that is gone.
  const check = mine.filter((r) => r.kind === "check" && (!lastNew || r.doneOn >= lastNew)).at(-1) ?? null;
  const ownLife = def.followsAsset && i.designLifeYears ? i.designLifeYears : null;
  const standardYears = ownLife ?? years;
  const source: LifeSource = def.followsAsset && !ownLife ? "estimate" : def.source;
  const factor = def.interval ? 1 : i.environmentFactor;
  // Two decimals below a year, or a three-month filter would round to the wrong month.
  const lifeYears = standardYears * factor < 1 ? Math.round(standardYears * factor * 100) / 100 : r1(standardYears * factor);
  const withAsset = parseIsoDate(i.start) && i.start! <= i.asOf ? i.start : null;
  // Filters and belts have been changed many times on an old asset. Without a record their age is not known.
  const changedSince = Boolean(!lastNew && def.routine && withAsset && addMonths(withAsset, Math.round(lifeYears * 12))! <= i.asOf);
  const fittedOn = lastNew ?? (changedSince ? null : withAsset);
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
  const since = !lastNew ? `As old as the asset, from ${formatDate(fittedOn)}` : lastNew === ownNew ? `Replaced on ${formatDate(fittedOn)}` : `Came with the whole part, replaced on ${formatDate(fittedOn)}`;
  const age =
    ageYears == null
      ? changedSince
        ? `Normally changed at PPM, about every ${yearsText(lifeYears)}. No change is recorded here, so its age is unknown.`
        : "No service date is recorded, so its age is unknown."
      : `${since}: ${yearsText(months! / 12)} against a ${lifeWord} of ${sum}${over != null ? `, so ${yearsText(over)} over` : ""}.`;
  const found = check ? `Checked on ${formatDate(check.doneOn)}${check.by ? ` by ${check.by}` : ""}: ${PART_STATE[check.state!].toLowerCase()}${check.notes ? `. ${check.notes.replace(/[.\s]+$/, "")}` : ""}.` : null;
  const old = check && useAge ? " That check is too old to rely on, so it is rated by age again." : "";
  const note = !check && over != null ? " Nobody has recorded a check, so this is an estimate from age, not a fault." : "";
  return {
    ...info,
    parent: part?.key ?? null,
    follows: false,
    components: [],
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
}

const rank = (p: PartResult) => RANK.indexOf(p.status);
/** Components that say something the part itself does not. */
const speaking = (p: PartResult) => p.components.filter((c) => !c.follows);
/**
 * What a part is listed and coloured by: itself, or a component a person found to be worse. Components that are
 * only old by age do not colour the part, or every machine over ten years would light up.
 */
export const headline = (p: PartResult): PartResult => speaking(p).filter((c) => c.evidence === "checked" && NEEDS_ACTION.has(c.status)).reduce((worst, c) => (rank(c) < rank(worst) ? c : worst), p);
export const needsAction = (p: PartResult) => NEEDS_ACTION.has(headline(p).status) || speaking(p).some((c) => c.status === "past_life");

/** Worst first. Parts with the same status go by how far through their life they are. */
export const worstFirst = <T extends PartResult>(parts: T[]): T[] => [...parts].sort((a, b) => rank(headline(a)) - rank(headline(b)) || (b.lifeUsed ?? 0) - (a.lifeUsed ?? 0));

/** What is wrong inside a part, in a few words, or null. */
export function insideText(p: PartResult): string | null {
  const c = speaking(p);
  const named = c.filter((x) => x.evidence === "checked" && NEEDS_ACTION.has(x.status)).sort((a, b) => rank(a) - rank(b)).map((x) => `${x.name} ${statusLabel(x).toLowerCase()}`);
  const past = c.filter((x) => x.status === "past_life");
  if (past.length) named.push(past.length > 2 ? `${past.length} components past standard life by age` : `${past.map((x) => x.name).join(" and ")} past standard life by age`);
  return named.length ? `Inside: ${named.map((x, i) => (i ? x.charAt(0).toLowerCase() + x.slice(1) : x)).join(", ")}` : null;
}

/** One plain sentence for the asset: what was found, then what is only estimated. */
export function partsSummary(parts: PartResult[]): string {
  const count = (list: PartResult[], one: string, many: string) => {
    const n = (...k: PartStatus[]) => list.filter((p) => k.includes(p.status)).length;
    const [bad, poor, past, soon] = [n("not_usable"), n("poor"), n("past_life"), n("due_soon", "worn")];
    const bits = [bad && `found not usable`, poor && `found poor`, past && `past standard life by age`, soon && `worn or near the end`];
    return bits.flatMap((b, k) => (b ? [[bad, poor, past, soon][k] + " " + b] : [])).map((b, k) => (k ? b : b.replace(" ", ` ${b.startsWith("1 ") ? one : many} `)));
  };
  const inside = count(parts.flatMap(speaking), "component", "components");
  const more = inside.length ? ` Inside them, ${inside.join(", ")}.` : "";
  const bits = count(parts, "part", "parts");
  if (bits.length) return `${bits.join(", ")}, out of ${parts.length}.${more}`;
  if (parts.every((p) => p.status === "unknown")) return "No service date is recorded, so part ages cannot be worked out.";
  return `All ${parts.length} parts are within their standard life or were found good.${more}`;
}

/**
 * Parts and components a text names, for "was this replaced?" hints and for matching spares in stock. Never
 * changes a status by itself. The longest name wins its words: "battery charger" is not also the battery.
 */
export function partsMentioned(model: ModelDef, text: string | null | undefined): string[] {
  if (!text) return [];
  let rest = text;
  const hit = new Set<string>();
  const all = model.parts.flatMap((p) => p.components.map((c) => ({ key: componentKey(p.key, c.key), re: new RegExp(`\\b(?:${c.words})`, "i") })));
  for (;;) {
    const found = all.filter((c) => !hit.has(c.key)).flatMap((c) => { const m = c.re.exec(rest); return m ? [{ key: c.key, m: m[0] }] : []; });
    const longest = Math.max(0, ...found.map((f) => f.m.length));
    if (!longest) break;
    const take = found.filter((f) => f.m.length === longest);
    take.forEach((f) => hit.add(f.key));
    // " | " keeps the words on either side from joining into a new name.
    for (const f of take) rest = rest.split(f.m).join(" | ");
  }
  return model.parts.flatMap((p) => {
    const inside = p.components.map((c) => componentKey(p.key, c.key)).filter((k) => hit.has(k));
    return inside.length ? inside : new RegExp(`\\b(?:${p.words})`, "i").test(rest) ? [p.key] : [];
  });
}

export { LIFE_SOURCES, PART_MODELS };
export type { ComponentDef, LifeSource, ModelDef, PartDef };
