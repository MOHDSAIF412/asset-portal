import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, closeDb } from "@/server/db";
import { assets, documents, lifecycleEvents, workOrders } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { archiveAsset, createAsset, listAssets } from "@/server/services/assets";
import { assetByCode, assetLabels } from "@/server/services/labels";
import { reportFault } from "@/server/services/faults";
import { toAppError } from "@/server/errors";
import { actorFor, baseAsset, buildFixture, makeUser, resetDatabase } from "./helpers";

let admin: Actor, techA: Actor, helpdesk: Actor, auditor: Actor;
let f: Awaited<ReturnType<typeof buildFixture>>;
const base = "https://portal.example.com";
const status = (p: Promise<unknown>) => p.then(() => 200, (e) => toAppError(e).status);
const png = { name: "leak.png", bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]) };

beforeAll(async () => {
  const org = await resetDatabase();
  admin = await actorFor((await makeUser(org.id, "super_admin")).id);
  f = await buildFixture(org.id, admin);
  techA = await actorFor((await makeUser(org.id, "technician", { scopes: [f.siteA.id] })).id);
  helpdesk = await actorFor((await makeUser(org.id, "helpdesk")).id);
  auditor = await actorFor((await makeUser(org.id, "auditor")).id);
});
afterAll(closeDb);

let n = 0;
const add = (extra: Record<string, unknown> = {}) => createAsset(db, admin, baseAsset(f, { serialNumber: `L${++n}`, ...extra }));

describe("labels", () => {
  it("prints place by place, leaves out archived assets, and keeps to the user's sites", async () => {
    const b = await add({ name: "B", locationId: f.roomB.id });
    const a2 = await add({ name: "A2", locationId: f.roomA2.id });
    const a1 = await add({ name: "A1" });
    const old = await add({ name: "Old" });
    await archiveAsset(db, admin, old.id, "Removed from site");
    const codes = async (who: Actor, sel = {}) => (await assetLabels(db, who, base, sel)).labels.map((l) => l.code);
    expect(await codes(admin)).toEqual([a1.assetCode, a2.assetCode, b.assetCode]);
    expect(await codes(admin, { query: { archived: "include" } })).not.toContain(old.assetCode);
    expect(await codes(techA)).toEqual([a1.assetCode, a2.assetCode]);
    expect(await codes(admin, { query: { recommendation: "replace" } })).toEqual([]);
    expect(await codes(techA, { id: a1.id })).toEqual([a1.assetCode]);
    expect(await status(assetLabels(db, techA, base, { id: b.id }))).toBe(404);
  });
  it("opens the asset by its code, and another site's asset looks unknown", async () => {
    const b = await add({ locationId: f.roomB.id });
    expect((await assetByCode(db, admin, b.assetCode)).id).toBe(b.id);
    expect(await status(assetByCode(db, techA, b.assetCode))).toBe(404);
    expect(await status(assetByCode(db, admin, "TST-999999"))).toBe(404);
  });
  it("finds an asset in the register by its QR / barcode reference", async () => {
    const a = await add({ qrRef: "OLDTAG-778" });
    expect((await listAssets(db, admin, { q: "oldtag-778" })).rows.map((r) => r.id)).toEqual([a.id]);
  });
});

describe("faults reported from a label", () => {
  const fault = (assetId: string, extra = {}) => ({ assetId, title: "Leaking drain pan", priority: "high", running: "yes", ...extra });
  it("still working: reactive work, status untouched, photo on the job", async () => {
    const a = await add();
    const wo = await reportFault(db, techA, fault(a.id), [png]);
    expect(wo).toMatchObject({ workType: "reactive", priority: "high", reportedBy: techA.fullName });
    expect((await db.select().from(assets).where(eq(assets.id, a.id)))[0].operationalStatus).toBe(a.operationalStatus);
    expect(await db.select().from(documents).where(eq(documents.workOrderId, wo.id))).toMatchObject([{ kind: "before_photo", assetId: a.id }]);
  });
  it("stopped: a breakdown that takes the asset out of service", async () => {
    const a = await add();
    const wo = await reportFault(db, techA, fault(a.id, { running: "no" }), []);
    expect(wo.workType).toBe("breakdown");
    expect((await db.select().from(assets).where(eq(assets.id, a.id)))[0].operationalStatus).toBe("out_of_service");
    expect((await db.select().from(lifecycleEvents).where(eq(lifecycleEvents.assetId, a.id))).map((e) => e.eventType)).toContain("breakdown_reported");
  });
  it("refuses what the person may not do, and saves nothing when a photo is refused", async () => {
    const a = await add();
    const b = await add({ locationId: f.roomB.id });
    expect(await status(reportFault(db, auditor, fault(a.id), []))).toBe(403);
    expect(await status(reportFault(db, techA, fault(b.id), []))).toBe(404);
    expect(await status(reportFault(db, techA, fault(a.id, { running: undefined }), []))).toBe(422);
    expect(await status(reportFault(db, helpdesk, fault(a.id), []))).toBe(200);
    const before = (await db.select().from(workOrders).where(eq(workOrders.assetId, a.id))).length;
    expect(await status(db.transaction((tx) => reportFault(tx, techA, fault(a.id), [{ name: "x.png", bytes: Buffer.from("<html>") }])))).toBe(422);
    expect((await db.select().from(workOrders).where(eq(workOrders.assetId, a.id))).length).toBe(before);
  });
});
