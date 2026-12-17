import { describe, it, expect } from "vitest";
import { addYears, assetAgeYears, ageStart, expectedReplacementDate, formatAge, parseIsoDate, warrantyStatus } from "@/lib/dates";

describe("asset age", () => {
  it("prefers commissioning, then in-service, then installation, then acquisition", () => {
    expect(ageStart({ commissioningDate: "2015-01-01", inServiceDate: "2014-01-01", installationDate: "2013-01-01" })?.basis).toBe("commissioning");
    expect(ageStart({ inServiceDate: "2014-01-01", installationDate: "2013-01-01" })?.basis).toBe("in_service");
    expect(ageStart({ installationDate: "2013-01-01", acquisitionDate: "2012-01-01" })?.basis).toBe("installation");
    expect(ageStart({ acquisitionDate: "2012-01-01" })?.basis).toBe("acquisition");
  });
  it("returns null (Unknown) when no date is recorded - never invents an age", () => {
    expect(assetAgeYears({})).toBeNull();
    expect(formatAge(assetAgeYears({}))).toBe("Unknown");
  });
  it("calculates age in years to one decimal, rounding down", () => {
    expect(assetAgeYears({ commissioningDate: "2016-12-17" }, "2026-12-17")).toBe(10);
    expect(assetAgeYears({ commissioningDate: "2016-06-17" }, "2026-12-17")).toBe(10.5);
  });
  it("is unknown when the start date is in the future", () => {
    expect(assetAgeYears({ commissioningDate: "2030-01-01" }, "2026-12-17")).toBeNull();
  });
  it("rejects impossible dates", () => {
    expect(parseIsoDate("2026-02-30")).toBeNull();
    expect(parseIsoDate("17/12/2026")).toBeNull();
  });
  it("formats ages under a year in months", () => {
    expect(formatAge(0.5)).toBe("6 months");
  });
});

describe("expected replacement date", () => {
  it("uses the manual date when set", () => {
    expect(expectedReplacementDate({ expectedReplacementDate: "2030-01-01", commissioningDate: "2010-01-01", usefulLifeYears: 20 })).toEqual({ date: "2030-01-01", source: "manual" });
  });
  it("calculates service start + useful life", () => {
    expect(expectedReplacementDate({ commissioningDate: "2012-05-01", usefulLifeYears: 20 })).toEqual({ date: "2032-05-01", source: "calculated" });
    expect(expectedReplacementDate({ commissioningDate: "2012-05-01", usefulLifeYears: 7.5 })).toEqual({ date: "2019-11-01", source: "calculated" });
  });
  it("is unknown without a start date or a life", () => {
    expect(expectedReplacementDate({ usefulLifeYears: 20 }).source).toBe("unknown");
    expect(expectedReplacementDate({ commissioningDate: "2012-05-01" }).source).toBe("unknown");
  });
  it("clamps 29 February", () => {
    expect(addYears("2020-02-29", 1)).toBe("2021-02-28");
  });
});

describe("warranty status", () => {
  it("classifies", () => {
    expect(warrantyStatus(null, null, "2026-12-17")).toBe("none");
    expect(warrantyStatus("2020-01-01", "2025-01-01", "2026-12-17")).toBe("expired");
    expect(warrantyStatus("2026-01-01", "2027-01-31", "2026-12-17")).toBe("expiring");
    expect(warrantyStatus("2026-01-01", "2029-01-01", "2026-12-17")).toBe("active");
    expect(warrantyStatus("2027-01-01", "2029-01-01", "2026-12-17")).toBe("not_started");
  });
});
