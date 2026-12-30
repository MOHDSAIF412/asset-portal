import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { assetCategories, assets, partRecords, users, workOrders } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, assertCan, can } from "@/server/actor";
import { audit } from "@/server/audit";
import { conflict, invalid, notFound } from "@/server/errors";
import { zodFieldErrors } from "@/server/validation/asset";
import { ageStart, formatDate, todayIso } from "@/lib/dates";
import { assessParts, componentKey, fullName, matchModel, PART_STATE, partsMentioned, type ModelDef, type PartRecord, type PartResult } from "@/lib/parts";
import { keys } from "@/lib/domain";
import { getAssetRow, recordEvent } from "./assets";
import { loadEngineSettings } from "./lifecycle";
import { sparesForAsset, type Spare } from "./stock";
import { stockUsedOn } from "./stock-usage";

type AssetRow = typeof assets.$inferSelect;
export type PartHistory = PartRecord & { voidedAt: string | null; voidReason: string | null };
export type PartJob = { id: string; number: string; title: string; on: string };
/** `spares` is null for someone who may not see stock, so the screen can tell that from "none listed". */
export type PartView = Omit<PartResult, "components"> & { history: PartHistory[]; jobs: PartJob[]; spares: Spare[] | null; components: PartView[] };

/** The name and settings behind a part key, for a whole part ("starter") or a component ("starter.contactors"). */
function findPart(model: ModelDef | null, key: string) {
  for (const p of model?.parts ?? []) {
    if (p.key === key) return { name: p.name, interval: p.interval };
    const c = p.components.find((x) => componentKey(p.key, x.key) === key);
    if (c) return { name: fullName(p.name, c.name), interval: false };
  }
  return null;
}

/** The drawing for an asset, from its type and subcategory first, then its name, then its category. */
async function modelFor(db: DbOrTx, a: AssetRow): Promise<ModelDef | null> {
  const ids = [a.typeId, a.subcategoryId, a.categoryId];
  const wanted = ids.filter((x): x is string => Boolean(x));
  const rows = await db.select({ id: assetCategories.id, code: assetCategories.code, name: assetCategories.name }).from(assetCategories).where(or(...wanted.map((id) => eq(assetCategories.id, id))));
  const [type, sub, cat] = ids.map((id) => rows.find((r) => r.id === id));
  return matchModel([type?.name, type?.code, sub?.name, sub?.code, a.name, cat?.name, cat?.code]);
}

const historyOf = (db: DbOrTx, assetId: string) =>
  db
    .select({ r: partRecords, by: users.fullName })
    .from(partRecords)
    .leftJoin(users, eq(users.id, partRecords.recordedBy))
    .where(eq(partRecords.assetId, assetId))
    .orderBy(asc(partRecords.doneOn), asc(partRecords.createdAt));

/** The parts of one asset with their status, or null when there is no drawing for this kind of asset. */
export async function assetParts(db: DbOrTx, actor: Actor, assetId: string): Promise<{ model: { key: string; name: string }; parts: PartView[] } | null> {
  assertCan(actor, "condition:view");
  const a = await getAssetRow(db, actor, assetId);
  const model = await modelFor(db, a);
  if (!model) return null;
  const settings = await loadEngineSettings(db, actor.orgId);
  const history: PartHistory[] = (await historyOf(db, a.id)).map(({ r, by }) => ({
    id: r.id,
    partKey: r.partKey,
    kind: r.kind,
    state: r.state,
    doneOn: r.doneOn,
    notes: r.notes,
    by: r.doneBy ?? by,
    reference: r.reference,
    voidedAt: r.voidedAt?.toISOString() ?? null,
    voidReason: r.voidReason,
  }));
  // Contractor staff only see their own company's jobs, so they get no job hints here.
  const closed = can(actor, "maintenance:view") && !actor.contractorId
    ? await db
        .select({ id: workOrders.id, number: workOrders.woNumber, title: workOrders.title, on: workOrders.completedOn, text: workOrders.partsReplaced })
        .from(workOrders)
        .where(and(eq(workOrders.assetId, a.id), eq(workOrders.status, "closed")))
        .orderBy(asc(workOrders.completedOn))
    : [];
  // A part is named either in the job's "Parts replaced" text or by what was taken from stock for it.
  const used = await stockUsedOn(db, closed.map((j) => j.id));
  const jobs = closed
    .map((j) => ({ ...j, text: [j.text, ...used.filter((u) => u.workOrderId === j.id).map((u) => u.name)].filter(Boolean).join("; ") }))
    .filter((j) => j.text);
  // An asset taken out of use stops ageing on that day.
  const today = todayIso();
  const out = [a.decommissioningDate, a.disposalDate].filter((d): d is string => Boolean(d)).sort()[0];
  const parts = assessParts({
    model,
    assetName: a.name,
    start: ageStart(a)?.date ?? null,
    asOf: out && out < today ? out : today,
    designLifeYears: a.usefulLifeYears,
    environmentFactor: settings.environmentFactors[a.environment],
    dueAt: settings.thresholds.planLifePct / 100,
    staleCheckDays: settings.thresholds.staleConditionDays,
    records: history.filter((h) => !h.voidedAt),
  });
  const named = jobs.map((j) => ({ ...j, keys: partsMentioned(model, j.text) }));
  const spares = can(actor, "stock:view") ? (await sparesForAsset(db, actor, a)).map((s) => ({ ...s, keys: partsMentioned(model, s.name) })) : null;
  const view = (p: PartResult): PartView => {
    const mine = history.filter((h) => h.partKey === p.key).reverse();
    return {
      ...p,
      components: p.components.map(view),
      history: mine,
      // Only jobs that are news: finished after the part's known fitting date and not already entered.
      jobs: named
        .filter((j) => j.on && (!p.fittedOn || j.on > p.fittedOn) && j.keys.includes(p.key) && !mine.some((h) => !h.voidedAt && h.reference === j.number))
        .map(({ id, number, title, on }) => ({ id, number, title, on: on! })),
      // A whole part also lists the spares for what is inside it.
      spares: spares && spares.filter((s) => s.keys.some((k) => k === p.key || k.startsWith(`${p.key}.`))).map(({ keys: _keys, ...s }) => s),
    };
  };
  return {
    model: { key: model.key, name: model.name },
    parts: parts.map(view),
  };
}

const optText = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const recordSchema = z
  .object({
    partKey: z.string().min(1, "Choose a part").max(40),
    kind: z.enum(["check", "replacement"], { error: "Choose what was done" }),
    state: z.enum(keys(PART_STATE), { error: "Choose what you found" }).nullish(),
    doneOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date"),
    doneBy: optText(200),
    reference: optText(120),
    notes: optText(4000),
  })
  .superRefine((v, ctx) => {
    if (v.kind === "check" && !v.state) ctx.addIssue({ code: "custom", path: ["state"], message: "Choose what you found" });
    if (v.kind === "check" && v.state === "not_usable" && !v.notes) ctx.addIssue({ code: "custom", path: ["notes"], message: "Say why it is not usable" });
  });

export async function addPartRecord(db: DbOrTx, actor: Actor, assetId: string, input: unknown, ip?: string | null) {
  assertCan(actor, "condition:create");
  const p = recordSchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the highlighted fields", zodFieldErrors(p.error));
  const d = { ...p.data, state: p.data.kind === "check" ? p.data.state! : null };
  const a = await getAssetRow(db, actor, assetId);
  if (a.archivedAt) throw conflict("This asset is archived");
  if (d.doneOn > todayIso()) throw invalid("The date can't be in the future", { doneOn: ["Can't be in the future"] });
  const start = ageStart(a)?.date;
  if (start && d.doneOn < start) throw invalid("The date is before the asset went into service", { doneOn: [`On or after ${formatDate(start)}`] });
  const def = findPart(await modelFor(db, a), d.partKey);
  if (!def) throw invalid("This asset has no such part", { partKey: ["Choose a part from the list"] });
  const [row] = await db.insert(partRecords).values({ assetId: a.id, ...d, recordedBy: actor.userId }).returning();
  const what = d.kind === "replacement" ? (def.interval ? "tested or renewed" : "replaced") : `checked: ${PART_STATE[d.state!].toLowerCase()}`;
  await recordEvent(db, actor, {
    assetId: a.id,
    eventType: d.kind === "replacement" ? "component_replaced" : "note",
    eventDate: d.doneOn,
    description: `${def.name} ${what}${d.notes ? `. ${d.notes}` : ""}`,
    relatedReference: d.reference,
    details: { partRecordId: row.id, part: d.partKey, state: d.state },
  });
  await audit(db, actor, { action: "part.create", entityType: "asset", entityId: a.id, summary: `${a.assetCode}: ${def.name} ${what}`, meta: { partRecordId: row.id }, ip });
  return row;
}

export async function voidPartRecord(db: DbOrTx, actor: Actor, id: string, reason: string, ip?: string | null) {
  assertCan(actor, "condition:edit");
  const r = z.string().trim().min(5, "Give a reason of at least 5 characters").max(500).safeParse(reason);
  if (!r.success) throw invalid("A reason is required", { reason: [r.error.issues[0].message] });
  if (!z.uuid().safeParse(id).success) throw notFound();
  const [row] = await db.select().from(partRecords).where(and(eq(partRecords.id, id), isNull(partRecords.voidedAt)));
  if (!row) throw notFound("Record not found, or already voided");
  const a = await getAssetRow(db, actor, row.assetId);
  await db.update(partRecords).set({ voidedAt: new Date(), voidedBy: actor.userId, voidReason: r.data }).where(eq(partRecords.id, id));
  await recordEvent(db, actor, { assetId: a.id, eventType: "note", description: `Part record of ${formatDate(row.doneOn)} (${findPart(await modelFor(db, a), row.partKey)?.name ?? row.partKey}) voided: ${r.data}`, details: { partRecordId: id } });
  await audit(db, actor, { action: "part.void", entityType: "asset", entityId: a.id, summary: `Voided a part record on ${a.assetCode}: ${r.data}`, ip });
  return row;
}
