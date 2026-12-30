import { and, asc, desc, eq, ilike, inArray, isNull, isNotNull, ne, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { assetCategories, assetDisposals, assetEvaluations, assets, auditLogs, disciplines, lifecycleEvents, locationNodes, organizations, ppmSchedules, users, warranties } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, assertCan, assertPathInScope, scopeFilter } from "@/server/actor";
import { audit } from "@/server/audit";
import { conflict, invalid, notFound, forbidden } from "@/server/errors";
import { assetInputSchema, validateCustomFields, zodFieldErrors, type AssetInput } from "@/server/validation/asset";
import { resolveClassification } from "./categories";
import { nodeForAsset, pathLabels } from "./locations";
import { refreshEvaluation } from "./lifecycle";
import { diffRecords } from "@/lib/diff";
import { todayIso, assetAgeYears, expectedReplacementDate, ageStart, warrantyStatus } from "@/lib/dates";
import {
  CONDITION,
  CRITICALITY,
  LIFECYCLE_EVENT,
  LIFECYCLE_STAGE,
  MANUAL_EVENT_TYPES,
  OPERATIONAL_STATUS,
  OWNERSHIP,
  keys,
  label,
  type LifecycleEventType,
} from "@/lib/domain";

type AssetRow = typeof assets.$inferSelect;

/* ------------------------------------------------------------------ */
/* Validation shared by create, update and import                      */
/* ------------------------------------------------------------------ */

export type DuplicateMatch = { id: string; assetCode: string; name: string; reason: string };

/** Possible duplicates: same manufacturer + serial, same legacy ID, or same asset tag. */
export async function findDuplicates(
  db: DbOrTx,
  orgId: string,
  a: { manufacturer: string | null; serialNumber: string | null; legacyId: string | null; assetTag: string | null },
  excludeId?: string,
): Promise<DuplicateMatch[]> {
  const conds: SQL[] = [];
  if (a.serialNumber) {
    conds.push(
      a.manufacturer
        ? and(sql`lower(${assets.serialNumber}) = ${a.serialNumber.toLowerCase()}`, sql`lower(coalesce(${assets.manufacturer},'')) = ${a.manufacturer.toLowerCase()}`)!
        : sql`lower(${assets.serialNumber}) = ${a.serialNumber.toLowerCase()}`,
    );
  }
  if (a.legacyId) conds.push(sql`lower(${assets.legacyId}) = ${a.legacyId.toLowerCase()}`);
  if (a.assetTag) conds.push(sql`lower(${assets.assetTag}) = ${a.assetTag.toLowerCase()}`);
  if (!conds.length) return [];
  const rows = await db
    .select({ id: assets.id, assetCode: assets.assetCode, name: assets.name, serialNumber: assets.serialNumber, legacyId: assets.legacyId, assetTag: assets.assetTag })
    .from(assets)
    .where(and(eq(assets.orgId, orgId), isNull(assets.archivedAt), or(...conds), excludeId ? ne(assets.id, excludeId) : undefined))
    .limit(10);
  return rows.map((r) => {
    const reasons: string[] = [];
    if (a.serialNumber && r.serialNumber?.toLowerCase() === a.serialNumber.toLowerCase()) reasons.push("same serial number");
    if (a.legacyId && r.legacyId?.toLowerCase() === a.legacyId.toLowerCase()) reasons.push("same legacy ID");
    if (a.assetTag && r.assetTag?.toLowerCase() === a.assetTag.toLowerCase()) reasons.push("same asset tag");
    return { id: r.id, assetCode: r.assetCode, name: r.name, reason: reasons.join(", ") };
  });
}

/** Parse + business-validate an asset payload. Throws a 422 with field errors. */
export async function prepareAsset(db: DbOrTx, actor: Actor, raw: unknown, existingId?: string) {
  const parsed = assetInputSchema.safeParse(raw);
  if (!parsed.success) throw invalid("Please correct the highlighted fields", zodFieldErrors(parsed.error));
  const input = parsed.data;

  const location = await nodeForAsset(db, actor, input.locationId);
  const cls = await resolveClassification(db, actor.orgId, input);

  const cf = validateCustomFields(cls.fields, input.customFields ?? {});
  if (Object.keys(cf.errors).length)
    throw invalid("Please correct the technical fields", Object.fromEntries(Object.entries(cf.errors).map(([k, v]) => [`cf.${k}`, [v]])));

  if (input.disciplineId) {
    const [d] = await db.select({ id: disciplines.id }).from(disciplines).where(and(eq(disciplines.id, input.disciplineId), eq(disciplines.orgId, actor.orgId), eq(disciplines.active, true)));
    if (!d) throw invalid("Choose a valid discipline", { disciplineId: ["Choose a valid discipline"] });
  }

  if (input.parentAssetId) {
    if (input.parentAssetId === existingId) throw invalid("An asset cannot be its own parent", { parentAssetId: ["An asset cannot be its own parent"] });
    const [p] = await db.select().from(assets).where(and(eq(assets.id, input.parentAssetId), eq(assets.orgId, actor.orgId)));
    if (!p || p.archivedAt) throw invalid("Parent asset not found", { parentAssetId: ["Parent asset not found or archived"] });
    assertPathInScope(actor, p.locationPath);
    if (existingId) {
      // Walk up from the proposed parent; if we meet this asset, the change would create a loop.
      let cursor: string | null = p.parentAssetId;
      for (let i = 0; cursor && i < 50; i++) {
        if (cursor === existingId) throw invalid("That parent would create a loop", { parentAssetId: ["That parent is a child of this asset"] });
        const [next] = await db.select({ parent: assets.parentAssetId }).from(assets).where(eq(assets.id, cursor));
        cursor = next?.parent ?? null;
      }
    }
  }

  const values = {
    ...input,
    customFields: cf.values,
    disciplineId: input.disciplineId ?? cls.defaultDiscipline,
    usefulLifeYears: input.usefulLifeYears ?? cls.defaultLife,
    locationPath: location.path,
  };
  return { values, location, cls };
}

/* ------------------------------------------------------------------ */
/* Create                                                              */
/* ------------------------------------------------------------------ */

async function nextAssetCode(db: DbOrTx, orgId: string) {
  // Row-level lock on the organisation row makes the sequence safe under concurrency.
  const [o] = await db
    .update(organizations)
    .set({ nextAssetSeq: sql`${organizations.nextAssetSeq} + 1` })
    .where(eq(organizations.id, orgId))
    .returning({ seq: organizations.nextAssetSeq, prefix: organizations.assetCodePrefix });
  return `${o.prefix}-${String(o.seq - 1).padStart(6, "0")}`;
}

export async function recordEvent(
  db: DbOrTx,
  actor: Actor | null,
  e: { assetId: string; eventType: LifecycleEventType; description: string; eventDate?: string; details?: Record<string, unknown>; relatedReference?: string | null; approvalRequired?: boolean },
) {
  const [row] = await db
    .insert(lifecycleEvents)
    .values({
      assetId: e.assetId,
      eventType: e.eventType,
      eventDate: e.eventDate ?? todayIso(),
      description: e.description,
      details: e.details ?? null,
      recordedBy: actor?.userId ?? null,
      relatedReference: e.relatedReference ?? null,
      approvalRequired: e.approvalRequired ?? false,
    })
    .returning();
  return row;
}

export async function createAsset(
  db: DbOrTx,
  actor: Actor,
  raw: unknown,
  opts: { allowDuplicates?: boolean; source?: string; ip?: string | null } = {},
) {
  assertCan(actor, "assets:create");
  const { values } = await prepareAsset(db, actor, raw);
  const dups = await findDuplicates(db, actor.orgId, values);
  if (dups.length && !opts.allowDuplicates) {
    throw conflict(`Possible duplicate of ${dups.map((d) => `${d.assetCode} (${d.reason})`).join("; ")}`);
  }
  const assetCode = await nextAssetCode(db, actor.orgId);
  const [row] = await db
    .insert(assets)
    .values({ ...values, orgId: actor.orgId, assetCode, qrRef: values.qrRef ?? assetCode, createdBy: actor.userId, updatedBy: actor.userId })
    .returning();
  await recordEvent(db, actor, {
    assetId: row.id,
    eventType: "created",
    description: `Asset registered${opts.source ? ` via ${opts.source}` : ""}`,
    details: { operationalStatus: row.operationalStatus, lifecycleStage: row.lifecycleStage, condition: row.condition, locationId: row.locationId },
  });
  await audit(db, actor, {
    action: "asset.create",
    entityType: "asset",
    entityId: row.id,
    summary: `Created ${assetCode} – ${row.name}`,
    meta: { source: opts.source ?? "form", duplicatesAcknowledged: dups.length ? dups.map((d) => d.assetCode) : undefined },
    ip: opts.ip,
  });
  await refreshEvaluation(db, row.id);
  return row;
}

/* ------------------------------------------------------------------ */
/* Update                                                              */
/* ------------------------------------------------------------------ */

const STATUS_FIELDS = [
  ["operationalStatus", "Operational status", OPERATIONAL_STATUS],
  ["lifecycleStage", "Lifecycle stage", LIFECYCLE_STAGE],
  ["condition", "Condition", CONDITION],
  ["criticality", "Criticality", CRITICALITY],
] as const;

export async function updateAsset(
  db: DbOrTx,
  actor: Actor,
  id: string,
  raw: unknown,
  opts: { expectedVersion?: number; allowDuplicates?: boolean; source?: string; ip?: string | null } = {},
) {
  assertCan(actor, "assets:edit");
  const before = await getAssetRow(db, actor, id);
  if (before.archivedAt) throw conflict("Archived assets cannot be edited. Restore it first.");
  if (opts.expectedVersion != null && opts.expectedVersion !== before.version)
    throw conflict("Someone else changed this asset since you opened it. Reload to see their changes, then edit again.");

  const { values } = await prepareAsset(db, actor, raw, id);
  // Once warranty records exist, the asset's warranty dates follow them (Warranty tab), not the form.
  const [{ wn }] = await db.select({ wn: sql<number>`count(*)::int` }).from(warranties).where(and(eq(warranties.assetId, id), isNull(warranties.archivedAt)));
  if (wn > 0) {
    values.warrantyStartDate = before.warrantyStartDate;
    values.warrantyExpiryDate = before.warrantyExpiryDate;
  }
  if (values.maintenanceClass === "non_maintainable" && before.maintenanceClass === "maintainable") {
    const [{ sn }] = await db.select({ sn: sql<number>`count(*)::int` }).from(ppmSchedules).where(and(eq(ppmSchedules.assetId, id), isNull(ppmSchedules.archivedAt), eq(ppmSchedules.active, true)));
    if (sn > 0) throw invalid(`This asset has ${sn} active PPM schedule(s). Pause or archive them on the Maintenance tab before making it non-maintainable.`, { maintenanceClass: ["Has active PPM schedules"] });
  }
  const becomesDisposed = (values.operationalStatus === "disposed" && before.operationalStatus !== "disposed") || (values.lifecycleStage === "disposed" && before.lifecycleStage !== "disposed");
  if (becomesDisposed) throw invalid("Assets are disposed through an approved disposal. Use Request disposal on the asset's Finance tab.", { operationalStatus: ["Use the disposal workflow"] });
  if (before.operationalStatus === "disposed" && before.lifecycleStage === "disposed" && (values.operationalStatus !== "disposed" || values.lifecycleStage !== "disposed")) {
    const [{ dn }] = await db.select({ dn: sql<number>`count(*)::int` }).from(assetDisposals).where(and(eq(assetDisposals.assetId, id), eq(assetDisposals.status, "completed")));
    if (dn > 0) throw invalid("This asset has been disposed; its status can no longer change.", { operationalStatus: ["Disposed"] });
  }
  const dups = await findDuplicates(db, actor.orgId, values, id);
  const dupFieldsChanged =
    values.serialNumber !== before.serialNumber || values.legacyId !== before.legacyId || values.assetTag !== before.assetTag || values.manufacturer !== before.manufacturer;
  if (dups.length && dupFieldsChanged && !opts.allowDuplicates)
    throw conflict(`Possible duplicate of ${dups.map((d) => `${d.assetCode} (${d.reason})`).join("; ")}`);

  const [after] = await db
    .update(assets)
    .set({ ...values, qrRef: values.qrRef ?? before.qrRef, updatedBy: actor.userId, updatedAt: new Date(), version: before.version + 1 })
    .where(and(eq(assets.id, id), eq(assets.version, before.version)))
    .returning();
  if (!after) throw conflict("Someone else changed this asset at the same moment. Reload and try again.");

  const changes = diffRecords(before as unknown as Record<string, unknown>, after as unknown as Record<string, unknown>, [
    "updatedAt",
    "createdAt",
    "version",
    "updatedBy",
    "locationPath",
  ]);
  if (!Object.keys(changes).length) return after;
  await refreshEvaluation(db, id);

  // Lifecycle timeline entries for the changes that matter historically.
  if (before.locationId !== after.locationId) {
    const labels = await pathLabels(db, [before.locationPath, after.locationPath]);
    await recordEvent(db, actor, {
      assetId: id,
      eventType: "location_changed",
      description: `Moved from ${labels.get(before.locationPath)} to ${labels.get(after.locationPath)}`,
      details: { fromLocationId: before.locationId, toLocationId: after.locationId },
    });
  }
  if (before.ownership !== after.ownership) {
    await recordEvent(db, actor, {
      assetId: id,
      eventType: "ownership_changed",
      description: `Ownership changed from ${label(OWNERSHIP, before.ownership)} to ${label(OWNERSHIP, after.ownership)}`,
      details: { from: before.ownership, to: after.ownership },
    });
  }
  for (const [field, name, labels] of STATUS_FIELDS) {
    if (before[field] !== after[field]) {
      let eventType: LifecycleEventType = "status_changed";
      if (field === "operationalStatus" && after.operationalStatus === "disposed") eventType = "disposed";
      if (field === "operationalStatus" && after.operationalStatus === "decommissioned") eventType = "permanently_decommissioned";
      if (field === "condition") eventType = "condition_assessed";
      await recordEvent(db, actor, {
        assetId: id,
        eventType,
        eventDate:
          eventType === "disposed" ? (after.disposalDate ?? undefined) : eventType === "permanently_decommissioned" ? (after.decommissioningDate ?? undefined) : undefined,
        description: `${name} changed from ${label(labels, before[field])} to ${label(labels, after[field])}`,
        details: { field, from: before[field], to: after[field] },
      });
    }
  }
  await audit(db, actor, {
    action: "asset.update",
    entityType: "asset",
    entityId: id,
    summary: `Updated ${after.assetCode}`,
    changes,
    meta: { source: opts.source ?? "form" },
    ip: opts.ip,
  });
  return after;
}

/* ------------------------------------------------------------------ */
/* Archive / restore (no hard deletes)                                 */
/* ------------------------------------------------------------------ */

export async function archiveAsset(db: DbOrTx, actor: Actor, id: string, reason: string, ip?: string | null) {
  assertCan(actor, "assets:delete");
  const r = z.string().trim().min(5, "Give a reason of at least 5 characters").max(500).safeParse(reason);
  if (!r.success) throw invalid("A reason is required", { reason: [r.error.issues[0].message] });
  const before = await getAssetRow(db, actor, id);
  if (before.archivedAt) throw conflict("Asset is already archived");
  const [{ kids }] = await db
    .select({ kids: sql<number>`count(*)::int` })
    .from(assets)
    .where(and(eq(assets.parentAssetId, id), isNull(assets.archivedAt)));
  if (kids > 0) throw conflict(`This asset has ${kids} active child asset(s). Re-parent or archive them first.`);
  const [after] = await db
    .update(assets)
    .set({ archivedAt: new Date(), archivedReason: r.data, updatedBy: actor.userId, updatedAt: new Date(), version: before.version + 1 })
    .where(eq(assets.id, id))
    .returning();
  await recordEvent(db, actor, { assetId: id, eventType: "archived", description: `Record archived: ${r.data}` });
  await audit(db, actor, { action: "asset.archive", entityType: "asset", entityId: id, summary: `Archived ${before.assetCode}: ${r.data}`, ip });
  await refreshEvaluation(db, id);
  return after;
}

export async function restoreAsset(db: DbOrTx, actor: Actor, id: string, ip?: string | null) {
  assertCan(actor, "assets:delete");
  const before = await getAssetRow(db, actor, id);
  if (!before.archivedAt) throw conflict("Asset is not archived");
  const [after] = await db
    .update(assets)
    .set({ archivedAt: null, archivedReason: null, updatedBy: actor.userId, updatedAt: new Date(), version: before.version + 1 })
    .where(eq(assets.id, id))
    .returning();
  await recordEvent(db, actor, { assetId: id, eventType: "restored", description: "Record restored from archive" });
  await audit(db, actor, { action: "asset.restore", entityType: "asset", entityId: id, summary: `Restored ${before.assetCode}`, ip });
  await refreshEvaluation(db, id);
  return after;
}

/* ------------------------------------------------------------------ */
/* Lifecycle events recorded by users                                  */
/* ------------------------------------------------------------------ */

const NEEDS_APPROVAL: LifecycleEventType[] = ["permanently_decommissioned", "replaced", "disposed"];

/** Statuses an ordinary event may set; decommissioning and disposal go through their own approved flow. */
export const EVENT_STATUSES = ["in_service", "standby", "under_repair", "out_of_service"] as const;

const eventSchema = z.object({
  eventType: z.enum(MANUAL_EVENT_TYPES, { error: "Choose an event type" }),
  eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the event date"),
  description: z.string().trim().min(3, "Describe what happened").max(4000),
  relatedReference: z.string().trim().max(120).nullish().transform((v) => v || null),
  /** Optional: the operational status the asset is in after this event (e.g. breakdown → out of service). */
  setStatus: z
    .enum(EVENT_STATUSES)
    .or(z.literal(""))
    .nullish()
    .transform((v) => v || null),
});

export async function addLifecycleEvent(db: DbOrTx, actor: Actor, assetId: string, input: unknown, ip?: string | null) {
  assertCan(actor, "lifecycle:create");
  const parsed = eventSchema.safeParse(input);
  if (!parsed.success) throw invalid("Please correct the event", zodFieldErrors(parsed.error));
  const e = parsed.data;
  if (e.eventDate > todayIso()) throw invalid("Event date cannot be in the future", { eventDate: ["Event date cannot be in the future"] });
  const asset = await getAssetRow(db, actor, assetId);
  if (asset.archivedAt) throw conflict("Cannot add events to an archived asset");
  const { setStatus, ...ev } = e;
  const statusChange = setStatus && setStatus !== asset.operationalStatus ? { from: asset.operationalStatus, to: setStatus } : null;
  const row = await recordEvent(db, actor, {
    assetId,
    ...ev,
    details: statusChange ? { field: "operationalStatus", ...statusChange } : undefined,
    approvalRequired: NEEDS_APPROVAL.includes(e.eventType),
  });
  if (statusChange) {
    // Recorded on the event itself, so no separate "status changed" entry; the asset row and audit still move.
    await db
      .update(assets)
      .set({ operationalStatus: statusChange.to, version: asset.version + 1, updatedBy: actor.userId, updatedAt: new Date() })
      .where(eq(assets.id, assetId));
    await audit(db, actor, {
      action: "asset.update",
      entityType: "asset",
      entityId: assetId,
      summary: `Operational status of ${asset.assetCode} set to ${label(OPERATIONAL_STATUS, statusChange.to)} with "${LIFECYCLE_EVENT[e.eventType]}"`,
      changes: { operationalStatus: statusChange },
      meta: { source: "lifecycle_event", eventId: row.id },
      ip,
    });
  }
  await audit(db, actor, {
    action: "lifecycle_event.create",
    entityType: "asset",
    entityId: assetId,
    summary: `${LIFECYCLE_EVENT[e.eventType]} recorded on ${asset.assetCode}`,
    meta: { eventId: row.id },
    ip,
  });
  await refreshEvaluation(db, assetId);
  return row;
}

export async function approveLifecycleEvent(db: DbOrTx, actor: Actor, eventId: string, ip?: string | null) {
  assertCan(actor, "lifecycle:approve");
  const [ev] = await db.select().from(lifecycleEvents).where(eq(lifecycleEvents.id, eventId));
  if (!ev) throw notFound("Event not found");
  const asset = await getAssetRow(db, actor, ev.assetId);
  if (!ev.approvalRequired) throw conflict("This event does not need approval");
  if (ev.approvedAt) throw conflict("Already approved");
  if (ev.recordedBy === actor.userId) throw forbidden("You cannot approve an event you recorded");
  const [row] = await db.update(lifecycleEvents).set({ approvedBy: actor.userId, approvedAt: new Date() }).where(eq(lifecycleEvents.id, eventId)).returning();
  await audit(db, actor, { action: "lifecycle_event.approve", entityType: "asset", entityId: asset.id, summary: `Approved "${LIFECYCLE_EVENT[ev.eventType]}" on ${asset.assetCode}`, meta: { eventId }, ip });
  return row;
}

/* ------------------------------------------------------------------ */
/* Read                                                                */
/* ------------------------------------------------------------------ */

export async function getAssetRow(db: DbOrTx, actor: Actor, id: string): Promise<AssetRow> {
  if (!z.uuid().safeParse(id).success) throw notFound("Asset not found");
  const [row] = await db.select().from(assets).where(and(eq(assets.id, id), eq(assets.orgId, actor.orgId)));
  if (!row) throw notFound("Asset not found");
  assertPathInScope(actor, row.locationPath);
  return row;
}

export const SORTABLE = {
  assetCode: assets.assetCode,
  name: assets.name,
  category: assetCategories.name,
  operationalStatus: assets.operationalStatus,
  condition: assets.condition,
  criticality: assets.criticality,
  lifecycleStage: assets.lifecycleStage,
  updatedAt: assets.updatedAt,
  health: assetEvaluations.health,
  risk: assetEvaluations.risk,
  replacementYear: assetEvaluations.replacementYear,
} as const;
export const RECOMMENDATIONS = ["replace", "plan", "overhaul", "monitor", "maintain", "retired"] as const;

export const listQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  locationId: z.uuid().optional(),
  categoryId: z.uuid().optional(),
  maintenanceClass: z.enum(["maintainable", "non_maintainable"]).optional(),
  operationalStatus: z.enum(keys(OPERATIONAL_STATUS)).optional(),
  condition: z.enum(keys(CONDITION)).optional(),
  criticality: z.enum(keys(CRITICALITY)).optional(),
  lifecycleStage: z.enum(keys(LIFECYCLE_STAGE)).optional(),
  criticalEquipment: z.enum(["yes"]).optional(),
  warranty: z.enum(["expired", "expiring"]).optional(),
  missing: z.enum(["dates", "life", "serial", "manufacturer"]).optional(),
  recommendation: z.enum(RECOMMENDATIONS).optional(),
  stage: z.string().max(30).optional(),
  replacementYear: z.coerce.number().int().min(2000).max(2200).optional(),
  archived: z.enum(["exclude", "include", "only"]).default("exclude"),
  sort: z.enum(Object.keys(SORTABLE) as [keyof typeof SORTABLE]).default("assetCode"),
  dir: z.enum(["asc", "desc"]).default("asc"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type ListQuery = z.input<typeof listQuerySchema>;

/** Parse URLSearchParams-ish input, ignoring empty values. */
export function parseListQuery(params: Record<string, string | string[] | undefined>) {
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => typeof v === "string" && v !== ""));
  const r = listQuerySchema.safeParse(clean);
  return r.success ? r.data : listQuerySchema.parse({});
}

export async function listConditions(db: DbOrTx, actor: Actor, q: z.output<typeof listQuerySchema>) {
  const conds: (SQL | undefined)[] = [eq(assets.orgId, actor.orgId), scopeFilter(actor, assets.locationPath)];
  if (q.archived === "exclude") conds.push(isNull(assets.archivedAt));
  if (q.archived === "only") conds.push(isNotNull(assets.archivedAt));
  if (q.q) {
    const like = `%${q.q.replace(/[%_\\]/g, (m) => "\\" + m)}%`;
    conds.push(
      or(
        ilike(assets.assetCode, like),
        ilike(assets.name, like),
        ilike(assets.serialNumber, like),
        ilike(assets.assetTag, like),
        ilike(assets.qrRef, like),
        ilike(assets.legacyId, like),
        ilike(assets.manufacturer, like),
        ilike(assets.modelNumber, like),
      ),
    );
  }
  if (q.locationId) {
    const [n] = await db.select({ path: locationNodes.path }).from(locationNodes).where(and(eq(locationNodes.id, q.locationId), eq(locationNodes.orgId, actor.orgId)));
    conds.push(n ? sql`${assets.locationPath} like ${n.path + "%"}` : sql`false`);
  }
  if (q.categoryId) conds.push(or(eq(assets.categoryId, q.categoryId), eq(assets.subcategoryId, q.categoryId), eq(assets.typeId, q.categoryId)));
  if (q.maintenanceClass) conds.push(eq(assets.maintenanceClass, q.maintenanceClass));
  if (q.operationalStatus) conds.push(eq(assets.operationalStatus, q.operationalStatus));
  if (q.condition) conds.push(eq(assets.condition, q.condition));
  if (q.criticality) conds.push(eq(assets.criticality, q.criticality));
  if (q.lifecycleStage) conds.push(eq(assets.lifecycleStage, q.lifecycleStage));
  if (q.criticalEquipment) conds.push(eq(assets.isCriticalEquipment, true));
  if (q.warranty === "expired") conds.push(sql`${assets.warrantyExpiryDate} < current_date`);
  if (q.warranty === "expiring") conds.push(sql`${assets.warrantyExpiryDate} between current_date and current_date + 90`);
  if (q.missing === "dates") conds.push(sql`coalesce(${assets.commissioningDate}, ${assets.inServiceDate}, ${assets.installationDate}, ${assets.acquisitionDate}) is null`);
  if (q.missing === "life") conds.push(isNull(assets.usefulLifeYears));
  if (q.missing === "serial") conds.push(and(eq(assets.maintenanceClass, "maintainable"), isNull(assets.serialNumber))!);
  if (q.missing === "manufacturer") conds.push(isNull(assets.manufacturer));
  if (q.recommendation) conds.push(eq(assetEvaluations.recommendation, q.recommendation));
  if (q.stage) conds.push(eq(assetEvaluations.stage, q.stage));
  if (q.replacementYear) conds.push(eq(assetEvaluations.replacementYear, q.replacementYear));
  return and(...conds);
}

const subcat = alias(assetCategories, "subcat");
const typ = alias(assetCategories, "typ");

export async function listAssets(db: DbOrTx, actor: Actor, input: ListQuery = {}) {
  assertCan(actor, "assets:view");
  const q = listQuerySchema.parse(input);
  const where = await listConditions(db, actor, q);
  // Unscored assets (health null) go last either way.
  const order = q.dir === "asc" ? sql`${SORTABLE[q.sort]} asc nulls last` : sql`${SORTABLE[q.sort]} desc nulls last`;
  const [{ total }] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(assets)
    .innerJoin(assetCategories, eq(assetCategories.id, assets.categoryId))
    .leftJoin(assetEvaluations, eq(assetEvaluations.assetId, assets.id))
    .where(where);
  const rows = await db
    .select({
      a: assets,
      categoryName: assetCategories.name,
      subcategoryName: subcat.name,
      typeName: typ.name,
      locationName: locationNodes.name,
      health: assetEvaluations.health,
      recommendation: assetEvaluations.recommendation,
    })
    .from(assets)
    .innerJoin(assetCategories, eq(assetCategories.id, assets.categoryId))
    .leftJoin(subcat, eq(subcat.id, assets.subcategoryId))
    .leftJoin(typ, eq(typ.id, assets.typeId))
    .innerJoin(locationNodes, eq(locationNodes.id, assets.locationId))
    .leftJoin(assetEvaluations, eq(assetEvaluations.assetId, assets.id))
    .where(where)
    .orderBy(order, asc(assets.assetCode))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize);
  const labels = await pathLabels(db, rows.map((r) => r.a.locationPath));
  return {
    total,
    page: q.page,
    pageSize: q.pageSize,
    query: q,
    rows: rows.map((r) => ({
      ...r.a,
      categoryName: r.categoryName,
      subcategoryName: r.subcategoryName,
      typeName: r.typeName,
      locationName: r.locationName,
      locationLabel: labels.get(r.a.locationPath) ?? "",
      ageYears: assetAgeYears(r.a),
      health: r.health,
      recommendation: r.recommendation,
    })),
  };
}

/** All matching rows (no paging) for export. Hard cap to protect the server. */
export async function listAssetsForExport(db: DbOrTx, actor: Actor, input: ListQuery = {}) {
  assertCan(actor, "assets:view");
  if (!actor.permissions.has("assets:export") && !actor.permissions.has("import_export:export")) throw forbidden("You don't have export permission");
  const q = listQuerySchema.parse({ ...input, page: 1, pageSize: 1 });
  const where = await listConditions(db, actor, q);
  const rows = await db
    .select({
      a: assets,
      cat: assetCategories.code,
      sub: subcat.code,
      typ: typ.code,
      disc: disciplines.code,
      parentCode: sql<string | null>`(select p.asset_code from assets p where p.id = ${assets.parentAssetId})`,
      health: assetEvaluations.health,
      recommendation: assetEvaluations.recommendation,
      replacementYear: assetEvaluations.replacementYear,
    })
    .from(assets)
    .innerJoin(assetCategories, eq(assetCategories.id, assets.categoryId))
    .leftJoin(subcat, eq(subcat.id, assets.subcategoryId))
    .leftJoin(typ, eq(typ.id, assets.typeId))
    .leftJoin(disciplines, eq(disciplines.id, assets.disciplineId))
    .leftJoin(assetEvaluations, eq(assetEvaluations.assetId, assets.id))
    .where(where)
    .orderBy(asc(assets.assetCode))
    .limit(50001);
  if (rows.length > 50000) throw invalid("More than 50,000 assets match. Narrow the filters and export in parts.");
  return rows;
}

export async function getAssetProfile(db: DbOrTx, actor: Actor, id: string) {
  assertCan(actor, "assets:view");
  const a = await getAssetRow(db, actor, id);
  const catIds = [a.categoryId, a.subcategoryId, a.typeId].filter(Boolean) as string[];
  const [cats, disc, parent, children, events, labels, history, creator, updater] = await Promise.all([
    db.select().from(assetCategories).where(inArray(assetCategories.id, catIds)),
    a.disciplineId ? db.select().from(disciplines).where(eq(disciplines.id, a.disciplineId)) : Promise.resolve([]),
    a.parentAssetId
      ? db.select({ id: assets.id, assetCode: assets.assetCode, name: assets.name, locationPath: assets.locationPath }).from(assets).where(eq(assets.id, a.parentAssetId))
      : Promise.resolve([]),
    db
      .select({ id: assets.id, assetCode: assets.assetCode, name: assets.name, operationalStatus: assets.operationalStatus, locationPath: assets.locationPath, archivedAt: assets.archivedAt })
      .from(assets)
      .where(eq(assets.parentAssetId, a.id))
      .orderBy(asc(assets.assetCode)),
    db
      .select({ e: lifecycleEvents, recordedByName: users.fullName })
      .from(lifecycleEvents)
      .leftJoin(users, eq(users.id, lifecycleEvents.recordedBy))
      .where(eq(lifecycleEvents.assetId, a.id))
      .orderBy(desc(lifecycleEvents.eventDate), desc(lifecycleEvents.createdAt)),
    pathLabels(db, [a.locationPath]),
    actor.permissions.has("audit:view") || actor.permissions.has("assets:view")
      ? db
          .select({ l: auditLogs, actorName: users.fullName })
          .from(auditLogs)
          .leftJoin(users, eq(users.id, auditLogs.actorId))
          .where(and(eq(auditLogs.entityType, "asset"), eq(auditLogs.entityId, a.id)))
          .orderBy(desc(auditLogs.createdAt))
          .limit(200)
      : Promise.resolve([]),
    a.createdBy ? db.select({ n: users.fullName }).from(users).where(eq(users.id, a.createdBy)) : Promise.resolve([]),
    a.updatedBy ? db.select({ n: users.fullName }).from(users).where(eq(users.id, a.updatedBy)) : Promise.resolve([]),
  ]);
  const approverIds = events.map((e) => e.e.approvedBy).filter(Boolean) as string[];
  const approvers = approverIds.length ? await db.select({ id: users.id, n: users.fullName }).from(users).where(inArray(users.id, approverIds)) : [];
  const fieldDefs = catIds.length ? await (await import("./categories")).resolveClassification(db, actor.orgId, { categoryId: a.categoryId, subcategoryId: a.subcategoryId, typeId: a.typeId }).then((c) => c.fields).catch(() => []) : [];
  const by = new Map(cats.map((c) => [c.id, c]));
  const start = ageStart(a);
  return {
    asset: a,
    category: by.get(a.categoryId) ?? null,
    subcategory: a.subcategoryId ? (by.get(a.subcategoryId) ?? null) : null,
    type: a.typeId ? (by.get(a.typeId) ?? null) : null,
    discipline: disc[0] ?? null,
    parent: parent[0] ?? null,
    children: children.filter((c) => !c.archivedAt || actor.permissions.has("assets:delete")),
    locationLabel: labels.get(a.locationPath) ?? "",
    fieldDefs,
    derived: {
      ageYears: assetAgeYears(a),
      ageBasis: start?.basis ?? null,
      replacement: expectedReplacementDate(a),
      warranty: warrantyStatus(a.warrantyStartDate, a.warrantyExpiryDate),
    },
    events: events.map((e) => ({ ...e.e, recordedByName: e.recordedByName, approvedByName: approvers.find((x) => x.id === e.e.approvedBy)?.n ?? null })),
    history: history.map((h) => ({ ...h.l, actorName: h.actorName })),
    createdByName: creator[0]?.n ?? null,
    updatedByName: updater[0]?.n ?? null,
  };
}

/** Assets the actor could pick as a parent (search by code or name). */
export async function searchAssetsBrief(db: DbOrTx, actor: Actor, term: string, limit = 20) {
  assertCan(actor, "assets:view");
  const like = `%${term.replace(/[%_\\]/g, (m) => "\\" + m)}%`;
  return db
    .select({ id: assets.id, assetCode: assets.assetCode, name: assets.name })
    .from(assets)
    .where(and(eq(assets.orgId, actor.orgId), isNull(assets.archivedAt), scopeFilter(actor, assets.locationPath), or(ilike(assets.assetCode, like), ilike(assets.name, like))))
    .orderBy(asc(assets.assetCode))
    .limit(limit);
}

export type { AssetInput };
