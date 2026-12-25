import * as THREE from "three";
import { carpetTexture, glowTexture, leatherTexture, wallTexture } from "./textures";

export function createMaterials() {
  const wallTex = wallTexture();
  const carpetTex = carpetTexture();
  const leatherTex = leatherTexture();
  const glow = glowTexture();

  const std = (p: THREE.MeshStandardMaterialParameters, uvScale = 2) => {
    const m = new THREE.MeshStandardMaterial(p);
    m.userData.uvScale = uvScale;
    return m;
  };

  return {
    textures: [wallTex, carpetTex, leatherTex, glow],
    glow,
    wall: std({ map: wallTex, color: 0xbcbcbc, roughness: 0.86, bumpMap: wallTex, bumpScale: 0.6 }, 4.5),
    panel: std({ map: wallTex, color: 0xa4a5a6, roughness: 0.82, bumpMap: wallTex, bumpScale: 0.5 }, 3.6),
    flute: std({ map: wallTex, color: 0xc9c8c6, roughness: 0.7 }, 2.5),
    reveal: std({ color: 0x0d0b0a, roughness: 0.95 }),
    ceiling: std({ map: wallTex, color: 0x52525a, roughness: 0.95 }, 5),
    metal: std({ color: 0x3a332c, roughness: 0.42, metalness: 0.75 }),
    rail: std({ color: 0xa59a8c, roughness: 0.32, metalness: 0.85 }),
    black: std({ color: 0x131110, roughness: 0.6 }),
    carpet: std({ map: carpetTex, color: 0xa9a9b8, roughness: 0.97, bumpMap: carpetTex, bumpScale: 1.5 }, 1.6),
    riser: std({ map: carpetTex, color: 0x66656c, roughness: 0.97 }, 1.6),
    nosing: std({ color: 0x4a423b, roughness: 0.42, metalness: 0.6 }),
    logo: std({ color: 0x77726e, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2 }),
    leather: std({ color: 0x4a3a2e, roughness: 0.52, metalness: 0.05, bumpMap: leatherTex, bumpScale: 0.8 }),
    leatherDark: std({ color: 0x392d24, roughness: 0.46, metalness: 0.08, bumpMap: leatherTex, bumpScale: 0.6 }),
    plastic: std({ color: 0x17130f, roughness: 0.35, metalness: 0.2 }),
    door: std({ color: 0x2a2019, roughness: 0.55, metalness: 0.15 }),
    red: std({ color: 0x8c150f, roughness: 0.5, emissive: 0x3a0503 }),
    led: new THREE.MeshBasicMaterial({ color: 0x9fd4ff }),
    warmBulb: new THREE.MeshBasicMaterial({ color: 0xfff1cf }),
    amberDot: new THREE.MeshBasicMaterial({ color: 0x8a6c3c }),
    sconce: new THREE.MeshBasicMaterial({ color: 0xb59a72 }),
    boothGlass: new THREE.MeshBasicMaterial({ color: 0x8fa6c4, transparent: true, opacity: 0.09, depthWrite: false }),
    boothLamp: new THREE.MeshBasicMaterial({ color: 0x6a5844 }),
  };
}

export type Materials = ReturnType<typeof createMaterials>;