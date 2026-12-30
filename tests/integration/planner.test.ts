import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, db } from "@/server/db";
import { ppmSchedules, users } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { createAsset } from "@/server/services/assets";
import { saveContractor } from "@/server/services/contractors";
import { parsePlannerQuery, yearPlanner } from "@/server/services/planner";
import { archiveSchedule, createSchedule } from "@/server/services/ppm";
import { approvePlan, completePlan, proposePlan } from "@/server/services/replacement";
import { addWarranty } from "@/server/services/warranties";
import { completeWorkOrder, verifyWorkOrder } from "@/server/services/work-orders";
import { todayIso } from "@/lib/dates";
import { actorFor, baseAsset, buildFixture, makeUser, resetDatabase } from "./helpers";

let orgId: string;
let admin: Actor;
let fmA: Actor; // site A only
let contractor: Actor;
let f: Awaited<ReturnType<typeof buildFixture>>;
const today = todayIso();
const thisYear = Number(today.slice(0, 4));
const next = thisYear + 1; // always in the future, whatever day the tests run
const q = (over: Record<string, string> = {}) => parsePlannerQuery({ year: String(next), ...over }, today);
const visits = (p: Awaited<ReturnType<typeof yearPlanner>>) => p.months.map((m) => m.visits);
const schedule = { title: "Quarterly service", workType: "preventive", frequency: "Quarterly", leadDays: 0 };

beforeAll(async () => {
  orgId = (await resetDatabase()).id;
  admin = await actorFor((await makeUser(orgId, "super_admin")).id);
  f = await buildFixture(orgId, admin);
  fmA = await actorFor((await makeUser(orgId, "facilities_manager", { scopes: [f.siteA.id] })).id);
  const co = await saveContractor(db, admin, null, { code: "COOL", name: "CoolCo", trades: "HVAC", locationIds: [] });
  const cu = await makeUser(orgId, "contractor", { scopes: [f.siteA.id] });
  await db.update(users).set({ contractorId: co.id }).where(eq(users.id, cu.id));
  contractor = await actorFor(cu.id);

  const make = (name: string, extra: Record<string, unknown> = {}) => createAsset(db, admin, baseAsset(f, { name, customFields: {}, commissioningDate: `${thisYear - 1}-01-01`, usefulLifeYears: 25, ...extra }));
  const a = await make("AHU A");
  const b = await make("AHU B", { locationId: f.roomB.id });
  await createSchedule(db, admin, a.id, { ...schedule, contractorId: co.id, nextDueOn: `${next}-02-10` });
  await createSchedule(db, admin, b.id, { ...schedule, title: "Monthly service", frequency: "Monthly", nextDueOn: `${next}-01-15` });
  await addWarranty(db, admin, a.id, { provider: "Maker", startDate: `${thisYear - 1}-01-01`, endDate: `${next}-02-20` });
  await addWarranty(db, admin, b.id, { provider: "Maker", startDate: `${thisYear - 1}-01-01`, endDate: `${next + 1}-02-20` });
  await proposePlan(db, admin, b.id, { plannedYear: next, estimatedCost: 0, justification: "Budgeted for next year" });
});
afterAll(closeDb);

describe("Yearly planner", () => {
  it("projects visits, places warranties on their day and lists replacements for the year", async () => {
    const p = await yearPlanner(db, admin, q({ month: "2" }), today);
    expect(visits(p)).toEqual([1, 2, 1, 1, 2, 1, 1, 2, 1, 1, 2, 1]);
    expect(p.months[1].days[20]).toEqual({ visits: 0, overdue: 0, warranties: 1 });
    expect(p.items.map((i) => [i.date.slice(5), i.title, i.state])).toEqual([["02-10", "Quarterly service", "planned"], ["02-15", "Monthly service", "planned"], ["02-20", "Warranty ends", null]]);
    expect(p.replacements.map((r) => [r.assetName, r.status])).toEqual([["AHU B", "proposed"]]);
    expect((await yearPlanner(db, admin, q({ month: "2", show: "warranty" }), today)).items).toHaveLength(1);
  });

  it("shows each person only their sites, their company's visits and what their role may see", async () => {
    const a = await yearPlanner(db, fmA, q(), today);
    expect(a.months.reduce((n, m) => n + m.visits, 0)).toBe(4);
    expect(a.replacements).toEqual([]);
    // Asking for the other site gives nothing, not its numbers.
    expect(visits(await yearPlanner(db, fmA, q({ locationId: f.siteB.id }), today)).every((n) => n === 0)).toBe(true);
    const c = await yearPlanner(db, contractor, q(), today);
    expect(c.months.reduce((n, m) => n + m.visits, 0)).toBe(4);
    expect(c.see).toEqual({ maintenance: true, warranties: false, replacements: false });
    expect(c.months.every((m) => m.warranties === 0)).toBe(true);
    const helpdesk = await actorFor((await makeUser(orgId, "helpdesk")).id);
    await expect(yearPlanner(db, helpdesk, q(), today)).rejects.toThrow();
  });

  it("counts a visit once when its work order is raised, and as done when it is closed", async () => {
    const a = await createAsset(db, admin, baseAsset(f, { name: "Pump", customFields: {} }));
    const s = await createSchedule(db, admin, a.id, { ...schedule, title: "Pump check", frequency: "Yearly", nextDueOn: today }); // due today, so its work order is raised at once
    const month = String(Number(today.slice(5, 7)));
    const check = async (y = thisYear) => (await yearPlanner(db, admin, q({ year: String(y), month }), today)).items.filter((i) => i.title === "Pump check");
    expect((await check()).map((i) => i.state)).toEqual(["raised"]);
    const id = (await check())[0].workOrder!.id;
    const tech = await actorFor((await makeUser(orgId, "facilities_manager")).id);
    await completeWorkOrder(db, tech, id, { completedOn: today, workPerformed: "Checked and greased" });
    expect((await check()).map((i) => i.state)).toEqual(["check"]);
    await verifyWorkOrder(db, admin, id, null);
    expect((await check()).map((i) => i.state)).toEqual(["done"]);
    expect((await check(next)).map((i) => i.state)).toEqual(["planned"]); // the schedule moved on
    await archiveSchedule(db, admin, s.id, "Pump removed from service");
    expect(await check(next)).toEqual([]);
  });

  it("shows a late schedule as overdue, and says so when it is from an earlier year", async () => {
    const [s] = await db.select().from(ppmSchedules).where(eq(ppmSchedules.title, "Monthly service"));
    await db.update(ppmSchedules).set({ nextDueOn: `${thisYear}-03-05` }).where(eq(ppmSchedules.id, s.id));
    const at = (day: string, year: number) => yearPlanner(db, admin, parsePlannerQuery({ year: String(year) }, day), day);
    const same = await at(`${thisYear}-05-20`, thisYear);
    expect([same.months[2].overdue, same.months[3].visits, same.months[4].visits, same.months[5].visits, same.carriedOver]).toEqual([1, 0, 0, 1, 0]);
    const later = await at(`${next}-01-20`, next);
    expect(later.carriedOver).toBe(1);
    expect(later.months[0].visits).toBe(0);
    expect(later.months[1].visits).toBeGreaterThan(0);
  });

  it("moves an open plan from an earlier year into the current one, and keeps finished ones in their year", async () => {
    const day = `${next + 1}-03-01`;
    const at = async (y: number) => (await yearPlanner(db, admin, parsePlannerQuery({ year: String(y) }, day), day)).replacements.map((r) => `${r.assetName} ${r.status}`);
    expect(await at(next + 1)).toContain("AHU B proposed");
    expect(await at(next)).toEqual([]);
    const old = await createAsset(db, admin, baseAsset(f, { name: "Old AHU", customFields: {}, commissioningDate: `${thisYear - 30}-01-01`, usefulLifeYears: 15 }));
    const now = async () => (await yearPlanner(db, admin, q({ year: String(thisYear) }), today)).replacements.map((r) => `${r.assetName} ${r.status}`);
    expect(await now()).toEqual(["Old AHU null"]); // past its life, no plan
    const plan = await proposePlan(db, fmA, old.id, { plannedYear: next, estimatedCost: 0, justification: "Far beyond design life" });
    expect(await now()).toEqual([]);
    await approvePlan(db, admin, plan.id, null);
    await completePlan(db, admin, plan.id, { completedOn: today });
    expect(await now()).toEqual(["Old AHU completed"]);
  });

  it("falls back on bad addresses instead of failing", () => {
    expect(parsePlannerQuery({ year: "x", month: "13", show: "nope", locationId: "' or 1=1", page: "-2" }, "2027-04-02")).toEqual({ year: 2027, month: 4, show: "all", locationId: undefined, page: 1 });
    expect(parsePlannerQuery({ year: "2029" }, "2027-04-02").month).toBe(1);
  });
});
