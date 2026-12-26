import * as THREE from "three";
import { Builder } from "./builder";
import { BACK_ROWS, LEDGE_Y, ROOM, ROW_RISE, floorAt } from "./config";
import type { Materials } from "./materials";
import { exitTexture, textTexture } from "./textures";

/** A vertical wall running A -> B, addressed by distance along it and height. */
class Wall {
  readonly len: number;
  readonly t: THREE.Vector2;
  readonly n: THREE.Vector2;
  readonly ry: number;
  private b: Builder;
  readonly ax: number;
  readonly az: number;

  constructor(b: Builder, ax: number, az: number, bx: number, bz: number) {
    this.b = b;
    this.ax = ax;
    this.az = az;
    this.len = Math.hypot(bx - ax, bz - az);
    this.t = new THREE.Vector2((bx - ax) / this.len, (bz - az) / this.len);
    // inward normal points toward the middle of the room
    const n = new THREE.Vector2(-this.t.y, this.t.x);
    const toCentre = new THREE.Vector2(10 - ax, -4 - az);
    this.n = n.dot(toCentre) < 0 ? n.negate() : n;
    this.ry = Math.atan2(-this.t.y, this.t.x);
  }

  point(s: number, y: number, off = 0) {
    return new THREE.Vector3(
      this.ax + this.t.x * s + this.n.x * off,
      y,
      this.az + this.t.y * s + this.n.y * off,
    );
  }

  /** Box whose back face sits `off` metres proud of the wall. */
  box(mat: THREE.Material, s: number, y: number, w: number, h: number, d: number, off = 0) {
    const p = this.point(s, y, off + d / 2);
    this.b.box(mat, w, h, d, p.x, p.y, p.z, this.ry);
  }

  /** Rotation that turns +Z-facing geometry to face into the room. */
  get facing() {
    return Math.atan2(this.n.x, this.n.y);
  }
}

export function buildArchitecture(b: Builder, mats: Materials, scene: THREE.Group) {
  const pickables: THREE.Object3D[] = [];
  const extraTextures: THREE.Texture[] = [];
  const extraMaterials: THREE.Material[] = [];
  const basic = (tex: THREE.Texture, transparent = false) => {
    const m = new THREE.MeshBasicMaterial({ map: tex, transparent });
    extraTextures.push(tex);
    extraMaterials.push(m);
    return m;
  };
  const exitMat = basic(exitTexture());
  const sign = (p: THREE.Vector3, ry: number, w = 0.75, h = 0.28) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), exitMat);
    m.position.copy(p);
    m.rotation.y = ry;
    scene.add(m);
  };

  const { splayL: L, splayR: R } = ROOM;
  const sideL = new Wall(b, ROOM.left, L.bz, ROOM.left, ROOM.rear);
  const sideR = new Wall(b, ROOM.right, R.bz, ROOM.right, ROOM.rear);
  const splayL = new Wall(b, L.ax, L.az, L.bx, L.bz);
  const splayR = new Wall(b, R.ax, R.az, R.bx, R.bz);
  const low = ROOM.pit - 0.3;
  const H = ROOM.ceil - low;

  /* ---------- side walls ---------- */
  for (const w of [sideL, sideR]) {
    w.box(mats.reveal, w.len / 2, low + H / 2, w.len, H, 0.3, -0.3);
    const wx = w === sideL ? ROOM.left : ROOM.right;
    const bay = 3.3;
    const count = Math.ceil(w.len / bay);
    for (let i = 0; i < count; i++) {
      const s0 = i * bay;
      const s1 = Math.min(w.len, s0 + bay);
      const sm = (s0 + s1) / 2;
      const width = s1 - s0;
      const floor = floorAt(wx, w.point(sm, 0).z);
      const dado = floor + 3.0;
      // fluted lower wall
      w.box(mats.panel, sm, (low + dado) / 2, width, dado - low, 0.04, 0);
      for (let s = s0 + 0.16; s < s1; s += 0.31) {
        const g = new THREE.CylinderGeometry(0.095, 0.095, dado - low, 10, 1, true, -Math.PI / 2, Math.PI);
        const p = w.point(s, (low + dado) / 2, 0.04);
        b.add(
          mats.flute,
          g,
          new THREE.Matrix4().makeRotationY(w.facing).setPosition(p),
        );
      }
      w.box(mats.metal, sm, dado + 0.05, width, 0.12, 0.2, 0);
      // large acoustic panels above, staggered in depth
      const depth = i % 2 ? 0.14 : 0.24;
      const split = Math.max(dado + 3.2, i % 2 ? 3.4 : 2.6);
      const top = ROOM.ceil - 0.5;
      w.box(mats.panel, sm, (dado + 0.2 + split) / 2, width - 0.09, split - dado - 0.2, depth, 0);
      w.box(mats.wall, sm, (split + 0.08 + top) / 2, width - 0.09, top - split - 0.08, depth * 0.75, 0);
    }
    w.box(mats.black, w.len / 2, ROOM.ceil - 0.22, w.len, 0.44, 0.36, 0);
  }

  /* ---------- splayed proscenium walls ---------- */
  for (const w of [splayL, splayR]) {
    w.box(mats.wall, w.len / 2, low + H / 2, w.len, H, 0.3, -0.3);
    // slim black return beside the screen
    w.box(mats.black, 0.22, low + H / 2, 0.44, H, 0.22, 0);
    // horizontal louvre column
    const s0 = w === splayL ? 0.55 : 0.62;
    const s1 = w === splayL ? 2.35 : 3.15;
    w.box(mats.reveal, (s0 + s1) / 2, 0.55, s1 - s0, 13.6, 0.06, 0);
    for (let y = -6.2; y < 7.3; y += 0.19) w.box(mats.flute, (s0 + s1) / 2, y, s1 - s0 - 0.12, 0.085, 0.14, 0.04);
    for (const s of [s0, s1]) w.box(mats.panel, s, 0.55, 0.14, 13.8, 0.24, 0);
    // pilaster and formwork joints
    w.box(mats.panel, s1 + 0.55, low + H / 2, 0.75, H, 0.2, 0);
    for (const y of [-4.6, -1.9, 2.1, 5.2, 7.6]) {
      w.box(mats.reveal, (s1 + 0.95 + w.len) / 2, y, w.len - s1 - 0.95, 0.035, 0.012, 0);
    }
    // cable bridge / small truss
    for (const y of [0.55, 1.05]) w.box(mats.metal, (s0 + s1) / 2, y, s1 - s0 + 0.5, 0.06, 0.08, 0.32);
    for (let s = s0 - 0.2; s <= s1 + 0.25; s += 0.3) w.box(mats.metal, s, 0.8, 0.035, 0.55, 0.035, 0.34);
  }

  // round service ports
  const port = (w: Wall, s: number, y: number, r: number) => {
    const p = w.point(s, y, 0.23);
    const m = new THREE.Matrix4().makeRotationY(w.facing).setPosition(p);
    b.add(mats.metal, new THREE.TorusGeometry(r, 0.05, 8, 32), m.clone());
    b.add(mats.panel, new THREE.CircleGeometry(r, 32), m);
  };
  port(splayR, 3.72, -1.2, 0.42);
  port(splayR, 3.72, -5, 0.42);
  port(splayR, 3.72, 8.0, 0.4);
  port(splayL, 2.9, -2.6, 0.28);
  port(splayL, 2.9, -6, 0.28);

  // grid hatch high on the right
  {
    const s = 5.35;
    splayR.box(mats.reveal, s, 5.2, 1.5, 1.9, 0.05, 0);
    for (const dx of [-0.75, 0, 0.75]) splayR.box(mats.panel, s + dx, 5.2, 0.08, 1.98, 0.1, 0);
    for (const dy of [-0.95, 0, 0.95]) splayR.box(mats.panel, s, 5.2 + dy, 1.58, 0.08, 0.1, 0);
  }

  // pit-level exit door with sign (front right)
  {
    const s = splayR.len * 0.74;
    splayR.box(mats.black, s, -5.1, 1.55, 2.75, 0.14, 0);
    splayR.box(mats.door, s, -5.2, 1.25, 2.5, 0.06, 0.12);
    splayR.box(mats.rail, s + 0.4, -5.25, 0.06, 0.35, 0.05, 0.19);
    splayR.box(mats.carpet, s, -7.1, 2.2, 1.35, 1.1, 0);
    splayR.box(mats.black, s, -3.6, 0.82, 0.34, 0.1, 0.12);
    sign(splayR.point(s, -3.6, 0.235), splayR.facing);
  }
  // left side indicator lights and fire call points
  {
    splayL.box(mats.black, 1.35, -4.4, 0.3, 0.62, 0.16, 0.2);
    sign(splayL.point(1.35, -4.4, 0.37), splayL.facing, 0.22, 0.52);
    splayL.box(mats.red, 1.5, -1.45, 0.34, 0.48, 0.16, 0.2);
    splayR.box(mats.red, splayR.len * 0.73, -1.25, 0.28, 0.3, 0.12, 0.02);
  }

  /* ---------- loudspeakers ---------- */
  const speaker = (w: Wall, s: number, y: number, off: number, size = 1) => {
    const p = w.point(s, y, off + 0.24 * size);
    const m = new THREE.Matrix4().compose(
      p,
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0.22, w.facing, 0, "YXZ")),
      new THREE.Vector3(size, size, size),
    );
    b.add(mats.black, new THREE.BoxGeometry(0.85, 0.72, 0.42), m.clone());
    for (const [dx, r] of [
      [-0.19, 0.17],
      [0.21, 0.11],
    ]) {
      const local = m.clone().multiply(new THREE.Matrix4().makeTranslation(dx, 0, 0.218));
      b.add(mats.metal, new THREE.TorusGeometry(r, 0.022, 6, 24), local.clone());
      b.add(mats.plastic, new THREE.CircleGeometry(r, 24), local);
    }
    w.box(mats.metal, s, y, 0.1, 0.1, 0.3 * size, off);
  };
  speaker(splayL, 3.85, 2.1, 0.2, 0.8);
  speaker(sideR, 3.4, 5.6, 0.24);
  speaker(sideR, 4.7, 5.7, 0.24);
  for (const s of [8, 14.5, 21]) {
    speaker(sideL, s, 4.6 + (s > 12 ? 1 : 0), 0.24);
    speaker(sideR, s + 3, 5.4, 0.24);
  }
  // small wall fittings
  sideR.box(mats.sconce, 1.7, 1.65, 0.14, 0.18, 0.05, 0.25);
  sideR.box(mats.black, 5.6, 1.0, 0.45, 0.24, 0.12, 0.24);
  splayL.box(mats.sconce, splayL.len - 0.02, 3.3, 0.1, 0.3, 0.06, 0.22);
  for (const w of [sideL, sideR])
    for (const s of [12, 20]) {
      const y = floorAt(w === sideL ? ROOM.left : ROOM.right, w.point(s, 0).z) + 2.4;
      w.box(mats.black, s, y, 0.66, 0.26, 0.1, 0.14);
      sign(w.point(s, y, 0.245), w.facing, 0.58, 0.2);
    }

  /* ---------- ceiling ---------- */
  const C = ROOM.ceil;
  const zMin = -23.2;
  const width = ROOM.right - ROOM.left + 0.6;
  const cx = (ROOM.right + ROOM.left) / 2;
  b.box(mats.ceiling, width, 0.3, ROOM.rear - zMin, cx, C + 0.15, (ROOM.rear + zMin) / 2);
  for (let z = -10.5; z < ROOM.rear; z += 4.6) b.box(mats.ceiling, width, 0.22, 0.45, cx, C - 0.08, z);
  for (const x of [ROOM.left + 1.6, ROOM.right - 1.6])
    b.box(mats.black, 0.9, 0.35, ROOM.rear + 15, x, C - 0.17, (ROOM.rear - 15) / 2);

  // Stepped acoustic fins continue up the walls and fan across the ceiling.
  // Merged with the static geometry so each finish keeps a single draw call.
  for (let bay = 0; bay < 7; bay++) {
    const z = -17 + bay * 4;
    for (const sign of [-1, 1]) {
      const edge = sign < 0 ? ROOM.left : ROOM.right;
      const start = 2.4 + bay * 0.36;
      const run = Math.abs(edge - 9.6) - start;
      const x = 9.6 + sign * (start + run / 2);
      for (let band = 0; band < 3; band++) {
        const offset = band * 0.27;
        const y = C - 0.35 - band * 0.08;
        b.box(mats.panel, run, 0.16, 0.18, x, y, z+offset);
        if (bay) b.box(mats.panel, 0.23, 9, 0.18, edge-sign*0.35, y-4.5, z+offset);
      }
      b.box(mats.sconce, run * 0.72, 0.014, 0.025, x, C-0.445, z);
      if (bay) b.box(mats.sconce, 0.015, 5.6, 0.025, edge-sign*0.475, C-3.5, z);
    }
  }

  // lighting gantries with tiny work lamps
  const bulb = new THREE.SphereGeometry(0.05, 8, 6);
  const dot = new THREE.BoxGeometry(0.03, 0.02, 0.03);
  const gantry = (x0: number, x1: number, z: number, big: number[]) => {
    const y = C - 0.14;
    b.box(mats.black, x1 - x0 + 0.3, 0.04, 1.05, (x0 + x1) / 2, C - 0.03, z);
    for (const dz of [-0.45, 0, 0.45]) b.box(mats.metal, x1 - x0, 0.07, 0.07, (x0 + x1) / 2, y, z + dz);
    let i = 0;
    for (let x = x0; x <= x1; x += 0.36, i++) {
      b.box(mats.metal, 0.045, 0.06, 0.95, x, y + 0.03, z);
      if (i % 2 === 0)
        for (const dz of [-0.22, 0.2])
          b.add(mats.amberDot, dot.clone(), new THREE.Matrix4().makeTranslation(x + 0.18, y - 0.02, z + dz));
    }
    for (const x of big)
      b.add(mats.warmBulb, bulb.clone(), new THREE.Matrix4().makeTranslation(x, y - 0.09, z + 0.46));
  };
  gantry(5.4, 16.4, -15, [6.8, 9.1, 12, 14.4]);
  gantry(15.9, 19.2, -8.2, [17.5]);
  gantry(3, 17, -1.2, [5, 10, 15]);
  bulb.dispose();
  dot.dispose();

  // hanging speaker cluster at the top-left corner of the screen
  for (const [x, y, z, ry] of [
    [-3.0, 8.6, -17.5, 0.7],
    [-3.7, 8.7, -17.0, 0.8],
    [-2.0, 8.2, -18.5, 0.35],
    [-3.2, 7.9, -17.4, 0.9],
  ]) {
    b.box(mats.black, 0.9, 0.7, 0.8, x, y, z, ry, 0.35);
    b.box(mats.metal, 0.06, C - y, 0.06, x, (C + y) / 2, z);
  }
  // ceiling-mounted surround cabinets
  for (const [x, z] of [
    [18.6, -13],
    [20.5, -3],
    [2, -5],
    [20.5, 5],
  ]) {
    b.box(mats.black, 0.8, 0.45, 0.6, x, C - 0.55, z, -0.5, 0.3);
    b.box(mats.metal, 0.08, 0.4, 0.08, x, C - 0.2, z);
  }
  // air return slot
  for (let i = 0; i < 6; i++) b.box(mats.black, 3.2, 0.05, 0.1, 22.5, C - 0.02, -13.6 + i * 0.22);

  /* ---------- screen wall & stage ---------- */
  b.box(mats.reveal, 26.5, H, 0.3, 9.6, low + H / 2, -22.8);
  b.box(mats.black, 5.1, 1.25, 2.7, -1.15, -7.1, -18.0);
  b.box(mats.nosing, 5.14, 0.07, 0.07, -1.15, -6.46, -16.66);
  {
    const y = -5.55;
    b.tube(mats.rail, new THREE.Vector3(-3.5, y, -16.8), new THREE.Vector3(1.2, y, -16.8), 0.045);
    for (const x of [-3.5, -1.9, -0.3, 1.2])
      b.tube(mats.rail, new THREE.Vector3(x, -6.47, -16.8), new THREE.Vector3(x, y, -16.8), 0.03);
  }

  /* ---------- rear wall, entrance doors and projection booth ---------- */
  const rz = ROOM.rear;
  const win = { x0: 6.6, x1: 12.6, y0: 5.25, y1: 6.65 };
  const rear = (x0: number, x1: number, y0: number, y1: number) =>
    b.box(mats.panel, x1 - x0, y1 - y0, 0.3, (x0 + x1) / 2, (y0 + y1) / 2, rz + 0.15);
  rear(ROOM.left, win.x0, low, C);
  rear(win.x1, ROOM.right, low, C);
  rear(win.x0, win.x1, low, win.y0);
  rear(win.x0, win.x1, win.y1, C);
  for (let x = ROOM.left + 0.4; x < ROOM.right; x += 0.55) {
    const inWindow = x > win.x0 - 0.4 && x < win.x1 + 0.4;
    const inDoor = (x > 1.4 && x < 5.4) || (x > 14.8 && x < 18.8);
    if (inDoor) continue;
    b.box(mats.flute, 0.2, inWindow ? 3.3 : 5.8, 0.1, x, inWindow ? 3.3 : 4.5, rz - 0.03);
  }
  // window frame and glass
  b.box(mats.black, win.x1 - win.x0 + 0.3, 0.14, 0.45, 9.6, win.y0, rz + 0.1);
  b.box(mats.black, win.x1 - win.x0 + 0.3, 0.14, 0.45, 9.6, win.y1, rz + 0.1);
  for (const x of [win.x0, 8.6, 10.6, win.x1])
    b.box(mats.black, 0.12, win.y1 - win.y0, 0.45, x, (win.y0 + win.y1) / 2, rz + 0.1);
  {
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(win.x1 - win.x0, win.y1 - win.y0), mats.boothGlass);
    glass.position.set(9.6, (win.y0 + win.y1) / 2, rz + 0.05);
    scene.add(glass);
  }

  const top = LEDGE_Y + ROW_RISE * BACK_ROWS;
  const doorSign = basic(textTexture("PROJECTION BOOTH", "#c9b48f", 640, 96, 52), true);
  const hit = new THREE.MeshBasicMaterial({ visible: false });
  extraMaterials.push(hit);
  for (const x of [3.4, 16.8]) {
    b.box(mats.black, 3.0, 3.0, 0.2, x, top + 1.45, rz - 0.08);
    for (const dx of [-0.66, 0.66]) {
      b.box(mats.door, 1.27, 2.7, 0.08, x + dx, top + 1.35, rz - 0.2);
      b.box(mats.reveal, 0.22, 0.8, 0.02, x + dx * 0.55, top + 1.75, rz - 0.25);
      b.box(mats.rail, 0.06, 0.6, 0.07, x + dx * 0.18, top + 1.15, rz - 0.28);
    }
    b.box(mats.black, 1.0, 0.4, 0.1, x, top + 3.2, rz - 0.15);
    sign(new THREE.Vector3(x, top + 3.2, rz - 0.21), Math.PI, 0.9, 0.32);
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.4), doorSign);
    plate.position.set(x, top + 3.72, rz - 0.22);
    plate.rotation.y = Math.PI;
    scene.add(plate);
    const target = new THREE.Mesh(new THREE.BoxGeometry(3.0, 4.1, 0.3), hit);
    target.position.set(x, top + 2.0, rz - 0.25);
    target.userData.door = true;
    scene.add(target);
    pickables.push(target);
  }

  // booth room behind the window
  const by = 4.2;
  b.box(mats.carpet, 10, 0.2, 4.6, 9.6, by - 0.1, rz + 2.6);
  b.box(mats.ceiling, 10, 0.2, 4.6, 9.6, 7.9, rz + 2.6);
  b.box(mats.wall, 10, 3.8, 0.2, 9.6, 6, rz + 4.9);
  for (const x of [4.6, 14.6]) b.box(mats.wall, 0.2, 3.8, 4.6, x, 6, rz + 2.6);
  for (const x of [8.4, 10.8]) {
    b.box(mats.metal, 0.7, 0.9, 0.8, x, by + 0.45, rz + 1.6);
    b.box(mats.plastic, 1.25, 0.8, 1.7, x, by + 1.35, rz + 1.6);
    b.box(mats.metal, 1.29, 0.06, 1.74, x, by + 1.76, rz + 1.6);
    b.tube(mats.black, new THREE.Vector3(x, by + 1.45, rz + 0.75), new THREE.Vector3(x, by + 1.45, rz + 0.3), 0.19, 20);
    b.tube(mats.warmBulb, new THREE.Vector3(x, by + 1.45, rz + 0.31), new THREE.Vector3(x, by + 1.45, rz + 0.29), 0.11, 20);
    b.tube(mats.metal, new THREE.Vector3(x, by + 1.75, rz + 2), new THREE.Vector3(x, 7.8, rz + 2), 0.2, 16);
  }
  for (const x of [5.4, 6.2, 13.4]) {
    b.box(mats.black, 0.7, 2.2, 0.7, x, by + 1.1, rz + 4.3);
    for (let i = 0; i < 10; i++) {
      b.box(mats.metal, 0.6, 0.03, 0.02, x, by + 0.3 + i * 0.18, rz + 3.94);
      b.box(mats.led, 0.03, 0.02, 0.02, x + 0.2, by + 0.36 + i * 0.18, rz + 3.93);
    }
  }
  b.box(mats.boothLamp, 2.4, 0.04, 0.16, 9.6, 7.77, rz + 3.2);

  return { pickables, extraTextures, extraMaterials };
}