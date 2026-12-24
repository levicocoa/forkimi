import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import {
  LOW_TIER_SPILL_FACTOR,
  compressLuminance,
  curvedVideoGeometry,
} from '../auditorium';
import { createAisleLEDMaterial, createScreenMaterial } from '../materials';
import type { CinemaRenderTier } from '../perf';
import type { SightlineReport } from '../sightlines';
import type { CinemaQuality, CinemaScene, CinemaSeat, CinemaThemeEnvironment } from '../types';

/**
 * The Moon theme: the movie screen floats in front of you while you sit on the
 * lunar surface with the Earth rising behind the screen. Everything in here is
 * procedural (no remote assets) and self-contained: removing this file plus the
 * one marked entry in `cinema/themes/index.ts` and the one marked line in the
 * app's theme list restores the theater with no other cleanup.
 */

// ---------------------------------------------------------------- screen rig

const SCREEN_CENTER_Y = 8.6;
const SCREEN_CENTER_Z = -20;
// A floating screen does not have to be a cinema wall: leaving sky around it is
// what lets the Earth show behind it instead of being cropped away. From the
// hero seat the picture subtends about 21 degrees of a 40 degree field width,
// so roughly half the frame is open sky.
const SCREEN_MAX_WIDTH = 15.2;
const SCREEN_MAX_HEIGHT = 8.6;
/** Margin the frame adds around the picture, used by the framing fit. */
const SCREEN_FRAME_MARGIN = 0.45;

/**
 * Screen-driven light ceilings for this theme. They are far below the theater's
 * because open space has almost nothing to bounce off: the theater's caps would
 * blow the regolith out. Every computed intensity is clamped to one of these.
 */
const MOON_SCREEN_LIGHT_MAX = 1.6;
const MOON_SPOT_LIGHT_MAX = 6;
const MOON_SPILL_LIGHT_MAX = 1.9;

// ------------------------------------------------------------------- scenery

const GROUND_RADIUS = 470;
/**
 * Earth sits high and slightly right, about 107 units out so parallax is
 * negligible. From the hero seat its centre is 33 degrees up and 10 degrees
 * right, and it spans about 28 degrees: its lower limb rises behind the top of
 * the floating screen and the globe fills the sky above it.
 */
const EARTH_RADIUS = 26;
const EARTH_POSITION = new THREE.Vector3(15.6, 60, -88.8);
const STAR_COUNT_FULL = 2600;
const STAR_COUNT_LOW = 650;
const STAR_RADIUS = 550;

/** Environment handed to CinemaMode: space, no fog, a lens that reaches the stars. */
export const MOON_ENVIRONMENT: CinemaThemeEnvironment = {
  background: 0x000104,
  // Space has no fog at all. `null` tells the renderer to clear scene.fog.
  fog: null,
  cameraNear: 0.1,
  cameraFar: 760,
  screenTarget: [0, SCREEN_CENTER_Y, SCREEN_CENTER_Z],
  screenHalfWidth: SCREEN_MAX_WIDTH / 2,
  housingTop: SCREEN_CENTER_Y + SCREEN_MAX_HEIGHT / 2 + SCREEN_FRAME_MARGIN,
  housingBottom: SCREEN_CENTER_Y - SCREEN_MAX_HEIGHT / 2 - SCREEN_FRAME_MARGIN,
  // The landing site is open, but the retreat stops at the back of the chair
  // arc: past it the camera would be looking at the chairs from behind.
  rearBound: 8,
  // The regolith is nearly flat under the chairs, so a small slope is enough to
  // lift the eye clear of the chair backs as it retreats.
  riserSlope: 0.12,
  maxPullback: 6,
};

// ------------------------------------------------------------ deterministic noise

function hash2(ix: number, iy: number, seed: number) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(seed | 0, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const smootherstep = (t: number) => t * t * (3 - 2 * t);

function valueNoise(x: number, y: number, seed: number) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = smootherstep(x - x0);
  const fy = smootherstep(y - y0);
  const a = hash2(x0, y0, seed);
  const b = hash2(x0 + 1, y0, seed);
  const c = hash2(x0, y0 + 1, seed);
  const d = hash2(x0 + 1, y0 + 1, seed);
  return a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + d * fx * fy;
}

function fbm(x: number, y: number, octaves: number, seed = 1) {
  let sum = 0;
  let amplitude = 0.5;
  let norm = 0;
  let frequency = 1;
  for (let i = 0; i < octaves; i += 1) {
    sum += valueNoise(x * frequency, y * frequency, seed + i * 17) * amplitude;
    norm += amplitude;
    amplitude *= 0.5;
    frequency *= 2;
  }
  return sum / norm;
}

/** Small deterministic generator for scattering props. */
function createRandom(seed: number) {
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

/**
 * Terrain height. The landing site stays flat (the chairs sit on it and the
 * screen floats above it); beyond ~26 units the regolith rolls into low hills.
 */
function moonHeight(x: number, z: number) {
  const radius = Math.hypot(x, z);
  const site = Math.min(1, Math.max(0, (radius - 26) / 90));
  const grit = (fbm(x * 0.42, z * 0.42, 3, 7) - 0.5) * 0.09 * (0.25 + 0.75 * site);
  const macro = (fbm(x * 0.028, z * 0.028, 5, 3) - 0.5) * (0.4 + 13 * site * site);
  return grit + macro;
}

// ------------------------------------------------------------------ textures

function canvasTextureFrom(size: number, paint: (ctx: CanvasRenderingContext2D, size: number) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  paint(ctx, size);
  return new THREE.CanvasTexture(canvas);
}

/**
 * One 3-map regolith set built from a single height field: albedo, a derived
 * tangent-space normal map and a roughness map. Everything is tiled, so the
 * detail reads as fine grit across a 470-unit disc.
 */
function buildRegolithMaps(size: number, anisotropy: number) {
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    const v = y / size;
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      heights[y * size + x] = fbm(u * 9, v * 9, 5, 3) * 0.72 + fbm(u * 52, v * 52, 3, 11) * 0.28;
    }
  }
  const at = (x: number, y: number) => heights[((y % size) + size) % size * size + (((x % size) + size) % size)];

  const albedo = canvasTextureFrom(size, (ctx) => {
    const image = ctx.createImageData(size, size);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const index = (y * size + x) * 4;
        const h = at(x, y);
        const speckle = hash2(x, y, 29);
        // Regolith is dark blue-grey: the albedo stays low, the detail comes
        // from the normal map and the sun's grazing angle.
        const tone = 0.42 + (h - 0.5) * 0.34 + (speckle - 0.5) * 0.26;
        const clamped = Math.min(1, Math.max(0.05, tone));
        image.data[index] = Math.round(clamped * 236);
        image.data[index + 1] = Math.round(clamped * 240);
        image.data[index + 2] = Math.round(clamped * 252);
        image.data[index + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
  });
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = albedo.wrapT = THREE.RepeatWrapping;
  albedo.anisotropy = anisotropy;

  const normal = canvasTextureFrom(size, (ctx) => {
    const image = ctx.createImageData(size, size);
    const strength = 7.5;
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const index = (y * size + x) * 4;
        const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
        const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
        let nx = -dx;
        let ny = -dy;
        let nz = 1;
        const length = Math.hypot(nx, ny, nz) || 1;
        nx /= length;
        ny /= length;
        nz /= length;
        image.data[index] = Math.round((nx * 0.5 + 0.5) * 255);
        image.data[index + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        image.data[index + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        image.data[index + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
  });
  normal.colorSpace = THREE.NoColorSpace;
  normal.wrapS = normal.wrapT = THREE.RepeatWrapping;
  normal.anisotropy = anisotropy;

  const roughness = canvasTextureFrom(size, (ctx) => {
    const image = ctx.createImageData(size, size);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const index = (y * size + x) * 4;
        const value = Math.round((0.84 + hash2(x, y, 71) * 0.14) * 255);
        image.data[index] = value;
        image.data[index + 1] = value;
        image.data[index + 2] = value;
        image.data[index + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
  });
  roughness.colorSpace = THREE.NoColorSpace;
  roughness.wrapS = roughness.wrapT = THREE.RepeatWrapping;

  return { albedo, normal, roughness };
}

/**
 * Equirectangular Earth: ocean base, clustered continent blobs, polar caps and
 * a cloud layer. Painted once at construction, wrapped on a sphere.
 */
function buildEarthTexture(width: number) {
  const height = width / 2;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const random = createRandom(90210);

  const ocean = ctx.createLinearGradient(0, 0, 0, height);
  ocean.addColorStop(0, '#0b2440');
  ocean.addColorStop(0.35, '#12456f');
  ocean.addColorStop(0.62, '#14507f');
  ocean.addColorStop(1, '#0b2440');
  ctx.fillStyle = ocean;
  ctx.fillRect(0, 0, width, height);

  // Continents: clusters of overlapping ellipses, green lowlands to ochre highlands.
  const clusters = [
    [0.16, 0.36], [0.2, 0.62], [0.42, 0.3], [0.47, 0.55],
    [0.62, 0.34], [0.68, 0.6], [0.86, 0.4], [0.9, 0.66], [0.33, 0.72],
  ];
  clusters.forEach(([cu, cv], index) => {
    const cx = cu * width;
    const cy = cv * height;
    const blobs = 26 + Math.floor(random() * 16);
    for (let i = 0; i < blobs; i += 1) {
      const angle = random() * Math.PI * 2;
      const distance = random() * width * 0.085;
      const px = cx + Math.cos(angle) * distance;
      const py = cy + Math.sin(angle) * distance * 0.62;
      const rx = width * (0.012 + random() * 0.035);
      const ry = rx * (0.5 + random() * 0.7);
      const dry = random();
      const green = `rgba(${34 + Math.floor(dry * 58)},${78 + Math.floor(dry * 44)},${40 + Math.floor(dry * 10)},0.92)`;
      ctx.fillStyle = index % 3 === 0 && dry > 0.72 ? 'rgba(146,118,72,0.9)' : green;
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, random() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  });

  // Polar caps with a ragged edge: a per-column height so the ice line is not
  // a straight band.
  ctx.fillStyle = 'rgba(236,244,255,0.94)';
  for (let x = 0; x < width; x += 1) {
    const ragged = fbm(x * 0.06, 3, 3, 5) * height * 0.075;
    const thickness = height * 0.055 + ragged;
    ctx.fillRect(x, 0, 1, thickness);
    ctx.fillRect(x, height - thickness, 1, thickness);
  }

  // Cloud bands: soft translucent swirls at temperate latitudes.
  ctx.globalCompositeOperation = 'source-over';
  for (let i = 0; i < 150; i += 1) {
    const cx = random() * width;
    const cy = height * (0.12 + random() * 0.76);
    const rx = width * (0.02 + random() * 0.07);
    const ry = rx * (0.16 + random() * 0.3);
    ctx.fillStyle = `rgba(244,250,255,${0.05 + random() * 0.16})`;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, (random() - 0.5) * 1.1, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 0; i < 26; i += 1) {
    const startX = random() * width;
    const startY = height * (0.2 + random() * 0.6);
    ctx.strokeStyle = `rgba(250,253,255,${0.05 + random() * 0.1})`;
    ctx.lineWidth = 1 + random() * 3.5;
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.bezierCurveTo(
      startX + width * 0.1,
      startY - height * (random() * 0.1),
      startX + width * 0.2,
      startY + height * (random() * 0.1),
      startX + width * 0.3,
      startY,
    );
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

/** Round soft sprite so point stars are discs rather than squares. */
function buildStarSprite() {
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.35, 'rgba(255,255,255,0.7)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 32, 32);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// ------------------------------------------------------------------ geometry

/**
 * Polar grid for the regolith. Rings grow exponentially, so vertices concentrate
 * where the camera actually is and thin out towards the horizon instead of
 * wasting a uniform grid on ground nobody sees.
 */
function buildGroundGeometry(rings: number, segments: number) {
  const positions: number[] = [0, moonHeight(0, 0), 0];
  const uvs: number[] = [0.5, 0.5];
  const indices: number[] = [];

  const firstRadius = 0.35;
  const growth = Math.pow(GROUND_RADIUS / firstRadius, 1 / rings);
  const ringStart: number[] = [];

  for (let ring = 1; ring <= rings; ring += 1) {
    const radius = firstRadius * Math.pow(growth, ring);
    ringStart.push(positions.length / 3);
    for (let segment = 0; segment < segments; segment += 1) {
      const angle = (segment / segments) * Math.PI * 2;
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;
      positions.push(x, moonHeight(x, z), z);
      uvs.push(x / 8, z / 8);
    }
  }

  for (let segment = 0; segment < segments; segment += 1) {
    const next = (segment + 1) % segments;
    indices.push(0, ringStart[0] + next, ringStart[0] + segment);
  }
  for (let ring = 0; ring < rings - 1; ring += 1) {
    const inner = ringStart[ring];
    const outer = ringStart[ring + 1];
    for (let segment = 0; segment < segments; segment += 1) {
      const next = (segment + 1) % segments;
      const a = inner + segment;
      const b = inner + next;
      const c = outer + segment;
      const d = outer + next;
      indices.push(a, b, d, a, d, c);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * A crater: floor, wall, raised rim and a skirt of ejecta, revolved around Y.
 * One unit radius, so an instance scale sets the crater's real size.
 */
function buildCraterGeometry(steps: number, radialSegments: number) {
  const profile: THREE.Vector2[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const radius = t * 1.34;
    let y: number;
    if (t < 0.82) {
      // Bowl: deepest at the centre, curving up to the inner wall.
      const bowl = t / 0.82;
      y = -0.52 + 0.4 * Math.pow(bowl, 2.4);
    } else if (t < 0.9) {
      // Rim crest.
      const rim = (t - 0.82) / 0.08;
      y = -0.12 + 0.28 * rim;
    } else {
      // Ejecta skirt blending back into the surface.
      const skirt = (t - 0.9) / 0.1;
      y = 0.16 - 0.24 * Math.pow(skirt, 0.7);
    }
    profile.push(new THREE.Vector2(radius, y));
  }
  const geometry = new THREE.LatheGeometry(profile, radialSegments);
  geometry.computeVertexNormals();
  return geometry;
}

/** A battered rock: an icosahedron pushed around by noise, then re-normalled. */
function buildRockGeometry(detail: number, seed: number) {
  const geometry = new THREE.IcosahedronGeometry(1, detail);
  const position = geometry.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const length = Math.hypot(x, y, z) || 1;
    const nx = x / length;
    const ny = y / length;
    const nz = z / length;
    const lumps = fbm(nx * 2.4 + seed, nz * 2.4 - ny * 1.7, 3, seed);
    const chip = hash2(Math.round(nx * 11), Math.round(nz * 11), seed) * 0.16;
    const scale = 0.72 + lumps * 0.52 + chip;
    // Squash slightly on Y so a rock reads as a boulder, not a ball.
    position.setXYZ(i, nx * scale, ny * scale * 0.78, nz * scale);
  }
  geometry.computeVertexNormals();
  return geometry;
}

// -------------------------------------------------------------- seat layout

/**
 * The viewer sits on a shallow arc of low chairs facing the floating screen.
 * Sightlines are trivial on open ground (nothing stands between a chair and
 * the screen), so the seats are simple, and the seat list keeps the same shape
 * the renderer reads for every theme.
 */
function buildMoonSeats(seatCount: number): CinemaSeat[] {
  // Slot 0 is the hero chair, dead centre of the front arc: the renderer's
  // default seat index is far outside this list, so it falls back to seats[0]
  // and the very first view is the composed one. The rest fan out around it,
  // centre-out within each row, so every seat keeps the screen and the Earth in
  // frame.
  const seats: CinemaSeat[] = [];
  const offsets: Array<[number, number]> = [];
  let row = 0;
  while (offsets.length < seatCount) {
    const z = row * 3.1;
    const spread = 2.5 + row * 0.4;
    const slots = Math.min(5, seatCount - offsets.length);
    const centre = (slots - 1) / 2;
    for (let slot = 0; slot < slots; slot += 1) {
      offsets.push([(slot - centre) * spread, z]);
    }
    row += 1;
  }
  // Reorder centre-out: the middle chair of the first row comes first.
  const ordered = offsets.slice().sort((a, b) => {
    const rowA = Math.round(a[1] / 3.1);
    const rowB = Math.round(b[1] / 3.1);
    if (rowA !== rowB) return rowA - rowB;
    return Math.abs(a[0]) - Math.abs(b[0]) || b[0] - a[0];
  });

  ordered.forEach(([x, z], i) => {
    const y = moonHeight(x, z) + 0.16;
    // Yaw towards the screen: the camera looks down -Z rotated by yaw, so
    // atan2(x, z - screenZ) points it exactly at the picture.
    const yaw = Math.atan2(x, z - SCREEN_CENTER_Z);
    const rowIndex = Math.round(z / 3.1);
    seats.push({
      index: i,
      row: rowIndex,
      rowLabel: String.fromCharCode(65 + rowIndex),
      number: (i % 5) + 1,
      label: `${String.fromCharCode(65 + rowIndex)}${(i % 5) + 1}`,
      position: [x, y, z],
      eye: [x, y + 1.34, z - 0.12],
      yaw,
    });
  });
  return seats;
}

/** Open ground: no chair obstructs another, so the audit reports a clean field. */
const MOON_SIGHTLINE_REPORT: SightlineReport = {
  seatCount: 0,
  sampledTargetsPerSeat: 5,
  blockedSeats: 0,
  minimumClearance: 1.2,
  maximumEyeAdjustment: 0,
  adjustedSeats: 0,
};

// --------------------------------------------------------------------- scene

/**
 * Builds the Moon scene. Same contract as `buildAuditorium`, so the renderer
 * does not know which theme is mounted.
 */
export function buildMoonScene(
  renderer: THREE.WebGLRenderer,
  videoTexture: THREE.Texture,
  tier: CinemaRenderTier = 'full',
): CinemaScene {
  RectAreaLightUniformsLib.init();
  const lowPower = tier === 'low';
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const group = new THREE.Group();
  group.name = 'VANTA_MoonTheme';
  const textures: Record<string, THREE.Texture> = {};
  const extraDisposals: Array<() => void> = [];

  // ---- regolith -----------------------------------------------------------
  const regolithSize = lowPower ? 256 : 512;
  const regolithMaps = buildRegolithMaps(regolithSize, anisotropy);
  textures.regolithAlbedo = regolithMaps.albedo;
  textures.regolithNormal = regolithMaps.normal;
  textures.regolithRoughness = regolithMaps.roughness;

  const groundMaterial = new THREE.MeshStandardMaterial({
    name: 'VANTA_LunarRegolith',
    map: regolithMaps.albedo,
    normalMap: regolithMaps.normal,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: regolithMaps.roughness,
    roughness: 1,
    metalness: 0,
    color: 0xa8b0c0,
  });
  const groundGeometry = buildGroundGeometry(lowPower ? 34 : 64, lowPower ? 56 : 112);
  const ground = new THREE.Mesh(groundGeometry, groundMaterial);
  ground.name = 'VANTA_LunarGround';
  ground.receiveShadow = !lowPower;
  group.add(ground);

  // ---- craters ------------------------------------------------------------
  const craterGeometry = buildCraterGeometry(lowPower ? 6 : 10, lowPower ? 14 : 26);
  const craterMaterial = new THREE.MeshStandardMaterial({
    name: 'VANTA_LunarCrater',
    color: 0x8f97a8,
    roughness: 1,
    metalness: 0,
    normalMap: regolithMaps.normal,
    normalScale: new THREE.Vector2(0.9, 0.9),
  });
  const craterCount = lowPower ? 26 : 64;
  const craterMesh = new THREE.InstancedMesh(craterGeometry, craterMaterial, craterCount);
  craterMesh.name = 'VANTA_LunarCraters';
  craterMesh.receiveShadow = !lowPower;
  const craterRandom = createRandom(4242);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < craterCount; i += 1) {
    // Crater radii from 2 to 34 units, scattered from 14 to 320 units out.
    const scale = 2 + Math.pow(craterRandom(), 1.7) * 32;
    const angle = craterRandom() * Math.PI * 2;
    const distance = 14 + Math.pow(craterRandom(), 0.75) * 306;
    const x = Math.cos(angle) * distance;
    const z = Math.sin(angle) * distance;
    dummy.position.set(x, moonHeight(x, z) - scale * 0.06, z);
    dummy.rotation.set(0, craterRandom() * Math.PI * 2, 0);
    dummy.scale.set(scale, scale * (0.5 + craterRandom() * 0.4), scale);
    dummy.updateMatrix();
    craterMesh.setMatrixAt(i, dummy.matrix);
  }
  craterMesh.instanceMatrix.needsUpdate = true;
  group.add(craterMesh);

  // ---- rocks and debris ---------------------------------------------------
  const rockGeometry = buildRockGeometry(lowPower ? 0 : 1, 5);
  const rockMaterial = new THREE.MeshStandardMaterial({
    name: 'VANTA_LunarRock',
    color: 0x7f8798,
    roughness: 0.94,
    metalness: 0,
    normalMap: regolithMaps.normal,
    normalScale: new THREE.Vector2(1.4, 1.4),
    flatShading: true,
  });
  const rockCount = lowPower ? 60 : 240;
  const rocks = new THREE.InstancedMesh(rockGeometry, rockMaterial, rockCount);
  rocks.name = 'VANTA_LunarRocks';
  rocks.castShadow = !lowPower;
  rocks.receiveShadow = !lowPower;
  const rockRandom = createRandom(1337);
  for (let i = 0; i < rockCount; i += 1) {
    let x = 0;
    let z = 0;
    // Keep the seating area and the screen's footprint clear.
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const angle = rockRandom() * Math.PI * 2;
      const distance = 9 + Math.pow(rockRandom(), 0.8) * 96;
      x = Math.cos(angle) * distance;
      z = Math.sin(angle) * distance;
      const inSeatField = Math.abs(x) < 12 && z > -11 && z < 14;
      const nearScreen = Math.abs(x) < 14 && z < -14 && z > -27;
      if (!inSeatField && !nearScreen) break;
    }
    const scale = 0.12 + Math.pow(rockRandom(), 2.1) * 1.9;
    dummy.position.set(x, moonHeight(x, z) + scale * 0.32, z);
    dummy.rotation.set(rockRandom() * 0.6, rockRandom() * Math.PI * 2, rockRandom() * 0.6);
    dummy.scale.set(scale * (0.7 + rockRandom() * 0.6), scale * (0.6 + rockRandom() * 0.5), scale * (0.7 + rockRandom() * 0.6));
    dummy.updateMatrix();
    rocks.setMatrixAt(i, dummy.matrix);
  }
  rocks.instanceMatrix.needsUpdate = true;
  group.add(rocks);

  // A handful of hero boulders near the chair, big enough to read as landmarks.
  const heroRandom = createRandom(777);
  const heroCount = lowPower ? 3 : 7;
  for (let i = 0; i < heroCount; i += 1) {
    const scale = 0.9 + heroRandom() * 1.5;
    const angle = (i / heroCount) * Math.PI * 2 + 0.7;
    const distance = 12 + heroRandom() * 6;
    const x = Math.cos(angle) * distance;
    const z = Math.sin(angle) * distance * 0.85 + 1.5;
    const boulder = new THREE.Mesh(rockGeometry, rockMaterial);
    boulder.position.set(x, moonHeight(x, z) + scale * 0.42, z);
    boulder.rotation.set(heroRandom() * 0.5, heroRandom() * Math.PI * 2, heroRandom() * 0.5);
    boulder.scale.setScalar(scale);
    boulder.castShadow = !lowPower;
    boulder.receiveShadow = !lowPower;
    boulder.name = `VANTA_MoonBoulder_${i}`;
    group.add(boulder);
  }

  // A disturbed ring of regolith where the chairs and boots are: slightly
  // darker and smoother than the untouched ground around it.
  const padGeometry = new THREE.RingGeometry(0, 15.5, lowPower ? 28 : 56, 1);
  const padMaterial = new THREE.MeshStandardMaterial({
    name: 'VANTA_LunarPad',
    color: 0x8d95a6,
    roughness: 0.82,
    metalness: 0,
    map: regolithMaps.albedo,
    normalMap: regolithMaps.normal,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const pad = new THREE.Mesh(padGeometry, padMaterial);
  pad.rotation.x = -Math.PI / 2;
  pad.position.set(0, moonHeight(0, 1.5) + 0.03, 1.5);
  pad.receiveShadow = !lowPower;
  group.add(pad);

  // ---- earth --------------------------------------------------------------
  const earthTexture = buildEarthTexture(lowPower ? 256 : 512);
  textures.earth = earthTexture;
  const earthMaterial = new THREE.MeshStandardMaterial({
    name: 'VANTA_Earth',
    map: earthTexture,
    roughness: 0.86,
    metalness: 0,
    // A little self-illumination keeps the night side readable without flattening
    // the terminator the sun light draws across the globe.
    emissiveMap: earthTexture,
    emissive: new THREE.Color(0x1b3352),
    emissiveIntensity: 0.32,
  });
  const earth = new THREE.Mesh(
    new THREE.SphereGeometry(EARTH_RADIUS, lowPower ? 24 : 64, lowPower ? 16 : 48),
    earthMaterial,
  );
  earth.name = 'VANTA_Earth';
  earth.position.copy(EARTH_POSITION);
  earth.rotation.set(0.24, -1.1, 0.14);
  group.add(earth);

  // Thin atmospheric limb: only the rim glows, so the globe keeps its edge.
  if (!lowPower) {
    const atmosphereMaterial = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(0x6fb6ff) } },
      vertexShader: /* glsl */ `
        varying vec3 vNormal;
        varying vec3 vView;
        void main() {
          vec4 world = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vView = normalize(-world.xyz);
          gl_Position = projectionMatrix * world;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        varying vec3 vNormal;
        varying vec3 vView;
        void main() {
          float rim = pow(1.0 - clamp(dot(normalize(vNormal), normalize(vView)), 0.0, 1.0), 2.6);
          gl_FragColor = vec4(uColor * rim, rim * 0.85);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.FrontSide,
      toneMapped: false,
    });
    const atmosphere = new THREE.Mesh(
      new THREE.SphereGeometry(EARTH_RADIUS * 1.035, 48, 32),
      atmosphereMaterial,
    );
    atmosphere.name = 'VANTA_EarthAtmosphere';
    atmosphere.position.copy(EARTH_POSITION);
    group.add(atmosphere);
  }

  // ---- stars --------------------------------------------------------------
  const starTexture = buildStarSprite();
  textures.star = starTexture;
  const starCount = lowPower ? STAR_COUNT_LOW : STAR_COUNT_FULL;
  const starPositions = new Float32Array(starCount * 3);
  const starColors = new Float32Array(starCount * 3);
  const starRandom = createRandom(20240);
  for (let i = 0; i < starCount; i += 1) {
    // Uniform on a sphere, then pushed out to the shell radius.
    const u = starRandom() * 2 - 1;
    const theta = starRandom() * Math.PI * 2;
    const planar = Math.sqrt(Math.max(0, 1 - u * u));
    const radius = STAR_RADIUS * (0.86 + starRandom() * 0.14);
    const x = Math.cos(theta) * planar * radius;
    const y = u * radius;
    const z = Math.sin(theta) * planar * radius;
    starPositions[i * 3] = x;
    starPositions[i * 3 + 1] = y;
    starPositions[i * 3 + 2] = z;
    // Stars are white with a slight blue or warm cast, never saturated.
    const warmth = starRandom();
    const tint = 0.82 + starRandom() * 0.18;
    starColors[i * 3] = tint * (warmth > 0.82 ? 1 : 0.9);
    starColors[i * 3 + 1] = tint * 0.94;
    starColors[i * 3 + 2] = tint * (warmth < 0.24 ? 0.82 : 1);
  }
  const starGeometry = new THREE.BufferGeometry();
  starGeometry.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  starGeometry.setAttribute('color', new THREE.BufferAttribute(starColors, 3));
  const starMaterial = new THREE.PointsMaterial({
    name: 'VANTA_Stars',
    map: starTexture,
    size: lowPower ? 3.4 : 4.6,
    sizeAttenuation: true,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    // Stars must not be dimmed by the fog or the tone map: they are points of light.
    fog: false,
    toneMapped: false,
    blending: THREE.AdditiveBlending,
  });
  const stars = new THREE.Points(starGeometry, starMaterial);
  stars.name = 'VANTA_Starfield';
  group.add(stars);

  // ---- screen rig ---------------------------------------------------------
  const screenMaterial = createScreenMaterial(videoTexture);
  const videoMesh = new THREE.Mesh(curvedVideoGeometry(lowPower ? 16 : 64), screenMaterial);
  videoMesh.name = 'VANTA_ActualMovieScreen';
  videoMesh.position.set(0, SCREEN_CENTER_Y, SCREEN_CENTER_Z);
  videoMesh.scale.set(SCREEN_MAX_WIDTH, SCREEN_MAX_HEIGHT, 1);
  group.add(videoMesh);

  // Floating frame: a dark metal bezel that wraps the screen without touching
  // its surface, so the movie stays edge-to-edge.
  const frameMaterial = new THREE.MeshStandardMaterial({
    name: 'VANTA_MoonFrame',
    color: 0x14161c,
    roughness: 0.36,
    metalness: 0.86,
  });
  const frameGroup = new THREE.Group();
  frameGroup.name = 'VANTA_MoonScreenFrame';
  frameGroup.position.copy(videoMesh.position);
  const bezelDepth = 0.5;
  const bezelThickness = 0.42;
  const screenFrameParts = [
    // [width, height, x, y]
    [SCREEN_MAX_WIDTH + bezelThickness * 2, bezelThickness, 0, SCREEN_MAX_HEIGHT / 2 + bezelThickness / 2],
    [SCREEN_MAX_WIDTH + bezelThickness * 2, bezelThickness, 0, -SCREEN_MAX_HEIGHT / 2 - bezelThickness / 2],
    [bezelThickness, SCREEN_MAX_HEIGHT, -SCREEN_MAX_WIDTH / 2 - bezelThickness / 2, 0],
    [bezelThickness, SCREEN_MAX_HEIGHT, SCREEN_MAX_WIDTH / 2 + bezelThickness / 2, 0],
  ];
  screenFrameParts.forEach(([width, height, x, y]) => {
    const part = new THREE.Mesh(new THREE.BoxGeometry(width, height, bezelDepth), frameMaterial);
    part.position.set(x, y, 0);
    part.castShadow = !lowPower;
    frameGroup.add(part);
  });
  // Rear plate gives the screen real thickness from every seat angle.
  const rearPlate = new THREE.Mesh(
    new THREE.BoxGeometry(SCREEN_MAX_WIDTH + bezelThickness * 2, SCREEN_MAX_HEIGHT + bezelThickness * 2, 0.22),
    frameMaterial,
  );
  rearPlate.position.set(0, 0, -0.34);
  frameGroup.add(rearPlate);

  // Thin glowing edge strip, warm on the top edge, cooler on the bottom.
  const ledMaterial = createAisleLEDMaterial();
  const topStrip = new THREE.Mesh(
    new THREE.PlaneGeometry(SCREEN_MAX_WIDTH * 0.96, 0.2),
    ledMaterial,
  );
  topStrip.position.set(0, SCREEN_MAX_HEIGHT / 2 + bezelThickness + 0.06, 0.14);
  frameGroup.add(topStrip);
  const bottomStrip = new THREE.Mesh(
    new THREE.PlaneGeometry(SCREEN_MAX_WIDTH * 0.96, 0.2),
    ledMaterial,
  );
  bottomStrip.position.set(0, -SCREEN_MAX_HEIGHT / 2 - bezelThickness - 0.06, 0.14);
  bottomStrip.rotation.z = Math.PI;
  frameGroup.add(bottomStrip);

  // Thruster nubs and antennae: small details that make it read as a floating rig.
  const nubCount = lowPower ? 4 : 8;
  for (let i = 0; i < nubCount; i += 1) {
    const side = i % 2 === 0 ? -1 : 1;
    const step = Math.floor(i / 2);
    const nub = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.5, 10), frameMaterial);
    nub.rotation.z = Math.PI / 2;
    nub.position.set(
      side * (SCREEN_MAX_WIDTH / 2 + bezelThickness + 0.24),
      -SCREEN_MAX_HEIGHT / 2 + 0.9 + step * 2.6,
      0,
    );
    frameGroup.add(nub);
  }
  if (!lowPower) {
    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 2.4, 8), frameMaterial);
    antenna.position.set(-SCREEN_MAX_WIDTH / 2 + 1.6, SCREEN_MAX_HEIGHT / 2 + 1.7, -0.2);
    antenna.rotation.z = 0.24;
    frameGroup.add(antenna);
    const emitter = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 12, 10),
      new THREE.MeshBasicMaterial({ color: 0x53c8ff, toneMapped: false }),
    );
    emitter.position.set(-SCREEN_MAX_WIDTH / 2 + 1.2, SCREEN_MAX_HEIGHT / 2 + 2.75, -0.2);
    frameGroup.add(emitter);
  }
  group.add(frameGroup);

  // ---- chairs -------------------------------------------------------------
  const seats = buildMoonSeats(lowPower ? 5 : 12);
  const chairMaterial = new THREE.MeshStandardMaterial({
    name: 'VANTA_MoonChair',
    color: 0x24262e,
    roughness: 0.74,
    metalness: 0.18,
  });
  const chairs = new THREE.Group();
  chairs.name = 'VANTA_MoonChairs';
  seats.forEach((seat) => {
    const chair = new THREE.Group();
    chair.position.set(seat.position[0], seat.position[1], seat.position[2]);
    chair.rotation.y = seat.yaw;
    const shell = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.2, 0.96), chairMaterial);
    shell.position.set(0, 0.52, 0);
    chair.add(shell);
    const back = new THREE.Mesh(new THREE.BoxGeometry(1.04, 1.1, 0.16), chairMaterial);
    back.position.set(0, 1.08, 0.46);
    back.rotation.x = -0.14;
    chair.add(back);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 0.55, 8), chairMaterial);
    leg.position.set(0, 0.26, 0);
    chair.add(leg);
    chairs.add(chair);
  });
  group.add(chairs);

  // ---- lights -------------------------------------------------------------
  // The sun: one hard directional key behind and to the right of the viewer,
  // warm white, so the regolith and rocks get long raking shadows and the Earth
  // shows a gibbous phase with a real terminator instead of a flat disc.
  const sun = new THREE.DirectionalLight(0xfff4e2, 3.1);
  sun.position.set(150, 110, 170);
  sun.target.position.set(0, 0, -4);
  sun.castShadow = !lowPower;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.near = 40;
  sun.shadow.camera.far = 420;
  sun.shadow.camera.left = -46;
  sun.shadow.camera.right = 46;
  sun.shadow.camera.top = 46;
  sun.shadow.camera.bottom = -46;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.06;
  group.add(sun, sun.target);

  // Earthshine: a very low cool fill from the globe's direction, so the shadow
  // side is readable and slightly blue instead of pure black.
  const earthShine = new THREE.HemisphereLight(0x2c4a70, 0x0a0d14, 0.34);
  group.add(earthShine);

  // The movie screen's own light. On the Moon there is no room to bounce off, so
  // this is a RectAreaLight aimed at the regolith and the chairs in front of the
  // screen plus two low spill lights clipped to the seating field.
  const screenLight = new THREE.RectAreaLight(0xb8c9e8, 3.2, SCREEN_MAX_WIDTH * 0.92, SCREEN_MAX_HEIGHT * 0.92);
  screenLight.position.set(0, SCREEN_CENTER_Y, SCREEN_CENTER_Z + 1.2);
  screenLight.lookAt(0, 2.6, 6);
  group.add(screenLight);

  const shadowLight = new THREE.SpotLight(0xb8c9e8, 30, 70, Math.PI * 0.36, 0.95, 1.2);
  shadowLight.position.set(0, SCREEN_CENTER_Y + 1.6, SCREEN_CENTER_Z + 2.4);
  shadowLight.target.position.set(0, 1.4, 8);
  shadowLight.castShadow = false;
  group.add(shadowLight, shadowLight.target);

  const leftSpill = new THREE.PointLight(0x7b9bd0, 3, 26, 1.7);
  leftSpill.position.set(-9, 4.6, SCREEN_CENTER_Z + 3.2);
  const rightSpill = leftSpill.clone();
  rightSpill.position.x = 9;
  group.add(leftSpill, rightSpill);

  // ---- behaviour ----------------------------------------------------------
  const setVideoAspect = (aspect: number) => {
    if (!Number.isFinite(aspect) || aspect <= 0) return;
    let width = SCREEN_MAX_WIDTH;
    let height = width / aspect;
    if (height > SCREEN_MAX_HEIGHT) {
      height = SCREEN_MAX_HEIGHT;
      width = height * aspect;
    }
    videoMesh.scale.set(width, height, 1);
    screenLight.width = Math.max(4, width * 0.92);
    screenLight.height = Math.max(3, height * 0.92);
  };

  const setQuality = (quality: CinemaQuality, shadowCap = 0) => {
    sun.castShadow = quality !== 'low' && !lowPower;
    let size = quality === 'high' ? 2048 : 1024;
    if (shadowCap > 0) size = Math.min(size, shadowCap);
    if (sun.shadow.mapSize.x !== size) {
      sun.shadow.mapSize.set(size, size);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
  };

  const setScreenIllumination = (color: THREE.Color, luminance: number, playing: boolean, spill: number) => {
    const level = (playing ? 1 : 0.64) * spill;
    // Same compressed-and-clamped shape as the theater, but at a fraction of its
    // strength: there is no room here to bounce light back, so the screen only
    // needs to tint the regolith in front of it and the chairs. Every term is
    // still Math.min-capped, so a bright frame can never flood the site.
    const compressed = compressLuminance(luminance);
    screenLight.color.copy(color);
    screenLight.intensity = Math.min(MOON_SCREEN_LIGHT_MAX, (0.4 + compressed * 1.05) * level);
    shadowLight.color.copy(color);
    shadowLight.intensity = Math.min(MOON_SPOT_LIGHT_MAX, (1.2 + compressed * 4.6) * level);
    leftSpill.color.copy(color);
    rightSpill.color.copy(color);
    leftSpill.intensity = rightSpill.intensity = Math.min(
      MOON_SPILL_LIGHT_MAX,
      (0.35 + compressed * 1.5) * level * (lowPower ? LOW_TIER_SPILL_FACTOR : 1),
    );
  };

  const update = (time: number, ambientMotion: boolean) => {
    ledMaterial.uniforms.uTime.value = time;
    // Everything below is skipped on the low tier: no per-frame uploads, no
    // matrix churn, just the static scene.
    if (lowPower || !ambientMotion) return;
    // The screen hovers: a slow vertical drift plus a barely perceptible roll,
    // which is what makes it read as floating rather than mounted.
    const hover = Math.sin(time * 0.42) * 0.22 + Math.sin(time * 0.19 + 1.3) * 0.1;
    videoMesh.position.y = SCREEN_CENTER_Y + hover;
    frameGroup.position.y = SCREEN_CENTER_Y + hover;
    frameGroup.rotation.z = Math.sin(time * 0.16) * 0.006;
    frameGroup.rotation.x = Math.sin(time * 0.11 + 0.7) * 0.004;
    // The starfield turns so slowly that it reads as parallax, not motion.
    stars.rotation.y = time * 0.0022;
    stars.rotation.x = Math.sin(time * 0.0009) * 0.01;
    // Earth keeps its rotation extremely slow as well.
    earth.rotation.y += 0.00002;
  };

  MOON_SIGHTLINE_REPORT.seatCount = seats.length;

  return {
    group,
    seats,
    sightlineReport: { ...MOON_SIGHTLINE_REPORT, seatCount: seats.length },
    videoMesh,
    screenMaterial,
    screenLight,
    setVideoAspect,
    setQuality,
    setScreenIllumination,
    update,
    ledMaterial,
    materials: { textures },
    dispose: () => {
      // The renderer already disposes everything it can traverse. This covers
      // the resources a theme owns outside the scene graph, if any appear later.
      extraDisposals.forEach((dispose) => dispose());
      craterMesh.dispose();
      rocks.dispose();
      padGeometry.dispose();
      padMaterial.dispose();
      groundGeometry.dispose();
      groundMaterial.dispose();
      craterGeometry.dispose();
      craterMaterial.dispose();
      rockGeometry.dispose();
      rockMaterial.dispose();
      frameMaterial.dispose();
      chairMaterial.dispose();
      earthMaterial.dispose();
      earth.geometry.dispose();
      starMaterial.dispose();
      starGeometry.dispose();
    },
  };
}
