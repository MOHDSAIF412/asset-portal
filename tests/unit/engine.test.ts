import { describe, it, expect } from "vitest";
import { evaluate, resolveSettings, DEFAULT_ENGINE_SETTINGS, type EngineInput } from "@/lib/engine";

const base: EngineInput = {
  today: "2026-12-17",
  retired: false,
  maintainable: true,
  ppmRequired: true,
  maintenanceFrequency: "Quarterly",
  serviceStart: "2016-12-17",
  designLifeYears: 20,
  environment: "indoor",
  conditionGrade: 2,
  conditionDate: "2026-06-01",
  criticality: "medium",
  replacementCost: 100_000,
  ppmDates: ["2026-03-01", "2026-06-01", "2026-09-01", "2026-12-01"],
  breakdownDates: [],
  repairCosts: [],
  warrantyEnd: null,
  lastInspection: null,
  overdueInspections: [],
};
const ev = (o: Partial<EngineInput> = {}) => evaluate({ ...base, ...o });

describe("lifecycle engine", () => {
  it("a healthy mid-life asset: keep in service, score from all four parts", () => {
    const r = ev();
    expect(r.ageYears).toBe(10);
    expect(r.lifeUsed).toBe(0.5);
    expect(r.stage).toBe("useful_life");
    expect(r.recommendation).toBe("maintain");
    // condition 75, life 50, ppm 100, reliability 100 → (40*75 + 25*50 + 20*100 + 15*100)/100
    expect(r.scores).toEqual({ condition: 75, life: 50, ppm: 100, reliability: 100 });
    expect(r.health).toBe(78);
    expect(r.ppm?.next).toBe("2027-03-01");
  });
  it("environment factor shortens design life", () => {
    const r = ev({ environment: "harsh" });
    expect(r.adjustedLifeYears).toBe(16);
    expect(r.lifeUsed).toBeCloseTo(0.625, 3);
    expect(r.stage).toBe("ageing");
  });
  it("plans replacement at 85% of life and replaces when beyond life and poor", () => {
    expect(ev({ serviceStart: "2009-12-17" }).recommendation).toBe("plan");
    const r = ev({ serviceStart: "2004-12-17", conditionGrade: 4 });
    expect(r.stage).toBe("beyond_design_life");
    expect(r.recommendation).toBe("replace");
    expect(r.replacementYear).toBe(2026);
  });
  it("grade 5 means replace now; grade 3 early in life means overhaul", () => {
    expect(ev({ conditionGrade: 5 }).recommendation).toBe("replace");
    expect(ev({ conditionGrade: 3 }).recommendation).toBe("overhaul");
  });
  it("breakdowns: 2–3 → monitor, 4 → plan, and reliability drops 20 a breakdown", () => {
    const two = ev({ breakdownDates: ["2026-02-01", "2026-10-01"] });
    expect(two.recommendation).toBe("monitor");
    expect(two.scores.reliability).toBe(60);
    expect(ev({ breakdownDates: ["2026-02-01", "2026-04-01", "2026-06-01", "2026-10-01"] }).recommendation).toBe("plan");
    // Breakdowns older than 12 months don't count.
    expect(ev({ breakdownDates: ["2024-01-01", "2024-02-01"] }).breakdowns12).toBe(0);
  });
  it("repair spend against replacement cost", () => {
    expect(ev({ repairCosts: [{ date: "2026-05-01", amount: 50_000 }] }).recommendation).toBe("replace");
    expect(ev({ repairCosts: [{ date: "2024-05-01", amount: 30_000 }] }).recommendation).toBe("plan");
    expect(ev({ repairCosts: [{ date: "2026-05-01", amount: 50_000 }], replacementCost: null }).recommendation).toBe("maintain");
  });
  it("missing data is left out of the score, never counted as good", () => {
    const r = ev({ conditionGrade: null, serviceStart: null, ppmRequired: false });
    expect(r.health).toBeNull();
    expect(r.stage).toBe("unknown_age");
    expect(r.flags).toContain("No condition grade recorded");
    expect(r.flags).toContain("No service start date: age unknown");
    const noCond = ev({ conditionGrade: null });
    expect(noCond.scores.condition).toBeNull();
    // (25*50 + 20*100 + 15*100) / 60
    expect(noCond.health).toBe(79);
  });
  it("non-maintainable assets have no PPM component", () => {
    const r = ev({ maintainable: false, ppmRequired: false });
    expect(r.ppm).toBeNull();
    expect(r.scores.ppm).toBeNull();
  });
  it("no PPM ever recorded: PPM left out of the score, one plain flag instead of a huge overdue count", () => {
    const r = ev({ ppmDates: [] });
    expect(r.ppm?.recorded).toBe(false);
    expect(r.scores.ppm).toBeNull();
    expect(r.flags).toContain("No PPM completion recorded yet");
    expect(r.flags.some((f) => f.startsWith("PPM overdue by"))).toBe(false);
  });
  it("PPM overdue and low compliance are flagged", () => {
    const r = ev({ ppmDates: ["2026-03-01"] });
    expect(r.ppm?.done12).toBe(1);
    expect(r.ppm?.expected12).toBe(3);
    expect(r.flags.some((f) => f.startsWith("PPM overdue by"))).toBe(true);
    expect(r.flags.some((f) => f.startsWith("PPM compliance 33%"))).toBe(true);
  });
  it("retired assets get no score and no recommendation to act", () => {
    const r = ev({ retired: true });
    expect(r.health).toBeNull();
    expect(r.recommendation).toBe("retired");
    expect(r.replacementYear).toBeNull();
  });
  it("failed inspection and overdue inspections are surfaced", () => {
    const r = ev({ lastInspection: { date: "2026-11-01", result: "fail" }, overdueInspections: [{ type: "Statutory", due: "2026-12-01" }] });
    expect(r.recommendation).toBe("monitor");
    expect(r.flags).toContain("Statutory inspection overdue since 01 Dec 2026");
  });
  it("risk weights poor health by criticality", () => {
    expect(ev({ criticality: "critical" }).risk).toBe(44);
    expect(ev({ criticality: "low" }).risk).toBeCloseTo(13.2);
  });
  it("settings merge partial stored values over defaults and ignore junk", () => {
    const s = resolveSettings({ thresholds: { planLifePct: 80, bogus: 1 }, weights: { condition: "x" } });
    expect(s.thresholds.planLifePct).toBe(80);
    expect(s.thresholds.planBreakdowns12).toBe(4);
    expect(s.weights).toEqual(DEFAULT_ENGINE_SETTINGS.weights);
    expect(evaluate({ ...base, serviceStart: "2010-06-17" }, s).recommendation).toBe("plan");
  });
});
