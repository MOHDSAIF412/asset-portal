import { describe, expect, it } from "vitest";
import { assessParts, fullName, headline, insideText, LIFE_SOURCES, needsAction, matchModel, PART_MODELS, partsMentioned, partsSummary, statusLabel, worstFirst, type AssessInput, type PartRecord } from "@/lib/parts";
import { MODEL_RULES } from "@/lib/part-catalogue";
import { assetAgeYears } from "@/lib/dates";
import { DRAWINGS } from "@/lib/part-shapes";

const model = (k: string) => PART_MODELS.find((m) => m.key === k)!;
const rec = (r: Partial<PartRecord>): PartRecord => ({ id: "r", partKey: "battery", kind: "check", state: "good", doneOn: "2026-06-01", notes: null, by: null, reference: null, ...r });
const run = (over: Partial<AssessInput> = {}) =>
  assessParts({ model: model("generator"), assetName: "Standby generator", start: "2012-04-20", asOf: "2026-12-30", designLifeYears: 25, environmentFactor: 1, dueAt: 0.85, staleCheckDays: 400, records: [], ...over });
const part = (ps: ReturnType<typeof run>, k: string) => ps.find((p) => p.key === k)!;

describe("catalogue and drawings agree", () => {
  it("every part is drawn, every drawn shape is a known part, every part can be pulled apart", () => {
    expect(Object.keys(DRAWINGS).sort()).toEqual(PART_MODELS.map((m) => m.key).sort());
    for (const m of PART_MODELS) {
      const keys = m.parts.map((p) => p.key).sort();
      expect(new Set(keys).size, m.key).toBe(keys.length);
      const inside = m.parts.flatMap((p) => p.components.map((c) => `${p.key}.${c.key}`)).sort();
      expect(new Set(inside).size, m.key).toBe(inside.length);
      const drawn = new Set(DRAWINGS[m.key].shapes.map((s) => s.part));
      expect([...drawn].filter((k) => k.includes(".")).sort(), m.key).toEqual(inside);
      expect([...new Set([...drawn].map((k) => k.split(".")[0]))].sort(), m.key).toEqual(keys);
      expect(Object.keys(DRAWINGS[m.key].apart).sort(), m.key).toEqual(keys);
      for (const k of Object.keys(DRAWINGS[m.key].open ?? {})) expect(inside, `${m.key} opens ${k}`).toContain(k);
      for (const p of m.parts) {
        expect(p.years, `${m.key}.${p.key}`).toBeGreaterThan(0);
        expect(LIFE_SOURCES[p.source]).toBeTruthy();
        expect(Boolean(p.followsAsset)).toBe(p.source === "register");
        expect(() => new RegExp(p.words)).not.toThrow();
        for (const c of p.components) {
          const at = `${m.key}.${p.key}.${c.key}`;
          expect(`${p.key}.${c.key}`.length, at).toBeLessThanOrEqual(40);
          expect(Boolean(c.years), at).toBe(Boolean(c.source));
          if (c.source) expect(LIFE_SOURCES[c.source], at).toBeTruthy();
          expect(c.look.length, at).toBeGreaterThan(10);
          expect(() => new RegExp(c.words)).not.toThrow();
        }
      }
    }
    for (const [, k] of MODEL_RULES) expect(model(k)).toBeTruthy();
  });
});

describe("choosing the drawing", () => {
  it.each([
    [["Air-cooled screw chiller", "Chillers", "Chiller 1"], "chiller"],
    [["Water-cooled centrifugal chiller"], "chiller_water"],
    [[null, "Fan coil units", "FCU L03-01"], "fcu"],
    [["HVAC-FAN", "Smoke extract fan SEF-1"], "fan"],
    [["HVAC-FAHU", "FAHU-RF-01"], "ahu"],
    [["HVAC-ETS", "ETS heat exchanger PHE-01"], "phe"],
    [["Distribution boards"], "panel"],
    [["ELEC-ATS"], "panel"],
    [["FLS-PUMP", "Jockey pump"], "pump"],
    [["Booster pump set"], "pump"],
    [["VT-LIFT", "Passenger lift 1"], "lift"],
    [[null, "Villa 01 split AC – living room"], "split"],
    [["PLMB-HTR", "Water heater"], "heater"],
    [["Emergency lighting", "Exit light L1"], "emergency_light"],
    [["FLS-EXT", "Fire extinguisher CO2 5kg"], "extinguisher"],
  ])("%j gives %s", (texts, key) => expect(matchModel(texts as string[])?.key).toBe(key));
  it("shows nothing rather than a wrong drawing", () => {
    expect(matchModel(["Desks and workstations", "Reception desk"])).toBeNull();
    expect(matchModel(["Heating, ventilation and air conditioning"])).toBeNull();
    expect(matchModel(["Lifts", "Hydraulic goods lift"])).toBeNull();
    expect(matchModel(["Lifts", "Scissor lift"])).toBeNull();
    expect(matchModel([null, undefined, ""])).toBeNull();
  });
});

describe("part life", () => {
  it("age alone never says a part is poor or not usable", () => {
    for (const m of PART_MODELS)
      for (const p of run({ model: model(m.key), start: "1950-01-01" })) {
        if (p.routine) continue;
        expect(p.status).toBe("past_life");
        expect(p.evidence).toBe("age");
        expect(p.why).toContain("estimate from age, not a fault");
      }
  });
  it("shows how far past the standard life a part is", () => {
    const b = part(run(), "battery");
    expect(b).toMatchObject({ status: "past_life", lifeYears: 4, ageYears: 14.6, overYears: 10.6, endsOn: "2016-04-20" });
    expect(part(run(), "engine").status).toBe("within_life");
    expect(part(run({ asOf: "2029-06-01" }), "engine").status).toBe("due_soon");
  });
  it("shows the same age as the rest of the asset page, and is past life from the end date on", () => {
    for (const asOf of ["2026-12-30", "2026-04-19", "2026-04-20", "2013-01-20"]) expect(part(run({ asOf }), "engine").ageYears).toBe(assetAgeYears({ commissioningDate: "2012-04-20" }, asOf));
    expect(part(run({ asOf: "2016-04-19" }), "battery")).toMatchObject({ status: "due_soon", overYears: null });
    expect(part(run({ asOf: "2016-04-20" }), "battery").status).toBe("past_life");
    expect(part(run({ asOf: "2016-04-25" }), "battery").why).toContain("so 1 month over");
  });
  it("filters and belts are not assumed to be as old as the asset", () => {
    const at = (start: string, records: PartRecord[] = []) => part(run({ model: model("ahu"), start, records }), "belts");
    expect(at("2015-01-01")).toMatchObject({ status: "unknown", fittedOn: null, evidence: "none" });
    expect(at("2015-01-01").why).toContain("Normally changed at PPM");
    expect(at("2026-06-01")).toMatchObject({ status: "within_life" });
    expect(at("2015-01-01", [rec({ partKey: "belts", kind: "replacement", state: null, doneOn: "2024-01-01" })])).toMatchObject({ status: "past_life" });
  });
  it("the environment shortens a life but not a code test interval", () => {
    expect(part(run({ environmentFactor: 0.8 }), "engine").lifeYears).toBe(16);
    expect(part(run({ environmentFactor: 0.8 }), "engine").why).toContain("20 × 0.8");
    expect(part(run({ model: model("extinguisher"), environmentFactor: 0.8 }), "cylinder").lifeYears).toBe(5);
  });
  it("frames follow the asset's own design life, and say so when there is none", () => {
    expect(part(run({ designLifeYears: 30 }), "frame")).toMatchObject({ lifeYears: 30, source: "register" });
    expect(part(run({ designLifeYears: null }), "frame")).toMatchObject({ lifeYears: 25, source: "estimate" });
  });
  it("powder extinguishers have their own intervals", () => {
    expect(part(run({ model: model("extinguisher"), assetName: "ABC powder 6kg" }), "cylinder").lifeYears).toBe(12);
    expect(part(run({ model: model("extinguisher"), assetName: "CO2 5kg" }), "cylinder").lifeYears).toBe(5);
    expect(statusLabel(part(run({ model: model("extinguisher"), assetName: "CO2 5kg" }), "cylinder"))).toBe("Test interval passed");
  });
  it("no service date means unknown, not fine and not old", () => {
    const ps = run({ start: null });
    expect(ps.every((p) => p.status === "unknown" && p.evidence === "none" && p.endsOn === null)).toBe(true);
    expect(partsSummary(ps)).toMatch(/No service date/);
    expect(run({ start: "2030-01-01" })[0].status).toBe("unknown");
  });
});

describe("what people recorded", () => {
  it("a check beats age, both ways", () => {
    expect(part(run({ records: [rec({ state: "good" })] }), "battery")).toMatchObject({ status: "good", evidence: "checked", overYears: 10.6 });
    const bad = part(run({ records: [rec({ partKey: "engine", state: "not_usable", notes: "Seized.", by: "A. Tech" })] }), "engine");
    expect(bad).toMatchObject({ status: "not_usable", evidence: "checked" });
    expect(bad.why).toContain("Checked on 01 Jun 2026 by A. Tech: not usable. Seized.");
  });
  it("a replacement restarts the clock and retires older checks", () => {
    const records = [rec({ state: "not_usable", doneOn: "2026-01-05" }), rec({ kind: "replacement", state: null, doneOn: "2026-02-01" })];
    expect(part(run({ records }), "battery")).toMatchObject({ status: "within_life", replaced: true, fittedOn: "2026-02-01", check: null, overYears: null });
    expect(part(run({ records: [...records, rec({ state: "worn", doneOn: "2026-02-01" })] }), "battery").status).toBe("worn");
  });
  it("an old good check gives way to age; an old bad one stays", () => {
    expect(part(run({ records: [rec({ state: "good", doneOn: "2020-01-01" })] }), "battery")).toMatchObject({ status: "past_life", evidence: "age", staleCheck: true });
    expect(part(run({ records: [rec({ state: "not_usable", doneOn: "2020-01-01" })] }), "battery")).toMatchObject({ status: "not_usable", evidence: "checked" });
  });
  it("puts the worst first and sums up found and estimated apart", () => {
    const ps = run({ records: [rec({ partKey: "engine", state: "not_usable" }), rec({ partKey: "exhaust", state: "poor" })] });
    expect(worstFirst(ps).slice(0, 3).map((p) => p.key)).toEqual(["engine", "exhaust", "hoses"]);
    expect(partsSummary(ps)).toMatch(/^1 part found not usable, 1 found poor, 2 past standard life by age, 2 worn or near the end, out of 9\. Inside them, \d+ components past standard life by age/);
  });
  it("finds parts named in a job's text", () => {
    expect(partsMentioned(model("generator"), "2 x 12V batteries, fan belt")).toEqual(["battery.cells", "hoses.belt"]);
    expect(partsMentioned(model("generator"), null)).toEqual([]);
  });
  it("gives words to the longest name, so a charger is not also a battery", () => {
    expect(partsMentioned(model("generator"), "Battery charger")).toEqual(["battery.charger"]);
    expect(partsMentioned(model("chiller"), "Contactor 95 A")).toEqual(["starter.contactors"]);
  });
});

describe("components inside a part", () => {
  const chiller = (records: PartRecord[] = [], over: Partial<AssessInput> = {}) => run({ model: model("chiller"), assetName: "Chiller 2", records, ...over });
  const piece = (ps: ReturnType<typeof run>, k: string) => part(ps, k.split(".")[0]).components.find((c) => c.key === k)!;

  it("shows what the part shows until it has a life or a record of its own", () => {
    const ps = chiller([rec({ partKey: "compressor", state: "not_usable" })]);
    expect(piece(ps, "compressor.windings")).toMatchObject({ follows: true, status: "not_usable", evidence: "checked", parent: "compressor" });
    expect(piece(ps, "compressor.windings").why).toContain("Nothing is recorded on this piece alone");
    expect(piece(ps, "compressor.bearings").follows).toBe(false);
    const own = piece(chiller([rec({ partKey: "compressor.windings", state: "worn" })]), "compressor.windings");
    expect(own).toMatchObject({ follows: false, status: "worn", evidence: "checked" });
  });
  it("age alone never says a component is poor or not usable, on any equipment", () => {
    for (const m of PART_MODELS)
      for (const c of run({ model: model(m.key), start: "1950-01-01" }).flatMap((p) => p.components)) {
        expect(["past_life", "unknown"], `${m.key} ${c.key}`).toContain(c.status);
        expect(c.evidence).not.toBe("checked");
      }
  });
  it("replacing the part makes what is inside it new, and retires older checks", () => {
    const old = rec({ partKey: "starter.contactors", state: "poor", doneOn: "2026-01-05" });
    const fresh = rec({ partKey: "starter", kind: "replacement", state: null, doneOn: "2026-02-01" });
    const c = piece(chiller([old, fresh]), "starter.contactors");
    expect(c).toMatchObject({ status: "within_life", fittedOn: "2026-02-01", check: null });
    expect(c.why).toContain("Came with the whole part");
    expect(part(chiller([rec({ partKey: "starter.contactors", kind: "replacement", state: null })]), "starter").replaced).toBe(false);
  });
  it("a component a person found bad colours its part; one that is only old does not", () => {
    const byAge = part(chiller([], { start: "2014-04-20" }), "compressor");
    expect(byAge.components.some((c) => !c.follows && c.status === "past_life")).toBe(true);
    expect(headline(byAge)).toBe(byAge);
    const ps = chiller([rec({ partKey: "starter.contactors", state: "not_usable" })]);
    expect(headline(part(ps, "starter")).key).toBe("starter.contactors");
    expect(worstFirst(ps)[0].key).toBe("starter");
    expect(needsAction(part(ps, "starter"))).toBe(true);
    expect(insideText(part(ps, "starter"))).toMatch(/^Inside: Contactors not usable/);
    expect(partsSummary(ps)).toContain("Inside them, 1 component found not usable");
  });
  it("keeps short forms in capitals in a full name", () => {
    expect(fullName("Starter panel", "Contactors")).toBe("Starter panel, contactors");
    expect(fullName("Capacitors", "DC capacitors")).toBe("Capacitors, DC capacitors");
  });
});
