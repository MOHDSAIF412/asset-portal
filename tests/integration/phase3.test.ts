import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, closeDb } from "@/server/db";
import { assets, lifecycleEvents, organizations, ppmSchedules, rolePermissions, roles, users, workOrders } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { createAsset, updateAsset } from "@/server/services/assets";
import { saveContractor, setContractorActive, contractorCovers } from "@/server/services/contractors";
import {
  raiseWorkOrder,
  assignWorkOrder,
  startWorkOrder,
  holdWorkOrder,
  completeWorkOrder,
  verifyWorkOrder,
  rejectWorkOrder,
  cancelWorkOrder,
  addWorkOrderNote,
  listWorkOrders,
  getWorkOrder,
  recordPastService,
  saveMaintenanceSettings,
  maintenanceStats,
} from "@/server/services/work-orders";
import { createSchedule, ensurePpmGenerated, generateForSchedules, listSchedules, setScheduleActive, ppmStats } from "@/server/services/ppm";
import { listNotifications, markRead, unreadCount } from "@/server/services/notifications";
import { approvalInbox } from "@/server/services/approvals";
import { getEvaluation } from "@/server/services/lifecycle";
import { inviteUser } from "@/server/services/users";
import { ensureOrganization } from "@/server/bootstrap";
import { toAppError } from "@/server/errors";
import { addDays, addMonths, todayIso } from "@/lib/dates";
import { resetDatabase, makeUser, actorFor, buildFixture, baseAsset } from "./helpers";

let orgId: string;
let admin: Actor;
let fm: Actor; // facilities manager, site A only
let fmB: Actor; // facilities manager, site B only
let tech: Actor; // technician, site A
let f: Awaited<ReturnType<typeof buildFixture>>;
let coolCo: { id: string };
let sparkCo: { id: string };
let ctrA: Actor; // contractor staff of CoolCo
let ctrB: Actor; // contractor staff of SparkCo

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    const a = toAppError(e);
    return a.code === "internal" ? (e as Error).message : a.code;
  }
};
const today = todayIso();
const asset = (extra: Record<string, unknown> = {}) => createAsset(db, admin, baseAsset(f, { customFields: {}, ...extra }));
const raise = (a: Actor, assetId: string, extra: Record<string, unknown> = {}) =>
  raiseWorkOrder(db, a, { assetId, workType: "reactive", priority: "medium", title: "Noisy fan", reportedOn: today, ...extra });
const finish = (a: Actor, id: string, extra: Record<string, unknown> = {}) => completeWorkOrder(db, a, id, { completedOn: today, workPerformed: "Replaced fan bearing", ...extra });
/** The database's own error message (drizzle wraps it). */
const dbError = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    const err = e as Error & { cause?: Error };
    return err.cause?.message ?? err.message;
  }
};

async function contractorUser(contractorId: string, scopes: string[]) {
  const u = await makeUser(orgId, "contractor", { scopes });
  await db.update(users).set({ contractorId }).where(eq(users.id, u.id));
  return actorFor(u.id);
}

beforeAll(async () => {
  const org = await resetDatabase();
  orgId = org.id;
  admin = await actorFor((await makeUser(orgId, "super_admin", { allLocations: true })).id);
  f = await buildFixture(orgId, admin);
  fm = await actorFor((await makeUser(orgId, "facilities_manager", { scopes: [f.siteA.id] })).id);
  fmB = await actorFor((await makeUser(orgId, "facilities_manager", { scopes: [f.siteB.id] })).id);
  tech = await actorFor((await makeUser(orgId, "technician", { scopes: [f.siteA.id] })).id);
  coolCo = await saveContractor(db, admin, null, { code: "COOL", name: "CoolCo HVAC LLC", locationIds: [f.siteA.id] });
  sparkCo = await saveContractor(db, admin, null, { code: "SPARK", name: "Spark Electrical", locationIds: [] });
  ctrA = await contractorUser(coolCo.id, [f.siteA.id]);
  ctrB = await contractorUser(sparkCo.id, [f.siteA.id, f.siteB.id]);
});
afterAll(async () => {
  await closeDb();
});

describe("A21 contractors and service providers", () => {
  it("codes are unique, sites limit where a contractor can be used", async () => {
    expect(await code(saveContractor(db, admin, null, { code: "cool", name: "Duplicate" }))).toBe("conflict");
    expect(await code(saveContractor(db, fm, null, { code: "X1", name: "Not allowed" }))).toBe("forbidden");
    const roomB = await asset({ name: "Site B pump", locationId: f.roomB.id });
    const [row] = await db.select().from(assets).where(eq(assets.id, roomB.id));
    expect(await contractorCovers(db, coolCo.id, row.locationPath)).toBe(false);
    expect(await contractorCovers(db, sparkCo.id, row.locationPath)).toBe(true);
    expect(await code(raise(admin, roomB.id, { contractorId: coolCo.id }))).toBe("validation_error");
  });

  it("people with the Contractor role must belong to a contractor company", async () => {
    const [role] = await db.select().from(roles).where(and(eq(roles.orgId, orgId), eq(roles.code, "contractor")));
    const base = { userCode: "ctr.x", fullName: "Ctr X", roleIds: [role.id], allLocations: false, locationIds: [f.siteA.id] };
    expect(await code(inviteUser(db, admin, base))).toBe("validation_error");
    const r = await inviteUser(db, admin, { ...base, contractorId: coolCo.id });
    expect(r.user.contractorId).toBe(coolCo.id);
  });

  it("a contractor with open work can't be deactivated", async () => {
    const a = await asset({ name: "AHU contractor test" });
    await raise(admin, a.id, { contractorId: sparkCo.id });
    expect(await code(setContractorActive(db, admin, sparkCo.id, false))).toBe("conflict");
  });
});

describe("A22 work orders from report to verified service record", () => {
  it("raising numbers the order, sets a due date from priority, and logs a breakdown with the asset out of service", async () => {
    const a = await asset({ name: "Chiller 9" });
    const wo = await raise(fm, a.id, { workType: "breakdown", priority: "high", title: "Chiller tripped", setStatus: "out_of_service" });
    expect(wo.woNumber).toMatch(/^WO-\d{6}$/);
    expect(wo.dueBy).toBe(addDays(today, 2));
    const [row] = await db.select().from(assets).where(eq(assets.id, a.id));
    expect(row.operationalStatus).toBe("out_of_service");
    const ev = await db.select().from(lifecycleEvents).where(eq(lifecycleEvents.assetId, a.id));
    expect(ev.map((e) => e.eventType)).toEqual(expect.arrayContaining(["breakdown_reported", "status_changed"]));
    expect((await getEvaluation(db, a.id))!.breakdowns12).toBe(1);
  });

  it("validates dates, non-maintainable rules, assignees and scope", async () => {
    const a = await asset({ name: "AHU val" });
    expect(await code(raise(fm, a.id, { reportedOn: addDays(today, 1) }))).toBe("validation_error");
    const furniture = await asset({ name: "Desk", categoryId: f.ff.id, subcategoryId: null, maintenanceClass: "non_maintainable", maintenanceStrategy: "none", ppmRequired: false, maintenanceFrequency: null });
    expect(await code(raise(fm, furniture.id, { workType: "preventive" }))).toBe("validation_error");
    expect(await code(raise(fm, furniture.id, { workType: "corrective", title: "Broken drawer" }))).toBe("ok");
    const viewer = await makeUser(orgId, "auditor", { allLocations: true });
    expect(await code(raise(fm, a.id, { assigneeId: viewer.id }))).toBe("validation_error"); // can't work orders
    const techB = await makeUser(orgId, "technician", { scopes: [f.siteB.id] });
    expect(await code(raise(fm, a.id, { assigneeId: techB.id }))).toBe("validation_error"); // no access to site A
    expect(await code(raise(fmB, a.id))).toBe("not_found"); // out of scope
    expect(await code(raise(ctrA, a.id, { contractorId: coolCo.id }))).toBe("forbidden"); // contractor role can't raise
  });

  it("start, hold, complete, send back, complete again, verify by a second person", async () => {
    const a = await asset({ name: "AHU flow", replacementCost: 10000 });
    const wo = await raise(fm, a.id, { workType: "corrective", assigneeId: tech.userId });
    expect((await startWorkOrder(db, tech, wo.id)).status).toBe("in_progress");
    expect(await code(holdWorkOrder(db, tech, wo.id, "x"))).toBe("validation_error");
    expect((await holdWorkOrder(db, tech, wo.id, "Waiting for bearing delivery")).status).toBe("on_hold");
    expect((await startWorkOrder(db, tech, wo.id)).status).toBe("in_progress");
    expect(await code(finish(tech, wo.id, { completedOn: addDays(today, 1) }))).toBe("validation_error");
    expect(await code(finish(tech, wo.id, { labourCost: -5 }))).toBe("validation_error");
    const done = await finish(tech, wo.id, { labourHours: 3, labourCost: 450, partsCost: 1200.5, contractorCost: 0, downtimeHours: 6, setStatus: "in_service" });
    expect(done.status).toBe("completed");
    expect(done.totalCost).toBe(1650.5);
    expect(await code(verifyWorkOrder(db, tech, wo.id, null))).toBe("forbidden"); // technician can't approve
    expect((await rejectWorkOrder(db, fm, wo.id, "Attach the after photo")).status).toBe("in_progress");
    await finish(fm, wo.id, { labourCost: 450, partsCost: 1200.5 });
    expect(await code(verifyWorkOrder(db, fm, wo.id, null))).toBe("forbidden"); // completed it themselves
    const closed = await verifyWorkOrder(db, admin, wo.id, "Checked on site");
    expect(closed.status).toBe("closed");
    const ev = await db.select().from(lifecycleEvents).where(and(eq(lifecycleEvents.assetId, a.id), eq(lifecycleEvents.eventType, "repair_completed")));
    expect(ev).toHaveLength(1);
    expect(ev[0].relatedReference).toBe(wo.woNumber);
  });

  it("closed work orders are permanent: no edits or deletes in the database, corrections only as approver notes", async () => {
    const a = await asset({ name: "AHU closed" });
    const wo = await raise(fm, a.id, { workType: "corrective" });
    await finish(tech, wo.id);
    await verifyWorkOrder(db, fm, wo.id, null);
    expect(await dbError(db.update(workOrders).set({ title: "changed" }).where(eq(workOrders.id, wo.id)))).toMatch(/can no longer change/);
    expect(await dbError(db.delete(workOrders).where(eq(workOrders.id, wo.id)))).toMatch(/cannot be deleted/);
    expect(await code(completeWorkOrder(db, tech, wo.id, { completedOn: today, workPerformed: "again" }))).toBe("conflict");
    expect(await code(addWorkOrderNote(db, tech, wo.id, "Wrong part number"))).toBe("forbidden");
    await addWorkOrderNote(db, fm, wo.id, "Correction: part was 6205-2RS, not 6204");
    const d = await getWorkOrder(db, fm, wo.id);
    expect(d.updates.some((u) => u.kind === "correction")).toBe(true);
  });

  it("breakdowns need a root cause; cancel needs a reason and is final", async () => {
    const a = await asset({ name: "AHU bd" });
    const wo = await raise(fm, a.id, { workType: "breakdown" });
    expect(await code(finish(tech, wo.id))).toBe("validation_error");
    expect(await code(cancelWorkOrder(db, fm, wo.id, ""))).toBe("validation_error");
    expect((await cancelWorkOrder(db, fm, wo.id, "Duplicate of another call")).status).toBe("cancelled");
    expect(await code(startWorkOrder(db, tech, wo.id))).toBe("conflict");
  });

  it("an organisation can allow self-verification (small teams)", async () => {
    await saveMaintenanceSettings(db, admin, { selfVerify: true, ppmLeadDays: 7 });
    const a = await asset({ name: "AHU self" });
    const wo = await raise(fm, a.id, { workType: "corrective" });
    await finish(fm, wo.id);
    expect((await verifyWorkOrder(db, fm, wo.id, null)).status).toBe("closed");
    await saveMaintenanceSettings(db, admin, { selfVerify: false, ppmLeadDays: 7 });
    expect(await code(saveMaintenanceSettings(db, fm, { selfVerify: true, ppmLeadDays: 7 }))).toBe("forbidden");
  });
});

describe("A23 PPM schedules", () => {
  it("only maintainable assets, in the service and in the database", async () => {
    const desk = await asset({ name: "Desk 2", categoryId: f.ff.id, subcategoryId: null, maintenanceClass: "non_maintainable", maintenanceStrategy: "none", ppmRequired: false, maintenanceFrequency: null });
    expect(await code(createSchedule(db, admin, desk.id, { title: "Desk PPM", workType: "preventive", frequency: "Yearly", nextDueOn: today, leadDays: 7 }))).toBe("validation_error");
    expect(
      await dbError(db.insert(ppmSchedules).values({ orgId, assetId: desk.id, title: "sneaky", frequency: "Yearly", nextDueOn: today, createdBy: admin.userId, workType: "preventive" })),
    ).toMatch(/only allowed on maintainable assets/);
  });

  it("raises one work order when the lead window opens, and closing it advances the schedule and feeds PPM compliance", async () => {
    const a = await asset({ name: "AHU ppm", ppmRequired: false, maintenanceStrategy: "none", maintenanceFrequency: null, commissioningDate: addMonths(today, -36) });
    const far = await createSchedule(db, fm, a.id, { title: "Quarterly AHU service", workType: "preventive", frequency: "Quarterly", nextDueOn: addDays(today, 30), leadDays: 7, assigneeId: tech.userId });
    expect((await db.select().from(workOrders).where(eq(workOrders.ppmScheduleId, far.id))).length).toBe(0); // not yet
    const [row] = await db.select().from(assets).where(eq(assets.id, a.id));
    expect(row.ppmRequired).toBe(true); // explicitly configured by the schedule
    expect(row.maintenanceFrequency).toBe("Quarterly");
    const s = await createSchedule(db, fm, a.id, { title: "Monthly filter change", workType: "preventive", frequency: "Monthly", nextDueOn: addDays(today, 3), leadDays: 7 });
    const wos = await db.select().from(workOrders).where(eq(workOrders.ppmScheduleId, s.id));
    expect(wos).toHaveLength(1);
    expect(wos[0].dueBy).toBe(addDays(today, 3));
    expect(await generateForSchedules(db, orgId, [s.id], today)).toBe(0); // idempotent
    await finish(tech, wos[0].id);
    await verifyWorkOrder(db, fm, wos[0].id, null);
    const [after] = await db.select().from(ppmSchedules).where(eq(ppmSchedules.id, s.id));
    expect(after.nextDueOn).toBe(addMonths(addDays(today, 3)!, 1));
    const ev = (await getEvaluation(db, a.id))!;
    expect(ev.ppm?.recorded).toBe(true);
    expect(ev.ppm?.last).toBe(today);
  });

  it("a long-overdue schedule produces one work order, not a backlog; once a day per organisation", async () => {
    const a = await asset({ name: "AHU overdue" });
    const s = await createSchedule(db, admin, a.id, { title: "Weekly check", workType: "preventive", frequency: "Weekly", nextDueOn: addDays(today, -60), leadDays: 0 });
    expect((await db.select().from(workOrders).where(eq(workOrders.ppmScheduleId, s.id))).length).toBe(1);
    await db.update(organizations).set({ ppmGeneratedOn: null }).where(eq(organizations.id, orgId));
    await ensurePpmGenerated(db, orgId);
    expect(await ensurePpmGenerated(db, orgId)).toBe(0);
    const list = await listSchedules(db, admin, { due: "overdue" });
    expect(list.find((x) => x.s.id === s.id)?.openWorkOrder).not.toBeNull();
    // Cancelling the visit moves the schedule past today
    const [wo] = await db.select().from(workOrders).where(eq(workOrders.ppmScheduleId, s.id));
    await cancelWorkOrder(db, admin, wo.id, "Plant room locked by tenant");
    const [after] = await db.select().from(ppmSchedules).where(eq(ppmSchedules.id, s.id));
    expect(after.nextDueOn > today).toBe(true);
  });

  it("paused schedules raise nothing; an asset with active schedules can't become non-maintainable", async () => {
    const a = await asset({ name: "AHU paused" });
    const s = await createSchedule(db, admin, a.id, { title: "Half-yearly service", workType: "preventive", frequency: "Half-yearly", nextDueOn: addDays(today, 60), leadDays: 7 });
    const upd = { ...baseAsset(f, { customFields: {}, name: "AHU paused", maintenanceClass: "non_maintainable", maintenanceStrategy: "none", ppmRequired: false, maintenanceFrequency: null }) };
    expect(await code(updateAsset(db, admin, a.id, upd))).toBe("validation_error");
    expect(await code(setScheduleActive(db, admin, s.id, false, ""))).toBe("validation_error");
    await setScheduleActive(db, admin, s.id, false, "Unit isolated for fit-out");
    await db.update(ppmSchedules).set({ nextDueOn: today }).where(eq(ppmSchedules.id, s.id));
    expect(await generateForSchedules(db, orgId, [s.id], today)).toBe(0);
    expect((await ppmStats(db, admin)).active).toBeGreaterThan(0);
  });
});

describe("A24 contractors see only their own work", () => {
  it("lists, detail, actions and assignment are limited to the contractor's company", async () => {
    const a = await asset({ name: "AHU ctr" });
    const mine = await raise(fm, a.id, { contractorId: coolCo.id, title: "CoolCo job" });
    const theirs = await raise(fm, a.id, { contractorId: sparkCo.id, title: "Spark job" });
    const internal = await raise(fm, a.id, { title: "In-house job" });
    const list = await listWorkOrders(db, ctrA, { status: "all" });
    expect(list.rows.map((r) => r.wo.id)).toContain(mine.id);
    expect(list.rows.map((r) => r.wo.id)).not.toContain(theirs.id);
    expect(list.rows.map((r) => r.wo.id)).not.toContain(internal.id);
    expect(await code(getWorkOrder(db, ctrA, theirs.id))).toBe("not_found");
    expect(await code(startWorkOrder(db, ctrA, theirs.id))).toBe("not_found");
    // Can pass to a colleague, not to another company
    const colleague = await contractorUser(coolCo.id, [f.siteA.id]);
    const r = await assignWorkOrder(db, ctrA, mine.id, { contractorId: sparkCo.id, assigneeId: colleague.userId });
    expect(r.contractorId).toBe(coolCo.id);
    expect(await code(assignWorkOrder(db, ctrA, mine.id, { assigneeId: ctrB.userId }))).toBe("validation_error");
    await startWorkOrder(db, ctrA, mine.id);
    await finish(ctrA, mine.id, { contractorCost: 800 });
    expect(await code(verifyWorkOrder(db, ctrA, mine.id, null))).toBe("forbidden");
    expect(await code(cancelWorkOrder(db, ctrA, mine.id, "Not our scope"))).toBe("forbidden");
    expect((await maintenanceStats(db, ctrA)).awaiting).toBe(1);
  });
});

describe("A25 notifications", () => {
  it("assignees hear about new work; approvers in scope hear about completed work; read marks only your own", async () => {
    const a = await asset({ name: "AHU notif" });
    const before = await unreadCount(db, tech);
    const wo = await raise(fm, a.id, { assigneeId: tech.userId, title: "Check condensate drain" });
    expect(await unreadCount(db, tech)).toBe(before + 1);
    const fmBefore = await unreadCount(db, fm);
    const fmBBefore = await unreadCount(db, fmB);
    await finish(tech, wo.id);
    expect(await unreadCount(db, fm)).toBe(fmBefore + 1);
    expect(await unreadCount(db, fmB)).toBe(fmBBefore); // site B manager is not told about site A
    const [n] = await listNotifications(db, fm, { unreadOnly: true });
    await markRead(db, tech, n.id); // someone else's: no effect
    expect(await unreadCount(db, fm)).toBe(fmBefore + 1);
    await markRead(db, fm);
    expect(await unreadCount(db, fm)).toBe(0);
  });
});

describe("A26 approvals inbox", () => {
  it("shows work awaiting verification and lifecycle events awaiting approval, in scope only", async () => {
    const a = await asset({ name: "AHU inbox" });
    const wo = await raise(fm, a.id, { title: "Inbox job" });
    await finish(tech, wo.id);
    const box = await approvalInbox(db, fm);
    expect(box.workOrders.some((w) => w.wo.id === wo.id)).toBe(true);
    expect((await approvalInbox(db, fmB)).workOrders.some((w) => w.wo.id === wo.id)).toBe(false);
    expect((await approvalInbox(db, tech)).total).toBe(0);
    expect((await approvalInbox(db, ctrA)).total).toBe(0);
  });
});

describe("A27 repair spend drives the lifecycle engine", () => {
  it("verified repairs above half the replacement cost in 12 months recommend replacement", async () => {
    const a = await asset({ name: "AHU money pit", replacementCost: 20000, commissioningDate: addMonths(today, -60) });
    for (const cost of [6000, 5000]) {
      const wo = await raise(fm, a.id, { workType: "corrective", title: `Repair ${cost}` });
      await finish(tech, wo.id, { partsCost: cost });
      await verifyWorkOrder(db, fm, wo.id, null);
    }
    const ev = (await getEvaluation(db, a.id))!;
    expect(ev.recommendation).toBe("replace");
    expect(ev.reasons.map((r) => r.text).join(" ")).toMatch(/repair/i);
  });
});

describe("A28 past service records (from paper or another CAFM)", () => {
  it("go straight into history as closed, historical work orders and count for PPM", async () => {
    const a = await asset({ name: "AHU history" });
    expect(await code(recordPastService(db, fmB, { assetId: a.id, workType: "preventive", title: "Service", completedOn: today, workPerformed: "Done" }))).toBe("not_found");
    const wo = await recordPastService(db, fm, {
      assetId: a.id,
      workType: "preventive",
      title: "Quarterly service (OCS job card)",
      externalRef: "OCS-WO-88123",
      completedOn: addDays(today, -20),
      workPerformed: "Filters, belts, coil clean",
      contractorId: coolCo.id,
      labourCost: 300,
    });
    expect(wo.status).toBe("closed");
    expect(wo.isHistorical).toBe(true);
    const ev = await db.select().from(lifecycleEvents).where(and(eq(lifecycleEvents.assetId, a.id), eq(lifecycleEvents.eventType, "ppm_completed")));
    expect(ev[0].eventDate).toBe(addDays(today, -20));
    expect(ev[0].relatedReference).toContain("OCS-WO-88123");
    expect(await code(recordPastService(db, ctrA, { assetId: a.id, workType: "preventive", title: "Service", completedOn: today, workPerformed: "Done" }))).toBe("ok"); // contractors may log their own service records
    const ro = await actorFor((await makeUser(orgId, "auditor", { allLocations: true })).id);
    expect(await code(recordPastService(db, ro, { assetId: a.id, workType: "preventive", title: "Service", completedOn: today, workPerformed: "Done" }))).toBe("forbidden");
  });
});

describe("A29 existing organisations get the Phase 3 permissions once", () => {
  it("technician gains work order create/edit; contractor gains view/edit", async () => {
    await db.update(organizations).set({ roleUpgradeLevel: 1 }).where(eq(organizations.id, orgId));
    const [t] = await db.select().from(roles).where(and(eq(roles.orgId, orgId), eq(roles.code, "technician")));
    await db.delete(rolePermissions).where(and(eq(rolePermissions.roleId, t.id), eq(rolePermissions.module, "maintenance"), eq(rolePermissions.action, "edit")));
    await ensureOrganization(db, { code: "TEST", name: "Test Org" });
    const perms = await db.select().from(rolePermissions).where(eq(rolePermissions.roleId, t.id));
    expect(perms.some((p) => p.module === "maintenance" && p.action === "edit")).toBe(true);
    const [o] = await db.select().from(organizations).where(eq(organizations.id, orgId));
    expect(o.roleUpgradeLevel).toBeGreaterThanOrEqual(2);
  });
});
