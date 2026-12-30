/**
 * Draws an asset's parts as a hologram or a blueprint. Plain three.js, no React: the viewer creates one,
 * feeds it part looks, and asks where each part is on screen so it can place the labels.
 * Solid surface = someone checked the part. Striped, see-through surface = estimated from age.
 *
 * A part is a group of pieces: its body and one piece per component. Pulling the drawing apart moves the
 * parts; opening one part moves its pieces and fades its body and everything else.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Axis, Drawing, Shape, Vec } from "@/lib/part-shapes";

export type Look = { color: string; solid: boolean; alert: boolean; /** Higher is drawn over the rest, so a bad part shows through what covers it. */ order: number };
export type ViewMode = "hologram" | "blueprint";
export type Side = "front" | "side" | "top";
export type Anchor = { key: string; x: number; y: number };

const vertex = /* glsl */ `
  varying vec3 vN; varying vec3 vV; varying vec3 vW;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vec4 v = viewMatrix * w;
    vW = w.xyz; vN = normalize(normalMatrix * normal); vV = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(-v.xyz);
    gl_Position = projectionMatrix * v;
  }`;
const fragment = /* glsl */ `
  uniform vec3 uColor; uniform float uSolid, uAlert, uDim, uFlat, uTime, uFocus, uFaint;
  varying vec3 vN; varying vec3 vV; varying vec3 vW;
  void main() {
    float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.6);
    float scan = 0.5 + 0.5 * sin(vW.y * 42.0 - uTime * 2.2);
    float stripe = smoothstep(0.42, 0.5, abs(fract((gl_FragCoord.x + gl_FragCoord.y) / 14.0) - 0.5) * 2.0);
    float light = 0.62 + 0.38 * abs(dot(normalize(vN), normalize(vec3(0.4, 0.8, 0.5))));
    float ghost = (0.07 + rim * 0.34 + scan * 0.05) + uAlert * stripe * 0.34;
    float solid = 0.78 + rim * 0.2;
    float a = mix(ghost, solid, uSolid);
    a = mix(a, mix(0.05 + uAlert * stripe * 0.38, 0.62, uSolid), uFlat);
    a *= uFaint;
    a += uFocus * (0.14 + 0.08 * sin(uTime * 4.0));
    a *= mix(1.0, 0.05, uDim);
    vec3 c = uColor * mix(1.0, light, uSolid) + rim * 0.25 * (1.0 - uFlat);
    gl_FragColor = vec4(c, clamp(a, 0.0, 0.96));
    #include <colorspace_fragment>
  }`;

type Piece = {
  key: string;
  group: THREE.Group;
  /** Middle of the biggest solid, where the label points. */
  anchor: THREE.Vector3;
  box: THREE.Box3;
  /** Where it goes when its part is opened. */
  open: THREE.Vector3;
  mat: THREE.ShaderMaterial;
  shellMat: THREE.ShaderMaterial;
  line: THREE.LineBasicMaterial;
  look: Look;
  dim: number;
  faint: number;
};
type Part = { key: string; group: THREE.Group; pieces: Piece[]; anchor: THREE.Vector3; box: THREE.Box3; apart: THREE.Vector3; opened: number };

const turn = (o: THREE.Object3D, axis: Axis) => {
  if (axis === "x") o.rotation.z = Math.PI / 2;
  if (axis === "z") o.rotation.x = Math.PI / 2;
};
const placed = (at: Vec, axis?: Axis) => {
  const o = new THREE.Object3D();
  o.position.set(...at);
  if (axis) turn(o, axis);
  o.updateMatrix();
  return o.matrix;
};
const tube = (pts: THREE.Vector3[], r: number, steps: number, sides = 8) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, "catmullrom", 0.12), steps, r, sides);

type Solid = { geo: THREE.BufferGeometry; m: THREE.Matrix4; edge: number };
/** Solids for one shape, with the angle above which an edge is drawn. */
function build(s: Exclude<Shape, { kind: "fan" }>): Solid[] {
  switch (s.kind) {
    case "box":
      return [{ geo: new THREE.BoxGeometry(...s.size), m: placed(s.at), edge: 1 }];
    case "cyl":
      return [{ geo: new THREE.CylinderGeometry(s.r2 ?? s.r, s.r, s.len, s.r > 0.3 ? 40 : 18), m: placed(s.at, s.axis), edge: 30 }];
    case "ring": {
      const geo = new THREE.TorusGeometry(s.r, s.tube, 8, 40);
      geo.rotateX(Math.PI / 2);
      return [{ geo, m: placed(s.at, s.axis), edge: 80 }];
    }
    case "pipe": {
      const pts = s.points.map((p) => new THREE.Vector3(...p));
      const geo = pts.length === 2 ? new THREE.TubeGeometry(new THREE.LineCurve3(pts[0], pts[1]) as unknown as THREE.Curve<THREE.Vector3>, 1, s.r, 10) : tube(pts, s.r, 36, 10);
      return [{ geo, m: new THREE.Matrix4(), edge: 40 }];
    }
    case "fins": {
      const [w, h, d] = s.size;
      const step = w / s.count;
      return Array.from({ length: s.count }, (_, i) => ({ geo: new THREE.BoxGeometry(step * 0.4, h, d), m: placed([s.at[0] - w / 2 + step * (i + 0.5), s.at[1], s.at[2]]), edge: 1 }));
    }
    case "rotor": {
      // A cylinder whose radius follows the lobes, turning along its length when twisted.
      const geo = new THREE.CylinderGeometry(s.r, s.r, s.len, Math.min(160, Math.max(48, s.lobes * 6)), s.twist ? 24 : 1);
      const p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
        const wave = (1 + Math.cos(s.lobes * Math.atan2(z, x) + (y / s.len) * s.twist * s.lobes)) / 2;
        const k = 1 - s.depth * (1 - wave);
        p.setXYZ(i, x * k, y, z * k);
      }
      geo.computeVertexNormals();
      return [{ geo, m: placed(s.at, s.axis), edge: 34 }];
    }
    case "tubes":
      // Sunflower spacing fills the circle evenly for any number of tubes.
      return Array.from({ length: s.count }, (_, i) => {
        const [d, a] = [s.r * Math.sqrt((i + 0.5) / s.count), i * 2.39996];
        const geo = new THREE.CylinderGeometry(s.tube, s.tube, s.len, 8);
        geo.translate(d * Math.cos(a), 0, d * Math.sin(a));
        return { geo, m: placed(s.at, s.axis), edge: 60 };
      });
    case "bolts":
      return Array.from({ length: s.count }, (_, i) => {
        const a = (i / s.count) * Math.PI * 2;
        const geo = new THREE.CylinderGeometry(s.size, s.size, s.size * 1.8, 6);
        geo.translate(s.r * Math.cos(a), 0, s.r * Math.sin(a));
        return { geo, m: placed(s.at, s.axis), edge: 1 };
      });
    case "spring": {
      const n = s.turns * 14;
      const pts = Array.from({ length: n + 1 }, (_, i) => new THREE.Vector3(Math.cos((i / 14) * Math.PI * 2) * s.r, (i / n - 0.5) * s.len, Math.sin((i / 14) * Math.PI * 2) * s.r));
      return [{ geo: tube(pts, s.tube, n, 6), m: placed(s.at, s.axis), edge: 80 }];
    }
    case "volute": {
      // The casing grows as it goes round, then runs straight up to the outlet.
      const at = (t: number) => s.r * (1 + 0.42 * t);
      const shape = new THREE.Shape();
      shape.moveTo(at(1), 0);
      shape.lineTo(at(1), s.r * 1.6);
      shape.lineTo(at(0) * 0.45, s.r * 1.6);
      for (let i = 0; i <= 40; i++) {
        const a = Math.PI * 0.36 + (i / 40) * Math.PI * 1.64;
        shape.lineTo(Math.cos(a) * at(i / 40), Math.sin(a) * at(i / 40));
      }
      const geo = new THREE.ExtrudeGeometry(shape, { depth: s.depth, bevelEnabled: false, curveSegments: 1 });
      geo.translate(0, 0, -s.depth / 2);
      if (s.axis === "x") geo.rotateY(Math.PI / 2);
      return [{ geo, m: placed(s.at), edge: 25 }];
    }
  }
}

const volume = (b: THREE.Box3) => {
  const s = b.getSize(new THREE.Vector3());
  return s.x * s.y * s.z;
};

export class PartScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private persp = new THREE.PerspectiveCamera(36, 1, 0.1, 200);
  private ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -100, 200);
  private orbit: OrbitControls;
  private pan: OrbitControls;
  private parts: Part[] = [];
  private spinners: THREE.Object3D[] = [];
  private floor = new THREE.Group();
  private clock = new THREE.Clock();
  private time = 0;
  private frame = 0;
  private running = false;
  private dirty = true;
  private spread = 0;
  private spreadTo = 0;
  private center = new THREE.Vector3();
  private radius = 4;
  private flight: { from: THREE.Vector3; to: THREE.Vector3; targetFrom: THREE.Vector3; targetTo: THREE.Vector3; t: number } | null = null;
  private mode: ViewMode = "hologram";
  private side: Side = "front";
  /** The part that is opened, and the piece picked in it. */
  private opened: Part | null = null;
  private selected: string | null = null;
  private turning: boolean;
  private resizer: ResizeObserver;

  constructor(private host: HTMLElement, drawing: Drawing, private calm: boolean, private onFrame: (a: Anchor[]) => void, private onPick: (key: string | null) => void) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setClearColor(0, 0);
    const el = this.renderer.domElement;
    el.style.cssText = "display:block;width:100%;height:100%;touch-action:pan-y";
    el.setAttribute("aria-hidden", "true");
    host.appendChild(el);
    this.turning = !calm;
    this.addParts(drawing);
    this.addFloor();
    const make = (cam: THREE.Camera) => {
      const c = new OrbitControls(cam, el);
      c.enableDamping = !calm;
      c.dampingFactor = 0.08;
      // The page must still scroll: zoom is on the buttons, not on the wheel.
      c.enableZoom = false;
      c.addEventListener("start", () => this.stopTurning());
      c.addEventListener("change", () => (this.dirty = true));
      return c;
    };
    this.orbit = make(this.persp);
    this.orbit.maxPolarAngle = Math.PI * 0.56;
    this.orbit.enablePan = false;
    this.orbit.autoRotateSpeed = 0.9;
    this.pan = make(this.ortho);
    this.pan.enableRotate = false;
    this.pan.mouseButtons.LEFT = THREE.MOUSE.PAN;
    this.pan.touches.ONE = THREE.TOUCH.PAN;
    // OrbitControls sets touch-action none, which would trap a thumb scrolling down the page.
    el.style.touchAction = "pan-y";
    this.listenForClicks(el);
    this.resizer = new ResizeObserver(() => this.resize());
    this.resizer.observe(host);
    this.resize();
    this.home(false);
  }

  private addParts(d: Drawing) {
    const byPiece = new Map<string, Shape[]>();
    for (const s of d.shapes) byPiece.set(s.part, [...(byPiece.get(s.part) ?? []), s]);
    for (const [key, shapes] of byPiece) {
      const partKey = key.split(".")[0];
      let part = this.parts.find((p) => p.key === partKey);
      if (!part) {
        part = { key: partKey, group: new THREE.Group(), pieces: [], anchor: new THREE.Vector3(), box: new THREE.Box3(), apart: new THREE.Vector3(...d.apart[partKey]), opened: 0 };
        this.parts.push(part);
        this.scene.add(part.group);
      }
      part.pieces.push(this.makePiece(key, shapes, part.group));
    }
    for (const p of this.parts) {
      for (const x of p.pieces) p.box.union(x.box);
      p.anchor.copy(p.pieces.reduce((big, x) => (volume(x.box) > volume(big.box) ? x : big)).anchor);
      const middle = p.box.getCenter(new THREE.Vector3());
      const size = p.box.getSize(new THREE.Vector3()).length() / 2;
      for (const x of p.pieces) {
        if (x.key === p.key) continue;
        const set = d.open?.[x.key];
        if (set) x.open.set(...set);
        else {
          x.box.getCenter(x.open).sub(middle).multiplyScalar(0.9);
          // A piece in the very middle would stay hidden, so it goes up and out.
          if (x.open.length() < size * 0.2) x.open.set(0, size * 0.75, size * 0.2);
        }
      }
    }
    this.measure();
  }

  private makePiece(key: string, shapes: Shape[], into: THREE.Group): Piece {
    const value = (v: unknown) => ({ value: v });
    const mat = new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, uniforms: { uColor: value(new THREE.Color("#4FD1BD")), uSolid: value(0), uAlert: value(0), uDim: value(0), uFlat: value(0), uTime: value(0), uFocus: value(0), uFaint: value(1) }, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const shellMat = mat.clone();
    const line = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.7 });
    const group = new THREE.Group();
    /** One mesh and one set of lines for many solids: a lift is a few dozen draw calls, not a thousand. */
    const add = (solids: Solid[], to: THREE.Object3D, shell: boolean) => {
      if (!solids.length) return;
      const lines: THREE.BufferGeometry[] = [];
      const faces = solids.map(({ geo, m, edge }) => {
        const e = new THREE.EdgesGeometry(geo, edge);
        if (e.attributes.position?.count) lines.push(e.applyMatrix4(m));
        const g = (geo.index ? geo.toNonIndexed() : geo).applyMatrix4(m);
        g.deleteAttribute("uv");
        return g;
      });
      const mesh = new THREE.Mesh(mergeGeometries(faces), shell ? shellMat : mat);
      mesh.userData = { key, shell };
      to.add(mesh);
      if (lines.length) to.add(new THREE.LineSegments(mergeGeometries(lines), line));
      solids.forEach((x) => x.geo.dispose());
      faces.forEach((x) => x.dispose());
      lines.forEach((x) => x.dispose());
    };
    let biggest = -1;
    const anchor = new THREE.Vector3();
    const solids = { open: [] as Solid[], shell: [] as Solid[] };
    for (const s of shapes) {
      if (s.kind === "fan") {
        const mount = new THREE.Group();
        mount.position.set(...s.at);
        turn(mount, s.axis);
        const wheel = new THREE.Group();
        const blades = Array.from({ length: s.blades }, (_, i): Solid => {
          const g = new THREE.BoxGeometry(s.r * 0.76, 0.03, s.r * 0.34);
          g.rotateX(0.5);
          g.translate(s.r * 0.6, 0, 0);
          return { geo: g, m: new THREE.Matrix4().makeRotationY((i / s.blades) * Math.PI * 2), edge: 1 };
        });
        add([{ geo: new THREE.CylinderGeometry(s.r * 0.22, s.r * 0.22, s.r * 0.22, 16), m: new THREE.Matrix4(), edge: 30 }, ...blades], wheel, false);
        mount.add(wheel);
        group.add(mount);
        this.spinners.push(wheel);
        if (biggest < 0) anchor.set(...s.at);
        continue;
      }
      const made = build(s);
      (s.shell ? solids.shell : solids.open).push(...made);
      // The label points at the biggest solid. A pipe's box is mostly air, so it only counts when there is nothing else.
      const box = new THREE.Box3();
      for (const x of made) box.union(new THREE.Box3().setFromBufferAttribute(x.geo.attributes.position as THREE.BufferAttribute).applyMatrix4(x.m));
      const v = s.kind === "pipe" ? 0 : volume(box) * (s.shell ? 0.2 : 1);
      if (v > biggest * 1.001) {
        biggest = v;
        if (s.kind === "pipe") anchor.set(...s.points[Math.floor(s.points.length / 2)]);
        else box.getCenter(anchor);
      }
    }
    add(solids.open, group, false);
    add(solids.shell, group, true);
    group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(group);
    into.add(group);
    return { key, group, anchor, box, open: new THREE.Vector3(), mat, shellMat, line, look: { color: "#4FD1BD", solid: false, alert: false, order: 0 }, dim: 0, faint: 1 };
  }

  private get pieces() {
    return this.parts.flatMap((p) => p.pieces);
  }

  /** Centre and size of the drawing at the current spread, so the camera always frames all of it. */
  private measure(spread = this.spreadTo) {
    const all = new THREE.Box3();
    for (const p of this.parts) all.union(p.box.clone().translate(p.apart.clone().multiplyScalar(spread)));
    all.getCenter(this.center);
    this.radius = all.getSize(new THREE.Vector3()).length() / 2;
    return all;
  }

  private addFloor() {
    const all = this.measure(0);
    const r = this.radius * 1.15;
    const mat = new THREE.LineBasicMaterial({ color: "#4FD1BD", transparent: true, opacity: 0.22 });
    for (const k of [0.45, 0.72, 1]) {
      const pts = Array.from({ length: 97 }, (_, i) => new THREE.Vector3(Math.cos((i / 96) * Math.PI * 2) * r * k, 0, Math.sin((i / 96) * Math.PI * 2) * r * k));
      this.floor.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat));
    }
    const ticks: THREE.Vector3[] = [];
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      const r0 = r * (i % 6 ? 0.96 : 0.9);
      ticks.push(new THREE.Vector3(Math.cos(a) * r0, 0, Math.sin(a) * r0), new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r));
    }
    this.floor.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(ticks), mat));
    this.floor.position.set(this.center.x, all.min.y - 0.02, this.center.z);
    this.scene.add(this.floor);
  }

  private listenForClicks(el: HTMLCanvasElement) {
    let down: [number, number] | null = null;
    el.addEventListener("pointerdown", (e) => (down = [e.clientX, e.clientY]));
    el.addEventListener("pointerup", (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
      this.onPick(this.pick(e.clientX, e.clientY));
    });
  }

  private pick(cx: number, cy: number): string | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1), this.camera);
    const hits = ray.intersectObjects(this.parts.map((p) => p.group), true).filter((h) => h.object.type === "Mesh");
    // See-through casings let a click reach what is inside them. In an opened part its pieces come first.
    const key = (h: (typeof hits)[number]) => h.object.userData.key as string;
    const mine = this.opened ? hits.filter((h) => key(h).startsWith(`${this.opened!.key}.`)) : [];
    if (mine.length) return key(mine[0]);
    const hit = hits.find((h) => !h.object.userData.shell) ?? hits[0];
    return hit ? key(hit).split(".")[0] : null;
  }

  private get camera() {
    return this.mode === "hologram" ? this.persp : this.ortho;
  }

  /** Looks by part key, and by "part.component" where the component differs. */
  setLooks(looks: Record<string, Look>) {
    for (const p of this.pieces) {
      p.look = looks[p.key] ?? looks[p.key.split(".")[0]] ?? p.look;
      this.paint(p);
    }
    this.dirty = true;
  }

  private paint(p: Piece) {
    const flat = this.mode === "blueprint";
    for (const m of [p.mat, p.shellMat]) {
      m.uniforms.uColor.value.set(p.look.color);
      m.uniforms.uSolid.value = p.look.solid ? 1 : 0;
      m.uniforms.uAlert.value = p.look.alert ? 1 : 0;
      m.uniforms.uFlat.value = flat ? 1 : 0;
      m.uniforms.uFocus.value = p.key === this.selected ? 1 : 0;
    }
    p.group.traverse((o) => (o.renderOrder = p.look.order));
    p.line.color.set(flat ? (p.look.alert ? p.look.color : "#D8EFEB") : p.look.color);
  }

  setMode(mode: ViewMode, side: Side = this.side) {
    this.mode = mode;
    this.side = side;
    this.floor.visible = mode === "hologram";
    this.orbit.enabled = mode === "hologram";
    this.pan.enabled = mode === "blueprint";
    this.pieces.forEach((p) => this.paint(p));
    this.frameView(false);
  }

  setSpread(apart: boolean) {
    this.spreadTo = apart ? 1 : 0;
    if (this.calm) this.spread = this.spreadTo;
    this.frameView(!this.calm);
  }

  setTurning(on: boolean) {
    this.turning = on && !this.calm;
    this.dirty = true;
  }
  private stopTurning() {
    this.turning = false;
    this.flight = null;
  }

  zoom(by: number) {
    if (this.mode === "blueprint") {
      this.ortho.zoom = THREE.MathUtils.clamp(this.ortho.zoom * by, 0.5, 6);
      this.ortho.updateProjectionMatrix();
    } else {
      const off = this.persp.position.clone().sub(this.orbit.target);
      off.setLength(THREE.MathUtils.clamp(off.length() / by, this.radius * 0.12, this.radius * 7));
      this.persp.position.copy(this.orbit.target).add(off);
    }
    this.dirty = true;
  }

  /**
   * Opens a part, or picks a piece of the opened part. Fades the rest and, when asked, moves the camera so the
   * opened part fills the view. Picking a piece leaves the camera alone: it is already in view.
   */
  select(key: string | null, move = false) {
    const part = this.parts.find((p) => p.key === key?.split(".")[0]) ?? null;
    const changed = part !== this.opened;
    this.opened = part;
    this.selected = key;
    this.pieces.forEach((p) => this.paint(p));
    this.dirty = true;
    if (move && changed) this.frameView(!this.calm);
  }

  /** The opened part with its pieces moved out, where it stands in the drawing. */
  private openBox(p: Part) {
    const box = new THREE.Box3();
    for (const x of p.pieces) box.union(x.box.clone().translate(x.open));
    return box.translate(p.apart.clone().multiplyScalar(this.spreadTo));
  }

  /** The camera on the opened part, or on the whole drawing. */
  private frameView(animate: boolean) {
    const p = this.opened;
    if (!p) return this.home(animate);
    const box = this.openBox(p);
    if (this.mode === "blueprint") return this.flat(box);
    const at = box.getCenter(new THREE.Vector3());
    const size = Math.max(box.getSize(new THREE.Vector3()).length() / 2, this.radius * 0.12);
    this.measure();
    const out = at.clone().sub(this.center).setY(0);
    // Look from outside towards the part, always a little from the front and from above.
    const dir = out.lengthSq() > 0.05 ? out.normalize() : new THREE.Vector3(0.4, 0, 1);
    dir.x = THREE.MathUtils.clamp(dir.x, -0.6, 0.6);
    dir.z = Math.max(0.75, Math.abs(dir.z));
    dir.y = 0.38;
    // Aim a little above the middle, so nothing sits under the "All parts" button.
    at.y += size * 0.08;
    this.fly(at.clone().add(dir.normalize().multiplyScalar(this.reach(size * 1.12))), at, animate);
  }

  private reach(size: number) {
    const v = THREE.MathUtils.degToRad(this.persp.fov) / 2;
    return size / Math.sin(Math.min(v, Math.atan(Math.tan(v) * this.persp.aspect)));
  }

  /** Whole drawing in view. */
  home(animate = !this.calm) {
    const all = this.measure();
    if (this.mode === "blueprint") return this.flat(all);
    const dir = new THREE.Vector3(0.62, 0.42, 1).normalize();
    this.fly(this.center.clone().add(dir.multiplyScalar(this.reach(this.radius * 0.96))), this.center.clone(), animate);
  }

  /** Fits a box in the flat view. */
  private flat(all: THREE.Box3) {
    const middle = all.getCenter(new THREE.Vector3());
    const size = all.getSize(new THREE.Vector3());
    const [w, h] = this.side === "front" ? [size.x, size.y] : this.side === "side" ? [size.z, size.y] : [size.x, size.z];
    const aspect = this.host.clientWidth / Math.max(1, this.host.clientHeight);
    const half = Math.max(h / 2 / 0.78, w / 2 / aspect / (this.host.clientWidth < 640 ? 0.8 : 0.5));
    Object.assign(this.ortho, { left: -half * aspect, right: half * aspect, top: half, bottom: -half, zoom: 1 });
    const dir = { front: new THREE.Vector3(0, 0, 1), side: new THREE.Vector3(1, 0, 0), top: new THREE.Vector3(0, 1, 0.0001) }[this.side];
    this.ortho.position.copy(middle).add(dir.multiplyScalar(30));
    this.pan.target.copy(middle);
    this.ortho.updateProjectionMatrix();
    this.pan.update();
    this.dirty = true;
  }

  private fly(to: THREE.Vector3, target: THREE.Vector3, animate: boolean) {
    this.dirty = true;
    if (!animate) {
      this.flight = null;
      this.persp.position.copy(to);
      this.orbit.target.copy(target);
      this.orbit.update();
      return;
    }
    this.flight = { from: this.persp.position.clone(), to, targetFrom: this.orbit.target.clone(), targetTo: target, t: 0 };
  }

  private resize() {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h, false);
    this.persp.aspect = w / h;
    this.persp.updateProjectionMatrix();
    this.frameView(false);
    this.dirty = true;
    if (!this.running) this.draw(0);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.clock.getDelta();
    const loop = () => {
      this.frame = requestAnimationFrame(loop);
      this.draw(Math.min(0.05, this.clock.getDelta()));
    };
    loop();
  }
  stop() {
    this.running = false;
    cancelAnimationFrame(this.frame);
  }

  private draw(dt: number) {
    // With motion turned off nothing moves by itself, so there is nothing to redraw until something changes.
    if (this.calm && !this.dirty) return;
    this.dirty = false;
    if (!this.calm) this.time += dt;
    if (Math.abs(this.spread - this.spreadTo) > 0.001) this.spread += (this.spreadTo - this.spread) * Math.min(1, dt * 4);
    else this.spread = this.spreadTo;
    if (!this.calm && this.mode === "hologram") for (const s of this.spinners) s.rotation.y += dt * 1.6;
    const ease = (now: number, to: number, speed: number) => (this.calm || Math.abs(to - now) < 0.002 ? to : now + (to - now) * Math.min(1, dt * speed));
    const flat = this.mode === "blueprint";
    for (const p of this.parts) {
      const open = p === this.opened;
      p.opened = ease(p.opened, open ? 1 : 0, 4.5);
      p.group.position.copy(p.apart).multiplyScalar(this.spread);
      for (const x of p.pieces) {
        x.group.position.copy(x.open).multiplyScalar(p.opened);
        const inside = x.key !== p.key;
        // Another part: nearly gone. Another piece of the same part: still readable.
        x.dim = ease(x.dim, this.opened && !open ? 1 : open && inside && this.selected !== p.key && this.selected !== x.key ? 0.5 : 0, 7);
        // The body steps back once its pieces are out.
        x.faint = ease(x.faint, open && !inside && p.pieces.length > 1 ? 0.3 : 1, 6);
        for (const m of [x.mat, x.shellMat]) {
          m.uniforms.uTime.value = this.time;
          m.uniforms.uDim.value = x.dim;
        }
        x.mat.uniforms.uFaint.value = x.faint;
        x.shellMat.uniforms.uFaint.value = 0.3 * x.faint;
        x.line.opacity = (flat ? 0.85 : 0.55) * x.faint * (1 - x.dim * (flat ? 0.78 : 0.9));
      }
    }
    if (this.flight) {
      const f = this.flight;
      f.t = Math.min(1, f.t + dt / 1.4);
      const k = f.t < 0.5 ? 4 * f.t ** 3 : 1 - (-2 * f.t + 2) ** 3 / 2;
      this.persp.position.lerpVectors(f.from, f.to, k);
      this.orbit.target.lerpVectors(f.targetFrom, f.targetTo, k);
      if (f.t >= 1) this.flight = null;
    }
    this.orbit.autoRotate = this.turning && !this.flight;
    if (this.mode === "hologram") this.orbit.update(dt || undefined);
    else this.pan.update();
    this.dirty = false;
    const cam = this.camera;
    this.renderer.render(this.scene, cam);
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    this.onFrame(
      (this.opened && this.opened.pieces.some((x) => x.key !== this.opened!.key) ? this.opened.pieces.filter((x) => x.key !== this.opened!.key) : this.parts).map((p) => {
        const v = p.anchor.clone().add(p.group.position);
        if ("open" in p) v.add(this.opened!.group.position);
        v.project(cam);
        return { key: p.key, x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h };
      }),
    );
  }

  dispose() {
    this.stop();
    this.resizer.disconnect();
    this.orbit.dispose();
    this.pan.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      if (m.material) (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
