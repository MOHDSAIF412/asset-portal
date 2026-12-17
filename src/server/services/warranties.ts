import { and, asc, desc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { z } from "zod";
import { assets, warranties, warrantyClaims } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, assertCan, scopeFilter } from "@/server/actor";
import { audit } from "@/server/audit";
import { conflict, invalid, notFound } from "@/server/errors";
import { zodFieldErrors } from "@/server/validation/asset";
import { diffRecords } from "@/lib/diff";
import { formatDate, parseIsoDate, todayIso, toIsoDate } from "@/lib/dates";
import { WARRANTY_CLAIM_STATUS, keys } from "@/lib/domain";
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

const warrantySchema = z
  .object({
    provider: z.string().trim().min(2, "Who gives the warranty?").max(200),
    reference: optText(80),
    startDate: isoDate("Enter the start date"),
    endDate: isoDate("Enter the end date"),
    coverage: optText(2000),
    contact: optText(300),
    notes: optText(2000),
  })
  .refine((v) => v.endDate >= v.startDate, { path: ["endDate"], message: "End date cannot be before the start date" });

/** The asset's headline warranty dates follow the active warranty that runs longest. */
async function syncAssetWarranty(db: DbOrTx, actor: Actor, assetId: string) {
  const [w] = await db
    .select()
    .from(warranties)
    .where(and(eq(warranties.assetId, assetId), isNull(warranties.archivedAt)))
    .orderBy(desc(warranties.endDate))
    .limit(1);
  const [a] = await db.select().from(assets).where(eq(assets.id, assetId));
  const next = { warrantyStartDate: w?.startDate ?? null, warrantyExpiryDate: w?.endDate ?? null };
  if (!w || (a.warrantyStartDate === next.warrantyStartDate && a.warrantyExpiryDate === next.warrantyExpiryDate)) return;
  await db.update(assets).set({ ...next, version: a.version + 1, updatedBy: actor.userId, updatedAt: new Date() }).where(eq(assets.id, assetId));
  await audit(db, actor, {
    action: "asset.update",
    entityType: "asset",
    entityId: assetId,
    summary: `Warranty dates of ${a.assetCode} follow warranty records`,
    changes: diffRecords({ warrantyStartDate: a.warrantyStartDate, warrantyExpiryDate: a.warrantyExpiryDate }, next),
    meta: { source: "warranty" },
  });
}

export async function addWarranty(db: DbOrTx, actor: Actor, assetId: string, input: unknown, ip?: string | null) {
  assertCan(actor, "warranty:create");
  const p = warrantySchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the warranty", zodFieldErrors(p.error));
  const asset = await getAssetRow(db, actor, assetId);
  if (asset.archivedAt) throw conflict("Cannot add a warranty to an archived asset");
  const [row] = await db.insert(warranties).values({ assetId, ...p.data, createdBy: actor.userId }).returning();
  await recordEvent(db, actor, {
    assetId,
    eventType: "warranty_registered",
    eventDate: p.data.startDate <= todayIso() ? p.data.startDate : todayIso(),
    description: `Warranty from ${p.data.provider}, ${formatDate(p.data.startDate)} to ${formatDate(p.data.endDate)}`,
    relatedReference: p.data.reference,
    details: { warrantyId: row.id },
  });
  await audit(db, actor, { action: "warranty.create", entityType: "asset", entityId: assetId, summary: `Warranty from ${p.data.provider} added to ${asset.assetCode}`, meta: { warrantyId: row.id }, ip });
  await syncAssetWarranty(db, actor, assetId);
  await refreshEvaluation(db, assetId);
  return row;
}

async function getWarranty(db: DbOrTx, actor: Actor, id: string) {
  if (!z.uuid().safeParse(id).success) throw notFound("Warranty not found");
  const [w] = await db.select().from(warranties).where(eq(warranties.id, id));
  if (!w) throw notFound("Warranty not found");
  const asset = await getAssetRow(db, actor, w.assetId);
  return { w, asset };
}

export async function updateWarranty(db: DbOrTx, actor: Actor, id: string, input: unknown, ip?: string | null) {
  assertCan(actor, "warranty:edit");
  const p = warrantySchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the warranty", zodFieldErrors(p.error));
  const { w, asset } = await getWarranty(db, actor, id);
  if (w.archivedAt) throw conflict("Archived warranties cannot be edited");
  const [after] = await db.update(warranties).set({ ...p.data, updatedAt: new Date() }).where(eq(warranties.id, id)).returning();
  const changes = diffRecords(w as unknown as Record<string, unknown>, after as unknown as Record<string, unknown>, ["updatedAt", "createdAt"]);
  await audit(db, actor, { action: "warranty.update", entityType: "asset", entityId: asset.id, summary: `Warranty from ${after.provider} on ${asset.assetCode} updated`, changes, meta: { warrantyId: id }, ip });
  await syncAssetWarranty(db, actor, asset.id);
  await refreshEvaluation(db, asset.id);
  return after;
}

export async function archiveWarranty(db: DbOrTx, actor: Actor, id: string, ip?: string | null) {
  assertCan(actor, "warranty:delete");
  const { w, asset } = await getWarranty(db, actor, id);
  if (w.archivedAt) throw conflict("Already archived");
  await db.update(warranties).set({ archivedAt: new Date(), updatedAt: new Date() }).where(eq(warranties.id, id));
  await audit(db, actor, { action: "warranty.archive", entityType: "asset", entityId: asset.id, summary: `Warranty from ${w.provider} on ${asset.assetCode} archived`, meta: { warrantyId: id }, ip });
  await syncAssetWarranty(db, actor, asset.id);
  await refreshEvaluation(db, asset.id);
}

export async function listWarranties(db: DbOrTx, actor: Actor, assetId: string) {
  assertCan(actor, "warranty:view");
  await getAssetRow(db, actor, assetId);
  const ws = await db.select().from(warranties).where(eq(warranties.assetId, assetId)).orderBy(desc(warranties.endDate));
  const claims = ws.length ? await db.select().from(warrantyClaims).where(inArray(warrantyClaims.warrantyId, ws.map((w) => w.id))).orderBy(desc(warrantyClaims.raisedOn)) : [];
  return ws.map((w) => ({ ...w, claims: claims.filter((c) => c.warrantyId === w.id) }));
}

const claimSchema = z.object({
  raisedOn: isoDate("Enter the date the claim was raised"),
  description: z.string().trim().min(5, "Describe the fault").max(4000),
  claimRef: optText(80),
});
const claimUpdateSchema = z.object({
  status: z.enum(keys(WARRANTY_CLAIM_STATUS)),
  outcome: optText(4000),
  closedOn: z
    .string()
    .trim()
    .nullish()
    .transform((v) => v || null),
});

export async function addClaim(db: DbOrTx, actor: Actor, warrantyId: string, input: unknown, ip?: string | null) {
  assertCan(actor, "warranty:create");
  const p = claimSchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the claim", zodFieldErrors(p.error));
  if (p.data.raisedOn > todayIso()) throw invalid("Date cannot be in the future", { raisedOn: ["Date cannot be in the future"] });
  const { w, asset } = await getWarranty(db, actor, warrantyId);
  if (p.data.raisedOn < w.startDate || p.data.raisedOn > w.endDate)
    throw invalid(`The claim date is outside the warranty (${formatDate(w.startDate)} to ${formatDate(w.endDate)})`, { raisedOn: ["Outside the warranty period"] });
  const [row] = await db.insert(warrantyClaims).values({ warrantyId, ...p.data, createdBy: actor.userId }).returning();
  await recordEvent(db, actor, { assetId: asset.id, eventType: "warranty_claim", eventDate: p.data.raisedOn, description: `Warranty claim raised with ${w.provider}: ${p.data.description}`, relatedReference: p.data.claimRef, details: { claimId: row.id } });
  await audit(db, actor, { action: "warranty_claim.create", entityType: "asset", entityId: asset.id, summary: `Warranty claim raised on ${asset.assetCode}`, meta: { claimId: row.id }, ip });
  return row;
}

export async function updateClaim(db: DbOrTx, actor: Actor, claimId: string, input: unknown, ip?: string | null) {
  assertCan(actor, "warranty:edit");
  const p = claimUpdateSchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the claim", zodFieldErrors(p.error));
  if (!z.uuid().safeParse(claimId).success) throw notFound("Claim not found");
  const [c] = await db.select().from(warrantyClaims).where(eq(warrantyClaims.id, claimId));
  if (!c) throw notFound("Claim not found");
  const { asset } = await getWarranty(db, actor, c.warrantyId);
  const closing = p.data.status === "closed" || p.data.status === "rejected";
  const closedOn = closing ? (p.data.closedOn ?? todayIso()) : null;
  if (closing && !p.data.outcome) throw invalid("Record the outcome", { outcome: ["Record the outcome before closing"] });
  const [after] = await db.update(warrantyClaims).set({ status: p.data.status, outcome: p.data.outcome, closedOn, updatedAt: new Date() }).where(eq(warrantyClaims.id, claimId)).returning();
  await audit(db, actor, {
    action: "warranty_claim.update",
    entityType: "asset",
    entityId: asset.id,
    summary: `Warranty claim on ${asset.assetCode}: ${WARRANTY_CLAIM_STATUS[p.data.status]}`,
    changes: diffRecords({ status: c.status, outcome: c.outcome, closedOn: c.closedOn }, { status: after.status, outcome: after.outcome, closedOn: after.closedOn }),
    ip,
  });
  return after;
}

/** Active warranties ending within `days` (and those ended in the last 30 days), in scope. */
export async function expiringWarranties(db: DbOrTx, actor: Actor, days = 90) {
  assertCan(actor, "warranty:view");
  const today = todayIso();
  const from = toIsoDate(new Date(Date.now() - 30 * 86_400_000));
  const until = toIsoDate(new Date(Date.now() + days * 86_400_000));
  const rows = await db
    .select({ w: warranties, assetCode: assets.assetCode, name: assets.name, locationPath: assets.locationPath, criticality: assets.criticality })
    .from(warranties)
    .innerJoin(assets, eq(assets.id, warranties.assetId))
    .where(
      and(
        eq(assets.orgId, actor.orgId),
        isNull(assets.archivedAt),
        isNull(warranties.archivedAt),
        scopeFilter(actor, assets.locationPath),
        gte(warranties.endDate, from),
        lte(warranties.endDate, until),
      ),
    )
    .orderBy(asc(warranties.endDate));
  const labels = await pathLabels(db, rows.map((r) => r.locationPath));
  return rows.map((r) => ({ ...r.w, assetCode: r.assetCode, name: r.name, criticality: r.criticality, locationLabel: labels.get(r.locationPath) ?? "", expired: r.w.endDate < today }));
}
