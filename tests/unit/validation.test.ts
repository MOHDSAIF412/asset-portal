import { describe, it, expect } from "vitest";
import { assetInputSchema, validateCustomFields } from "@/server/validation/asset";
import { normaliseDate, normaliseEnum } from "@/server/services/import-export";
import { MAINTENANCE_CLASS, OPERATIONAL_STATUS } from "@/lib/domain";
import { diffRecords } from "@/lib/diff";
import { SYSTEM_ROLES, isPermission } from "@/lib/permissions";
import { passwordProblem, hashPassword, verifyPassword } from "@/server/auth/password";

const ok = {
  name: "AHU",
  categoryId: "00000000-0000-4000-8000-000000000001",
  locationId: "00000000-0000-4000-8000-000000000002",
  maintenanceClass: "maintainable",
};
const errs = (input: Record<string, unknown>) => {
  const r = assetInputSchema.safeParse(input);
  return r.success ? {} : Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), i.message]));
};

describe("asset validation", () => {
  it("accepts a minimal maintainable asset and applies defaults", () => {
    const r = assetInputSchema.parse(ok);
    expect(r.operationalStatus).toBe("in_service");
    expect(r.condition).toBe("not_assessed");
    expect(r.criticality).toBe("medium");
    expect(r.maintenanceStrategy).toBe("none");
    expect(r.currency).toBe("AED");
  });
  it("requires name, category, location and maintenance class", () => {
    const e = errs({});
    expect(Object.keys(e)).toEqual(expect.arrayContaining(["name", "categoryId", "locationId", "maintenanceClass"]));
  });
  it("blocks PPM on non-maintainable assets", () => {
    expect(errs({ ...ok, maintenanceClass: "non_maintainable", ppmRequired: true, maintenanceFrequency: "Monthly" }).ppmRequired).toMatch(/Non-maintainable/);
    expect(errs({ ...ok, maintenanceClass: "non_maintainable", maintenanceStrategy: "ppm" }).maintenanceStrategy).toMatch(/Non-maintainable/);
    expect(errs({ ...ok, maintenanceClass: "non_maintainable", maintenanceStrategy: "run_to_failure" })).toEqual({});
  });
  it("requires frequency when PPM is required, and PPM required when strategy is PPM", () => {
    expect(errs({ ...ok, ppmRequired: true }).maintenanceFrequency).toBeDefined();
    expect(errs({ ...ok, maintenanceStrategy: "ppm" }).ppmRequired).toBeDefined();
  });
  it("checks date order and status/date consistency", () => {
    expect(errs({ ...ok, installationDate: "2020-01-02", commissioningDate: "2020-01-01" }).commissioningDate).toBeDefined();
    expect(errs({ ...ok, warrantyStartDate: "2021-01-01", warrantyExpiryDate: "2020-01-01" }).warrantyExpiryDate).toBeDefined();
    expect(errs({ ...ok, operationalStatus: "disposed" }).disposalDate).toBeDefined();
    expect(errs({ ...ok, installationDate: "2020-02-30" }).installationDate).toBeDefined();
  });
  it("treats blank strings as empty and parses money with commas", () => {
    const r = assetInputSchema.parse({ ...ok, serialNumber: "  ", purchaseCost: "1,250.555" });
    expect(r.serialNumber).toBeNull();
    expect(r.purchaseCost).toBe(1250.56);
  });
  it("needs both GPS coordinates or neither", () => {
    expect(errs({ ...ok, gpsLat: 25.2 }).gpsLng).toBeDefined();
  });
});

describe("custom fields", () => {
  const defs = [
    { key: "capacity_tr", label: "Capacity", fieldType: "number" as const, required: true, options: null },
    { key: "refrigerant", label: "Refrigerant", fieldType: "select" as const, required: false, options: ["R134a", "R410A"] },
    { key: "tested", label: "Tested", fieldType: "boolean" as const, required: false, options: null },
  ];
  it("validates types, options and required fields", () => {
    const r = validateCustomFields(defs, { capacity_tr: "400", refrigerant: "r410a", tested: "yes" });
    expect(r.errors).toEqual({});
    expect(r.values).toEqual({ capacity_tr: 400, refrigerant: "R410A", tested: true });
    const bad = validateCustomFields(defs, { refrigerant: "R22", stray: "x" });
    expect(Object.keys(bad.errors).sort()).toEqual(["capacity_tr", "refrigerant", "stray"]);
  });
});

describe("import normalisers", () => {
  it("reads UAE day-first dates and ISO dates", () => {
    expect(normaliseDate("17/12/2026")).toBe("2026-12-17");
    expect(normaliseDate("1-2-2020")).toBe("2020-02-01");
    expect(normaliseDate("2020-02-01")).toBe("2020-02-01");
    expect(normaliseDate("31/02/2020")).toBe("invalid");
    expect(normaliseDate("")).toBeNull();
  });
  it("maps labels, keys and shorthand to enum values", () => {
    expect(normaliseEnum(MAINTENANCE_CLASS, "Non-maintainable")).toBe("non_maintainable");
    expect(normaliseEnum(MAINTENANCE_CLASS, "NM")).toBe("non_maintainable");
    expect(normaliseEnum(OPERATIONAL_STATUS, "under repair")).toBe("under_repair");
    expect(normaliseEnum(OPERATIONAL_STATUS, "broken")).toBe("invalid");
  });
});

describe("audit diff", () => {
  it("reports only changed fields and treats blank as null", () => {
    expect(diffRecords({ a: 1, b: "", c: { x: 1 } }, { a: 2, b: null, c: { x: 1 } })).toEqual({ a: { from: 1, to: 2 } });
  });
});

describe("permissions and passwords", () => {
  it("system roles only use known permissions; auditor is read-only; contractor is limited", () => {
    for (const r of SYSTEM_ROLES) expect(r.permissions.every(isPermission)).toBe(true);
    const auditor = SYSTEM_ROLES.find((r) => r.code === "auditor")!;
    expect(auditor.permissions.every((p) => p.endsWith(":view"))).toBe(true);
    const contractor = SYSTEM_ROLES.find((r) => r.code === "contractor")!;
    expect(contractor.permissions).not.toContain("assets:edit");
    expect(contractor.allLocationsDefault).toBe(false);
  });
  it("enforces password rules and verifies scrypt hashes", async () => {
    expect(passwordProblem("short1")).toBeTruthy();
    expect(passwordProblem("longpassword")).toBeTruthy();
    expect(passwordProblem("longpassword1")).toBeNull();
    const h = await hashPassword("Correct-horse-1");
    expect(h.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("Correct-horse-1", h)).toBe(true);
    expect(await verifyPassword("wrong-horse-1", h)).toBe(false);
    expect(await verifyPassword("x", null)).toBe(false);
  });
});
