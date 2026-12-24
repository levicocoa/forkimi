import * as THREE from 'three';

function seededRandom(seed: number) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function canvasTexture(
  size: number,
  painter: (context: CanvasRenderingContext2D, random: () => number) => void,
  repeatX = 1,
  repeatY = 1,
) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d')!;
  painter(context, seededRandom(size * 7919 + repeatX * 31));
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function createMaterialLibrary(renderer: THREE.WebGLRenderer) {
  const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  const wood = canvasTexture(512, (ctx, random) => {
    const gradient = ctx.createLinearGradient(0, 0, 512, 0);
    gradient.addColorStop(0, '#241811');
    gradient.addColorStop(0.45, '#493124');
    gradient.addColorStop(1, '#21150f');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 240; i += 1) {
      const x = random() * 512;
      const width = 0.3 + random() * 2.1;
      ctx.strokeStyle = `rgba(${35 + random() * 40},${17 + random() * 20},${9 + random() * 14},${0.08 + random() * 0.22})`;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      for (let y = 0; y <= 512; y += 16) {
        ctx.lineTo(x + Math.sin(y * 0.035 + i) * (1 + random() * 2.5), y);
      }
      ctx.stroke();
    }
    for (let i = 0; i < 22; i += 1) {
      const x = random() * 512;
      const y = random() * 512;
      ctx.strokeStyle = 'rgba(9,4,2,.2)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(x, y, 3 + random() * 8, 18 + random() * 40, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }, 1.5, 2.5);
  wood.anisotropy = maxAnisotropy;

  const carpet = canvasTexture(256, (ctx, random) => {
    ctx.fillStyle = '#141313';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 21000; i += 1) {
      const tone = 18 + Math.floor(random() * 24);
      ctx.fillStyle = `rgba(${tone + 7},${tone + 2},${tone},${0.15 + random() * 0.4})`;
      const x = random() * 256;
      const y = random() * 256;
      ctx.fillRect(x, y, 0.5 + random(), 0.5 + random() * 2);
    }
    ctx.strokeStyle = 'rgba(75,47,33,.12)';
    ctx.lineWidth = 1;
    for (let i = -256; i < 512; i += 24) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 256, 256);
      ctx.stroke();
    }
  }, 10, 14);
  carpet.anisotropy = maxAnisotropy;

  const leatherNoise = canvasTexture(256, (ctx, random) => {
    ctx.fillStyle = '#777';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 15000; i += 1) {
      const shade = 75 + random() * 90;
      ctx.fillStyle = `rgba(${shade},${shade},${shade},.32)`;
      const radius = 0.25 + random() * 0.8;
      ctx.beginPath();
      ctx.arc(random() * 256, random() * 256, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }, 3, 3);
  leatherNoise.colorSpace = THREE.NoColorSpace;

  const leather = new THREE.MeshPhysicalMaterial({
    color: 0x1c1512,
    roughness: 0.5,
    metalness: 0.02,
    clearcoat: 0.18,
    clearcoatRoughness: 0.72,
    sheen: 0.28,
    sheenColor: new THREE.Color(0x4b2d20),
    sheenRoughness: 0.8,
    bumpMap: leatherNoise,
    bumpScale: 0.018,
  });

  const timber = new THREE.MeshStandardMaterial({
    color: 0x6a4732,
    map: wood,
    roughness: 0.72,
    metalness: 0.01,
    bumpMap: wood,
    bumpScale: 0.035,
  });

  const materials = {
    leather,
    timber,
    carpet: new THREE.MeshStandardMaterial({ color: 0x34302d, map: carpet, roughness: 0.98, bumpMap: carpet, bumpScale: 0.025 }),
    wall: new THREE.MeshStandardMaterial({ color: 0x17130f, roughness: 0.91, metalness: 0.01 }),
    wallInset: new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.82 }),
    ceiling: new THREE.MeshStandardMaterial({ color: 0x111113, roughness: 0.88, metalness: 0.06 }),
    blackMetal: new THREE.MeshStandardMaterial({ color: 0x090a0b, roughness: 0.38, metalness: 0.72 }),
    armrest: new THREE.MeshPhysicalMaterial({ color: 0x111112, roughness: 0.34, clearcoat: 0.32, clearcoatRoughness: 0.4 }),
    brushedMetal: new THREE.MeshStandardMaterial({ color: 0x5c5b58, roughness: 0.34, metalness: 0.88 }),
    velvet: new THREE.MeshStandardMaterial({ color: 0x080708, roughness: 1, side: THREE.DoubleSide }),
    speaker: new THREE.MeshStandardMaterial({ color: 0x08090a, roughness: 0.78 }),
    brass: new THREE.MeshStandardMaterial({ color: 0x6e5533, roughness: 0.38, metalness: 0.72 }),
  };

  return { ...materials, textures: { wood, carpet, leatherNoise } };
}

export type MaterialLibrary = ReturnType<typeof createMaterialLibrary>;

export function createScreenMaterial(texture: THREE.Texture) {
  // Deliberately use Three's stock unlit pipeline rather than a bespoke video
  // shader. VideoTexture is sRGB-encoded, Three samples it into linear space,
  // and the renderer performs exactly one linear -> sRGB output conversion.
  // No light, ACES tone map, exposure, fog, weave, vignette, saturation, gain,
  // contrast, or sampled-light canvas is allowed to alter the movie pixels.
  return new THREE.MeshBasicMaterial({
    name: 'VANTA_Unlit_SourceAccurate_Video',
    map: texture,
    color: 0xffffff,
    side: THREE.FrontSide,
    depthWrite: true,
    fog: false,
    toneMapped: false,
  });
}

export function createAisleLEDMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uIntensity: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      varying vec2 vUv;
      void main() {
        float x = abs(vUv.x - 0.5) * 2.0;
        float y = abs(vUv.y - 0.5) * 2.0;
        float core = pow(max(0.0, 1.0 - y), 5.0) * smoothstep(1.0, 0.5, x);
        float halo = pow(max(0.0, 1.0 - y), 1.8) * 0.24;
        float pulse = 0.97 + sin(uTime * 0.55 + vUv.x * 2.0) * 0.03;
        vec3 blue = mix(vec3(0.03, 0.20, 0.8), vec3(0.28, 0.75, 1.0), core);
        gl_FragColor = vec4(blue * (core + halo) * pulse * uIntensity, (core + halo) * 0.86);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
}

export function createExitTexture(label = 'EXIT') {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#07110c';
  ctx.fillRect(0, 0, 256, 96);
  ctx.strokeStyle = '#376c50';
  ctx.lineWidth = 5;
  ctx.strokeRect(4, 4, 248, 88);
  ctx.fillStyle = '#8fffc1';
  ctx.font = '600 54px Arial';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 128, 51);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
