import { initCinemaMode, type CinemaMode, type CinemaModeOptions } from './index';
import type { CinemaView } from './types';
import { initImaxCinema } from './imax/imax-cinema';
import { attachCinemaAudio, type CinemaAudio } from './cinema-audio';

/** Which auditorium Cinema Mode builds. `imax` is the new 3D scene, `classic` the old one. */
export type ForkimiCinemaScene = 'imax' | 'classic';

/**
 * Bindings for the actual levicocoa/forkimi single-page player.
 * Values are supplied by the existing index.html scope through dynamic import();
 * this module does not look for invented React stores or player classes.
 */
export interface ForkimiCinemaBindings {
  video: HTMLVideoElement;
  player: HTMLElement;
  notify: (message: string) => void;
  captions: (index: number) => void;
  full: () => Promise<void>;
  isPlayerOptionsOpen: () => boolean;
  getCustomSubtitleText: () => string;
  getCustomSubtitleLanguage: () => string;
  getTitle?: () => string;
  /** Apparent screen size (1 = original framing, default 1.25). */
  getScreenSize?: () => number;
  /** The auditorium chosen in Settings. Missing/unknown values mean the IMAX scene. */
  getScene?: () => ForkimiCinemaScene;
  /** Ambilight preference (missing = off). */
  getAmbilight?: () => boolean;
  /** IMAX picture: true = fill (crop edges), missing/false = fit (whole movie with bars). */
  getMix?: () => number;
  getView?: () => CinemaView;
  getSpill?: () => number;
  getFill?: () => boolean;
  onSettingChange?: (enabled: boolean) => void;
}

export interface ForkimiCinemaInstallation {
  cinema: CinemaMode;
  open: () => void;
  close: () => void;
  toggle: () => void;
  syncTitle: () => void;
  setMix: (scale: number) => void;
  setView: (view: CinemaView) => void;
  setSpill: (level: number) => void;
  setScreenSize: (size: number) => void;
  /** Ambilight on/off, applied live (no-op until the first Cinema open). */
  setAmbilight: (enabled: boolean) => void;
  /** IMAX picture: true = fill the screen (crop edges), false = fit (whole movie with bars). */
  setFill: (fill: boolean) => void;
  /** Swap the auditorium while running; an open Cinema Mode reopens in the new scene. */
  setScene: (scene: ForkimiCinemaScene) => void;
  destroy: () => void;
}

const installations = new WeakMap<HTMLElement, ForkimiCinemaInstallation>();

export function installForkimiCinema(bindings: ForkimiCinemaBindings): ForkimiCinemaInstallation | null {
  const existing = installations.get(bindings.player);
  if (existing) return existing;

  const host = document.createElement('div');
  host.id = 'vantaCinemaHost';
  host.style.cssText = 'position:absolute;inset:0;z-index:5;pointer-events:none';
  bindings.player.append(host);

  // Keep the real VANTA controls/menus above the WebGL layer. In the classic scene the
  // custom subtitle DOM is hidden because the module projects the same cue onto its
  // screen; the IMAX scene has no overlay of its own, so VANTA's #subOverlay (z-index 6,
  // above this host) simply stays visible over the auditorium.
  const style = document.createElement('style');
  style.dataset.vantaCinema = 'forkimi';
  style.textContent = `
    #vantaCinemaHost .vanta-cinema-ui { display: none !important; visibility: hidden !important; pointer-events: none !important; }
    #player.cinema-active .bar { z-index: 8; }
    #player.cinema-active #playerMenu,
    #player.cinema-active #upNext,
    #player.cinema-active .center { z-index: 9; }
    #player.cinema-active.cinema-classic #subOverlay { visibility: hidden; }
  `;
  document.head.append(style);

  let active = false;
  let cinema!: CinemaMode;
  let hasScene = false;
  let audio: CinemaAudio | null = null;
  const sceneName = (): ForkimiCinemaScene => (bindings.getScene?.() === 'classic' ? 'classic' : 'imax');
  let currentScene: ForkimiCinemaScene = sceneName();

  // Theatre reverb on the existing video element. Created on the first Cinema entry so
  // the page never touches audio before the user asks for it; while Cinema Mode is
  // closed the wet path fades to zero and the film plays completely dry.
  const syncAudio = () => {
    if (!active) {
      audio?.setPreset(null);
      return;
    }
    audio ??= attachCinemaAudio(bindings.video, (message) => bindings.notify(message));
    audio.setMix(bindings.getMix?.() ?? 1);
    audio.setPreset(currentScene);
    audio.unlock();
  };

  const paintSceneClasses = () => {
    bindings.player.classList.toggle('cinema-classic', active && currentScene === 'classic');
    bindings.player.classList.toggle('cinema-imax', active && currentScene === 'imax');
  };
  const setActive = (enabled: boolean) => {
    if (active === enabled) return;
    active = enabled;
    bindings.player.classList.toggle('cinema-active', enabled);
    paintSceneClasses();
    syncAudio();
    bindings.onSettingChange?.(enabled);
  };

  const close = () => {
    if (hasScene) cinema.close();
    if (bindings.player.hidden) setActive(false);
  };
  const onEscape = (event: KeyboardEvent) => {
    if (!active || event.key !== 'Escape' || bindings.isPlayerOptionsOpen()) return;
    // The repository's document keydown handler otherwise calls exitPlayer(),
    // which would reset HLS/media. Capture only this key and leave every other
    // existing VANTA shortcut untouched.
    event.preventDefault();
    event.stopImmediatePropagation();
    close();
  };

  const sceneOptions = (): CinemaModeOptions => ({
    videoElement: bindings.video,
    container: host,
    title: bindings.getTitle?.() || bindings.player.querySelector('#playerTop b')?.textContent || 'VANTA Cinema',
    // VANTA's own controls stay authoritative: no second cinema overlay/UI is drawn.
    controls: false,
    uiMode: 'view',
    keyboardControls: false,
    view: bindings.getView?.(),
    screenSpill: bindings.getSpill?.() ?? 1,
    screenSize: bindings.getScreenSize?.() ?? 1.25,
    ambilight: bindings.getAmbilight?.() ?? false,
    screenFill: bindings.getFill?.() ?? false,
    getSubtitleText: bindings.getCustomSubtitleText,
    getSubtitleLanguage: bindings.getCustomSubtitleLanguage,
    onSubtitleRequest: (language) => bindings.captions(language === 'off' ? -1 : 0),
    onExit: () => setActive(false),
    onError: (error) => bindings.notify(`Cinema Mode: ${error.message}`),
    onTextureUnavailable: () => {
      bindings.notify('This source cannot be shown as a video texture. Continuing in the normal player.');
      close();
    },
    onFullscreenRequest: async (desired) => {
      if (Boolean(document.fullscreenElement) !== desired) await bindings.full();
      return true;
    },
  });

  // Three.js scene construction is lazy: it only happens on the first entry (or when
  // Settings switches the auditorium). Both scenes share the same host and contract.
  const createScene = (): CinemaMode => {
    const scene = currentScene;
    const built = scene === 'classic' ? initCinemaMode(sceneOptions()) : initImaxCinema(sceneOptions());
    paintSceneClasses();
    return built;
  };

  const syncTitle = () => {
    if (hasScene)
      cinema.setTitle(bindings.getTitle?.() || bindings.player.querySelector('#playerTop b')?.textContent || 'VANTA Cinema');
  };
  const open = () => {
    if (bindings.player.hidden) {
      bindings.notify('Start a movie before entering Cinema Mode');
      return;
    }
    if (!hasScene) {
      try {
        cinema = createScene();
        hasScene = true;
      } catch (error) {
        bindings.notify(error instanceof Error ? error.message : String(error));
        return;
      }
    }
    syncTitle();
    setActive(true);
    cinema.open();
  };
  const setScene = (scene: ForkimiCinemaScene) => {
    const next: ForkimiCinemaScene = scene === 'classic' ? 'classic' : 'imax';
    if (next === currentScene) return;
    const wasOpen = active && hasScene && cinema.getState().isOpen;
    if (hasScene) {
      cinema.destroy();
      hasScene = false;
    }
    currentScene = next;
    paintSceneClasses();
    if (!wasOpen) return; // rebuilt lazily on the next open
    try {
      cinema = createScene();
      hasScene = true;
      cinema.open();
      syncAudio(); // same room, new auditorium: swap the reverb preset live
    } catch (error) {
      setActive(false);
      bindings.notify(error instanceof Error ? error.message : String(error));
    }
  };
  // Closed swaps dispose the renderer immediately. Until the next open,
  // preferences live in the profile and must not reach a destroyed renderer.
  const current = () => hasScene ? cinema : null;
  const installation: ForkimiCinemaInstallation = {
    get cinema() {
      return cinema;
    },
    open,
    close,
    toggle: () => (active ? close() : open()),
    setMix: scale => audio?.setMix(scale),
    setView: view => current()?.setView?.(view),
    setSpill: screenSpill => current()?.setSettings({ screenSpill }),
    syncTitle,
    setScreenSize: (size: number) => current()?.setSettings({ screenSize: size }),
    setAmbilight: (enabled: boolean) => current()?.setSettings({ ambilight: enabled }),
    setFill: (fill: boolean) => current()?.setSettings({ screenFill: fill }),
    setScene,
    destroy: () => {
      document.removeEventListener('keydown', onEscape, true);
      if (hasScene) cinema.destroy();
      hasScene = false;
      audio?.dispose();
      audio = null;
      installations.delete(bindings.player);
      host.remove();
      style.remove();
      setActive(false);
    },
  };
  installations.set(bindings.player, installation);
  document.addEventListener('keydown', onEscape, true);
  return installation;
}