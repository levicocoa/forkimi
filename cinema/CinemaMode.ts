import * as THREE from 'three';
import { buildAuditorium } from './auditorium';
import { createCinemaUI } from './CinemaUI';
import {
  CINEMA_FOV_MIN,
  CINEMA_HOUSING_BOTTOM_Y,
  CINEMA_HOUSING_TOP_Y,
  CINEMA_PORTRAIT_PULLBACK,
  CINEMA_RISER_SLOPE,
  CINEMA_SCREEN_HALF_WIDTH,
  computeCinemaFraming,
} from './framing';
import {
  FULL_TIER_LIGHT_SAMPLE_MS,
  FULL_TIER_SAMPLE_STEP,
  LOW_TIER_LIGHT_SAMPLE_MS,
  LOW_TIER_SAMPLE_STEP,
  computeRenderPixelRatio,
  resolveRenderTier,
  shadowMapSizeFor,
} from './perf';
import type { CinemaRenderTier } from './perf';
import { CINEMA_THEME_DEFAULT, normalizeCinemaTheme, resolveCinemaEnvironment, resolveCinemaTheme, sceneThemeFor } from './themes';
import {
  CinemaMode,
  CinemaModeOptions,
  CinemaPlaybackPatch,
  CinemaQuality,
  CinemaScene,
  CinemaSettings,
  CinemaState,
  CinemaThemeEnvironment,
  CinemaThemeName,
  CinemaUIAdapter,
} from './types';

class PlaybackOnlyVideoTexture extends THREE.VideoTexture {
  /**
   * Set when an external loop already redraws the texture source per presented
   * video frame (the low-tier downscaler does this), so the legacy
   * every-animation-frame reupload below must stay out of the way.
   */
  frameDriven = false;

  override update() {
    // With requestVideoFrameCallback VideoTexture updates itself only for actual
    // new frames. This branch prevents redundant uploads on older WebViews. The
    // same rule applies when the source is the downscaled offscreen canvas.
    if (this.frameDriven) return;
    const video = this.image as HTMLVideoElement;
    const supportsFrameCallback = typeof video.requestVideoFrameCallback === 'function';
    if (!supportsFrameCallback && !video.paused && !video.seeking && video.readyState >= 2) {
      this.needsUpdate = true;
    }
  }
}

/** Rear wall bound the portrait camera retreat must stay inside. */
const REAR_WALL_Z_MARGIN = 19.6;
/** Largest frame the low tier uploads as a WebGL texture (about 1080p). */
const LOW_TIER_TEXTURE_MAX_WIDTH = 1920;
const LOW_TIER_TEXTURE_MAX_HEIGHT = 1080;
/**
 * Below this sampled luminance a frame counts as near-black and the sampled
 * tint is mixed towards the neutral spill. Normal frames keep full saturation.
 */
const LOW_LUMINANCE_NEUTRAL_MIX = 0.06;

/**
 * Offscreen downscaler for the movie texture. A 4K source uploads ~8.3M pixels
 * per presented frame, which is unusable on a phone, so the low tier draws the
 * presented frame into a canvas capped at about 1080p and uses that as the
 * texture source instead of the video element.
 */
class VideoFrameDownscaler {
  readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D | null;
  private frameCallbackId = 0;
  private failed = false;

  constructor(private readonly video: HTMLVideoElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 2;
    this.canvas.height = 2;
    this.context = this.canvas.getContext('2d', { alpha: false });
  }

  /** Resizes the canvas to the capped frame size and reports whether it changed. */
  syncSize(width: number, height: number) {
    if (!width || !height) return false;
    const scale = Math.min(1, LOW_TIER_TEXTURE_MAX_WIDTH / width, LOW_TIER_TEXTURE_MAX_HEIGHT / height);
    const nextWidth = Math.max(2, Math.round(width * scale));
    const nextHeight = Math.max(2, Math.round(height * scale));
    if (this.canvas.width === nextWidth && this.canvas.height === nextHeight) return false;
    this.canvas.width = nextWidth;
    this.canvas.height = nextHeight;
    return true;
  }

  /** Blits the currently presented video frame into the capped canvas. */
  draw() {
    if (!this.context || this.failed) return false;
    const width = this.video.videoWidth;
    const height = this.video.videoHeight;
    if (!width || !height || this.video.readyState < 2) return false;
    this.syncSize(width, height);
    try {
      this.context.drawImage(this.video, 0, 0, this.canvas.width, this.canvas.height);
      return true;
    } catch {
      // A cross-origin movie cannot be drawn into a canvas. Stop retrying every
      // frame; the screen-light sampler reports the taint through the existing
      // onTextureUnavailable path and the native fallback stays available.
      this.failed = true;
      return false;
    }
  }

  /**
   * Requests one draw per newly presented video frame, mirroring how
   * PlaybackOnlyVideoTexture avoids redundant uploads. Returns false when the
   * WebView cannot report presented frames.
   */
  trackPresentedFrames(onFrame: () => void) {
    const video = this.video as HTMLVideoElement & {
      requestVideoFrameCallback?: (callback: () => void) => number;
      cancelVideoFrameCallback?: (handle: number) => void;
    };
    if (typeof video.requestVideoFrameCallback !== 'function') return false;
    const step = () => {
      onFrame();
      this.frameCallbackId = video.requestVideoFrameCallback!(step);
    };
    this.frameCallbackId = video.requestVideoFrameCallback(step);
    return true;
  }

  dispose() {
    const video = this.video as HTMLVideoElement & { cancelVideoFrameCallback?: (handle: number) => void };
    if (this.frameCallbackId && typeof video.cancelVideoFrameCallback === 'function') {
      video.cancelVideoFrameCallback(this.frameCallbackId);
    }
    this.frameCallbackId = 0;
  }
}

const DEFAULT_STATE: CinemaState = {
  isOpen: false,
  playing: false,
  currentTime: 0,
  duration: 0,
  buffered: 0,
  volume: 1,
  muted: false,
  playbackRate: 1,
  videoWidth: 0,
  videoHeight: 0,
  seatIndex: 242,
  seatLabel: 'L1',
  fullscreen: false,
  quality: 'balanced',
  screenSpill: 1,
  lookSensitivity: 1,
  ambientMotion: true,
  screenSize: 1.25,
  ambilight: false,
  screenFill: false,
  theme: 'theater',
  subtitle: '',
  subtitleLanguage: 'off',
  textureMode: 'none',
  fps: 0,
};

/**
 * Creates VANTA Cinema Mode without taking ownership of media loading.
 * The module never sets video.src, never calls load(), and never creates a second video.
 */
export function initCinemaMode(options: CinemaModeOptions): CinemaMode {
  const { container } = options;
  if (!container) throw new Error('VANTA Cinema Mode requires a container element.');

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Low-power rendering tier: see resolveRenderTier for the heuristic. Everything
  // on the `full` tier behaves exactly as it did before this tier existed.
  const viewportShortSide = Math.min(window.innerWidth || 0, window.innerHeight || 0);
  const tier: CinemaRenderTier = resolveRenderTier({
    coarsePointer: window.matchMedia('(pointer: coarse)').matches,
    viewportShortSide,
    hardwareConcurrency: navigator.hardwareConcurrency || 0,
    deviceMemory: (navigator as Navigator & { deviceMemory?: number }).deviceMemory || 0,
  });
  const lowPower = tier === 'low';
  const lightSampleInterval = lowPower ? LOW_TIER_LIGHT_SAMPLE_MS : FULL_TIER_LIGHT_SAMPLE_MS;
  const lightSampleStep = lowPower ? LOW_TIER_SAMPLE_STEP : FULL_TIER_SAMPLE_STEP;
  const settings: CinemaSettings = {
    quality: options.quality || 'balanced',
    screenSpill: options.screenSpill ?? 1,
    lookSensitivity: options.lookSensitivity ?? 1,
    ambientMotion: options.ambientMotion ?? !reducedMotion,
    screenSize: THREE.MathUtils.clamp(options.screenSize ?? 1.25, 1, 1.8),
    ambilight: options.ambilight ?? false,
    screenFill: options.screenFill ?? false,
    // Any unknown or missing theme name falls back to 'theater'; external themes
    // (their own engine outside this module) build the theater scene here.
    theme: sceneThemeFor(normalizeCinemaTheme(options.theme ?? CINEMA_THEME_DEFAULT)),
  };
  const state: CinemaState = {
    ...DEFAULT_STATE,
    quality: settings.quality,
    screenSpill: settings.screenSpill,
    lookSensitivity: settings.lookSensitivity,
    ambientMotion: settings.ambientMotion,
    screenSize: settings.screenSize,
    ambilight: settings.ambilight,
    screenFill: settings.screenFill,
    theme: settings.theme,
  };

  const root = document.createElement('div');
  root.className = 'vanta-cinema';
  root.setAttribute('aria-hidden', 'true');
  container.appendChild(root);
  container.classList.add('vanta-cinema-host');

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      // MSAA is the single most expensive thing a phone GPU does here.
      antialias: !lowPower,
      alpha: false,
      powerPreference: 'high-performance',
      stencil: false,
      depth: true,
      preserveDrawingBuffer: false,
    });
  } catch (error) {
    root.remove();
    const wrapped = new Error(`Cinema Mode could not create a WebGL2 context: ${error instanceof Error ? error.message : String(error)}`);
    options.onError?.(wrapped);
    throw wrapped;
  }

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.82;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = lowPower ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
  // The auditorium is static apart from the movie screen, which casts no shadow.
  // The low tier therefore renders the shadow map once per scene change instead
  // of re-rendering the whole cast list every frame.
  renderer.shadowMap.autoUpdate = !lowPower;
  const invalidateShadows = () => {
    if (lowPower) renderer.shadowMap.needsUpdate = true;
  };
  // autoUpdate is off on the low tier, so the cached shadow map must be built at
  // least once before the first rendered frame.
  invalidateShadows();
  renderer.domElement.className = 'vanta-cinema-canvas';
  renderer.domElement.setAttribute('aria-label', 'Interactive three-dimensional cinema auditorium. Drag to look around.');
  root.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  // The camera planes are set by the active theme; the theater keeps 50/1/0.08/120.
  const camera = new THREE.PerspectiveCamera(50, 1, 0.08, 120);
  camera.rotation.order = 'YXZ';
  const viewportSize = () => ({
    width: Math.max(1, container.clientWidth || window.innerWidth || 1),
    height: Math.max(1, container.clientHeight || window.innerHeight || 1),
  });
  // Framing is aspect-correct, so the aspect has to be known before the first
  // seated fit rather than only after the first resize.
  {
    const initial = viewportSize();
    camera.aspect = initial.width / initial.height;
  }

  const blankTexture = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  blankTexture.needsUpdate = true;

  /**
   * Applies a theme's sky, fog and camera planes. A null environment means the
   * built-in theater, which keeps its exact historical values: background
   * 0x020203, FogExp2(0x030304, 0.009) and a near/far of 0.08/120.
   */
  const applyEnvironment = (environment: CinemaThemeEnvironment | null) => {
    if (!environment) {
      scene.background = new THREE.Color(0x020203);
      scene.fog = new THREE.FogExp2(0x030304, 0.009);
      camera.near = 0.08;
      camera.far = 120;
    } else {
      scene.background = new THREE.Color(environment.background as number);
      // `null` fog means the theme has none at all (space has no fog).
      scene.fog = environment.fog ? new THREE.FogExp2(environment.fog.color, environment.fog.density) : null;
      camera.near = environment.cameraNear;
      camera.far = environment.cameraFar;
    }
    camera.updateProjectionMatrix();
  };

  /**
   * Builds one theme's scene. The built-in theater path is unchanged; an extra
   * theme supplies its own builder through the registry.
   */
  const buildThemeScene = (theme: CinemaThemeName): CinemaScene => {
    const builder = resolveCinemaTheme(theme);
    if (builder) return builder(renderer, blankTexture, tier);
    return buildAuditorium(renderer, blankTexture, tier);
  };

  /**
   * Releases every geometry, material and texture a scene group owns. Used both
   * by a theme switch and by destroy(), so switching themes cannot leak. The
   * movie texture and the shared blank texture are owned by CinemaMode itself
   * and are never disposed here.
   */
  const disposeSceneContent = (target: CinemaScene) => {
    // Themes that own resources beyond the traversed scene release them here.
    target.dispose?.();
    const shared = new Set<THREE.Texture>([blankTexture]);
    if (videoTexture) shared.add(videoTexture);
    const geometries = new Set<THREE.BufferGeometry>();
    const sceneMaterials = new Set<THREE.Material>();
    const textures = new Set<THREE.Texture>();
    target.group.traverse((object) => {
      const owner = object as unknown as { geometry?: THREE.BufferGeometry; material?: THREE.Material | THREE.Material[] };
      if (owner.geometry) geometries.add(owner.geometry);
      const list = owner.material ? (Array.isArray(owner.material) ? owner.material : [owner.material]) : [];
      list.forEach((material) => sceneMaterials.add(material));
    });
    Object.values(target.materials?.textures || {}).forEach((texture) => textures.add(texture));
    geometries.forEach((geometry) => geometry.dispose());
    sceneMaterials.forEach((material) => {
      Object.values(material as unknown as Record<string, unknown>).forEach((value) => {
        if (value instanceof THREE.Texture) textures.add(value);
      });
      material.dispose();
    });
    textures.forEach((texture) => {
      if (!shared.has(texture)) texture.dispose();
    });
  };

  let auditorium: CinemaScene = buildThemeScene(settings.theme);
  applyEnvironment(resolveCinemaEnvironment(settings.theme));
  scene.add(auditorium.group);

  let video: HTMLVideoElement | null = null;
  let videoTexture: PlaybackOnlyVideoTexture | null = null;
  // Low tier only: downscales the presented frame before it becomes a texture.
  let downscaler: VideoFrameDownscaler | null = null;
  let downscalerDriven = false;
  let lastDrawnFrameTime = -1;
  let drawPresentedFrame: () => void = () => {};
  let videoAbort: AbortController | null = null;
  let trackCleanups: Array<() => void> = [];
  let ui: CinemaUIAdapter | null = null;
  let animationFrame = 0;
  let closeTimer = 0;
  let lastFrameTime = performance.now();
  let elapsed = 0;
  let lastStatePush = 0;
  let lastLightSample = 0;
  let frameCounter = 0;
  let fpsTimer = 0;
  let isClosing = false;
  let destroyed = false;
  let isDragging = false;
  let dragPointer = -1;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let lookYaw = 0;
  let lookPitch = 0;
  let targetLookYaw = 0;
  let targetLookPitch = 0;
  let baseYaw = 0;
  let basePitch = 0;
  let desiredBaseYaw = 0;
  let desiredBasePitch = 0;
  let desiredFov = 50;
  let fallbackElement: HTMLElement | null = null;
  let fallbackOriginalStyle = '';
  let sampleFailed = false;
  let nativeFullscreen = false;

  const desiredPosition = new THREE.Vector3();
  const screenTarget = new THREE.Vector3(0, 7.4, -20.4);
  /**
   * Framing data of the active theme. The theater keeps the historical values:
   * screen target 0/7.4/-20.4, 15.12 half width, 14.5/0.3 housing, riser slope
  0.54/2.12, rear margin 19.6 and a 32-unit pullback. A theme supplies its own
   * through resolveCinemaEnvironment. `screenTarget` is copied in place so the
   * vector identity never changes.
   */
  const framingForTheme = (environment: CinemaThemeEnvironment | null) => ({
    screenTarget: environment ? (environment.screenTarget as [number, number, number]) : ([0, 7.4, -20.4] as [number, number, number]),
    screenHalfWidth: environment ? environment.screenHalfWidth : CINEMA_SCREEN_HALF_WIDTH,
    housingTop: environment ? environment.housingTop : CINEMA_HOUSING_TOP_Y,
    housingBottom: environment ? environment.housingBottom : CINEMA_HOUSING_BOTTOM_Y,
    riserSlope: environment ? environment.riserSlope : CINEMA_RISER_SLOPE,
    rearBound: environment ? environment.rearBound : REAR_WALL_Z_MARGIN,
    maxPullback: environment ? environment.maxPullback : CINEMA_PORTRAIT_PULLBACK,
  });
  let framing = framingForTheme(resolveCinemaEnvironment(settings.theme));
  screenTarget.set(...framing.screenTarget);
  // Adopts a theme's screen target and framing geometry. Called once at start
  // and again after a theme switch.
  const applyThemeFraming = (theme: CinemaThemeName) => {
    framing = framingForTheme(resolveCinemaEnvironment(theme));
    screenTarget.set(...framing.screenTarget);
  };
  const sampledColor = new THREE.Color(0.55, 0.64, 0.82);
  const targetLightColor = sampledColor.clone();
  // Neutral wall spill, reused so sampling never allocates a Color per tick.
  const neutralSpillColor = new THREE.Color(0.55, 0.62, 0.75);
  let sampledLuminance = 0.35;
  let targetLuminance = 0.35;

  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = 24;
  sampleCanvas.height = 16;
  const sampleContext = sampleCanvas.getContext('2d', { willReadFrequently: true });

  const subtitleElement = document.createElement('div');
  subtitleElement.className = 'vanta-cinema-subtitle';
  subtitleElement.setAttribute('aria-live', 'off');
  root.appendChild(subtitleElement);

  // `keepLook` re-frames for a new aspect without discarding the viewer's drag
  // direction, which a mobile URL bar collapsing would otherwise reset.
  const setSeatTargets = (immediate = false, keepLook = false) => {
    const seat = auditorium.seats[state.seatIndex] || auditorium.seats[0];
    desiredPosition.set(...seat.eye);
    // The framing is aspect-correct, so it is recomputed on every seat,
    // screen-size and resize change rather than once per seat.
    // computeCinemaFraming reproduces the original seated fit (a 50-64 degree
    // vertical housing fit divided by the screen-size zoom) on landscape
    // viewports. On a portrait phone it additionally retreats the eye towards the
    // rear rows and floors the lens with the horizontal angle the movie screen
    // subtends, which is what used to be missing: the vertical field of view
    // stayed 50-64 degrees while the horizontal coverage collapsed.
    const sightlineX = screenTarget.x - desiredPosition.x;
    const sightlineZ = screenTarget.z - desiredPosition.z;
    const horizontal = Math.hypot(sightlineX, sightlineZ);
    const unitX = horizontal > 0.001 ? sightlineX / horizontal : 0;
    const unitZ = horizontal > 0.001 ? sightlineZ / horizontal : 0;
    // The eye may retreat only as far as the theme's rear bound along its own
    // sightline (the theater's rear wall, an open site's own horizon).
    const roomBehind = unitZ !== 0 ? (framing.rearBound - desiredPosition.z) / -unitZ : 0;
    const fit = computeCinemaFraming({
      eyeY: desiredPosition.y,
      distance: horizontal,
      aspect: camera.aspect,
      maxPullback: roomBehind > 0 ? Math.min(framing.maxPullback, roomBehind) : 0,
      halfWidth: framing.screenHalfWidth,
      housingTop: framing.housingTop,
      housingBottom: framing.housingBottom,
      riserSlope: framing.riserSlope,
    });
    if (fit.pullback > 0) {
      // Portrait framing: retreat along the seated sightline and lift the eye by
      // the riser slope, exactly as computeCinemaFraming assumed it would.
      desiredPosition.x -= unitX * fit.pullback;
      desiredPosition.z -= unitZ * fit.pullback;
      desiredPosition.y += fit.pullback * framing.riserSlope;
    }
    // Screen size zooms the seated view: a larger size narrows the field of view,
    // so the same screen fills more of the frame without touching the movie
    // source. The zoom is applied to the vertical fit first; the aspect floor
    // (zero on landscape) then guarantees a portrait phone cannot crop the movie.
    const zoomedFov = THREE.MathUtils.clamp(fit.verticalFov / settings.screenSize, CINEMA_FOV_MIN, fit.maxFov);
    desiredFov = THREE.MathUtils.clamp(Math.max(zoomedFov, fit.horizontalFov), CINEMA_FOV_MIN, fit.maxFov);
    desiredBaseYaw = seat.yaw;
    desiredBasePitch = Math.atan2(
      screenTarget.y - desiredPosition.y,
      Math.hypot(screenTarget.x - desiredPosition.x, screenTarget.z - desiredPosition.z),
    );
    if (!keepLook) {
      targetLookYaw = 0;
      targetLookPitch = 0;
    }
    if (immediate || reducedMotion) {
      camera.position.copy(desiredPosition);
      baseYaw = desiredBaseYaw;
      basePitch = desiredBasePitch;
      lookYaw = targetLookYaw;
      lookPitch = targetLookPitch;
      camera.fov = desiredFov;
      camera.updateProjectionMatrix();
      camera.rotation.set(basePitch, baseYaw, 0);
    }
  };
  setSeatTargets(true);
  // The entrance begins behind the rear row and gently settles into the selected seat.
  camera.position.set(0, 9.4, 20.2);

  const readVideoState = () => {
    if (!video) {
      state.playing = false;
      state.currentTime = 0;
      state.duration = 0;
      state.buffered = 0;
      state.videoWidth = 0;
      state.videoHeight = 0;
      state.textureMode = fallbackElement ? 'native-fallback' : 'none';
      return;
    }
    state.playing = !video.paused && !video.ended;
    state.currentTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    state.duration = Number.isFinite(video.duration) ? video.duration : 0;
    state.volume = video.volume;
    state.muted = video.muted;
    state.playbackRate = video.playbackRate;
    state.videoWidth = video.videoWidth;
    state.videoHeight = video.videoHeight;
    state.textureMode = videoTexture ? 'video' : fallbackElement ? 'native-fallback' : 'none';
    state.buffered = 0;
    try {
      for (let i = 0; i < video.buffered.length; i += 1) {
        if (video.buffered.start(i) <= video.currentTime + 0.5 && video.buffered.end(i) >= video.currentTime) {
          state.buffered = video.buffered.end(i);
          break;
        }
        if (i === video.buffered.length - 1) state.buffered = video.buffered.end(i);
      }
    } catch {
      // Some MSE implementations briefly invalidate ranges during a seek.
    }
  };

  const pushState = () => {
    if (destroyed) return;
    readVideoState();
    state.quality = settings.quality;
    state.screenSpill = settings.screenSpill;
    state.lookSensitivity = settings.lookSensitivity;
    state.ambientMotion = settings.ambientMotion;
    state.screenSize = settings.screenSize;
    state.ambilight = settings.ambilight;
    state.screenFill = settings.screenFill;
    state.theme = settings.theme;
    const fullscreenElement = document.fullscreenElement;
    state.fullscreen = nativeFullscreen || fullscreenElement === container || fullscreenElement === root || Boolean(fullscreenElement?.contains(container));
    ui?.update(state);
    options.onState?.({ ...state });
  };

  const updateSubtitle = () => {
    const externalText = options.getSubtitleText?.() || '';
    const externalLanguage = options.getSubtitleLanguage?.() || '';
    if (externalText || (externalLanguage && externalLanguage !== 'off')) {
      state.subtitleLanguage = externalLanguage || 'on';
      state.subtitle = externalText;
      if (subtitleElement.textContent !== externalText) subtitleElement.textContent = externalText;
      subtitleElement.classList.toggle('has-text', Boolean(externalText));
      return;
    }
    if (!video) {
      state.subtitle = '';
      state.subtitleLanguage = 'off';
      subtitleElement.textContent = '';
      return;
    }
    const cues: string[] = [];
    let language = 'off';
    for (let i = 0; i < video.textTracks.length; i += 1) {
      const track = video.textTracks[i];
      if (track.mode !== 'showing') continue;
      language = track.language || track.label || 'on';
      if (track.activeCues) {
        for (let c = 0; c < track.activeCues.length; c += 1) {
          const text = (track.activeCues[c] as VTTCue | undefined)?.text;
          if (text) cues.push(text.replace(/<[^>]*>/g, ''));
        }
      }
    }
    state.subtitleLanguage = language;
    state.subtitle = cues.join('\n');
    if (subtitleElement.textContent !== state.subtitle) subtitleElement.textContent = state.subtitle;
    subtitleElement.classList.toggle('has-text', Boolean(state.subtitle));
  };

  const bindTextTracks = () => {
    trackCleanups.forEach((cleanup) => cleanup());
    trackCleanups = [];
    if (!video) return;
    const bindTrack = (track: TextTrack) => {
      track.addEventListener('cuechange', updateSubtitle);
      trackCleanups.push(() => track.removeEventListener('cuechange', updateSubtitle));
    };
    for (let i = 0; i < video.textTracks.length; i += 1) bindTrack(video.textTracks[i]);
    const onAddTrack = (event: TrackEvent) => {
      if (event.track && 'cues' in event.track) bindTrack(event.track as TextTrack);
      updateSubtitle();
    };
    video.textTracks.addEventListener('addtrack', onAddTrack);
    video.textTracks.addEventListener('removetrack', updateSubtitle);
    video.textTracks.addEventListener('change', updateSubtitle);
    trackCleanups.push(() => {
      video?.textTracks.removeEventListener('addtrack', onAddTrack);
      video?.textTracks.removeEventListener('removetrack', updateSubtitle);
      video?.textTracks.removeEventListener('change', updateSubtitle);
    });
    updateSubtitle();
  };

  const onMetadata = () => {
    if (!video) return;
    if (video.videoWidth && video.videoHeight) {
      auditorium.setVideoAspect(video.videoWidth / video.videoHeight);
    }
    pushState();
  };

  const attachVideo = (nextVideo: HTMLVideoElement | null) => {
    videoAbort?.abort();
    videoAbort = null;
    trackCleanups.forEach((cleanup) => cleanup());
    trackCleanups = [];
    if (videoTexture) {
      videoTexture.dispose();
      videoTexture = null;
    }
    downscaler?.dispose();
    downscaler = null;
    downscalerDriven = false;
    lastDrawnFrameTime = -1;
    drawPresentedFrame = () => {};
    video = nextVideo;
    auditorium.screenMaterial.map = blankTexture;
    auditorium.screenMaterial.needsUpdate = true;
    if (!video) {
      subtitleElement.textContent = '';
      pushState();
      return;
    }

    // This is the only movie texture. It reads VANTA's existing element directly,
    // including native HLS, hls.js/MSE, DASH, blob URLs and local file URLs.
    // On the low tier the source is instead a canvas the frame is downscaled
    // into, so a 4K decode never uploads ~8.3M pixels per presented frame.
    if (lowPower) {
      downscaler = new VideoFrameDownscaler(video);
      if (video.videoWidth && video.videoHeight) downscaler.syncSize(video.videoWidth, video.videoHeight);
    }
    // The texture source is the capped canvas on the low tier and the movie
    // element itself everywhere else, so desktop uploads are unchanged. The cast
    // only satisfies the HTMLVideoElement constructor signature of VideoTexture.
    const textureSource = downscaler ? (downscaler.canvas as unknown as HTMLVideoElement) : video;
    videoTexture = new PlaybackOnlyVideoTexture(textureSource);
    videoTexture.colorSpace = THREE.SRGBColorSpace;
    videoTexture.minFilter = THREE.LinearFilter;
    videoTexture.magFilter = THREE.LinearFilter;
    videoTexture.generateMipmaps = false;
    videoTexture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    // The downscaler drives the upload per presented frame, so the legacy
    // every-animation-frame branch in update() must stay out of the way.
    videoTexture.frameDriven = Boolean(downscaler);
    auditorium.screenMaterial.map = videoTexture;
    auditorium.screenMaterial.needsUpdate = true;
    if (video.videoWidth && video.videoHeight) onMetadata();

    videoAbort = new AbortController();
    const signal = videoAbort.signal;
    const events = ['play', 'pause', 'ended', 'timeupdate', 'durationchange', 'volumechange', 'ratechange', 'progress', 'seeking', 'seeked', 'loadeddata', 'canplay', 'emptied'];
    events.forEach((name) => video!.addEventListener(name, pushState, { signal }));
    // On the low tier the texture source is the downscaled canvas, so the frame
    // has to be blitted before it is uploaded. One draw per newly presented
    // video frame mirrors PlaybackOnlyVideoTexture's redundant-upload rule;
    // WebViews without requestVideoFrameCallback fall back to drawPresentedFrame
    // being called from the render loop whenever the frame time advances.
    const drawDownscaledFrame = () => {
      if (!downscaler || !videoTexture) return false;
      if (!downscaler.draw()) return false;
      videoTexture.needsUpdate = true;
      return true;
    };
    drawPresentedFrame = () => {
      if (!downscalerDriven) drawDownscaledFrame();
    };
    if (downscaler) {
      downscalerDriven = downscaler.trackPresentedFrames(() => {
        drawDownscaledFrame();
      });
    }
    const uploadPresentedFrame = () => {
      // A paused movie still needs one upload after initial data or a seek.
      // Continuous paused uploads remain disabled in PlaybackOnlyVideoTexture.
      if (!video || video.readyState < 2 || !videoTexture) return;
      if (downscaler) {
        // The texture source is the canvas, so re-blit the frame before the
        // upload is flagged; the callback loop covers continuous playback.
        drawDownscaledFrame();
        return;
      }
      videoTexture.needsUpdate = true;
    };
    video.addEventListener('loadeddata', uploadPresentedFrame, { signal });
    video.addEventListener('canplay', uploadPresentedFrame, { signal });
    video.addEventListener('seeked', uploadPresentedFrame, { signal });
    video.addEventListener('loadedmetadata', onMetadata, { signal });
    video.addEventListener('error', () => {
      const mediaError = video?.error;
      options.onError?.(new Error(mediaError?.message || `The active movie reported media error code ${mediaError?.code || 'unknown'}.`));
      pushState();
    }, { signal });
    bindTextTracks();
    pushState();
  };

  const restoreFallback = () => {
    if (!fallbackElement) return;
    fallbackElement.style.cssText = fallbackOriginalStyle;
  };

  const setFallbackElement = (element: HTMLElement | null) => {
    restoreFallback();
    fallbackElement = element;
    fallbackOriginalStyle = element?.style.cssText || '';
    if (!element) root.classList.remove('has-native-fallback');
    pushState();
  };

  const layoutNativeFallback = () => {
    if (!fallbackElement || videoTexture || !state.isOpen || isClosing) {
      if (fallbackElement && !isClosing) restoreFallback();
      return;
    }
    auditorium.videoMesh.updateWorldMatrix(true, false);
    const corners = [
      new THREE.Vector3(-0.5, -0.5, 0),
      new THREE.Vector3(0.5, -0.5, 0),
      new THREE.Vector3(0.5, 0.5, 0),
      new THREE.Vector3(-0.5, 0.5, 0),
    ].map((point) => point.applyMatrix4(auditorium.videoMesh.matrixWorld).project(camera));
    const width = root.clientWidth;
    const height = root.clientHeight;
    const xs = corners.map((point) => (point.x * 0.5 + 0.5) * width);
    const ys = corners.map((point) => (-point.y * 0.5 + 0.5) * height);
    const left = Math.max(0, Math.min(...xs));
    const right = Math.min(width, Math.max(...xs));
    const top = Math.max(0, Math.min(...ys));
    const bottom = Math.min(height, Math.max(...ys));
    const style = fallbackElement.style;
    style.position = 'fixed';
    style.left = `${left}px`;
    style.top = `${top}px`;
    style.width = `${Math.max(1, right - left)}px`;
    style.height = `${Math.max(1, bottom - top)}px`;
    style.margin = '0';
    style.maxWidth = 'none';
    style.maxHeight = 'none';
    style.objectFit = 'contain';
    style.zIndex = '2147483645';
    style.background = '#000';
    style.visibility = corners.every((point) => point.z > -1 && point.z < 1) ? 'visible' : 'hidden';
    root.classList.add('has-native-fallback');
  };

  const updateScreenLight = (now: number) => {
    if (video && state.playing && video.readyState >= 2 && now - lastLightSample > lightSampleInterval && sampleContext && !sampleFailed) {
      lastLightSample = now;
      try {
        sampleContext.drawImage(video, 0, 0, sampleCanvas.width, sampleCanvas.height);
        const pixels = sampleContext.getImageData(0, 0, sampleCanvas.width, sampleCanvas.height).data;
        let r = 0;
        let g = 0;
        let b = 0;
        let count = 0;
        // The low tier reads a coarser stride: the spill light is a blurred
        // ambient approximation, so fewer samples are indistinguishable.
        for (let i = 0; i < pixels.length; i += lightSampleStep) {
          r += pixels[i];
          g += pixels[i + 1];
          b += pixels[i + 2];
          count += 1;
        }
        if (count) {
          targetLightColor.setRGB(r / count / 255, g / count / 255, b / count / 255, THREE.SRGBColorSpace);
          // Only a near-black frame is pulled towards the neutral ambient: an
          // unconditional 0.24 desaturation washed every sampled tint towards
          // blue-grey and was part of why a bright film turned the room white.
          // A normal frame keeps its full sampled saturation.
          const sampleLuminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / count / 255;
          if (sampleLuminance < LOW_LUMINANCE_NEUTRAL_MIX) {
            targetLightColor.lerp(neutralSpillColor, 0.24);
          }
          targetLuminance = Math.min(1, sampleLuminance);
        }
      } catch {
        // A cross-origin movie without CORS cannot be sampled. Never retry every
        // frame and never bypass provider restrictions; retain neutral spill.
        sampleFailed = true;
        targetLightColor.set(0x8b9aba);
        const error = new Error('This movie is origin-tainted and cannot be used as a WebGL VideoTexture. Enable CORS before loading the source, or keep the native player. Playback has not been reloaded.');
        options.onTextureUnavailable?.(error);
      }
    }
    sampledColor.lerp(targetLightColor, 0.045);
    sampledLuminance = THREE.MathUtils.lerp(sampledLuminance, targetLuminance, 0.045);
    auditorium.setScreenIllumination(sampledColor, sampledLuminance, state.playing, settings.screenSpill);
  };

  const positionSubtitle = () => {
    if (!state.subtitle || !state.isOpen) return;
    auditorium.videoMesh.updateWorldMatrix(true, false);
    const point = new THREE.Vector3(0, -0.41, 0.04).applyMatrix4(auditorium.videoMesh.matrixWorld).project(camera);
    const left = new THREE.Vector3(-0.5, 0, 0).applyMatrix4(auditorium.videoMesh.matrixWorld).project(camera);
    const right = new THREE.Vector3(0.5, 0, 0).applyMatrix4(auditorium.videoMesh.matrixWorld).project(camera);
    const width = root.clientWidth;
    const height = root.clientHeight;
    const screenWidth = Math.abs(right.x - left.x) * width * 0.5;
    subtitleElement.style.left = `${(point.x * 0.5 + 0.5) * width}px`;
    subtitleElement.style.top = `${(-point.y * 0.5 + 0.5) * height}px`;
    subtitleElement.style.fontSize = `${THREE.MathUtils.clamp(screenWidth * 0.023, 13, 38)}px`;
    subtitleElement.style.maxWidth = `${Math.min(width * 0.8, screenWidth * 0.84)}px`;
    subtitleElement.style.visibility = point.z > -1 && point.z < 1 && screenWidth > 20 ? 'visible' : 'hidden';
  };

  const render = (now: number) => {
    if (!state.isOpen || destroyed) return;
    animationFrame = requestAnimationFrame(render);
    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
    lastFrameTime = now;
    elapsed += dt;
    frameCounter += 1;
    fpsTimer += dt;
    if (fpsTimer >= 1) {
      state.fps = Math.round(frameCounter / fpsTimer);
      frameCounter = 0;
      fpsTimer = 0;
    }

    const positionDamping = reducedMotion ? 1 : 1 - Math.exp(-dt * 3.1);
    const lookDamping = reducedMotion ? 1 : 1 - Math.exp(-dt * 10);
    camera.position.lerp(desiredPosition, positionDamping);
    const yawDelta = Math.atan2(Math.sin(desiredBaseYaw - baseYaw), Math.cos(desiredBaseYaw - baseYaw));
    baseYaw += yawDelta * positionDamping;
    basePitch = THREE.MathUtils.lerp(basePitch, desiredBasePitch, positionDamping);
    lookYaw = THREE.MathUtils.lerp(lookYaw, targetLookYaw, lookDamping);
    lookPitch = THREE.MathUtils.lerp(lookPitch, targetLookPitch, lookDamping);
    const breathing = settings.ambientMotion && !isDragging ? Math.sin(elapsed * 0.47) * 0.0012 : 0;
    camera.rotation.set(basePitch + lookPitch + breathing, baseYaw + lookYaw, 0);
    if (Math.abs(camera.fov - desiredFov) > 0.005) {
      camera.fov = THREE.MathUtils.lerp(camera.fov, desiredFov, positionDamping);
      camera.updateProjectionMatrix();
    }

    readVideoState();
    // Fallback for WebViews without requestVideoFrameCallback: downscale the
    // frame only when the presented time actually advanced.
    if (downscaler && !downscalerDriven && video && video.currentTime !== lastDrawnFrameTime) {
      lastDrawnFrameTime = video.currentTime;
      drawPresentedFrame();
    }
    updateScreenLight(now);
    auditorium.update(elapsed, settings.ambientMotion);
    positionSubtitle();
    layoutNativeFallback();
    renderer.render(scene, camera);

    if (now - lastStatePush > 180) {
      lastStatePush = now;
      updateSubtitle();
      pushState();
    }
  };

  const resize = () => {
    const { width, height } = viewportSize();
    const dpr = window.devicePixelRatio || 1;
    // The full tier keeps the historical ratios. The low tier additionally caps
    // the ratio and the total shaded pixels (see computeRenderPixelRatio).
    const ratio = computeRenderPixelRatio({ quality: settings.quality, tier, dpr, width, height });
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    const nextAspect = width / height;
    if (Math.abs(nextAspect - camera.aspect) > 1e-4) {
      camera.aspect = nextAspect;
      camera.updateProjectionMatrix();
      // The seated lens is aspect-correct, so a rotation or window resize has to
      // re-evaluate the framing instead of only the projection matrix.
      setSeatTargets(false, true);
    }
  };

  const setQuality = (quality: CinemaQuality) => {
    settings.quality = quality;
    // The low tier caps the shadow map regardless of the selected quality, so a
    // phone never allocates the 2048x2048 map.
    auditorium.setQuality(quality, shadowMapSizeFor({ quality, tier }));
    invalidateShadows();
    resize();
    pushState();
  };

  const setSeat = (seatIndex: number, immediate = false) => {
    const safeIndex = THREE.MathUtils.clamp(Math.round(seatIndex), 0, auditorium.seats.length - 1);
    state.seatIndex = safeIndex;
    state.seatLabel = auditorium.seats[safeIndex].label;
    setSeatTargets(immediate);
    pushState();
  };

  /**
   * Tears down the current theme scene and builds the requested one. Everything
   * the renderer or the host holds per scene is re-applied afterwards: the video
   * texture map, the aspect, the quality/shadow cap, the pixel ratio and the
   * seat framing, and the disposed scene's resources are released so a switch
   * cannot leak geometries, materials or textures.
   */
  const applyTheme = (theme: CinemaThemeName, immediate = false) => {
    const next = sceneThemeFor(normalizeCinemaTheme(theme));
    if (next === settings.theme) return;
    settings.theme = next;
    state.theme = next;
    const previous = auditorium;
    scene.remove(previous.group);
    disposeSceneContent(previous);
    applyEnvironment(resolveCinemaEnvironment(next));
    applyThemeFraming(next);
    auditorium = buildThemeScene(next);
    scene.add(auditorium.group);
    // Re-bind the movie surface, if a movie is attached, and re-apply the
    // sizing/quality the host had already chosen.
    auditorium.screenMaterial.map = videoTexture || blankTexture;
    auditorium.screenMaterial.needsUpdate = true;
    if (video && video.videoWidth && video.videoHeight) {
      auditorium.setVideoAspect(video.videoWidth / video.videoHeight);
    }
    setQuality(settings.quality);
    // The old seat index belongs to the old scene: clamp to the new seat list.
    setSeat(Math.min(state.seatIndex, auditorium.seats.length - 1), immediate);
    invalidateShadows();
    resize();
    pushState();
  };

  const updatePlaybackState = (patch: CinemaPlaybackPatch) => {
    if (!video) return;
    if (patch.volume !== undefined) video.volume = THREE.MathUtils.clamp(patch.volume, 0, 1);
    if (patch.muted !== undefined) video.muted = patch.muted;
    if (patch.playbackRate !== undefined) video.playbackRate = THREE.MathUtils.clamp(patch.playbackRate, 0.25, 4);
    if (patch.currentTime !== undefined && Number.isFinite(video.duration)) {
      video.currentTime = THREE.MathUtils.clamp(patch.currentTime, 0, video.duration);
    }
    if (patch.playing === true) {
      video.play().catch((error: Error) => options.onError?.(new Error(`Playback could not start: ${error.message}`)));
    } else if (patch.playing === false) {
      video.pause();
    }
    pushState();
  };

  const requestFullscreen = async () => {
    const next = !document.fullscreenElement;
    if (options.onFullscreenRequest) {
      const handled = await options.onFullscreenRequest(next);
      if (handled) {
        nativeFullscreen = next;
        pushState();
        return;
      }
    }
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        const request = container.requestFullscreen?.bind(container) ?? root.requestFullscreen?.bind(root);
        if (!request) throw new Error('The DOM Fullscreen API is unavailable. Supply onFullscreenRequest for the Tauri window.');
        await request();
      }
      nativeFullscreen = false;
    } catch (error) {
      options.onError?.(new Error(`Fullscreen was declined by the WebView: ${error instanceof Error ? error.message : String(error)}`));
    }
    pushState();
  };

  const open = () => {
    if (destroyed || state.isOpen) return;
    window.clearTimeout(closeTimer);
    isClosing = false;
    state.isOpen = true;
    root.classList.remove('is-closing');
    root.classList.add('is-open', 'is-entering');
    root.setAttribute('aria-hidden', 'false');
    ui?.setVisible(true);
    setSeatTargets(false);
    resize();
    invalidateShadows();
    lastFrameTime = performance.now();
    animationFrame = requestAnimationFrame(render);
    window.setTimeout(() => root.classList.remove('is-entering'), reducedMotion ? 20 : 1150);
    pushState();
  };

  const close = () => {
    if (!state.isOpen || isClosing || destroyed) return;
    isClosing = true;
    root.classList.add('is-closing');
    root.classList.remove('is-entering');
    ui?.setVisible(false);
    restoreFallback();
    const finish = () => {
      state.isOpen = false;
      isClosing = false;
      cancelAnimationFrame(animationFrame);
      root.classList.remove('is-open', 'is-closing');
      root.setAttribute('aria-hidden', 'true');
      subtitleElement.classList.remove('has-text');
      pushState();
      options.onExit?.();
    };
    closeTimer = window.setTimeout(finish, reducedMotion ? 10 : 380);
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    isDragging = true;
    dragPointer = event.pointerId;
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
    renderer.domElement.setPointerCapture(event.pointerId);
    renderer.domElement.classList.add('is-dragging');
  };
  const onPointerMove = (event: PointerEvent) => {
    ui?.element.dispatchEvent(new Event('vanta-cinema-activity'));
    if (!isDragging || event.pointerId !== dragPointer) return;
    const dx = event.clientX - lastPointerX;
    const dy = event.clientY - lastPointerY;
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
    const sensitivity = settings.lookSensitivity * 0.00225;
    targetLookYaw = THREE.MathUtils.clamp(targetLookYaw - dx * sensitivity, -2.35, 2.35);
    targetLookPitch = THREE.MathUtils.clamp(targetLookPitch - dy * sensitivity, -0.72, 0.72);
  };
  const onPointerUp = (event: PointerEvent) => {
    if (event.pointerId !== dragPointer) return;
    isDragging = false;
    dragPointer = -1;
    renderer.domElement.classList.remove('is-dragging');
    if (renderer.domElement.hasPointerCapture(event.pointerId)) renderer.domElement.releasePointerCapture(event.pointerId);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!state.isOpen || options.keyboardControls === false || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
    const current = state.seatIndex;
    switch (event.code) {
      case 'Space':
        event.preventDefault();
        updatePlaybackState({ playing: !state.playing });
        break;
      case 'ArrowLeft': event.preventDefault(); setSeat(current - 1); break;
      case 'ArrowRight': event.preventDefault(); setSeat(current + 1); break;
      case 'ArrowUp': event.preventDefault(); setSeat(current - 22); break;
      case 'ArrowDown': event.preventDefault(); setSeat(current + 22); break;
      case 'KeyF': event.preventDefault(); void requestFullscreen(); break;
      case 'KeyM': event.preventDefault(); updatePlaybackState({ muted: !state.muted }); break;
      case 'KeyR': event.preventDefault(); setSeat(current); break;
      case 'Escape':
        if (!document.fullscreenElement) {
          event.preventDefault();
          close();
        }
        break;
    }
  };

  const onFullscreenChange = () => {
    resize();
    pushState();
  };
  const onContextLost = (event: Event) => {
    event.preventDefault();
    options.onError?.(new Error('The WebGL context was lost. The original movie element is still playing; close and reopen Cinema Mode or use the native player.'));
  };

  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  renderer.domElement.addEventListener('pointermove', onPointerMove);
  renderer.domElement.addEventListener('pointerup', onPointerUp);
  renderer.domElement.addEventListener('pointercancel', onPointerUp);
  renderer.domElement.addEventListener('webglcontextlost', onContextLost);
  window.addEventListener('keydown', onKeyDown);
  document.addEventListener('fullscreenchange', onFullscreenChange);
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);

  if (options.controls !== false) {
    ui = createCinemaUI(auditorium.seats, {
      onPlayPause: () => updatePlaybackState({ playing: !state.playing }),
      onSeek: (currentTime) => updatePlaybackState({ currentTime }),
      onVolume: (volume) => updatePlaybackState({ volume, muted: false }),
      onMute: () => updatePlaybackState({ muted: !state.muted }),
      onRate: (playbackRate) => updatePlaybackState({ playbackRate }),
      onExit: close,
      onFullscreen: () => void requestFullscreen(),
      onSeat: setSeat,
      onQuality: setQuality,
      onSpill: (screenSpill) => { settings.screenSpill = screenSpill; pushState(); },
      onSensitivity: (lookSensitivity) => { settings.lookSensitivity = lookSensitivity; pushState(); },
      onAmbientMotion: (ambientMotion) => { settings.ambientMotion = ambientMotion; pushState(); },
      onSubtitle: (language) => {
        if (options.onSubtitleRequest) {
          options.onSubtitleRequest(language);
          updateSubtitle();
          pushState();
          return;
        }
        if (!video) return;
        let selected = false;
        for (let i = 0; i < video.textTracks.length; i += 1) {
          const track = video.textTracks[i];
          const match = language !== 'off' && !selected && (track.language === language || (!track.language && i === 0));
          track.mode = match ? 'showing' : 'disabled';
          if (match) selected = true;
        }
        updateSubtitle();
        pushState();
      },
      onResetView: () => setSeat(state.seatIndex),
    }, options.uiMode || 'full');
    root.appendChild(ui.element);
  }

  setQuality(settings.quality);
  setFallbackElement(options.fallbackElement || null);
  attachVideo(options.videoElement || null);
  ui?.setTitle(options.title || 'Now playing');
  resize();

  const api: CinemaMode = {
    open,
    close,
    toggle: () => (state.isOpen ? close() : open()),
    setVideo: attachVideo,
    setFallbackElement,
    setTitle: (title) => ui?.setTitle(title),
    updatePlaybackState,
    setSeat,
    setQuality,
    setSettings: (patch) => {
      if (patch.screenSpill !== undefined) settings.screenSpill = THREE.MathUtils.clamp(patch.screenSpill, 0, 1.5);
      if (patch.lookSensitivity !== undefined) settings.lookSensitivity = THREE.MathUtils.clamp(patch.lookSensitivity, 0.3, 2);
      if (patch.ambientMotion !== undefined) settings.ambientMotion = patch.ambientMotion;
      if (patch.screenSize !== undefined) {
        settings.screenSize = THREE.MathUtils.clamp(patch.screenSize, 1, 1.8);
        setSeatTargets();
      }
      // Ambilight and fill-screen exist only in the IMAX scene; the classic room remembers them.
      if (patch.ambilight !== undefined) settings.ambilight = patch.ambilight;
      if (patch.screenFill !== undefined) settings.screenFill = patch.screenFill;
      if (patch.theme !== undefined) {
        // The theme name is clamped to a known theme with a 'theater' fallback,
        // then routed to a scene this module can build. An unchanged name is a
        // no-op; a new one rebuilds the scene.
        const next = sceneThemeFor(normalizeCinemaTheme(patch.theme));
        if (next !== settings.theme) applyTheme(next);
      }
      pushState();
    },
    setSubtitleTrack: (language) => {
      if (!video) return;
      let selected = false;
      for (let i = 0; i < video.textTracks.length; i += 1) {
        const track = video.textTracks[i];
        const match: boolean = language !== 'off' && !selected && (track.language === language || track.label === language);
        track.mode = match ? 'showing' : 'disabled';
        selected ||= match;
      }
      updateSubtitle();
      pushState();
    },
    resize,
    requestFullscreen,
    getState: () => ({ ...state }),
    getSeats: () => auditorium.seats,
    getSightlineReport: () => ({ ...auditorium.sightlineReport }),
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      window.clearTimeout(closeTimer);
      cancelAnimationFrame(animationFrame);
      videoAbort?.abort();
      trackCleanups.forEach((cleanup) => cleanup());
      restoreFallback();
      resizeObserver.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointercancel', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      ui?.destroy();
      downscaler?.dispose();
      downscaler = null;
      videoTexture?.dispose();
      // The theme scene releases its own resources (a theme may expose dispose(),
      // which is called defensively so a scene object without one still works),
      // then the shared textures go.
      disposeSceneContent(auditorium);
      blankTexture.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      root.remove();
      container.classList.remove('vanta-cinema-host');
    },
  };

  if (options.autoOpen) open();
  return api;
}
