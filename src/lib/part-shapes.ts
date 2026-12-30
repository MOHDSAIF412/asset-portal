/**
 * The 3D drawing of each equipment type, as plain data: which simple solids make up each part, and
 * which way the part moves when the drawing is pulled apart. Typical layouts, not a maker's drawing.
 * Units are arbitrary, y is up and z points to the viewer. Keys match part-catalogue.ts (unit tested).
 */
export type Vec = [number, number, number];
export type Axis = "x" | "y" | "z";
export type Shape =
  | { part: string; kind: "box"; size: Vec; at: Vec; shell?: boolean }
  | { part: string; kind: "cyl"; r: number; r2?: number; len: number; at: Vec; axis: Axis; shell?: boolean }
  | { part: string; kind: "ring"; r: number; tube: number; at: Vec; axis: Axis }
  | { part: string; kind: "fan"; r: number; at: Vec; axis: Axis; blades: number }
  | { part: string; kind: "fins"; size: Vec; at: Vec; count: number }
  | { part: string; kind: "pipe"; r: number; points: Vec[] };
export type Drawing = { shapes: Shape[]; apart: Record<string, Vec> };

const box = (part: string, w: number, h: number, d: number, x: number, y: number, z: number, shell = false): Shape => ({ part, kind: "box", size: [w, h, d], at: [x, y, z], shell });
const cyl = (part: string, r: number, len: number, x: number, y: number, z: number, axis: Axis = "y", r2?: number): Shape => ({ part, kind: "cyl", r, r2, len, at: [x, y, z], axis });
const ring = (part: string, r: number, tube: number, x: number, y: number, z: number, axis: Axis = "y"): Shape => ({ part, kind: "ring", r, tube, at: [x, y, z], axis });
const fan = (part: string, r: number, x: number, y: number, z: number, axis: Axis = "y", blades = 6): Shape => ({ part, kind: "fan", r, at: [x, y, z], axis, blades });
/** A finned block: heat exchanger coils, plate packs, filters, battery rows. Fins are spread along x. */
const fins = (part: string, w: number, h: number, d: number, x: number, y: number, z: number, count = 12): Shape => ({ part, kind: "fins", size: [w, h, d], at: [x, y, z], count });
const pipe = (part: string, r: number, ...points: Vec[]): Shape => ({ part, kind: "pipe", r, points });
const each = <T>(xs: T[], f: (x: T, i: number) => Shape | Shape[]): Shape[] => xs.flatMap(f);

export const DRAWINGS: Record<string, Drawing> = {
  chiller: {
    shapes: [
      box("frame", 6.4, 0.2, 2.4, 0, 0.1, 0),
      ...each([-3.1, 3.1], (x) => each([-1.1, 1.1], (z) => box("frame", 0.12, 2.9, 0.12, x, 1.65, z))),
      box("frame", 6.4, 0.12, 2.4, 0, 3.12, 0),
      fins("condenser", 6, 1.7, 0.18, 0, 2.15, 1.08, 34),
      fins("condenser", 6, 1.7, 0.18, 0, 2.15, -1.08, 34),
      ...each([-2.25, -0.75, 0.75, 2.25], (x) => [fan("fans", 0.62, x, 3.36, 0), ring("fans", 0.68, 0.06, x, 3.36, 0)]),
      ...each([-1.5, 0.3], (x) => [cyl("compressor", 0.36, 1.25, x, 1.35, 0.35, "x"), cyl("compressor", 0.24, 0.35, x + 0.75, 1.35, 0.35, "x"), pipe("compressor", 0.07, [x, 1.65, 0.35], [x, 2.1, 0.35], [x, 2.3, 0.85])]),
      cyl("evaporator", 0.42, 4.6, -0.5, 0.72, -0.45, "x"),
      cyl("evaporator", 0.5, 0.1, -2.8, 0.72, -0.45, "x"),
      cyl("evaporator", 0.5, 0.1, 1.8, 0.72, -0.45, "x"),
      ...each([-1.5, 0.3], (x) => [cyl("valve", 0.13, 0.32, x, 0.62, 0.55), pipe("valve", 0.045, [x - 0.4, 1, 0.9], [x, 0.9, 0.7], [x, 0.62, 0.55], [x, 0.62, 0])]),
      box("starter", 0.95, 1.7, 0.6, 2.4, 1.1, 0.35),
      box("controls", 0.5, 0.5, 0.1, 2.4, 1.45, 0.72),
    ],
    apart: { fans: [0, 1.5, 0], condenser: [0, 0.3, 1.9], compressor: [-0.4, 0.2, 1], evaporator: [0, -0.3, -1.7], valve: [0, -0.7, 1.9], starter: [1.6, 0, 0.2], controls: [2, 0.3, 1.3], frame: [0, -0.7, 0] },
  },
  chiller_water: {
    shapes: [
      box("frame", 5.2, 0.16, 0.3, 0, 0.08, 0.75), box("frame", 5.2, 0.16, 0.3, 0, 0.08, -0.75),
      ...each([-2, 2], (x) => box("frame", 0.16, 1.3, 1.9, x, 0.75, 0)),
      cyl("evaporator", 0.55, 4.8, 0, 0.85, 0.62, "x"), cyl("evaporator", 0.64, 0.12, -2.4, 0.85, 0.62, "x"), cyl("evaporator", 0.64, 0.12, 2.4, 0.85, 0.62, "x"),
      cyl("condenser", 0.5, 4.8, 0, 0.8, -0.62, "x"), cyl("condenser", 0.58, 0.12, -2.4, 0.8, -0.62, "x"), cyl("condenser", 0.58, 0.12, 2.4, 0.8, -0.62, "x"),
      cyl("compressor", 0.48, 1.5, -0.2, 2.05, 0, "x"), cyl("compressor", 0.62, 0.4, -1.1, 2.05, 0, "x"), pipe("compressor", 0.14, [-1.1, 2.05, 0], [-1.6, 2.05, 0.3], [-1.6, 1.3, 0.62]),
      cyl("valve", 0.16, 0.4, 1.3, 0.35, 0), pipe("valve", 0.06, [1.3, 0.5, -0.55], [1.3, 0.35, 0], [1.3, 0.5, 0.5]),
      box("starter", 1, 1.7, 0.6, 1.75, 2.3, 0), box("controls", 0.6, 0.55, 0.12, 0.75, 1.9, 0.78),
    ],
    apart: { evaporator: [0, 0, 1.4], condenser: [0, 0, -1.4], compressor: [-0.5, 1.2, 0], valve: [0.3, -0.6, 2], starter: [1.3, 0.8, 0], controls: [0.3, 0.4, 1.8], frame: [0, -0.8, 0] },
  },
  ahu: {
    shapes: [
      box("frame", 7, 2.2, 2, 0, 1.3, 0, true), box("frame", 7, 0.18, 2, 0, 0.09, 0),
      ...each([-0.68, -0.34, 0, 0.34, 0.68], (y) => box("damper", 0.06, 0.26, 1.6, -3.35, 1.3 + y, 0)), box("damper", 0.3, 0.3, 0.25, -3.35, 1.3, 1.15),
      ...each([-0.5, 0.5], (z) => fins("filter", 0.35, 1.8, 0.9, -2.4, 1.3, z, 7)),
      fins("coil", 0.6, 1.8, 1.7, -1, 1.35, 0, 12), pipe("coil", 0.07, [-1.2, 0.8, 0.85], [-1.2, 0.8, 1.4]), pipe("coil", 0.07, [-0.8, 1.9, 0.85], [-0.8, 1.9, 1.4]),
      box("drain", 1.1, 0.1, 1.8, -1, 0.32, 0), pipe("drain", 0.05, [-1, 0.3, 0.9], [-1, 0.3, 1.3], [-1, 0.05, 1.3]),
      cyl("fan", 0.75, 0.85, 2.1, 1.35, -0.25, "z"), fan("fan", 0.6, 2.1, 1.35, 0.24, "z", 10), box("fan", 0.7, 0.6, 0.8, 2.75, 1.85, -0.25),
      cyl("motor", 0.26, 0.6, 0.85, 0.6, 0.05, "z"), box("motor", 0.6, 0.12, 0.7, 0.85, 0.28, 0.05),
      pipe("belts", 0.045, [0.85, 0.78, 0.62], [2.1, 1.65, 0.62]), pipe("belts", 0.045, [0.85, 0.42, 0.62], [2.1, 1.05, 0.62]), ring("belts", 0.3, 0.05, 2.1, 1.35, 0.62, "z"), ring("belts", 0.18, 0.05, 0.85, 0.6, 0.62, "z"),
      cyl("bearings", 0.14, 0.14, 2.1, 1.35, 0.45, "z"), cyl("bearings", 0.14, 0.14, 2.1, 1.35, -0.85, "z"), cyl("bearings", 0.05, 1.4, 2.1, 1.35, -0.15, "z"),
    ],
    apart: { damper: [-1.4, 0, 0], filter: [-0.9, 0, 1.2], coil: [-0.3, 0.4, 2], drain: [-0.3, -1, 1], fan: [0.8, 1.3, -0.4], motor: [-0.2, -0.5, 1.6], belts: [0.6, 0.1, 2.4], bearings: [1.9, -0.2, 0.8], frame: [0, 0, -0.6] },
  },
  fcu: {
    shapes: [
      box("frame", 4, 1.1, 1.8, 0, 0.75, 0, true),
      fins("coil", 2.6, 0.85, 0.35, -0.2, 0.75, 0.45, 26), pipe("coil", 0.05, [1.1, 0.55, 0.45], [1.6, 0.55, 0.45], [2.3, 0.55, 0.45]), pipe("coil", 0.05, [1.1, 0.95, 0.45], [1.6, 0.95, 0.45], [2.3, 0.95, 0.45]),
      ...each([-1.1, 0.7], (x) => [cyl("fan", 0.36, 0.8, x, 0.75, -0.35, "x"), fan("fan", 0.3, x + 0.42, 0.75, -0.35, "x", 8)]),
      cyl("motor", 0.2, 0.5, -0.2, 0.75, -0.35, "x"), cyl("motor", 0.04, 2.4, -0.2, 0.75, -0.35, "x"),
      fins("filter", 3.4, 0.9, 0.08, 0, 0.75, -0.86, 16),
      box("drain", 3.2, 0.08, 0.7, -0.1, 0.24, 0.5), pipe("drain", 0.05, [1.5, 0.22, 0.5], [2.3, 0.15, 0.5]),
      box("valve", 0.22, 0.32, 0.22, 2.5, 1.2, 0.45), cyl("valve", 0.12, 0.4, 2.5, 0.95, 0.45, "x"),
      box("controls", 0.4, 0.55, 0.08, 3.2, 1.5, 1),
    ],
    apart: { coil: [0, 0.2, 1.4], fan: [-0.4, 0.9, -0.7], motor: [0, 1.6, -0.3], filter: [0, 0, -1.8], drain: [0, -1, 0.7], valve: [0.8, 0.3, 0.6], controls: [0.7, 0.7, 0.5], frame: [0, 0, 0] },
  },
  split: {
    shapes: [
      box("condenser", 2.4, 1.8, 0.9, -1, 0.95, 0, true), fins("condenser", 2.1, 1.6, 0.14, -1, 0.95, -0.36, 24),
      fan("fan", 0.65, -1.35, 0.95, 0.36, "z", 4), ring("fan", 0.72, 0.05, -1.35, 0.95, 0.42, "z"),
      cyl("compressor", 0.27, 0.85, -0.15, 0.5, 0), cyl("compressor", 0.09, 0.5, 0.1, 0.45, 0.22),
      box("coil", 2.6, 0.85, 0.6, 2.6, 3, -0.2, true), fins("coil", 2.3, 0.5, 0.12, 2.6, 3.08, -0.12, 24), cyl("coil", 0.15, 2.2, 2.6, 2.75, -0.1, "x"),
      fins("filter", 2.3, 0.5, 0.05, 2.6, 3.1, 0.18, 14),
      pipe("pipes", 0.07, [0.2, 0.6, -0.2], [0.8, 0.6, -0.4], [0.8, 2.8, -0.4], [1.3, 2.9, -0.3]), pipe("pipes", 0.045, [0.2, 0.42, -0.2], [0.95, 0.42, -0.4], [0.95, 2.7, -0.4], [1.3, 2.75, -0.3]),
      box("controls", 0.35, 0.4, 0.2, 3.65, 2.95, 0.05), box("controls", 0.2, 0.55, 0.06, 3.3, 1.7, 0.4),
    ],
    apart: { condenser: [-0.3, 0, -0.7], fan: [-0.6, 0.2, 1.5], compressor: [0.5, -0.2, 1.3], coil: [0, 0.7, -0.3], filter: [0, 0.2, 1.3], pipes: [0.3, 0, -0.9], controls: [0.9, -0.2, 0.7] },
  },
  phe: {
    shapes: [
      fins("plates", 1.9, 2.5, 1, 0, 1.6, 0, 28),
      ...each([-0.72, -0.36, 0, 0.36, 0.72], (x) => [box("gaskets", 0.05, 2.62, 0.05, x, 1.6, 0.54), box("gaskets", 0.05, 2.62, 0.05, x, 1.6, -0.54), box("gaskets", 0.05, 0.05, 1.12, x, 2.91, 0), box("gaskets", 0.05, 0.05, 1.12, x, 0.29, 0)]),
      box("frame", 0.2, 3.2, 1.4, -1.2, 1.6, 0), box("frame", 0.2, 3, 1.4, 1.2, 1.6, 0), box("frame", 4, 0.16, 0.2, 0.5, 3.2, 0), box("frame", 4, 0.12, 0.2, 0.5, 0.06, 0), box("frame", 0.2, 3.2, 0.3, 2.5, 1.6, 0),
      ...each([0.5, 1.6, 2.7], (y) => each([-0.82, 0.82], (z) => [cyl("bolts", 0.05, 3.1, 0.15, y, z, "x"), cyl("bolts", 0.11, 0.12, 1.45, y, z, "x"), cyl("bolts", 0.11, 0.12, -1.42, y, z, "x")])),
      ...each([0.6, 2.6], (y) => each([-0.38, 0.38], (z) => [cyl("valves", 0.16, 1.1, -1.85, y, z, "x"), cyl("valves", 0.27, 0.1, -2.3, y, z, "x"), cyl("valves", 0.27, 0.1, -1.95, y, z, "x")])),
      box("insulation", 2.1, 2.9, 0.08, 0, 1.6, 0.95, true), box("insulation", 2.1, 2.9, 0.08, 0, 1.6, -0.95, true),
      box("controls", 0.4, 0.5, 0.2, -2.7, 1.6, 0.9), cyl("controls", 0.04, 0.5, -2.6, 2.6, 0.62), cyl("controls", 0.04, 0.5, -2.6, 0.95, 0.62),
    ],
    apart: { plates: [0, 0, 0], gaskets: [0, 1.5, 0], frame: [0.9, -0.3, 0], bolts: [0.5, 0, 1.7], valves: [-1.4, 0, 0], insulation: [0, 0.3, -1.8], controls: [-1.5, 0.2, 1] },
  },
  fan: {
    shapes: [
      { ...cyl("frame", 1.15, 2.4, 0, 1.6, 0, "x"), shell: true } as Shape, ring("frame", 1.2, 0.07, -1.2, 1.6, 0, "x"), ring("frame", 1.2, 0.07, 1.2, 1.6, 0, "x"),
      fan("fan", 1, -0.45, 1.6, 0, "x", 8), cyl("fan", 0.28, 0.3, -0.45, 1.6, 0, "x"),
      cyl("motor", 0.36, 0.95, 0.4, 1.6, 0, "x"), box("motor", 0.35, 0.2, 0.3, 0.4, 2.02, 0),
      cyl("bearings", 0.2, 0.1, -0.16, 1.6, 0, "x"), cyl("bearings", 0.2, 0.1, 0.95, 1.6, 0, "x"),
      cyl("flex", 1.15, 0.45, -1.6, 1.6, 0, "x"), cyl("flex", 1.15, 0.45, 1.6, 1.6, 0, "x"),
      ...each([-0.85, 0.85], (x) => each([-0.7, 0.7], (z) => [cyl("mounts", 0.16, 0.35, x, 0.2, z), box("mounts", 0.3, 0.06, 0.3, x, 0.42, z)])),
      box("starter", 0.7, 0.9, 0.3, 2.7, 1.5, 0.9), box("starter", 0.12, 0.3, 0.12, 2.7, 1.5, 1.1),
    ],
    apart: { fan: [-0.6, 1.9, 0.2], motor: [0.7, 1.9, 0.3], bearings: [0.1, 0.2, 2], flex: [0, -0.2, -1.8], mounts: [0, -1, 0.2], starter: [1, 0.2, 0.4], frame: [0, 0, 0] },
  },
  generator: {
    shapes: [
      box("frame", 6.6, 0.3, 0.25, 0, 0.35, 0.65), box("frame", 6.6, 0.3, 0.25, 0, 0.35, -0.65), ...each([-2.6, 0, 2.6], (x) => each([-0.65, 0.65], (z) => cyl("frame", 0.16, 0.2, x, 0.1, z))),
      box("engine", 2.5, 1.2, 1.1, -0.4, 1.3, 0), ...each([-1.3, -0.7, -0.1, 0.5], (x) => box("engine", 0.48, 0.35, 0.7, x, 2.08, 0)), box("engine", 1.9, 0.35, 0.8, -0.4, 0.6, 0),
      cyl("alternator", 0.68, 1.7, 1.85, 1.25, 0, "x"), cyl("alternator", 0.5, 0.25, 2.8, 1.25, 0, "x"), box("alternator", 0.8, 0.4, 0.7, 1.95, 2.05, 0),
      fins("radiator", 0.35, 2, 1.7, -2.9, 1.5, 0, 6), fan("radiator", 0.7, -2.5, 1.4, 0, "x", 7),
      pipe("hoses", 0.09, [-2.75, 2.3, 0.4], [-2.3, 2.45, 0.4], [-1.7, 1.9, 0.4]), pipe("hoses", 0.09, [-2.75, 0.75, 0.5], [-2.3, 0.65, 0.6], [-1.7, 0.95, 0.5]), ring("hoses", 0.28, 0.04, -1.95, 1.4, 0, "x"),
      box("battery", 0.55, 0.42, 0.35, -0.7, 0.25, 1.25), box("battery", 0.55, 0.42, 0.35, 0, 0.25, 1.25), pipe("battery", 0.03, [0, 0.5, 1.25], [0.4, 0.8, 1.1], [0.6, 0.9, 0.6]),
      box("fuel", 1.7, 1, 0.7, 1.7, 0.55, -1.7), cyl("fuel", 0.12, 0.4, 0.3, 1.1, -0.72), pipe("fuel", 0.03, [0.9, 0.6, -1.7], [0.3, 0.8, -1.3], [0.3, 0.95, -0.72]),
      pipe("exhaust", 0.12, [-0.4, 2.2, -0.35], [-0.4, 2.9, -0.35], [0.1, 3.1, -0.35]), cyl("exhaust", 0.32, 1.7, 0.95, 3.1, -0.35, "x"), pipe("exhaust", 0.12, [1.8, 3.1, -0.35], [2.5, 3.1, -0.35], [2.5, 3.7, -0.35]),
      box("controls", 0.35, 0.85, 0.8, 3.25, 2.05, 0), box("controls", 0.05, 0.4, 0.5, 3.45, 2.15, 0),
    ],
    apart: { engine: [0, 0.5, 0], alternator: [1.1, 0.2, 0], battery: [-0.1, -0.2, 1.5], radiator: [-1.6, 0, 0], hoses: [-0.8, 0.8, 1.2], fuel: [0.7, -0.3, -1.3], exhaust: [0, 1.5, -0.2], controls: [1.9, 0.6, 0.3], frame: [0, -0.9, 0] },
  },
  panel: {
    shapes: [
      box("frame", 3.4, 4, 1, 0, 2.1, 0, true), box("frame", 3.4, 0.2, 1, 0, 0.1, 0),
      ...each([-0.25, 0, 0.25], (x) => box("busbar", 0.1, 2.7, 0.06, x, 1.9, -0.25)), ...each([1.1, 1.9, 2.7], (y) => box("busbar", 2.6, 0.08, 0.05, 0, y, -0.32)),
      ...each([-0.95, 0.95], (x) => each([0.7, 1.1, 1.5, 1.9, 2.3, 2.7], (y) => [box("breakers", 0.85, 0.3, 0.35, x, y, 0.05), box("breakers", 0.12, 0.1, 0.12, x, y, 0.27)])),
      box("main", 1.1, 0.55, 0.5, 0, 3.4, 0.05), box("main", 0.14, 0.32, 0.16, 0, 3.4, 0.38),
      ...each([-1.3, -0.95], (x) => box("relay", 0.28, 0.4, 0.3, x, 3.4, 0.1)),
      ...each([0.95, 1.33], (x) => box("meter", 0.32, 0.32, 0.12, x, 3.65, 0.5)), ...each([0.9, 1.1, 1.3], (x) => cyl("meter", 0.06, 0.1, x, 3.3, 0.5, "z")),
      ...each([-0.15, 0, 0.15], (x) => box("surge", 0.12, 0.35, 0.25, x, 0.45, 0.1)),
    ],
    apart: { busbar: [0, 0.1, -1.7], breakers: [0, 0, 1.4], main: [0, 1.1, 0.6], relay: [-1.5, 0.6, 0.6], meter: [1.3, 0.6, 1.2], surge: [0, -0.8, 1.8], frame: [0, 0, 0] },
  },
  ups: {
    shapes: [
      box("frame", 2.6, 4, 1.6, 0, 2.05, 0, true),
      ...each([0.4, 0.95, 1.5], (y) => each([-0.8, -0.27, 0.27, 0.8], (x) => [box("battery", 0.46, 0.4, 1.1, x, y, 0), cyl("battery", 0.04, 0.06, x - 0.12, y + 0.23, 0.4), cyl("battery", 0.04, 0.06, x + 0.12, y + 0.23, 0.4)])),
      box("inverter", 1.4, 0.8, 1, -0.4, 2.35, 0), fins("inverter", 1.4, 0.2, 1, -0.4, 2.86, 0, 14),
      ...each([0.6, 0.85, 1.1], (x) => each([-0.35, 0, 0.35], (z) => cyl("capacitors", 0.1, 0.6, x, 2.3, z))),
      box("bypass", 1, 0.45, 0.8, 0.6, 3.05, -0.1),
      ...each([-0.75, 0, 0.75], (x) => [fan("fans", 0.3, x, 3.9, 0, "y", 7), ring("fans", 0.33, 0.04, x, 3.9, 0)]),
      box("controls", 0.9, 0.55, 0.08, -0.5, 3.35, 0.82),
    ],
    apart: { battery: [0, -0.4, 1.9], inverter: [-2, 0, 0.4], capacitors: [2, 0, 0.5], bypass: [1.8, 0.6, -0.2], fans: [0, 1.1, 0], controls: [-0.6, 0.4, 1.4], frame: [0, 0, -0.4] },
  },
  pump: {
    shapes: [
      box("frame", 4.6, 0.25, 1.5, 0.1, 0.13, 0), box("frame", 0.9, 0.35, 0.9, 1.35, 0.42, 0),
      cyl("impeller", 0.75, 0.6, -1.3, 1.1, 0, "x"), fan("impeller", 0.55, -1.62, 1.1, 0, "x", 6), cyl("impeller", 0.3, 0.7, -1.3, 1.9, 0),
      cyl("motor", 0.5, 1.5, 1.35, 1.1, 0, "x"), box("motor", 0.5, 0.25, 0.4, 1.35, 1.7, 0), cyl("motor", 0.53, 0.15, 2.15, 1.1, 0, "x"),
      cyl("seal", 0.22, 0.12, -0.88, 1.1, 0, "x"), ring("seal", 0.24, 0.05, -0.8, 1.1, 0, "x"),
      cyl("bearings", 0.27, 0.32, -0.48, 1.1, 0, "x"), cyl("bearings", 0.08, 1.1, -0.35, 1.1, 0, "x"),
      cyl("coupling", 0.3, 0.14, 0.12, 1.1, 0, "x"), cyl("coupling", 0.3, 0.14, 0.32, 1.1, 0, "x"),
      cyl("valves", 0.3, 0.9, -2.2, 1.1, 0, "x"), cyl("valves", 0.45, 0.1, -2.65, 1.1, 0, "x"), pipe("valves", 0.27, [-1.3, 2.2, 0], [-1.3, 3.2, 0]), ring("valves", 0.32, 0.05, -1.3, 2.75, 0.6, "z"), cyl("valves", 0.05, 0.5, -1.3, 2.75, 0.35, "z"),
      cyl("gauges", 0.18, 0.08, -0.75, 2.45, 0.1, "z"), pipe("gauges", 0.03, [-1.05, 2.3, 0.1], [-0.75, 2.27, 0.1]), box("gauges", 0.25, 0.3, 0.2, -1.85, 2.45, 0.1),
      box("panel", 1, 1.5, 0.45, 2.9, 2.3, -0.9), ...each([2.7, 2.9, 3.1], (x) => cyl("panel", 0.06, 0.08, x, 2.7, -0.65, "z")),
    ],
    apart: { impeller: [-0.8, 0.1, 0.3], motor: [1.2, 0.2, 0], seal: [-0.5, 0.2, 1.6], bearings: [0, 0.9, 0.9], coupling: [0.3, -0.2, 1.7], valves: [-1.6, 0.5, -0.4], gauges: [0.2, 1.2, 0.8], panel: [1, 0.6, -0.5], frame: [0, -0.8, 0] },
  },
  extinguisher: {
    shapes: [
      cyl("cylinder", 0.72, 3, 0, 1.6, 0), cyl("cylinder", 0.72, 0.4, 0, 3.3, 0, "y", 0.25), ring("cylinder", 0.7, 0.05, 0, 0.1, 0),
      cyl("agent", 0.55, 2, 0, 1.2, 0), pipe("agent", 0.05, [0, 0.3, 0], [0, 3.3, 0]),
      cyl("valve", 0.2, 0.4, 0, 3.7, 0), box("valve", 1, 0.09, 0.2, 0.3, 4.1, 0), box("valve", 0.85, 0.09, 0.2, 0.28, 3.9, 0), ring("valve", 0.13, 0.03, -0.3, 3.95, 0.12, "z"),
      pipe("hose", 0.09, [-0.2, 3.7, 0], [-0.9, 3.6, 0.1], [-1.15, 2.6, 0.2], [-1.1, 1.8, 0.2]), cyl("hose", 0.13, 1, -1.1, 1.3, 0.2, "y", 0.32),
      box("label", 0.95, 1.1, 0.04, 0, 2, 0.74), box("label", 0.3, 0.45, 0.03, 0.35, 3.35, 0.55),
    ],
    apart: { cylinder: [0, 0, 0], agent: [1.9, 0, 0], valve: [0, 1, 0], hose: [-1.2, 0, 0.2], label: [0.2, 0.1, 1.6] },
  },
  facp: {
    shapes: [
      box("frame", 3, 3.4, 0.8, 0, 2, 0, true),
      box("board", 2.2, 1.1, 0.08, -0.1, 2.3, -0.15), ...each([-0.9, -0.45, 0, 0.45], (x) => box("board", 0.3, 0.75, 0.2, x, 2.3, 0)),
      box("battery", 0.95, 0.65, 0.5, -0.65, 0.75, 0), box("battery", 0.95, 0.65, 0.5, 0.55, 0.75, 0),
      box("psu", 0.6, 0.55, 0.35, 1.05, 1.5, -0.05), cyl("psu", 0.18, 0.15, 1.05, 1.5, 0.17, "z"),
      box("display", 1.4, 0.5, 0.08, -0.3, 3.2, 0.42), ...each([0.75, 1, 1.25], (x) => each([3.05, 3.3], (y) => box("display", 0.14, 0.12, 0.08, x, y, 0.42))),
      ...each([-2.4, 0, 2.4], (x) => [cyl("detectors", 0.34, 0.12, x, 5, 0), cyl("detectors", 0.24, 0.2, x, 4.85, 0)]), pipe("detectors", 0.03, [-2.4, 5.1, 0], [2.4, 5.1, 0]), pipe("detectors", 0.03, [0.9, 3.7, 0], [0.9, 5.1, 0]),
      ...each([-2.5, 2.5], (x) => [cyl("sounders", 0.32, 0.2, x, 3.2, 0, "z"), cyl("sounders", 0.16, 0.2, x, 3.2, 0.18, "z")]),
    ],
    apart: { board: [-0.4, 0.1, 1.2], battery: [0, -0.7, 1.4], psu: [1.6, -0.2, 0.8], display: [0, 0.4, 2], detectors: [0, 0.6, 0], sounders: [0, 0, 0.8], frame: [0, 0, -0.5] },
  },
  emergency_light: {
    shapes: [
      box("frame", 4, 1.7, 0.5, 0, 1.2, -0.1, true), box("frame", 4, 1.7, 0.06, 0, 1.2, -0.36),
      ...each([-1, 0], (x) => cyl("battery", 0.16, 0.9, x, 0.7, -0.1, "x")),
      box("driver", 0.9, 0.35, 0.3, 1.2, 0.75, -0.1), cyl("driver", 0.05, 0.08, 1.4, 0.75, 0.1, "z"),
      box("lamp", 3.4, 0.12, 0.2, 0, 1.75, -0.05), ...each([-1.4, -0.84, -0.28, 0.28, 0.84, 1.4], (x) => cyl("lamp", 0.07, 0.06, x, 1.66, -0.05)),
      box("cover", 3.8, 1.5, 0.06, 0, 1.2, 0.3, true), box("cover", 1.3, 0.16, 0.05, 0.5, 1.2, 0.36), cyl("cover", 0.02, 0.4, -0.35, 1.2, 0.36, "x", 0.32),
    ],
    apart: { battery: [-0.4, -0.9, 0.6], driver: [0.8, -0.8, 0.7], lamp: [0, 1.1, 0.4], cover: [0, 0, 1.8], frame: [0, 0, -0.6] },
  },
  lift: {
    shapes: [
      ...each([-1.35, 1.35], (x) => [box("rails", 0.12, 7.4, 0.16, x, 3.8, 0), ...each([1.2, 3.4], (y) => box("rails", 0.2, 0.25, 0.3, x * 0.92, y, 0))]),
      box("car", 2.2, 2.4, 1.9, 0, 2.3, 0, true), box("car", 2.2, 0.12, 1.9, 0, 1.12, 0), box("car", 0.08, 0.9, 0.35, 0.95, 2.2, 0.45), cyl("car", 0.04, 1.6, -0.95, 2, 0, "z"),
      box("doors", 0.72, 2.1, 0.07, -0.38, 2.25, 1.05), box("doors", 0.72, 2.1, 0.07, 0.38, 2.25, 1.05), box("doors", 2, 0.25, 0.2, 0, 3.5, 1.05), cyl("doors", 0.12, 0.25, 0.7, 3.72, 1.05, "z"),
      cyl("machine", 0.62, 0.3, 0.35, 8, -0.5, "z"), cyl("machine", 0.36, 0.95, 0.35, 8, 0.2, "z"), box("machine", 2.4, 0.15, 1.6, 0.2, 7.3, -0.2),
      cyl("brake", 0.5, 0.14, 0.35, 8, -0.85, "z"), box("brake", 0.18, 0.7, 0.2, -0.2, 8, -0.85), box("brake", 0.18, 0.7, 0.2, 0.9, 8, -0.85),
      ...each([-0.08, 0, 0.08], (d) => [pipe("ropes", 0.022, [-0.27, 8, -0.5 + d], [0, 3.5, -0.3 + d]), pipe("ropes", 0.022, [0.97, 8, -0.5 + d], [0.97, 6, -1.35 + d])]),
      box("controller", 0.9, 1.7, 0.45, 2.3, 8.2, -0.2), box("controller", 0.5, 0.3, 0.06, 2.3, 8.6, 0.06),
      box("counterweight", 1.4, 2, 0.3, 0.6, 5, -1.35), ...each([4.4, 4.8, 5.2, 5.6], (y) => box("counterweight", 1.2, 0.3, 0.36, 0.6, y, -1.35)), cyl("counterweight", 0.18, 0.6, 0, 0.3, 0),
      pipe("cable", 0.04, [-0.7, 1.1, -0.7], [-0.7, 0.3, -0.9], [-1, 0.3, -1.2], [-1.2, 1.5, -1.3], [-1.2, 5, -1.3]),
    ],
    apart: { machine: [0, 1.1, 0.4], brake: [-1.7, 1.1, -0.3], ropes: [0.4, 0.2, -0.2], controller: [1.4, 0.4, 0.3], doors: [0, 0, 1.8], car: [0, 0, 0.2], rails: [0, 0, -0.5], cable: [-1.6, 0, -0.5], counterweight: [1.8, 0, -0.8] },
  },
  heater: {
    shapes: [
      cyl("tank", 1, 3.2, 0, 1.9, 0), cyl("tank", 1, 0.2, 0, 3.6, 0, "y", 0.7), cyl("tank", 0.8, 0.2, 0, 0.2, 0, "y", 1),
      pipe("element", 0.06, [1.05, 0.9, 0], [-0.5, 0.9, 0], [-0.6, 1.05, 0], [-0.5, 1.2, 0], [1.05, 1.2, 0]), cyl("element", 0.25, 0.12, 1.08, 1.05, 0, "x"),
      cyl("anode", 0.09, 2.1, -0.4, 2.6, 0), cyl("anode", 0.15, 0.12, -0.4, 3.75, 0),
      box("thermostat", 0.25, 0.7, 0.5, 1.12, 2, 0), cyl("thermostat", 0.12, 0.08, 1.28, 2.1, 0, "x"),
      cyl("relief", 0.13, 0.4, 0.5, 3.9, 0), pipe("relief", 0.06, [0.5, 3.9, 0], [0.95, 3.9, 0], [1.2, 3.6, 0]), box("relief", 0.35, 0.05, 0.1, 0.5, 4.13, 0),
      pipe("pipes", 0.09, [0, 3.65, -0.4], [0, 4.4, -0.4]), pipe("pipes", 0.09, [-0.95, 0.6, 0], [-1.6, 0.6, 0], [-1.6, 4.4, 0]), ring("pipes", 0.17, 0.04, -1.6, 2.2, 0.2, "z"),
    ],
    apart: { tank: [0, 0, 0], element: [2, -0.2, 0.2], anode: [-0.4, 2.3, 0], thermostat: [1.4, 0.4, 0.3], relief: [0.9, 0.9, 0.2], pipes: [-1, 0.2, -0.3] },
  },
  tank: {
    shapes: [
      ...each([-1.5, 0, 1.5], (x) => each([0.95, 2.35], (y) => [box("shell", 1.44, 1.34, 0.08, x, y, 1.3), box("shell", 1.44, 1.34, 0.08, x, y, -1.3)])),
      ...each([-2.25, 2.25], (x) => each([-0.65, 0.65], (z) => each([0.95, 2.35], (y) => box("shell", 0.08, 1.34, 1.24, x, y, z)))), box("shell", 4.6, 0.08, 2.7, 0, 3.08, 0, true),
      ...each([-0.75, 0.75], (x) => [box("seals", 0.07, 2.8, 0.07, x, 1.65, 1.36), box("seals", 0.07, 2.8, 0.07, x, 1.65, -1.36)]), box("seals", 4.6, 0.07, 0.07, 0, 1.65, 1.36), box("seals", 4.6, 0.07, 0.07, 0, 1.65, -1.36),
      pipe("float", 0.04, [-1.9, 2.6, 0], [-1.1, 2.4, 0]), cyl("float", 0.22, 0.25, -1, 2.38, 0),
      cyl("level", 0.05, 2.2, 1.2, 1.8, 0), box("level", 0.3, 0.3, 0.3, 1.2, 3.3, 0),
      box("hatch", 0.9, 0.12, 0.9, 0, 3.2, 0.3), pipe("hatch", 0.08, [-1.3, 3.1, -0.6], [-1.3, 3.6, -0.6], [-1.05, 3.6, -0.6]), ...each([-0.25, 0.25], (d) => box("hatch", 0.05, 3.4, 0.05, 2.55, 1.7, d)), ...each([0.5, 1, 1.5, 2, 2.5, 3], (y) => box("hatch", 0.05, 0.05, 0.5, 2.55, y, 0)),
      pipe("pipes", 0.11, [-2.25, 2.7, 0], [-3, 2.7, 0], [-3, 0.4, 0]), pipe("pipes", 0.13, [-2.25, 0.5, 0.7], [-3.3, 0.5, 0.7]), ring("pipes", 0.24, 0.04, -2.9, 0.85, 0.7),
      box("shell", 4.6, 0.12, 2.7, 0, 0.18, 0),
    ],
    apart: { shell: [0, 0, 0], seals: [0, 0.1, 1.5], float: [-0.4, 1.7, 0.4], level: [0.7, 1.5, 0], hatch: [0.8, 0.9, 0.3], pipes: [-1.2, 0, 0.2] },
  },
};
