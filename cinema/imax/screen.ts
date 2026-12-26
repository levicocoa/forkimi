import * as THREE from "three";
import { SCREEN } from "./config";
import { createFilm, FILM_H, FILM_W } from "./film";

export function screenPoint(u: number, v: number, off = 0) {
  const s = Math.sin(Math.PI * u);
  const x = SCREEN.x0 + u * (SCREEN.x1 - SCREEN.x0);
  const z = SCREEN.z - SCREEN.curve * (1 - (2 * u - 1) ** 2) + off;
  const yb = SCREEN.bottom - SCREEN.droop * s;
  const yt = SCREEN.top + SCREEN.crown * s;
  return new THREE.Vector3(x, yb + (yt - yb) * v, z);
}

export type ScreenSource = "house" | "film" | "video";

/** "fit" = whole movie with bars, "fill" = cropped to cover 100% of the screen (like object-fit: cover). */
export type ScreenFit = "fit" | "fill";

export interface ScreenMetrics {
  /** True curved width of the model screen in metres (arc length along the bottom edge). */
  width: number;
  /** Playable height in metres: the shortest column of the mesh. */
  height: number;
  bottom: number;
  top: number;
  /** width / height of the playable area. */
  aspect: number;
  /** Full extent including the drooping outer corners and the crowned centre. */
  fullHeight: number;
  columns: number;
  rows: number;
}

/**
 * Measure the screen from the same surface function that builds the mesh. The playable
 * height is the shortest column, because `droop` lowers the outer bottom corners while
 * `crown` raises the middle of the top edge above the flat top line.
 */
export function measureScreen(NU = 96, NV = 24): ScreenMetrics {
  let arc = 0;
  let prev = screenPoint(0, 0);
  for (let i = 1; i <= NU; i++) {
    const next = screenPoint(i / NU, 0);
    arc += Math.hypot(next.x - prev.x, next.z - prev.z);
    prev = next;
  }
  let top = Infinity;
  let bottom = -Infinity;
  let fullTop = -Infinity;
  let fullBottom = Infinity;
  for (let i = 0; i <= NU; i++) {
    const yt = screenPoint(i / NU, 1).y;
    const yb = screenPoint(i / NU, 0).y;
    top = Math.min(top, yt);
    bottom = Math.max(bottom, yb);
    fullTop = Math.max(fullTop, yt);
    fullBottom = Math.min(fullBottom, yb);
  }
  return {
    width: arc,
    height: top - bottom,
    bottom,
    top,
    aspect: arc / (top - bottom),
    fullHeight: fullTop - fullBottom,
    columns: NU,
    rows: NV,
  };
}

/**
 * Letterbox / pillarbox ("fit", default) or crop-to-cover ("fill") a picture of the given
 * aspect into the measured playable area. Returns the rectangle in screen metres:
 * x/y = bottom-left corner, w/h = size. In "fill" mode the rectangle is at least as large
 * as the playable area; the shader's `inside` test crops whatever hangs over the edges.
 */
export function fitRect(aspect: number, m: ScreenMetrics = measureScreen(), mode: ScreenFit = "fit") {
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
  let w = m.width;
  let h = w / safeAspect;
  if (mode === "fill") {
    if (h < m.height) {
      h = m.height;
      w = h * safeAspect;
    }
  } else if (h > m.height) {
    h = m.height;
    w = h * safeAspect;
  }
  return { x: (m.width - w) / 2, y: m.bottom + (m.height - h) / 2, w, h };
}

/**
 * Light-spill smoothing. The 8x8 probe is read on every screen frame (~30 Hz) and the
 * colour eases towards the new sample exponentially, so cuts and flashes glide instead
 * of stepping, with only a ~0.1 s lag behind the picture.
 */
export const SPILL = {
  /** Time constant in seconds: 63% of a colour step has landed after this long, 95% after 3x. */
  tau: 0.11,
  /** A longer gap between samples means a pause/seek/source change: snap, don't glide. */
  snapGap: 0.4,
  /** Pixels in the two outer columns (or rows) of the 8x8 probe that feed one Ambilight edge. */
  edgePixels: 16,
};

export interface ScreenHooks {
  /** Fired once when the movie cannot be sampled (cross-origin without CORS). */
  onSampleError?: (error: unknown) => void;
}

export function createScreen(hooks?: ScreenHooks) {
  const NU = 96;
  const NV = 24;
  const lengths = [0];
  for (let i = 1; i <= NU; i++) {
    const a = screenPoint((i - 1) / NU, 0);
    const b = screenPoint(i / NU, 0);
    lengths.push(lengths[i - 1] + Math.hypot(b.x - a.x, b.z - a.z));
  }

  const pos: number[] = [];
  const uv: number[] = [];
  const metres: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= NU; i++)
    for (let j = 0; j <= NV; j++) {
      const p = screenPoint(i / NU, j / NV);
      pos.push(p.x, p.y, p.z);
      uv.push(i / NU, j / NV);
      metres.push(lengths[i], p.y);
    }
  for (let i = 0; i < NU; i++)
    for (let j = 0; j < NV; j++) {
      const a = i * (NV + 1) + j;
      const b = a + NV + 1;
      index.push(a, b, a + 1, b, b + 1, a + 1);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute("metres", new THREE.Float32BufferAttribute(metres, 2));
  geo.setIndex(index);

  const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  blank.needsUpdate = true;

  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uMap: { value: blank as THREE.Texture },
      uMode: { value: 0 },
      // content rectangle in screen metres: x, y, width, height
      uRect: { value: new THREE.Vector4(0, 0, 1, 1) },
    },
    vertexShader: /* glsl */ `
      attribute vec2 metres;
      varying vec2 vUv;
      varying vec2 vM;
      void main() {
        vUv = uv;
        vM = metres;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uMode;
      uniform vec4 uRect;
      varying vec2 vUv;
      varying vec2 vM;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      float blob(vec2 c, vec2 r) { vec2 d = (vUv - c) / r; return exp(-dot(d, d)); }
      void main() {
        vec3 col;
        if (uMode < 0.5) {
          // idle house light on the silver screen
          col = vec3(0.392, 0.316, 0.238);
          col += vec3(0.140, 0.113, 0.082) * blob(vec2(0.67, 0.43), vec2(0.34, 0.38));
          col += vec3(0.055, 0.046, 0.034) * blob(vec2(0.50, 0.55), vec2(0.55, 0.60));
          col += vec3(0.022, 0.018, 0.013) * blob(vec2(0.57 + (vUv.y - 0.4) * 0.05, 0.36), vec2(0.022, 0.34));
          col += vec3(0.016, 0.013, 0.010) * blob(vec2(0.49 - (vUv.y - 0.4) * 0.09, 0.30), vec2(0.016, 0.30));
          col -= vec3(0.020, 0.016, 0.012) * blob(vec2(0.68, 0.10), vec2(0.035, 0.20));
          float edge = smoothstep(0.0, 0.34, vUv.x) * smoothstep(0.0, 0.14, 1.0 - vUv.x);
          col *= mix(0.80, 1.0, edge);
          col *= mix(1.0, 0.83, smoothstep(0.62, 1.0, vUv.y));
        } else {
          vec2 t = (vM - uRect.xy) / uRect.zw;
          float inside = step(0.0, t.x) * step(t.x, 1.0) * step(0.0, t.y) * step(t.y, 1.0);
          col = mix(vec3(0.012), texture2D(uMap, t).rgb, inside);
          float fall = 1.0 - 0.14 * pow(abs(vUv.x - 0.5) * 2.0, 2.5);
          col *= fall;
        }
        col += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });

  const mesh = new THREE.Mesh(geo, material);

  /** Measured from the model screen's own surface (metres), not from a guessed aspect. */
  const metrics = measureScreen(NU, NV);

  let fitMode: ScreenFit = "fit";
  let currentAspect = 16 / 9;

  /** Letterbox / pillarbox ("fit") or crop-to-cover ("fill") the source in the measured flat-topped area. */
  const fit = (aspect: number, mode: ScreenFit = fitMode) => {
    currentAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
    const r = fitRect(currentAspect, metrics, mode);
    material.uniforms.uRect.value.set(r.x, r.y, r.w, r.h);
  };

  const film = createFilm();
  const filmTex = new THREE.CanvasTexture(film.canvas);
  filmTex.minFilter = THREE.LinearFilter;
  filmTex.generateMipmaps = false;

  // Own videos opened from a file (standalone scene). The site never uses this path.
  let video: HTMLVideoElement | null = null;
  let videoTex: THREE.VideoTexture | null = null;
  let videoUrl = "";
  let source: ScreenSource = "house";
  let filmStart = 0;

  // The host player's existing video element (VANTA's <video id="video">). It is only
  // read as a texture: its src, HLS/MSE session and audio are never touched.
  let attached: HTMLVideoElement | null = null;
  let attachedTex: THREE.VideoTexture | null = null;
  let attachedAbort: AbortController | null = null;
  /** Paused/seeking movies still get a short redraw window so their last frame uploads. */
  let wakeUntil = 0;
  let sampleBroken = false;
  const wake = (ms = 600) => {
    wakeUntil = Math.max(wakeUntil, performance.now() + ms);
  };

  const PROBE = 8;
  const EDGE = 2; // columns / rows along each edge of the probe
  const probe = document.createElement("canvas");
  probe.width = probe.height = PROBE;
  const probeCtx = probe.getContext("2d", { willReadFrequently: true })!;
  let lastDraw = 0;
  /** Time of the last raw sample (0 = nothing sampled yet, so the next sample snaps). */
  let lastSample = 0;
  const house = new THREE.Color().setRGB(0.55, 0.43, 0.3, THREE.SRGBColorSpace);
  /** Smoothed whole-frame average the screen lights follow (linear RGB). */
  const average = house.clone();
  /** Smoothed left / right / top edge colours of the picture (linear RGB) for the Ambilight. */
  const ambient = { left: house.clone(), right: house.clone(), top: house.clone() };
  const target = house.clone();
  const ambientTarget = { left: house.clone(), right: house.clone(), top: house.clone() };

  /** Jump the eased spill straight to the latest raw sample. */
  const snapSpill = () => {
    average.copy(target);
    ambient.left.copy(ambientTarget.left);
    ambient.right.copy(ambientTarget.right);
    ambient.top.copy(ambientTarget.top);
  };
  /** Back to the warm idle-house spill (no picture on the screen). */
  const resetSpill = () => {
    target.copy(house);
    ambientTarget.left.copy(house);
    ambientTarget.right.copy(house);
    ambientTarget.top.copy(house);
    snapSpill();
    lastSample = 0;
  };

  const releaseVideo = () => {
    video?.pause();
    video?.removeAttribute("src");
    video?.load();
    videoTex?.dispose();
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    video = null;
    videoTex = null;
    videoUrl = "";
  };

  /** Fit the picture to the measured screen using the element's real frame size. */
  const fitAttached = () => {
    if (!attached) return;
    const w = attached.videoWidth;
    const h = attached.videoHeight;
    fit(w > 0 && h > 0 ? w / h : 16 / 9);
  };

  /** Stop reading the host element as a texture. The host keeps playing untouched. */
  const detachVideo = (keepSource = false) => {
    attachedAbort?.abort();
    attachedAbort = null;
    attachedTex?.dispose();
    attachedTex = null;
    attached = null;
    if (!keepSource && source === "video" && video === null) {
      source = "house";
      material.uniforms.uMode.value = 0;
      material.uniforms.uMap.value = blank;
      resetSpill();
    }
  };

  /** Borrow the old Cinema Mode logic: texture the exact element VANTA already plays. */
  const attachVideo = (element: HTMLVideoElement) => {
    if (attached === element && attachedTex) {
      fitAttached();
      wake();
      return;
    }
    if (source === "video" && attached) detachVideo(true);
    attached = element;
    sampleBroken = false;
    lastSample = 0; // first frame of a new video snaps the spill instead of gliding from the old one
    attachedTex = new THREE.VideoTexture(element);
    attachedTex.colorSpace = THREE.SRGBColorSpace;
    attachedTex.minFilter = THREE.LinearFilter;
    attachedTex.magFilter = THREE.LinearFilter;
    attachedTex.generateMipmaps = false;
    if (attachedTex.anisotropy <= 1) attachedTex.anisotropy = 4;
    material.uniforms.uMap.value = attachedTex;
    material.uniforms.uMode.value = 1;
    source = "video";
    fitAttached();
    wake();

    attachedAbort = new AbortController();
    const signal = attachedAbort.signal;
    const refit = () => {
      fitAttached();
      wake();
    };
    element.addEventListener("loadedmetadata", refit, { signal });
    element.addEventListener("resize", refit, { signal });
    for (const name of ["loadeddata", "canplay", "playing"]) element.addEventListener(name, () => wake(), { signal });
    element.addEventListener(
      "seeked",
      () => {
        // A paused movie still needs one upload after a seek finishes.
        if (attachedTex) attachedTex.needsUpdate = true;
        wake();
      },
      { signal },
    );
  };

  return {
    mesh,
    average,
    ambient,
    metrics,
    get source() {
      return source;
    },
    get fitMode() {
      return fitMode;
    },
    /** "fit" keeps the whole movie with bars; "fill" crops the edges so the picture covers the whole screen. */
    setFitMode(mode: ScreenFit) {
      const next: ScreenFit = mode === "fill" ? "fill" : "fit";
      if (next === fitMode) return false;
      fitMode = next;
      fit(currentAspect);
      return true;
    },
    setSource(next: ScreenSource) {
      if (next !== "video") releaseVideo();
      source = next;
      lastSample = 0; // a new source snaps the spill to its first frame
      if (next === "house") {
        material.uniforms.uMode.value = 0;
        resetSpill();
        material.uniforms.uMap.value = blank;
      } else if (next === "film") {
        material.uniforms.uMode.value = 1;
        filmStart = performance.now();
        lastDraw = 0;
        film.draw(0);
        filmTex.needsUpdate = true;
        material.uniforms.uMap.value = filmTex;
        fit(FILM_W / FILM_H);
      } else {
        // Show whichever video is available: the host's element first.
        material.uniforms.uMode.value = 1;
        material.uniforms.uMap.value = attachedTex ?? videoTex ?? blank;
        fitAttached();
        wake();
      }
    },
    attachVideo,
    detachVideo: () => detachVideo(false),
    loadVideo(file: File, onError: () => void) {
      releaseVideo();
      videoUrl = URL.createObjectURL(file);
      video = document.createElement("video");
      video.src = videoUrl;
      video.loop = true;
      video.playsInline = true;
      video.onerror = onError;
      video.onloadedmetadata = () => {
        if (!video) return;
        videoTex = new THREE.VideoTexture(video);
        material.uniforms.uMap.value = videoTex;
        material.uniforms.uMode.value = 1;
        source = "video";
        fit(video.videoWidth / video.videoHeight || 16 / 9);
        video.play().catch(() => {
          if (!video) return;
          video.muted = true;
          void video.play();
        });
      };
    },
    /** Returns true when the picture changed and a new frame is needed. */
    update(now: number) {
      if (source === "house" || now - lastDraw < 33) return false;
      lastDraw = now;
      let img: CanvasImageSource | null = null;
      if (source === "film") {
        film.draw((now - filmStart) / 1000);
        filmTex.needsUpdate = true;
        img = film.canvas;
      } else if (attached && attachedTex) {
        // Only redraw while the host's picture can change. A paused movie lets the whole
        // auditorium go idle (no GPU work, no continuous texture uploads).
        const active = !attached.paused && !attached.seeking;
        if (!active && now > wakeUntil) return false;
        const hasFrameCallback = typeof (attached as HTMLVideoElement & { requestVideoFrameCallback?: unknown }).requestVideoFrameCallback === "function";
        if (active && !hasFrameCallback && attached.readyState >= 2) attachedTex.needsUpdate = true;
        if (attached.readyState >= 2) img = attached;
      } else if (video && video.readyState >= 2) {
        img = video;
      }
      if (img && !sampleBroken) {
        // Sample on every screen frame. A gap since the previous sample means the picture
        // was paused, seeked or swapped: snap. Otherwise ease with a fixed time constant.
        const gap = lastSample ? (now - lastSample) / 1000 : Infinity;
        lastSample = now;
        try {
          probeCtx.drawImage(img, 0, 0, PROBE, PROBE);
          const d = probeCtx.getImageData(0, 0, PROBE, PROBE).data;
          let r = 0,
            g = 0,
            b = 0;
          let lr = 0,
            lg = 0,
            lb = 0,
            rr = 0,
            rg = 0,
            rb = 0,
            tr = 0,
            tg = 0,
            tb = 0;
          for (let y = 0; y < PROBE; y++) {
            for (let x = 0; x < PROBE; x++) {
              const i = (y * PROBE + x) * 4;
              const cr = d[i],
                cg = d[i + 1],
                cb = d[i + 2];
              r += cr;
              g += cg;
              b += cb;
              // Probe rows run top-down: the first two rows are the top edge of the picture.
              if (x < EDGE) {
                lr += cr;
                lg += cg;
                lb += cb;
              }
              if (x >= PROBE - EDGE) {
                rr += cr;
                rg += cg;
                rb += cb;
              }
              if (y < EDGE) {
                tr += cr;
                tg += cg;
                tb += cb;
              }
            }
          }
          const whole = 1 / (255 * PROBE * PROBE);
          const edge = 1 / (255 * SPILL.edgePixels);
          target.setRGB(r * whole, g * whole, b * whole, THREE.SRGBColorSpace);
          ambientTarget.left.setRGB(lr * edge, lg * edge, lb * edge, THREE.SRGBColorSpace);
          ambientTarget.right.setRGB(rr * edge, rg * edge, rb * edge, THREE.SRGBColorSpace);
          ambientTarget.top.setRGB(tr * edge, tg * edge, tb * edge, THREE.SRGBColorSpace);
          const step = gap > SPILL.snapGap ? 1 : 1 - Math.exp(-gap / SPILL.tau);
          average.lerp(target, step);
          ambient.left.lerp(ambientTarget.left, step);
          ambient.right.lerp(ambientTarget.right, step);
          ambient.top.lerp(ambientTarget.top, step);
        } catch (error) {
          // A cross-origin movie without CORS cannot be sampled or textured. Never retry
          // every frame; keep the neutral spill and tell the host once so it can fall back.
          sampleBroken = true;
          hooks?.onSampleError?.(error);
        }
      }
      return true;
    },
    dispose() {
      attachedAbort?.abort();
      attachedAbort = null;
      attachedTex?.dispose();
      attachedTex = null;
      attached = null;
      releaseVideo();
      geo.dispose();
      material.dispose();
      blank.dispose();
      filmTex.dispose();
    },
  };
}