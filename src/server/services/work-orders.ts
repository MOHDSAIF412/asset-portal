import { and, asc, count, desc, eq, gte, ilike, inArray, isNull, lt, or, sql, sum, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { assets, contractors, documents, locationNodes, organizations, ppmSchedules, rolePermissions, userRoles, users, userScopes, workOrderUpdates, workOrders } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, assertCan, can, canSeePath, loadActor, scopeFilter } from "@/server/actor";
import { audit } from "@/server/audit";
import { conflict, forbidden, invalid, notFound } from "@/server/errors";
import { zodFieldErrors } from "@/server/validation/asset";
import { addDays, addFrequency, parseIsoDate, todayIso } from "@/lib/dates";
import {
  OPERATIONAL_STATUS,
  PLANNED_WORK_TYPES,
  PRIORITY_DUE_DAYS,
  REPAIR_WORK_TYPES,
  WORK_PRIORITY,
  WORK_STATUS,
  WORK_TYPE,
  keys,
  label,
  quantity,
  type LifecycleEventType,
  type WorkStatus,
  type WorkType,
} from "@/lib/domain";
import { EVENT_STATUSES, getAssetRow, recordEvent } from "./assets";
import { contractorCovers } from "./contractors";
import { pathLabels } from "./locations";
import { stockUsedOn } from "./stock-usage";
import { refreshEvaluation } from "./lifecycle";
import { notify, usersWhoCan } from "./notifications";

type WO = typeof workOrders.$inferSelect;
type AssetRow = typeof assets.$inferSelect;

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

export const DEFAULT_MAINTENANCE_SETTINGS = { selfVerify: false, ppmLeadDays: 7 };
export type MaintenanceSettings = typeof DEFAULT_MAINTENANCE_SETTINGS;

const settingsSchema = z.object({
  selfVerify: z.boolean(),
  ppmLeadDays: z.coerce.number({ error: "Enter a number of days" }).int("Whole days").min(0, "0 to 90 days").max(90, "0 to 90 days"),
});

export async function getMaintenanceSettings(db: DbOrTx, orgId: string): Promise<MaintenanceSettings> {
  const [o] = await db.select({ s: organizations.maintenanceSettings }).from(organizations).where(eq(organizations.id, orgId));
  const p = settingsSchema.partial().safeParse(o?.s ?? {});
  return { ...DEFAULT_MAINTENANCE_SETTINGS, ...(p.success ? p.data : {}) };
}

export async function saveMaintenanceSettings(db: DbOrTx, actor: Actor, input: unknown, ip?: string | null) {
  assertCan(actor, "settings:manage");
  const p = settingsSchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the settings", zodFieldErrors(p.error));
  const before = await getMaintenanceSettings(db, actor.orgId);
  await db.update(organizations).set({ maintenanceSettings: p.data, updatedAt: new Date() }).where(eq(organizations.id, actor.orgId));
  const changes = Object.fromEntries(
    (Object.keys(p.data) as (keyof MaintenanceSettings)[]).filter((k) => before[k] !== p.data[k]).map((k) => [k, { from: before[k], to: p.data[k] }]),
  );
  await audit(db, actor, { action: "settings.maintenance", entityType: "organization", entityId: actor.orgId, summary: "Changed maintenance settings", changes, ip });
  return p.data;
}

/* ------------------------------------------------------------------ */
/* Visibility                                                          */
/* ------------------------------------------------------------------ */

/** Contractor staff see only work given to their company or to them personally. */
export function restrictedFilter(actor: Actor): SQL | undefined {
  if (!actor.contractorId) return undefined;
  return or(eq(workOrders.contractorId, actor.contractorId), eq(workOrders.assigneeId, actor.userId));
}
const visibleTo = (actor: Actor, wo: Pick<WO, "contractorId" | "assigneeId">) =>
  !actor.contractorId || wo.contractorId === actor.contractorId || wo.assigneeId === actor.userId;

/** Loads a work order the actor may see: same organisation, asset in scope, and (for contractors) their own work. */
export async function loadWo(db: DbOrTx, actor: Actor, id: string, forUpdate = false) {
  assertCan(actor, "maintenance:view");
  if (!z.uuid().safeParse(id).success) throw notFound("Work order not found");
  const q = db.select().from(workOrders).where(and(eq(workOrders.id, id), eq(workOrders.orgId, actor.orgId)));
  const [wo] = forUpdate ? await q.for("update") : await q;
  if (!wo || !visibleTo(actor, wo)) throw notFound("Work order not found");
  const asset = await getAssetRow(db, actor, wo.assetId);
  return { wo, asset };
}

const ACTIVE: WorkStatus[] = ["open", "in_progress", "on_hold"];

/** What the actor may do next with this work order. The service functions enforce the same rules. */
export function allowedActions(actor: Actor, wo: Pick<WO, "status" | "completedBy" | "contractorId" | "assigneeId">, settings: MaintenanceSettings) {
  const edit = can(actor, "maintenance:edit") && visibleTo(actor, wo);
  const approve = can(actor, "maintenance:approve") && !actor.contractorId;
  const ownCompletion = wo.completedBy === actor.userId && !settings.selfVerify;
  return {
    assign: edit && ACTIVE.includes(wo.status),
    changeContractor: edit && !actor.contractorId && ACTIVE.includes(wo.status),
    start: edit && (wo.status === "open" || wo.status === "on_hold"),
    hold: edit && (wo.status === "open" || wo.status === "in_progress"),
    complete: edit && ACTIVE.includes(wo.status),
    verify: approve && wo.status === "completed" && !ownCompletion,
    verifyBlockedOwn: approve && wo.status === "completed" && ownCompletion,
    reject: approve && wo.status === "completed",
    cancel: edit && !actor.contractorId && ACTIVE.includes(wo.status),
    note: (can(actor, "maintenance:edit") || can(actor, "maintenance:create") || can(actor, "maintenance:approve")) && visibleTo(actor, wo),
    useParts: edit && can(actor, "stock:view") && ACTIVE.includes(wo.status),
    // Leftovers can come back until the job is closed, and also after a cancellation.
    returnParts: edit && can(actor, "stock:view") && wo.status !== "closed",
    upload: can(actor, "documents:create") && visibleTo(actor, wo),
  };
}

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);
const optUuid = z.uuid().nullish().or(z.literal("")).transform((v) => v || null);
const isoDate = (msg: string) => z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, msg).refine((v) => parseIsoDate(v) != null, msg);
const optDate = z
  .string()
  .trim()
  .nullish()
  .transform((v) => v || null)
  .refine((v) => v == null || parseIsoDate(v) != null, "Enter a valid date");
const optNum = (msg: string) =>
  z
    .union([z.literal(""), z.null(), z.undefined(), z.coerce.number({ error: msg }).min(0, "Can't be negative").max(1e10, "Too large")])
    .optional()
    .transform((v) => (v === "" || v == null ? null : v));
const statusAfter = z
  .enum(EVENT_STATUSES)
  .or(z.literal(""))
  .nullish()
  .transform((v) => v || null);

async function nextWoNumber(db: DbOrTx, orgId: string) {
  const [o] = await db
    .update(organizations)
    .set({ nextWoSeq: sql`${organizations.nextWoSeq} + 1` })
    .where(eq(organizations.id, orgId))
    .returning({ seq: organizations.nextWoSeq, prefix: organizations.woPrefix });
  return `${o.prefix}-${String(o.seq - 1).padStart(6, "0")}`;
}

export async function logUpdate(db: DbOrTx, actor: Actor | null, woId: string, kind: string, opts: { from?: WorkStatus | null; to?: WorkStatus | null; note?: string | null } = {}) {
  await db.insert(workOrderUpdates).values({ workOrderId: woId, kind, fromStatus: opts.from ?? null, toStatus: opts.to ?? null, note: opts.note ?? null, by: actor?.userId ?? null });
}

/** Sets the asset's operational status as a consequence of work, with an audit row. */
async function setAssetStatus(db: DbOrTx, actor: Actor | null, asset: AssetRow, to: (typeof EVENT_STATUSES)[number], wo: WO, ip?: string | null) {
  if (asset.operationalStatus === to) return;
  await db
    .update(assets)
    .set({ operationalStatus: to, version: asset.version + 1, updatedBy: actor?.userId ?? null, updatedAt: new Date() })
    .where(eq(assets.id, asset.id));
  await recordEvent(db, actor, {
    assetId: asset.id,
    eventType: "status_changed",
    description: `Operational status ${label(OPERATIONAL_STATUS, asset.operationalStatus)} → ${label(OPERATIONAL_STATUS, to)} (work order ${wo.woNumber})`,
    relatedReference: wo.woNumber,
    details: { field: "operationalStatus", from: asset.operationalStatus, to, workOrderId: wo.id },
  });
  await audit(db, actor, {
    action: "asset.update",
    entityType: "asset",
    entityId: asset.id,
    summary: `Operational status of ${asset.assetCode} set to ${label(OPERATIONAL_STATUS, to)} by work order ${wo.woNumber}`,
    changes: { operationalStatus: { from: asset.operationalStatus, to } },
    meta: { source: "work_order", workOrderId: wo.id },
    ip,
  });
}

/** Contractor must be active, in this organisation, and engaged on the asset's site. */
async function checkContractor(db: DbOrTx, actor: Actor, contractorId: string | null, asset: AssetRow) {
  if (!contractorId) return null;
  const [c] = await db.select().from(contractors).where(and(eq(contractors.id, contractorId), eq(contractors.orgId, actor.orgId)));
  if (!c) throw invalid("Unknown contractor", { contractorId: ["Choose a contractor from the list"] });
  if (!c.active) throw invalid(`${c.name} is inactive`, { contractorId: [`${c.name} is inactive`] });
  if (!(await contractorCovers(db, c.id, asset.locationPath))) throw invalid(`${c.name} is not engaged on this asset's site`, { contractorId: [`${c.name} is not engaged on this site`] });
  return c;
}

/** Assignee must be an active user who can work this order on this site. */
async function checkAssignee(db: DbOrTx, actor: Actor, assigneeId: string | null, asset: AssetRow, contractorId: string | null) {
  if (!assigneeId) return null;
  const a = await loadActor(db, assigneeId);
  if (!a || a.orgId !== actor.orgId) throw invalid("Unknown user", { assigneeId: ["Choose a person from the list"] });
  if (!a.permissions.has("maintenance:edit")) throw invalid(`${a.fullName} can't work on work orders`, { assigneeId: [`${a.fullName} has no permission to work on work orders`] });
  if (!canSeePath(a, asset.locationPath)) throw invalid(`${a.fullName} has no access to this site`, { assigneeId: [`${a.fullName} has no access to this site`] });
  if (a.contractorId && a.contractorId !== contractorId) throw invalid(`${a.fullName} works for another contractor`, { assigneeId: [`${a.fullName} works for a different contractor`] });
  return a;
}

async function contractorStaff(db: DbOrTx, contractorId: string | null) {
  if (!contractorId) return [];
  return (await db.select({ id: users.id }).from(users).where(and(eq(users.contractorId, contractorId), eq(users.status, "active")))).map((u) => u.id);
}

const woLink = (wo: Pick<WO, "id">) => `/work-orders/${wo.id}`;

/** Who to tell that new work is theirs. */
async function notifyAssignment(db: DbOrTx, orgId: string, wo: WO, asset: Pick<AssetRow, "assetCode" | "name">, except?: string) {
  const to = [wo.assigneeId, ...(wo.assigneeId ? [] : await contractorStaff(db, wo.contractorId))].filter((x) => x && x !== except);
  await notify(db, orgId, to, {
    kind: "wo_assigned",
    title: `${wo.woNumber} assigned: ${wo.title}`,
    body: `${asset.assetCode} ${asset.name} · ${WORK_PRIORITY[wo.priority]} priority${wo.dueBy ? ` · due ${wo.dueBy}` : ""}`,
    link: woLink(wo),
  });
}

/* ------------------------------------------------------------------ */
/* Raise                                                               */
/* ------------------------------------------------------------------ */

const raiseSchema = z.object({
  assetId: z.uuid({ error: "Choose the asset" }),
  workType: z.enum(keys(WORK_TYPE), { error: "Choose the type of work" }),
  priority: z.enum(keys(WORK_PRIORITY), { error: "Choose a priority" }),
  title: z.string().trim().min(3, "Describe the job in a few words").max(200),
  problem: optText(4000),
  reportedOn: isoDate("Enter the date it was reported"),
  reportedBy: optText(200),
  scheduledFor: optDate,
  dueBy: optDate,
  contractorId: optUuid,
  assigneeId: optUuid,
  setStatus: statusAfter,
});

/** Inserts a work order and everything that goes with it. Used by raise and by the PPM scheduler. */
export async function insertWorkOrder(
  db: DbOrTx,
  actor: Actor | null,
  orgId: string,
  asset: AssetRow,
  v: Omit<typeof workOrders.$inferInsert, "orgId" | "woNumber" | "assetId" | "currency">,
) {
  const woNumber = await nextWoNumber(db, orgId);
  const [cur] = await db.select({ c: organizations.defaultCurrency }).from(organizations).where(eq(organizations.id, orgId));
  const [wo] = await db.insert(workOrders).values({ ...v, orgId, woNumber, assetId: asset.id, currency: cur?.c ?? "AED" }).returning();
  await logUpdate(db, actor, wo.id, "created", { to: wo.status, note: v.ppmScheduleId ? "Raised by the PPM schedule" : null });
  return wo;
}

export async function raiseWorkOrder(db: DbOrTx, actor: Actor, input: unknown, ip?: string | null) {
  assertCan(actor, "maintenance:create");
  const p = raiseSchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the highlighted fields", zodFieldErrors(p.error));
  const d = p.data;
  const today = todayIso();
  if (d.reportedOn > today) throw invalid("Reported date can't be in the future", { reportedOn: ["Can't be in the future"] });
  if (d.dueBy && d.dueBy < d.reportedOn) throw invalid("Due date is before the reported date", { dueBy: ["Must be on or after the reported date"] });
  const asset = await getAssetRow(db, actor, d.assetId);
  if (asset.archivedAt) throw conflict("This asset is archived");
  if (["disposed", "decommissioned", "lost"].includes(asset.operationalStatus)) throw conflict(`This asset is ${label(OPERATIONAL_STATUS, asset.operationalStatus).toLowerCase()}`);
  if (asset.maintenanceClass === "non_maintainable" && (d.workType === "preventive" || d.workType === "planned"))
    throw invalid("Non-maintainable assets don't get planned maintenance", { workType: ["Not for a non-maintainable asset. Use reactive, corrective or inspection."] });
  if (actor.contractorId && d.contractorId !== actor.contractorId) throw forbidden("Contractor staff can only raise work for their own company");
  const c = await checkContractor(db, actor, d.contractorId, asset);
  await checkAssignee(db, actor, d.assigneeId, asset, d.contractorId);
  const wo = await insertWorkOrder(db, actor, actor.orgId, asset, {
    workType: d.workType,
    priority: d.priority,
    title: d.title,
    problem: d.problem,
    reportedOn: d.reportedOn,
    reportedBy: d.reportedBy,
    raisedBy: actor.userId,
    scheduledFor: d.scheduledFor,
    dueBy: d.dueBy ?? addDays(d.reportedOn, PRIORITY_DUE_DAYS[d.priority]),
    contractorId: c?.id ?? null,
    assigneeId: d.assigneeId,
  });
  if (d.workType === "breakdown" || d.workType === "emergency") {
    await recordEvent(db, actor, {
      assetId: asset.id,
      eventType: "breakdown_reported",
      eventDate: d.reportedOn,
      description: `${d.title}${d.problem ? `. ${d.problem}` : ""}`,
      relatedReference: wo.woNumber,
      details: { workOrderId: wo.id },
    });
  }
  if (d.setStatus) await setAssetStatus(db, actor, asset, d.setStatus, wo, ip);
  await audit(db, actor, { action: "work_order.create", entityType: "work_order", entityId: wo.id, summary: `Raised ${wo.woNumber} (${WORK_TYPE[wo.workType]}) on ${asset.assetCode}: ${wo.title}`, meta: { assetId: asset.id }, ip });
  await notifyAssignment(db, actor.orgId, wo, asset, actor.userId);
  await refreshEvaluation(db, asset.id);
  return wo;
}

/* ------------------------------------------------------------------ */
/* Work it                                                             */
/* ------------------------------------------------------------------ */

const assignSchema = z.object({ contractorId: optUuid, assigneeId: optUuid });

export async function assignWorkOrder(db: DbOrTx, actor: Actor, id: string, input: unknown, ip?: string | null) {
  assertCan(actor, "maintenance:edit");
  const p = assignSchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the assignment", zodFieldErrors(p.error));
  const { wo, asset } = await loadWo(db, actor, id, true);
  if (!ACTIVE.includes(wo.status)) throw conflict(`A ${WORK_STATUS[wo.status].toLowerCase()} work order can't be reassigned`);
  // Contractor staff may pass the job between colleagues but not to another company.
  const contractorId = actor.contractorId ? wo.contractorId : p.data.contractorId;
  const c = await checkContractor(db, actor, contractorId, asset);
  await checkAssignee(db, actor, p.data.assigneeId, asset, contractorId);
  if (contractorId === wo.contractorId && p.data.assigneeId === wo.assigneeId) return wo;
  const [row] = await db
    .update(workOrders)
    .set({ contractorId, assigneeId: p.data.assigneeId, version: wo.version + 1, updatedAt: new Date() })
    .where(eq(workOrders.id, id))
    .returning();
  const who = p.data.assigneeId ? (await db.select({ n: users.fullName }).from(users).where(eq(users.id, p.data.assigneeId)))[0]?.n : null;
  const note = [c ? `Contractor: ${c.name}` : "No contractor", who ? `Assignee: ${who}` : "No assignee"].join(" · ");
  await logUpdate(db, actor, id, "assigned", { note });
  await audit(db, actor, {
    action: "work_order.assign",
    entityType: "work_order",
    entityId: id,
    summary: `${wo.woNumber} assigned. ${note}`,
    changes: { contractorId: { from: wo.contractorId, to: contractorId }, assigneeId: { from: wo.assigneeId, to: p.data.assigneeId } },
    ip,
  });
  await notifyAssignment(db, actor.orgId, row, asset, actor.userId);
  return row;
}

async function transition(db: DbOrTx, actor: Actor, wo: WO, to: WorkStatus, set: Partial<typeof workOrders.$inferInsert>, note: string | null, ip?: string | null) {
  const [row] = await db
    .update(workOrders)
    .set({ ...set, status: to, version: wo.version + 1, updatedAt: new Date() })
    .where(eq(workOrders.id, wo.id))
    .returning();
  await logUpdate(db, actor, wo.id, "status", { from: wo.status, to, note });
  await audit(db, actor, {
    action: `work_order.${to}`,
    entityType: "work_order",
    entityId: wo.id,
    summary: `${wo.woNumber}: ${WORK_STATUS[wo.status]} → ${WORK_STATUS[to]}${note ? `. ${note}` : ""}`,
    changes: { status: { from: wo.status, to } },
    ip,
  });
  return row;
}

export async function startWorkOrder(db: DbOrTx, actor: Actor, id: string, input: { attendedOn?: string | null } = {}, ip?: string | null) {
  assertCan(actor, "maintenance:edit");
  const { wo } = await loadWo(db, actor, id, true);
  if (wo.status !== "open" && wo.status !== "on_hold") throw conflict(`Can't start a work order that is ${WORK_STATUS[wo.status].toLowerCase()}`);
  const attendedOn = input.attendedOn || wo.attendedOn || todayIso();
  if (!parseIsoDate(attendedOn) || attendedOn > todayIso()) throw invalid("Enter a valid attendance date", { attendedOn: ["Not in the future"] });
  if (attendedOn < wo.reportedOn) throw invalid("Attendance is before the reported date", { attendedOn: ["On or after the reported date"] });
  return transition(db, actor, wo, "in_progress", { attendedOn, holdReason: null, assigneeId: wo.assigneeId ?? (actor.permissions.has("maintenance:edit") ? actor.userId : null) }, wo.status === "on_hold" ? "Resumed" : "Work started", ip);
}

export async function holdWorkOrder(db: DbOrTx, actor: Actor, id: string, reason: string, ip?: string | null) {
  assertCan(actor, "maintenance:edit");
  const r = z.string().trim().min(5, "Say why, at least 5 characters").max(1000).safeParse(reason);
  if (!r.success) throw invalid("A reason is required", { reason: [r.error.issues[0].message] });
  const { wo } = await loadWo(db, actor, id, true);
  if (wo.status !== "open" && wo.status !== "in_progress") throw conflict(`Can't put a ${WORK_STATUS[wo.status].toLowerCase()} work order on hold`);
  return transition(db, actor, wo, "on_hold", { holdReason: r.data }, `On hold: ${r.data}`, ip);
}

const completeSchema = z
  .object({
    attendedOn: optDate,
    completedOn: isoDate("Enter the completion date"),
    technician: optText(200),
    workPerformed: z.string().trim().min(3, "Describe the work performed").max(8000),
    rootCause: optText(4000),
    actionTaken: optText(4000),
    recommendations: optText(4000),
    materials: optText(4000),
    partsReplaced: optText(4000),
    labourHours: optNum("Enter hours as a number"),
    labourCost: optNum("Enter an amount"),
    partsCost: optNum("Enter an amount"),
    contractorCost: optNum("Enter an amount"),
    downtimeHours: optNum("Enter hours as a number"),
    nextServiceOn: optDate,
    setStatus: statusAfter,
  })
  .superRefine((v, ctx) => {
    if (v.attendedOn && v.attendedOn > v.completedOn) ctx.addIssue({ code: "custom", path: ["attendedOn"], message: "Attendance must be on or before completion" });
    if (v.nextServiceOn && v.nextServiceOn <= v.completedOn) ctx.addIssue({ code: "custom", path: ["nextServiceOn"], message: "Must be after the completion date" });
  });

const needsRootCause = (t: WorkType) => t === "breakdown" || t === "emergency";

export async function completeWorkOrder(db: DbOrTx, actor: Actor, id: string, input: unknown, ip?: string | null) {
  assertCan(actor, "maintenance:edit");
  const p = completeSchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the highlighted fields", zodFieldErrors(p.error));
  const { setStatus, ...d } = p.data;
  const { wo, asset } = await loadWo(db, actor, id, true);
  if (!ACTIVE.includes(wo.status)) throw conflict(`This work order is already ${WORK_STATUS[wo.status].toLowerCase()}`);
  if (d.completedOn > todayIso()) throw invalid("Completion date can't be in the future", { completedOn: ["Can't be in the future"] });
  if (d.completedOn < wo.reportedOn) throw invalid("Completion is before the reported date", { completedOn: ["On or after the reported date"] });
  if (needsRootCause(wo.workType) && !d.rootCause) throw invalid("Record the root cause of the breakdown", { rootCause: ["Required for breakdowns and emergencies"] });
  const row = await transition(
    db,
    actor,
    wo,
    "completed",
    { ...d, attendedOn: d.attendedOn ?? wo.attendedOn ?? d.completedOn, completedBy: actor.userId, holdReason: null },
    "Completed, awaiting verification",
    ip,
  );
  if (setStatus) await setAssetStatus(db, actor, asset, setStatus, row, ip);
  const settings = await getMaintenanceSettings(db, actor.orgId);
  const verifiers = (await usersWhoCan(db, actor.orgId, "maintenance:approve", asset.locationPath)).filter((u) => settings.selfVerify || u !== actor.userId);
  await notify(db, actor.orgId, verifiers, {
    kind: "wo_verify",
    title: `${wo.woNumber} awaiting verification`,
    body: `${asset.assetCode} ${asset.name}: ${wo.title}. Completed by ${actor.fullName}.`,
    link: woLink(wo),
  });
  return row;
}

/** Lifecycle event written when a work order becomes part of the asset's permanent history. */
function historyEvent(wo: Pick<WO, "workType" | "ppmScheduleId">): LifecycleEventType {
  if (wo.ppmScheduleId || (PLANNED_WORK_TYPES as readonly string[]).includes(wo.workType)) return wo.workType === "inspection_visit" ? "note" : "ppm_completed";
  if (wo.workType === "component_replacement") return "component_replaced";
  if (wo.workType === "refurbishment") return "refurbished";
  return "repair_completed";
}

async function writeHistory(db: DbOrTx, actor: Actor, wo: WO) {
  const cost = wo.totalCost ? ` Cost ${wo.currency} ${wo.totalCost.toLocaleString("en-US", { minimumFractionDigits: 2 })}.` : "";
  const used = await stockUsedOn(db, [wo.id]);
  const parts = used.length ? ` Parts from stock: ${used.map((u) => `${quantity(u.used, u.unit)} ${u.name}`).join(", ")}.` : "";
  await recordEvent(db, actor, {
    assetId: wo.assetId,
    eventType: historyEvent(wo),
    eventDate: wo.completedOn!,
    description: `${WORK_TYPE[wo.workType]}: ${wo.title}. ${wo.workPerformed ?? ""}${parts}${cost}`.trim(),
    relatedReference: wo.externalRef ? `${wo.woNumber} / ${wo.externalRef}` : wo.woNumber,
    details: { workOrderId: wo.id, totalCost: wo.totalCost, downtimeHours: wo.downtimeHours },
  });
}

/** Moves a PPM schedule past the cycle this work order covered. */
async function advanceSchedule(db: DbOrTx, wo: WO, after: string) {
  if (!wo.ppmScheduleId || !wo.dueBy) return;
  const [s] = await db.select().from(ppmSchedules).where(eq(ppmSchedules.id, wo.ppmScheduleId)).for("update");
  if (!s || s.nextDueOn > wo.dueBy) return; // already moved on
  let next = addFrequency(wo.dueBy, s.frequency);
  for (let i = 0; next && next <= after && i < 1000; i++) next = addFrequency(next, s.frequency);
  if (next) await db.update(ppmSchedules).set({ nextDueOn: next, updatedAt: new Date() }).where(eq(ppmSchedules.id, s.id));
}

export async function verifyWorkOrder(db: DbOrTx, actor: Actor, id: string, notes: string | null, ip?: string | null) {
  assertCan(actor, "maintenance:approve");
  if (actor.contractorId) throw forbidden("Contractor staff can't verify work");
  const { wo, asset } = await loadWo(db, actor, id, true);
  if (wo.status !== "completed") throw conflict(`Only completed work can be verified; this one is ${WORK_STATUS[wo.status].toLowerCase()}`);
  const settings = await getMaintenanceSettings(db, actor.orgId);
  if (wo.completedBy === actor.userId && !settings.selfVerify) throw forbidden("You completed this work order, so someone else has to verify it");
  const n = z.string().trim().max(2000).nullish().parse(notes) || null;
  const row = await transition(db, actor, wo, "closed", { verifiedBy: actor.userId, verifiedAt: new Date(), verificationNotes: n }, n ? `Verified: ${n}` : "Verified and closed", ip);
  await writeHistory(db, actor, row);
  await advanceSchedule(db, row, row.completedOn!);
  await notify(db, actor.orgId, [wo.completedBy, wo.raisedBy].filter((u) => u !== actor.userId), {
    kind: "wo_closed",
    title: `${wo.woNumber} verified and closed`,
    body: `${asset.assetCode} ${asset.name}: ${wo.title}`,
    link: woLink(wo),
  });
  await refreshEvaluation(db, asset.id);
  return row;
}

export async function rejectWorkOrder(db: DbOrTx, actor: Actor, id: string, reason: string, ip?: string | null) {
  assertCan(actor, "maintenance:approve");
  if (actor.contractorId) throw forbidden("Contractor staff can't verify work");
  const r = z.string().trim().min(5, "Say what is missing, at least 5 characters").max(2000).safeParse(reason);
  if (!r.success) throw invalid("A reason is required", { reason: [r.error.issues[0].message] });
  const { wo, asset } = await loadWo(db, actor, id, true);
  if (wo.status !== "completed") throw conflict("Only completed work can be sent back");
  const row = await transition(db, actor, wo, "in_progress", { completedBy: null }, `Sent back: ${r.data}`, ip);
  await notify(db, actor.orgId, [wo.completedBy, wo.assigneeId], {
    kind: "wo_rejected",
    title: `${wo.woNumber} sent back`,
    body: `${asset.assetCode} ${asset.name}: ${r.data}`,
    link: woLink(wo),
  });
  return row;
}

export async function cancelWorkOrder(db: DbOrTx, actor: Actor, id: string, reason: string, ip?: string | null) {
  assertCan(actor, "maintenance:edit");
  if (actor.contractorId) throw forbidden("Ask the client to cancel this work order");
  const r = z.string().trim().min(5, "Say why, at least 5 characters").max(2000).safeParse(reason);
  if (!r.success) throw invalid("A reason is required", { reason: [r.error.issues[0].message] });
  const { wo } = await loadWo(db, actor, id, true);
  if (!ACTIVE.includes(wo.status)) throw conflict(`A ${WORK_STATUS[wo.status].toLowerCase()} work order can't be cancelled`);
  const row = await transition(db, actor, wo, "cancelled", { cancelledReason: r.data }, `Cancelled: ${r.data}`, ip);
  // A skipped PPM visit still moves the schedule on; compliance shows the gap.
  await advanceSchedule(db, row, todayIso());
  await notify(db, actor.orgId, [wo.assigneeId, ...(await contractorStaff(db, wo.contractorId))].filter((u) => u !== actor.userId), {
    kind: "wo_cancelled",
    title: `${wo.woNumber} cancelled`,
    body: r.data,
    link: woLink(wo),
  });
  return row;
}

/** Notes can be added at any stage. On closed work orders they are the documented correction trail. */
export async function addWorkOrderNote(db: DbOrTx, actor: Actor, id: string, note: string, ip?: string | null) {
  const n = z.string().trim().min(2, "Write a note").max(4000).safeParse(note);
  if (!n.success) throw invalid("Write a note", { note: [n.error.issues[0].message] });
  const { wo } = await loadWo(db, actor, id);
  const closed = wo.status === "closed" || wo.status === "cancelled";
  if (closed && !can(actor, "maintenance:approve")) throw forbidden("Only approvers can add corrections to a closed work order");
  if (!closed && !allowedActions(actor, wo, DEFAULT_MAINTENANCE_SETTINGS).note) throw forbidden();
  await logUpdate(db, actor, id, closed ? "correction" : "note", { note: n.data });
  await audit(db, actor, { action: closed ? "work_order.correction" : "work_order.note", entityType: "work_order", entityId: id, summary: `${closed ? "Correction" : "Note"} on ${wo.woNumber}: ${n.data.slice(0, 200)}`, ip });
}

/* ------------------------------------------------------------------ */
/* Past service records                                                */
/* ------------------------------------------------------------------ */

const historicalSchema = z
  .object({
    assetId: z.uuid({ error: "Choose the asset" }),
    workType: z.enum(keys(WORK_TYPE), { error: "Choose the type of work" }),
    title: z.string().trim().min(3, "Describe the job in a few words").max(200),
    externalRef: optText(60),
    reportedOn: optDate,
    completedOn: isoDate("Enter the completion date"),
    contractorId: optUuid,
    technician: optText(200),
    workPerformed: z.string().trim().min(3, "Describe the work performed").max(8000),
    rootCause: optText(4000),
    partsReplaced: optText(4000),
    materials: optText(4000),
    labourHours: optNum("Enter hours as a number"),
    labourCost: optNum("Enter an amount"),
    partsCost: optNum("Enter an amount"),
    contractorCost: optNum("Enter an amount"),
    downtimeHours: optNum("Enter hours as a number"),
  })
  .superRefine((v, ctx) => {
    if (v.reportedOn && v.reportedOn > v.completedOn) ctx.addIssue({ code: "custom", path: ["reportedOn"], message: "Must be on or before completion" });
  });

/**
 * A service record for work done before the portal (paper job cards, another CAFM). It goes straight into the
 * asset's history as a closed work order, marked historical, with the person who entered it on record.
 */
export async function recordPastService(db: DbOrTx, actor: Actor, input: unknown, ip?: string | null) {
  assertCan(actor, "service_records:create");
  const p = historicalSchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the highlighted fields", zodFieldErrors(p.error));
  const d = p.data;
  if (d.completedOn > todayIso()) throw invalid("Completion date can't be in the future", { completedOn: ["Can't be in the future"] });
  const asset = await getAssetRow(db, actor, d.assetId);
  if (asset.archivedAt) throw conflict("This asset is archived");
  if (d.contractorId) {
    const [c] = await db.select().from(contractors).where(and(eq(contractors.id, d.contractorId), eq(contractors.orgId, actor.orgId)));
    if (!c) throw invalid("Unknown contractor", { contractorId: ["Choose a contractor from the list"] });
  }
  const { reportedOn, ...rest } = d;
  const inserted = await insertWorkOrder(db, actor, actor.orgId, asset, {
    ...rest,
    priority: "medium",
    status: "completed",
    reportedOn: reportedOn ?? d.completedOn,
    attendedOn: d.completedOn,
    raisedBy: actor.userId,
    completedBy: actor.userId,
    isHistorical: true,
  });
  const wo = await transition(db, actor, inserted, "closed", { verifiedBy: actor.userId, verifiedAt: new Date(), verificationNotes: "Historical record entered after the fact" }, "Historical record", ip);
  await writeHistory(db, actor, wo);
  await audit(db, actor, { action: "service_record.create", entityType: "work_order", entityId: wo.id, summary: `Past service recorded on ${asset.assetCode}: ${wo.title} (${d.completedOn})`, meta: { assetId: asset.id, externalRef: d.externalRef }, ip });
  await refreshEvaluation(db, asset.id);
  return wo;
}

/* ------------------------------------------------------------------ */
/* Read                                                                */
/* ------------------------------------------------------------------ */

export const woListSchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(["active", "all", ...keys(WORK_STATUS)]).default("active"),
  workType: z.enum(keys(WORK_TYPE)).optional(),
  priority: z.enum(keys(WORK_PRIORITY)).optional(),
  contractorId: z.uuid().optional(),
  assetId: z.uuid().optional(),
  mine: z.enum(["1"]).optional(),
  overdue: z.enum(["1"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type WoListQuery = z.input<typeof woListSchema>;

export function parseWoQuery(params: Record<string, string | string[] | undefined>) {
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => typeof v === "string" && v !== ""));
  const p = woListSchema.safeParse(clean);
  return p.success ? p.data : woListSchema.parse({});
}

const assignee = alias(users, "assignee");

export async function listWorkOrders(db: DbOrTx, actor: Actor, input: WoListQuery = {}) {
  assertCan(actor, "maintenance:view");
  const q = woListSchema.parse(input);
  const today = todayIso();
  const where = and(
    eq(workOrders.orgId, actor.orgId),
    scopeFilter(actor, assets.locationPath),
    restrictedFilter(actor),
    q.status === "active" ? inArray(workOrders.status, ACTIVE) : q.status === "all" ? undefined : eq(workOrders.status, q.status),
    q.workType ? eq(workOrders.workType, q.workType) : undefined,
    q.priority ? eq(workOrders.priority, q.priority) : undefined,
    q.contractorId ? eq(workOrders.contractorId, q.contractorId) : undefined,
    q.assetId ? eq(workOrders.assetId, q.assetId) : undefined,
    q.mine ? eq(workOrders.assigneeId, actor.userId) : undefined,
    q.overdue ? and(inArray(workOrders.status, ACTIVE), lt(workOrders.dueBy, today)) : undefined,
    q.q
      ? or(ilike(workOrders.woNumber, `%${q.q}%`), ilike(workOrders.title, `%${q.q}%`), ilike(workOrders.externalRef, `%${q.q}%`), ilike(assets.assetCode, `%${q.q}%`), ilike(assets.name, `%${q.q}%`))
      : undefined,
  );
  const [{ total }] = await db.select({ total: count() }).from(workOrders).innerJoin(assets, eq(assets.id, workOrders.assetId)).where(where);
  const prio = sql`case ${workOrders.priority} when 'emergency' then 0 when 'high' then 1 when 'medium' then 2 else 3 end`;
  const rows = await db
    .select({
      wo: workOrders,
      assetCode: assets.assetCode,
      assetName: assets.name,
      locationPath: assets.locationPath,
      contractorName: contractors.name,
      assigneeName: assignee.fullName,
    })
    .from(workOrders)
    .innerJoin(assets, eq(assets.id, workOrders.assetId))
    .leftJoin(contractors, eq(contractors.id, workOrders.contractorId))
    .leftJoin(assignee, eq(assignee.id, workOrders.assigneeId))
    .where(where)
    .orderBy(...(q.status === "active" ? [prio, sql`${workOrders.dueBy} asc nulls last`] : [desc(sql`coalesce(${workOrders.completedOn}, ${workOrders.reportedOn})`)]), desc(workOrders.createdAt))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize);
  const labels = await pathLabels(db, rows.map((r) => r.locationPath));
  return {
    total,
    page: q.page,
    pageSize: q.pageSize,
    query: q,
    rows: rows.map(({ locationPath, ...r }) => ({
      ...r,
      locationLabel: labels.get(locationPath) ?? "",
      overdue: Boolean(r.wo.dueBy && r.wo.dueBy < today && ACTIVE.includes(r.wo.status)),
    })),
  };
}

const userName = alias(users, "u");

export async function getWorkOrder(db: DbOrTx, actor: Actor, id: string) {
  const { wo, asset } = await loadWo(db, actor, id);
  const ids = [wo.raisedBy, wo.assigneeId, wo.completedBy, wo.verifiedBy].filter(Boolean) as string[];
  const names = ids.length ? await db.select({ id: users.id, n: users.fullName }).from(users).where(inArray(users.id, ids)) : [];
  const nameOf = (x: string | null) => (x ? (names.find((n) => n.id === x)?.n ?? "Unknown user") : null);
  const [c] = wo.contractorId ? await db.select({ name: contractors.name, phone: contractors.phone }).from(contractors).where(eq(contractors.id, wo.contractorId)) : [];
  const updates = await db
    .select({ u: workOrderUpdates, by: userName.fullName })
    .from(workOrderUpdates)
    .leftJoin(userName, eq(userName.id, workOrderUpdates.by))
    .where(eq(workOrderUpdates.workOrderId, id))
    .orderBy(asc(workOrderUpdates.at));
  const docs = can(actor, "documents:view")
    ? await db.select().from(documents).where(and(eq(documents.workOrderId, id), isNull(documents.archivedAt))).orderBy(asc(documents.createdAt))
    : [];
  const [schedule] = wo.ppmScheduleId ? await db.select({ id: ppmSchedules.id, title: ppmSchedules.title, frequency: ppmSchedules.frequency, tasks: ppmSchedules.tasks }).from(ppmSchedules).where(eq(ppmSchedules.id, wo.ppmScheduleId)) : [];
  const labels = await pathLabels(db, [asset.locationPath]);
  const settings = await getMaintenanceSettings(db, actor.orgId);
  return {
    wo,
    asset: { id: asset.id, assetCode: asset.assetCode, name: asset.name, operationalStatus: asset.operationalStatus, criticality: asset.criticality, locationLabel: labels.get(asset.locationPath) ?? "", maintenanceClass: asset.maintenanceClass },
    contractor: c ?? null,
    names: { raisedBy: wo.raisedBy ? nameOf(wo.raisedBy) : "PPM scheduler", assignee: nameOf(wo.assigneeId), completedBy: nameOf(wo.completedBy), verifiedBy: nameOf(wo.verifiedBy) },
    updates: updates.map((x) => ({ ...x.u, byName: x.by ?? (x.u.by ? "Unknown user" : "System") })),
    parts: await stockUsedOn(db, [id]),
    documents: docs,
    schedule: schedule ?? null,
    actions: allowedActions(actor, wo, settings),
    overdue: Boolean(wo.dueBy && wo.dueBy < todayIso() && ACTIVE.includes(wo.status)),
  };
}

/** People who could be assigned this work order (for the assign picker). */
export async function assigneeOptions(db: DbOrTx, actor: Actor, assetId: string) {
  assertCan(actor, "maintenance:view");
  const asset = await getAssetRow(db, actor, assetId);
  const ids = await usersWhoCanIncludingContractors(db, actor.orgId, asset.locationPath);
  if (!ids.length) return [];
  const rows = await db
    .select({ id: users.id, fullName: users.fullName, contractorId: users.contractorId, contractorName: contractors.name })
    .from(users)
    .leftJoin(contractors, eq(contractors.id, users.contractorId))
    .where(and(inArray(users.id, ids), actor.contractorId ? eq(users.contractorId, actor.contractorId) : undefined))
    .orderBy(asc(users.fullName));
  return rows;
}

async function usersWhoCanIncludingContractors(db: DbOrTx, orgId: string, path: string) {
  // usersWhoCan leaves contractor staff out (they never approve); for assignment they count.
  const holders = await db
    .selectDistinct({ id: users.id, all: users.allLocations })
    .from(users)
    .innerJoin(userRoles, eq(userRoles.userId, users.id))
    .innerJoin(rolePermissions, and(eq(rolePermissions.roleId, userRoles.roleId), eq(rolePermissions.module, "maintenance"), eq(rolePermissions.action, "edit")))
    .where(and(eq(users.orgId, orgId), eq(users.status, "active")));
  const scoped = holders.filter((h) => !h.all).map((h) => h.id);
  const scopes = scoped.length
    ? await db.select({ userId: userScopes.userId, path: locationNodes.path }).from(userScopes).innerJoin(locationNodes, eq(locationNodes.id, userScopes.locationId)).where(inArray(userScopes.userId, scoped))
    : [];
  return holders.filter((h) => h.all || scopes.some((s) => s.userId === h.id && path.startsWith(s.path))).map((h) => h.id);
}

/** Maintenance figures for the dashboard and the asset page, in the actor's scope. */
export async function maintenanceStats(db: DbOrTx, actor: Actor, opts: { assetId?: string } = {}) {
  assertCan(actor, "maintenance:view");
  const today = todayIso();
  const yearAgo = addDays(today, -365)!;
  const base = and(eq(workOrders.orgId, actor.orgId), scopeFilter(actor, assets.locationPath), restrictedFilter(actor), opts.assetId ? eq(workOrders.assetId, opts.assetId) : undefined);
  const [r] = await db
    .select({
      open: sql<number>`count(*) filter (where ${workOrders.status} in ('open','in_progress','on_hold'))::int`,
      overdue: sql<number>`count(*) filter (where ${workOrders.status} in ('open','in_progress','on_hold') and ${workOrders.dueBy} < ${today})::int`,
      awaiting: sql<number>`count(*) filter (where ${workOrders.status} = 'completed')::int`,
      mine: sql<number>`count(*) filter (where ${workOrders.status} in ('open','in_progress','on_hold') and ${workOrders.assigneeId} = ${actor.userId})::int`,
      breakdowns12: sql<number>`count(*) filter (where ${workOrders.workType} in ('breakdown','emergency') and ${workOrders.reportedOn} >= ${yearAgo})::int`,
    })
    .from(workOrders)
    .innerJoin(assets, eq(assets.id, workOrders.assetId))
    .where(base);
  const [cost] = await db
    .select({ cost: sum(workOrders.totalCost).mapWith(Number), downtime: sum(workOrders.downtimeHours).mapWith(Number), closed: count() })
    .from(workOrders)
    .innerJoin(assets, eq(assets.id, workOrders.assetId))
    .where(and(base, eq(workOrders.status, "closed"), gte(workOrders.completedOn, yearAgo)));
  return { ...r, cost12: cost.cost ?? 0, downtime12: cost.downtime ?? 0, closed12: cost.closed };
}

/** Repair spend per asset for the lifecycle engine: verified repair-type work only. */
export async function repairCostsFor(db: DbOrTx, assetIds: string[]) {
  if (!assetIds.length) return [];
  return db
    .select({ assetId: workOrders.assetId, date: workOrders.completedOn, amount: workOrders.totalCost })
    .from(workOrders)
    .where(and(inArray(workOrders.assetId, assetIds), eq(workOrders.status, "closed"), inArray(workOrders.workType, [...REPAIR_WORK_TYPES])));
}

export const OPEN_STATUSES = ACTIVE;
