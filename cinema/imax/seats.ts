import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries, mergeVertices, toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { SeatInfo } from "./config";
import type { Materials } from "./materials";

const M = (x: number, y: number, z: number) => new THREE.Matrix4().makeTranslation(x, y, z);

function merge(list: THREE.BufferGeometry[]) {
  const plain = list.map((g) => (g.index ? g.toNonIndexed() : g));
  plain.forEach((g) => g.clearGroups());
  const out = mergeGeometries(plain, false)!;
  list.forEach((g) => g.dispose());
  plain.forEach((g) => g.dispose());
  return out;
}

function planarUVs(g: THREE.BufferGeometry) {
  const p = g.attributes.position;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    uv[i * 2] = (p.getX(i) + p.getZ(i)) * 3;
    uv[i * 2 + 1] = (p.getY(i) + p.getZ(i) * 0.5) * 3;
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

function rounded(w: number, h: number, d: number, r: number, detail: boolean) {
  return new RoundedBoxGeometry(w, h, d, detail ? 2 : 1, r);
}

/** Upholstered cushion (superellipsoid) with enough vertices to follow the curved shell. */
function pad(w: number, h: number, d: number, detail: boolean) {
  const g = new THREE.SphereGeometry(1, detail ? 20 : 10, detail ? 12 : 6);
  const p = g.attributes.position;
  const soft = (v: number, e: number) => Math.sign(v) * Math.abs(v) ** e;
  for (let i = 0; i < p.count; i++)
    p.setXYZ(
      i,
      soft(p.getX(i), 0.45) * w * 0.5,
      soft(p.getY(i), 0.4) * h * 0.5,
      soft(p.getZ(i), 0.6) * d * 0.5,
    );
  g.computeVertexNormals();
  return g;
}

/** Tall wrap-around backrest with an arched crown. */
function backrest(detail: boolean) {
  const s = new THREE.Shape();
  s.moveTo(-0.34, 0.34);
  s.lineTo(0.34, 0.34);
  s.bezierCurveTo(0.37, 0.7, 0.4, 0.92, 0.39, 1.1);
  s.quadraticCurveTo(0.38, 1.22, 0.25, 1.245);
  s.quadraticCurveTo(0, 1.29, -0.25, 1.245);
  s.quadraticCurveTo(-0.38, 1.22, -0.39, 1.1);
  s.bezierCurveTo(-0.4, 0.92, -0.37, 0.7, -0.34, 0.34);
  const g = new THREE.ExtrudeGeometry(s, {
    depth: 0.1,
    bevelEnabled: true,
    bevelThickness: 0.055,
    bevelSize: 0.045,
    bevelOffset: -0.02,
    bevelSegments: detail ? 3 : 1,
    curveSegments: detail ? 7 : 4,
  });
  g.translate(0, 0, -0.21);
  bend(g);
  return smooth(g);
}

function bend(g: THREE.BufferGeometry) {
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    p.setZ(i, p.getZ(i) - x * x * 0.55 + Math.max(0, y - 0.45) * 0.2);
  }
}

/** Weld the extruded shells and shade them smoothly, keeping only hard creases. */
function smooth(g: THREE.BufferGeometry) {
  g.deleteAttribute("normal");
  g.deleteAttribute("uv");
  const welded = mergeVertices(g, 1e-4);
  const out = toCreasedNormals(welded, Math.PI / 3);
  g.dispose();
  welded.dispose();
  out.computeBoundingSphere();
  return out;
}

/** Armrest end panel: a heavy rounded "D" silhouette seen from the aisle. */
function armrest(detail: boolean) {
  // shape x = distance toward the screen
  const s = new THREE.Shape();
  s.moveTo(-0.02, 0.02);
  s.lineTo(0.64, 0.02);
  s.bezierCurveTo(0.84, 0.08, 0.9, 0.34, 0.86, 0.52);
  s.quadraticCurveTo(0.83, 0.68, 0.64, 0.68);
  s.lineTo(0.14, 0.66);
  s.quadraticCurveTo(-0.04, 0.64, -0.04, 0.46);
  s.lineTo(-0.02, 0.02);
  const g = new THREE.ExtrudeGeometry(s, {
    depth: 0.11,
    bevelEnabled: true,
    bevelThickness: 0.035,
    bevelSize: 0.03,
    bevelOffset: -0.02,
    bevelSegments: detail ? 2 : 1,
    curveSegments: detail ? 8 : 4,
  });
  g.translate(0, 0, -0.055);
  g.rotateY(Math.PI / 2);
  return smooth(g);
}

function seatParts(detail: boolean) {
  const shell = backrest(detail);

  const head = pad(0.54, 0.26, 0.11, detail);
  head.applyMatrix4(M(0, 1.04, -0.25));
  bend(head);
  const lumbar = pad(0.58, 0.42, 0.1, detail);
  lumbar.applyMatrix4(M(0, 0.7, -0.24));
  bend(lumbar);
  const cushion = rounded(0.78, 0.19, 0.6, 0.085, detail);
  cushion.applyMatrix4(M(0, 0.43, -0.52));
  const pads = merge([head, lumbar, cushion]);

  const base = new THREE.BoxGeometry(0.76, 0.3, 0.48);
  base.applyMatrix4(M(0, 0.19, -0.45));

  const arm = armrest(detail);
  const cap = rounded(0.17, 0.07, 0.56, 0.034, detail);
  cap.applyMatrix4(M(0, 0.685, -0.32));

  const ring = new THREE.TorusGeometry(0.055, 0.012, detail ? 6 : 4, detail ? 16 : 10);
  ring.rotateX(Math.PI / 2);
  ring.applyMatrix4(M(0, 0.695, -0.68));
  const well = new THREE.CylinderGeometry(0.047, 0.047, 0.012, detail ? 16 : 8);
  well.applyMatrix4(M(0, 0.69, -0.68));
  const tray = new THREE.CylinderGeometry(0.078, 0.07, 0.05, detail ? 16 : 8);
  tray.applyMatrix4(M(0, 0.66, -0.68));

  for (const g of [shell, pads, arm, cap]) planarUVs(g);

  return { shell, pads, base, arm, cap, ring: merge([ring]), cup: merge([well, tray]) };
}

export function buildSeats(seats: SeatInfo[], mats: Materials, detail: boolean) {
  const group = new THREE.Group();
  const geo = seatParts(detail);

  // Arms are shared between neighbours.
  const arms = new Map<string, { m: THREE.Matrix4; back: boolean }>();
  const matrices = seats.map((s) => {
    const m = new THREE.Matrix4().makeRotationY(s.yaw).setPosition(s.x, s.y, s.z);
    for (const side of [-0.5, 0.5]) {
      const key = `${s.row}:${(s.x + side).toFixed(1)}`;
      if (!arms.has(key))
        arms.set(key, { m: m.clone().multiply(M(side, 0, 0)), back: s.back });
    }
    return m;
  });

  // Two batches so rows behind the viewer are frustum culled.
  for (const back of [false, true]) {
    const seatM = matrices.filter((_, i) => seats[i].back === back);
    const armM = [...arms.values()].filter((a) => a.back === back).map((a) => a.m);
    const inst = (g: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[]) => {
      const mesh = new THREE.InstancedMesh(g, mat, list.length);
      list.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      group.add(mesh);
    };
    inst(geo.shell, mats.leatherDark, seatM);
    inst(geo.pads, mats.leather, seatM);
    inst(geo.base, mats.plastic, seatM);
    inst(geo.arm, mats.leatherDark, armM);
    inst(geo.cap, mats.leather, armM);
    inst(geo.ring, mats.rail, armM);
    inst(geo.cup, mats.plastic, armM);
  }

  return { group, geometries: Object.values(geo), matrices };
}