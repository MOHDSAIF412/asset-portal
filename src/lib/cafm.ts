/** Turning CAFM work order records into calls. Pure, so it is tested without a CAFM. */

export type CafmCall = {
  externalId: string;
  number: string;
  status: string;
  title: string;
  description: string | null;
  note: string | null;
  priority: string | null;
  technician: string | null;
  place: { reference: string; name: string | null } | null;
  reportedAt: Date;
  completedAt: Date | null;
};

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {});
const list = (v: unknown): Rec[] => (Array.isArray(v) ? v.map(rec) : []);
const text = (v: unknown, max = 4000): string | null => (typeof v === "string" || typeof v === "number" ? String(v).replace(/\s+/g, " ").trim().slice(0, max) || null : null);
const when = (v: unknown): Date | null => {
  if (typeof v !== "string" || !v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** The list gives a plain status; some records carry the whole history instead, newest by "at". */
function statusOf(d: Rec) {
  if (!Array.isArray(d.status)) return text(d.status, 60) ?? text(rec(d.lastStatusObj).status, 60) ?? "Unknown";
  const history = list(d.status).filter((s) => text(s.status)).sort((a, b) => String(a.at ?? "").localeCompare(String(b.at ?? "")));
  return text(history.at(-1)?.status, 60) ?? "Unknown";
}

export const isReactive = (d: unknown) => text(rec(d).category)?.toLowerCase() === "reactive";

/** Null when the record has no id, number or start date: nothing to file it under. */
export function toCall(input: unknown): CafmCall | null {
  const d = rec(input);
  const externalId = text(d.id, 100) ?? text(d._id, 100);
  const number = (d.sap ? text(d.reference, 60) : null) ?? text(d.minRef, 60) ?? text(d.reference, 60);
  const reportedAt = when(d.startDate) ?? when(d.createdAt);
  if (!externalId || !number || !reportedAt) return null;
  const asset = list(d.asset)[0] ?? {};
  const reference = text(asset.reference, 200) ?? text(asset.name, 200);
  const description = text(d.description);
  const note = text(list(d.note).map((n) => text(n.text) ?? text(n.note) ?? "").filter(Boolean).join(" "));
  const completed = when(rec(rec(d.time).date).completedAt);
  return {
    externalId,
    number,
    status: statusOf(d),
    title: text(rec(d.serviceJob).name, 200) ?? description?.slice(0, 200) ?? `Reactive call ${number}`,
    description,
    note,
    priority: text(rec(d.slaPriority).name, 60),
    technician: text(list(d.user).map((u) => text(u.name) ?? "").filter(Boolean).join(", "), 200),
    place: reference ? { reference, name: text(asset.name, 200) } : null,
    reportedAt,
    completedAt: completed && completed >= reportedAt ? completed : null,
  };
}

export type CallState = "open" | "done" | "dropped";
/** Anything not clearly finished or called off counts as open, so an unknown status is never hidden. */
export function callState(status: string): CallState {
  const s = status.trim().toLowerCase();
  if (s === "completed" || s === "closed") return "done";
  return /^(cancel|reject)/.test(s) ? "dropped" : "open";
}

const GULF_MS = 4 * 3600_000;
/** The calendar day in the UAE, where the calls are logged. */
export const gulfDay = (d: Date) => new Date(d.getTime() + GULF_MS).toISOString().slice(0, 10);

/** Location codes a CAFM reference may stand for: "ABC/F030" is either that whole code or "F030". */
export function codesFor(reference: string) {
  const whole = reference.trim().toLowerCase();
  const last = whole.split("/").at(-1)!.trim();
  return [...new Set([whole, last])].filter(Boolean);
}
