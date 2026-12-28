import { describe, expect, it } from "vitest";
import { gradeForLifeLeft, wearTrend } from "@/lib/deterioration";
import { backtest, forecastBreakdowns, groupPrior, poissonTail, projectHealth, type ReliabilityUnit } from "@/lib/forecast";
import { DEFAULT_ENGINE_SETTINGS, evaluate, type EngineInput } from "@/lib/engine";
import { addDays } from "@/lib/dates";

const T = "2026-12-28";
const input = (o: Partial<EngineInput> = {}): EngineInput => ({
  today: T, retired: false, maintainable: true, ppmRequired: false, maintenanceFrequency: null, serviceStart: "2016-12-28", designLifeYears: 20, environment: "indoor",
  conditionGrade: 2, conditionDate: "2026-12-01", criticality: "high", replacementCost: null, ppmDates: [], breakdownDates: [], repairCosts: [], warrantyEnd: null, lastInspection: null, overdueInspections: [], ...o,
});

describe("wear trend", () => {
  it("uses the design curve alone with one grade", () => {
    const w = wearTrend([{ date: T, grade: 2 }], 20, T);
    // Grade 2 has 70% of life left and poor is 20%, so half of 20 years.
    expect(w.measuredRate).toBeNull();
    expect(w.poorOn).toMatch(/^2036-12-2/);
    expect(w.poorRange).toBeNull();
  });
  it("measures the asset's own rate and blends it with design", () => {
    const w = wearTrend([{ date: "2024-12-28", grade: 1 }, { date: T, grade: 3 }], 20, T);
    expect(w.measuredRate).toBeCloseTo(0.225, 2); // 0.9 to 0.45 in two years
    expect(w.rate).toBeCloseTo((0.225 + 0.05) / 2, 2); // two years of grades = half the weight
    expect(w.poorRange![0] < w.poorOn! && w.poorOn! < w.poorRange![1]).toBe(true);
  });
  it("starts again after an improvement, and ignores grades taken close together", () => {
    const w = wearTrend([{ date: "2022-01-01", grade: 1 }, { date: "2024-01-01", grade: 4 }, { date: "2026-10-01", grade: 2 }, { date: "2026-12-01", grade: 3 }], 20, T);
    expect(w.points).toBe(2);
    expect(w.measuredRate).toBeNull();
  });
  it("gives no date for an asset already poor, or with nothing on record", () => {
    expect(wearTrend([{ date: T, grade: 4 }], 20, T).poorOn).toBeNull();
    expect(wearTrend([], 20, T).lifeLeft).toBeNull();
  });
  it("maps life left to grades at the table's own points", () => {
    expect([0.9, 0.7, 0.45, 0.2, 0.05, 0].map(gradeForLifeLeft)).toEqual([1, 2, 3, 4, 5, 5]);
  });
});

describe("engine: trend rule and confidence", () => {
  it("plans early when the grades are falling fast, and says why", () => {
    const fast = evaluate(input({ conditionGrade: 3, conditionHistory: [{ date: "2025-12-01", grade: 1 }, { date: "2026-12-01", grade: 3 }] }));
    expect(fast.reasons.some((r) => r.level === "plan" && r.text.startsWith("Condition is falling fast"))).toBe(true);
    expect(fast.recommendation).toBe("plan");
    const slow = evaluate(input({ conditionGrade: 3, conditionHistory: [{ date: "2020-12-01", grade: 2 }, { date: "2026-12-01", grade: 3 }] }));
    expect(slow.recommendation).toBe("overhaul");
  });
  it("does not change a decision over a single grade", () => {
    const step = evaluate(input({ designLifeYears: 30, conditionGrade: 3, conditionHistory: [{ date: "2026-05-01", grade: 2 }, { date: "2026-12-01", grade: 3 }] }));
    expect(step.trend.poorOn! < "2028-12-28").toBe(true);
    expect(step.recommendation).toBe("overhaul");
  });
  it("does not fire from the design curve alone", () => {
    expect(evaluate(input()).recommendation).toBe("maintain");
  });
  it("lets an edited condition end the history", () => {
    const r = evaluate(input({ conditionGrade: 1, conditionHistory: [{ date: "2025-01-01", grade: 4 }] }));
    expect(r.trend.points).toBe(1);
    expect(r.trend.lifeLeft).toBeGreaterThan(0.85);
  });
  it("scores confidence from what is on record", () => {
    expect(evaluate(input({ conditionHistory: [{ date: "2024-12-01", grade: 1 }, { date: "2026-12-01", grade: 2 }] })).confidence).toEqual({ score: 100, level: "high", missing: [] });
    const poor = evaluate(input({ conditionGrade: null, conditionDate: null, serviceStart: null })).confidence!;
    expect(poor.level).toBe("low");
    expect(poor.missing).toEqual(["condition", "start", "fresh", "trend"]);
    expect(evaluate(input({ retired: true })).confidence).toBeNull();
  });
});

const unit = (id: string, dates: string[], o: Partial<ReliabilityUnit> = {}): ReliabilityUnit => ({ id, groups: ["pump"], serviceStart: "2015-01-01", breakdowns: dates, ...o });
const daysAgo = (...n: number[]) => n.map((d) => addDays(T, -d)!);

describe("breakdown forecast", () => {
  const fleet = [unit("bad", daysAgo(20, 100, 200, 300, 500, 700)), unit("ok", daysAgo(50, 400)), ...Array.from({ length: 8 }, (_, i) => unit(`q${i}`, []))];
  it("ranks a poor performer above its peers, between its own rate and theirs", () => {
    const f = forecastBreakdowns(fleet, "2020-01-01", T);
    const bad = f.get("bad")!;
    expect(bad.p12).toBeGreaterThan(f.get("ok")!.p12);
    expect(f.get("ok")!.p12).toBeGreaterThan(f.get("q0")!.p12);
    expect(bad.ratePerYear).toBeLessThan(6 / 3);
    expect(bad.ratePerYear).toBeGreaterThan(bad.peerRatePerYear);
    expect(bad.p90).toBeLessThan(bad.p12);
    expect(f.get("q0")!.p12).toBeGreaterThan(0);
  });
  it("does not count time before records began as time without breakdowns", () => {
    const long = forecastBreakdowns(fleet, "2020-01-01", T).get("bad")!;
    const short = forecastBreakdowns(fleet, addDays(T, -365)!, T).get("bad")!;
    expect(short.observedYears).toBeCloseTo(1, 1);
    expect(short.breakdowns).toBe(4);
    expect(long.observedYears).toBeCloseTo(3, 1);
  });
  it("stays silent when there is too little to learn from", () => {
    expect(forecastBreakdowns([unit("a", daysAgo(5))], "2020-01-01", T).size).toBe(0);
    expect(forecastBreakdowns(fleet, null, T).size).toBe(0);
  });
  it("falls back to the whole register for a small group", () => {
    const f = forecastBreakdowns([...fleet, unit("lone", [], { groups: ["lift"] })], "2020-01-01", T);
    expect(f.get("lone")!.peerLevel).toBe(-1);
    expect(f.get("bad")!.peerLevel).toBe(0);
  });
  it("keeps a group's prior within its limits", () => {
    const even = groupPrior(Array.from({ length: 10 }, () => ({ n: 1, t: 2 })));
    expect(even.years).toBe(10);
    const mixed = groupPrior([{ n: 12, t: 2 }, ...Array.from({ length: 9 }, () => ({ n: 0, t: 2 }))]);
    expect(mixed.years).toBeLessThan(2);
  });
  it("checks itself without looking at the year being forecast", () => {
    const many = Array.from({ length: 40 }, (_, i) => unit(`u${String(i).padStart(2, "0")}`, i < 8 ? daysAgo(100, 450, 600, 800) : []));
    const b = backtest(many, "2020-01-01", T, addDays(T, -365)!)!;
    expect(b).toMatchObject({ assets: 40, actual: 8, top: 5, topHits: 5 });
    // The same forecast must come out whatever happened afterwards.
    const calm = backtest(many.map((u) => ({ ...u, breakdowns: u.breakdowns.filter((d) => d < addDays(T, -365)!) })), "2020-01-01", T, addDays(T, -365)!)!;
    expect(calm.expected).toBeCloseTo(b.expected, 10);
    expect(calm.actual).toBe(0);
    expect(backtest(many, addDays(T, -400)!, T, addDays(T, -365)!)).toBeNull();
  });
  it("Poisson tail matches the textbook value", () => {
    expect(poissonTail(3, 1)).toBeCloseTo(0.0803, 4);
    expect(poissonTail(0, 1)).toBe(1);
  });
});

describe("scenarios", () => {
  const r = evaluate(input({ conditionGrade: 3, breakdownDates: daysAgo(30, 60) }));
  const [keep, overhaul, replace] = projectHealth(r, r.trend, DEFAULT_ENGINE_SETTINGS, 0.2);
  it("starts 'keep' at today's score and orders the choices sensibly", () => {
    expect(keep.health[0]).toBe(r.health);
    expect(replace.health[0]).toBeGreaterThan(overhaul.health[0]);
    expect(overhaul.health[0]).toBeGreaterThan(keep.health[0]);
    for (const l of [keep, overhaul, replace]) for (let i = 1; i < l.health.length; i++) expect(l.health[i]).toBeLessThanOrEqual(l.health[i - 1]);
    expect(l0(keep) <= l0(overhaul) && l0(overhaul) <= l0(replace)).toBe(true);
  });
  it("has nothing to say without a grade or for a retired asset", () => {
    const none = evaluate(input({ conditionGrade: null }));
    expect(projectHealth(none, none.trend, DEFAULT_ENGINE_SETTINGS, null)).toEqual([]);
    const ret = evaluate(input({ retired: true }));
    expect(projectHealth(ret, ret.trend, DEFAULT_ENGINE_SETTINGS, null)).toEqual([]);
  });
});
const l0 = (l: { belowIn: number | null }) => l.belowIn ?? 99;
