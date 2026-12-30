import { describe, expect, it } from "vitest";
import { dayLevel, monthWeeks, visitDates, weekday } from "@/lib/planner";

describe("visitDates", () => {
  it("steps through the year on the schedule's frequency", () => {
    expect(visitDates("2027-02-10", "Quarterly", 2027, "2027-01-05")).toEqual(["2027-02-10", "2027-05-10", "2027-08-10", "2027-11-10"]);
    expect(visitDates("2027-01-04", "Weekly", 2027, "2027-01-01")).toHaveLength(52);
  });
  it("finds a later year from this year's due date, and nothing before the next due date", () => {
    expect(visitDates("2026-12-20", "Half-yearly", 2027, "2026-12-01")).toEqual(["2027-06-20", "2027-12-20"]);
    expect(visitDates("2027-03-01", "Monthly", 2026, "2026-12-30")).toEqual([]);
    expect(visitDates("2026-06-01", "Five-yearly", 2031, "2026-05-01")).toEqual(["2031-06-01"]);
  });
  it("counts a late schedule as one overdue visit, then goes on after today", () => {
    expect(visitDates("2027-01-15", "Monthly", 2027, "2027-04-20").slice(0, 3)).toEqual(["2027-01-15", "2027-05-15", "2027-06-15"]);
  });
  it("keeps to month ends and gives one date for an unknown frequency", () => {
    expect(visitDates("2027-01-31", "Monthly", 2027, "2027-01-01").slice(0, 2)).toEqual(["2027-01-31", "2027-02-28"]);
    expect(visitDates("2027-03-01", "Sometimes", 2027, "2027-01-01")).toEqual(["2027-03-01"]);
  });
});

describe("calendar", () => {
  it("lays months out from Monday, leap years included", () => {
    expect(monthWeeks(2027, 1)[0]).toEqual([null, null, null, null, 1, 2, 3]); // 1 Jan 2027 is a Friday
    expect(monthWeeks(2027, 2)).toHaveLength(4); // starts on a Monday, 28 days
    expect(monthWeeks(2028, 2).flat().filter(Boolean)).toHaveLength(29);
    expect(weekday("2027-01-01")).toBe("Fri");
  });
  it("shades by the busiest day but keeps a quiet year light", () => {
    expect([dayLevel(0, 40), dayLevel(1, 40), dayLevel(20, 40), dayLevel(40, 40)]).toEqual([0, 1, 2, 4]);
    expect(dayLevel(1, 1)).toBe(1);
  });
});
