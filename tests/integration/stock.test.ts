import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db, closeDb } from "@/server/db";
import { lifecycleEvents, notifications, organizations, rolePermissions, roles, spareParts, stockMovements } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { ensureOrganization } from "@/server/bootstrap";
import { createAsset } from "@/server/services/assets";
import { assetParts } from "@/server/services/parts";
import { countStock, getSparePart, listSpareParts, partOptions, receiveStock, returnFromWorkOrder, saveSparePart, setSparePartActive, stockShortCount, takeForWorkOrder } from "@/server/services/stock";
import { cancelWorkOrder, completeWorkOrder, getWorkOrder, raiseWorkOrder, verifyWorkOrder } from "@/server/services/work-orders";
import { toAppError } from "@/server/errors";
import { addMonths, todayIso } from "@/lib/dates";
import { resetDatabase, makeUser, actorFor, buildFixture, baseAsset } from "./helpers";

let orgId: string;
let admin: Actor;
let techA: Actor;
let fmA: Actor;
let techB: Actor;
let f: Awaited<ReturnType<typeof buildFixture>>;
let assetA: { id: string };
let assetB: { id: string };
const today = todayIso();
const failed = async (p: Promise<unknown>) => p.then(() => null, (e) => toAppError(e));
const tx = <T,>(fn: (t: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<T>) => db.transaction(fn);
let n = 0;
const part = (x: Record<string, unknown> = {}, actor = admin) => tx((t) => saveSparePart(t, actor, null, { code: `P-${++n}`, name: `Part ${n}`, unit: "pcs", opening: "10", minLevel: "4", locationId: f.siteA.id, ...x }));
const job = (assetId = assetA.id) => tx((t) => raiseWorkOrder(t, admin, { assetId, workType: "corrective", priority: "medium", title: "Fix it", reportedOn: today }));
const take = (a: Actor, wo: string, sparePartId: string, quantity: unknown) => tx((t) => takeForWorkOrder(t, a, wo, { sparePartId, quantity }));
const giveBack = (a: Actor, wo: string, sparePartId: string, quantity: unknown) => tx((t) => returnFromWorkOrder(t, a, wo, { sparePartId, quantity }));
const onHand = async (id: string) => (await db.select({ n: spareParts.onHand }).from(spareParts).where(eq(spareParts.id, id)))[0].n;

beforeAll(async () => {
  orgId = (await resetDatabase()).id;
  admin = await actorFor((await makeUser(orgId, "super_admin", { allLocations: true })).id);
  f = await buildFixture(orgId, admin);
  techA = await actorFor((await makeUser(orgId, "technician", { scopes: [f.siteA.id] })).id);
  fmA = await actorFor((await makeUser(orgId, "facilities_manager", { scopes: [f.siteA.id] })).id);
  techB = await actorFor((await makeUser(orgId, "technician", { scopes: [f.siteB.id] })).id);
  const make = (x: Record<string, unknown>) => createAsset(db, admin, baseAsset(f, { customFields: {}, commissioningDate: addMonths(today, -60)!, usefulLifeYears: 20, ...x }), { allowDuplicates: true });
  assetA = await make({ name: "AHU A" });
  assetB = await make({ name: "AHU B", locationId: f.roomB.id });
});
afterAll(closeDb);

describe("the stock list", () => {
  it("adds a part with an opening count and reads short parts first", async () => {
    const ok = await part({ name: "ZZ enough" });
    const short = await part({ name: "ZZ short", opening: "3" });
    const none = await part({ name: "ZZ no minimum", opening: "", minLevel: "" });
    const r = await listSpareParts(db, admin, { q: "ZZ" });
    expect(r.rows.map((x) => x.id)).toEqual([short.id, ok.id, none.id]);
    expect(r.rows[2]).toMatchObject({ onHand: 0, minLevel: null });
    expect((await listSpareParts(db, admin, { q: "ZZ", show: "short" })).rows.map((x) => x.id)).toEqual([short.id]);
    expect(await stockShortCount(db, admin)).toBe(r.totals.short);
    // Exactly at the minimum is still enough.
    await tx((t) => receiveStock(t, admin, short.id, { quantity: "1" }));
    expect((await getSparePart(db, admin, short.id)).short).toBe(false);
  });

  it("refuses bad input and a second row for the same number in the same store", async () => {
    const p = await part({ code: "Same" });
    expect((await failed(part({ code: "same" })))?.fieldErrors?.code).toBeTruthy();
    await part({ code: "SAME", locationId: f.siteB.id });
    expect((await failed(part({ minLevel: "-1" })))?.fieldErrors?.minLevel).toBeTruthy();
    expect((await failed(part({ opening: "1.234" })))?.fieldErrors?.opening).toBeTruthy();
    expect((await failed(tx((t) => receiveStock(t, admin, p.id, { quantity: "" }))))?.fieldErrors?.quantity).toBeTruthy();
    expect((await failed(tx((t) => receiveStock(t, admin, p.id, { quantity: "0" }))))?.fieldErrors?.quantity).toBeTruthy();
    expect((await failed(tx((t) => countStock(t, admin, p.id, { counted: " " }))))?.fieldErrors?.counted).toBeTruthy();
    expect((await failed(tx((t) => saveSparePart(t, admin, p.id, { code: "Same", name: "Same", unit: "box", locationId: f.siteA.id }))))?.fieldErrors?.unit).toBeTruthy();
    expect(await onHand(p.id)).toBe(10);
  });

  it("deliveries and counts change the number; a different count needs a reason", async () => {
    const p = await part({ unit: "m", opening: "2.5" });
    await tx((t) => receiveStock(t, admin, p.id, { quantity: "0.1", reference: "DN-7" }));
    expect(await onHand(p.id)).toBe(2.6);
    expect((await failed(tx((t) => countStock(t, admin, p.id, { counted: "2" }))))?.fieldErrors?.note).toBeTruthy();
    await tx((t) => countStock(t, admin, p.id, { counted: "2", note: "Offcut thrown away" }));
    await tx((t) => countStock(t, admin, p.id, { counted: "2" }));
    const h = (await getSparePart(db, admin, p.id)).history;
    expect(h.map((x) => [x.kind, x.quantity, x.balance])).toEqual([["counted", 0, 2], ["counted", -0.6, 2], ["received", 0.1, 2.6], ["opening", 2.5, 2.5]]);
  });

  it("a part with stock can't be retired; a retired one can't be taken", async () => {
    const p = await part();
    expect((await failed(tx((t) => setSparePartActive(t, admin, p.id, false))))?.code).toBe("conflict");
    await tx((t) => countStock(t, admin, p.id, { counted: "0", note: "Obsolete, scrapped" }));
    await tx((t) => setSparePartActive(t, admin, p.id, false));
    expect((await failed(take(admin, (await job()).id, p.id, 1)))?.code).toBe("conflict");
    expect((await listSpareParts(db, admin, { show: "retired" })).rows.map((x) => x.id)).toContain(p.id);
  });

  it("the database refuses edits to the history, deletes, and a count below zero", async () => {
    const p = await part();
    const msg = async (q: Promise<unknown>) => q.then(() => "", (e) => String((e as { cause?: Error }).cause?.message ?? e));
    expect(await msg(db.update(stockMovements).set({ quantity: 99 }).where(eq(stockMovements.sparePartId, p.id)))).toMatch(/append-only/);
    expect(await msg(db.delete(spareParts).where(eq(spareParts.id, p.id)))).toMatch(/append-only/);
    expect(await msg(db.update(spareParts).set({ onHand: -1 }).where(eq(spareParts.id, p.id)))).toMatch(/spare_parts_not_negative/);
  });
});

describe("parts on a work order", () => {
  it("a technician takes parts, returns some, and the closed job keeps the rest on the asset's history", async () => {
    const belt = await part({ name: "V-belt B52", categoryId: f.ahu.id });
    const wo = await job();
    expect((await partOptions(db, techA, assetA.id))[0]).toMatchObject({ id: belt.id, fits: true });
    await take(techA, wo.id, belt.id, "3");
    expect((await failed(giveBack(techA, wo.id, belt.id, "4")))?.fieldErrors?.quantity).toBeTruthy();
    await giveBack(techA, wo.id, belt.id, "1");
    expect(await onHand(belt.id)).toBe(8);
    const seen = await getWorkOrder(db, techA, wo.id);
    expect(seen.parts).toMatchObject([{ partId: belt.id, used: 2 }]);
    expect(seen.updates.filter((u) => u.kind === "part").map((u) => u.note)).toEqual(["3 pcs V-belt B52 taken from stock", "1 pcs V-belt B52 returned to stock"]);
    await tx((t) => completeWorkOrder(t, techA, wo.id, { completedOn: today, workPerformed: "Changed belts." }));
    expect((await failed(take(techA, wo.id, belt.id, 1)))?.code).toBe("conflict");
    await tx((t) => verifyWorkOrder(t, admin, wo.id, null));
    expect((await failed(giveBack(techA, wo.id, belt.id, 1)))?.code).toBe("conflict");
    const ev = await db.select({ d: lifecycleEvents.description }).from(lifecycleEvents).where(and(eq(lifecycleEvents.assetId, assetA.id), eq(lifecycleEvents.eventType, "repair_completed")));
    expect(ev.map((e) => e.d).join()).toContain("Parts from stock: 2 pcs V-belt B52.");
    // The 3D parts tab now asks whether the belts were replaced, though nobody typed it on the job.
    const belts = (await assetParts(db, admin, assetA.id))!.parts.flatMap((p) => p.components).find((c) => c.key === "belts.belt")!;
    expect(belts.jobs).toMatchObject([{ number: wo.woNumber }]);
  });

  it("everything returned leaves nothing on the job; a cancelled job can still return", async () => {
    const p = await part();
    const wo = await job();
    await take(techA, wo.id, p.id, 2);
    await tx((t) => cancelWorkOrder(t, admin, wo.id, "Not needed any more"));
    await giveBack(techA, wo.id, p.id, 2);
    expect((await getWorkOrder(db, admin, wo.id)).parts).toEqual([]);
    expect(await onHand(p.id)).toBe(10);
  });

  it("never gives out more than there is, even to two people at once", async () => {
    const p = await part({ opening: "5" });
    const [a, b] = [await job(), await job()];
    const res = await Promise.all([failed(take(techA, a.id, p.id, 3)), failed(take(admin, b.id, p.id, 3))]);
    expect(res.filter(Boolean)).toHaveLength(1);
    expect(res.find(Boolean)?.message).toBe("Only 2 pcs in stock");
    expect(await onHand(p.id)).toBe(2);
    const [{ total }] = await db.select({ total: sql<number>`sum(${stockMovements.quantity})`.mapWith(Number) }).from(stockMovements).where(eq(stockMovements.sparePartId, p.id));
    expect(total).toBe(2);
  });

  it("tells the site's stock managers once, when it drops through the minimum", async () => {
    const p = await part({ opening: "5", minLevel: "4" });
    const wo = await job();
    const alerts = () => db.select({ u: notifications.userId }).from(notifications).where(and(eq(notifications.kind, "stock_short"), eq(notifications.link, `/spare-parts/${p.id}`)));
    await take(techA, wo.id, p.id, 1);
    expect(await alerts()).toEqual([]);
    await take(techA, wo.id, p.id, 1);
    await take(techA, wo.id, p.id, 1);
    expect((await alerts()).map((x) => x.u).sort()).toEqual([admin.userId, fmA.userId].sort());
  });
});

describe("who may do what", () => {
  it("another site's store is invisible; the central store is shared but managed centrally", async () => {
    const siteA = await part({ name: "Only at A" });
    const central = await part({ name: "In the middle", locationId: "" });
    expect((await failed(getSparePart(db, techB, siteA.id)))?.status).toBe(404);
    expect((await listSpareParts(db, techB, {})).rows.map((r) => r.id)).not.toContain(siteA.id);
    const wo = await job(assetB.id);
    expect((await failed(take(techB, wo.id, siteA.id, 1)))?.status).toBe(404);
    await take(techB, wo.id, central.id, 1);
    // Someone at site A sees that one went, but not which job at site B took it.
    const seen = (await getSparePart(db, techA, central.id)).history[0];
    expect(seen).toMatchObject({ kind: "used", job: { id: null, title: "" } });
    expect((await failed(tx((t) => receiveStock(t, fmA, central.id, { quantity: 1 }))))?.code).toBe("forbidden");
    expect((await failed(part({ locationId: "" }, fmA)))?.fieldErrors?.locationId).toBeTruthy();
    expect((await failed(part({ locationId: f.siteB.id }, fmA)))?.fieldErrors?.locationId).toBeTruthy();
    await part({}, fmA);
  });

  it("technicians can't change the stock list; contractors and read-only users can't take parts", async () => {
    const p = await part();
    const wo = await job();
    expect((await failed(part({}, techA)))?.code).toBe("forbidden");
    expect((await failed(tx((t) => countStock(t, techA, p.id, { counted: 1, note: "x" }))))?.code).toBe("forbidden");
    const auditor = await actorFor((await makeUser(orgId, "auditor", { allLocations: true })).id);
    expect((await failed(take(auditor, wo.id, p.id, 1)))?.code).toBe("forbidden");
    const contractor = await actorFor((await makeUser(orgId, "contractor", { scopes: [f.siteA.id] })).id);
    expect((await failed(listSpareParts(db, contractor)))?.code).toBe("forbidden");
    expect((await failed(take(contractor, wo.id, p.id, 1)))?.code).toBe("forbidden");
  });

  it("an existing organisation gets the new permissions once", async () => {
    const [role] = await db.select().from(roles).where(and(eq(roles.orgId, orgId), eq(roles.code, "super_admin")));
    const held = () => db.select().from(rolePermissions).where(and(eq(rolePermissions.roleId, role.id), eq(rolePermissions.module, "stock")));
    await db.delete(rolePermissions).where(eq(rolePermissions.module, "stock"));
    await db.update(organizations).set({ roleUpgradeLevel: 3 }).where(eq(organizations.id, orgId));
    await ensureOrganization(db, { code: "TEST", name: "Test Org" });
    expect((await held()).length).toBe(7);
  });
});
