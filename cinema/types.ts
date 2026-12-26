export type CinemaQuality = 'low' | 'balanced' | 'high';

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
  /** Apparent screen size: 1 = original framing, 1.25 = default, higher = larger screen. */
  screenSize: number;
  /** Philips-style Ambilight: edge colours of the movie wash the walls and ceiling. Off by default. */
  ambilight: boolean;
  /** IMAX picture: false = fit (whole movie with bars), true = fill (crop edges, cover 100% of the screen). */
  screenFill: boolean;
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
  subtitle: string;
  subtitleLanguage: string;
  textureMode: 'video' | 'native-fallback' | 'none';
  fps: number;
}

export type CinemaView = 'home' | 'aisle' | 'centre' | 'front' | 'back' | 'booth';

export interface CinemaModeOptions {
  view?: CinemaView;
  onVolumeRequest?: (volume: number) => void;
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
  onExit?: () => void;
  onState?: (state: CinemaState) => void;
  onError?: (error: Error) => void;
  /** Called once when the media is origin-tainted and cannot be sampled/textured safely. */
  onTextureUnavailable?: (error: Error) => void;
  /** Optional Tauri adapter. Return true when the host handled fullscreen itself. */
  onFullscreenRequest?: (fullscreen: boolean) => boolean | Promise<boolean>;
}

export interface CinemaMode {
  setView?: (view: CinemaView) => void;
  open: () => void;
  close: () => void;
  toggle: () => void;
  setVideo: (video: HTMLVideoElement | null) => void;
  setFallbackElement: (element: HTMLElement | null) => void;
  setTitle: (title: string) => void;
  updatePlaybackState: (patch: CinemaPlaybackPatch) => void;
  setSeat: (seatIndex: number, immediate?: boolean) => void;
  setQuality: (quality: CinemaQuality) => void;
  setSettings: (settings: Partial<Omit<CinemaSettings, 'quality'>>) => void;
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