/**
 * World units are metres. The origin is the eye of the default viewing position.
 * -z points toward the screen. The numbers below were solved from the reference view.
 */
export const REF = { w: 1917, h: 1186, f: 850, horizon: 522, yaw: -28 * (Math.PI / 180) };

export const SCREEN = {
  x0: -2.1,
  x1: 21.3,
  z: -19,
  curve: 1.25,
  bottom: -6.1,
  top: 8.9,
  droop: 1.22,
  crown: 0.24,
};
export const CENTER_X = (SCREEN.x0 + SCREEN.x1) / 2;

export const ROOM = {
  left: -4.6,
  right: 26,
  rear: 11.5,
  ceil: 9.25,
  pit: -7.7,
  splayL: { ax: -2.3, az: -19.15, bx: -4.6, bz: -15.5 },
  splayR: { ax: 21.5, az: -19.15, bx: 26, bz: -15 },
};

export const ROW_PITCH = 1.25;
export const ROW_RISE = 0.5;
/** Front-of-house tiers: a deeper drop off the cross aisle, then an even rake. */
export const frontY = (k: number) => (k === 0 ? -1.95 : -2.85 - 0.45 * (k - 1));
export const FRONT_ROWS = 10; // k = 0..9
export const BACK_ROWS = 6; // j = 1..6
export const LEDGE_Y = -1.45;
export const EYE = 1.45;

/** Rows are shallow arcs that wrap toward the screen. */
export const arc = (x: number) => -((x - CENTER_X) ** 2) / 110;

/** Floor height for a row-relative depth zr = z - arc(x). */
export function tierY(zr: number): number {
  if (zr > -1.18) {
    if (zr <= 1.25) return LEDGE_Y;
    const j = Math.min(BACK_ROWS, Math.ceil((zr - 1.25) / ROW_PITCH));
    return LEDGE_Y + ROW_RISE * j;
  }
  const k = Math.floor((-1.18 - zr) / ROW_PITCH);
  if (k >= FRONT_ROWS) return ROOM.pit;
  return frontY(k);
}

export const floorAt = (x: number, z: number) => tierY(z - arc(x));

/** Aisles with stairs: [x0, x1] */
export const STAIRS: [number, number][] = [
  [0.86, 1.84],
  [18.0, 19.2],
];
export const SIDE_AISLES: [number, number][] = [
  [ROOM.left, -2.25],
  [23.3, ROOM.right],
];

export interface SeatInfo {
  x: number;
  y: number;
  z: number;
  row: string;
  num: number;
  back: boolean;
  yaw: number;
}

export function buildSeatLayout(): SeatInfo[] {
  const seats: SeatInfo[] = [];
  const blocks: { start: number; count: number; id: number }[] = [
    { start: -1.7, count: 3, id: 0 },
    { start: 2.4, count: 16, id: 1 },
    { start: 19.75, count: 4, id: 2 },
  ];
  const rows: { zr: number; y: number; k: number }[] = [];
  for (let j = BACK_ROWS; j >= 1; j--)
    rows.push({ zr: 1.25 + ROW_PITCH * j - 0.35, y: LEDGE_Y + ROW_RISE * j, k: -j });
  for (let k = 0; k < FRONT_ROWS; k++)
    rows.push({ zr: -1.53 - ROW_PITCH * k, y: frontY(k), k });

  rows.forEach((r, ri) => {
    const letter = String.fromCharCode(65 + (rows.length - 1 - ri));
    let num = 1;
    for (const b of blocks) {
      for (let i = 0; i < b.count; i++) {
        const x = b.start + i * 1.0;
        // The reference keeps the space to the left of the first two tiers open.
        if (b.id === 0 && r.k >= 0 && r.k <= 2) continue;
        seats.push({
          x,
          y: r.y,
          z: r.zr + arc(x),
          row: letter,
          num: num++,
          back: r.k < 0,
          // tangent of the row arc
          yaw: Math.atan((x - CENTER_X) / 55),
        });
      }
    }
  });
  return seats;
}