import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** Collects static geometry per material and merges it into one mesh each. */
export class Builder {
  private buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();

  add(mat: THREE.Material, geo: THREE.BufferGeometry, matrix?: THREE.Matrix4) {
    let g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    if (matrix) g.applyMatrix4(matrix);
    for (const name of Object.keys(g.attributes))
      if (name !== "position" && name !== "normal") g.deleteAttribute(name);
    g.clearGroups();
    worldUVs(g, (mat.userData.uvScale as number) ?? 2);
    let list = this.buckets.get(mat);
    if (!list) this.buckets.set(mat, (list = []));
    list.push(g);
  }

  box(
    mat: THREE.Material,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    ry = 0,
    rx = 0,
  ) {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, 0, "YXZ")),
      new THREE.Vector3(1, 1, 1),
    );
    this.add(mat, new THREE.BoxGeometry(w, h, d), m);
  }

  /** Cylinder spanning two points (rails, pipes). */
  tube(mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, r: number, seg = 8) {
    const dir = b.clone().sub(a);
    const g = new THREE.CylinderGeometry(r, r, dir.length(), seg);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    const m = new THREE.Matrix4().compose(
      a.clone().add(b).multiplyScalar(0.5),
      q,
      new THREE.Vector3(1, 1, 1),
    );
    this.add(mat, g, m);
  }

  build(parent: THREE.Object3D, shadows = true) {
    for (const [mat, geos] of this.buckets) {
      const merged = mergeGeometries(geos, false);
      geos.forEach((g) => g.dispose());
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = shadows;
      mesh.receiveShadow = shadows;
      mesh.matrixAutoUpdate = false;
      parent.add(mesh);
    }
    this.buckets.clear();
  }
}

/** Box-projected UVs so texture density is identical on every surface. */
function worldUVs(g: THREE.BufferGeometry, scale: number) {
  const p = g.attributes.position;
  const n = g.attributes.normal;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i));
    const ay = Math.abs(n.getY(i));
    const az = Math.abs(n.getZ(i));
    let u: number, v: number;
    if (ax >= ay && ax >= az) {
      u = p.getZ(i);
      v = p.getY(i);
    } else if (ay >= az) {
      u = p.getX(i);
      v = p.getZ(i);
    } else {
      u = p.getX(i);
      v = p.getY(i);
    }
    uv[i * 2] = u / scale;
    uv[i * 2 + 1] = v / scale;
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

/** A slab following the row arcs: top face, front/back risers and end caps. */
export function curvedSlab(
  x0: number,
  x1: number,
  za: (x: number) => number,
  zb: (x: number) => number,
  top: number,
  bottom: number,
) {
  const seg = Math.max(1, Math.ceil((x1 - x0) / 0.8));
  const pos: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[]) => {
    pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  };
  for (let i = 0; i < seg; i++) {
    const xa = x0 + ((x1 - x0) * i) / seg;
    const xb = x0 + ((x1 - x0) * (i + 1)) / seg;
    // za is the edge nearer the rear (+z), zb nearer the screen
    quad([xa, top, za(xa)], [xb, top, za(xb)], [xb, top, zb(xb)], [xa, top, zb(xa)]);
    quad([xa, bottom, zb(xa)], [xa, top, zb(xa)], [xb, top, zb(xb)], [xb, bottom, zb(xb)]);
    quad([xa, bottom, za(xa)], [xb, bottom, za(xb)], [xb, top, za(xb)], [xa, top, za(xa)]);
  }
  quad([x0, bottom, zb(x0)], [x0, bottom, za(x0)], [x0, top, za(x0)], [x0, top, zb(x0)]);
  quad([x1, bottom, za(x1)], [x1, bottom, zb(x1)], [x1, top, zb(x1)], [x1, top, za(x1)]);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}