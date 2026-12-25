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
