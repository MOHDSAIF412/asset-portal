import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, closeDb } from "@/server/db";
import { assetEvaluations, lifecycleEvents, partRecords } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { archiveAsset, createAsset } from "@/server/services/assets";
import { addPartRecord, assetParts, voidPartRecord } from "@/server/services/parts";
import { saveSparePart } from "@/server/services/stock";
import { recordPastService } from "@/server/services/work-orders";
import { toAppError } from "@/server/errors";
import { addDays, addMonths, todayIso } from "@/lib/dates";
import { resetDatabase, makeUser, actorFor, buildFixture, baseAsset } from "./helpers";

let orgId: string;
let admin: Actor;
let f: Awaited<ReturnType<typeof buildFixture>>;
const today = todayIso();
const yearsAgo = (n: number) => addMonths(today, -12 * n)!;
const fields = async (p: Promise<unknown>) => p.then(() => null, (e) => toAppError(e));
const ahu = (extra: Record<string, unknown> = {}) => createAsset(db, admin, baseAsset(f, { customFields: {}, commissioningDate: yearsAgo(10), usefulLifeYears: 20, ...extra }), { allowDuplicates: true });
const part = async (id: string, key: string, actor = admin) => (await assetParts(db, actor, id))!.parts.find((p) => p.key === key)!;

beforeAll(async () => {
  orgId = (await resetDatabase()).id;
  admin = await actorFor((await makeUser(orgId, "super_admin", { allLocations: true })).id);
  f = await buildFixture(orgId, admin);
});
afterAll(closeDb);

describe("parts of an asset", () => {
  it("uses the category to choose the drawing and the environment setting to shorten lives", async () => {
    const a = await ahu({ name: "Unit 7", environment: "harsh" });
    const v = (await assetParts(db, admin, a.id))!;
    expect(v.model.key).toBe("ahu");
    expect(await part(a.id, "coil")).toMatchObject({ lifeYears: 16, status: "within_life", evidence: "age" });
    expect(await part(a.id, "bearings")).toMatchObject({ status: "past_life", evidence: "age" });
    const desk = await ahu({ name: "Desk", categoryId: f.ff.id, subcategoryId: null });
    expect(await assetParts(db, admin, desk.id)).toBeNull();
  });

  it("a check, then a replacement, then a void each change the part, and leave the health score alone", async () => {
    const a = await ahu({ name: "AHU parts" });
    const before = (await db.select().from(assetEvaluations).where(eq(assetEvaluations.assetId, a.id)))[0];
    await addPartRecord(db, admin, a.id, { partKey: "motor", kind: "check", state: "not_usable", doneOn: addDays(today, -20), notes: "Windings burnt" });
    expect(await part(a.id, "motor")).toMatchObject({ status: "not_usable", evidence: "checked" });
    const r = await addPartRecord(db, admin, a.id, { partKey: "motor", kind: "replacement", state: "poor", doneOn: addDays(today, -10), reference: "PO-9" });
    expect(r.state).toBeNull();
    expect(await part(a.id, "motor")).toMatchObject({ status: "within_life", replaced: true });
    await voidPartRecord(db, admin, r.id, "Wrong asset entered");
    const m = await part(a.id, "motor");
    expect(m.status).toBe("not_usable");
    expect(m.history).toHaveLength(2);
    const events = await db.select({ t: lifecycleEvents.eventType, d: lifecycleEvents.description }).from(lifecycleEvents).where(eq(lifecycleEvents.assetId, a.id));
    expect(events).toContainEqual({ t: "component_replaced", d: "Fan motor replaced" });
    expect(events).toContainEqual({ t: "note", d: "Fan motor checked: not usable. Windings burnt" });
    const after = (await db.select().from(assetEvaluations).where(eq(assetEvaluations.assetId, a.id)))[0];
    expect(after.health).toBe(before.health);
  });

  it("refuses bad input", async () => {
    const a = await ahu({ name: "AHU input" });
    const add = (x: Record<string, unknown>) => fields(addPartRecord(db, admin, a.id, { partKey: "coil", kind: "check", state: "good", doneOn: today, ...x }));
    expect((await add({ state: null }))?.fieldErrors?.state).toBeTruthy();
    expect((await add({ state: "not_usable" }))?.fieldErrors?.notes).toBeTruthy();
    expect((await add({ doneOn: addDays(today, 1) }))?.fieldErrors?.doneOn).toBeTruthy();
    expect((await add({ doneOn: yearsAgo(11) }))?.fieldErrors?.doneOn).toBeTruthy();
    expect((await add({ partKey: "compressor" }))?.fieldErrors?.partKey).toBeTruthy();
    await archiveAsset(db, admin, a.id, "Entered twice");
    expect((await add({}))?.code).toBe("conflict");
  });

  it("records are append-only in the database", async () => {
    const a = await ahu({ name: "AHU guard" });
    const r = await addPartRecord(db, admin, a.id, { partKey: "coil", kind: "check", state: "good", doneOn: today });
    const fails = async (q: Promise<unknown>) => q.then(() => "", (e) => String((e as { cause?: Error }).cause?.message ?? e));
    expect(await fails(db.update(partRecords).set({ state: "poor" }).where(eq(partRecords.id, r.id)))).toMatch(/append-only/);
    expect(await fails(db.delete(partRecords).where(eq(partRecords.id, r.id)))).toMatch(/append-only/);
    expect(await fails(db.execute(sql`insert into part_records (asset_id, part_key, kind, done_on, recorded_by) values (${a.id}, 'coil', 'check', ${today}, ${admin.userId})`))).toMatch(/part_records_kind/);
  });

  it("a job that names a part is a question, not an answer, until someone records it", async () => {
    const a = await ahu({ name: "AHU jobs" });
    const wo = await recordPastService(db, admin, { assetId: a.id, workType: "corrective", title: "Belt squeal", completedOn: yearsAgo(1), workPerformed: "Changed belts", partsReplaced: "2 x V-belts" });
    let b = await part(a.id, "belts");
    expect(b).toMatchObject({ status: "unknown", jobs: [] });
    expect(b.components.find((c) => c.key === "belts.belt")).toMatchObject({ jobs: [{ number: wo.woNumber }] });
    await addPartRecord(db, admin, a.id, { partKey: "belts", kind: "replacement", doneOn: yearsAgo(1), reference: wo.woNumber });
    b = await part(a.id, "belts");
    expect(b).toMatchObject({ status: "within_life", jobs: [] });
  });

  it("records a component on its own, under its part's name", async () => {
    const a = await ahu({ name: "AHU component" });
    const r = await addPartRecord(db, admin, a.id, { partKey: "motor.windings", kind: "check", state: "poor", doneOn: today });
    const m = await part(a.id, "motor");
    expect(m).toMatchObject({ status: "within_life", history: [] });
    expect(m.components.find((c) => c.key === "motor.windings")).toMatchObject({ status: "poor", follows: false, history: [{ id: r.id }] });
    expect((await fields(addPartRecord(db, admin, a.id, { partKey: "motor.nothing", kind: "check", state: "good", doneOn: today })))?.fieldErrors?.partKey).toBeTruthy();
    await voidPartRecord(db, admin, r.id, "Wrong asset entered");
    const events = await db.select({ d: lifecycleEvents.description }).from(lifecycleEvents).where(eq(lifecycleEvents.assetId, a.id));
    expect(events.map((e) => e.d)).toEqual(expect.arrayContaining(["Fan motor, motor windings checked: poor", expect.stringMatching(/\(Fan motor, motor windings\) voided/)]));
  });

  it("lists matching spares, only for those who may see stock, and only for this kind of asset", async () => {
    const a = await ahu({ name: "AHU spares" });
    await saveSparePart(db, admin, null, { code: "SP-VB", name: "V-belt SPA 1250", unit: "pcs", opening: 3, minLevel: 4 });
    await saveSparePart(db, admin, null, { code: "SP-VB-FF", name: "V-belt for a treadmill", unit: "pcs", opening: 1, categoryId: f.ff.id });
    const b = await part(a.id, "belts");
    expect(b.spares?.map((s) => s.code)).toEqual(["SP-VB"]);
    expect(b.components.find((c) => c.key === "belts.belt")!.spares).toMatchObject([{ code: "SP-VB", onHand: 3, short: true }]);
    expect((await part(a.id, "coil")).spares).toEqual([]);
    const blind = { ...admin, permissions: new Set([...admin.permissions].filter((p) => !p.startsWith("stock:"))) } as Actor;
    expect((await part(a.id, "belts", blind)).spares).toBeNull();
  });

  it("follows permissions and sites", async () => {
    const a = await ahu({ name: "AHU rights" });
    const input = { partKey: "coil", kind: "check", state: "good", doneOn: today };
    const auditor = await actorFor((await makeUser(orgId, "auditor")).id);
    expect(await part(a.id, "coil", auditor)).toBeTruthy();
    expect((await fields(addPartRecord(db, auditor, a.id, input)))?.code).toBe("forbidden");
    const helpdesk = await actorFor((await makeUser(orgId, "helpdesk")).id);
    expect((await fields(assetParts(db, helpdesk, a.id)))?.code).toBe("forbidden");
    const elsewhere = await actorFor((await makeUser(orgId, "engineer", { scopes: [f.siteB.id] })).id);
    expect((await fields(assetParts(db, elsewhere, a.id)))?.status).toBe(404);
    expect((await fields(addPartRecord(db, elsewhere, a.id, input)))?.status).toBe(404);
    const tech = await actorFor((await makeUser(orgId, "technician", { scopes: [f.siteA.id] })).id);
    const r = await addPartRecord(db, tech, a.id, input);
    expect((await fields(voidPartRecord(db, tech, r.id, "Changed my mind")))?.code).toBe("forbidden");
  });
});
