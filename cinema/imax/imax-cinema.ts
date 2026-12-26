import { calibrateSeatSightlines, type SightlineReport } from '../sightlines';
import type {
  CinemaMode,
  CinemaModeOptions,
  CinemaPlaybackPatch,
  CinemaQuality,
  CinemaSeat,
  CinemaState,
} from '../types';
import { Cinema, type Quality as ImaxQuality } from './Cinema';
import { buildSeatLayout, EYE } from './config';
import { measureScreen, type ScreenSource } from './screen';
import './imax-cinema.css';

/**
 * IMAX 3D auditorium adapted to the same CinemaMode contract as the classic scene.
 *
 * The scene itself comes from the standalone "Immersive IMAX" project. Everything that
 * touches the movie borrows the classic Cinema Mode rules:
 *  - the only movie texture is VANTA's existing <video> element (never a second video,
 *    never touching src / HLS / audio),
 *  - the picture is letterboxed into the measured model screen (screen.ts: arc length
 *    along the curved screen and the flat-topped height, in metres),
 *  - a cross-origin movie that WebGL cannot read falls back to the normal player once,
 *  - the house lights dim while the movie plays and come back up when it pauses/closes.
 */

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const toImaxQuality = (quality: CinemaQuality | undefined): ImaxQuality =>
  quality === 'low' ? 'low' : quality === 'high' ? 'high' : 'medium';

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
  seatIndex: 0,
  seatLabel: 'Home seat',
  fullscreen: false,
  quality: 'balanced',
  screenSpill: 1,
  lookSensitivity: 1,
  ambientMotion: true,
  screenSize: 1.25,
  ambilight: false,
  screenFill: false,
  subtitle: '',
  subtitleLanguage: 'off',
  textureMode: 'none',
  fps: 0,
};

/** House-light targets: movie playing, paused/buffering, and closed. */
const DIM_PLAYING = 0; // movie-time: house blacked out, only the screen (and aisle steps) light the room
const DIM_IDLE = 0.55;
const DIM_OFF = 1;

export function initImaxCinema(options: CinemaModeOptions): CinemaMode {
  const { container } = options;
  if (!container) throw new Error('VANTA Cinema Mode requires a container element.');

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const settings = {
    quality: options.quality || 'balanced',
    screenSpill: options.screenSpill ?? 1,
    lookSensitivity: options.lookSensitivity ?? 1,
    ambientMotion: options.ambientMotion ?? !reducedMotion,
    screenSize: clamp(options.screenSize ?? 1.25, 1, 1.8),
    ambilight: options.ambilight ?? false,
    screenFill: options.screenFill ?? false,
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
  };

  const root = document.createElement('div');
  root.className = 'vanta-imax';
  root.setAttribute('aria-hidden', 'true');
  container.appendChild(root);
  container.classList.add('vanta-cinema-host');

  const fade = document.createElement('div');
  fade.className = 'vanta-imax-fade';
  root.appendChild(fade);

  let cinema: Cinema;
  try {
    cinema = new Cinema(
      root,
      {
        onHover: label => { root.title = label || ''; },
        onView: label => {
          root.dataset.view = state.seatLabel = label;
          state.seatIndex = seats.findIndex(s => s.label === label);
        },
        onSource: () => {},
        onFade: (dark) => fade.classList.toggle('is-dark', dark),
        onError: (message) => options.onError?.(new Error(message)),
        onTextureUnavailable: (message) => options.onTextureUnavailable?.(new Error(message)),
      },
      toImaxQuality(settings.quality),
      // VANTA owns the keyboard (arrows seek/volume, Space plays); the auditorium keeps
      // drag-to-look, wheel zoom and click-a-seat-to-sit on its own canvas only.
      { keyboard: false },
    );
  } catch (error) {
    // The bridge reports the thrown error to the player; nothing was left in the host.
    root.remove();
    container.classList.remove('vanta-cinema-host');
    throw new Error(
      `Cinema Mode could not create a WebGL2 context: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  let video: HTMLVideoElement | null = null;
  let videoAbort: AbortController | null = null;
  let trackCleanups: Array<() => void> = [];
  let isClosing = false;
  let closeTimer = 0;
  let destroyed = false;
  let nativeFullscreen = false;

  const seats: CinemaSeat[] = buildSeatLayout().map((s, index) => ({
    index,
    row: s.row.charCodeAt(0) - 64,
    rowLabel: s.row,
    number: s.num,
    label: `Row ${s.row} · Seat ${s.num}`,
    position: [s.x, s.y, s.z],
    eye: [s.x, s.y + EYE, s.z],
    yaw: s.yaw,
  }));
  let sightlines: SightlineReport = {
    seatCount: seats.length,
    sampledTargetsPerSeat: 0,
    blockedSeats: 0,
    minimumClearance: 0,
    maximumEyeAdjustment: 0,
    adjustedSeats: 0,
  };
  try {
    // Same one-time geometric audit as the classic auditorium, using the IMAX seat layout.
    sightlines = calibrateSeatSightlines(seats);
  } catch {
    // The audit is informational only; never block the scene on it.
  }

  let buffering = false;
  let view = options.view ?? 'home';
  const isPlaying = () => !!video && !buffering && !video.seeking && !video.paused && !video.ended;
  const screenReady = () => !!video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0;

  /** Show the movie only once real frames exist; before that the idle house screen shows. */
  const syncSource = () => {
    if (!state.isOpen || isClosing || destroyed) return;
    const next: ScreenSource = screenReady() ? 'video' : 'house';
    if (cinema.getScreenSource() !== next) cinema.setSource(next);
  };

  /** Movie playing -> lights out; paused, buffering or still loading -> dimmed house. */
  const syncDimmer = () => {
    if (!state.isOpen || isClosing || destroyed) cinema.setHouseLevel(DIM_OFF);
    else if (isPlaying() && screenReady()) cinema.setHouseLevel(DIM_PLAYING);
    else cinema.setHouseLevel(DIM_IDLE);
  };

  const syncScene = () => {
    syncSource();
    syncDimmer();
  };

  const readVideoState = () => {
    if (!video) {
      state.playing = false;
      state.currentTime = 0;
      state.duration = 0;
      state.buffered = 0;
      state.videoWidth = 0;
      state.videoHeight = 0;
      state.textureMode = 'none';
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
    state.textureMode = state.isOpen && screenReady() ? 'video' : 'none';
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
    const fullscreenElement = document.fullscreenElement;
    state.fullscreen =
      nativeFullscreen || fullscreenElement === container || Boolean(fullscreenElement?.contains(container));
    options.onState?.({ ...state });
  };

  const updateSubtitleState = () => {
    const externalText = options.getSubtitleText?.() || '';
    const externalLanguage = options.getSubtitleLanguage?.() || '';
    if (externalText || (externalLanguage && externalLanguage !== 'off')) {
      state.subtitleLanguage = externalLanguage || 'on';
      state.subtitle = externalText;
      return;
    }
    if (!video) {
      state.subtitle = '';
      state.subtitleLanguage = 'off';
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
  };

  const bindTextTracks = () => {
    trackCleanups.forEach((cleanup) => cleanup());
    trackCleanups = [];
    if (!video) return;
    const el = video;
    const bindTrack = (track: TextTrack) => {
      track.addEventListener('cuechange', updateSubtitleState);
      trackCleanups.push(() => track.removeEventListener('cuechange', updateSubtitleState));
    };
    for (let i = 0; i < el.textTracks.length; i += 1) bindTrack(el.textTracks[i]);
    const onAddTrack = (event: TrackEvent) => {
      if (event.track && 'cues' in event.track) bindTrack(event.track as TextTrack);
      updateSubtitleState();
    };
    el.textTracks.addEventListener('addtrack', onAddTrack);
    el.textTracks.addEventListener('removetrack', updateSubtitleState);
    el.textTracks.addEventListener('change', updateSubtitleState);
    trackCleanups.push(() => {
      el.textTracks.removeEventListener('addtrack', onAddTrack);
      el.textTracks.removeEventListener('removetrack', updateSubtitleState);
      el.textTracks.removeEventListener('change', updateSubtitleState);
    });
    updateSubtitleState();
  };

  const clearCloseTimer = () => {
    window.clearTimeout(closeTimer);
    closeTimer = 0;
  };

  /**
   * The host element is the only movie texture. Its src, HLS/MSE session and audio are
   * never touched: attaching only reads frames (and the aspect from videoWidth/Height).
   */
  const attachVideo = (nextVideo: HTMLVideoElement | null) => {
    videoAbort?.abort();
    videoAbort = null;
    trackCleanups.forEach((cleanup) => cleanup());
    trackCleanups = [];
    buffering = false;
    video = nextVideo;
    if (!video) {
      cinema.detachVideo();
      pushState();
      return;
    }
    const el = video;
    cinema.attachVideo(el);
    // Hidden scene: keep the idle house screen until it is opened.
    if (!state.isOpen || isClosing) cinema.setSource('house');

    videoAbort = new AbortController();
    const signal = videoAbort.signal;
    const onMediaEvent = (event: Event) => {
      if (event.type === 'waiting') buffering = true;
      if (['playing', 'canplay', 'emptied', 'pause'].includes(event.type)) buffering = false;
      syncScene();
      pushState();
    };
    const events = [
      'play',
      'playing',
      'pause',
      'ended',
      'timeupdate',
      'durationchange',
      'volumechange',
      'ratechange',
      'progress',
      'seeking',
      'seeked',
      'loadeddata',
      'canplay',
      'canplaythrough',
      'emptied',
      'loadedmetadata',
      'resize',
      'waiting',
      'error',
    ];
    events.forEach((name) => el.addEventListener(name, onMediaEvent, { signal }));
    el.addEventListener(
      'error',
      () => {
        const mediaError = el.error;
        options.onError?.(
          new Error(mediaError?.message || `The active movie reported media error code ${mediaError?.code || 'unknown'}.`),
        );
      },
      { signal },
    );
    bindTextTracks();
    syncScene();
    pushState();
  };

  const updatePlaybackState = (patch: CinemaPlaybackPatch) => {
    if (!video) return;
    if (patch.volume !== undefined) options.onVolumeRequest?.(patch.volume);
    if (patch.muted !== undefined) video.muted = patch.muted;
    if (patch.playbackRate !== undefined) video.playbackRate = clamp(patch.playbackRate, 0.25, 4);
    if (patch.currentTime !== undefined && Number.isFinite(video.duration)) {
      video.currentTime = clamp(patch.currentTime, 0, video.duration);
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
        if (!root.requestFullscreen) throw new Error('The DOM Fullscreen API is unavailable.');
        await root.requestFullscreen();
      }
      nativeFullscreen = false;
    } catch (error) {
      options.onError?.(
        new Error(`Fullscreen was declined by the WebView: ${error instanceof Error ? error.message : String(error)}`),
      );
    }
    pushState();
  };

  const open = () => {
    if (destroyed || (state.isOpen && !isClosing)) return;
    clearCloseTimer();
    isClosing = false;
    state.isOpen = true;
    root.classList.remove('is-closing');
    root.classList.add('is-open');
    root.setAttribute('aria-hidden', 'false');
    // Same behaviour as the classic scene, which settles back into its seat on opening.
    cinema.view(view);
    cinema.resize();
    cinema.resume();
    syncScene();
    pushState();
  };

  const close = () => {
    if (!state.isOpen || isClosing || destroyed) return;
    isClosing = true;
    root.classList.add('is-closing');
    root.classList.remove('is-open');
    cinema.setHouseLevel(DIM_OFF); // lights come back up while fading out
    const finish = () => {
      closeTimer = 0;
      if (destroyed || !isClosing) return;
      isClosing = false;
      state.isOpen = false;
      cinema.finishClose();
      cinema.pause();
      cinema.setSource('house');
      root.classList.remove('is-closing');
      root.setAttribute('aria-hidden', 'true');
      pushState();
      options.onExit?.();
    };
    clearCloseTimer();
    closeTimer = window.setTimeout(finish, reducedMotion ? 10 : 380);
  };

  const setQuality = (quality: CinemaQuality) => {
    settings.quality = quality;
    cinema.setQuality(toImaxQuality(quality));
    pushState();
  };

  const setSeat = (seatIndex: number, _immediate = false) => {
    const safeIndex = clamp(Math.round(seatIndex), 0, Math.max(0, seats.length - 1));
    cinema.sit(safeIndex, _immediate);
    state.seatIndex = safeIndex;
    state.seatLabel = seats[safeIndex]?.label || 'Home seat';
    pushState();
  };

  const resize = () => {
    if (state.isOpen) cinema.resize();
  };
  const resizeObserver = new ResizeObserver(() => resize());
  resizeObserver.observe(container);
  document.addEventListener('fullscreenchange', resize);
  document.addEventListener('fullscreenchange', pushState);

  cinema.setSpill(settings.screenSpill);
  cinema.setScreenScale(settings.screenSize / 1.25);
  cinema.setAmbilight(settings.ambilight);
  cinema.setFitMode(settings.screenFill ? 'fill' : 'fit');
  attachVideo(options.videoElement || null);
  if (options.autoOpen) open();

  return {
    open,
    close,
    toggle: () => (state.isOpen ? close() : open()),
    setVideo: attachVideo,
    setFallbackElement: () => {},
    setTitle: (title: string) => root.setAttribute('aria-label', title || '3D IMAX cinema'),
    updatePlaybackState,
    setView: next => {
      view = next;
      if (state.isOpen) cinema.view(next);
      pushState();
    },
    setSeat,
    setQuality,
    setSettings: (patch) => {
      if (patch.screenSpill !== undefined) {
        settings.screenSpill = clamp(patch.screenSpill, 0, 1.5);
        cinema.setSpill(settings.screenSpill);
      }
      if (patch.lookSensitivity !== undefined) settings.lookSensitivity = clamp(patch.lookSensitivity, 0.3, 2);
      if (patch.ambientMotion !== undefined) settings.ambientMotion = patch.ambientMotion;
      if (patch.screenSize !== undefined) {
        settings.screenSize = clamp(patch.screenSize, 1, 1.8);
        // 1.25x (the site's "Medium") keeps the scene's reference framing; other sizes zoom.
        cinema.setScreenScale(settings.screenSize / 1.25);
      }
      if (patch.ambilight !== undefined) {
        settings.ambilight = !!patch.ambilight;
        cinema.setAmbilight(settings.ambilight);
      }
      if (patch.screenFill !== undefined) {
        settings.screenFill = !!patch.screenFill;
        cinema.setFitMode(settings.screenFill ? 'fill' : 'fit');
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
      updateSubtitleState();
      pushState();
    },
    resize,
    requestFullscreen,
    getState: () => ({ ...state }),
    getSeats: () => seats,
    getSightlineReport: () => ({ ...sightlines }),
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      clearCloseTimer();
      videoAbort?.abort();
      videoAbort = null;
      trackCleanups.forEach((cleanup) => cleanup());
      trackCleanups = [];
      resizeObserver.disconnect();
      document.removeEventListener('fullscreenchange', resize);
      document.removeEventListener('fullscreenchange', pushState);
      cinema.dispose();
      root.remove();
      container.classList.remove('vanta-cinema-host');
    },
  };
}

/**
 * Measured geometry (metres) of the model screen the movie is fitted into: curved width
 * along the screen and the playable height. Same measurement screen.ts uses for `fit()`.
 */
export const IMAX_SCREEN_FRAME = measureScreen();