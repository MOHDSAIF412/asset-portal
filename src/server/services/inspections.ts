import { and, asc, desc, eq, isNull, isNotNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { assets, inspections, users } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, assertCan, scopeFilter } from "@/server/actor";
import { audit } from "@/server/audit";
import { conflict, invalid, notFound } from "@/server/errors";
import { zodFieldErrors } from "@/server/validation/asset";
import { addMonths, todayIso, toIsoDate, parseIsoDate } from "@/lib/dates";
import { INSPECTION_RESULT, INSPECTION_TYPE, keys } from "@/lib/domain";
import { getAssetRow, recordEvent } from "./assets";
import { pathLabels } from "./locations";
import { refreshEvaluation } from "./lifecycle";

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);
const isoDate = (msg: string) => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, msg).refine((v) => parseIsoDate(v) != null, msg);

const inspectionSchema = z
  .object({
    inspectionType: z.enum(keys(INSPECTION_TYPE), { error: "Choose the inspection type" }),
    inspectedOn: isoDate("Enter the inspection date"),
    result: z.enum(keys(INSPECTION_RESULT), { error: "Choose the result" }),
    inspector: optText(200),
    company: optText(200),
    certificateNo: optText(80),
    findings: optText(4000),
    nextDueOn: z
      .string()
      .trim()
      .nullish()
      .transform((v) => v || null)
      .refine((v) => v == null || parseIsoDate(v) != null, "Enter a valid date"),
    /** Convenience: months until the next one, used when nextDueOn is blank. */
    intervalMonths: z.coerce.number().int().min(1).max(120).nullish().or(z.literal("").transform(() => null)),
  })
  .superRefine((v, ctx) => {
    if (v.result === "fail" && !v.findings) ctx.addIssue({ code: "custom", path: ["findings"], message: "Record the findings for a failed inspection" });
    if (v.nextDueOn && v.nextDueOn <= v.inspectedOn) ctx.addIssue({ code: "custom", path: ["nextDueOn"], message: "Next due date must be after the inspection date" });
  });

export async function addInspection(db: DbOrTx, actor: Actor, assetId: string, input: unknown, ip?: string | null) {
  assertCan(actor, "inspections:create");
  const p = inspectionSchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the inspection", zodFieldErrors(p.error));
  const { intervalMonths, ...data } = p.data;
  if (data.inspectedOn > todayIso()) throw invalid("Inspection date cannot be in the future", { inspectedOn: ["Inspection date cannot be in the future"] });
  if (!data.nextDueOn && intervalMonths) data.nextDueOn = addMonths(data.inspectedOn, intervalMonths);
  const asset = await getAssetRow(db, actor, assetId);
  if (asset.archivedAt) throw conflict("Cannot record inspections on an archived asset");
  const [row] = await db.insert(inspections).values({ assetId, ...data, recordedBy: actor.userId }).returning();
  await recordEvent(db, actor, {
    assetId,
    eventType: "inspection_recorded",
    eventDate: data.inspectedOn,
    description: `${INSPECTION_TYPE[data.inspectionType]} inspection: ${INSPECTION_RESULT[data.result]}${data.company ? ` (${data.company})` : ""}${data.findings ? `. ${data.findings}` : ""}`,
    relatedReference: data.certificateNo,
    details: { inspectionId: row.id, result: data.result, nextDueOn: data.nextDueOn },
  });
  await audit(db, actor, { action: "inspection.create", entityType: "asset", entityId: assetId, summary: `${INSPECTION_TYPE[data.inspectionType]} inspection (${INSPECTION_RESULT[data.result]}) on ${asset.assetCode}`, meta: { inspectionId: row.id }, ip });
  await refreshEvaluation(db, assetId);
  return row;
}

export async function voidInspection(db: DbOrTx, actor: Actor, id: string, reason: string, ip?: string | null) {
  assertCan(actor, "inspections:edit");
  const r = z.string().trim().min(5, "Give a reason of at least 5 characters").max(500).safeParse(reason);
  if (!r.success) throw invalid("A reason is required", { reason: [r.error.issues[0].message] });
  if (!z.uuid().safeParse(id).success) throw notFound();
  const [row] = await db.select().from(inspections).where(eq(inspections.id, id));
  if (!row) throw notFound("Inspection not found");
  const asset = await getAssetRow(db, actor, row.assetId);
  if (row.voidedAt) throw conflict("Already voided");
  await db.update(inspections).set({ voidedAt: new Date(), voidedBy: actor.userId, voidReason: r.data }).where(eq(inspections.id, id));
  await recordEvent(db, actor, { assetId: asset.id, eventType: "note", description: `Inspection of ${row.inspectedOn} voided: ${r.data}`, details: { inspectionId: id } });
  await audit(db, actor, { action: "inspection.void", entityType: "asset", entityId: asset.id, summary: `Voided inspection of ${row.inspectedOn} on ${asset.assetCode}: ${r.data}`, ip });
  await refreshEvaluation(db, asset.id);
}

export async function listInspections(db: DbOrTx, actor: Actor, assetId: string) {
  assertCan(actor, "inspections:view");
  await getAssetRow(db, actor, assetId);
  return db
    .select({ i: inspections, by: users.fullName })
    .from(inspections)
    .leftJoin(users, eq(users.id, inspections.recordedBy))
    .where(eq(inspections.assetId, assetId))
    .orderBy(desc(inspections.inspectedOn), desc(inspections.createdAt));
}

/**
 * Inspections due: for each asset and inspection type, the latest non-voided record decides the next due date.
 * Returns overdue and due within `days`, in the user's scope.
 */
export async function dueInspections(db: DbOrTx, actor: Actor, opts: { days?: number; type?: string } = {}) {
  assertCan(actor, "inspections:view");
  const days = opts.days ?? 60;
  const until = toIsoDate(new Date(Date.now() + days * 86_400_000));
  const latest = db
    .selectDistinctOn([inspections.assetId, inspections.inspectionType], {
      id: inspections.id,
      assetId: inspections.assetId,
      inspectionType: inspections.inspectionType,
      inspectedOn: inspections.inspectedOn,
      result: inspections.result,
      nextDueOn: inspections.nextDueOn,
      company: inspections.company,
    })
    .from(inspections)
    .where(isNull(inspections.voidedAt))
    .orderBy(inspections.assetId, inspections.inspectionType, desc(inspections.inspectedOn), desc(inspections.createdAt))
    .as("latest");
  const rows = await db
    .select({
      id: latest.id,
      assetId: latest.assetId,
      inspectionType: latest.inspectionType,
      inspectedOn: latest.inspectedOn,
      result: latest.result,
      nextDueOn: latest.nextDueOn,
      company: latest.company,
      assetCode: assets.assetCode, name: assets.name, locationPath: assets.locationPath, criticality: assets.criticality })
    .from(latest)
    .innerJoin(assets, eq(assets.id, latest.assetId))
    .where(
      and(
        eq(assets.orgId, actor.orgId),
        isNull(assets.archivedAt),
        scopeFilter(actor, assets.locationPath),
        isNotNull(latest.nextDueOn),
        lte(latest.nextDueOn, until),
        opts.type && opts.type in INSPECTION_TYPE ? eq(latest.inspectionType, opts.type as keyof typeof INSPECTION_TYPE) : sql`true`,
      ),
    )
    .orderBy(asc(latest.nextDueOn));
  const labels = await pathLabels(db, rows.map((r) => r.locationPath));
  const today = todayIso();
  return rows.map(({ locationPath, ...r }) => ({ ...r, locationLabel: labels.get(locationPath) ?? "", overdue: r.nextDueOn! < today }));
}
