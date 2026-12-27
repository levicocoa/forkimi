import * as THREE from "three";
import { RectAreaLightUniformsLib } from "three/examples/jsm/lights/RectAreaLightUniformsLib.js";
import { buildArchitecture } from "./architecture";
import { Builder } from "./builder";
import { buildSeatLayout, CENTER_X, EYE, floorAt, REF, ROOM, SCREEN, type SeatInfo } from "./config";
import { buildFloor } from "./floor";
import { createMaterials, type Materials } from "./materials";
import { createScreen, type ScreenFit, type ScreenSource } from "./screen";
import { buildSeats } from "./seats";

export type Quality = "low" | "medium" | "high";
export type ViewName = "home" | "aisle" | "centre" | "front" | "back" | "booth";

const WHITE = new THREE.Color(1, 1, 1);

export interface CinemaEvents {
  onHover(label: string | null): void;
  onView(label: string): void;
  onSource(source: ScreenSource): void;
  onFade(dark: boolean): void;
  onError(message: string): void;
  /** Fired once when the movie cannot be textured/sampled by WebGL (e.g. no CORS). */
  onTextureUnavailable?(message: string): void;
}

export interface CinemaOptions {
  /** WASD/arrow walking and R-to-home use window-level keys. Hosts that own keyboard
   *  shortcuts (VANTA: arrows seek/volume) turn this off; drag, wheel and seat clicks
   *  still work because they only listen on the canvas. */
  keyboard?: boolean;
}

interface Pose {
  pos: THREE.Vector3;
  yaw: number;
  pitch: number;
  zoom: number;
}

const BOOTH_FLOOR = 4.2;
const HOME: Pose = { pos: new THREE.Vector3(CENTER_X, 0.32, 0), yaw: 0, pitch: 0, zoom: 1 };
const AISLE: Pose = { pos: new THREE.Vector3(), yaw: -0.39, pitch: 0, zoom: 0.91 };
const clonePose = (p: Pose): Pose => ({ ...p, pos: p.pos.clone() });

export class Cinema {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(70, 1, 0.08, 120);
  private materials: Materials;
  private screen: ReturnType<typeof createScreen>;
  private seats: SeatInfo[] = buildSeatLayout();
  private seatGroup: THREE.Group | null = null;
  private seatGeometries: THREE.BufferGeometry[] = [];
  private seatMatrices: THREE.Matrix4[] = [];
  private seatDetail: boolean | null = null;
  private picker!: THREE.InstancedMesh;
  private hover!: THREE.Mesh;
  private doors: THREE.Object3D[] = [];
  private extras: { dispose(): void }[] = [];
  private screenLights: THREE.RectAreaLight[] = [];
  private key!: THREE.DirectionalLight;
  private fill!: THREE.DirectionalLight;
  private hemi!: THREE.HemisphereLight;
  /** Room lights that dim down while the movie plays (washes, pilasters and the gantry/sconce house lights). */
  private dimLights: { light: THREE.PointLight; base: number }[] = [];
  /** Ambilight (off by default): coloured wall/ceiling glows and lamps fed by the movie's edges. */
  private ambiOn = false;
  private ambiLevel = 0;
  private spillLevel = 1;
  private panelColor = new THREE.Color();
  private houseLevel = 1;
  private houseTarget = 1;
  private screenScale = 1;
  private running = false;
  private disposed = false;
  private keyboard: boolean;
  private pose = clonePose(HOME);
  private tween: { from: Pose; to: Pose; t0: number; dur: number; lift: number } | null = null;
  private keys = new Set<string>();
  private pointers = new Map<number, { x: number; y: number }>();
  private dragDistance = 0;
  private raycaster = new THREE.Raycaster();
  private dirty = true;
  private frame = 0;
  private last = 0;
  private quality: Quality = "high";
  private abort = new AbortController();
  private resizer: ResizeObserver;
  private timers: number[] = [];
  private container: HTMLElement;
  private events: CinemaEvents;

  constructor(container: HTMLElement, events: CinemaEvents, quality: Quality, options: CinemaOptions = {}) {
    this.container = container;
    this.events = events;
    this.keyboard = options.keyboard !== false;
    this.screen = createScreen({
      onSampleError: () =>
        this.failTexture("This movie blocks WebGL access (cross-origin without CORS). Continuing in the normal player."),
    });
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.14;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.domElement.addEventListener('webglcontextlost', () => {
      this.failTexture('The 3D renderer is unavailable. Continuing in the normal player.');
    }, { signal: this.abort.signal });
    this.renderer.domElement.className = "block h-full w-full touch-none";
    this.renderer.domElement.setAttribute("aria-label", "3D IMAX auditorium. Drag to look around.");
    container.appendChild(this.renderer.domElement);
    this.scene.background = new THREE.Color(0x060504);

    RectAreaLightUniformsLib.init();
    this.materials = createMaterials();
    this.build();
    this.addLights();
    this.buildAmbilight();
    this.updateHouseLights();
    this.setQuality(quality);

    this.resizer = new ResizeObserver(() => this.resize());
    this.resizer.observe(container);
    this.resize();
    this.bindInput();
    this.resume();
  }

  private textureFailed = false;

  /** Cross-origin movies cannot be uploaded as a WebGL texture. Stop cleanly, tell the host once. */
  private failTexture(message: string) {
    if (this.textureFailed || this.disposed) return;
    this.textureFailed = true;
    this.pause();
    this.events.onTextureUnavailable?.(message);
  }

  /* ------------------------------------------------ scene ------------------------------------------------ */

  private build() {
    const mats = this.materials;
    const statics = new THREE.Group();
    const builder = new Builder();
    const leds = buildFloor(builder, mats);
    const arch = buildArchitecture(builder, mats, statics);
    builder.build(statics);
    this.doors = arch.pickables;
    this.extras.push(...arch.extraTextures, ...arch.extraMaterials);
    this.scene.add(statics, this.screen.mesh);

    // LEDs: tiny solid lenses plus one point cloud for their halos.
    const lensGeo = new THREE.BoxGeometry(0.022, 0.012, 0.055);
    const lenses = new THREE.InstancedMesh(lensGeo, mats.led, leds.length);
    const m = new THREE.Matrix4();
    leds.forEach((p, i) => lenses.setMatrixAt(i, m.makeTranslation(p.x, p.y, p.z)));
    lenses.computeBoundingSphere();
    const haloGeo = new THREE.BufferGeometry().setFromPoints(leds);
    const haloMat = new THREE.PointsMaterial({
      map: mats.glow,
      color: 0x2f7dff,
      size: 0.14,
      transparent: true,
      opacity: 0.75,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.scene.add(lenses, new THREE.Points(haloGeo, haloMat));
    this.extras.push(lensGeo, haloGeo, haloMat);

    // Seat picking proxies and hover highlight.
    const boxGeo = new THREE.BoxGeometry(0.92, 0.9, 0.55);
    boxGeo.translate(0, 0.75, -0.25);
    const boxMat = new THREE.MeshBasicMaterial();
    this.picker = new THREE.InstancedMesh(boxGeo, boxMat, this.seats.length);
    this.seats.forEach((s, i) =>
      this.picker.setMatrixAt(i, m.makeRotationY(s.yaw).setPosition(s.x, s.y, s.z)),
    );
    this.picker.computeBoundingSphere();
    const hoverMat = new THREE.MeshBasicMaterial({
      color: 0x2c6cc4,
      transparent: true,
      opacity: 0.35,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });
    this.hover = new THREE.Mesh(new THREE.BufferGeometry(), hoverMat);
    this.hover.visible = false;
    this.hover.matrixAutoUpdate = false;
    this.scene.add(this.hover);
    this.extras.push(boxGeo, boxMat, hoverMat, this.picker);
  }

  private buildSeating(detail: boolean) {
    if (this.seatDetail === detail) return;
    this.disposeSeating();
    const built = buildSeats(this.seats, this.materials, detail);
    this.seatGroup = built.group;
    this.seatGeometries = built.geometries;
    this.seatMatrices = built.matrices;
    this.seatDetail = detail;
    this.hover.geometry = built.geometries[0];
    this.scene.add(built.group);
  }

  private disposeSeating() {
    if (!this.seatGroup) return;
    this.scene.remove(this.seatGroup);
    this.seatGroup.children.forEach((c) => (c as THREE.InstancedMesh).dispose());
    this.seatGeometries.forEach((g) => g.dispose());
    this.seatGroup = null;
  }

  private addLights() {
    this.hemi = new THREE.HemisphereLight(0xaaacb4, 0x45444a, 1.25);
    this.scene.add(this.hemi);

    // The screen is the dominant source: three area panels follow its curve.
    const w = (SCREEN.x1 - SCREEN.x0) / 3;
    for (let i = 0; i < 3; i++) {
      const x = SCREEN.x0 + w * (i + 0.5);
      const light = new THREE.RectAreaLight(0xffdcb4, 1.25, w, 13);
      light.position.set(x, 1, i === 1 ? -19.3 : -18.6);
      light.lookAt(x + (1 - i) * 3, -0.5, 0);
      this.screenLights.push(light);
      this.scene.add(light);
    }

    // Directional companion of the screen so seat rows cast soft contact shadows.
    this.key = new THREE.DirectionalLight(0xffd8ae, 0.55);
    this.key.position.set(CENTER_X, 7, -18.5);
    this.key.target.position.set(CENTER_X, -5, 0);
    this.key.shadow.mapSize.set(2048, 2048);
    const c = this.key.shadow.camera;
    c.left = -19;
    c.right = 19;
    c.top = 16;
    c.bottom = -14;
    c.near = 1;
    c.far = 45;
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.04;
    this.scene.add(this.key, this.key.target);

    // Every room light goes on the dimmer with the house lights, so at movie time the
    // only light left is the screen itself (plus the two aisle step lights below, which
    // stay on as guides).
    const point = (color: number, intensity: number, x: number, y: number, z: number, dist = 0, dim = true) => {
      const l = new THREE.PointLight(color, intensity, dist, 2);
      l.position.set(x, y, z);
      this.scene.add(l);
      if (dim) this.dimLights.push({ light: l, base: intensity });
    };
    point(0xffd2a6, 9, 6.5, 1.2, -0.2, 16); // warm spill over the near rows and carpet
    point(0xffd4ae, 22, 19, 4, -9, 22); // right wall wash
    point(0xffd4ae, 12, 0.2, 2.5, -9.5, 18); // left wall wash
    point(0xffd7b0, 16, 9.6, 7, 6, 24); // rear house light
    point(0xffd7b0, 9, 9.6, 7.3, 14, 8); // projection booth
    point(0x3f86ff, 0.35, 1.35, -1.4, -3, 4, false); // step lighting bounce: stays on
    point(0x3f86ff, 0.5, 1.35, -3.6, -8, 4, false);
    point(0xffd4ae, 24, 19.5, 0.5, -15.5, 20); // front-right pilaster
    point(0xffd4ae, 9, -0.8, 1, -15.5, 12); // front-left louvres

    // Bounce from the rear of the house, revealing the shape of the seat backs.
    this.fill = new THREE.DirectionalLight(0xf0d2b0, 0.34);
    this.fill.position.set(2, 8, 9);
    this.fill.target.position.set(9, -3, -8);
    this.scene.add(this.fill, this.fill.target);

    this.addHouseLights();
  }

  /**
   * Dimming house lights. These sit at the visible gantry bulbs and wall sconces of the
   * model, so the fixtures already in the architecture now actually light the room and
   * fade down when the movie starts (see setHouseLevel / updateHouseLights).
   */
  private addHouseLights() {
    const C = ROOM.ceil;
    const house = (color: number, base: number, x: number, y: number, z: number, dist: number) => {
      const l = new THREE.PointLight(color, base, dist, 2);
      l.position.set(x, y, z);
      this.scene.add(l);
      this.dimLights.push({ light: l, base });
    };
    house(0xffe2bd, 11, CENTER_X, C - 0.7, -15, 19); // gantry above the front rows
    house(0xffdcb6, 8, CENTER_X, C - 0.7, -8.2, 17); // gantry over the middle rows
    house(0xffdcb6, 9, 10, C - 0.7, -1.2, 18); // gantry over the rear rows
    house(0xffd9b0, 9, CENTER_X, C - 0.8, 7.5, 19); // rear of the house
    house(0xffd2a2, 4, ROOM.right - 1.3, 1.8, -5.5, 11); // right wall sconces
    house(0xffd2a2, 3, ROOM.left + 0.7, 1.8, -7, 11); // left splay sconces
  }

  /** Target brightness of the house lights: 1 = full house, 0 = movie-time blackout. */
  setHouseLevel(level: number) {
    const next = THREE.MathUtils.clamp(Number.isFinite(level) ? level : 1, 0, 1);
    if (next === this.houseTarget) return;
    this.houseTarget = next;
    this.dirty = true;
  }

  finishClose() {
    this.houseLevel = this.houseTarget = 1;
    this.updateHouseLights();
    this.ambiLevel = 0;
    this.container.dataset.wash = "0.000";
    this.container.dataset.house = "1.000";
  }

  /** Current (animated) house-light level, 0..1. */
  get houseLightsLevel() {
    return this.houseLevel;
  }

  private updateHouseLights() {
    // Steep dimmer curve: half house already feels like a cinema, and movie time
    // (houseLevel 0) is effectively blacked out - a 20x drop on the dimmed lights and
    // 25-33x on the visible fixtures. Only the screen and the aisle step lights remain.
    const k = this.houseLevel * this.houseLevel;
    for (const { light, base } of this.dimLights) light.intensity = base * (0.05 + 0.95 * k);
    // The visible bulbs, sconce fittings, gantry work lamps and booth lamp are baked
    // MeshBasicMaterial fixtures; dim their shared materials with the same level.
    const m = this.materials;
    m.warmBulb.color.setHex(0xfff1cf).multiplyScalar(0.03 + 0.97 * k);
    m.amberDot.color.setHex(0x8a6c3c).multiplyScalar(0.04 + 0.96 * k);
    m.sconce.color.setHex(0xb59a72).multiplyScalar(0.03 + 0.97 * k);
    m.boothLamp.color.setHex(0x6a5844).multiplyScalar(0.08 + 0.92 * k);
    this.fill.intensity = 0.34 * (0.04 + 0.96 * k);
    this.hemi.intensity = 1.25 * k;
  }

  /* ---------------------------------------------- ambilight ---------------------------------------------- */

  private buildAmbilight() {
    const m = this.materials;
    for (const surface of [m.wall, m.panel, m.flute, m.ceiling, m.carpet, m.riser]) {
      this.screen.spill.bind(surface);
    }
  }

  setSpill(level: number) {
    this.spillLevel = THREE.MathUtils.clamp(Number.isFinite(level) ? level : 1, 0, 1.5);
    this.tintLights();
    this.dirty = true;
  }

  /** Turn the Ambilight on/off live (default off). Fades in and out; house lights are untouched. */
  setAmbilight(enabled: boolean) {
    const next = !!enabled;
    if (next === this.ambiOn) return;
    this.ambiOn = next;
    this.applyAmbilight();
    this.dirty = true;
  }

  get ambilight() {
    return this.ambiOn;
  }

  private applyAmbilight() {
    const fade = this.ambiLevel * (this.screen.source !== "house" ? 1 : 0);
    this.screen.spill.strength.value = (this.screen.source === "house" ? 0 : this.spillLevel * (0.12 + fade * 0.94));
  }

  /* ------------------------------------------------ camera ----------------------------------------------- */

  /** Symmetric frustum centered on the chosen sightline. */
  private updateCamera() {
    const W = this.container.clientWidth || 1;
    const H = this.container.clientHeight || 1;
    // Choose the tighter axis. Portrait displays keep both sides of the screen.
    const f = Math.min(W * 0.72, H * 0.94) * this.pose.zoom * this.screenScale;
    const cx = W / 2;
    const cy = H / 2;
    const n = this.camera.near;
    const far = this.camera.far;
    this.camera.projectionMatrix.makePerspective(
      (-cx * n) / f,
      ((W - cx) * n) / f,
      (cy * n) / f,
      (-(H - cy) * n) / f,
      n,
      far,
    );
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    this.camera.position.copy(this.pose.pos);
    this.camera.rotation.set(this.pose.pitch, this.pose.yaw, 0, "YXZ");
    this.camera.updateMatrixWorld();
  }

  private goTo(to: Pose, label: string, immediate = false) {
    const from = clonePose(this.pose);
    const inBooth = (p: Pose) => p.pos.z > ROOM.rear;
    const reduced = document.body.classList.contains("reduce") || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.timers.forEach(clearTimeout);
    this.timers = [];
    this.tween = null;
    this.events.onFade(false);
    this.events.onView(label);
    if (reduced || immediate || (from.pos.equals(to.pos) && from.yaw === to.yaw && from.pitch === to.pitch && from.zoom === to.zoom)) {
      this.pose = clonePose(to);
      this.dirty = true;
      return;
    }
    // Cut through black when passing through the wall.
    if (inBooth(from) !== inBooth(to)) {
      this.events.onFade(true);
      this.timers.push(
        window.setTimeout(() => {
          this.pose = clonePose(to);
          this.dirty = true;
          this.events.onFade(false);
        }, 420),
      );
      return;
    }
    let dy = to.yaw - from.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    const target = clonePose(to);
    target.yaw = from.yaw + dy;
    const dist = from.pos.distanceTo(to.pos);
    this.tween = {
      from,
      to: target,
      t0: performance.now(),
      dur: THREE.MathUtils.clamp(480 + dist * 55, 500, 1550),
      lift: Math.min(1.1, dist * 0.11),
    };
  }

  private seatPose(i: number): Pose {
    const s = this.seats[i];
    const pos = new THREE.Vector3(0, EYE, -0.4).applyMatrix4(
      new THREE.Matrix4().makeRotationY(s.yaw).setPosition(s.x, s.y, s.z),
    );
    const dx = CENTER_X - pos.x;
    const dz = SCREEN.z - 1 - pos.z;
    const dist = Math.hypot(dx, dz);
    const yaw = Math.atan2(-dx, -dz);
    const pitch = Math.atan2(1.1 - pos.y, dist);
    const zoom = THREE.MathUtils.clamp(dist / 20, 0.30, 1.15);
    return { pos, yaw, pitch, zoom };
  }

  private seatLabel(i: number) {
    return `Row ${this.seats[i].row} · Seat ${this.seats[i].num}`;
  }

  sit(i: number, immediate = false) {
    if (this.seats[i]) this.goTo(this.seatPose(i), this.seatLabel(i), immediate);
  }

  view(name: ViewName) {
    if (name === "aisle") return this.goTo(AISLE, "Aisle");
    if (name === "home") return this.goTo(HOME, "Home seat");
    if (name === "booth")
      return this.goTo(
        { pos: new THREE.Vector3(9.6, BOOTH_FLOOR + 1.7, ROOM.rear + 0.55), yaw: 0, pitch: -0.25, zoom: 0.82 },
        "Projection booth",
      );
    const want = {
      centre: { row: "H", x: CENTER_X },
      front: { row: "E", x: CENTER_X },
      back: { row: "P", x: CENTER_X },
    }[name];
    let best = 0;
    let score = Infinity;
    this.seats.forEach((s, i) => {
      const d = Math.abs(s.row.charCodeAt(0) - want.row.charCodeAt(0)) * 100 + Math.abs(s.x - want.x);
      if (d < score) {
        score = d;
        best = i;
      }
    });
    this.sit(best);
  }

  /* ------------------------------------------------ settings --------------------------------------------- */

  setQuality(q: Quality) {
    this.quality = q;
    const shadows = q === "high";
    this.renderer.shadowMap.enabled = shadows;
    this.key.castShadow = shadows;
    this.buildSeating(q === "high");
    this.renderer.shadowMap.needsUpdate = true;
    // Shadow support is compiled into programs.
    this.scene.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (mat) mat.needsUpdate = true;
    });
    this.resize();
  }

  setSource(source: ScreenSource) {
    this.screen.setSource(source);
    this.tintLights();
    this.events.onSource(source);
    this.dirty = true;
  }

  /** Put the host player's existing video element on the model screen. */
  attachVideo(video: HTMLVideoElement) {
    this.screen.attachVideo(video);
    this.tintLights();
    this.dirty = true;
  }

  /** Stop texturing the host video (its playback is never affected). */
  detachVideo() {
    this.screen.detachVideo();
    this.tintLights();
    this.dirty = true;
  }

  /** Apparent screen size: 1 = the reference framing, higher zooms toward the screen. */
  setScreenScale(scale: number) {
    const next = THREE.MathUtils.clamp(Number.isFinite(scale) ? scale : 1, 0.7, 1.6);
    if (next === this.screenScale) return;
    this.screenScale = next;
    this.dirty = true;
  }

  /** "fit" keeps the whole movie with bars; "fill" crops the edges to cover 100% of the screen. */
  setFitMode(mode: ScreenFit) {
    if (!this.screen.setFitMode(mode)) return;
    this.dirty = true;
  }

  getFitMode(): ScreenFit {
    return this.screen.fitMode;
  }

  /** Measured geometry of the model screen (metres) used to fit the movie picture. */
  getScreenMetrics() {
    return this.screen.metrics;
  }

  /** What the screen is currently showing: idle house, demo film or the attached video. */
  getScreenSource(): ScreenSource {
    return this.screen.source;
  }

  /** Screen spill follows the smoothed colour from screen.ts, so cuts glide instead of stepping. */
  private tintLights() {
    const c = this.screen.average;
    const house = this.screen.source === "house";
    const lum = c.r * 0.21 + c.g * 0.72 + c.b * 0.07;
    const amb = this.screen.ambient;
    for (const [index, l] of this.screenLights.entries()) {
      if (house) {
        l.color.set(0xffdcb4);
        l.intensity = 1.25;
        continue;
      }
      // Keep directional colour even with the optional wall wash switched off.
      const edge = index === 0 ? amb.left : index === 2 ? amb.right : amb.top;
      const panel = this.panelColor.copy(c).lerp(edge, index === 1 ? 0.18 : 0.64);
      const peak = Math.max(panel.r, panel.g, panel.b);
      l.color.copy(panel).multiplyScalar(1 / Math.max(peak, 0.001)).lerp(WHITE, 0.2);
      l.intensity = this.spillLevel * 2.1 * peak / (peak + 0.26);
    }
    this.key.color.copy(this.screenLights[1].color);
    this.key.intensity = house ? 0.55 : this.spillLevel * 0.58 * lum / (lum + 0.18);
    this.applyAmbilight();
  }

  resize() {
    const cap = { low: 0.85, medium: 1.25, high: 2 }[this.quality];
    const pixels = Math.max(1, this.container.clientWidth * this.container.clientHeight);
    const budget = { low: 1000000, medium: 2304000, high: 8294400 }[this.quality];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cap, Math.sqrt(budget / pixels)));
    this.renderer.setSize(this.container.clientWidth, this.container.clientHeight, false);
    this.dirty = true;
  }

  /* ------------------------------------------------ input ------------------------------------------------ */

  private pick(e: PointerEvent) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - r.left) / r.width) * 2 - 1,
      -((e.clientY - r.top) / r.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const door = this.raycaster.intersectObjects(this.doors, false)[0];
    const seat = this.raycaster.intersectObject(this.picker, false)[0];
    if (door && (!seat || door.distance < seat.distance)) return { door: true as const };
    if (seat?.instanceId !== undefined && seat.distance > 0.6) return { seat: seat.instanceId };
    return null;
  }

  private setHover(e: PointerEvent | null) {
    const hit = e ? this.pick(e) : null;
    const seat = hit && "seat" in hit ? hit.seat! : null;
    this.hover.visible = seat !== null;
    if (seat !== null) this.hover.matrix.copy(this.seatMatrices[seat]);
    this.renderer.domElement.style.cursor = hit ? "pointer" : this.pointers.size ? "grabbing" : "grab";
    this.events.onHover(
      seat !== null ? this.seatLabel(seat) : hit ? "Entrance doors · Projection booth" : null,
    );
    this.dirty = true;
  }

  private bindInput() {
    const el = this.renderer.domElement;
    const signal = this.abort.signal;
    el.addEventListener(
      "pointerdown",
      (e) => {
        el.setPointerCapture(e.pointerId);
        if (!this.pointers.size) this.dragDistance = 0;
        else this.dragDistance = 100;
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      },
      { signal },
    );
    el.addEventListener(
      "pointermove",
      (e) => {
        const p = this.pointers.get(e.pointerId);
        if (!p) {
          if (e.pointerType === "mouse") this.setHover(e);
          return;
        }
        const dx = e.clientX - p.x;
        const dy = e.clientY - p.y;
        if (this.pointers.size === 2) {
          const other = [...this.pointers.entries()].find(([id]) => id !== e.pointerId)![1];
          const before = Math.hypot(p.x - other.x, p.y - other.y);
          const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
          if (before > 0) this.zoomBy(after / before);
        }
        p.x = e.clientX;
        p.y = e.clientY;
        this.dragDistance += Math.abs(dx) + Math.abs(dy);
        if (this.pointers.size === 1 && this.dragDistance > 4) {
          this.tween = null;
          const k = 1 / (REF.f * (el.clientHeight / REF.h) * this.pose.zoom);
          this.pose.yaw += dx * k;
          this.pose.pitch = THREE.MathUtils.clamp(this.pose.pitch + dy * k, -0.75, 0.75);
          this.hover.visible = false;
          el.style.cursor = "grabbing";
          this.dirty = true;
        }
      },
      { signal },
    );
    const up = (e: PointerEvent) => {
      if (!this.pointers.delete(e.pointerId)) return;
      el.style.cursor = "grab";
      if (e.type !== "pointerup" || this.dragDistance > 6 || this.pointers.size) return;
      const hit = this.pick(e);
      if (!hit) return;
      if ("door" in hit) this.view("booth");
      else this.sit(hit.seat!);
      this.hover.visible = false;
      this.events.onHover(null);
    };
    el.addEventListener("pointerup", up, { signal });
    el.addEventListener("pointercancel", up, { signal });
    el.addEventListener("pointerleave", () => this.setHover(null), { signal });
    el.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.zoomBy(Math.exp(-e.deltaY * 0.001));
      },
      { passive: false, signal },
    );
    const move = /^(Key[WASD]|Arrow(Up|Down|Left|Right))$/;
    // Walking keys are optional: when the host player owns the keyboard (arrows seek and
    // change volume there), only the canvas-local drag, wheel and seat clicks stay active.
    if (this.keyboard) {
      window.addEventListener(
        "keydown",
        (e) => {
          if (e.metaKey || e.ctrlKey || e.altKey) return;
          if ((e.target as HTMLElement).closest?.("input, select")) return;
          if (e.code === "KeyR") this.view("home");
          if (move.test(e.code)) {
            e.preventDefault();
            this.keys.add(e.code);
          }
        },
        { signal },
      );
      window.addEventListener("keyup", (e) => this.keys.delete(e.code), { signal });
      window.addEventListener("blur", () => this.keys.clear(), { signal });
    }
  }

  private zoomBy(k: number) {
    this.tween = null;
    this.pose.zoom = THREE.MathUtils.clamp(this.pose.zoom * k, 0.25, 2.6);
    this.dirty = true;
  }

  private walk(dt: number) {
    const k = this.keys;
    const fwd = +(k.has("KeyW") || k.has("ArrowUp")) - +(k.has("KeyS") || k.has("ArrowDown"));
    const side = +(k.has("KeyD") || k.has("ArrowRight")) - +(k.has("KeyA") || k.has("ArrowLeft"));
    if (!fwd && !side) return false;
    this.tween = null;
    const p = this.pose.pos;
    const booth = p.z > ROOM.rear;
    const sin = Math.sin(this.pose.yaw);
    const cos = Math.cos(this.pose.yaw);
    const len = Math.hypot(fwd, side);
    const step = (4 * dt) / len;
    p.x += (-sin * fwd + cos * side) * step;
    p.z += (-cos * fwd - sin * side) * step;
    if (booth) {
      p.x = THREE.MathUtils.clamp(p.x, 5.2, 14);
      p.z = THREE.MathUtils.clamp(p.z, ROOM.rear + 0.6, ROOM.rear + 3.6);
    } else {
      p.x = THREE.MathUtils.clamp(p.x, ROOM.left + 0.7, ROOM.right - 0.7);
      p.z = THREE.MathUtils.clamp(p.z, -15, ROOM.rear - 0.7);
      p.y += (floorAt(p.x, p.z) + EYE - p.y) * Math.min(1, dt * 7);
    }
    this.events.onView("Exploring");
    return true;
  }

  /* ------------------------------------------------- loop ------------------------------------------------ */

  /** Start (or restart) rendering. The host calls this when the scene becomes visible. */
  resume() {
    if (this.disposed || this.running) return;
    this.textureFailed = false;
    this.running = true;
    this.last = performance.now();
    this.dirty = true;
    this.frame = requestAnimationFrame(this.loop);
  }

  /** Stop rendering while the host has the scene hidden. Nothing is disposed. */
  pause() {
    this.running = false;
    cancelAnimationFrame(this.frame);
  }

  get isRunning() {
    return this.running;
  }

  private loop = (now: number) => {
    if (!this.running || this.disposed) return;
    this.frame = requestAnimationFrame(this.loop);
    const elapsed = Math.max(0.001, (now - this.last) / 1000);
    const dt = Math.min(0.25, elapsed);
    this.last = now;
    if (Math.abs(this.houseLevel - this.houseTarget) > 0.003) {
      // Slow dimmer fade: house lights sink as the movie starts, rise again when it pauses.
      this.houseLevel += (this.houseTarget - this.houseLevel) * (1 - Math.exp(-dt * 1.7));
      if (Math.abs(this.houseLevel - this.houseTarget) <= 0.003) this.houseLevel = this.houseTarget;
      this.updateHouseLights();
      this.dirty = true;
    }
    if (this.tween) {
      const { from, to, t0, dur, lift } = this.tween;
      const t = THREE.MathUtils.clamp((now - t0) / dur, 0, 1);
      const e = t * t * t * (t * (t * 6 - 15) + 10);
      this.pose.pos.lerpVectors(from.pos, to.pos, e);
      this.pose.pos.y += Math.sin(Math.PI * e) * lift;
      this.pose.yaw = THREE.MathUtils.lerp(from.yaw, to.yaw, e);
      this.pose.pitch = THREE.MathUtils.lerp(from.pitch, to.pitch, e);
      this.pose.zoom = THREE.MathUtils.lerp(from.zoom, to.zoom, e);
      if (t === 1) this.tween = null;
      this.dirty = true;
    }
    if (this.walk(Math.min(dt, 0.05))) this.dirty = true;
    // Ambilight fade: in while an enabled Ambilight can follow a picture, out when off or idle.
    const ambiTarget = this.ambiOn && this.screen.source !== "house" ? 1 : 0;
    if (Math.abs(this.ambiLevel - ambiTarget) > 0.002) {
      this.ambiLevel += (ambiTarget - this.ambiLevel) * (1 - Math.exp(-dt * 3.4));
      if (Math.abs(this.ambiLevel - ambiTarget) <= 0.002) this.ambiLevel = ambiTarget;
      this.applyAmbilight();
      this.dirty = true;
    }
    if (this.screen.update(now)) {
      this.tintLights();
      this.dirty = true;
    }
    // Render on demand: an idle auditorium costs no GPU time.
    if (!this.running) return;
    if (!this.dirty) return;
    this.dirty = false;
    try {
      this.updateCamera();
      this.renderer.render(this.scene, this.camera);
    } catch (error) {
      // A cross-origin movie without CORS fails inside the WebGL upload. Never let that
      // kill the frame loop silently: stop and let the host fall back to its own player.
      this.failTexture(
        error instanceof Error && error.message
          ? `This movie cannot be shown on the 3D screen (${error.message}). Continuing in the normal player.`
          : "This movie cannot be shown on the 3D screen. Continuing in the normal player.",
      );
      return;
    }
    this.container.dataset.house = this.houseLevel.toFixed(3);
    this.container.dataset.wash = this.screen.spill.strength.value.toFixed(3);
    this.container.dataset.ready = "true";
    this.container.dataset.calls = String(this.renderer.info.render.calls);
    this.container.dataset.triangles = String(this.renderer.info.render.triangles);
    this.container.dataset.seats = String(this.seats.length);
  };

  dispose() {
    this.disposed = true;
    this.pause();
    this.timers.forEach(clearTimeout);
    this.abort.abort();
    this.resizer.disconnect();
    this.disposeSeating();
    this.screen.dispose();
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) geometries.add(mesh.geometry);
      if (mesh.material) [mesh.material].flat().forEach((m) => materials.add(m));
      if (o instanceof THREE.InstancedMesh) o.dispose();
    });
    Object.values(this.materials).forEach((m) => {
      if (m instanceof THREE.Material) materials.add(m);
    });
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
    this.materials.textures.forEach((t) => t.dispose());
    this.extras.forEach((x) => x.dispose());
    this.dimLights.forEach(({ light }) => light.dispose());
    this.key.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}