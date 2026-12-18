import { and, asc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { assets, contractors, organizations, ppmSchedules, users, workOrders } from "@/db/schema";
import type { DbOrTx } from "@/server/db";
import { type Actor, assertCan, scopeFilter } from "@/server/actor";
import { audit } from "@/server/audit";
import { conflict, invalid, notFound } from "@/server/errors";
import { zodFieldErrors } from "@/server/validation/asset";
import { diffRecords } from "@/lib/diff";
import { addDays, parseIsoDate, todayIso } from "@/lib/dates";
import { MAINTENANCE_FREQUENCY, PLANNED_WORK_TYPES, WORK_TYPE } from "@/lib/domain";
import { getAssetRow } from "./assets";
import { contractorCovers } from "./contractors";
import { pathLabels } from "./locations";
import { notify } from "./notifications";
import { getMaintenanceSettings, insertWorkOrder, OPEN_STATUSES } from "./work-orders";

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);
const optUuid = z.uuid().nullish().or(z.literal("")).transform((v) => v || null);

const scheduleSchema = z.object({
  title: z.string().trim().min(3, "Name the maintenance, e.g. Quarterly AHU service").max(200),
  workType: z.enum(PLANNED_WORK_TYPES, { error: "Choose the type of work" }),
  frequency: z.enum(MAINTENANCE_FREQUENCY, { error: "Choose how often" }),
  nextDueOn: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the next due date")
    .refine((v) => parseIsoDate(v) != null, "Enter the next due date"),
  leadDays: z.coerce.number({ error: "Enter days" }).int("Whole days").min(0, "0 to 90 days").max(90, "0 to 90 days"),
  contractorId: optUuid,
  assigneeId: optUuid,
  tasks: optText(8000),
  estimatedHours: z
    .union([z.literal(""), z.null(), z.undefined(), z.coerce.number({ error: "Enter hours" }).min(0).max(10000)])
    .optional()
    .transform((v) => (v === "" || v == null ? null : v)),
});

async function checkRefs(db: DbOrTx, actor: Actor, d: z.infer<typeof scheduleSchema>, asset: typeof assets.$inferSelect) {
  if (d.contractorId) {
    const [c] = await db.select().from(contractors).where(and(eq(contractors.id, d.contractorId), eq(contractors.orgId, actor.orgId)));
    if (!c || !c.active) throw invalid("Choose an active contractor", { contractorId: ["Choose an active contractor"] });
    if (!(await contractorCovers(db, c.id, asset.locationPath))) throw invalid(`${c.name} is not engaged on this site`, { contractorId: [`${c.name} is not engaged on this site`] });
  }
  if (d.assigneeId) {
    const [u] = await db.select().from(users).where(and(eq(users.id, d.assigneeId), eq(users.orgId, actor.orgId), eq(users.status, "active")));
    if (!u) throw invalid("Choose an active user", { assigneeId: ["Choose an active user"] });
  }
}

async function loadSchedule(db: DbOrTx, actor: Actor, id: string) {
  if (!z.uuid().safeParse(id).success) throw notFound("Schedule not found");
  const [s] = await db.select().from(ppmSchedules).where(and(eq(ppmSchedules.id, id), eq(ppmSchedules.orgId, actor.orgId))).for("update");
  if (!s) throw notFound("Schedule not found");
  if (actor.contractorId && s.contractorId !== actor.contractorId) throw notFound("Schedule not found");
  const asset = await getAssetRow(db, actor, s.assetId);
  return { s, asset };
}

/**
 * A PPM schedule raises a work order before each due date. Only maintainable assets can have one
 * (also enforced by a database trigger); adding one marks the asset as needing PPM.
 */
export async function createSchedule(db: DbOrTx, actor: Actor, assetId: string, input: unknown, ip?: string | null) {
  assertCan(actor, "ppm:create");
  const p = scheduleSchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the highlighted fields", zodFieldErrors(p.error));
  const asset = await getAssetRow(db, actor, assetId);
  if (asset.archivedAt) throw conflict("This asset is archived");
  if (asset.maintenanceClass !== "maintainable")
    throw invalid("PPM schedules are only for maintainable assets. Change the asset's maintenance class first if it really needs planned maintenance.");
  await checkRefs(db, actor, p.data, asset);
  const [row] = await db.insert(ppmSchedules).values({ ...p.data, orgId: actor.orgId, assetId, createdBy: actor.userId }).returning();
  if (!asset.ppmRequired || !asset.maintenanceFrequency || asset.maintenanceStrategy === "none" || asset.maintenanceStrategy === "run_to_failure") {
    const set = {
      ppmRequired: true,
      maintenanceFrequency: asset.maintenanceFrequency ?? p.data.frequency,
      maintenanceStrategy: asset.maintenanceStrategy === "none" || asset.maintenanceStrategy === "run_to_failure" ? ("ppm" as const) : asset.maintenanceStrategy,
    };
    await db.update(assets).set({ ...set, version: asset.version + 1, updatedBy: actor.userId, updatedAt: new Date() }).where(eq(assets.id, assetId));
    await audit(db, actor, {
      action: "asset.update",
      entityType: "asset",
      entityId: assetId,
      summary: `${asset.assetCode} set to PPM required by a new schedule`,
      changes: diffRecords({ ppmRequired: asset.ppmRequired, maintenanceFrequency: asset.maintenanceFrequency, maintenanceStrategy: asset.maintenanceStrategy }, set),
      meta: { source: "ppm_schedule", scheduleId: row.id },
      ip,
    });
  }
  await audit(db, actor, { action: "ppm_schedule.create", entityType: "asset", entityId: assetId, summary: `PPM schedule "${row.title}" (${row.frequency}) on ${asset.assetCode}, next due ${row.nextDueOn}`, meta: { scheduleId: row.id }, ip });
  await generateForSchedules(db, actor.orgId, [row.id], todayIso());
  return row;
}

export async function updateSchedule(db: DbOrTx, actor: Actor, id: string, input: unknown, ip?: string | null) {
  assertCan(actor, "ppm:edit");
  const p = scheduleSchema.safeParse(input);
  if (!p.success) throw invalid("Please correct the highlighted fields", zodFieldErrors(p.error));
  const { s, asset } = await loadSchedule(db, actor, id);
  if (s.archivedAt) throw conflict("This schedule is archived");
  await checkRefs(db, actor, p.data, asset);
  const [row] = await db.update(ppmSchedules).set({ ...p.data, updatedAt: new Date() }).where(eq(ppmSchedules.id, id)).returning();
  await audit(db, actor, {
    action: "ppm_schedule.update",
    entityType: "asset",
    entityId: asset.id,
    summary: `Updated PPM schedule "${row.title}" on ${asset.assetCode}`,
    changes: diffRecords(s as Record<string, unknown>, row as Record<string, unknown>, ["updatedAt"]),
    meta: { scheduleId: id },
    ip,
  });
  await generateForSchedules(db, actor.orgId, [id], todayIso());
  return row;
}

export async function setScheduleActive(db: DbOrTx, actor: Actor, id: string, active: boolean, reason: string | null, ip?: string | null) {
  assertCan(actor, "ppm:edit");
  const { s, asset } = await loadSchedule(db, actor, id);
  if (s.archivedAt) throw conflict("This schedule is archived");
  if (!active) {
    const r = z.string().trim().min(5, "Say why, at least 5 characters").max(500).safeParse(reason ?? "");
    if (!r.success) throw invalid("A reason is required", { reason: [r.error.issues[0].message] });
    reason = r.data;
  }
  if (active && asset.maintenanceClass !== "maintainable") throw conflict("The asset is no longer maintainable");
  await db.update(ppmSchedules).set({ active, pausedReason: active ? null : reason, updatedAt: new Date() }).where(eq(ppmSchedules.id, id));
  await audit(db, actor, { action: active ? "ppm_schedule.resume" : "ppm_schedule.pause", entityType: "asset", entityId: asset.id, summary: `${active ? "Resumed" : "Paused"} PPM schedule "${s.title}" on ${asset.assetCode}${reason ? `: ${reason}` : ""}`, meta: { scheduleId: id }, ip });
  if (active) await generateForSchedules(db, actor.orgId, [id], todayIso());
}

export async function archiveSchedule(db: DbOrTx, actor: Actor, id: string, reason: string, ip?: string | null) {
  assertCan(actor, "ppm:edit");
  const r = z.string().trim().min(5, "Say why, at least 5 characters").max(500).safeParse(reason);
  if (!r.success) throw invalid("A reason is required", { reason: [r.error.issues[0].message] });
  const { s, asset } = await loadSchedule(db, actor, id);
  if (s.archivedAt) throw conflict("Already archived");
  await db.update(ppmSchedules).set({ archivedAt: new Date(), archivedBy: actor.userId, active: false, pausedReason: r.data, updatedAt: new Date() }).where(eq(ppmSchedules.id, id));
  await audit(db, actor, { action: "ppm_schedule.archive", entityType: "asset", entityId: asset.id, summary: `Archived PPM schedule "${s.title}" on ${asset.assetCode}: ${r.data}`, meta: { scheduleId: id }, ip });
}

/**
 * Raises the work order for each schedule whose lead window has opened. Idempotent: one work order per
 * schedule and due date (unique index). A schedule far in the past gets one work order, not a backlog.
 */
export async function generateForSchedules(db: DbOrTx, orgId: string, ids: string[] | null, today: string) {
  const due = await db
    .select({ s: ppmSchedules, a: assets })
    .from(ppmSchedules)
    .innerJoin(assets, eq(assets.id, ppmSchedules.assetId))
    .where(
      and(
        eq(ppmSchedules.orgId, orgId),
        ids ? inArray(ppmSchedules.id, ids) : undefined,
        eq(ppmSchedules.active, true),
        isNull(ppmSchedules.archivedAt),
        isNull(assets.archivedAt),
        eq(assets.maintenanceClass, "maintainable"),
        sql`${assets.operationalStatus} not in ('disposed','decommissioned','lost')`,
        lte(sql`${ppmSchedules.nextDueOn} - ${ppmSchedules.leadDays}`, sql`${today}::date`),
      ),
    );
  let created = 0;
  for (const { s, a } of due) {
    const [exists] = await db.select({ id: workOrders.id }).from(workOrders).where(and(eq(workOrders.ppmScheduleId, s.id), eq(workOrders.dueBy, s.nextDueOn)));
    if (exists) continue;
    const wo = await insertWorkOrder(db, null, orgId, a, {
      workType: s.workType,
      priority: a.criticality === "critical" ? "high" : "medium",
      title: s.title,
      problem: s.tasks,
      reportedOn: s.nextDueOn < today ? s.nextDueOn : today,
      raisedBy: null,
      scheduledFor: s.nextDueOn,
      dueBy: s.nextDueOn,
      ppmScheduleId: s.id,
      contractorId: s.contractorId,
      assigneeId: s.assigneeId,
    });
    created++;
    const staff = s.assigneeId ? [] : s.contractorId ? (await db.select({ id: users.id }).from(users).where(and(eq(users.contractorId, s.contractorId), eq(users.status, "active")))).map((u) => u.id) : [];
    await notify(db, orgId, [s.assigneeId, ...staff], {
      kind: "wo_assigned",
      title: `${wo.woNumber} PPM due ${s.nextDueOn}: ${s.title}`,
      body: `${a.assetCode} ${a.name}`,
      link: `/work-orders/${wo.id}`,
    });
  }
  return created;
}

/**
 * Generates due PPM once a day per organisation, the first time anyone opens a maintenance page.
 * The row lock stops two requests generating at once. `npm run jobs:ppm` does the same from cron.
 */
export async function ensurePpmGenerated(db: DbOrTx, orgId: string, today = todayIso()) {
  const [o] = await db.select({ d: organizations.ppmGeneratedOn }).from(organizations).where(eq(organizations.id, orgId));
  if (o?.d && o.d >= today) return 0;
  const [locked] = await db.select({ d: organizations.ppmGeneratedOn }).from(organizations).where(eq(organizations.id, orgId)).for("update");
  if (locked?.d && locked.d >= today) return 0;
  const n = await generateForSchedules(db, orgId, null, today);
  await db.update(organizations).set({ ppmGeneratedOn: today }).where(eq(organizations.id, orgId));
  return n;
}

export const scheduleListSchema = z.object({
  due: z.enum(["overdue", "30", "90", "all", "paused"]).default("90"),
  assetId: z.uuid().optional(),
  q: z.string().trim().max(100).optional(),
});

export async function listSchedules(db: DbOrTx, actor: Actor, input: z.input<typeof scheduleListSchema> = {}) {
  assertCan(actor, "ppm:view");
  const q = scheduleListSchema.safeParse(input).data ?? scheduleListSchema.parse({});
  const today = todayIso();
  const until = q.due === "30" ? addDays(today, 30) : q.due === "90" ? addDays(today, 90) : q.due === "overdue" ? addDays(today, -1) : null;
  const rows = await db
    .select({ s: ppmSchedules, assetCode: assets.assetCode, assetName: assets.name, locationPath: assets.locationPath, criticality: assets.criticality, contractorName: contractors.name })
    .from(ppmSchedules)
    .innerJoin(assets, eq(assets.id, ppmSchedules.assetId))
    .leftJoin(contractors, eq(contractors.id, ppmSchedules.contractorId))
    .where(
      and(
        eq(ppmSchedules.orgId, actor.orgId),
        scopeFilter(actor, assets.locationPath),
        actor.contractorId ? eq(ppmSchedules.contractorId, actor.contractorId) : undefined,
        isNull(ppmSchedules.archivedAt),
        isNull(assets.archivedAt),
        q.due === "paused" ? eq(ppmSchedules.active, false) : q.assetId ? undefined : eq(ppmSchedules.active, true),
        until && q.due !== "paused" ? lte(ppmSchedules.nextDueOn, until) : undefined,
        q.assetId ? eq(ppmSchedules.assetId, q.assetId) : undefined,
        q.q ? sql`(${assets.assetCode} ilike ${"%" + q.q + "%"} or ${assets.name} ilike ${"%" + q.q + "%"} or ${ppmSchedules.title} ilike ${"%" + q.q + "%"})` : undefined,
      ),
    )
    .orderBy(asc(ppmSchedules.nextDueOn));
  // The open work order for each schedule, if any.
  const ids = rows.map((r) => r.s.id);
  const open = ids.length
    ? await db
        .select({ scheduleId: workOrders.ppmScheduleId, id: workOrders.id, woNumber: workOrders.woNumber, status: workOrders.status, dueBy: workOrders.dueBy })
        .from(workOrders)
        .where(and(inArray(workOrders.ppmScheduleId, ids), inArray(workOrders.status, [...OPEN_STATUSES, "completed"])))
    : [];
  const labels = await pathLabels(db, rows.map((r) => r.locationPath));
  return rows.map(({ locationPath, ...r }) => ({
    ...r,
    locationLabel: labels.get(locationPath) ?? "",
    overdue: r.s.active && r.s.nextDueOn < today,
    openWorkOrder: open.find((o) => o.scheduleId === r.s.id) ?? null,
  }));
}

export async function scheduleDefaults(db: DbOrTx, actor: Actor) {
  const s = await getMaintenanceSettings(db, actor.orgId);
  return { leadDays: s.ppmLeadDays };
}

/** PPM compliance in scope: verified PPM work orders closed on time vs. all due in the window. */
export async function ppmStats(db: DbOrTx, actor: Actor) {
  assertCan(actor, "ppm:view");
  const today = todayIso();
  const in30 = addDays(today, 30)!;
  const yearAgo = addDays(today, -365)!;
  const [r] = await db
    .select({
      active: sql<number>`count(*) filter (where ${ppmSchedules.active})::int`,
      overdue: sql<number>`count(*) filter (where ${ppmSchedules.active} and ${ppmSchedules.nextDueOn} < ${today})::int`,
      due30: sql<number>`count(*) filter (where ${ppmSchedules.active} and ${ppmSchedules.nextDueOn} between ${today} and ${in30})::int`,
    })
    .from(ppmSchedules)
    .innerJoin(assets, eq(assets.id, ppmSchedules.assetId))
    .where(and(eq(ppmSchedules.orgId, actor.orgId), isNull(ppmSchedules.archivedAt), isNull(assets.archivedAt), scopeFilter(actor, assets.locationPath), actor.contractorId ? eq(ppmSchedules.contractorId, actor.contractorId) : undefined));
  const [c] = await db
    .select({
      due: sql<number>`count(*)::int`,
      onTime: sql<number>`count(*) filter (where ${workOrders.status} = 'closed' and ${workOrders.completedOn} <= ${workOrders.dueBy})::int`,
      done: sql<number>`count(*) filter (where ${workOrders.status} = 'closed')::int`,
    })
    .from(workOrders)
    .innerJoin(assets, eq(assets.id, workOrders.assetId))
    .where(
      and(
        eq(workOrders.orgId, actor.orgId),
        sql`${workOrders.ppmScheduleId} is not null`,
        sql`${workOrders.dueBy} between ${yearAgo} and ${today}`,
        scopeFilter(actor, assets.locationPath),
        actor.contractorId ? eq(workOrders.contractorId, actor.contractorId) : undefined,
      ),
    );
  return { ...r, due12: c.due, done12: c.done, onTime12: c.onTime, compliance: c.due ? c.done / c.due : null, onTimeRate: c.due ? c.onTime / c.due : null };
}

export const PPM_WORK_TYPE_OPTIONS = PLANNED_WORK_TYPES.map((t) => [t, WORK_TYPE[t]] as [string, string]);
