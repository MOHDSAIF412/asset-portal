import { describe, expect, it } from "vitest";
import { applyFilters, distance, parseQuestion, sortFacts, type Fact, type Vocabulary } from "@/lib/ask";

const v: Vocabulary = {
  locations: [
    { id: "s1", code: "MH", name: "Marina Heights", level: "Site" },
    { id: "s2", code: "PV", name: "Palm Villas", level: "Site" },
    { id: "b1", code: "GF", name: "Ground Floor", level: "Floor" },
    { id: "b2", code: "GF", name: "Ground Floor", level: "Floor" },
  ],
  categories: [
    { id: "hvac", code: "HVAC", name: "HVAC" },
    { id: "ch", code: "HVAC-CH", name: "Chillers" },
    { id: "ahu", code: "HVAC-AHU", name: "Air handling units" },
  ],
  manufacturers: ["Carrier", "Trane"],
  assets: [
    { id: "a1", code: "AST-0001", name: "Chiller 1" },
    { id: "a2", code: "AST-0002", name: "Chiller 2" },
  ],
};
const ask = (s: string) => parseQuestion(s, v, "2026-12-28");
const labels = (s: string) => ask(s).filters.map((f) => f.label);

describe("questions", () => {
  it.each([
    ["Which critical chillers are beyond design life?", ["Beyond design life", "Chillers", "Criticality: critical"]],
    ["chillers in marina heights in poor condition", ["Poor condition", "Marina Heights", "Chillers"]],
    ["assets in critical condition", ["Critical condition"]],
    ["assets beyond design life with no replacement plan", ["No replacement plan", "Beyond design life"]],
    ["Carrier AHUs older than 10 years", ["Older than 10 years", "Carrier"]],
    ["what should we replace now", ["Replace now"]],
    ["warranty expiring soon", ["Warranty ends within 90 days"]],
    ["hvac with 3 or more breakdowns", ["3 or more breakdowns in 12 months", "HVAC"]],
    ["ppm overdue at palm villas", ["PPM overdue", "Palm Villas"]],
    ["assets not assessed", ["Not assessed"]],
    ["due for replacement in 2028", ["Due for replacement in 2028"]],
    ["how many assets are due for replacement in the next 3 years", ["Due for replacement by 2029"]],
    ["critical or high assets with health below 40", ["Health below 40", "Criticality: critical", "Criticality: high"]],
  ])("%s", (q, want) => {
    expect(labels(q)).toEqual(want);
  });
  it("puts typing mistakes right", () => {
    expect(labels("critcal chilers in marnia heights")).toEqual(["Marina Heights", "Chillers", "Criticality: critical"]);
    expect(distance("marnia", "marina")).toBe(1);
  });
  it("reports what it did not understand and never answers from nothing", () => {
    expect(ask("chillers painted blue").unused).toEqual(["painted", "blue"]);
    expect(ask("what is the weather").intent).toBe("unclear");
    expect(ask("how many bananas").intent).toBe("unclear");
    expect(ask("how many assets").intent).toBe("count");
  });
  it("explains one asset by code or name", () => {
    expect(ask("why is AST-0002 on the list?")).toMatchObject({ intent: "explain", assetId: "a2" });
    expect(ask("should we replace chiller 1")).toMatchObject({ intent: "explain", assetId: "a1" });
    expect(ask("oldest chillers")).toMatchObject({ intent: "list", assetId: null, sort: "age" });
  });
  it("groups, ranks, limits and averages", () => {
    expect(ask("breakdowns by site")).toMatchObject({ intent: "group", group: { by: "location", level: "Site" }, sort: "breakdowns" });
    expect(ask("which site has the most breakdowns")).toMatchObject({ intent: "group", sort: "breakdowns" });
    expect(ask("top 5 assets most likely to fail")).toMatchObject({ intent: "list", limit: 5, sort: "fail" });
    expect(ask("average health of chillers")).toMatchObject({ intent: "average", average: "health" });
  });
});

const fact = (id: string, o: Partial<Fact> = {}): Fact => ({
  id, code: id, name: id, path: ["s1"], location: "", categoryIds: ["ch"], category: "Chillers", manufacturer: null, criticality: "medium", condition: "good", status: "in_service", maintenanceClass: "maintainable",
  ageYears: 5, health: 70, recommendation: "maintain", stage: "useful_life", risk: 30, replacementYear: 2035, breakdowns12: 0, ppmOverdue: false, warrantyEnd: null, fail12: 0.1, poorOn: null, hasPlan: false, reasons: [], ...o,
});
describe("answers", () => {
  const facts = [fact("a", { criticality: "critical", ageYears: 12 }), fact("b", { criticality: "high" }), fact("c"), fact("gone", { criticality: "critical", recommendation: "retired", status: "disposed" }), fact("x", { criticality: "critical", path: ["s2"], ageYears: null })];
  const run = (q: string) => { const p = ask(q); return sortFacts(applyFilters(facts, p.filters), p.sort).map((f) => f.id); };
  it("ORs within a kind, ANDs across kinds and leaves retired assets out", () => {
    expect(run("critical or high in marina heights")).toEqual(["a", "b"]);
    expect(run("disposed assets")).toEqual(["gone"]);
    expect(run("oldest critical assets")).toEqual(["a", "x"]);
  });
});
