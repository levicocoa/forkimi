import type * as THREE from 'three';

export type CinemaQuality = 'low' | 'balanced' | 'high';

/**
 * Theme name accepted by the cinema settings. The list itself lives in
 * `cinema/themes/index.ts`; this is only the type used by settings and state.
 */
export type CinemaThemeName = 'theater' | 'moon' | 'imax';

export interface CinemaSeat {
  index: number;
  row: number;
  rowLabel: string;
  number: number;
  label: string;
  position: [number, number, number];
  eye: [number, number, number];
  yaw: number;
}

export interface CinemaPlaybackPatch {
  playing?: boolean;
  currentTime?: number;
  volume?: number;
  muted?: boolean;
  playbackRate?: number;
}

export interface CinemaSettings {
  quality: CinemaQuality;
  screenSpill: number;
  lookSensitivity: number;
  ambientMotion: boolean;
  /** Apparent screen size: 1 = original framing, higher = larger movie screen. */
  screenSize: number;
  /** Philips-style Ambilight: edge colours of the movie wash the walls and ceiling. Off by default. */
  ambilight: boolean;
  /** IMAX picture: false = fit (whole movie with bars), true = fill (crop edges, cover 100% of the screen). */
  screenFill: boolean;
  /** Which cinema theme builds the scene. Unknown names fall back to 'theater'. */
  theme: CinemaThemeName;
}

/**
 * Everything a theme supplies for its scene. `background`, `fog` and the camera
 * near/far planes are theme data, so a theme can be as different from the
 * theater as open space is from a room. `fog: null` means the theme has no fog
 * at all (space has none). The framing fields describe where the seated camera
 * looks and how far it may retreat, so both themes share the same aspect-correct
 * framing maths without sharing geometry.
 */
export interface CinemaThemeEnvironment {
  background: number | THREE.Color | THREE.Texture | null;
  fog: { color: number; density: number } | null;
  cameraNear: number;
  cameraFar: number;
  /** Point the seated camera aims at, in world units. */
  screenTarget: [number, number, number];
  /** Half-width of the widest screen, used by the portrait framing floor. */
  screenHalfWidth: number;
  /** Top and bottom of the screen housing, used for the seated vertical fit. */
  housingTop: number;
  housingBottom: number;
  /** Furthest z the camera may retreat to behind the seats. */
  rearBound: number;
  /** Eye lift per unit of portrait pullback. */
  riserSlope: number;
  /** Hard cap on the portrait pullback. */
  maxPullback: number;
}

/** One scenery object a theme builds. The theater's auditorium matches it. */
export interface CinemaScene {
  group: THREE.Group;
  seats: CinemaSeat[];
  sightlineReport: import('./sightlines').SightlineReport;
  /** Unit-sized screen mesh whose local X/Y span +-0.5 so `scale` maps it to the real size. */
  videoMesh: THREE.Mesh;
  screenMaterial: THREE.MeshBasicMaterial;
  screenLight: THREE.RectAreaLight;
  setVideoAspect: (aspect: number) => void;
  setQuality: (quality: CinemaQuality, shadowCap?: number) => void;
  setScreenIllumination: (color: THREE.Color, luminance: number, playing: boolean, spill: number) => void;
  update: (time: number, ambientMotion: boolean) => void;
  ledMaterial: THREE.ShaderMaterial;
  materials: { textures: Record<string, THREE.Texture> };
  /** Optional: themes that own extra resources release them here. */
  dispose?: () => void;
}

export interface CinemaState {
  isOpen: boolean;
  playing: boolean;
  currentTime: number;
  duration: number;
  buffered: number;
  volume: number;
  muted: boolean;
  playbackRate: number;
  videoWidth: number;
  videoHeight: number;
  seatIndex: number;
  seatLabel: string;
  fullscreen: boolean;
  quality: CinemaQuality;
  screenSpill: number;
  lookSensitivity: number;
  ambientMotion: boolean;
  /** Apparent screen size: 1 = original framing, higher = larger movie screen. */
  screenSize: number;
  /** Ambilight toggle state (off by default). */
  ambilight: boolean;
  /** IMAX picture mode: false = fit with bars, true = fill the whole screen (crop edges). */
  screenFill: boolean;
  /** Active cinema theme. */
  theme: CinemaThemeName;
  subtitle: string;
  subtitleLanguage: string;
  textureMode: 'video' | 'native-fallback' | 'none';
  fps: number;
}

export interface CinemaModeOptions {
  /** The exact element VANTA already uses. Its src, HLS/MSE session and audio graph are never replaced. */
  videoElement?: HTMLVideoElement | null;
  /** A full-size host element. The module appends its own canvas and controls here. */
  container: HTMLElement;
  /** Optional iframe/native player used only when a VideoTexture is not possible. */
  fallbackElement?: HTMLElement | null;
  title?: string;
  controls?: boolean;
  /** full: built-in transport; view: camera/seat/exit UI while VANTA keeps its native controls. */
  uiMode?: 'full' | 'view';
  /** Disable when the host already owns global playback keyboard shortcuts. */
  keyboardControls?: boolean;
  /** Adapters for players such as forkimi that parse WebVTT into their own cue overlay. */
  getSubtitleText?: () => string;
  getSubtitleLanguage?: () => string;
  onSubtitleRequest?: (language: string) => void;
  autoOpen?: boolean;
  quality?: CinemaQuality;
  screenSpill?: number;
  lookSensitivity?: number;
  ambientMotion?: boolean;
  /** Initial apparent screen size (1 = original framing, default 1.25). */
  screenSize?: number;
  /** Philips-style Ambilight around the room (default false). */
  ambilight?: boolean;
  /** Start with the picture filling 100% of the screen (crop edges, default false = fit with bars). */
  screenFill?: boolean;
  /** Initial cinema theme; unknown values fall back to 'theater'. */
  theme?: string;
  onExit?: () => void;
  onState?: (state: CinemaState) => void;
  onError?: (error: Error) => void;
  /** Called once when the media is origin-tainted and cannot be sampled/textured safely. */
  onTextureUnavailable?: (error: Error) => void;
  /** Optional Tauri adapter. Return true when the host handled fullscreen itself. */
  onFullscreenRequest?: (fullscreen: boolean) => boolean | Promise<boolean>;
}

export interface CinemaMode {
  open: () => void;
  close: () => void;
  toggle: () => void;
  setVideo: (video: HTMLVideoElement | null) => void;
  setFallbackElement: (element: HTMLElement | null) => void;
  setTitle: (title: string) => void;
  updatePlaybackState: (patch: CinemaPlaybackPatch) => void;
  setSeat: (seatIndex: number, immediate?: boolean) => void;
  setQuality: (quality: CinemaQuality) => void;
  setSettings: (settings: Partial<Omit<CinemaSettings, 'quality' | 'theme'>> & { theme?: string }) => void;
  setSubtitleTrack: (language: string) => void;
  resize: () => void;
  requestFullscreen: () => Promise<void>;
  getState: () => CinemaState;
  getSeats: () => readonly CinemaSeat[];
  /** Result of the one-time geometric lower-screen audit across all seats. */
  getSightlineReport: () => import('./sightlines').SightlineReport;
  destroy: () => void;
}

export interface CinemaUIAdapter {
  element: HTMLElement;
  update: (state: CinemaState) => void;
  setTitle: (title: string) => void;
  setVisible: (visible: boolean) => void;
  destroy: () => void;
}
