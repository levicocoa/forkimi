import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { CinemaQuality, CinemaSeat } from './types';
import type { CinemaRenderTier } from './perf';
import { calibrateSeatSightlines } from './sightlines';
import {
  createAisleLEDMaterial,
  createExitTexture,
  createMaterialLibrary,
  createScreenMaterial,
} from './materials';

const ROW_COUNT = 14;
const SEATS_PER_SIDE = 11;
const ROW_SPACING = 2.12;
const ROW_START = -10.4;
const ROW_RISE = 0.54;
const ROW_CURVE = 0.012;
const SCREEN_Z = -21;

/**
 * Screen-driven illumination ceilings. The sampled frame luminance is compressed
 * (sqrt) before it reaches the lights, and every intensity is capped: a bright
 * frame has to tint the room with the film's color, never flood it to white.
 * Without these caps a bright film pinned the single uncapped key light at its
 * maximum and the shadows disappeared.
 */
export const SCREEN_LIGHT_MAX_INTENSITY = 6.5;
export const SHADOW_LIGHT_MAX_INTENSITY = 46;
export const SPILL_LIGHT_MAX_INTENSITY = 9;
/** Low tier keeps the colored spill lights (a phone still sees the wall) but at half strength. */
export const LOW_TIER_SPILL_FACTOR = 0.5;

/**
 * Compresses a 0..1 frame luminance so the lower half of the range keeps its
 * resolution while highlights roll off instead of saturating the lights.
 */
export const compressLuminance = (v: number) => Math.min(1, Math.sqrt(Math.max(0, v)));

/**
 * Unit screen geometry: local X/Y span -0.5..0.5 so `videoMesh.scale` maps it
 * onto the real screen size, with a shallow horizontal warp in Z. Exported so
 * other cinema themes can reuse the exact same screen contract instead of
 * duplicating it.
 */
export function curvedVideoGeometry(segments = 64) {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let y = 0; y <= 1; y += 1) {
    for (let x = 0; x <= segments; x += 1) {
      const u = x / segments;
      positions.push(u - 0.5, y - 0.5, Math.pow((u - 0.5) * 2, 2) * 0.72);
      uvs.push(u, y);
    }
  }
  for (let x = 0; x < segments; x += 1) {
    const a = x;
    const b = x + 1;
    const c = x + segments + 1;
    const d = c + 1;
    indices.push(a, b, d, a, d, c);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function curvedPlatform(xStart: number, xEnd: number, rowZ: number, y: number) {
  const segments = 24;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const halfDepth = ROW_SPACING * 0.5;
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    const x = THREE.MathUtils.lerp(xStart, xEnd, t);
    const centerZ = rowZ - x * x * ROW_CURVE;
    positions.push(x, y, centerZ - halfDepth, x, y, centerZ + halfDepth);
    positions.push(x, y - ROW_RISE, centerZ - halfDepth);
    uvs.push(t * 8, 0, t * 8, 1, t * 8, 0);
  }
  for (let i = 0; i < segments; i += 1) {
    const a = i * 3;
    const b = a + 3;
    indices.push(a, b, a + 1, b, b + 1, a + 1); // carpeted tread
    indices.push(a + 2, b + 2, a, b + 2, b, a); // front riser
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function addBox(
  parent: THREE.Object3D,
  material: THREE.Material,
  size: [number, number, number],
  position: [number, number, number],
  rotation?: [number, number, number],
) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.position.set(...position);
  if (rotation) mesh.rotation.set(...rotation);
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function createSeatInstances(group: THREE.Group, materials: ReturnType<typeof createMaterialLibrary>, seats: CinemaSeat[]) {
  const parts: Array<{
    geometry: THREE.BufferGeometry;
    material: THREE.Material;
    position: [number, number, number];
    rotation?: [number, number, number];
    scale?: [number, number, number];
    colorVariation?: boolean;
    shadow?: boolean;
  }> = [
    { geometry: new RoundedBoxGeometry(0.94, 0.2, 0.9, 3, 0.09), material: materials.leather, position: [0, 0.57, -0.04], colorVariation: true, shadow: true },
    { geometry: new RoundedBoxGeometry(0.98, 1.08, 0.23, 4, 0.1), material: materials.leather, position: [0, 1.12, 0.37], rotation: [-0.1, 0, 0], colorVariation: true, shadow: true },
    { geometry: new RoundedBoxGeometry(0.82, 0.34, 0.25, 3, 0.09), material: materials.leather, position: [0, 1.63, 0.43], rotation: [-0.08, 0, 0], colorVariation: true, shadow: true },
    { geometry: new RoundedBoxGeometry(0.16, 0.2, 0.93, 2, 0.045), material: materials.armrest, position: [-0.57, 0.82, 0.01], shadow: true },
    { geometry: new RoundedBoxGeometry(0.16, 0.2, 0.93, 2, 0.045), material: materials.armrest, position: [0.57, 0.82, 0.01], shadow: true },
    { geometry: new THREE.CylinderGeometry(0.1, 0.13, 0.48, 8), material: materials.blackMetal, position: [0, 0.25, 0.19] },
    { geometry: new THREE.TorusGeometry(0.074, 0.015, 6, 16), material: materials.brushedMetal, position: [-0.57, 0.927, -0.24], rotation: [Math.PI / 2, 0, 0] },
    { geometry: new THREE.TorusGeometry(0.074, 0.015, 6, 16), material: materials.brushedMetal, position: [0.57, 0.927, -0.24], rotation: [Math.PI / 2, 0, 0] },
  ];

  const base = new THREE.Matrix4();
  const local = new THREE.Matrix4();
  const matrix = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion();
  const localQuaternion = new THREE.Quaternion();
  const unit = new THREE.Vector3(1, 1, 1);
  const color = new THREE.Color();

  parts.forEach((part) => {
    const instances = new THREE.InstancedMesh(part.geometry, part.material, seats.length);
    instances.castShadow = Boolean(part.shadow);
    instances.receiveShadow = true;
    instances.frustumCulled = false;
    seats.forEach((seat, index) => {
      quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), seat.yaw);
      base.compose(new THREE.Vector3(...seat.position), quaternion, unit);
      localQuaternion.setFromEuler(new THREE.Euler(...(part.rotation || [0, 0, 0])));
      local.compose(new THREE.Vector3(...part.position), localQuaternion, part.scale ? new THREE.Vector3(...part.scale) : unit);
      matrix.multiplyMatrices(base, local);
      instances.setMatrixAt(index, matrix);
      if (part.colorVariation) {
        const variation = 0.84 + ((index * 37) % 17) / 100;
        color.setRGB(variation, variation * 0.96, variation * 0.92);
        instances.setColorAt(index, color);
      }
    });
    instances.instanceMatrix.needsUpdate = true;
    if (instances.instanceColor) instances.instanceColor.needsUpdate = true;
    group.add(instances);
  });
}

function createSpeakers(group: THREE.Group, material: THREE.Material) {
  const coneMaterial = new THREE.MeshStandardMaterial({ color: 0x020303, roughness: 0.92 });
  [-1, 1].forEach((side) => {
    [-13, -6, 1, 8, 15].forEach((z, index) => {
      const speaker = new THREE.Group();
      speaker.position.set(side * 17.15, 6.2 + (index % 2) * 0.5, z);
      speaker.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
      addBox(speaker, material, [0.72, 1.15, 0.48], [0, 0, 0]);
      [0.25, -0.24].forEach((y, coneIndex) => {
        const cone = new THREE.Mesh(new THREE.CylinderGeometry(coneIndex ? 0.19 : 0.09, coneIndex ? 0.12 : 0.06, 0.035, 20), coneMaterial);
        cone.rotation.x = Math.PI / 2;
        cone.position.set(0, y, 0.255);
        speaker.add(cone);
      });
      group.add(speaker);
    });
  });
}

export function buildAuditorium(renderer: THREE.WebGLRenderer, videoTexture: THREE.Texture, tier: CinemaRenderTier = 'full') {
  const lowPower = tier === 'low';
  RectAreaLightUniformsLib.init();
  const group = new THREE.Group();
  group.name = 'VANTA_Auditorium';
  const materials = createMaterialLibrary(renderer);
  const seats: CinemaSeat[] = [];

  // Architectural shell: tall, dark, slightly warm rather than a featureless black box.
  addBox(group, materials.wall, [0.5, 16.5, 44], [-17.7, 8, 0]);
  addBox(group, materials.wall, [0.5, 16.5, 44], [17.7, 8, 0]);
  addBox(group, materials.wallInset, [36, 16.5, 0.5], [0, 8, 21.7]);
  addBox(group, materials.wallInset, [36, 16.5, 0.6], [0, 8, -21.8]);
  addBox(group, materials.ceiling, [36, 0.35, 44], [0, 16.1, 0]);
  addBox(group, materials.carpet, [35, 0.25, 44], [0, -0.2, 0]);

  // Individually modelled timber fins create real grazing shadows and fine surface detail.
  const finGeometry = new RoundedBoxGeometry(0.18, 5.6, 0.34, 2, 0.035);
  const finCountPerSide = 61;
  const fins = new THREE.InstancedMesh(finGeometry, materials.timber, finCountPerSide * 2);
  const finMatrix = new THREE.Matrix4();
  let finIndex = 0;
  [-1, 1].forEach((side) => {
    for (let i = 0; i < finCountPerSide; i += 1) {
      const z = -17.8 + i * 0.62;
      finMatrix.makeTranslation(side * 17.35, 5.3, z);
      fins.setMatrixAt(finIndex++, finMatrix);
    }
  });
  fins.castShadow = true;
  fins.receiveShadow = true;
  group.add(fins);

  // Upper acoustic absorbers and lower timber wainscot.
  [-1, 1].forEach((side) => {
    addBox(group, materials.timber, [0.22, 2.3, 39], [side * 17.28, 1.15, 0.5]);
    for (let z = -15; z <= 17; z += 4) {
      addBox(group, materials.wallInset, [0.32, 4.3, 3.35], [side * 17.25, 11.3, z]);
      addBox(group, materials.blackMetal, [0.38, 0.06, 3.4], [side * 17.06, 9.18, z]);
    }
  });

  // Ceiling coffers, ventilation slots and tiny practical downlights.
  const longBeamGeometry = new THREE.BoxGeometry(0.12, 0.22, 42);
  const crossBeamGeometry = new THREE.BoxGeometry(34, 0.22, 0.12);
  const longBeams = new THREE.InstancedMesh(longBeamGeometry, materials.blackMetal, 13);
  for (let i = 0; i < 13; i += 1) {
    finMatrix.makeTranslation(-15 + i * 2.5, 15.82, 0);
    longBeams.setMatrixAt(i, finMatrix);
  }
  group.add(longBeams);
  const crossBeams = new THREE.InstancedMesh(crossBeamGeometry, materials.blackMetal, 17);
  for (let i = 0; i < 17; i += 1) {
    finMatrix.makeTranslation(0, 15.82, -19.5 + i * 2.45);
    crossBeams.setMatrixAt(i, finMatrix);
  }
  group.add(crossBeams);

  const downlightMaterial = new THREE.MeshBasicMaterial({ color: 0x8a7455, toneMapped: false });
  const downlightGeometry = new THREE.CylinderGeometry(0.035, 0.035, 0.025, 8);
  const downlights = new THREE.InstancedMesh(downlightGeometry, downlightMaterial, 60);
  let lightIndex = 0;
  for (let z = -16; z <= 18; z += 4.25) {
    for (let x = -12; x <= 12; x += 6) {
      if (lightIndex >= 60) break;
      finMatrix.makeTranslation(x, 15.78, z);
      downlights.setMatrixAt(lightIndex++, finMatrix);
    }
  }
  downlights.count = lightIndex;
  group.add(downlights);

  // Stepped, curved seating decks with a central stair and two side aisles.
  const ledMaterial = createAisleLEDMaterial();
  const stepLights: THREE.Mesh[] = [];
  for (let row = 0; row < ROW_COUNT; row += 1) {
    const rowZ = ROW_START + row * ROW_SPACING;
    const y = row * ROW_RISE;
    [-1, 1].forEach((side) => {
      const inner = side < 0 ? -15.9 : 1.45;
      const outer = side < 0 ? -1.45 : 15.9;
      const platform = new THREE.Mesh(curvedPlatform(inner, outer, rowZ, y), materials.carpet);
      platform.receiveShadow = true;
      group.add(platform);
    });

    const aisle = addBox(group, materials.carpet, [2.85, ROW_RISE, ROW_SPACING + 0.03], [0, y - ROW_RISE / 2, rowZ]);
    aisle.receiveShadow = true;
    [-14.95, 14.95].forEach((x) => {
      addBox(group, materials.carpet, [1.65, ROW_RISE, ROW_SPACING + 0.03], [x, y - ROW_RISE / 2, rowZ]);
    });

    [-14.95, 0, 14.95].forEach((x) => {
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(x === 0 ? 2.3 : 1.35, 0.15), ledMaterial);
      strip.position.set(x, y - 0.11, rowZ - ROW_SPACING / 2 - 0.022);
      strip.rotation.x = 0;
      group.add(strip);
      stepLights.push(strip);
      // Emissive strips provide most aisle illumination. Only a few real lights
      // are needed; dozens of forward-rendered point lights would waste GPU time.
      if (x === 0 && row % 3 === 0) {
        const glow = new THREE.PointLight(0x2488ff, 0.18, 3.4, 2);
        glow.position.set(x, y + 0.02, rowZ - 0.7);
        group.add(glow);
      }
    });
  }

  for (let row = 0; row < ROW_COUNT; row += 1) {
    const rowZ = ROW_START + row * ROW_SPACING;
    const y = row * ROW_RISE;
    for (let n = 0; n < SEATS_PER_SIDE * 2; n += 1) {
      const sidePosition = n % SEATS_PER_SIDE;
      const side = n < SEATS_PER_SIDE ? -1 : 1;
      const x = side * (2.25 + sidePosition * 1.14);
      const z = rowZ - x * x * ROW_CURVE;
      const yaw = Math.atan2(x, z - SCREEN_Z);
      const index = seats.length;
      const rowLabel = String.fromCharCode(65 + row);
      seats.push({
        index,
        row,
        rowLabel,
        number: sidePosition + 1 + (side > 0 ? SEATS_PER_SIDE : 0),
        label: `${rowLabel}${sidePosition + 1 + (side > 0 ? SEATS_PER_SIDE : 0)}`,
        position: [x, y, z],
        eye: [x, y + 1.62, z - 0.16],
        yaw,
      });
    }
  }
  const sightlineReport = calibrateSeatSightlines(seats);
  createSeatInstances(group, materials, seats);

  // Side-aisle rails with real metallic highlights.
  [-1, 1].forEach((side) => {
    for (let row = 1; row < ROW_COUNT; row += 3) {
      const z = ROW_START + row * ROW_SPACING;
      const y = row * ROW_RISE;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.05, 10), materials.brushedMetal);
      post.position.set(side * 16.05, y + 0.53, z);
      group.add(post);
    }
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 28.5, 12), materials.brushedMetal);
    rail.position.set(side * 16.05, 3.45, 2.9);
    rail.rotation.x = Math.PI / 2 - Math.atan2(ROW_COUNT * ROW_RISE, ROW_COUNT * ROW_SPACING);
    group.add(rail);
  });

  // Screen housing, masking and the aspect-correct video surface, built 8% larger
  // (anchored at the floor so the bottom edge stays put and the top still clears the ceiling).
  const screenWall = new THREE.Group();
  screenWall.name = 'VANTA_ScreenWall';
  screenWall.scale.set(1.08, 1.08, 1);
  group.add(screenWall);
  addBox(screenWall, materials.velvet, [31.2, 15.2, 0.4], [0, 7.5, SCREEN_Z - 0.4]);
  const blankBacking = new THREE.Mesh(new THREE.PlaneGeometry(29.4, 13.8), materials.velvet);
  blankBacking.position.set(0, 7.4, SCREEN_Z + 0.03);
  screenWall.add(blankBacking);
  const screenMaterial = createScreenMaterial(videoTexture);
  // The curved screen is a barely visible warp; a coarse strip on the low tier
  // keeps the same silhouette with a quarter of the vertices.
  const videoMesh = new THREE.Mesh(curvedVideoGeometry(lowPower ? 16 : 64), screenMaterial);
  videoMesh.position.set(0, 7.4, SCREEN_Z + 0.14);
  videoMesh.scale.set(23.47, 13.2, 1);
  videoMesh.name = 'VANTA_ActualMovieScreen';
  screenWall.add(videoMesh);

  // Masking frame and subtle timber proscenium.
  addBox(screenWall, materials.blackMetal, [30.4, 0.32, 0.5], [0, 14.35, SCREEN_Z + 0.28]);
  addBox(screenWall, materials.blackMetal, [30.4, 0.32, 0.5], [0, 0.45, SCREEN_Z + 0.28]);
  addBox(screenWall, materials.timber, [0.42, 15.1, 0.55], [-15.45, 7.45, SCREEN_Z + 0.15]);
  addBox(screenWall, materials.timber, [0.42, 15.1, 0.55], [15.45, 7.45, SCREEN_Z + 0.15]);

  const screenLight = new THREE.RectAreaLight(0xb8c9e8, 3.2, 24, 12);
  screenLight.position.set(0, 7.3, SCREEN_Z + 1.1);
  screenLight.lookAt(0, 4.5, 5);
  group.add(screenLight);

  const shadowLight = new THREE.SpotLight(0xb8c9e8, 45, 65, Math.PI * 0.39, 0.95, 1.25);
  shadowLight.position.set(0, 9, SCREEN_Z + 2.2);
  shadowLight.target.position.set(0, 1.8, 9);
  shadowLight.castShadow = true;
  shadowLight.shadow.mapSize.set(1024, 1024);
  shadowLight.shadow.camera.near = 1;
  shadowLight.shadow.camera.far = 65;
  shadowLight.shadow.bias = -0.0003;
  shadowLight.shadow.normalBias = 0.035;
  group.add(shadowLight, shadowLight.target);

  const leftSpill = new THREE.PointLight(0x7b9bd0, 4, 25, 1.7);
  leftSpill.position.set(-10, 6.5, SCREEN_Z + 3);
  const rightSpill = leftSpill.clone();
  rightSpill.position.x = 10;
  // The two colored spill lights stay visible on both tiers: the low tier keeps
  // them at half intensity in setScreenIllumination instead of deleting them,
  // so a phone still sees the film's color on the walls.
  group.add(leftSpill, rightSpill);

  // Rear entrance doors, exit signs and projection booth. The entrances sit on
  // the upper concourse created by the stadium seating, not below its top tier.
  const rearFloor = (ROW_COUNT - 1) * ROW_RISE;
  addBox(group, materials.carpet, [35, rearFloor, 3.4], [0, rearFloor / 2, 19.65]);
  const exitTexture = createExitTexture();
  const exitMaterial = new THREE.MeshBasicMaterial({ map: exitTexture, toneMapped: false });
  [-10.8, 10.8].forEach((x) => {
    addBox(group, materials.blackMetal, [3.15, 4.6, 0.24], [x, rearFloor + 2.3, 21.35]);
    addBox(group, materials.timber, [2.75, 4.25, 0.18], [x, rearFloor + 2.2, 21.17]);
    addBox(group, materials.brushedMetal, [0.65, 0.06, 0.08], [x + (x < 0 ? 0.65 : -0.65), rearFloor + 2.1, 21.02]);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 0.43), exitMaterial);
    sign.position.set(x, rearFloor + 5.05, 21.05);
    sign.rotation.y = Math.PI;
    group.add(sign);
    const exitGlow = new THREE.PointLight(0x44ff9a, 0.35, 3.5, 2);
    exitGlow.position.set(x, rearFloor + 4.8, 20.7);
    group.add(exitGlow);
  });
  addBox(group, materials.blackMetal, [9.2, 3.25, 0.45], [0, 10.4, 21.2]);
  const boothGlass = new THREE.MeshPhysicalMaterial({ color: 0x17232b, roughness: 0.16, metalness: 0.2, transmission: 0.12, transparent: true, opacity: 0.72 });
  addBox(group, boothGlass, [7.9, 2.15, 0.08], [0, 10.35, 20.93]);
  const projector = addBox(group, materials.blackMetal, [1.1, 0.55, 1.5], [0, 9.7, 19.6]);
  projector.rotation.x = -0.08;
  const projectorLens = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.22, 20), new THREE.MeshBasicMaterial({ color: 0xa9c9ff, toneMapped: false }));
  projectorLens.rotation.x = Math.PI / 2;
  projectorLens.position.set(0, 9.75, 18.78);
  group.add(projectorLens);

  createSpeakers(group, materials.speaker);

  const ambient = new THREE.HemisphereLight(0x34405a, 0x160d08, 0.16);
  group.add(ambient);

  const setVideoAspect = (aspect: number) => {
    if (!Number.isFinite(aspect) || aspect <= 0) return;
    const maxWidth = 28;
    const maxHeight = 13.2;
    let width = maxWidth;
    let height = width / aspect;
    if (height > maxHeight) {
      height = maxHeight;
      width = height * aspect;
    }
    videoMesh.scale.set(width, height, 1);
    screenLight.width = Math.max(4, width * 0.92);
    screenLight.height = Math.max(3, height * 0.92);
  };

  // `shadowCap` lets the renderer force a smaller shadow map on low-power
  // devices without changing which quality tier the user selected.
  const setQuality = (quality: CinemaQuality, shadowCap = 0) => {
    shadowLight.castShadow = quality !== 'low';
    let size = quality === 'high' ? 2048 : 1024;
    if (shadowCap > 0) size = Math.min(size, shadowCap);
    if (shadowLight.shadow.mapSize.x !== size) {
      shadowLight.shadow.mapSize.set(size, size);
      shadowLight.shadow.map?.dispose();
      shadowLight.shadow.map = null;
    }
  };

  const setScreenIllumination = (color: THREE.Color, luminance: number, playing: boolean, spill: number) => {
    const level = (playing ? 1 : 0.64) * spill;
    // The raw frame luminance is compressed before it drives the lights, because
    // a linear ramp let one bright frame saturate the uncapped key light and
    // wash the whole room to white. Every intensity below is also clamped.
    const compressed = compressLuminance(luminance);
    screenLight.color.copy(color);
    screenLight.intensity = Math.min(SCREEN_LIGHT_MAX_INTENSITY, (1.6 + compressed * 4.2) * level);
    shadowLight.color.copy(color);
    shadowLight.intensity = Math.min(SHADOW_LIGHT_MAX_INTENSITY, (18 + compressed * 65) * level);
    // The low tier keeps both colored spill lights at half strength rather than
    // switching them off: two extra point lights are affordable, and without
    // them only the neutral key light is left and the room loses its tint.
    leftSpill.color.copy(color);
    rightSpill.color.copy(color);
    leftSpill.intensity = rightSpill.intensity = Math.min(
      SPILL_LIGHT_MAX_INTENSITY,
      (1.2 + compressed * 5.5) * level * (lowPower ? LOW_TIER_SPILL_FACTOR : 1),
    );
  };

  const update = (time: number, ambientMotion: boolean) => {
    ledMaterial.uniforms.uTime.value = time;
    // The lens pulse moves a shadow caster, so the low tier keeps the projector
    // still and keeps its cached shadow map valid between discrete changes.
    if (ambientMotion && !lowPower) {
      projectorLens.scale.setScalar(0.98 + Math.sin(time * 2.1) * 0.02);
    }
  };

  return {
    group,
    seats,
    sightlineReport,
    videoMesh,
    screenMaterial,
    screenLight,
    setVideoAspect,
    setQuality,
    setScreenIllumination,
    update,
    ledMaterial,
    materials,
  };
}

export type Auditorium = ReturnType<typeof buildAuditorium>;
