import { describe, it, expect } from "vitest";
import { escalate, straightLine } from "@/lib/finance";

describe("straight-line depreciation", () => {
  it("depreciates evenly to the residual value and stops at the end of life", () => {
    const d = straightLine({ base: 100_000, residualPct: 10, lifeYears: 10, start: "2020-01-01", asOf: "2025-01-01" });
    expect(d.known).toBe(true);
    if (!d.known) return;
    expect(d.annual).toBe(9000);
    expect(d.residual).toBe(10_000);
    expect(d.accumulated).toBeGreaterThan(44_900);
    expect(d.accumulated).toBeLessThan(45_100);
    const end = straightLine({ base: 100_000, residualPct: 10, lifeYears: 10, start: "2000-01-01", asOf: "2025-01-01" });
    expect(end.known && end.bookValue).toBe(10_000);
  });
  it("a start date in the future means nothing depreciated yet", () => {
    const d = straightLine({ base: 5000, residualPct: 0, lifeYears: 5, start: "2030-01-01", asOf: "2025-01-01" });
    expect(d.known && d.bookValue).toBe(5000);
  });
  it("says what is missing instead of guessing", () => {
    const d = straightLine({ base: null, residualPct: 0, lifeYears: null, start: null, asOf: "2025-01-01" });
    expect(d.known).toBe(false);
    expect(!d.known && d.missing.length).toBe(3);
  });
});

describe("cost escalation", () => {
  it("compounds yearly and never discounts the past", () => {
    expect(escalate(100_000, 5, 2)).toBe(110_250);
    expect(escalate(100_000, 5, -3)).toBe(100_000);
    expect(escalate(100_000, 0, 9)).toBe(100_000);
  });
});
