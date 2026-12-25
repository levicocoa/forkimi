import * as THREE from "three";
import { Builder, curvedSlab } from "./builder";
import {
  arc,
  BACK_ROWS,
  FRONT_ROWS,
  frontY,
  LEDGE_Y,
  ROOM,
  ROW_PITCH,
  ROW_RISE,
  SIDE_AISLES,
  STAIRS,
  floorAt,
} from "./config";
import type { Materials } from "./materials";

interface Tier {
  near: number; // row-relative z of rear edge
  far: number; // row-relative z of screen-side edge
  y: number;
}

export function tiers(): Tier[] {
  const out: Tier[] = [];
  for (let j = BACK_ROWS; j >= 1; j--)
    out.push({ near: 1.25 + ROW_PITCH * j, far: 1.25 + ROW_PITCH * (j - 1), y: LEDGE_Y + ROW_RISE * j });
  out.push({ near: 1.25, far: -1.18, y: LEDGE_Y });
  for (let k = 0; k < FRONT_ROWS; k++)
    out.push({ near: -1.18 - ROW_PITCH * k, far: -1.18 - ROW_PITCH * (k + 1), y: frontY(k) });
  return out;
}

export function buildFloor(b: Builder, mats: Materials) {
  const leds: THREE.Vector3[] = [];
  const list = tiers();
  const base = ROOM.pit - 0.3;
  const x0 = ROOM.left;
  const x1 = ROOM.right;
  const zAt = (zr: number) => (x: number) => zr + arc(x);
  const stairsAndSides = [...STAIRS, ...SIDE_AISLES].sort((a, c) => a[0] - c[0]);

  // Seating platforms, cut where the stair flights run.
  list.forEach((t, i) => {
    const next = list[i + 1];
    const nextY = next ? next.y : ROOM.pit;
    const rise = t.y - nextY;
    const isLedge = t.y === LEDGE_Y;
    b.add(mats.carpet, curvedSlab(x0, x1, zAt(t.near), zAt(t.far), t.y, base));

    // Intermediate half-steps in every aisle, plus nosings and lights.
    const steps = Math.max(1, Math.round(rise / 0.25));
    for (const [a, c] of stairsAndSides) {
      const isStair = STAIRS.some((s) => s[0] === a);
      const run = ROW_PITCH / Math.max(2, steps);
      for (let s = 1; s < steps; s++) {
        const y = t.y - (rise * s) / steps;
        const far = t.far - run * s;
        b.add(mats.carpet, curvedSlab(a, c, zAt(far + run), zAt(far), y, base));
      }
      for (let s = 0; s < steps; s++) {
        const y = t.y - (rise * s) / steps;
        const edge = t.far - run * s;
        // nosing strip
        b.add(mats.nosing, curvedSlab(a, c, zAt(edge + 0.07), zAt(edge - 0.015), y + 0.012, y - 0.045));
        if (!isStair) {
          for (let x = a + 0.3; x < c - 0.2; x += 0.55)
            leds.push(new THREE.Vector3(x, y - 0.065, edge + arc(x) - 0.022));
        }
      }
      if (isStair) {
        // Raised side trims with a run of blue dots, as seen looking down the flight.
        const from = t.far + run;
        for (const [x, inward] of [
          [a + 0.045, 1],
          [c - 0.045, -1],
        ]) {
          for (let s = 0; s < steps; s++) {
            const y = t.y - (rise * s) / steps;
            const zFar = t.far - run * s;
            const zNear = s === 0 ? from : zFar + run;
            b.add(mats.nosing, curvedSlab(x - 0.03, x + 0.03, zAt(zNear), zAt(zFar), y + 0.045, y - 0.01));
            for (let z = zFar + 0.1; z < zNear; z += 0.22)
              leds.push(new THREE.Vector3(x + inward * 0.036, y + 0.026, z + arc(x)));
          }
        }
      }
    }

    // A thin trim on the leading edge of each platform between the aisles.
    for (let s = 0; s < stairsAndSides.length - 1; s++) {
      const a = stairsAndSides[s][1];
      const c = stairsAndSides[s + 1][0];
      b.add(
        isLedge ? mats.carpet : mats.black,
        curvedSlab(a, c, zAt(t.far + 0.05), zAt(t.far - 0.012), t.y + 0.012, t.y - 0.05),
      );
      b.add(mats.riser, curvedSlab(a, c, zAt(t.far + 0.001), zAt(t.far - 0.008), t.y - 0.05, nextY));
    }
  });

  // Rear landing and pit floor below the screen.
  const top = LEDGE_Y + ROW_RISE * BACK_ROWS;
  const rearNear = 1.25 + ROW_PITCH * BACK_ROWS;
  b.add(mats.carpet, curvedSlab(x0, x1, () => ROOM.rear, zAt(rearNear), top, base));
  const lastFar = -1.18 - ROW_PITCH * FRONT_ROWS;
  b.add(mats.carpet, curvedSlab(x0, x1, zAt(lastFar), () => -22.5, ROOM.pit, base));

  // Ring emblem on the cross-aisle carpet.
  const ring = new THREE.RingGeometry(0.44, 0.53, 72);
  ring.rotateX(-Math.PI / 2);
  b.add(mats.logo, ring, new THREE.Matrix4().makeTranslation(0.36, frontY(0) + 0.016, -2.65));

  buildRails(b, mats);
  return leds;
}

function buildRails(b: Builder, mats: Materials) {
  const rail = (x: number, zFrom: number, zTo: number, h: number) => {
    const z0 = zFrom;
    const z1 = zTo;
    const p0 = new THREE.Vector3(x, floorAt(x, z0) + h, z0);
    const p1 = new THREE.Vector3(x, floorAt(x, z1) + h, z1);
    b.tube(mats.rail, p0, p1, 0.035);
    for (const t of [0.05, 0.5, 0.95]) {
      const p = p0.clone().lerp(p1, t);
      const wall = x < 10 ? ROOM.left : ROOM.right;
      b.tube(mats.metal, p, new THREE.Vector3(wall, p.y - 0.12, p.z), 0.018);
    }
  };
  // Raked wall rails in short flights on both side aisles.
  for (const x of [ROOM.left + 0.34, ROOM.right - 0.34]) {
    for (let z = 6; z > -13; z -= 3.75) rail(x, z + arc(x), z + arc(x) - 3.2, 1.0);
  }
}