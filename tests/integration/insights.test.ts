import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, db } from "@/server/db";
import type { Actor } from "@/server/actor";
import { createAsset } from "@/server/services/assets";
import { addAssessment } from "@/server/services/condition";
import { getEvaluation, saveEngineSettings } from "@/server/services/lifecycle";
import { recordPastService } from "@/server/services/work-orders";
import { askRegister, assetForecast, getInsights } from "@/server/services/insights";
import { DEFAULT_ENGINE_SETTINGS } from "@/lib/engine";
import { addDays, todayIso } from "@/lib/dates";
import { actorFor, baseAsset, buildFixture, makeUser, resetDatabase } from "./helpers";

let admin: Actor;
let fmA: Actor;
let helpdesk: Actor;
let f: Awaited<ReturnType<typeof buildFixture>>;
const id: Record<string, string> = {};
const today = todayIso();
const ago = (n: number) => addDays(today, -n)!;
const year = Number(today.slice(0, 4));

beforeAll(async () => {
  const org = await resetDatabase();
  admin = await actorFor((await makeUser(org.id, "super_admin", { allLocations: true })).id);
  f = await buildFixture(org.id, admin);
  fmA = await actorFor((await makeUser(org.id, "facilities_manager", { scopes: [f.siteA.id] })).id);
  helpdesk = await actorFor((await makeUser(org.id, "helpdesk", {})).id);
  const add = async (name: string, extra: Record<string, unknown> = {}) => {
    id[name] = (await createAsset(db, admin, baseAsset(f, { name, customFields: {}, usefulLifeYears: 20, commissioningDate: `${year - 6}-01-01`, condition: "good", ...extra }))).id;
  };
  for (let i = 1; i <= 6; i++) await add(`Quiet ${i}`, { manufacturer: "Calm", modelNumber: "C1" });
  for (let i = 1; i <= 3; i++) await add(`Weak ${i}`, { manufacturer: "Flaky", modelNumber: "F9", criticality: "critical" });
  await add("Hidden unit", { locationId: f.roomB.id, manufacturer: "Secretive" });
  const past = (asset: string, day: number, title = "Tripped") =>
    recordPastService(db, admin, { assetId: id[asset], workType: "breakdown", title, reportedOn: ago(day), completedOn: ago(day - 1), workPerformed: "Reset and tested", rootCause: "Overload" });
  await recordPastService(db, admin, { assetId: id["Quiet 1"], workType: "preventive", title: "Service", completedOn: ago(1000), workPerformed: "Serviced" });
  for (const d of [30, 45, 200, 400]) await past("Weak 1", d);
  for (const d of [90, 300, 600]) await past("Weak 2", d);
  await past("Quiet 2", 500);
  await past("Hidden unit", 60);
});
afterAll(async () => {
  await closeDb();
});

describe("Insights", () => {
  it("counts breakdowns typed in as past service records", async () => {
    const r = (await getEvaluation(db, id["Weak 1"]))!;
    expect(r.breakdowns12).toBe(3);
    expect(r.scores.reliability).toBe(40);
  });

  it("ranks the unreliable assets first and spots the model, the repeat failure and the doubtful grade", async () => {
    const d = await getInsights(db, admin);
    expect(d.likely[0].name).toBe("Weak 1");
    expect(d.likely[0].p90).toBeLessThan(d.likely[0].p12);
    const kinds = d.patterns.map((p) => p.kind);
    expect(kinds).toContain("model");
    expect(d.patterns.find((p) => p.kind === "model")!.title).toContain("Flaky F9");
    expect(d.patterns.find((p) => p.kind === "comeback")!.assets[0].id).toBe(id["Weak 1"]);
    expect(d.patterns.find((p) => p.kind === "mismatch")!.assets[0].id).toBe(id["Weak 1"]);
  });

  it("shows a scoped manager nothing from another site, not even that a name exists", async () => {
    const d = await getInsights(db, fmA);
    expect(d.likely.some((l) => l.id === id["Hidden unit"])).toBe(false);
    expect(d.check).toBeNull();
    const a = await askRegister(db, fmA, "Secretive assets at Site B");
    expect(a.understood).toEqual([]);
    expect(a.unused).toContain("secretive");
    expect(a.rows).toEqual([]);
    expect((await askRegister(db, admin, "Secretive assets at Site B")).rows.map((r) => r.id)).toEqual([id["Hidden unit"]]);
    await expect(assetForecast(db, fmA, id["Hidden unit"])).rejects.toMatchObject({ status: 404 });
  });

  it("answers questions with the same figures as the register", async () => {
    expect(await askRegister(db, admin, "how many critical assets are there")).toMatchObject({ intent: "count", total: 3 });
    const g = await askRegister(db, admin, "breakdowns by site");
    expect(g.groups.map((x) => [x.label, x.breakdowns])).toEqual([["Site A", 5], ["Site B", 1]]);
    expect((await askRegister(db, admin, "assets with 3 or more breakdowns")).rows.map((r) => r.id)).toEqual([id["Weak 1"]]);
    expect((await askRegister(db, admin, "tell me a joke")).intent).toBe("unclear");
  });

  it("plans early when recorded grades fall fast, and forecasts the three choices", async () => {
    await addAssessment(db, admin, id["Quiet 3"], { grade: 1, assessedOn: ago(400) });
    await addAssessment(db, admin, id["Quiet 3"], { grade: 3, assessedOn: ago(5) });
    const e = (await getEvaluation(db, id["Quiet 3"]))!;
    expect(e.recommendation).toBe("plan");
    expect(e.trend.points).toBe(2);
    const x = await assetForecast(db, admin, id["Quiet 3"]);
    expect(x.scenarios.map((s) => s.scenario)).toEqual(["keep", "overhaul", "replace"]);
    expect(x.scenarios[0].health[0]).toBe(e.health);
    expect(x.breakdown!.peerName).toBe("AHU");
    // The trigger is a setting like the others.
    await saveEngineSettings(db, admin, { ...DEFAULT_ENGINE_SETTINGS, thresholds: { ...DEFAULT_ENGINE_SETTINGS.thresholds, trendPlanMonths: 1 } });
    expect((await getEvaluation(db, id["Quiet 3"]))!.recommendation).toBe("overhaul");
    await saveEngineSettings(db, admin, DEFAULT_ENGINE_SETTINGS);
  });

  it("gives work order patterns only to people who may see work orders", async () => {
    const noJobs: Actor = { ...helpdesk, permissions: new Set([...helpdesk.permissions].filter((p) => p !== "maintenance:view")) };
    expect((await getInsights(db, noJobs)).patterns.some((p) => p.kind === "comeback")).toBe(false);
    const noLifecycle: Actor = { ...helpdesk, permissions: new Set([...helpdesk.permissions].filter((p) => p !== "lifecycle:view")) };
    await expect(getInsights(db, noLifecycle)).rejects.toMatchObject({ status: 403 });
  });
});
