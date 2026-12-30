/**
 * The 3D drawing of each equipment type, as plain data: which simple solids make up each part and its
 * components, and which way they move when the drawing is pulled apart. Typical layouts, not a maker's drawing.
 * Units are arbitrary, y is up and z points to the viewer. `part` is a key from part-catalogue.ts, or
 * "part.component" for a piece listed in part-components.ts (unit tested).
 */
export type Vec = [number, number, number];
export type Axis = "x" | "y" | "z";
export type Shape = { part: string; /** A see-through cover: faint, and a click goes to what is behind it. */ shell?: boolean } & (
  | { kind: "box"; size: Vec; at: Vec }
  | { kind: "cyl"; r: number; r2?: number; len: number; at: Vec; axis: Axis }
  | { kind: "ring"; r: number; tube: number; at: Vec; axis: Axis }
  | { kind: "fan"; r: number; at: Vec; axis: Axis; blades: number }
  | { kind: "fins"; size: Vec; at: Vec; count: number }
  | { kind: "pipe"; r: number; points: Vec[] }
  /** A lobed or toothed cylinder: screw rotors, windings, finned motor casings. */
  | { kind: "rotor"; r: number; len: number; at: Vec; axis: Axis; lobes: number; twist: number; depth: number }
  | { kind: "tubes"; r: number; count: number; len: number; at: Vec; axis: Axis; tube: number }
  | { kind: "bolts"; r: number; count: number; at: Vec; axis: Axis; size: number }
  | { kind: "spring"; r: number; len: number; at: Vec; axis: Axis; turns: number; tube: number }
  /** A scroll casing for a centrifugal fan or pump, outlet pointing up. */
  | { kind: "volute"; r: number; depth: number; at: Vec; axis: Axis }
);
export type Drawing = {
  shapes: Shape[];
  /** Where each part goes when the whole drawing is pulled apart. */
  apart: Record<string, Vec>;
  /** Where a component goes when its part is opened, if moving straight out from the middle is not clear enough. */
  open?: Record<string, Vec>;
};

const box = (part: string, w: number, h: number, d: number, x: number, y: number, z: number, shell = false): Shape => ({ part, kind: "box", size: [w, h, d], at: [x, y, z], shell });
const cyl = (part: string, r: number, len: number, x: number, y: number, z: number, axis: Axis = "y", r2?: number): Shape => ({ part, kind: "cyl", r, r2, len, at: [x, y, z], axis });
const ring = (part: string, r: number, tube: number, x: number, y: number, z: number, axis: Axis = "y"): Shape => ({ part, kind: "ring", r, tube, at: [x, y, z], axis });
const fan = (part: string, r: number, x: number, y: number, z: number, axis: Axis = "y", blades = 6): Shape => ({ part, kind: "fan", r, at: [x, y, z], axis, blades });
/** A finned block: heat exchanger coils, plate packs, filters, battery rows. Fins are spread along x. */
const fins = (part: string, w: number, h: number, d: number, x: number, y: number, z: number, count = 12): Shape => ({ part, kind: "fins", size: [w, h, d], at: [x, y, z], count });
const pipe = (part: string, r: number, ...points: Vec[]): Shape => ({ part, kind: "pipe", r, points });
const rotor = (part: string, r: number, len: number, x: number, y: number, z: number, axis: Axis, lobes: number, twist = 0, depth = 0.14): Shape => ({ part, kind: "rotor", r, len, at: [x, y, z], axis, lobes, twist, depth });
const tubes = (part: string, r: number, count: number, len: number, x: number, y: number, z: number, axis: Axis = "x", tube = 0.03): Shape => ({ part, kind: "tubes", r, count, len, at: [x, y, z], axis, tube });
const bolts = (part: string, r: number, count: number, x: number, y: number, z: number, axis: Axis = "x", size = 0.035): Shape => ({ part, kind: "bolts", r, count, at: [x, y, z], axis, size });
const spring = (part: string, r: number, len: number, x: number, y: number, z: number, axis: Axis = "y", turns = 5, tube = 0.025): Shape => ({ part, kind: "spring", r, len, at: [x, y, z], axis, turns, tube });
const volute = (part: string, r: number, depth: number, x: number, y: number, z: number, axis: Axis): Shape => ({ part, kind: "volute", r, depth, at: [x, y, z], axis });
const see = (s: Shape): Shape => ({ ...s, shell: true });
const each = <T>(xs: T[], f: (x: T, i: number) => Shape | Shape[]): Shape[] => xs.flatMap(f);

/** Point at distance d along an axis from x, y, z. */
const along = (axis: Axis, [x, y, z]: Vec, d: number): Vec => (axis === "x" ? [x + d, y, z] : axis === "y" ? [x, y + d, z] : [x, y, z + d]);
/** An electric motor: finned casing, windings, a bearing at each end, terminal box, and a cooling fan at the back. */
const motor = (p: string, at: Vec, r: number, len: number, axis: Axis, has: ("windings" | "mbearings" | "terminals" | "cooling")[], back = 1): Shape[] => {
  const k = (c: (typeof has)[number]) => (has.includes(c) ? `${p}.${c}` : p);
  const [bx, by, bz] = along(axis, at, len * 0.62 * back);
  return [
    see(rotor(p, r, len, ...at, axis, 28, 0, 0.07)),
    cyl(p, r * 0.14, len * 1.35, ...along(axis, at, -len * 0.12 * back), axis),
    rotor(k("windings"), r * 0.74, len * 0.52, ...at, axis, 16, 0, 0.12),
    ...each([-0.42, 0.42], (d) => ring(k("mbearings"), r * 0.3, r * 0.12, ...along(axis, at, len * d), axis)),
    box(k("terminals"), r * 0.9, r * 0.5, r * 0.8, at[0], at[1] + r * 1.18, at[2]),
    ...(has.includes("cooling") ? [fan(k("cooling"), r * 0.72, bx, by, bz, axis, 7), see(cyl(k("cooling"), r * 0.96, len * 0.22, bx, by, bz, axis))] : []),
  ];
};
/** A motor starter: contactors above their overload relays, with the isolator at the top. */
const starter = (p: string, x: number, y: number, z: number, w: number, h: number, d: number, last?: string): Shape[] => [
  box(p, w, h, d, x, y, z, true),
  ...each([-0.27, 0, 0.27], (k) => [
    box(`${p}.contactors`, w * 0.2, h * 0.16, d * 0.5, x + k * w, y + h * 0.05, z), box(`${p}.contactors`, w * 0.1, h * 0.05, d * 0.15, x + k * w, y + h * 0.05, z + d * 0.3),
    box(`${p}.overload`, w * 0.2, h * 0.1, d * 0.42, x + k * w, y - h * 0.13, z), cyl(`${p}.overload`, w * 0.04, 0.03, x + k * w, y - h * 0.13, z + d * 0.23, "z"),
  ]),
  box(`${p}.isolator`, w * 0.5, h * 0.18, d * 0.5, x, y + h * 0.34, z), cyl(`${p}.isolator`, w * 0.1, d * 0.4, x, y + h * 0.34, z + d * 0.42, "z"), box(`${p}.isolator`, w * 0.06, h * 0.12, 0.05, x, y + h * 0.34, z + d * 0.64),
  ...(last ? [box(last, w * 0.8, h * 0.06, d * 0.25, x, y - h * 0.32, z), ...each([-0.3, -0.1, 0.1, 0.3], (k) => pipe(last, 0.025, [x + k * w, y - h * 0.34, z], [x + k * w, y - h * 0.5, z]))] : []),
];
/** A controller with its board, screen and sensors on short leads. */
const controller = (p: string, x: number, y: number, z: number): Shape[] => [
  box(p, 0.62, 0.62, 0.16, x, y, z, true),
  box(`${p}.board`, 0.5, 0.46, 0.03, x, y, z - 0.04), ...each([[-0.14, 0.1], [0.1, 0.12], [0.02, -0.12]] as [number, number][], ([dx, dy]) => box(`${p}.board`, 0.12, 0.08, 0.05, x + dx, y + dy, z - 0.01)),
  box(`${p}.display`, 0.4, 0.22, 0.04, x, y + 0.12, z + 0.1), ...each([-0.12, 0, 0.12], (d) => box(`${p}.display`, 0.07, 0.05, 0.03, x + d, y - 0.1, z + 0.1)),
  ...each([0.12, -0.02], (d) => [cyl(`${p}.pressure`, 0.05, 0.16, x - 0.52, y + d, z, "x"), pipe(`${p}.pressure`, 0.012, [x - 0.44, y + d, z], [x - 0.31, y + d, z])]),
  ...each([-0.2, -0.32], (d) => [cyl(`${p}.temperature`, 0.022, 0.26, x + 0.52, y + d, z, "x"), pipe(`${p}.temperature`, 0.012, [x + 0.4, y + d, z], [x + 0.31, y + d, z])]),
];
/** A screw compressor lying along x, opened up. */
const screw = (p: string, x: number, y: number, z: number, k: number): Shape[] => [
  see(cyl(p, 0.36 * k, 1.35 * k, x, y, z, "x")), see(cyl(p, 0.26 * k, 0.3 * k, x + 0.82 * k, y, z, "x")), bolts(p, 0.33 * k, 10, x + 0.68 * k, y, z, "x"), bolts(p, 0.33 * k, 10, x - 0.68 * k, y, z, "x"),
  rotor(`${p}.windings`, 0.27 * k, 0.4 * k, x - 0.42 * k, y, z, "x", 16, 0, 0.12), cyl(`${p}.windings`, 0.06 * k, 0.5 * k, x - 0.42 * k, y, z, "x"),
  rotor(`${p}.rotors`, 0.16 * k, 0.55 * k, x + 0.22 * k, y + 0.09 * k, z - 0.09 * k, "x", 5, 3.4, 0.26), rotor(`${p}.rotors`, 0.14 * k, 0.55 * k, x + 0.22 * k, y - 0.12 * k, z + 0.1 * k, "x", 6, -2.8, 0.26),
  ...each([-0.14, 0.58], (d) => ring(`${p}.bearings`, 0.19 * k, 0.05 * k, x + d * k, y, z, "x")),
  box(`${p}.oil`, 0.9 * k, 0.09 * k, 0.36 * k, x, y - 0.3 * k, z),
  cyl(`${p}.oilfilter`, 0.1 * k, 0.4 * k, x + 0.55 * k, y - 0.2 * k, z + 0.5 * k), ring(`${p}.oilfilter`, 0.1 * k, 0.02, x + 0.55 * k, y, z + 0.5 * k),
  cyl(`${p}.slide`, 0.05 * k, 0.6 * k, x + 0.25 * k, y + 0.27 * k, z, "x"), ...each([0.1, 0.35], (d) => box(`${p}.slide`, 0.1 * k, 0.14 * k, 0.1 * k, x + d * k, y + 0.42 * k, z)),
  box(`${p}.terminals`, 0.34 * k, 0.22 * k, 0.3 * k, x - 0.42 * k, y + 0.46 * k, z),
];
/** A shell with tubes, a bolted water box at each end, and what an evaporator or condenser carries. */
const shellTube = (p: string, r: number, len: number, x: number, y: number, z: number, has: string[]): Shape[] => [
  see(cyl(p, r, len, x, y, z, "x")),
  tubes(`${p}.tubes`, r * 0.8, 24, len * 0.98, x, y, z, "x", r * 0.06),
  ...each([-1, 1], (s) => [cyl(`${p}.heads`, r * 1.12, 0.16, x + s * (len / 2 + 0.08), y, z, "x"), bolts(`${p}.heads`, r * 1.02, 12, x + s * (len / 2 + 0.18), y, z, "x")]),
  ...each([0.42, -0.42], (d) => cyl(`${p}.heads`, r * 0.26, 0.4, x - len / 2 - 0.34, y + d * r, z, "x")),
  ...(has.includes("insulation") ? each([-0.25, 0.25], (d) => see(cyl(`${p}.insulation`, r * 1.13, len * 0.44, x + d * len, y, z, "x"))) : []),
  ...(has.includes("relief") ? [cyl(`${p}.relief`, 0.06, 0.24, x + len * 0.18, y + r + 0.12, z), cyl(`${p}.relief`, 0.09, 0.1, x + len * 0.18, y + r + 0.28, z), pipe(`${p}.relief`, 0.035, [x + len * 0.18, y + r + 0.28, z], [x + len * 0.18 + 0.22, y + r + 0.28, z])] : []),
  ...(has.includes("flow") ? [box(`${p}.flow`, 0.17, 0.17, 0.17, x - len / 2 - 0.4, y + r * 0.42 + 0.22, z), cyl(`${p}.flow`, 0.03, 0.14, x - len / 2 - 0.4, y + r * 0.42 + 0.1, z)] : []),
];
/** Refrigerant line: filter drier, sight glass, expansion valve with its actuator. */
const expansion = (p: string, x: number, y: number, z: number): Shape[] => [
  pipe(p, 0.045, [x - 0.75, y, z], [x + 0.75, y, z]),
  cyl(`${p}.drier`, 0.13, 0.46, x - 0.42, y, z, "x"), cyl(`${p}.glass`, 0.09, 0.1, x, y, z + 0.03, "z"), ring(`${p}.glass`, 0.09, 0.02, x, y, z + 0.08, "z"),
  cyl(`${p}.body`, 0.11, 0.3, x + 0.42, y, z), cyl(`${p}.body`, 0.08, 0.3, x + 0.42, y, z, "x"), cyl(`${p}.actuator`, 0.1, 0.2, x + 0.42, y + 0.27, z), box(`${p}.actuator`, 0.12, 0.07, 0.12, x + 0.42, y + 0.41, z),
];
const feet = (p: string, xs: number[], z: number, y = 0, r = 0.1): Shape[] => each(xs, (x) => each([-z, z], (d) => [spring(p, r, 0.2, x, y, d), box(p, r * 2.6, 0.03, r * 2.6, x, y - 0.12, d)]));
/** A valve actuator on top of a valve that sits on a pipe along x. */
const ctrlValve = (body: string, act: string, x: number, y: number, z: number, k = 1): Shape[] => [cyl(body, 0.13 * k, 0.34 * k, x, y, z, "x"), ...each([-0.19, 0.19], (d) => cyl(body, 0.17 * k, 0.05 * k, x + d * k, y, z, "x")), cyl(body, 0.05 * k, 0.3 * k, x, y + 0.2 * k, z), box(act, 0.3 * k, 0.24 * k, 0.24 * k, x, y + 0.45 * k, z), cyl(act, 0.05 * k, 0.05 * k, x, y + 0.6 * k, z)];
const gauge = (p: string, x: number, y: number, z: number, r = 0.14): Shape[] => [cyl(p, r, 0.07, x, y, z, "z"), ring(p, r, 0.015, x, y, z + 0.04, "z"), box(p, 0.015, r * 0.7, 0.01, x + r * 0.2, y + r * 0.2, z + 0.05), cyl(p, 0.025, r * 1.2, x, y - r * 1.5, z)];

export const DRAWINGS: Record<string, Drawing> = {
  chiller: {
    shapes: [
      ...each([-1.12, 1.12], (z) => box("frame.rails", 6.4, 0.2, 0.18, 0, 0.12, z)), ...each([-3, -1, 1, 3], (x) => box("frame", 0.12, 0.12, 2.1, x, 0.12, 0)), ...feet("frame.mounts", [-2.9, 0, 2.9], 1.12, -0.1),
      ...each([-3.1, 3.1], (x) => each([-1.1, 1.1], (z) => box("frame", 0.12, 2.9, 0.12, x, 1.65, z))), ...each([-1.12, 1.12], (z) => box("frame", 6.4, 0.12, 0.14, 0, 3.12, z)), ...each([-3.1, -1.5, 0, 1.5, 3.1], (x) => box("frame", 0.1, 0.1, 2.2, x, 3.12, 0)),
      ...each([-1.08, 1.08], (z) => [fins("condenser.fins", 5.9, 1.7, 0.18, 0, 2.15, z, 48), ...each([1.5, 1.93, 2.37, 2.8], (y) => pipe("condenser.tubes", 0.035, [-3, y, z * 1.09], [2.95, y, z * 1.09])), ...each([-2.98, 2.98], (x) => pipe("condenser.joints", 0.07, [x, 1.25, z * 1.1], [x, 3, z * 1.1]))]),
      ...each([-2.25, -0.75, 0.75, 2.25], (x) => [see(cyl("fans", 0.7, 0.28, x, 3.32, 0)), fan("fans.blades", 0.62, x, 3.36, 0, "y", 5), cyl("fans.motor", 0.17, 0.32, x, 3.12, 0), ...each([0.24, 0.46, 0.68], (r) => ring("fans.guard", r, 0.014, x, 3.5, 0)), ...each([0, 1], (k) => box("fans.guard", k ? 0.02 : 1.36, 0.02, k ? 1.36 : 0.02, x, 3.5, 0))]),
      ...screw("compressor", -1.55, 1.4, 0.35, 1), cyl("compressor", 0.36, 1.35, 0.45, 1.4, 0.35, "x"), cyl("compressor", 0.26, 0.3, 1.27, 1.4, 0.35, "x"), box("compressor", 0.34, 0.22, 0.3, 0.03, 1.86, 0.35), ...each([-0.73, 1.27], (x) => pipe("compressor", 0.07, [x, 1.6, 0.35], [x, 2.1, 0.35], [x, 2.35, 0.85])),
      ...shellTube("evaporator", 0.42, 4.4, -0.4, 0.75, -0.45, ["insulation", "relief", "flow"]),
      ...expansion("valve", -1, 0.5, 0.75), pipe("valve", 0.045, [-0.25, 0.5, 0.75], [0, 0.5, 0.5], [0, 0.55, -0.1]),
      ...starter("starter", 2.4, 1.1, 0.3, 0.95, 1.7, 0.5, "starter.terminals"),
      ...controller("controls", 2.4, 2.3, 0.7),
    ],
    apart: { fans: [0, 1.5, 0], condenser: [0, 0.3, 1.9], compressor: [-0.4, 0.2, 1], evaporator: [0, -0.3, -1.7], valve: [0, -0.7, 1.9], starter: [1.6, 0, 0.2], controls: [2, 0.6, 1.3], frame: [0, -0.7, 0] },
    open: { "condenser.tubes": [0, 0.9, 1], "condenser.joints": [0, -0.2, 1.9], "condenser.fins": [0, 0, 0], "fans.blades": [0, 0, 0], "fans.guard": [0, 1, 0], "fans.motor": [0, -0.9, 0], "frame.rails": [0, 0.3, 0.6], "frame.mounts": [0, -0.6, 0], "evaporator.tubes": [0, 1.1, 0.3], "evaporator.insulation": [0, -1, 0.4], "evaporator.heads": [0, 0, 0], "evaporator.relief": [0.2, 0.3, 0], "evaporator.flow": [-0.3, 0.6, 0] },
  },
  chiller_water: {
    shapes: [
      ...each([-0.75, 0.75], (z) => box("frame", 5.2, 0.16, 0.3, 0, 0.08, z)), ...each([-2, 2], (x) => box("frame", 0.16, 0.9, 1.9, x, 0.6, 0)), ...feet("frame.mounts", [-2.3, 2.3], 0.75, -0.12, 0.13),
      ...shellTube("evaporator", 0.55, 4.6, 0, 0.95, 0.66, ["insulation", "relief", "flow"]),
      ...shellTube("condenser", 0.5, 4.6, 0, 0.9, -0.62, ["relief"]),
      ...screw("compressor", -0.4, 2.3, 0, 1.35), pipe("compressor", 0.14, [-1.2, 2.05, 0], [-1.7, 2, 0.35], [-1.7, 1.4, 0.62]), pipe("compressor", 0.12, [0.75, 2.2, 0], [1, 2, -0.35], [1, 1.35, -0.6]),
      ...expansion("valve", 1.2, 0.3, 0.05), pipe("valve", 0.045, [1.95, 0.3, 0.05], [2.1, 0.35, 0.3], [2.1, 0.55, 0.5]),
      ...starter("starter", 1.85, 2.5, -0.05, 1, 1.7, 0.6, "starter.terminals"), ...controller("controls", 1.85, 2.5, 0.85),
    ],
    apart: { evaporator: [0, 0, 1.4], condenser: [0, 0, -1.4], compressor: [-0.7, 1.2, 0], valve: [0.3, -0.7, 2.3], starter: [1.3, 0.8, 0], controls: [0.6, 0.2, 2], frame: [0, -0.8, 0] },
    open: { "evaporator.tubes": [0, 1.4, 0.3], "evaporator.insulation": [0, -1.3, 0.4], "evaporator.heads": [0, 0, 0], "evaporator.relief": [0.3, 0.4, 0], "evaporator.flow": [-0.4, 0.8, 0], "condenser.tubes": [0, 1.3, 0.3], "condenser.heads": [0, 0, 0], "condenser.relief": [0.3, 0.4, 0], "frame.mounts": [0, -0.6, 0] },
  },
  ahu: {
    shapes: [
      box("frame.panels", 7, 0.05, 2, 0, 2.4, 0, true), box("frame.panels", 7, 2.2, 0.05, 0, 1.3, -1, true), ...each([-2.35, 0, 2.35], (x) => box("frame.panels", 2.25, 2.1, 0.04, x, 1.3, 1, true)),
      ...each([-3.5, -1.17, 1.17, 3.5], (x) => each([-1, 1], (z) => box("frame", 0.08, 2.2, 0.08, x, 1.3, z))), ...each([-1, 1], (z) => each([0.2, 2.4], (y) => box("frame", 7, 0.08, 0.08, 0, y, z))), box("frame", 7, 0.06, 2, 0, 0.17, 0),
      ...each([-1.75, 1.7], (x) => [box("frame.doors", 0.9, 0.04, 0.05, x, 2.2, 1.04), box("frame.doors", 0.9, 0.04, 0.05, x, 0.42, 1.04), box("frame.doors", 0.04, 1.8, 0.05, x - 0.45, 1.31, 1.04), box("frame.doors", 0.04, 1.8, 0.05, x + 0.45, 1.31, 1.04), box("frame.doors", 0.05, 0.22, 0.12, x + 0.34, 1.3, 1.08)]),
      ...feet("frame.mounts", [-3.2, 0, 3.2], 0.85, 0.02),
      ...each([-0.68, -0.34, 0, 0.34, 0.68], (y) => [box("damper.blades", 0.06, 0.27, 1.55, -3.4, 1.3 + y, 0), box("damper.linkage", 0.18, 0.04, 0.04, -3.28, 1.3 + y, 0.84)]), box("damper.linkage", 0.04, 1.5, 0.04, -3.19, 1.3, 0.84), box("damper.actuator", 0.26, 0.42, 0.24, -3.3, 1.2, 1.2), cyl("damper.actuator", 0.04, 0.3, -3.3, 1.2, 1.02, "z"),
      ...each([-0.47, 0.47], (z) => each([0.82, 1.77], (y) => [fins("filter.pre", 0.09, 0.86, 0.86, -2.85, y, z, 3)])), ...each([-0.47, 0.47], (z) => each([0.82, 1.77], (y) => each([-0.27, 0, 0.27], (d) => box("filter.bag", 0.62, 0.8, 0.14, -2.35, y, z + d)))), ...gauge("filter.gauge", -2.55, 1.95, 1.12, 0.13),
      fins("coil.fins", 0.6, 1.8, 1.7, -1, 1.35, 0, 14), ...each([-1.25, -0.75], (x) => pipe("coil.joints", 0.06, [x, 0.5, 0.92], [x, 2.2, 0.92])), pipe("coil.joints", 0.05, [-1.25, 0.8, 0.92], [-1.25, 0.8, 1.6]), pipe("coil.joints", 0.05, [-0.75, 1.75, 0.92], [-0.75, 1.75, 1.6]), pipe("coil.valve", 0.05, [-0.75, 1.75, 1.6], [0.1, 1.75, 1.6]), ...ctrlValve("coil.valve", "coil.actuator", -0.25, 1.75, 1.6, 0.85),
      box("drain.pan", 1.15, 0.03, 1.8, -1, 0.28, 0), ...each([-0.9, 0.9], (z) => box("drain.pan", 1.15, 0.12, 0.03, -1, 0.34, z)), ...each([-0.57, 0.57], (d) => box("drain.pan", 0.03, 0.12, 1.8, -1 + d, 0.34, 0)), pipe("drain.trap", 0.05, [-1, 0.28, 0.9], [-1, 0.28, 1.25], [-1, 0.02, 1.3], [-1, 0.02, 1.5], [-1, 0.2, 1.55], [-1, 0.2, 1.8]),
      see(volute("fan.scroll", 0.62, 0.85, 2.1, 1.25, -0.25, "z")), ring("fan.scroll", 0.42, 0.05, 2.1, 1.25, 0.2, "z"), rotor("fan.wheel", 0.55, 0.7, 2.1, 1.25, -0.25, "z", 32, 0, 0.2), fan("fan.wheel", 0.5, 2.1, 1.25, 0.12, "z", 6), cyl("fan.shaft", 0.055, 1.75, 2.1, 1.25, -0.05, "z"),
      ...motor("motor", [0.75, 0.62, 0.02], 0.27, 0.62, "z", ["windings", "mbearings", "terminals"], -1), box("motor", 0.66, 0.08, 0.72, 0.75, 0.3, 0.02),
      box("motor.vfd", 0.42, 0.68, 0.2, 0.55, 1.75, -0.8), box("motor.vfd", 0.22, 0.14, 0.03, 0.55, 1.88, -0.69), fins("motor.vfd", 0.36, 0.2, 0.1, 0.55, 1.54, -0.68, 7),
      ...each([0.6, 0.7], (z) => [pipe("belts.belt", 0.028, [0.68, 0.79, z], [1.96, 1.53, z]), pipe("belts.belt", 0.028, [0.86, 0.48, z], [2.22, 0.98, z])]), cyl("belts.pulleys", 0.31, 0.2, 2.1, 1.25, 0.65, "z"), ring("belts.pulleys", 0.31, 0.03, 2.1, 1.25, 0.65, "z"), cyl("belts.pulleys", 0.18, 0.2, 0.75, 0.62, 0.65, "z"),
      ...each([["bearings.drive", 0.4], ["bearings.far", -0.9]] as [string, number][], ([k, z]) => [ring(k, 0.12, 0.05, 2.1, 1.25, z, "z"), box(k, 0.36, 0.08, 0.14, 2.1, 1.07, z), bolts(k, 0.15, 2, 2.1, 1.12, z, "y")]),
    ],
    apart: { damper: [-1.4, 0, 0], filter: [-0.9, 0, 1.2], coil: [-0.3, 0.4, 2], drain: [-0.3, -1, 1], fan: [0.8, 1.3, -0.4], motor: [-0.2, -0.5, 1.6], belts: [0.6, 0.1, 2.4], bearings: [1.9, -0.2, 0.8], frame: [0, 0, -0.6] },
    open: { "fan.scroll": [0, 0, -1.1], "fan.wheel": [0, 0, 0.2], "fan.shaft": [0, 0, 1.6], "belts.belt": [0, 0, 0.5], "belts.pulleys": [0, 0, -0.3], "bearings.drive": [0, 0, 0.5], "bearings.far": [0, 0, -0.4], "filter.pre": [-0.8, 0, 0], "filter.bag": [0.2, 0, 0], "filter.gauge": [0, 0.5, 0.3], "coil.joints": [0, 0, 0.6], "coil.valve": [0.4, 0, 1], "coil.actuator": [0.4, 0.5, 1], "coil.fins": [0, 0, -0.3], "damper.blades": [-0.2, 0, -0.3], "damper.linkage": [0, 0, 0.5], "damper.actuator": [0, -0.2, 0.9], "motor.vfd": [-0.3, 0.3, 0], "frame.panels": [0, 0.3, 0], "frame.doors": [0, 0, 1.2], "frame.mounts": [0, -0.6, 0] },
  },
  fcu: {
    shapes: [
      box("frame", 4, 1.1, 1.8, 0, 0.75, 0, true),
      fins("coil.fins", 2.6, 0.85, 0.35, -0.2, 0.75, 0.45, 30), ...each([0.5, 0.75, 1], (y) => pipe("coil.joints", 0.03, [-1.55, y, 0.45], [1.2, y, 0.45])), pipe("coil.joints", 0.05, [1.2, 0.45, 0.45], [1.2, 1.05, 0.45]), pipe("coil.joints", 0.05, [1.2, 0.55, 0.45], [2.2, 0.55, 0.45]), pipe("coil.joints", 0.05, [1.2, 0.95, 0.45], [2.2, 0.95, 0.45]),
      ...each([-1.1, 0.7], (x) => [see(volute("fan.housing", 0.32, 0.8, x, 0.7, -0.35, "x")), rotor("fan.wheels", 0.28, 0.7, x, 0.7, -0.35, "x", 24, 0, 0.2), fan("fan.wheels", 0.25, x + 0.36, 0.7, -0.35, "x", 6)]),
      see(rotor("motor", 0.2, 0.5, -0.2, 0.7, -0.35, "x", 20, 0, 0.07)), rotor("motor.windings", 0.15, 0.3, -0.2, 0.7, -0.35, "x", 12, 0, 0.12), cyl("motor", 0.035, 2.5, -0.2, 0.7, -0.35, "x"), cyl("motor.capacitor", 0.07, 0.28, -0.2, 1.05, -0.35, "x"),
      fins("filter", 3.4, 0.9, 0.08, 0, 0.75, -0.86, 30),
      box("drain.pan", 3.2, 0.03, 0.7, -0.1, 0.22, 0.5), ...each([0.16, 0.84], (z) => box("drain.pan", 3.2, 0.12, 0.03, -0.1, 0.28, z)), pipe("drain.pipe", 0.05, [1.5, 0.22, 0.5], [2, 0.2, 0.5], [2.4, 0.1, 0.5], [2.4, -0.3, 0.5]),
      ...ctrlValve("valve.body", "valve.actuator", 2.5, 0.95, 0.45, 0.9), pipe("valve.body", 0.05, [2.65, 0.95, 0.45], [3, 0.95, 0.45]),
      box("controls", 0.42, 0.56, 0.08, 3.2, 1.6, 1), box("controls", 0.28, 0.18, 0.03, 3.2, 1.7, 1.05), ...each([-0.1, 0.1], (d) => box("controls", 0.08, 0.06, 0.03, 3.2 + d, 1.46, 1.05)),
    ],
    apart: { coil: [0, 0.2, 1.4], fan: [-0.4, 0.9, -0.7], motor: [0, 1.7, -0.3], filter: [0, 0, -1.8], drain: [0, -1, 0.7], valve: [0.8, 0.3, 0.6], controls: [0.7, 0.7, 0.5], frame: [0, 0, 0] },
    open: { "fan.housing": [0, 0.5, -0.8], "fan.wheels": [0, 0, 0.3], "coil.joints": [0.2, 0.2, 0.9], "coil.fins": [0, 0, 0], "motor.windings": [0, 0.4, 0.4], "drain.pan": [0, 0, 0], "drain.pipe": [0.4, 0, 0.2] },
  },
  split: {
    shapes: [
      box("condenser.casing", 2.4, 1.8, 0.9, -1, 0.95, 0, true), ...each([-1.9, -0.1], (x) => box("condenser.casing", 0.2, 0.1, 1, x, 0, 0)), fins("condenser.fins", 2.1, 1.6, 0.14, -1, 0.95, -0.36, 36), ...each([0.42, 0.62], (y) => [cyl("condenser.valves", 0.06, 0.2, 0.28, y, -0.2, "x"), cyl("condenser.valves", 0.045, 0.14, 0.28, y + 0.08, -0.2)]),
      fan("fan.blade", 0.62, -1.35, 0.95, 0.3, "z", 3), cyl("fan.motor", 0.14, 0.34, -1.35, 0.95, 0.02, "z"), ...each([0.25, 0.48, 0.7], (r) => ring("fan", r, 0.016, -1.35, 0.95, 0.46, "z")),
      see(cyl("compressor", 0.27, 0.8, -0.18, 0.56, 0.02)), cyl("compressor", 0.27, 0.12, -0.18, 1.02, 0.02, "y", 0.12), rotor("compressor.windings", 0.2, 0.36, -0.18, 0.68, 0.02, "y", 14, 0, 0.12), cyl("compressor.capacitor", 0.075, 0.3, -0.18, 1.35, 0.1), ...each([0, 2.1, 4.2], (a) => cyl("compressor.mounts", 0.06, 0.1, -0.18 + 0.27 * Math.cos(a), 0.12, 0.02 + 0.27 * Math.sin(a))),
      box("coil", 2.6, 0.85, 0.6, 2.6, 3, -0.2, true), fins("coil.fins", 2.3, 0.5, 0.12, 2.6, 3.08, -0.05, 36), rotor("coil.blower", 0.15, 2.2, 2.6, 2.78, -0.2, "x", 20, 0, 0.2), box("coil.tray", 2.4, 0.04, 0.3, 2.6, 2.6, -0.12), box("coil.tray", 2.4, 0.1, 0.02, 2.6, 2.64, 0.03),
      fins("filter", 2.3, 0.5, 0.05, 2.6, 3.1, 0.18, 26),
      ...each([[0.62, 0, 0.055], [0.42, 0.15, 0.035]] as [number, number, number][], ([y, d, r]) => [pipe("pipes.copper", r, [0.38, y, -0.2], [0.8 + d, y, -0.4], [0.8 + d, 2.75, -0.4], [1.3, 2.9 - d, -0.3]), pipe("pipes.insulation", r + 0.05, [0.8 + d, y + 0.25, -0.4], [0.8 + d, 2.55, -0.4]), cyl("pipes.flares", 0.08, 0.1, 0.46, y, -0.22, "x"), cyl("pipes.flares", 0.08, 0.1, 1.3, 2.9 - d, -0.3, "x")]),
      box("controls.board", 0.32, 0.4, 0.03, 3.65, 2.95, 0.05), ...each([-0.08, 0.08], (d) => box("controls.board", 0.09, 0.09, 0.07, 3.65 + d, 3, 0.08)), box("controls.remote", 0.2, 0.55, 0.06, 3.3, 1.7, 0.4), box("controls.remote", 0.14, 0.14, 0.02, 3.3, 1.86, 0.44), ...each([1.5, 1.62], (y) => each([-0.05, 0.05], (d) => box("controls.remote", 0.05, 0.05, 0.02, 3.3 + d, y, 0.44))),
    ],
    apart: { condenser: [-0.3, 0, -0.7], fan: [-0.6, 0.2, 1.5], compressor: [0.5, -0.2, 1.3], coil: [0, 0.7, -0.3], filter: [0, 0.2, 1.3], pipes: [0.3, 0, -0.9], controls: [0.9, -0.2, 0.7] },
    open: { "condenser.casing": [0, 0, 0.5], "condenser.fins": [0, 0.2, -0.8], "condenser.valves": [0.6, 0, 0.3], "fan.blade": [0, 0, 0.2], "fan.motor": [0, 0, -0.8], "compressor.windings": [-0.6, 0.3, 0.3], "compressor.capacitor": [0.4, 0.2, 0], "compressor.mounts": [0, -0.4, 0], "coil.blower": [0, -0.3, 0.9], "coil.tray": [0, -0.7, 0], "coil.fins": [0, 0.8, 0], "pipes.insulation": [0.5, 0, 0.5], "pipes.flares": [0, 0, 0.6], "pipes.copper": [0, 0, 0] },
  },
  phe: {
    shapes: [
      fins("plates.flow", 1.8, 2.5, 1, 0, 1.6, 0, 30), ...each([-0.98, 0.98], (x) => box("plates.end", 0.05, 2.56, 1.06, x, 1.6, 0)),
      ...each([-0.72, -0.36, 0, 0.36, 0.72], (x) => [box("gaskets", 0.05, 2.62, 0.05, x, 1.6, 0.54), box("gaskets", 0.05, 2.62, 0.05, x, 1.6, -0.54), box("gaskets", 0.05, 0.05, 1.12, x, 2.91, 0), box("gaskets", 0.05, 0.05, 1.12, x, 0.29, 0)]),
      box("frame.fixed", 0.18, 3.2, 1.4, -1.2, 1.6, 0), ...each([0.6, 2.6], (y) => each([-0.38, 0.38], (z) => ring("frame.fixed", 0.2, 0.04, -1.32, y, z, "x"))), box("frame.press", 0.18, 3, 1.4, 1.2, 1.6, 0), box("frame.bars", 4, 0.16, 0.2, 0.5, 3.25, 0), box("frame.bars", 4, 0.12, 0.2, 0.5, 0.02, 0), box("frame", 0.2, 3.3, 0.3, 2.5, 1.6, 0),
      ...each([0.5, 1.6, 2.7], (y) => each([-0.82, 0.82], (z) => [cyl("bolts", 0.05, 3.1, 0.15, y, z, "x"), cyl("bolts", 0.11, 0.12, 1.45, y, z, "x"), cyl("bolts", 0.11, 0.12, -1.42, y, z, "x")])),
      ...each([0.6, 2.6], (y) => each([-0.38, 0.38], (z) => [pipe("valves", 0.12, [-1.35, y, z], [-3.2, y, z]), cyl("valves.isolating", 0.24, 0.14, -1.8, y, z, "x"), box("valves.isolating", 0.05, 0.3, 0.05, -1.8, y + 0.3, z), box("valves.isolating", 0.34, 0.04, 0.05, -1.92, y + 0.45, z)])),
      ...ctrlValve("valves.control", "valves.actuator", -2.6, 2.6, 0.38, 1.2), cyl("valves.strainer", 0.2, 0.5, -2.6, 0.6, 0.38, "x"), cyl("valves.strainer", 0.12, 0.42, -2.55, 0.4, 0.55, "z"),
      box("insulation", 2.1, 2.9, 0.08, 0, 1.6, 0.95, true), box("insulation", 2.1, 2.9, 0.08, 0, 1.6, -0.95, true),
      box("controls.meter", 0.42, 0.5, 0.18, -2.9, 1.6, 0.9), box("controls.meter", 0.28, 0.14, 0.03, -2.9, 1.7, 1), ...each([[2.75, -3.05], [0.75, -3.05]] as [number, number][], ([y, x]) => [cyl("controls.temperature", 0.03, 0.4, x, y + 0.15, 0.38), cyl("controls.temperature", 0.07, 0.1, x, y + 0.38, 0.38)]), ...each([2.95, 0.98], (y) => gauge("controls.gauges", -2.15, y, -0.3)),
    ],
    apart: { plates: [0, 0, 0], gaskets: [0, 1.5, 0], frame: [0.9, -0.3, 0], bolts: [0.5, 0, 1.7], valves: [-1.4, 0, 0], insulation: [0, 0.3, -1.8], controls: [-1.5, 0.2, 1] },
    open: { "plates.flow": [0, 0, 0], "plates.end": [0, 0.9, 0.9], "frame.fixed": [-0.5, 0, 0], "frame.press": [0.2, 0, 0], "frame.bars": [0, 0, 1.1], "valves.isolating": [0.3, 0, 0], "valves.control": [-0.5, 0.2, 0.3], "valves.actuator": [-0.5, 0.7, 0.3], "valves.strainer": [-0.5, -0.4, 0.3] },
  },
  fan: {
    shapes: [
      see(cyl("frame.casing", 1.15, 2.4, 0, 1.6, 0, "x")), ...each([-1.2, 1.2], (x) => [ring("frame.flanges", 1.2, 0.06, x, 1.6, 0, "x"), bolts("frame.flanges", 1.24, 16, x, 1.6, 0, "x", 0.045)]),
      fan("fan.blades", 1, -0.5, 1.6, 0, "x", 9), cyl("fan.hub", 0.27, 0.3, -0.5, 1.6, 0, "x"), cyl("fan.hub", 0.27, 0.16, -0.73, 1.6, 0, "x", 0.12), bolts("fan.hub", 0.18, 6, -0.34, 1.6, 0, "x"),
      ...motor("motor", [0.45, 1.6, 0], 0.36, 0.95, "x", ["windings", "terminals"]),
      cyl("bearings", 0.14, 0.08, -0.12, 1.6, 0, "x"), ring("bearings", 0.17, 0.05, -0.12, 1.6, 0, "x"), cyl("bearings", 0.14, 0.08, 1, 1.6, 0, "x"), ring("bearings", 0.17, 0.05, 1, 1.6, 0, "x"),
      ...each([-1.6, 1.6], (x) => [rotor("flex.fabric", 1.17, 0.4, x, 1.6, 0, "x", 40, 0, 0.03), ...each([-0.22, 0.22], (d) => ring("flex.clamps", 1.2, 0.035, x + d, 1.6, 0, "x")), box("flex.clamps", 0.5, 0.1, 0.12, x, 2.82, 0)]),
      ...each([-0.85, 0.85], (x) => each([-0.7, 0.7], (z) => [spring("mounts.springs", 0.13, 0.34, x, 0.22, z, "y", 5, 0.03), box("mounts.plates", 0.36, 0.05, 0.36, x, 0.42, z), box("mounts.plates", 0.42, 0.05, 0.42, x, 0.02, z), box("frame", 0.1, 0.4, 0.1, x, 0.62, z)])),
      ...starter("starter", 2.9, 1.5, 0.9, 0.8, 1.2, 0.4),
    ],
    apart: { fan: [-0.6, 1.9, 0.2], motor: [0.7, 1.9, 0.3], bearings: [0.1, 0.2, 2], flex: [0, -0.2, -1.8], mounts: [0, -1, 0.2], starter: [1, 0.2, 0.4], frame: [0, 0, 0] },
    open: { "fan.blades": [0, 0, 0], "fan.hub": [-0.9, 0, 0.2], "motor.windings": [0, 0, 0.8], "flex.fabric": [0, 0, 0], "flex.clamps": [0, 0.7, 0.6], "mounts.springs": [0, 0, 0], "mounts.plates": [0, 0.45, 0], "frame.casing": [0, 0, 0], "frame.flanges": [0, 0, 1.2] },
  },
  generator: {
    shapes: [
      ...each([-0.65, 0.65], (z) => box("frame.rails", 6.6, 0.3, 0.22, 0, 0.35, z)), ...each([-2.9, 0.6, 2.9], (x) => box("frame", 0.2, 0.2, 1.2, x, 0.35, 0)), ...feet("frame.mounts", [-2.6, 0, 2.6], 0.65, 0.1, 0.13),
      box("engine", 2.5, 1.1, 1.05, -0.4, 1.3, 0, true), ...each([-1.3, -0.7, -0.1, 0.5], (x) => [box("engine", 0.5, 0.26, 0.66, x, 2, 0), cyl("engine.pistons", 0.19, 0.24, x, 1.6, 0), cyl("engine.pistons", 0.04, 0.42, x, 1.3, 0), see(cyl("engine.pistons", 0.22, 0.6, x, 1.5, 0)), cyl("engine.injectors", 0.05, 0.34, x, 2.26, 0.12), pipe("engine.injectors", 0.018, [x, 2.4, 0.12], [x, 2.35, 0.45], [-1.4, 1.9, 0.6])]),
      box("engine", 1.9, 0.3, 0.8, -0.4, 0.6, 0), cyl("engine", 0.09, 2.4, -0.4, 0.95, 0, "x"), cyl("engine", 0.5, 0.16, 0.92, 1.2, 0, "x"),
      cyl("engine.turbo", 0.2, 0.2, 0.2, 1.85, -0.68, "x"), cyl("engine.turbo", 0.17, 0.2, 0.46, 1.85, -0.68, "x"), cyl("engine.turbo", 0.08, 0.2, 0.33, 1.85, -0.68, "x"),
      cyl("engine.starter", 0.13, 0.5, 0.55, 0.85, 0.68, "x"), cyl("engine.starter", 0.07, 0.36, 0.5, 1.04, 0.68, "x"), cyl("engine.oil", 0.14, 0.4, -0.3, 0.85, 0.72), cyl("engine.oil", 0.14, 0.4, -0.65, 0.85, 0.72), cyl("engine.pump", 0.2, 0.18, -1.76, 1.35, 0.25, "x"), pipe("engine.pump", 0.07, [-1.8, 1.35, 0.3], [-1.9, 1.1, 0.45]), cyl("engine.thermostat", 0.13, 0.22, -1.6, 1.98, 0.35), cyl("engine.heater", 0.1, 0.5, -1.2, 0.95, 0.75, "x"),
      see(cyl("alternator", 0.7, 1.7, 1.85, 1.25, 0, "x")), rotor("alternator.stator", 0.62, 0.9, 1.8, 1.25, 0, "x", 24, 0, 0.08), rotor("alternator.rotor", 0.4, 1.1, 1.8, 1.25, 0, "x", 4, 0, 0.2), cyl("alternator.rotor", 0.08, 2.2, 1.9, 1.25, 0, "x"), cyl("alternator.diodes", 0.28, 0.08, 2.62, 1.25, 0, "x"), bolts("alternator.diodes", 0.2, 6, 2.68, 1.25, 0, "x", 0.05), ring("alternator.bearing", 0.17, 0.06, 2.84, 1.25, 0, "x"), box("alternator", 0.8, 0.4, 0.7, 1.95, 2.1, 0, true), box("alternator.avr", 0.36, 0.24, 0.12, 1.95, 2.1, 0.2),
      fins("radiator.core", 0.3, 2, 1.6, -3, 1.5, 0, 5), box("radiator.core", 0.4, 0.2, 1.7, -3, 2.6, 0), box("radiator.core", 0.4, 0.2, 1.7, -3, 0.42, 0), fan("radiator.fan", 0.7, -2.5, 1.35, 0, "x", 7), box("radiator.coolant", 0.3, 0.36, 0.4, -3, 2.95, -0.45), cyl("radiator.coolant", 0.07, 0.08, -3, 3.17, -0.45),
      pipe("hoses.top", 0.09, [-2.8, 2.55, 0.35], [-2.3, 2.6, 0.35], [-1.6, 2.1, 0.35]), pipe("hoses.bottom", 0.09, [-2.8, 0.5, 0.45], [-2.35, 0.55, 0.5], [-1.9, 1.1, 0.45]), pipe("hoses.belt", 0.03, [-1.95, 1.68, 0], [-1.95, 1.52, 0.42], [-1.95, 1.18, 0.42], [-1.95, 1.02, 0], [-1.95, 1.18, -0.3], [-1.95, 1.52, -0.3], [-1.95, 1.68, 0]),
      ...each([-0.7, 0], (x) => [box("battery.cells", 0.55, 0.42, 0.35, x, 0.25, 1.3), ...each([-0.17, 0.17], (d) => cyl("battery.cells", 0.035, 0.07, x + d, 0.49, 1.3))]), pipe("battery.cables", 0.03, [-0.17, 0.54, 1.3], [0.2, 0.85, 1.15], [0.45, 0.88, 0.85]), pipe("battery.cables", 0.03, [-0.53, 0.54, 1.3], [-0.35, 0.64, 1.3], [-0.17, 0.54, 1.3]), box("battery.charger", 0.42, 0.5, 0.18, 0.75, 0.35, 1.35), box("battery.charger", 0.2, 0.1, 0.03, 0.75, 0.46, 1.46),
      box("fuel.tank", 1.7, 1, 0.7, 1.7, 0.55, -1.7), cyl("fuel.tank", 0.09, 0.1, 1.2, 1.1, -1.7), ...each([0.05, 0.36], (x) => cyl("fuel.filter", 0.12, 0.38, x, 1.15, -0.78)), pipe("fuel.lines", 0.03, [0.9, 0.6, -1.7], [0.45, 0.8, -1.3], [0.36, 0.95, -0.8]), pipe("fuel.lines", 0.03, [0.9, 0.9, -1.7], [0.4, 1.3, -1.3], [0.05, 1.36, -0.8]),
      pipe("exhaust.pipe", 0.12, [0.33, 2, -0.6], [0.33, 2.35, -0.55]), cyl("exhaust.bellows", 0.13, 0.4, 0.33, 2.55, -0.5), ...each([2.4, 2.48, 2.56, 2.64, 2.72], (y) => ring("exhaust.bellows", 0.14, 0.03, 0.33, y, -0.5)), pipe("exhaust.pipe", 0.12, [0.33, 2.75, -0.5], [0.33, 3.1, -0.45], [0.7, 3.2, -0.4]), cyl("exhaust.silencer", 0.32, 1.5, 1.45, 3.2, -0.4, "x"), pipe("exhaust.pipe", 0.12, [2.2, 3.2, -0.4], [2.7, 3.2, -0.4], [2.75, 3.8, -0.4]),
      box("controls", 0.4, 0.95, 0.85, 3.3, 2.1, 0, true), box("controls.controller", 0.06, 0.36, 0.5, 3.5, 2.3, 0), box("controls.controller", 0.03, 0.18, 0.3, 3.55, 2.34, 0), box("controls.breaker", 0.26, 0.34, 0.5, 3.3, 1.86, 0), box("controls.breaker", 0.08, 0.14, 0.08, 3.47, 1.86, 0), ...each([-0.18, 0, 0.18], (d) => [cyl("controls.sensors", 0.05, 0.16, 3.05, 1.45, d), pipe("controls.sensors", 0.012, [3.05, 1.53, d], [3.2, 1.62, d])]),
    ],
    apart: { engine: [0, 0.5, 0], alternator: [1.1, 0.2, 0], battery: [-0.1, -0.2, 1.5], radiator: [-1.6, 0, 0], hoses: [-0.8, 0.8, 1.2], fuel: [0.7, -0.3, -1.3], exhaust: [0, 1.5, -0.2], controls: [1.9, 0.6, 0.3], frame: [0, -0.9, 0] },
    open: { "engine.pistons": [0, 0, 1.1], "engine.injectors": [0, 0.8, 0], "engine.turbo": [1, 0.8, 0.3], "engine.starter": [0.7, 0, 0.9], "engine.oil": [0.1, -0.5, 1.1], "engine.pump": [-0.7, 0, 0.4], "engine.thermostat": [-0.7, 0.5, 0.3], "engine.heater": [-0.6, -0.4, 0.8], "alternator.stator": [-0.7, 0, 0], "alternator.rotor": [0.3, 0.2, 1.3], "alternator.diodes": [0.5, 0, 0], "alternator.bearing": [0.9, 0, 0], "alternator.avr": [0, 0.4, 0.3], "frame.rails": [0, 0.3, 0.4], "frame.mounts": [0, -0.6, 0], "hoses.top": [0, 0.3, 0], "hoses.bottom": [0, -0.3, 0], "hoses.belt": [0.6, 0, 0.2] },
  },
  panel: {
    shapes: [
      ...each([-1.7, 1.7], (x) => box("frame", 0.05, 4, 1, x, 2.1, 0, true)), box("frame", 3.4, 4, 0.05, 0, 2.1, -0.5, true), box("frame", 3.4, 0.05, 1, 0, 4.1, 0, true), box("frame", 3.4, 0.2, 1, 0, 0.1, 0),
      box("frame.door", 3.36, 3.86, 0.04, 0, 2.12, 0.66, true), ...each([-1.62, 1.62], (x) => box("frame.door", 0.04, 3.8, 0.05, x, 2.12, 0.63)), ...each([0.24, 4], (y) => box("frame.door", 3.24, 0.04, 0.05, 0, y, 0.63)), box("frame.door", 0.08, 0.3, 0.08, 1.5, 2.1, 0.72), box("frame.earth", 2.8, 0.09, 0.05, 0, 0.3, 0.3), ...each([-1.2, -0.8, -0.4, 0, 0.4, 0.8, 1.2], (x) => cyl("frame.earth", 0.035, 0.08, x, 0.3, 0.35, "z")), ...each([-1.2, -0.72, -0.24, 0.24, 0.72, 1.2], (x) => [cyl("frame.glands", 0.09, 0.14, x, 4.17, -0.1), ring("frame.glands", 0.1, 0.02, x, 4.13, -0.1)]),
      ...each([-0.25, 0, 0.25], (x) => box("busbar.bars", 0.1, 2.7, 0.06, x, 1.9, -0.25)), ...each([0.7, 1.5, 2.3], (y) => [...each([-0.62, 0.62], (x) => box("busbar.droppers", 0.7, 0.07, 0.05, x * 0.98, y, -0.3)), ...each([-0.25, 0, 0.25], (x) => cyl("busbar.droppers", 0.03, 0.06, x, y, -0.2, "z"))]), ...each([0.6, 1.9, 3.15], (y) => box("busbar.supports", 0.78, 0.12, 0.14, 0, y, -0.4)),
      ...each([-0.95, 0.95], (x) => each([0.7, 1.1, 1.5, 1.9, 2.3, 2.7], (y) => [box("breakers.body", 0.72, 0.3, 0.3, x, y, 0), box("breakers.body", 0.1, 0.12, 0.12, x, y, 0.2), box("breakers.trip", 0.2, 0.2, 0.06, x + 0.22, y, 0.2), box("breakers.lugs", 0.1, 0.22, 0.12, x + Math.sign(x) * 0.44, y, 0), ...each([-0.06, 0.06], (d) => cyl("breakers.lugs", 0.022, 0.18, x + Math.sign(x) * 0.56, y + d, 0, "x"))])),
      box("main.switch", 1.1, 0.55, 0.45, 0, 3.4, 0.02), ...each([-0.35, 0, 0.35], (d) => box("main.switch", 0.14, 0.14, 0.1, d, 3.12, 0.02)), cyl("main.handle", 0.16, 0.08, 0, 3.4, 0.32, "z"), box("main.handle", 0.09, 0.34, 0.1, 0, 3.4, 0.42),
      ...each([-1.34, -0.98], (x) => [box("relay.relays", 0.28, 0.38, 0.28, x, 3.5, 0.1), box("relay.relays", 0.18, 0.1, 0.02, x, 3.58, 0.26)]), ...each([-1.34, -1.12, -0.9], (x) => ring("relay.cts", 0.08, 0.035, x, 3.12, 0.1, "z")),
      ...each([0.95, 1.33], (x) => [box("meter.meters", 0.32, 0.32, 0.12, x, 3.68, 0.5), box("meter.meters", 0.22, 0.14, 0.02, x, 3.72, 0.57)]), ...each([0.9, 1.13, 1.36], (x) => cyl("meter.lamps", 0.065, 0.12, x, 3.32, 0.5, "z")),
      ...each([-0.15, 0, 0.15], (x) => [box("surge.cartridges", 0.12, 0.35, 0.25, x, 0.5, 0.1), box("surge.cartridges", 0.06, 0.05, 0.02, x, 0.58, 0.24)]), box("surge.fuse", 0.24, 0.3, 0.2, 0.42, 0.5, 0.1), cyl("surge.fuse", 0.04, 0.2, 0.42, 0.5, 0.24),
    ],
    apart: { busbar: [0, 0.1, -1.7], breakers: [0, 0, 1.4], main: [0, 1.1, 0.6], relay: [-1.5, 0.6, 0.6], meter: [1.3, 0.6, 1.2], surge: [0, -0.8, 1.8], frame: [0, 0, 0] },
    open: { "breakers.body": [0, 0, 0], "breakers.trip": [0, 0, 1], "breakers.lugs": [0, 0, -0.9], "busbar.bars": [0, 0, 0], "busbar.droppers": [0, 0, 1], "busbar.supports": [0, 0, -1], "main.switch": [0, 0, -0.1], "main.handle": [0, 0, 0.7], "relay.relays": [0, 0.2, 0], "relay.cts": [0, -0.2, 0], "meter.meters": [0, 0.15, 0], "meter.lamps": [0, -0.15, 0], "frame.door": [0, 0, 1.6], "frame.earth": [0, -0.6, 0.4], "frame.glands": [0, 0.7, 0], "surge.fuse": [0.3, 0, 0] },
  },
  ups: {
    shapes: [
      box("frame", 2.6, 4, 1.6, 0, 2.05, 0, true), box("frame", 2.6, 0.12, 1.6, 0, 0.06, 0), ...each([-0.65, 0.65], (x) => fins("frame.filters", 1.1, 0.5, 0.05, x, 0.45, 0.84, 18)),
      ...each([0.4, 0.95, 1.5], (y) => [...each([-0.8, -0.27, 0.27, 0.8], (x) => box("battery.blocks", 0.46, 0.4, 1.1, x, y, -0.05)), ...each([-0.53, 0, 0.53], (x) => box("battery.links", 0.34, 0.03, 0.07, x, y + 0.24, 0.35)), ...each([-0.92, -0.68, -0.39, -0.15, 0.15, 0.39, 0.68, 0.92], (x) => cyl("battery.links", 0.035, 0.07, x, y + 0.23, 0.35))]),
      ...each([-0.85, -0.4, 0.05], (x) => box("inverter.modules", 0.36, 0.3, 0.6, x, 2.2, 0.1)), box("inverter.driver", 1.3, 0.04, 0.6, -0.4, 2.42, 0.1), ...each([-0.8, -0.4, 0], (x) => box("inverter.driver", 0.14, 0.07, 0.14, x, 2.47, 0.1)), fins("inverter.heatsink", 1.4, 0.36, 0.9, -0.4, 2.72, 0, 22),
      ...each([0.55, 0.82, 1.09], (x) => each([0, 0.32], (z) => cyl("capacitors.dc", 0.11, 0.6, x, 2.3, z))), ...each([0.6, 1.04], (x) => cyl("capacitors.ac", 0.13, 0.45, x, 2.25, -0.4)),
      ...each([0.3, 0.6, 0.9], (x) => cyl("bypass.thyristors", 0.13, 0.12, x, 3.12, -0.1, "z")), box("bypass.thyristors", 0.95, 0.36, 0.08, 0.6, 3.12, -0.2), box("bypass.maintenance", 0.3, 0.3, 0.2, 1, 3.45, 0.55), box("bypass.maintenance", 0.05, 0.18, 0.08, 1, 3.45, 0.7),
      ...each([-0.75, 0, 0.75], (x) => [fan("fans.units", 0.3, x, 3.9, 0, "y", 7), ring("fans.units", 0.33, 0.04, x, 3.9, 0), box("fans.units", 0.7, 0.03, 0.05, x, 3.85, 0)]),
      box("controls.display", 0.9, 0.45, 0.05, -0.5, 3.4, 0.86), ...each([-0.8, -0.6, -0.4, -0.2], (x) => box("controls.display", 0.1, 0.06, 0.03, x, 3.1, 0.86)), box("controls.board", 0.8, 0.5, 0.03, -0.5, 3.35, 0.68), ...each([-0.7, -0.4], (x) => box("controls.board", 0.14, 0.12, 0.05, x, 3.4, 0.7)),
    ],
    apart: { battery: [0, -0.4, 1.9], inverter: [-2, 0, 0.4], capacitors: [2, 0, 0.5], bypass: [1.8, 0.6, -0.2], fans: [0, 1.1, 0], controls: [-0.6, 0.4, 1.4], frame: [0, 0, -0.4] },
    open: { "battery.blocks": [0, 0, 0], "battery.links": [0, 0.1, 1.1], "fans.units": [0, 0, 0], "controls.display": [0, 0, 0.6], "controls.board": [0, 0, -0.4], "frame.filters": [0, 0, 0.8], "inverter.modules": [0, -0.4, 0], "inverter.driver": [0, 0, 0], "inverter.heatsink": [0, 0.4, 0], "bypass.thyristors": [0, -0.2, -0.2] },
  },
  pump: {
    shapes: [
      box("frame.base", 4.6, 0.25, 1.5, 0.1, 0.13, 0), box("frame", 0.9, 0.35, 0.9, 1.35, 0.42, 0), box("frame", 0.3, 0.55, 0.6, -0.45, 0.5, 0), ...each([-2, 2.2], (x) => each([-0.6, 0.6], (z) => [cyl("frame.anchors", 0.04, 0.4, x, 0.2, z), cyl("frame.anchors", 0.08, 0.06, x, 0.3, z)])),
      see(volute("impeller.casing", 0.62, 0.5, -1.35, 1.1, 0, "x")), cyl("impeller.casing", 0.28, 0.3, -1.72, 1.1, 0, "x"), bolts("impeller.casing", 0.62, 12, -1.08, 1.1, 0, "x", 0.04), fan("impeller.wheel", 0.5, -1.35, 1.1, 0, "x", 7), cyl("impeller.wheel", 0.5, 0.04, -1.24, 1.1, 0, "x"), cyl("impeller.wheel", 0.14, 0.26, -1.35, 1.1, 0, "x"), ring("impeller.rings", 0.27, 0.035, -1.55, 1.1, 0, "x"), ring("impeller.rings", 0.27, 0.035, -1.14, 1.1, 0, "x"),
      ...motor("motor", [1.35, 1.1, 0], 0.48, 1.2, "x", ["windings", "mbearings", "terminals", "cooling"]),
      ring("seal.faces", 0.16, 0.05, -0.98, 1.1, 0, "x"), ring("seal.faces", 0.16, 0.05, -0.88, 1.1, 0, "x"), spring("seal.spring", 0.15, 0.16, -0.77, 1.1, 0, "x", 4, 0.02), ...each([-1.03, -0.67], (x) => ring("seal.orings", 0.2, 0.025, x, 1.1, 0, "x")),
      see(cyl("bearings", 0.27, 0.5, -0.38, 1.1, 0, "x")), cyl("bearings.shaft", 0.075, 1.5, -0.6, 1.1, 0, "x"), cyl("bearings.shaft", 0.1, 0.24, -0.82, 1.1, 0, "x"), ...each([["bearings.pumpend", -0.55], ["bearings.drive", -0.21]] as [string, number][], ([k, x]) => [ring(k, 0.17, 0.05, x, 1.1, 0, "x"), bolts(k, 0.17, 8, x, 1.1, 0, "x", 0.045)]),
      ...each([0.18, 0.42], (x) => [cyl("coupling.hubs", 0.28, 0.12, x, 1.1, 0, "x"), cyl("coupling.hubs", 0.16, 0.12, x + (x < 0.3 ? -0.1 : 0.1), 1.1, 0, "x")]), rotor("coupling.insert", 0.26, 0.1, 0.3, 1.1, 0, "x", 6, 0, 0.22),
      cyl("valves.flex", 0.28, 0.12, -1.35, 2.14, 0), cyl("valves.flex", 0.32, 0.14, -1.35, 2.3, 0), cyl("valves.flex", 0.28, 0.12, -1.35, 2.46, 0), cyl("valves.check", 0.27, 0.4, -1.35, 2.78, 0), cyl("valves.check", 0.1, 0.3, -1.35, 2.82, 0.26, "z"), cyl("valves.isolating", 0.27, 0.26, -1.35, 3.2, 0), cyl("valves.isolating", 0.05, 0.5, -1.35, 3.2, 0.4, "z"), ring("valves.isolating", 0.26, 0.035, -1.35, 3.2, 0.66, "z"), pipe("valves", 0.22, [-1.35, 3.33, 0], [-1.35, 3.8, 0]),
      cyl("valves.strainer", 0.26, 0.5, -2.2, 1.1, 0, "x"), cyl("valves.strainer", 0.17, 0.5, -2.1, 0.82, 0.22, "z"), cyl("valves.isolating", 0.27, 0.22, -2.62, 1.1, 0, "x"), cyl("valves.isolating", 0.05, 0.45, -2.62, 1.5, 0), ring("valves.isolating", 0.24, 0.035, -2.62, 1.72, 0), pipe("valves", 0.22, [-2.74, 1.1, 0], [-3.2, 1.1, 0]),
      ...gauge("gauges.gauge", -0.7, 2.75, 0.1, 0.18), pipe("gauges", 0.025, [-1.1, 2.4, 0.1], [-0.45, 2.4, 0.1]), box("gauges.switch", 0.22, 0.28, 0.2, -0.4, 2.6, 0.1),
      box("panel", 1.05, 1.6, 0.4, 2.9, 2.3, -0.9, true), ...each([-0.28, 0, 0.28], (d) => [box("panel.contactors", 0.2, 0.26, 0.2, 2.9 + d, 1.95, -0.92), box("panel.contactors", 0.1, 0.08, 0.06, 2.9 + d, 1.95, -0.79)]), box("panel.controller", 0.5, 0.36, 0.1, 2.9, 2.45, -0.68), box("panel.controller", 0.34, 0.14, 0.02, 2.9, 2.5, -0.62), ...each([2.62, 2.8, 2.98], (x) => cyl("panel.lamps", 0.06, 0.08, x, 2.85, -0.66, "z")), cyl("panel.lamps", 0.08, 0.1, 3.2, 2.85, -0.66, "z"),
    ],
    apart: { impeller: [-0.8, 0.1, 0.3], motor: [1.2, 0.2, 0], seal: [-0.5, 0.2, 1.6], bearings: [0, 0.9, 0.9], coupling: [0.3, -0.2, 1.7], valves: [-1.6, 0.5, -0.4], gauges: [0.2, 1.2, 0.8], panel: [1, 0.6, -0.5], frame: [0, -0.8, 0] },
    open: { "impeller.casing": [-0.5, 0, 0], "impeller.wheel": [0.7, 0, 0.3], "impeller.rings": [0.1, 0, 1.1], "seal.faces": [-0.3, 0, 0], "seal.spring": [0.25, 0, 0], "seal.orings": [0, 0.5, 0], "bearings.shaft": [0, 0, 0], "bearings.drive": [0.25, 0.5, 0], "bearings.pumpend": [-0.25, 0.5, 0], "coupling.insert": [0, 0.55, 0], "coupling.hubs": [0, 0, 0], "valves.isolating": [-0.5, 0.3, 0.3], "valves.check": [0.6, 0.2, 0], "valves.strainer": [0, -0.6, 0.3], "valves.flex": [0.6, -0.2, 0], "frame.anchors": [0, 0.5, 0], "frame.base": [0, 0, 0], "motor.windings": [0, -0.2, 1.1], "motor.mbearings": [0, -0.8, 0], "motor.cooling": [0.6, 0, 0] },
  },
  extinguisher: {
    shapes: [
      cyl("cylinder", 0.72, 3, 0, 1.6, 0), cyl("cylinder", 0.72, 0.4, 0, 3.3, 0, "y", 0.25), ring("cylinder", 0.7, 0.05, 0, 0.1, 0),
      cyl("agent", 0.55, 2, 0, 1.2, 0), pipe("agent", 0.05, [0, 0.3, 0], [0, 3.3, 0]),
      cyl("valve.body", 0.2, 0.4, 0, 3.7, 0), cyl("valve.body", 0.09, 0.3, -0.2, 3.7, 0, "x"), box("valve.lever", 1, 0.09, 0.2, 0.3, 4.12, 0), box("valve.lever", 0.85, 0.09, 0.2, 0.28, 3.92, 0), cyl("valve.pin", 0.025, 0.5, 0.05, 4.02, 0.1, "z"), ring("valve.pin", 0.13, 0.025, 0.05, 4.02, 0.46, "x"),
      pipe("hose.tube", 0.09, [-0.3, 3.7, 0], [-0.9, 3.6, 0.1], [-1.15, 2.6, 0.2], [-1.1, 1.8, 0.2]), cyl("hose.horn", 0.13, 1, -1.1, 1.3, 0.2, "y", 0.32), ring("hose.horn", 0.14, 0.03, -1.1, 0.8, 0.2),
      box("label", 0.95, 1.1, 0.04, 0, 2, 0.74), box("label", 0.3, 0.45, 0.03, 0.35, 3.35, 0.55),
    ],
    apart: { cylinder: [0, 0, 0], agent: [1.9, 0, 0], valve: [0, 1, 0], hose: [-1.2, 0, 0.2], label: [0.2, 0.1, 1.6] },
    open: { "valve.body": [0, -0.2, 0], "valve.lever": [0.2, 0.3, 0], "valve.pin": [0, 0, 0.5], "hose.tube": [0, 0.2, 0], "hose.horn": [0, -0.4, 0] },
  },
  facp: {
    shapes: [
      box("frame", 3, 3.4, 0.8, 0, 2, 0, true),
      box("board.cpu", 2.2, 1.1, 0.05, -0.1, 2.3, -0.2), box("board.cpu", 0.3, 0.3, 0.08, 0.7, 2.45, -0.15), ...each([0.55, 0.7, 0.85], (x) => box("board.cpu", 0.08, 0.2, 0.06, x, 2.05, -0.15)), ...each([-0.95, -0.55, -0.15, 0.25], (x) => [box("board.loops", 0.05, 0.75, 0.32, x, 2.32, 0), box("board.loops", 0.12, 0.1, 0.1, x, 1.88, 0.05)]),
      ...each([-0.65, 0.55], (x) => [box("battery.cells", 0.95, 0.6, 0.5, x, 0.75, 0), ...each([-0.3, 0.3], (d) => box("battery.cells", 0.08, 0.08, 0.06, x + d, 1.08, 0.1))]), pipe("battery", 0.025, [-0.35, 1.12, 0.1], [0, 1.25, 0.1], [0.25, 1.12, 0.1]),
      box("psu.transformer", 0.34, 0.34, 0.3, 0.95, 1.45, -0.1), rotor("psu.transformer", 0.14, 0.34, 0.95, 1.45, 0.1, "y", 16, 0, 0.1), box("psu.charger", 0.4, 0.3, 0.04, 1.15, 1.85, -0.1), ...each([1.05, 1.25], (x) => cyl("psu.charger", 0.045, 0.12, x, 1.85, -0.02, "z")),
      box("display.screen", 1.4, 0.45, 0.06, -0.3, 3.2, 0.43), ...each([0.75, 1, 1.25], (x) => each([3.05, 3.3], (y) => box("display.keys", 0.14, 0.12, 0.08, x, y, 0.43))), ...each([-0.9, -0.65, -0.4], (x) => cyl("display.keys", 0.04, 0.05, x, 2.88, 0.43, "z")),
      ...each([-2.4, 0, 2.4], (x) => [cyl("detectors.bases", 0.34, 0.1, x, 5.02, 0), cyl("detectors.heads", 0.26, 0.18, x, 4.85, 0), cyl("detectors.heads", 0.26, 0.08, x, 4.72, 0, "y", 0.32), fins("detectors.heads", 0.44, 0.04, 0.44, x, 4.79, 0, 8)]), pipe("detectors.cable", 0.03, [-2.4, 5.12, 0], [2.4, 5.12, 0]), pipe("detectors.cable", 0.03, [0.9, 3.7, 0], [0.9, 5.12, 0]),
      ...each([-2.5, 2.5], (x) => [cyl("sounders", 0.32, 0.2, x, 3.2, 0, "z"), cyl("sounders", 0.16, 0.2, x, 3.2, 0.18, "z"), ring("sounders", 0.24, 0.02, x, 3.2, 0.12, "z")]),
    ],
    apart: { board: [-0.4, 0.1, 1.2], battery: [0, -0.7, 1.4], psu: [1.6, -0.2, 0.8], display: [0, 0.4, 2], detectors: [0, 0.6, 0], sounders: [0, 0, 0.8], frame: [0, 0, -0.5] },
    open: { "board.cpu": [0.2, 0, -0.3], "board.loops": [-0.2, 0.1, 0.8], "battery.cells": [0, 0, 0], "display.screen": [0, 0.1, 0.3], "display.keys": [0.1, -0.2, 0.6], "detectors.heads": [0, -0.6, 0], "detectors.bases": [0, 0, 0], "detectors.cable": [0, 0.5, 0] },
  },
  emergency_light: {
    shapes: [
      box("frame", 4, 1.7, 0.5, 0, 1.2, -0.1, true), box("frame", 4, 1.7, 0.06, 0, 1.2, -0.36),
      ...each([-1, 0], (x) => [cyl("battery", 0.16, 0.86, x, 0.7, -0.1, "x"), cyl("battery", 0.06, 0.08, x + 0.47, 0.7, -0.1, "x")]),
      box("driver.unit", 0.9, 0.35, 0.3, 1.2, 0.75, -0.1), ...each([0.9, 1.1], (x) => box("driver.unit", 0.12, 0.06, 0.1, x, 0.96, -0.1)), cyl("driver.test", 0.06, 0.12, 1.5, 0.95, 0.12, "z"), cyl("driver.test", 0.035, 0.12, 1.68, 0.95, 0.12, "z"),
      box("lamp.tray", 3.4, 0.05, 0.3, 0, 1.8, -0.05), ...each([-1.4, -0.84, -0.28, 0.28, 0.84, 1.4], (x) => cyl("lamp.leds", 0.07, 0.07, x, 1.72, -0.05)), box("lamp.leds", 3.2, 0.02, 0.16, 0, 1.765, -0.05),
      box("cover", 3.8, 1.5, 0.06, 0, 1.2, 0.3, true), box("cover", 1.3, 0.16, 0.05, 0.5, 1.2, 0.36), cyl("cover", 0.02, 0.4, -0.35, 1.2, 0.36, "x", 0.32),
    ],
    apart: { battery: [-0.4, -0.9, 0.6], driver: [0.8, -0.8, 0.7], lamp: [0, 1.1, 0.4], cover: [0, 0, 1.8], frame: [0, 0, -0.6] },
    open: { "lamp.tray": [0, 0.4, 0], "lamp.leds": [0, -0.3, 0], "driver.unit": [-0.2, 0, 0], "driver.test": [0.3, 0.2, 0.2] },
  },
  lift: {
    shapes: [
      ...each([-1.35, 1.35], (x) => [box("rails.rail", 0.05, 7.4, 0.2, x, 3.8, 0), box("rails.rail", 0.14, 7.4, 0.04, x * 0.96, 3.8, 0), ...each([1.6, 3.8, 6], (y) => box("rails", 0.16, 0.12, 0.34, x * 1.08, y, 0)), ...each([1.35, 3.35], (y) => [box("rails.shoes", 0.22, 0.26, 0.26, x * 0.88, y, 0), cyl("rails.shoes", 0.05, 0.3, x * 0.88, y, 0, "z")])]),
      box("car", 2.1, 2.3, 1.9, 0, 2.3, 0, true), box("car.floor", 2.1, 0.12, 1.9, 0, 1.12, 0), box("car.floor", 0.04, 0.9, 1.7, -1.02, 1.7, 0), box("car.cop", 0.07, 1.1, 0.32, 0.98, 2.2, 0.45), ...each([1.95, 2.1, 2.25, 2.4, 2.55], (y) => each([0.38, 0.52], (z) => cyl("car.cop", 0.035, 0.05, 0.93, y, z, "x"))), box("car.intercom", 0.08, 0.2, 0.2, 0.97, 2.95, 0.45), cyl("car.intercom", 0.06, 0.05, 0.92, 2.95, 0.45, "x"), ...each([-0.5, 0.5], (x) => box("car.light", 0.5, 0.05, 0.5, x, 3.42, 0)), fan("car.light", 0.16, 0, 3.44, -0.5, "y", 5),
      ...each([-0.38, 0.38], (x) => [box("doors.panels", 0.72, 2.1, 0.06, x, 2.25, 1.08), ...each([-0.22, 0.22], (d) => [cyl("doors.rollers", 0.07, 0.05, x + d, 3.42, 1.1, "z"), box("doors.rollers", 0.1, 0.06, 0.08, x + d, 1.17, 1.08)])]), box("doors", 2, 0.08, 0.14, 0, 3.52, 1.08), cyl("doors.operator", 0.12, 0.26, 0.75, 3.75, 1.06, "z"), pipe("doors.operator", 0.02, [0.75, 3.87, 1.2], [-0.75, 3.87, 1.2]), pipe("doors.operator", 0.02, [0.75, 3.64, 1.2], [-0.75, 3.64, 1.2]), cyl("doors.operator", 0.1, 0.06, -0.75, 3.75, 1.2, "z"), ...each([-0.78, 0.78], (x) => box("doors.curtain", 0.04, 1.9, 0.05, x, 2.25, 1)),
      cyl("machine.sheave", 0.62, 0.26, 0.35, 8, -0.5, "z"), ...each([-0.58, -0.5, -0.42], (z) => ring("machine.sheave", 0.62, 0.02, 0.35, 8, z, "z")), see(rotor("machine.motor", 0.42, 0.75, 0.35, 8, 0.25, "z", 28, 0, 0.07)), rotor("machine.motor", 0.3, 0.45, 0.35, 8, 0.25, "z", 16, 0, 0.12), cyl("machine.motor", 0.08, 1.7, 0.35, 8, -0.1, "z"), ...each([-0.25, 0.7], (z) => [ring("machine.bearings", 0.17, 0.05, 0.35, 8, z, "z"), box("machine.bearings", 0.4, 0.5, 0.08, 0.35, 7.62, z)]), ...each([-0.85, 0.45], (z) => box("machine.bed", 2.4, 0.15, 0.2, 0.2, 7.3, z)), ...each([-0.8, 1.2], (x) => each([-0.85, 0.45], (z) => box("machine.bed", 0.26, 0.1, 0.26, x, 7.18, z))),
      cyl("brake", 0.44, 0.12, 0.35, 8, -0.85, "z"), ...each([-0.14, 0.84], (x) => [box("brake.lining", 0.1, 0.5, 0.18, x, 8, -0.85), box("brake", 0.06, 0.95, 0.12, x + (x < 0 ? -0.09 : 0.09), 8.08, -0.85)]), cyl("brake.coil", 0.13, 0.5, 0.35, 8.55, -0.85, "x"), ...each([-0.4, 1.1], (x) => spring("brake.spring", 0.07, 0.24, x, 8.4, -0.85, "x", 5, 0.02)),
      ...each([-0.08, 0, 0.08], (d) => [pipe("ropes.rope", 0.022, [-0.27, 8, -0.5 + d], [-0.2, 3.75, -0.3 + d]), pipe("ropes.rope", 0.022, [0.97, 8, -0.5 + d], [0.97, 6.2, -1.35 + d]), cyl("ropes.ends", 0.04, 0.24, -0.2, 3.64, -0.3 + d), cyl("ropes.ends", 0.04, 0.24, 0.97, 6.1, -1.35 + d)]),
      cyl("safety.governor", 0.26, 0.08, -1.05, 7.75, -0.95, "z"), box("safety.governor", 0.34, 0.3, 0.05, -1.05, 7.52, -0.95), pipe("safety.governor", 0.016, [-1.31, 7.75, -0.95], [-1.31, 0.5, -0.95]), pipe("safety.governor", 0.016, [-0.79, 7.75, -0.95], [-0.79, 0.5, -0.95]), cyl("safety.governor", 0.26, 0.06, -1.05, 0.5, -0.95, "z"), ...each([-1.12, 1.12], (x) => [box("safety.gear", 0.3, 0.34, 0.34, x, 0.88, 0), box("safety.gear", 0.08, 0.26, 0.16, x * 1.12, 0.88, 0)]), box("safety.gear", 2, 0.06, 0.1, 0, 0.82, 0),
      box("controller", 1, 1.8, 0.5, 2.4, 8.2, -0.2, true), ...each([-0.28, 0, 0.28], (d) => box("controller.contactors", 0.2, 0.24, 0.2, 2.4 + d, 7.85, -0.2)), box("controller.vsd", 0.42, 0.62, 0.28, 2.18, 8.55, -0.22), fins("controller.vsd", 0.38, 0.16, 0.08, 2.18, 8.36, -0.05, 7), box("controller.board", 0.36, 0.5, 0.04, 2.66, 8.6, -0.12), ...each([8.5, 8.7], (y) => box("controller.board", 0.12, 0.08, 0.06, 2.66, y, -0.08)), ...each([2.2, 2.55], (x) => box("controller.rescue", 0.3, 0.22, 0.3, x, 7.46, -0.2)),
      box("counterweight.weights", 1.4, 0.08, 0.32, 0.6, 5.98, -1.35), box("counterweight.weights", 1.4, 0.08, 0.32, 0.6, 4.02, -1.35), ...each([-0.68, 0.68], (d) => box("counterweight.weights", 0.07, 2, 0.32, 0.6 + d, 5, -1.35)), ...each([4.2, 4.46, 4.72, 4.98, 5.24, 5.5], (y) => box("counterweight.weights", 1.22, 0.22, 0.36, 0.6, y, -1.35)), cyl("counterweight.buffer", 0.17, 0.36, 0.6, 0.2, -1.35), spring("counterweight.buffer", 0.15, 0.5, 0.6, 0.62, -1.35, "y", 6, 0.03), cyl("counterweight.buffer", 0.18, 0.05, 0.6, 0.9, -1.35),
      pipe("cable", 0.04, [-0.7, 1.1, -0.7], [-0.7, 0.3, -0.9], [-1, 0.3, -1.2], [-1.2, 1.5, -1.3], [-1.2, 5, -1.3]),
    ],
    apart: { machine: [0, 1.1, 0.4], brake: [-1.9, 1.1, -0.3], ropes: [0.4, 0.2, -0.2], safety: [-1.8, 0, 0.6], controller: [1.4, 0.4, 0.3], doors: [0, 0, 1.8], car: [0, 0, 0.2], rails: [0, 0, -0.5], cable: [-1.2, 0, -1.6], counterweight: [1.8, 0, -0.8] },
    open: { "machine.sheave": [0, 0.2, -0.9], "machine.motor": [0, 0, 0.5], "machine.bearings": [0, 0.9, 0], "machine.bed": [0, -0.3, 0], "brake.lining": [0, -0.4, 0.3], "brake.coil": [0, 0.4, 0], "brake.spring": [0.1, 0.1, 0.5], "ropes.rope": [0, 0, 0], "ropes.ends": [0.3, -0.5, 0.2], "rails.rail": [0, 0, 0], "rails.shoes": [0, 0, 0.9], "doors.panels": [0, 0, 0.3], "doors.operator": [0, 0.7, 0], "doors.rollers": [0, 0, 1], "doors.curtain": [0, 0, -0.5], "car.floor": [0, -0.6, 0], "car.cop": [0.6, 0, 0.3], "car.intercom": [0.6, 0.4, 0.3], "car.light": [0, 0.7, 0], "safety.governor": [-0.4, 0, 0], "safety.gear": [0, 0, 0.6], "counterweight.weights": [0, 0, 0], "counterweight.buffer": [0, 0, 0.5] },
  },
  heater: {
    shapes: [
      see(cyl("tank.foam", 1.12, 3.1, 0, 1.9, 0)), cyl("tank.shell", 0.95, 3.1, 0, 1.9, 0), cyl("tank.shell", 0.95, 0.24, 0, 3.57, 0, "y", 0.6), cyl("tank.shell", 0.7, 0.2, 0, 0.25, 0, "y", 0.95), ...each([-0.55, 0.55], (x) => cyl("tank", 0.08, 0.2, x, 0.05, 0.3)),
      pipe("element.rod", 0.06, [1.05, 0.9, 0], [-0.5, 0.9, 0], [-0.6, 1.05, 0], [-0.5, 1.2, 0], [1.05, 1.2, 0]), cyl("element.rod", 0.17, 0.1, 1.2, 1.05, 0, "x"), cyl("element.gasket", 0.26, 0.05, 1.12, 1.05, 0, "x"), bolts("element.gasket", 0.22, 6, 1.15, 1.05, 0, "x"),
      cyl("anode", 0.09, 2.1, -0.4, 2.6, 0), cyl("anode", 0.15, 0.12, -0.4, 3.75, 0),
      box("thermostat.control", 0.22, 0.34, 0.4, 1.2, 2.2, 0), cyl("thermostat.control", 0.11, 0.08, 1.35, 2.2, 0, "x"), box("thermostat.cutout", 0.2, 0.22, 0.3, 1.2, 1.8, 0), cyl("thermostat.cutout", 0.05, 0.07, 1.33, 1.8, 0, "x"),
      cyl("relief", 0.13, 0.4, 0.5, 3.9, 0), pipe("relief", 0.06, [0.5, 3.9, 0], [0.95, 3.9, 0], [1.2, 3.6, 0]), box("relief", 0.35, 0.05, 0.1, 0.5, 4.13, 0),
      pipe("pipes.hot", 0.09, [0, 3.65, -0.4], [0, 4.4, -0.4]), ring("pipes.hot", 0.12, 0.03, 0, 3.85, -0.4), pipe("pipes.cold", 0.09, [-0.95, 0.6, 0], [-1.6, 0.6, 0], [-1.6, 4.4, 0]), cyl("pipes.cold", 0.15, 0.3, -1.6, 2.2, 0), cyl("pipes.cold", 0.04, 0.3, -1.6, 2.2, 0.2, "z"), ring("pipes.cold", 0.17, 0.03, -1.6, 2.2, 0.35, "z"),
    ],
    apart: { tank: [0, 0, 0], element: [2, -0.2, 0.2], anode: [-0.4, 2.3, 0], thermostat: [1.4, 0.4, 0.3], relief: [0.9, 0.9, 0.2], pipes: [-1, 0.2, -0.3] },
    open: { "tank.foam": [1.6, 0, 0], "tank.shell": [-0.8, 0, 0], "element.rod": [0.3, 0, 0], "element.gasket": [-0.5, 0.3, 0.2] , "pipes.hot": [0.3, 0.3, 0], "pipes.cold": [-0.2, 0, 0] },
  },
  tank: {
    shapes: [
      ...each([-1.5, 0, 1.5], (x) => each([0.95, 2.35], (y) => each([1.3, -1.3], (z) => [box("shell.panels", 1.44, 1.34, 0.06, x, y, z), box("shell.panels", 0.9, 0.8, 0.05, x, y, z * 1.03)]))),
      ...each([-2.25, 2.25], (x) => each([-0.65, 0.65], (z) => each([0.95, 2.35], (y) => box("shell.panels", 0.06, 1.34, 1.24, x, y, z)))), ...each([-1.5, 0, 1.5], (x) => each([-0.67, 0.67], (z) => box("shell.roof", 1.46, 0.06, 1.3, x, 3.08, z, true))), ...each([-0.75, 0.75], (x) => each([0.9, 2.3], (y) => pipe("shell.stays", 0.03, [x, y, -1.25], [x, y, 1.25]))), ...each([0.95, 2.35], (y) => pipe("shell.stays", 0.03, [-2.2, y, 0.02], [2.2, y, 0.02])),
      ...each([-0.75, 0.75], (x) => [box("seals", 0.07, 2.8, 0.07, x, 1.65, 1.36), box("seals", 0.07, 2.8, 0.07, x, 1.65, -1.36)]), box("seals", 4.6, 0.07, 0.07, 0, 1.65, 1.36), box("seals", 4.6, 0.07, 0.07, 0, 1.65, -1.36),
      cyl("float.body", 0.1, 0.3, -2, 2.65, 0, "x"), cyl("float.body", 0.06, 0.2, -1.92, 2.52, 0), pipe("float.arm", 0.03, [-1.85, 2.6, 0], [-1.1, 2.4, 0]), cyl("float.arm", 0.2, 0.28, -1, 2.38, 0),
      cyl("level.probe", 0.04, 2.2, 1.2, 1.9, 0), ...each([1, 1.6, 2.2], (y) => cyl("level.probe", 0.08, 0.1, 1.2, y, 0)), cyl("level.head", 0.18, 0.26, 1.2, 3.3, 0), cyl("level.head", 0.05, 0.2, 1.42, 3.32, 0, "x"),
      box("hatch.cover", 0.9, 0.1, 0.9, 0, 3.2, 0.3), box("hatch.cover", 0.12, 0.14, 0.08, 0, 3.26, 0.78), pipe("hatch.vent", 0.08, [-1.3, 3.1, -0.6], [-1.3, 3.6, -0.6], [-1.05, 3.65, -0.6], [-1.05, 3.45, -0.6]), cyl("hatch.vent", 0.12, 0.05, -1.05, 3.42, -0.6), ...each([-0.25, 0.25], (d) => box("hatch.ladder", 0.05, 3.4, 0.05, 2.55, 1.7, d)), ...each([0.4, 0.8, 1.2, 1.6, 2, 2.4, 2.8, 3.2], (y) => box("hatch.ladder", 0.05, 0.05, 0.5, 2.55, y, 0)),
      pipe("pipes.inlet", 0.11, [-2.25, 2.7, 0], [-3, 2.7, 0], [-3, 0.4, 0]), pipe("pipes.outlet", 0.13, [-2.25, 0.5, 0.7], [-3.3, 0.5, 0.7]), cyl("pipes.outlet", 0.2, 0.24, -2.8, 0.5, 0.7, "x"), cyl("pipes.outlet", 0.04, 0.34, -2.8, 0.78, 0.7), ring("pipes.outlet", 0.2, 0.03, -2.8, 0.95, 0.7),
      box("shell", 4.6, 0.12, 2.7, 0, 0.18, 0),
    ],
    apart: { shell: [0, 0, 0], seals: [0, 0.1, 1.5], float: [-0.4, 1.7, 0.4], level: [0.7, 1.5, 0], hatch: [0.8, 0.9, 0.3], pipes: [-1.2, 0, 0.2] },
    open: { "shell.panels": [0, 0, 0], "shell.roof": [0, 1, 0], "shell.stays": [0, 0.2, 2.4], "float.body": [-0.3, 0.1, 0], "float.arm": [0.2, 0, 0], "level.probe": [0, -0.2, 0], "level.head": [0, 0.3, 0], "hatch.cover": [0, 0.4, 0.2], "hatch.vent": [-0.2, 0.4, 0], "hatch.ladder": [0.4, 0, 0], "pipes.inlet": [0, 0.2, -0.4], "pipes.outlet": [0, 0, 0.3] },
  },
};
