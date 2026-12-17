import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, closeDb } from "@/server/db";
import { assetEvaluations, assets, conditionAssessments, documents, inspections, organizations, rolePermissions, roles, warranties } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { createAsset, updateAsset, addLifecycleEvent, archiveAsset, listAssets } from "@/server/services/assets";
import { addAssessment, voidAssessment } from "@/server/services/condition";
import { addInspection, dueInspections, voidInspection } from "@/server/services/inspections";
import { uploadDocument, openDocument, archiveDocument, listDocuments, sniff } from "@/server/services/documents";
import { addWarranty, addClaim, updateClaim, expiringWarranties, archiveWarranty } from "@/server/services/warranties";
import { getEvaluation, portfolioSummary, saveEngineSettings, refreshStale } from "@/server/services/lifecycle";
import { ensureOrganization } from "@/server/bootstrap";
import { setStorageForTests, type Storage } from "@/server/storage";
import { toAppError } from "@/server/errors";
import { DEFAULT_ENGINE_SETTINGS } from "@/lib/engine";
import { addMonths, todayIso } from "@/lib/dates";
import { resetDatabase, makeUser, actorFor, buildFixture, baseAsset } from "./helpers";

let orgId: string;
let admin: Actor;
let f: Awaited<ReturnType<typeof buildFixture>>;
const objects = new Map<string, Buffer>();
const memory: Storage = {
  async put(k, b) {
    if (objects.has(k)) throw new Error("exists");
    objects.set(k, b);
  },
  async get(k) {
    const b = objects.get(k);
    if (!b) throw new Error("missing");
    return b;
  },
  async check() {},
};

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
const yearsAgo = (n: number) => addMonths(today, -12 * n)!;
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const asset = (extra: Record<string, unknown> = {}) => createAsset(db, admin, baseAsset(f, { customFields: {}, ...extra }));

beforeAll(async () => {
  setStorageForTests(memory);
  const org = await resetDatabase();
  orgId = org.id;
  admin = await actorFor((await makeUser(orgId, "super_admin", { allLocations: true })).id);
  f = await buildFixture(orgId, admin);
});
afterAll(async () => {
  setStorageForTests(null);
  await closeDb();
});

describe("A11 lifecycle engine runs on the server and is stored per asset", () => {
  it("every asset gets an evaluation, refreshed in the same transaction as the change", async () => {
    const a = await asset({ name: "Chiller 1", commissioningDate: yearsAgo(10), usefulLifeYears: 20, condition: "good" });
    const [e1] = await db.select().from(assetEvaluations).where(eq(assetEvaluations.assetId, a.id));
    expect(e1.recommendation).toBe("maintain");
    expect(Number(e1.lifeUsed)).toBeCloseTo(0.5, 2);
    await updateAsset(db, admin, a.id, baseAsset(f, { name: "Chiller 1", commissioningDate: yearsAgo(18), usefulLifeYears: 20, condition: "good", customFields: {} }));
    const [e2] = await db.select().from(assetEvaluations).where(eq(assetEvaluations.assetId, a.id));
    expect(e2.recommendation).toBe("plan");
    expect(e2.stage).toBe("end_of_life");
  });
  it("environment shortens life; breakdowns recorded as events count against reliability", async () => {
    const a = await asset({ name: "Roof AHU", commissioningDate: yearsAgo(10), usefulLifeYears: 20, environment: "harsh", condition: "good" });
    let e = (await getEvaluation(db, a.id))!;
    expect(e.adjustedLifeYears).toBe(16);
    for (const d of [addMonths(today, -2)!, addMonths(today, -1)!])
      await addLifecycleEvent(db, admin, a.id, { eventType: "breakdown_reported", eventDate: d, description: "Tripped on high pressure" });
    e = (await getEvaluation(db, a.id))!;
    expect(e.breakdowns12).toBe(2);
    expect(e.recommendation).toBe("monitor");
    expect(e.reasons.map((r) => r.text).join(" ")).toMatch(/2 breakdowns in 12 months/);
  });
  it("archived or disposed assets are retired: no score, out of the replacement plan", async () => {
    const a = await asset({ name: "Old pump", commissioningDate: yearsAgo(30), usefulLifeYears: 15, condition: "poor" });
    expect((await getEvaluation(db, a.id))!.recommendation).toBe("replace");
    await archiveAsset(db, admin, a.id, "Removed during refit");
    const e = (await getEvaluation(db, a.id))!;
    expect(e.recommendation).toBe("retired");
    expect(e.health).toBeNull();
  });
  it("register can filter and sort by recommendation and health", async () => {
    const plan = await listAssets(db, admin, { recommendation: "plan", sort: "health", dir: "asc" } as never);
    expect(plan.rows.length).toBeGreaterThan(0);
    expect(plan.rows.every((r) => r.recommendation === "plan")).toBe(true);
  });
  it("stale evaluations (computed before today) are refreshed in bulk", async () => {
    await db.execute(sql`update asset_evaluations set computed_at = now() - interval '2 days'`);
    const n = await refreshStale(db, orgId);
    expect(n).toBeGreaterThan(0);
    expect(await refreshStale(db, orgId)).toBe(0);
  });
});

describe("A12 engine settings", () => {
  it("only settings managers can change them; a change re-scores every asset and is audited", async () => {
    const fm = await actorFor((await makeUser(orgId, "facilities_manager", { allLocations: true })).id);
    expect(await code(saveEngineSettings(db, fm, DEFAULT_ENGINE_SETTINGS))).toBe("forbidden");
    const a = await asset({ name: "AHU 80%", commissioningDate: yearsAgo(16), usefulLifeYears: 20, condition: "good" });
    expect((await getEvaluation(db, a.id))!.recommendation).toBe("maintain");
    await saveEngineSettings(db, admin, { ...DEFAULT_ENGINE_SETTINGS, thresholds: { ...DEFAULT_ENGINE_SETTINGS.thresholds, planLifePct: 75 } });
    expect((await getEvaluation(db, a.id))!.recommendation).toBe("plan");
    const bad = await code(saveEngineSettings(db, admin, { ...DEFAULT_ENGINE_SETTINGS, weights: { condition: 0, life: 0, ppm: 0, reliability: 0 } }));
    expect(bad).toBe("validation_error");
    await saveEngineSettings(db, admin, DEFAULT_ENGINE_SETTINGS);
  });
});

describe("A13 condition assessments", () => {
  it("a grade updates the asset condition and score; voiding restores the previous grade", async () => {
    const a = await asset({ name: "FCU 7", commissioningDate: yearsAgo(5), usefulLifeYears: 15, condition: "good" });
    const tech = await actorFor((await makeUser(orgId, "technician", { scopes: [f.siteA.id] })).id);
    const first = await addAssessment(db, tech, a.id, { grade: 3, assessedOn: addMonths(today, -6), method: "visual" });
    const second = await addAssessment(db, tech, a.id, { grade: 5, assessedOn: today, method: "survey", notes: "Coil corroded through" });
    let [row] = await db.select().from(assets).where(eq(assets.id, a.id));
    expect(row.condition).toBe("critical");
    expect((await getEvaluation(db, a.id))!.recommendation).toBe("replace");
    // An older assessment entered later does not override a newer one.
    await addAssessment(db, admin, a.id, { grade: 1, assessedOn: addMonths(today, -12) });
    [row] = await db.select().from(assets).where(eq(assets.id, a.id));
    expect(row.condition).toBe("critical");
    // Technicians record grades but cannot void them.
    expect(await code(voidAssessment(db, tech, second.id, "Wrong asset"))).toBe("forbidden");
    await voidAssessment(db, admin, second.id, "Recorded against the wrong FCU");
    [row] = await db.select().from(assets).where(eq(assets.id, a.id));
    expect(row.condition).toBe("fair");
    expect(first.grade).toBe(3);
  });
  it("assessments are append-only in the database; void needs a reason", async () => {
    const [x] = await db.select().from(conditionAssessments).limit(1);
    await expect(db.update(conditionAssessments).set({ grade: 1 }).where(eq(conditionAssessments.id, x.id))).rejects.toThrow();
    await expect(db.delete(conditionAssessments).where(eq(conditionAssessments.id, x.id))).rejects.toThrow();
    expect(await code(voidAssessment(db, admin, x.id, ""))).toBe("validation_error");
  });
  it("validates grade, date and scope", async () => {
    const a = await asset({ name: "Scoped" });
    const other = await actorFor((await makeUser(orgId, "technician", { scopes: [f.siteB.id] })).id);
    const auditor = await actorFor((await makeUser(orgId, "auditor")).id);
    expect(await code(addAssessment(db, admin, a.id, { grade: 6, assessedOn: today }))).toBe("validation_error");
    expect(await code(addAssessment(db, admin, a.id, { grade: 2, assessedOn: "2099-01-01" }))).toBe("validation_error");
    expect(await code(addAssessment(db, other, a.id, { grade: 2, assessedOn: today }))).toBe("not_found");
    expect(await code(addAssessment(db, auditor, a.id, { grade: 2, assessedOn: today }))).toBe("forbidden");
  });
});

describe("A14 inspections", () => {
  it("records statutory inspections with next due dates and lists what is due or overdue", async () => {
    const lift = await asset({ name: "Lift 1", commissioningDate: yearsAgo(4), usefulLifeYears: 25, condition: "good" });
    await addInspection(db, admin, lift.id, { inspectionType: "third_party", inspectedOn: addMonths(today, -13), result: "pass", company: "TPI Co", certificateNo: "C-1", intervalMonths: 12 });
    const due = await dueInspections(db, admin, { days: 30 });
    const mine = due.find((d) => d.assetId === lift.id)!;
    expect(mine.overdue).toBe(true);
    expect(mine.nextDueOn).toBe(addMonths(today, -1));
    expect((await getEvaluation(db, lift.id))!.flags.join(" ")).toMatch(/Third-party inspection overdue/);
    // A new inspection moves the due date and clears the flag.
    await addInspection(db, admin, lift.id, { inspectionType: "third_party", inspectedOn: today, result: "pass_with_observations", findings: "Door gap 7 mm", intervalMonths: 12 });
    expect((await dueInspections(db, admin, { days: 30 })).some((d) => d.assetId === lift.id)).toBe(false);
    expect((await getEvaluation(db, lift.id))!.flags.join(" ")).not.toMatch(/inspection overdue/);
  });
  it("a failed inspection needs findings and raises 'repair and monitor'", async () => {
    const p = await asset({ name: "Fire pump", commissioningDate: yearsAgo(3), usefulLifeYears: 20, condition: "good" });
    expect(await code(addInspection(db, admin, p.id, { inspectionType: "statutory", inspectedOn: today, result: "fail" }))).toBe("validation_error");
    const i = await addInspection(db, admin, p.id, { inspectionType: "statutory", inspectedOn: today, result: "fail", findings: "Churn valve passing" });
    expect((await getEvaluation(db, p.id))!.recommendation).toBe("monitor");
    await voidInspection(db, admin, i.id, "Entered against the wrong pump");
    expect((await getEvaluation(db, p.id))!.recommendation).toBe("maintain");
    await expect(db.update(inspections).set({ result: "pass" }).where(eq(inspections.id, i.id))).rejects.toThrow();
  });
  it("due list respects location scope", async () => {
    const tech = await actorFor((await makeUser(orgId, "technician", { scopes: [f.siteB.id] })).id);
    expect((await dueInspections(db, tech, { days: 400 })).length).toBe(0);
  });
});

describe("A15 documents and photos", () => {
  it("accepts real PDFs and photos, rejects disguised files, and stores a checksum", async () => {
    const a = await asset({ name: "Doc host" });
    const d = await uploadDocument(db, admin, a.id, { kind: "certificate", title: "TPI certificate" }, { name: "cert.pdf", bytes: PDF });
    expect(d.contentType).toBe("application/pdf");
    expect(d.sha256).toHaveLength(64);
    expect(objects.get(d.storageKey)?.equals(PDF)).toBe(true);
    expect(await code(uploadDocument(db, admin, a.id, { kind: "photo" }, { name: "photo.pdf", bytes: Buffer.from("<html><script>alert(1)</script>") }))).toBe("validation_error");
    expect(sniff(PNG, "x.pdf")?.contentType).toBe("image/png");
    expect(sniff(Buffer.from("PK\u0003\u0004rest"), "evil.zip")).toBeNull();
    expect(await code(uploadDocument(db, admin, a.id, { kind: "photo" }, { name: "big.png", bytes: Buffer.concat([PNG, Buffer.alloc(26 * 1024 * 1024)]) }))).toBe("validation_error");
  });
  it("download checks permission and site scope; archive hides but never deletes", async () => {
    const a = await asset({ name: "Scoped doc" });
    const d = await uploadDocument(db, admin, a.id, { kind: "photo" }, { name: "p.png", bytes: PNG });
    const siteA = await actorFor((await makeUser(orgId, "technician", { scopes: [f.siteA.id] })).id);
    const siteB = await actorFor((await makeUser(orgId, "technician", { scopes: [f.siteB.id] })).id);
    expect((await openDocument(db, siteA, d.id)).bytes.equals(PNG)).toBe(true);
    expect(await code(openDocument(db, siteB, d.id))).toBe("not_found");
    // Technicians can add photos but not remove documents.
    expect(await code(uploadDocument(db, siteA, a.id, { kind: "photo" }, { name: "t.png", bytes: PNG }))).toBe("ok");
    expect(await code(archiveDocument(db, siteA, d.id))).toBe("forbidden");
    await archiveDocument(db, admin, d.id);
    expect((await listDocuments(db, admin, a.id)).some((r) => r.d.id === d.id)).toBe(false);
    expect((await listDocuments(db, admin, a.id, { includeArchived: true })).some((r) => r.d.id === d.id)).toBe(true);
    await expect(db.delete(documents).where(eq(documents.id, d.id))).rejects.toThrow();
  });
});

describe("A16 warranties", () => {
  it("warranty records drive the asset's warranty dates; the asset form can't overwrite them", async () => {
    const a = await asset({ name: "UPS", commissioningDate: yearsAgo(1), usefulLifeYears: 10 });
    await addWarranty(db, admin, a.id, { provider: "APC", startDate: yearsAgo(1), endDate: addMonths(today, 1) });
    const ext = await addWarranty(db, admin, a.id, { provider: "APC extended", startDate: addMonths(today, 1), endDate: addMonths(today, 25) });
    let [row] = await db.select().from(assets).where(eq(assets.id, a.id));
    expect(row.warrantyExpiryDate).toBe(addMonths(today, 25));
    await updateAsset(db, admin, a.id, baseAsset(f, { name: "UPS", commissioningDate: yearsAgo(1), usefulLifeYears: 10, warrantyExpiryDate: "2020-01-01", customFields: {} }));
    [row] = await db.select().from(assets).where(eq(assets.id, a.id));
    expect(row.warrantyExpiryDate).toBe(addMonths(today, 25));
    await archiveWarranty(db, admin, ext.id);
    [row] = await db.select().from(assets).where(eq(assets.id, a.id));
    expect(row.warrantyExpiryDate).toBe(addMonths(today, 1));
    expect((await expiringWarranties(db, admin, 60)).some((w) => w.assetId === a.id)).toBe(true);
    expect((await getEvaluation(db, a.id))!.flags.join(" ")).toMatch(/Warranty expires in/);
  });
  it("claims must fall inside the warranty and need an outcome to close", async () => {
    const a = await asset({ name: "Pump with warranty" });
    const w = await addWarranty(db, admin, a.id, { provider: "Grundfos", startDate: yearsAgo(1), endDate: addMonths(today, 12) });
    expect(await code(addClaim(db, admin, w.id, { raisedOn: yearsAgo(2), description: "Seal leak" }))).toBe("validation_error");
    const c = await addClaim(db, admin, w.id, { raisedOn: today, description: "Mechanical seal leaking", claimRef: "GF-123" });
    expect(await code(updateClaim(db, admin, c.id, { status: "closed" }))).toBe("validation_error");
    const done = await updateClaim(db, admin, c.id, { status: "closed", outcome: "Seal replaced free of charge" });
    expect(done.closedOn).toBe(today);
    await expect(db.delete(warranties).where(eq(warranties.id, w.id))).rejects.toThrow();
  });
});

describe("A17 portfolio view", () => {
  it("summarises recommendations, stages and the 10-year replacement horizon in scope", async () => {
    const s = await portfolioSummary(db, admin);
    expect(s.total).toBeGreaterThan(5);
    expect(Object.values(s.byRecommendation).reduce((a, b) => a + b, 0)).toBe(s.total);
    expect(s.horizon).toHaveLength(10);
    expect(s.top.every((t) => t.reasons.length > 0)).toBe(true);
    const siteB = await actorFor((await makeUser(orgId, "facilities_manager", { scopes: [f.siteB.id] })).id);
    expect((await portfolioSummary(db, siteB)).total).toBe(0);
  });
});

describe("A18 upgrades of existing organisations", () => {
  it("new default permissions reach system roles once; an admin's later removal sticks", async () => {
    const [tech] = await db.select().from(roles).where(eq(roles.code, "technician"));
    await db.delete(rolePermissions).where(sql`${rolePermissions.roleId} = ${tech.id} and ${rolePermissions.module} = 'documents'`);
    await db.update(organizations).set({ roleUpgradeLevel: 0 }).where(eq(organizations.id, orgId));
    await ensureOrganization(db, { code: "TEST", name: "Test Org" });
    const perms = await db.select().from(rolePermissions).where(eq(rolePermissions.roleId, tech.id));
    expect(perms.some((p) => p.module === "documents" && p.action === "create")).toBe(true);
    await db.delete(rolePermissions).where(sql`${rolePermissions.roleId} = ${tech.id} and ${rolePermissions.module} = 'documents'`);
    await ensureOrganization(db, { code: "TEST", name: "Test Org" });
    const after = await db.select().from(rolePermissions).where(eq(rolePermissions.roleId, tech.id));
    expect(after.some((p) => p.module === "documents")).toBe(false);
  });
});

describe("A19 location hierarchy import", () => {
  const header = "Client Code,Client Name,Contract / Project Code,Contract / Project Name,Property / Site Code,Property / Site Name,Building Code,Building Name,Floor Code,Floor Name,Zone / Area Code,Zone / Area Name,Room / Location Code,Room / Location Name\n";
  it("creates a whole site from one sheet, reuses existing locations, and can be re-run", async () => {
    const { importLocations, locationTemplate } = await import("@/server/services/location-import");
    const { codePaths } = await import("@/server/services/locations");
    const csv =
      header +
      "CL1,,PRJ1,,MHT,Marina Heights,T1,Tower,B1,Basement 1,,,B1-PR,Pump room\n" +
      "CL1,,PRJ1,,MHT,,T1,,B1,,,,B1-LV,LV room\n" +
      "CL1,,PRJ1,,MHT,,T1,,RF,Roof,,,RF-PLT,Roof plant\n";
    const r = await db.transaction((tx) => importLocations(tx, admin, "sites.csv", Buffer.from(csv)));
    expect(r.errors).toEqual([]);
    expect(r.created).toBe(7);
    expect(r.existing).toBe(2);
    const paths = [...(await codePaths(db, orgId)).values()].map((n) => n.codePath);
    expect(paths).toContain("CL1/PRJ1/MHT/T1/B1/B1-PR");
    const again = await db.transaction((tx) => importLocations(tx, admin, "sites.csv", Buffer.from(csv)));
    expect(again.created).toBe(0);
    expect((await locationTemplate(db, admin)).length).toBeGreaterThan(1000);
  });
  it("is all-or-nothing and lists every bad row", async () => {
    const { importLocations } = await import("@/server/services/location-import");
    const csv =
      header +
      "CL1,,PRJ1,,NEW1,New site,,,,,,,,\n" +
      "CL1,,PRJ1,,BAD SITE,Spaces,,,,,,,,\n" +
      "CL1,,PRJ1,,NEW2,,,,,,,,,\n" +
      "CL1,,PRJ1,,NEW1,Other name,,,,,,,,\n";
    const r = await db.transaction((tx) => importLocations(tx, admin, "bad.csv", Buffer.from(csv)));
    expect(r.created).toBe(0);
    expect(r.errors.map((e) => e.row)).toEqual([3, 4, 5]);
    const { codePaths } = await import("@/server/services/locations");
    expect([...(await codePaths(db, orgId)).values()].some((n) => n.codePath.endsWith("NEW1"))).toBe(false);
    const scoped = await actorFor((await makeUser(orgId, "super_admin", { scopes: [f.siteB.id] })).id);
    const r2 = await db.transaction((tx) => importLocations(tx, scoped, "x.csv", Buffer.from(header + "CL1,,PRJ1,,SITEA,,,,,,,,R9,Room 9\n")));
    expect(r2.errors[0].message).toMatch(/outside your assigned sites/);
  });
});
