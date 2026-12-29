/**
 * Turns a plain-English question about the register into filters, a sort and a kind of answer.
 * Rule-based on purpose: it runs on the server with no outside service, gives the same answer every time,
 * and reports every word it did not use so a half-understood question is never passed off as understood.
 */
import { CONDITION, CRITICALITY, OPERATIONAL_STATUS } from "./domain";
import { RECOMMENDATION_LABEL, STAGE_LABEL } from "./engine";
import { addMonths } from "./dates";

export type Fact = {
  id: string;
  code: string;
  name: string;
  /** Location ids from the top down, and the same as text. */
  path: string[];
  location: string;
  categoryIds: string[];
  category: string;
  manufacturer: string | null;
  criticality: string;
  condition: string;
  status: string;
  maintenanceClass: string;
  ageYears: number | null;
  health: number | null;
  recommendation: string;
  stage: string;
  risk: number | null;
  replacementYear: number | null;
  breakdowns12: number;
  ppmOverdue: boolean;
  warrantyEnd: string | null;
  /** Chance of a breakdown in 12 months. */
  fail12: number | null;
  poorOn: string | null;
  /** Null when the person may not see replacement planning. */
  hasPlan: boolean | null;
  reasons: string[];
};
export type Vocabulary = {
  locations: { id: string; code: string; name: string; level: string }[];
  categories: { id: string; code: string; name: string }[];
  manufacturers: string[];
  assets: { id: string; code: string; name: string }[];
};
type Filter = { kind: string; label: string; test: (f: Fact) => boolean };
export type SortKey = "risk" | "health" | "age" | "young" | "breakdowns" | "fail";
export type GroupKey = { by: "location"; level: string } | { by: "category" | "manufacturer" | "criticality" | "condition" | "recommendation" };
export type Question = {
  intent: "list" | "count" | "group" | "average" | "explain" | "unclear";
  assetId: string | null;
  filters: Filter[];
  sort: SortKey;
  /** The question named an order ("oldest"), as opposed to the default. */
  sorted: boolean;
  limit: number | null;
  group: GroupKey | null;
  average: "health" | "age" | null;
  /** Words that carried meaning but were not used. */
  unused: string[];
};

const STOP = new Set(
  "a an the of in on at to for from with and or is are was were be been do does did has have had having i me my we us our you your it its they them their there this that these those which what who whom when where how why many much number count total show list find give get tell see display all any every each asset assets equipment item items thing things unit units please can could would should will now currently today still need needs needed most more than less least top first by per about not no only need-to right want know if so as into within out up over under between status state right current go going being am just also some rank ranked sort sorted order compare across me average mean overall whole portfolio register site's come coming year years".split(" "),
);

/** Words the question may use, so a small typing mistake can be put right. */
const KEYWORDS =
  "critical criticality high medium low condition excellent good fair poor assessed inspected graded replace replacement replaced replacing overhaul refurbish monitor maintain retired design life beyond early useful ageing warranty expired expiring expires overdue breakdown breakdowns broken failure failures failing likely risk riskiest risky worst oldest newest older younger newer health healthy healthiest unhealthy service standby repair maintainable category manufacturer building location missing plan planned average maintenance disposed decommissioned lost unknown without".split(" ");

export const normalise = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[’']/g, "").replace(/[^a-z0-9%<>.\-/&]+/g, " ").replace(/\.(?!\d)/g, " ").replace(/\s+/g, " ").trim();

/** Edit distance where swapping two neighbouring letters counts once. */
export function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return d[a.length][b.length];
}

const singular = (w: string) => (/(ss|us)$/.test(w) || w.length < 4 ? w : w.endsWith("ies") ? `${w.slice(0, -3)}y` : w.replace(/s$/, ""));
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
/** Matches a name in the question in singular or plural. */
const nameRe = (name: string) => new RegExp(`(?<![a-z0-9])${normalise(name).split(" ").map((w) => `${esc(singular(w))}(?:e?s)?`).join(" ")}(?![a-z0-9])`);

function fixTypos(text: string, known: Set<string>) {
  return text
    .split(" ")
    .map((w) => {
      if (w.length < 5 || /\d/.test(w) || known.has(w) || known.has(singular(w)) || STOP.has(w)) return w;
      const max = w.length >= 8 ? 2 : 1;
      let best = w;
      let score = max + 1;
      for (const k of known) {
        if (k.length < 4 || Math.abs(k.length - w.length) > max) continue;
        const n = Math.min(distance(w, k), distance(singular(w), k));
        if (n < score) [best, score] = [k, n];
      }
      return best;
    })
    .join(" ");
}

export function parseQuestion(raw: string, v: Vocabulary, today: string): Question {
  const known = new Set(KEYWORDS);
  for (const n of [...v.locations.map((l) => l.name), ...v.categories.map((c) => c.name), ...v.manufacturers]) for (const w of normalise(n).split(" ")) if (w.length > 3) known.add(w).add(singular(w));
  let t = ` ${fixTypos(normalise(raw), known)} `;
  const filters: Filter[] = [];
  const add = (kind: string, label: string, test: Filter["test"]) => filters.push({ kind, label, test });
  /** Use up a phrase: run `fn` and blank it out, so nothing is read twice. */
  const take = (re: RegExp, fn: (m: RegExpExecArray) => void = () => undefined) => {
    const m = re.exec(t);
    if (!m) return false;
    t = `${t.slice(0, m.index)} | ${t.slice(m.index + m[0].length)}`;
    fn(m);
    return true;
  };
  const q: Question = { intent: "unclear", assetId: null, filters, sort: "risk", sorted: false, limit: null, group: null, average: null, unused: [] };
  const sortBy = (s: SortKey) => {
    if (!q.sorted) q.sort = s;
    q.sorted = true;
  };
  const wantsCount = /\b(how many|number of|count)\b/.test(t);
  const year = Number(today.slice(0, 4));

  // One asset, by code or by its full name.
  const byCode = v.assets.find((a) => new RegExp(`(?<![a-z0-9-])${esc(normalise(a.code))}(?![a-z0-9-])`).test(t));
  if (byCode) return { ...q, intent: "explain", assetId: byCode.id };
  const named = v.assets.filter((a) => normalise(a.name).length > 4 && nameRe(a.name).test(t));
  const longest = Math.max(0, ...named.map((a) => a.name.length));
  const best = named.filter((a) => a.name.length === longest);
  // "chillers" is a kind of asset even if one asset happens to be called "Chiller".
  if (best.length === 1 && !wantsCount && !v.categories.some((c) => normalise(c.name).includes(singular(normalise(best[0].name))))) return { ...q, intent: "explain", assetId: best[0].id };

  // Grouping: "by site", "per category", "which building has the most".
  const levels = [...new Set(v.locations.map((l) => l.level))];
  const groupWords: [string, GroupKey][] = [
    // A level called "Site / Property" answers to either word.
    ...levels.flatMap((l) => l.split(/\s*(?:\/|,|&|\bor\b|\band\b)\s*/i).filter(Boolean).map((w): [string, GroupKey] => [esc(singular(normalise(w))), { by: "location", level: l }])),
    ["categor(?:y|ie)", { by: "category" }],
    ["(?:manufacturer|make|brand)", { by: "manufacturer" }],
    ["criticality", { by: "criticality" }],
    ["condition", { by: "condition" }],
    ["(?:recommendation|decision)", { by: "recommendation" }],
  ];
  for (const [w, g] of groupWords) {
    if (q.group) break;
    if (take(new RegExp(`\\b(?:by|per|for each|in each|each|across) ${w}s?\\b`)) || take(new RegExp(`\\b(?:which|what) ${w}s?\\b(?: has| have| had)?(?: the)?(?: most| highest| worst)?`))) q.group = g;
  }
  if (take(/\baverage (health|age)\b|\bmean (health|age)\b/, (m) => (q.average = (m[1] ?? m[2]) as "health" | "age"))) q.intent = "average";

  // Numbers.
  const more = "(?:over|above|more than|older than|greater than|at least|>)";
  const less = "(?:under|below|less than|younger than|newer than|lower than|<)";
  take(new RegExp(`\\bhealth(?: score)?(?: is| of)? ${less} (\\d+)`), (m) => add("health<", `Health below ${m[1]}`, (f) => f.health != null && f.health < +m[1]));
  take(new RegExp(`\\bhealth(?: score)?(?: is| of)? ${more} (\\d+)`), (m) => add("health>", `Health above ${m[1]}`, (f) => f.health != null && f.health > +m[1]));
  take(/\b(?:more than|over) (\d+) (?:breakdown|failure)s?\b/, (m) => add("bd", `More than ${m[1]} breakdowns in 12 months`, (f) => f.breakdowns12 > +m[1]));
  take(/\b(?:at least )?(\d+)(?: or more|\+)? (?:breakdown|failure)s?\b/, (m) => add("bd", `${m[1]} or more breakdowns in 12 months`, (f) => f.breakdowns12 >= +m[1]));
  take(new RegExp(`${more} (\\d+(?:\\.\\d+)?) (?:years?|yrs?)(?: old)?`), (m) => add("age>", `Older than ${m[1]} years`, (f) => f.ageYears != null && f.ageYears > +m[1]));
  take(new RegExp(`${less} (\\d+(?:\\.\\d+)?) (?:years?|yrs?)(?: old)?`), (m) => add("age<", `Younger than ${m[1]} years`, (f) => f.ageYears != null && f.ageYears < +m[1]));
  const due = (label: string, from: number, to: number) => add("due", label, (f) => f.replacementYear != null && f.replacementYear >= from && f.replacementYear <= to && f.recommendation !== "retired");
  const dueWord = "(?:replac\\w*|due)";
  if (new RegExp(`\\b${dueWord}`).test(t)) {
    const range = (re: string, fn: (m: RegExpExecArray) => void) => take(new RegExp(`\\b${dueWord}(?: due)?(?: for replacement)? ${re}`), fn);
    void (
      range("(?:in|during) (20\\d\\d)", (m) => due(`Due for replacement in ${m[1]}`, +m[1], +m[1])) ||
      range("(?:by|before|until) (20\\d\\d)", (m) => due(`Due for replacement by ${m[1]}`, 0, +m[1])) ||
      range("(?:in |within )?(?:the )?next (\\d+) years?", (m) => due(`Due for replacement by ${year + +m[1]}`, 0, year + +m[1])) ||
      range("(?:in )?(?:the )?next year", () => due(`Due for replacement in ${year + 1}`, year + 1, year + 1)) ||
      range("(?:in )?this year", () => due(`Due for replacement in ${year}`, 0, year))
    );
  }
  take(/\b(?:top|first|worst) (\d+)\b|\b(\d+) (?=worst|oldest|newest|riskiest|most)/, (m) => {
    q.limit = Math.min(100, Math.max(1, +(m[1] ?? m[2])));
    if (m[0].startsWith("worst")) sortBy("risk");
  });

  // Phrases that contain words used on their own further down.
  take(/\b(?:without|no|missing|not have|dont have) (?:an? )?(?:open |replacement )?plans?\b/, () => add("plan", "No replacement plan", (f) => f.hasPlan === false));
  take(/\b(?:not assessed|not graded|never assessed|ungraded|(?:without|no|missing) (?:an? )?(?:condition|grade)(?: grade)?)\b/, () => add("condition", CONDITION.not_assessed, (f) => f.condition === "not_assessed"));
  take(/\b(?:(?:unknown|no|missing|without)(?: an?)? (?:age|install(?:ation)? date|service date|date)|age (?:is )?unknown)\b/, () => add("stage", STAGE_LABEL.unknown_age, (f) => f.stage === "unknown_age"));
  take(/\b(?:warrant(?:y|ies) (?:is |are |has |have )?(?:expiring|ending|about to expire|expires?(?: soon)?)|expiring warrant(?:y|ies))(?: soon)?\b/, () => add("warranty", "Warranty ends within 90 days", (f) => f.warrantyEnd != null && f.warrantyEnd >= today && f.warrantyEnd <= addMonths(today, 3)!));
  take(/\b(?:(?:out of|expired|no|not under|without) (?:a )?warrant(?:y|ies)|warrant(?:y|ies) (?:has |have |is |are )?expired)\b/, () => add("warranty", "Not under warranty", (f) => !f.warrantyEnd || f.warrantyEnd < today));
  take(/\b(?:under|in|with|still in)(?: a)? warranty\b/, () => add("warranty", "Under warranty", (f) => f.warrantyEnd != null && f.warrantyEnd >= today));
  take(/\b(?:overdue (?:for )?(?:ppms?|maintenance|servic\w+)|(?:ppms?|maintenance|servic\w+) (?:is |are )?overdue|overdue|missed ppms?)\b/, () => add("ppm", "PPM overdue", (f) => f.ppmOverdue));
  take(/\b(?:beyond|past|over|exceed\w*|outlived)(?: (?:its|their|the))?(?: design| useful)? life\b/, () => add("stage", STAGE_LABEL.beyond_design_life, (f) => f.stage === "beyond_design_life"));
  take(/\b(?:at |near(?:ing)? )?(?:the )?end of (?:its |their )?life\b/, () => add("stage", "End of life or beyond", (f) => f.stage === "end_of_life" || f.stage === "beyond_design_life"));
  take(/\bageing\b|\baging\b/, () => add("stage", STAGE_LABEL.ageing, (f) => f.stage === "ageing"));
  take(/\b(?:most )?likely to (?:fail|break(?: ?down)?)(?: next| soon)?\b|\b(?:will|going to|about to) (?:fail|break(?: ?down)?)(?: next| soon)?\b|\bfail(?:ing)? next\b/, () => sortBy("fail"));
  take(/\b(?:become|becoming|turn|turning|reach|reaching) poor(?: condition)?\b/, () => add("poor", "Expected in poor condition within 2 years", (f) => f.poorOn != null && f.poorOn <= addMonths(today, 24)!));
  take(/\b(?:most|highest)(?: number of)? (?:breakdown|failure)s?\b/, () => sortBy("breakdowns"));
  take(/\b(?:lowest|worst|poorest) health\b/, () => sortBy("health"));
  const RE = { out_of_service: "(?:out of service|not working|down|offline)", under_repair: "(?:under|in|being) repair(?:ed)?", in_service: "(?:in service|in use|working|running)", standby: "stand ?by", decommissioned: "decommissioned", disposed: "disposed(?: of)?", lost: "lost" };
  for (const [k, re] of Object.entries(RE)) take(new RegExp(`\\b${re}\\b`), () => add("status", OPERATIONAL_STATUS[k as keyof typeof OPERATIONAL_STATUS], (f) => f.status === k));
  const conditions = "excellent|good|fair|poor|critical";
  take(new RegExp(`\\b(${conditions})(?: (?:or|and) (${conditions}))? condition\\b|\\bcondition (?:is )?(${conditions})\\b`), (m) => {
    for (const c of [m[1], m[2], m[3]]) if (c) add("condition", `${CONDITION[c as "fair"]} condition`, (f) => f.condition === c);
  });
  const REC: [string, string][] = [
    ["replace", "(?:to be |to |should be |should we |must be |needs? )?(?:replaced?|replacing|replacement)(?: now| immediately| urgently)?"],
    ["overhaul", "(?:overhaul(?:ed|ing)?|refurbish(?:ed|ment|ing)?)"],
    ["monitor", "monitor(?:ed|ing)?"],
    ["maintain", "(?:keep in service|maintained)"],
    ["retired", "retired"],
  ];
  take(/\bplan(?:ned|ning)?(?: for)? replacements?\b/, () => add("rec", RECOMMENDATION_LABEL.plan, (f) => f.recommendation === "plan"));
  for (const [k, re] of REC) take(new RegExp(`\\b${re}\\b`), () => add("rec", RECOMMENDATION_LABEL[k as "replace"], (f) => f.recommendation === k));
  take(/\bnon[- ]?maintainable\b/, () => add("class", "Non-maintainable", (f) => f.maintenanceClass === "non_maintainable"));
  take(/\bmaintainable\b/, () => add("class", "Maintainable", (f) => f.maintenanceClass === "maintainable"));

  // Names from the register, longest first so "Air handling units" wins over "Units".
  const names = [
    ...v.categories.flatMap((c) => [c.name, ...(c.code.length > 2 && normalise(c.code) !== normalise(c.name) ? [c.code] : [])].map((n) => ({ n, kind: "category", id: c.id, label: c.name, test: (id: string) => (f: Fact) => f.categoryIds.includes(id) }))),
    ...v.locations.flatMap((l) => [l.name, ...(l.code.length > 1 && normalise(l.code) !== normalise(l.name) ? [l.code] : [])].map((n) => ({ n, kind: "location", id: l.id, label: l.name, test: (id: string) => (f: Fact) => f.path.includes(id) }))),
    ...v.manufacturers.map((m) => ({ n: m, kind: "manufacturer", id: m, label: m, test: (id: string) => (f: Fact) => f.manufacturer === id })),
  ]
    .filter((x) => normalise(x.n).length > 1 && !STOP.has(normalise(x.n)))
    .sort((a, b) => b.n.length - a.n.length);
  for (const x of names) {
    // The same name can exist in several places ("Ground Floor"): all of them count.
    const same = names.filter((y) => y.kind === x.kind && normalise(y.n) === normalise(x.n));
    take(nameRe(x.n), () => same.forEach((y) => add(y.kind, y.label, y.test(y.id))));
  }

  // Single words last.
  take(/\b(?:riskiest|highest risk|high risk|at risk|risky|risk|worst|urgent|priority)\b/, () => sortBy("risk"));
  take(/\b(?:oldest|old|age)\b/, () => sortBy("age"));
  take(/\b(?:newest|youngest)\b/, () => sortBy("young"));
  take(/\b(?:unhealthy|unhealthiest|least healthy)\b/, () => sortBy("health"));
  for (const c of ["critical", "high", "medium", "low"] as const) take(new RegExp(`\\b${c}\\b(?: criticality| priority)?`), () => add("criticality", `Criticality: ${CRITICALITY[c].toLowerCase()}`, (f) => f.criticality === c));
  for (const c of ["excellent", "good", "fair", "poor"] as const) take(new RegExp(`\\b${c}\\b`), () => add("condition", `${CONDITION[c]} condition`, (f) => f.condition === c));
  take(/\b(?:breakdowns?|failures?|broken?|broke|failed|failing|fail)\b/, () => (q.group || q.sorted ? sortBy("breakdowns") : add("bd", "Broke down in the last 12 months", (f) => f.breakdowns12 > 0)));

  // Group words after a sort ("oldest by site") and leftovers.
  q.unused = [...new Set(t.replace(/\|/g, " ").split(" ").filter((w) => w && !STOP.has(w) && !/^[-/&<>%.]+$/.test(w)))];
  const everything = /\b(all|every|total|how many|number of|count)\b/.test(normalise(raw));
  if (q.group) q.intent = "group";
  else if (q.average) q.intent = "average";
  else if (wantsCount && (filters.length || !q.unused.length)) q.intent = "count";
  else if (filters.length || q.sorted || q.limit != null || (everything && !q.unused.length)) q.intent = "list";
  return q;
}

/** Same kind of filter: any of them. Different kinds: all of them. */
export function applyFilters(facts: Fact[], filters: Filter[]): Fact[] {
  const kinds = [...new Set(filters.map((f) => f.kind))].map((k) => filters.filter((f) => f.kind === k));
  // Retired assets only show when asked for by status or decision.
  const retiredToo = filters.some((f) => f.kind === "status" || (f.kind === "rec" && f.label === RECOMMENDATION_LABEL.retired));
  return facts.filter((f) => (retiredToo || f.recommendation !== "retired") && kinds.every((ks) => ks.some((k) => k.test(f))));
}

export function sortFacts(facts: Fact[], by: SortKey): Fact[] {
  const value: Record<SortKey, (f: Fact) => number | null> = {
    risk: (f) => f.risk,
    health: (f) => (f.health == null ? null : -f.health),
    age: (f) => f.ageYears,
    young: (f) => (f.ageYears == null ? null : -f.ageYears),
    breakdowns: (f) => f.breakdowns12,
    fail: (f) => f.fail12,
  };
  return [...facts].sort((a, b) => (value[by](b) ?? -Infinity) - (value[by](a) ?? -Infinity) || a.code.localeCompare(b.code));
}
