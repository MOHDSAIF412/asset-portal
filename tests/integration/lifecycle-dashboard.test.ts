import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { db, closeDb } from "@/server/db";
import type { Actor } from "@/server/actor";
import { createAsset } from "@/server/services/assets";
import { lifecycleDashboard, parseDashFilters } from "@/server/services/lifecycle-dashboard";
import { todayIso } from "@/lib/dates";
import { resetDatabase, makeUser, actorFor, buildFixture, baseAsset } from "./helpers";

let admin: Actor;
let fmA: Actor; // facilities manager, site A only
let f: Awaited<ReturnType<typeof buildFixture>>;
const year = Number(todayIso().slice(0, 4));

beforeAll(async () => {
  const org = await resetDatabase();
  admin = await actorFor((await makeUser(org.id, "super_admin", { allLocations: true })).id);
  f = await buildFixture(org.id, admin);
  fmA = await actorFor((await makeUser(org.id, "facilities_manager", { scopes: [f.siteA.id] })).id);

  // Site A: one old costed AHU (past design life), one young costed AHU, one uncosted chair set.
  await createAsset(db, admin, baseAsset(f, { name: "Old AHU", customFields: {}, purchaseCost: 200_000, replacementCost: 300_000, usefulLifeYears: 10, commissioningDate: `${year - 14}-01-01`, criticality: "critical" }));
  await createAsset(db, admin, baseAsset(f, { name: "New AHU", customFields: {}, purchaseCost: 100_000, usefulLifeYears: 20, commissioningDate: `${year - 2}-01-01` }));
  await createAsset(db, admin, baseAsset(f, { name: "Chairs", customFields: {}, categoryId: f.ff.id, subcategoryId: null, locationId: f.roomA2.id, usefulLifeYears: 10, commissioningDate: `${year - 3}-01-01` }));
  // Site B: one costed AHU the site A manager must not see.
  await createAsset(db, admin, baseAsset(f, { name: "Site B AHU", customFields: {}, locationId: f.roomB.id, purchaseCost: 50_000, usefulLifeYears: 20, commissioningDate: `${year - 5}-01-01` }));
});
afterAll(async () => {
  await closeDb();
});

describe("Lifecycle dashboard", () => {
  it("sums money only from costed assets, counts the rest, and groups by site", async () => {
    const d = await lifecycleDashboard(db, admin, {});
    expect(d.active).toBe(4);
    // Replacement cost new = replacement cost, else purchase cost.
    expect(d.kpi.rcn).toBe(300_000 + 100_000 + 50_000);
    expect(d.kpi.rcnKnown).toBe(3);
    expect(d.kpi.noCost).toBe(1);
    expect(d.kpi.beyondLife).toBe(1);
    expect(d.kpi.beyondCritical).toBe(1);
    expect(d.locations.map((l) => l.label).sort()).toEqual(["SITEA Site A", "SITEB Site B"].sort());
    const siteA = d.locations.find((l) => l.label.includes("Site A"))!;
    expect(siteA.assets).toBe(3);
    // The old AHU must be flagged for action and show in the top-risk list with no plan.
    expect(siteA.action).toBeGreaterThanOrEqual(1);
    const old = d.top.find((t) => t.name === "Old AHU");
    expect(old).toBeTruthy();
    expect(old!.planned).toBe(false);
    expect(d.findings.some((x) => x.title.startsWith("No replacement or purchase cost (1)"))).toBe(true);
  });

  it("limits a scoped user to their sites", async () => {
    const d = await lifecycleDashboard(db, fmA, {});
    expect(d.active).toBe(3);
    expect(d.kpi.rcn).toBe(400_000);
    expect(d.locations.every((l) => !l.label.includes("Site B"))).toBe(true);
    expect(d.filterOptions.locations.some((l) => l.label.includes("Site B"))).toBe(false);
  });

  it("filters by location and category, and drops bad filter values", async () => {
    const byCat = await lifecycleDashboard(db, admin, { categoryId: f.ff.id });
    expect(byCat.active).toBe(1);
    expect(byCat.kpi.rcnKnown).toBe(0);
    expect(byCat.findings.some((x) => x.title === "No costs recorded")).toBe(true);
    const bySite = await lifecycleDashboard(db, admin, { locationId: f.siteB.id });
    expect(bySite.active).toBe(1);
    expect(bySite.kpi.rcn).toBe(50_000);
    // A site A manager asking for site B gets nothing, not site B's numbers.
    const leak = await lifecycleDashboard(db, fmA, { locationId: f.siteB.id });
    expect(leak.active).toBe(0);
    expect(parseDashFilters({ locationId: "x' OR 1=1", categoryId: "nope", criticality: "huge" })).toEqual({});
    expect(parseDashFilters({ criticality: "critical" })).toEqual({ criticality: "critical" });
  });
});
