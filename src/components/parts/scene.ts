/**
 * Draws an asset's parts as a hologram or a blueprint. Plain three.js, no React: the viewer creates one,
 * feeds it part looks, and asks where each part is on screen so it can place the labels.
 * Solid surface = someone checked the part. Striped, see-through surface = estimated from age.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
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
  uniform vec3 uColor; uniform float uSolid, uAlert, uDim, uFlat, uTime, uShell, uFocus;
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
    a *= mix(1.0, 0.3, uShell);
    a += uFocus * (0.14 + 0.08 * sin(uTime * 4.0));
    a *= mix(1.0, 0.16, uDim);
    vec3 c = uColor * mix(1.0, light, uSolid) + rim * 0.25 * (1.0 - uFlat);
    gl_FragColor = vec4(c, clamp(a, 0.0, 0.96));
    #include <colorspace_fragment>
  }`;

/** `home` is the middle of the whole part, `anchor` the middle of its biggest solid, where the label points. */
type Part = { key: string; group: THREE.Group; home: THREE.Vector3; anchor: THREE.Vector3; apart: THREE.Vector3; mat: THREE.ShaderMaterial; shellMat: THREE.ShaderMaterial; line: THREE.LineBasicMaterial; box: THREE.Box3; look: Look; dim: number };

const turn = (o: THREE.Object3D, axis: Axis) => {
  if (axis === "x") o.rotation.z = Math.PI / 2;
  if (axis === "z") o.rotation.x = Math.PI / 2;
};

/** Solids for one shape, with the angle above which an edge is drawn. */
function build(s: Shape): { geo: THREE.BufferGeometry; at: Vec; axis?: Axis; edge: number }[] {
  switch (s.kind) {
    case "box":
      return [{ geo: new THREE.BoxGeometry(...s.size), at: s.at, edge: 1 }];
    case "cyl":
      return [{ geo: new THREE.CylinderGeometry(s.r2 ?? s.r, s.r, s.len, s.r > 0.3 ? 40 : 20), at: s.at, axis: s.axis, edge: 30 }];
    case "ring": {
      const geo = new THREE.TorusGeometry(s.r, s.tube, 8, 44);
      geo.rotateX(Math.PI / 2);
      return [{ geo, at: s.at, axis: s.axis, edge: 80 }];
    }
    case "pipe": {
      const path = new THREE.CurvePath<THREE.Vector3>();
      const pts = s.points.map((p) => new THREE.Vector3(...p));
      if (pts.length === 2) path.add(new THREE.LineCurve3(pts[0], pts[1]));
      else path.add(new THREE.CatmullRomCurve3(pts, false, "catmullrom", 0.12));
      return [{ geo: new THREE.TubeGeometry(path as unknown as THREE.Curve<THREE.Vector3>, pts.length === 2 ? 1 : 40, s.r, 10), at: [0, 0, 0], edge: 40 }];
    }
    case "fins": {
      const [w, h, d] = s.size;
      const step = w / s.count;
      return Array.from({ length: s.count }, (_, i) => ({ geo: new THREE.BoxGeometry(step * 0.45, h, d), at: [s.at[0] - w / 2 + step * (i + 0.5), s.at[1], s.at[2]] as Vec, edge: 1 }));
    }
    case "fan":
      return [];
  }
}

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
    const byPart = new Map<string, Shape[]>();
    for (const s of d.shapes) byPart.set(s.part, [...(byPart.get(s.part) ?? []), s]);
    for (const [key, shapes] of byPart) {
      const uniforms = () => ({ uColor: { value: new THREE.Color("#4FD1BD") }, uSolid: { value: 0 }, uAlert: { value: 0 }, uDim: { value: 0 }, uFlat: { value: 0 }, uTime: { value: 0 }, uShell: { value: 0 }, uFocus: { value: 0 } });
      const mat = new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, uniforms: uniforms(), transparent: true, depthWrite: false, side: THREE.DoubleSide });
      const shellMat = mat.clone();
      shellMat.uniforms.uShell.value = 1;
      const line = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.7 });
      const group = new THREE.Group();
      const add = (geo: THREE.BufferGeometry, into: THREE.Object3D, edge: number, shell: boolean) => {
        const mesh = new THREE.Mesh(geo, shell ? shellMat : mat);
        mesh.userData = { key, shell };
        const lines = new THREE.LineSegments(new THREE.EdgesGeometry(geo, edge), line);
        into.add(mesh, lines);
        return mesh;
      };
      for (const s of shapes) {
        if (s.kind === "fan") {
          const mount = new THREE.Group();
          mount.position.set(...s.at);
          turn(mount, s.axis);
          const wheel = new THREE.Group();
          add(new THREE.CylinderGeometry(s.r * 0.22, s.r * 0.22, s.r * 0.22, 16), wheel, 30, false);
          for (let i = 0; i < s.blades; i++) {
            const arm = new THREE.Group();
            arm.rotation.y = (i / s.blades) * Math.PI * 2;
            const g = new THREE.BoxGeometry(s.r * 0.76, 0.03, s.r * 0.34);
            g.rotateX(0.5);
            g.translate(s.r * 0.6, 0, 0);
            add(g, arm, 1, false);
            wheel.add(arm);
          }
          mount.add(wheel);
          group.add(mount);
          this.spinners.push(wheel);
          continue;
        }
        for (const b of build(s)) {
          const holder = new THREE.Group();
          holder.position.set(...b.at);
          if (b.axis) turn(holder, b.axis);
          add(b.geo, holder, b.edge, "shell" in s && Boolean(s.shell));
          group.add(holder);
        }
      }
      this.scene.add(group);
      group.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(group);
      let anchor = box.getCenter(new THREE.Vector3());
      let biggest = 0;
      for (const o of group.children) {
        const b = new THREE.Box3().setFromObject(o);
        const size = b.getSize(new THREE.Vector3());
        const volume = size.x * size.y * size.z;
        // A pipe's box is mostly air, so only solids with a place of their own count.
        if (volume > biggest * 1.001 && o.position.lengthSq() > 0) {
          biggest = volume;
          anchor = b.getCenter(new THREE.Vector3());
        }
      }
      this.parts.push({ key, group, anchor, home: box.getCenter(new THREE.Vector3()), apart: new THREE.Vector3(...d.apart[key]), mat, shellMat, line, box, look: { color: "#4FD1BD", solid: false, alert: false, order: 0 }, dim: 0 });
    }
    this.measure();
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
    // See-through casings let a click reach what is inside them.
    return (hits.find((h) => !h.object.userData.shell) ?? hits[0])?.object.userData.key ?? null;
  }

  private get camera() {
    return this.mode === "hologram" ? this.persp : this.ortho;
  }

  setLooks(looks: Record<string, Look>) {
    for (const p of this.parts) {
      p.look = looks[p.key] ?? p.look;
      this.paint(p);
    }
    this.dirty = true;
  }

  private paint(p: Part) {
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
    this.parts.forEach((p) => this.paint(p));
    this.home(false);
  }

  setSpread(apart: boolean) {
    this.spreadTo = apart ? 1 : 0;
    if (this.calm) this.spread = this.spreadTo;
    this.home(!this.calm);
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
      off.setLength(THREE.MathUtils.clamp(off.length() / by, this.radius * 0.5, this.radius * 7));
      this.persp.position.copy(this.orbit.target).add(off);
    }
    this.dirty = true;
  }

  /** Marks a part, fades the rest and, when asked, flies the camera to it. */
  select(key: string | null, fly = false) {
    this.selected = key;
    this.parts.forEach((p) => this.paint(p));
    this.dirty = true;
    const p = this.parts.find((x) => x.key === key);
    if (!fly || this.mode !== "hologram") return;
    if (!p) return this.home(!this.calm);
    const at = p.home.clone().add(p.apart.clone().multiplyScalar(this.spreadTo));
    const size = Math.max(p.box.getSize(new THREE.Vector3()).length() / 2, this.radius * 0.16);
    const out = at.clone().sub(this.center).setY(0);
    // Look from outside towards the part, always a little from the front and from above.
    const dir = out.lengthSq() > 0.05 ? out.normalize() : new THREE.Vector3(0.4, 0, 1);
    dir.z = Math.abs(dir.z) < 0.35 ? 0.6 : dir.z;
    dir.y = 0.38;
    this.fly(at.clone().add(dir.normalize().multiplyScalar(this.reach(size * 1.25))), at, !this.calm);
  }

  private reach(size: number) {
    const v = THREE.MathUtils.degToRad(this.persp.fov) / 2;
    return size / Math.sin(Math.min(v, Math.atan(Math.tan(v) * this.persp.aspect)));
  }

  /** Whole drawing in view. */
  home(animate = !this.calm) {
    const all = this.measure();
    if (this.mode === "blueprint") {
      const size = all.getSize(new THREE.Vector3());
      const [w, h] = this.side === "front" ? [size.x, size.y] : this.side === "side" ? [size.z, size.y] : [size.x, size.z];
      const aspect = this.host.clientWidth / Math.max(1, this.host.clientHeight);
      const half = Math.max(h / 2 / 0.78, w / 2 / aspect / (this.host.clientWidth < 640 ? 0.8 : 0.5));
      Object.assign(this.ortho, { left: -half * aspect, right: half * aspect, top: half, bottom: -half, zoom: 1 });
      const dir = { front: new THREE.Vector3(0, 0, 1), side: new THREE.Vector3(1, 0, 0), top: new THREE.Vector3(0, 1, 0.0001) }[this.side];
      this.ortho.position.copy(this.center).add(dir.multiplyScalar(30));
      this.pan.target.copy(this.center);
      this.ortho.updateProjectionMatrix();
      this.pan.update();
      this.dirty = true;
      return;
    }
    const dir = new THREE.Vector3(0.62, 0.42, 1).normalize();
    this.fly(this.center.clone().add(dir.multiplyScalar(this.reach(this.radius * 0.96))), this.center.clone(), animate);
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
    if (this.selected == null || this.mode === "blueprint") this.home(false);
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
    for (const p of this.parts) {
      p.group.position.copy(p.apart).multiplyScalar(this.spread);
      const dim = this.selected && this.selected !== p.key ? 1 : 0;
      p.dim = this.calm ? dim : p.dim + (dim - p.dim) * Math.min(1, dt * 7);
      for (const m of [p.mat, p.shellMat]) {
        m.uniforms.uTime.value = this.time;
        m.uniforms.uDim.value = p.dim;
      }
      p.line.opacity = (this.mode === "blueprint" ? 0.85 : 0.6) * (1 - p.dim * (this.mode === "blueprint" ? 0.55 : 0.78));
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
      this.parts.map((p) => {
        const v = p.anchor.clone().add(p.group.position).project(cam);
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
