import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { and, eq } from "drizzle-orm";
import ExcelJS from "exceljs";
import { db, closeDb } from "@/server/db";
import { auditLogs } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { createAsset } from "@/server/services/assets";
import { completeWorkOrder, raiseWorkOrder, verifyWorkOrder } from "@/server/services/work-orders";
import { exportReport, runReport, visibleReports } from "@/server/services/reports";
import { toAppError } from "@/server/errors";
import { addDays, todayIso } from "@/lib/dates";
import { resetDatabase, makeUser, actorFor, buildFixture, baseAsset } from "./helpers";

let orgId: string;
let admin: Actor;
let am: Actor;
let am2: Actor;
let fmA: Actor;
let fmB: Actor;
let pm: Actor;
let tech: Actor;
let f: Awaited<ReturnType<typeof buildFixture>>;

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

beforeAll(async () => {
  const org = await resetDatabase();
  orgId = org.id;
  admin = await actorFor((await makeUser(orgId, "super_admin", { allLocations: true })).id);
  f = await buildFixture(orgId, admin);
  am = await actorFor((await makeUser(orgId, "asset_manager", { allLocations: true })).id);
  am2 = await actorFor((await makeUser(orgId, "asset_manager", { allLocations: true })).id);
  fmA = await actorFor((await makeUser(orgId, "facilities_manager", { scopes: [f.siteA.id] })).id);
  fmB = await actorFor((await makeUser(orgId, "facilities_manager", { scopes: [f.siteB.id] })).id);
  pm = await actorFor((await makeUser(orgId, "project_manager", { allLocations: true })).id);
  tech = await actorFor((await makeUser(orgId, "technician", { scopes: [f.siteA.id] })).id);
});
afterAll(async () => {
  await closeDb();
});

async function closedJob(assetId: string, on: string, cost: { labourCost?: number; partsCost?: number; downtimeHours?: number }, workType = "corrective") {
  const wo = await raiseWorkOrder(db, am, { assetId, workType, priority: "medium", title: `Job ${on}`, reportedOn: on, ...(workType === "breakdown" ? {} : {}) });
  await completeWorkOrder(db, admin, wo.id, { completedOn: on, workPerformed: "Done", rootCause: workType === "breakdown" ? "Wear" : undefined, ...cost });
  await verifyWorkOrder(db, am2, wo.id, null);
  return wo;
}

describe("A41 reports: filters, totals, scope and drill-down", () => {
  let a1: { id: string; assetCode: string };
  let b1: { id: string; assetCode: string };
  beforeAll(async () => {
    a1 = await createAsset(db, admin, baseAsset(f, { name: "Report AHU A", serialNumber: "R-A-1", manufacturer: "Acme", usefulLifeYears: 15, commissioningDate: "2015-01-01", purchaseCost: 50_000 }));
    b1 = await createAsset(db, admin, baseAsset(f, { name: "Report AHU B", locationId: f.roomB.id, serialNumber: "R-B-1", manufacturer: "Acme", usefulLifeYears: 15, commissioningDate: "2015-01-01", purchaseCost: 50_000 }));
    await closedJob(a1.id, addDays(today, -10)!, { labourCost: 300, partsCost: 700, downtimeHours: 4 });
    await closedJob(a1.id, addDays(today, -20)!, { labourCost: 1000, downtimeHours: 2 }, "breakdown");
    await closedJob(a1.id, addDays(today, -400)!, { labourCost: 9999 }); // outside the default 12 months
    await closedJob(b1.id, addDays(today, -5)!, { partsCost: 250 });
  });

  it("maintenance cost totals only verified work in the period, per asset, with drill-down ids", async () => {
    const r = await runReport(db, am, "maintenance-cost", {});
    const row = r.rows.find((x) => x._asset === a1.id)!;
    expect(row.assetCode).toBe(a1.assetCode);
    expect(row.jobs).toBe(2);
    expect(row.breakdowns).toBe(1);
    expect(row.total).toBe(2000);
    expect(row.downtime).toBe(6);
    expect(r.totals!.total).toBe(2250);
    expect(r.def.tab).toBe("maintenance");
    // widening the period picks up the old job; a work-type filter narrows it
    const all = await runReport(db, am, "maintenance-cost", { from: addDays(today, -500)! });
    expect(all.rows.find((x) => x._asset === a1.id)!.total).toBe(11999);
    const bd = await runReport(db, am, "maintenance-cost", { workType: "breakdown" });
    expect(bd.totals!.total).toBe(1000);
  });

  it("respects location scope: a site B manager sees only site B", async () => {
    const r = await runReport(db, fmB, "maintenance-cost", {});
    expect(r.rows.map((x) => x._asset)).toEqual([b1.id]);
    const wo = await runReport(db, fmB, "work-orders", { woStatus: "all" });
    expect(wo.rows.every((x) => x._asset === b1.id)).toBe(true);
  });

  it("needs reports:view plus the underlying module; unknown reports and bad filters are handled", async () => {
    expect(await code(runReport(db, tech, "maintenance-cost", {}))).toBe("forbidden");
    expect(visibleReports(tech)).toEqual([]);
    expect(visibleReports(pm).map((r) => r.key)).not.toContain("disposals"); // project manager has no disposal:view
    expect(await code(runReport(db, pm, "disposals", {}))).toBe("forbidden");
    expect(await code(runReport(db, am, "no-such-report", {}))).toBe("not_found");
    const r = await runReport(db, am, "maintenance-cost", { from: "yesterday", workType: "nonsense", locationId: "x" });
    expect(r.filters.from).toBe(addDays(today, -365));
    expect(r.filters.workType).toBeUndefined();
    expect(r.totals!.total).toBe(2250);
    const swapped = await runReport(db, am, "work-orders", { from: today, to: addDays(today, -30)! });
    expect(swapped.filters.from < swapped.filters.to).toBe(true);
  });

  it("location filter includes everything beneath the chosen node; search matches code, name or serial", async () => {
    const r = await runReport(db, am, "maintenance-cost", { locationId: f.siteA.id });
    expect(r.rows.map((x) => x._asset)).toEqual([a1.id]);
    const s = await runReport(db, am, "condition", { q: "R-B-1" });
    expect(s.rows.map((x) => x._asset)).toEqual([b1.id]);
  });

  it("sorts by any column and lists missing information", async () => {
    const r = await runReport(db, am, "maintenance-cost", { sort: "total", dir: "asc" });
    expect(r.rows.map((x) => x.total)).toEqual([250, 2000]);
    const gap = await createAsset(db, admin, baseAsset(f, { name: "No serial here" }));
    const m = await runReport(db, am, "missing-information", {});
    const row = m.rows.find((x) => x._asset === gap.id)!;
    expect(row.noSerial).toBe("Missing");
    const a1row = m.rows.find((x) => x._asset === a1.id)!; // has serial, maker, life, cost; never assessed
    expect([a1row.noSerial, a1row.noMake, a1row.noLife, a1row.noCost, a1row.notAssessed, a1row.gaps]).toEqual(["", "", "", "", "Missing", 1]);
  });

  it("export gives the same rows as the page, is audited, and needs reports:export", async () => {
    const file = await exportReport(db, am, "maintenance-cost", {}, "xlsx", "10.0.0.1");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(file.body as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    expect(ws.getRow(1).getCell(1).value).toBe("Asset code");
    expect(ws.rowCount).toBe(1 + 2 + 1); // header, two assets, total
    expect(wb.getWorksheet("Filters")).toBeTruthy();
    const csv = await exportReport(db, am, "work-orders", { woStatus: "all" }, "csv");
    expect(csv.body.toString("utf8")).toContain("Work order,Asset code");
    const logs = await db.select().from(auditLogs).where(and(eq(auditLogs.action, "report.export"), eq(auditLogs.actorId, am.userId)));
    expect(logs.length).toBe(2);
    expect(await code(exportReport(db, tech, "maintenance-cost", {}, "xlsx"))).toBe("forbidden");
  });

  it("end-of-life keeps assets already past their replacement year in the first year", async () => {
    const old = await createAsset(db, admin, baseAsset(f, { name: "Ancient pump", usefulLifeYears: 5, commissioningDate: "2001-01-01", serialNumber: "OLD-1" }));
    const r = await runReport(db, am, "end-of-life", {});
    expect(r.rows.map((x) => x._asset)).toContain(old.id);
  });
});
