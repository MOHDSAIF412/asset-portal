import { describe, expect, it } from "vitest";
import { callState, codesFor, gulfDay, isReactive, toCall } from "@/lib/cafm";
import { cafmSetup } from "@/server/cafm";

const base = { id: "a1", minRef: 1001, category: "Reactive", status: "Closed", startDate: "2026-11-02T21:30:00.000Z" };

describe("reading a CAFM record", () => {
  it("takes the fields the portal keeps", () => {
    const c = toCall({
      ...base,
      serviceJob: { name: "AC  not cooling" },
      asset: [{ reference: "DEMO/F001", name: "Demo hall" }],
      note: [{ text: "Cleaned filter" }, { note: "Tested" }, null],
      user: [{ name: " Tech One " }, { name: "Tech Two" }],
      slaPriority: { name: "P2" },
      time: { date: { completedAt: "2026-11-03T05:00:00.000Z" } },
    })!;
    expect(c).toMatchObject({ externalId: "a1", number: "1001", status: "Closed", title: "AC not cooling", note: "Cleaned filter Tested", technician: "Tech One, Tech Two", priority: "P2", place: { reference: "DEMO/F001", name: "Demo hall" } });
    expect(gulfDay(c.reportedAt)).toBe("2026-11-03");
  });
  it("uses the SAP number when there is one", () => {
    expect(toCall({ ...base, sap: true, reference: "SAP-9" })!.number).toBe("SAP-9");
    expect(toCall({ ...base, reference: "X-9" })!.number).toBe("1001");
  });
  it("reads the newest status from a history", () => {
    expect(toCall({ ...base, status: [{ status: "Closed", at: "2026-11-05" }, { status: "Open", at: "2026-11-02" }] })!.status).toBe("Closed");
    expect(toCall({ ...base, status: undefined, lastStatusObj: { status: "Accepted" } })!.status).toBe("Accepted");
  });
  it("survives missing and malformed parts", () => {
    expect(toCall({ ...base, asset: "?", note: {}, user: null, time: 5 })).toMatchObject({ place: null, note: null, technician: null, completedAt: null, title: "Reactive call 1001" });
    expect(toCall({ ...base, time: { date: { completedAt: "2026-01-01T00:00:00Z" } } })!.completedAt).toBeNull();
    for (const bad of [null, "x", {}, { ...base, id: "" }, { ...base, startDate: "soon" }]) expect(toCall(bad)).toBeNull();
  });
  it("keeps only reactive work", () => {
    expect(isReactive({ category: " reactive " })).toBe(true);
    expect(isReactive({ category: "Preventive" })).toBe(false);
    expect(isReactive(null)).toBe(false);
  });
  it("treats an unknown status as open", () => {
    expect(["Completed", "closed", "Cancelled", "Rejected", "On Hold", "Something new"].map(callState)).toEqual(["done", "done", "dropped", "dropped", "open", "open"]);
  });
  it("tries the whole reference, then its last part", () => {
    expect(codesFor("DEMO/F001")).toEqual(["demo/f001", "f001"]);
    expect(codesFor("F001")).toEqual(["f001"]);
  });
});

describe("connection settings", () => {
  const env = { CAFM_API_URL: "https://cafm.example/api/", CAFM_COMPANY_ID: "c1", CAFM_USERNAME: "u", CAFM_PASSWORD: "p" };
  it("needs all four settings, the company included", () => {
    expect(cafmSetup(env)).toEqual({ config: { url: "https://cafm.example/api", company: "c1", username: "u", password: "p" } });
    expect(cafmSetup({ ...env, CAFM_COMPANY_ID: " " })).toEqual({ off: expect.stringContaining("CAFM_COMPANY_ID") });
  });
  it("stays off on an online portal until it is allowed there", () => {
    expect(cafmSetup({ ...env, PORTAL_ONLINE: "true" })).toHaveProperty("off");
    expect(cafmSetup({ ...env, PORTAL_ONLINE: "true", CAFM_ALLOW_ONLINE: "true" })).toHaveProperty("config");
  });
  it("never sends the password over plain http", () => {
    expect(cafmSetup({ ...env, CAFM_API_URL: "http://cafm.example/api" })).toHaveProperty("off");
    expect(cafmSetup({ ...env, CAFM_API_URL: "cafm.example" })).toHaveProperty("off");
  });
});
