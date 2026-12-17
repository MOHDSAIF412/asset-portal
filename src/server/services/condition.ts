import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { assets, conditionAssessments, users } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, assertCan } from "@/server/actor";
import { audit } from "@/server/audit";
import { conflict, invalid, notFound } from "@/server/errors";
import { zodFieldErrors } from "@/server/validation/asset";
import { todayIso } from "@/lib/dates";
import { ASSESSMENT_METHOD, keys } from "@/lib/domain";
import { CONDITION_GRADE_LABEL, GRADE_TO_CONDITION } from "@/lib/engine";
import { getAssetRow, recordEvent } from "./assets";
import { refreshEvaluation } from "./lifecycle";

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);

const assessmentSchema = z.object({
  grade: z.coerce.number({ error: "Choose a grade" }).int().min(1, "Choose a grade from 1 to 5").max(5, "Choose a grade from 1 to 5"),
  assessedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the assessment date"),
  method: z.enum(keys(ASSESSMENT_METHOD)).default("visual"),
  assessor: optText(200),
  notes: optText(4000),
});

/** Keeps assets.condition equal to the newest non-voided assessment (by date, then entry time). */
async function syncCondition(db: DbOrTx, actor: Actor, assetId: string) {
  const [latest] = await db
    .select()
    .from(conditionAssessments)
    .where(and(eq(conditionAssessments.assetId, assetId), isNull(conditionAssessments.voidedAt)))
    .orderBy(desc(conditionAssessments.assessedOn), desc(conditionAssessments.createdAt))
    .limit(1);
  const [a] = await db.select().from(assets).where(eq(assets.id, assetId));
  const next = latest ? GRADE_TO_CONDITION[latest.grade as 1] : "not_assessed";
  if (a.condition === next) return;
  await db.update(assets).set({ condition: next, version: a.version + 1, updatedBy: actor.userId, updatedAt: new Date() }).where(eq(assets.id, assetId));
  await audit(db, actor, {
    action: "asset.update",
    entityType: "asset",
    entityId: assetId,
    summary: `Condition of ${a.assetCode} set from assessments`,
    changes: { condition: { from: a.condition, to: next } },
    meta: { source: "condition_assessment" },
  });
}

export async function addAssessment(db: DbOrTx, actor: Actor, assetId: string, input: unknown, ip?: string | null) {
  assertCan(actor, "condition:create");
  const p = assessmentSchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the assessment", zodFieldErrors(p.error));
  if (p.data.assessedOn > todayIso()) throw invalid("Assessment date cannot be in the future", { assessedOn: ["Assessment date cannot be in the future"] });
  const asset = await getAssetRow(db, actor, assetId);
  if (asset.archivedAt) throw conflict("Cannot assess an archived asset");
  const [row] = await db.insert(conditionAssessments).values({ assetId, ...p.data, recordedBy: actor.userId }).returning();
  await recordEvent(db, actor, {
    assetId,
    eventType: "condition_assessed",
    eventDate: p.data.assessedOn,
    description: `Condition grade ${p.data.grade} (${CONDITION_GRADE_LABEL[p.data.grade]})${p.data.notes ? `: ${p.data.notes}` : ""}`,
    details: { assessmentId: row.id, grade: p.data.grade, method: p.data.method },
  });
  await audit(db, actor, { action: "condition.create", entityType: "asset", entityId: assetId, summary: `Grade ${p.data.grade} recorded on ${asset.assetCode}`, meta: { assessmentId: row.id }, ip });
  await syncCondition(db, actor, assetId);
  await refreshEvaluation(db, assetId);
  return row;
}

export async function voidAssessment(db: DbOrTx, actor: Actor, id: string, reason: string, ip?: string | null) {
  assertCan(actor, "condition:edit");
  const r = z.string().trim().min(5, "Give a reason of at least 5 characters").max(500).safeParse(reason);
  if (!r.success) throw invalid("A reason is required", { reason: [r.error.issues[0].message] });
  if (!z.uuid().safeParse(id).success) throw notFound();
  const [row] = await db.select().from(conditionAssessments).where(eq(conditionAssessments.id, id));
  if (!row) throw notFound("Assessment not found");
  const asset = await getAssetRow(db, actor, row.assetId);
  if (row.voidedAt) throw conflict("Already voided");
  await db.update(conditionAssessments).set({ voidedAt: new Date(), voidedBy: actor.userId, voidReason: r.data }).where(eq(conditionAssessments.id, id));
  await recordEvent(db, actor, { assetId: asset.id, eventType: "note", description: `Condition assessment of ${row.assessedOn} (grade ${row.grade}) voided: ${r.data}`, details: { assessmentId: id } });
  await audit(db, actor, { action: "condition.void", entityType: "asset", entityId: asset.id, summary: `Voided grade ${row.grade} of ${row.assessedOn} on ${asset.assetCode}: ${r.data}`, ip });
  await syncCondition(db, actor, asset.id);
  await refreshEvaluation(db, asset.id);
}

export async function listAssessments(db: DbOrTx, actor: Actor, assetId: string) {
  assertCan(actor, "condition:view");
  await getAssetRow(db, actor, assetId);
  return db
    .select({ a: conditionAssessments, by: users.fullName })
    .from(conditionAssessments)
    .leftJoin(users, eq(users.id, conditionAssessments.recordedBy))
    .where(eq(conditionAssessments.assetId, assetId))
    .orderBy(desc(conditionAssessments.assessedOn), desc(conditionAssessments.createdAt));
}
