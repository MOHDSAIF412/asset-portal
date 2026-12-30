import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, db } from "@/server/db";
import { assets, cafmCalls, cafmPlaces, cafmSync, contractors, users, workOrders } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { createAsset } from "@/server/services/assets";
import { createNode } from "@/server/services/locations";
import { breakdownDates } from "@/server/services/lifecycle";
import { recordPastService } from "@/server/services/work-orders";
import { equipmentFor, getCall, listCalls, recordCall, setCallPlace, setNoAsset, syncCafmIfDue, syncCafmNow, syncState } from "@/server/services/cafm-calls";
import { toAppError } from "@/server/errors";
import { actorFor, baseAsset, buildFixture, makeUser, resetDatabase } from "./helpers";

/** A made-up CAFM with the two endpoints the portal uses. */
type Rec = Record<string, unknown> & { startDate: string };
let records: Rec[] = [];
let mode: "ok" | "down" | "short" = "ok";
const seen: { path: string; body: Record<string, never> }[] = [];
let server: Server;

let orgId: string;
let admin: Actor, techA: Actor, contractor: Actor;
let f: Awaited<ReturnType<typeof buildFixture>>;
let assetA: { id: string }, assetB: { id: string };
const failed = (p: Promise<unknown>) => p.then(() => null, (e) => toAppError(e));
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const rec = (id: string, days: number, x: Record<string, unknown> = {}): Rec => ({
  id, minRef: `N${id}`, category: "Reactive", status: "Closed", startDate: ago(days),
  serviceJob: { name: `Job ${id}` }, note: [{ text: `Done ${id}` }], asset: [{ reference: "DEMO/SITEA", name: "Demo site A" }],
  time: { date: { completedAt: ago(days - 1) } }, ...x,
});
const all = (a = admin) => listCalls(db, a, { show: "all", page: 1 });
const idOf = async (ext: string) => (await db.select().from(cafmCalls).where(eq(cafmCalls.externalId, ext)))[0].id;
const record = (a: Actor, id: string, input: unknown) => db.transaction((t) => recordCall(t, a, id, input));

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c)).on("end", () => {
      const body = JSON.parse(raw);
      seen.push({ path: `${req.method} ${req.url}`, body });
      const send = (status: number, json: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(json));
      if (mode === "down") return send(503, {});
      if (req.url === "/api/auth/login") return body.password === "right" ? send(200, { data: { accessToken: "tok" } }) : send(401, {});
      if (req.headers.authorization !== "Bearer tok") return send(401, {});
      const hits = records.filter((r) => r.startDate >= body.startDate.gte && r.startDate < body.startDate.lt);
      const skip = Number(body.skip);
      send(200, { totalRecords: hits.length, data: mode === "short" && skip ? [] : hits.slice(skip, skip + Number(body.limit)) });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  Object.assign(process.env, { CAFM_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`, CAFM_COMPANY_ID: "demo-co", CAFM_USERNAME: "viewer", CAFM_PASSWORD: "right" });
  delete process.env.PORTAL_ONLINE;

  orgId = (await resetDatabase()).id;
  admin = await actorFor((await makeUser(orgId, "super_admin", { allLocations: true })).id);
  f = await buildFixture(orgId, admin);
  techA = await actorFor((await makeUser(orgId, "engineer", { scopes: [f.siteA.id] })).id);
  const [co] = await db.insert(contractors).values({ orgId, code: "C1", name: "Contractor One" } as never).returning();
  const cu = await makeUser(orgId, "contractor", { scopes: [f.siteA.id] });
  await db.update(users).set({ contractorId: co.id }).where(eq(users.id, cu.id));
  contractor = await actorFor(cu.id);
  const make = (x: Record<string, unknown>) => createAsset(db, admin, baseAsset(f, { customFields: {}, ...x }), { allowDuplicates: true });
  assetA = await make({ name: "AHU A" });
  assetB = await make({ name: "AHU B", locationId: f.roomB.id });
});
beforeEach(async () => {
  mode = "ok";
  seen.length = 0;
  records = [];
  process.env.CAFM_PASSWORD = "right";
  await db.delete(cafmCalls);
  await db.delete(cafmPlaces);
  await db.delete(cafmSync);
});
afterAll(async () => {
  server.close();
  await closeDb();
});

describe("reading the CAFM", () => {
  it("keeps only reactive calls, asks for one company, and only ever signs in and lists", async () => {
    records = [rec("1", 5), rec("2", 200), rec("ppm", 5, { category: "Preventive" }), rec("bad", 5, { minRef: null })];
    expect(await syncCafmNow(db, admin)).toEqual({ read: 4, reactive: 2, unreadable: 1 });
    expect((await all()).rows.map((r) => r.call.number)).toEqual(["N1", "N2"]);
    expect([...new Set(seen.map((s) => s.path))]).toEqual(["POST /api/auth/login", "POST /api/work-order/list"]);
    expect(seen[1].body).toMatchObject({ namespace: "demo-co" });
  });
  it("reads every page", async () => {
    records = Array.from({ length: 1203 }, (_, i) => rec(`p${i}`, 3));
    expect((await syncCafmNow(db, admin)).reactive).toBe(1203);
    expect((await all()).total).toBe(1203);
  });
  it("updates a call instead of adding it twice, and keeps what the portal added", async () => {
    records = [rec("1", 5, { status: "Open" }), rec("old", 90, { status: "On Hold" })];
    await syncCafmNow(db, admin);
    await db.transaction(async (t) => setNoAsset(t, admin, await idOf("1"), true));
    records = [rec("1", 5), rec("old", 90)];
    await syncCafmNow(db, admin);
    // "old" is past the 30 days, but was still open, so the second read went back for it.
    expect((await all()).rows.map((r) => [r.call.externalId, r.call.status, r.call.noAsset])).toEqual([["1", "Closed", true], ["old", "Closed", false]]);
  });
  it("saves nothing from a short read, and says so", async () => {
    records = Array.from({ length: 600 }, (_, i) => rec(`s${i}`, 3));
    mode = "short";
    expect((await failed(syncCafmNow(db, admin)))?.message).toContain("500 of 600");
    expect((await all()).total).toBe(0);
    expect((await syncState(db, admin)).error).toContain("500 of 600");
    mode = "ok";
    await syncCafmNow(db, admin);
    expect((await syncState(db, admin)).error).toBeNull();
  });
  it("tells a wrong login from a CAFM that is down", async () => {
    process.env.CAFM_PASSWORD = "wrong";
    expect((await failed(syncCafmNow(db, admin)))?.message).toContain("refused the login");
    mode = "down";
    expect((await failed(syncCafmNow(db, admin)))?.message).toContain("503");
  });
  it("runs in the background once per interval, and never twice at once", async () => {
    records = [rec("1", 5)];
    const both = await Promise.all([syncCafmIfDue(db), syncCafmIfDue(db)]);
    expect(both.filter(Boolean)).toHaveLength(1);
    expect(await syncCafmIfDue(db)).toBeNull();
    await db.update(cafmSync).set({ startedAt: new Date(Date.now() - 61 * 60_000) });
    expect(await syncCafmIfDue(db)).not.toBeNull();
    await db.update(cafmSync).set({ running: true, startedAt: new Date() });
    expect((await failed(syncCafmNow(db, admin)))?.status).toBe(409);
  });
  it("does nothing on an online portal", async () => {
    process.env.PORTAL_ONLINE = "true";
    try {
      expect(await syncCafmIfDue(db)).toBeNull();
      expect((await failed(syncCafmNow(db, admin)))?.status).toBe(409);
      expect(seen).toHaveLength(0);
    } finally {
      delete process.env.PORTAL_ONLINE;
    }
  });
});

describe("places and who sees what", () => {
  it("matches a place by its code, and leaves an ambiguous one alone", async () => {
    const twin = (parentId: string) => createNode(db, admin, { parentId, levelId: f.roomA.levelId, code: "TWIN", name: "Twin" });
    await twin(f.siteA.id);
    await twin(f.siteB.id);
    records = [rec("1", 5), rec("2", 5, { asset: [{ reference: "DEMO/TWIN", name: "Twin" }] })];
    await syncCafmNow(db, admin);
    const places = Object.fromEntries((await db.select().from(cafmPlaces)).map((p) => [p.reference, p.locationId]));
    expect(places).toEqual({ "DEMO/SITEA": f.siteA.id, "DEMO/TWIN": null });
  });
  it("remembers a location a person chose, for later calls too", async () => {
    records = [rec("1", 5, { asset: [{ reference: "DEMO/F99", name: "Hall" }] })];
    await syncCafmNow(db, admin);
    expect((await all(techA)).total).toBe(0);
    const id = await idOf("1");
    expect((await failed(setCallPlace(db, techA, id, f.siteA.id)))?.status).toBe(403);
    await setCallPlace(db, admin, id, f.siteA.id);
    records.push(rec("2", 4, { asset: [{ reference: "DEMO/F99", name: "Hall" }] }));
    await syncCafmNow(db, admin);
    expect((await all(techA)).total).toBe(2);
  });
  it("hides other sites' calls, and all calls from contractors", async () => {
    records = [rec("a", 5), rec("b", 5, { asset: [{ reference: "DEMO/SITEB", name: "B" }] }), rec("none", 5, { asset: [] })];
    await syncCafmNow(db, admin);
    const r = await all(techA);
    expect([r.rows.map((x) => x.call.externalId), r.totals.all]).toEqual([["a"], 1]);
    expect((await failed(getCall(db, techA, await idOf("b"))))?.status).toBe(404);
    expect((await failed(all(contractor)))?.status).toBe(403);
  });
});

describe("putting a call in an asset's history", () => {
  beforeEach(async () => {
    records = [rec("1", 5), rec("open", 3, { status: "In Progress" })];
    await syncCafmNow(db, admin);
  });
  it("offers the equipment at the call's place", async () => {
    const c = await getCall(db, admin, await idOf("1"));
    expect((await equipmentFor(db, admin, c.path, "")).map((a) => a.id)).toEqual([assetA.id]);
    expect((await equipmentFor(db, techA, c.path, "AHU")).map((a) => a.id)).toEqual([assetA.id]);
  });
  it("counts a stoppage as one breakdown, once", async () => {
    const id = await idOf("1");
    const count = async () => (await breakdownDates(db, eq(assets.id, assetA.id))).length;
    const before = await count();
    const both = await Promise.all([1, 2].map(() => failed(record(techA, id, { assetId: assetA.id, stopped: "yes" }))));
    expect(both.map((e) => e?.status ?? 0).sort()).toEqual([0, 409]);
    expect(await count()).toBe(before + 1);
    const [wo] = await db.select().from(workOrders).where(eq(workOrders.id, (await getCall(db, admin, id)).record!.id));
    expect(wo).toMatchObject({ workType: "breakdown", status: "closed", isHistorical: true, externalRef: "N1", workPerformed: "Done 1", assetId: assetA.id });
    expect((await failed(setNoAsset(db, admin, id, true)))?.status).toBe(409);
  });
  it("uses the record someone already typed in for that call", async () => {
    records = [rec("typed", 5)];
    await syncCafmNow(db, admin);
    const day = ago(5).slice(0, 10);
    const wo = await recordPastService(db, admin, { assetId: assetA.id, workType: "reactive", title: "Typed by hand", externalRef: "Ntyped", completedOn: day, workPerformed: "Fixed" });
    await record(admin, await idOf("typed"), { assetId: assetA.id, stopped: "no" });
    expect((await getCall(db, admin, await idOf("typed"))).record!.id).toBe(wo.id);
  });
  it("refuses open calls, other sites' equipment and missing answers", async () => {
    expect((await failed(record(admin, await idOf("open"), { assetId: assetA.id, stopped: "no" })))?.status).toBe(409);
    expect((await failed(record(techA, await idOf("1"), { assetId: assetB.id, stopped: "no" })))?.status).toBe(404);
    expect((await failed(record(admin, await idOf("1"), {})))?.fieldErrors).toHaveProperty("stopped");
  });
});
