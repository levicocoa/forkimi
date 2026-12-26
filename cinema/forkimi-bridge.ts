import { initCinemaMode, type CinemaMode, type CinemaModeOptions } from './index';
import { initImaxCinema } from './imax/imax-cinema';
import { resolveRenderTier } from './perf';
import { CINEMA_THEME_DEFAULT, normalizeCinemaTheme, sceneThemeFor } from './themes';
import type { CinemaQuality, CinemaThemeName } from './types';
import { attachCinemaAudio, type CinemaAudio, type CinemaAudioPreset } from './cinema-audio';

/** Which engine builds Cinema Mode: the IMAX scene or the theme-driven auditorium. */
type CinemaEngine = 'imax' | 'scene';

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
  /** Saved cinema theme name ('theater' by default); unknown names fall back. */
  getTheme?: () => string;
  /** Ambilight preference (missing = off). */
  getAmbilight?: () => boolean;
  /** IMAX picture: true = fill (crop edges), missing/false = fit (whole movie with bars). */
  getFill?: () => boolean;
  onSettingChange?: (enabled: boolean) => void;
}

export interface ForkimiCinemaInstallation {
  cinema: CinemaMode;
  open: () => void;
  close: () => void;
  toggle: () => void;
  syncTitle: () => void;
  setScreenSize: (size: number) => void;
  /** Ambilight on/off, applied live (no-op until the first Cinema open). */
  setAmbilight: (enabled: boolean) => void;
  /** IMAX picture: true = fill the screen (crop edges), false = fit (whole movie with bars). */
  setFill: (fill: boolean) => void;
  /** Swap the theme while running; an open Cinema Mode reopens in the new engine. */
  setTheme: (theme: string) => void;
  destroy: () => void;
}

const installations = new WeakMap<HTMLElement, ForkimiCinemaInstallation>();

/**
 * The render tier the same way CinemaMode resolves it. A low-tier device gets
 * the 'low' quality, which is the cheap scene build for the IMAX engine too.
 */
function sceneQuality(): CinemaQuality {
  const tier = resolveRenderTier({
    coarsePointer: window.matchMedia('(pointer: coarse)').matches,
    viewportShortSide: Math.min(window.innerWidth || 0, window.innerHeight || 0),
    hardwareConcurrency: navigator.hardwareConcurrency || 0,
    deviceMemory: (navigator as Navigator & { deviceMemory?: number }).deviceMemory || 0,
  });
  return tier === 'low' ? 'low' : 'balanced';
}

export function installForkimiCinema(bindings: ForkimiCinemaBindings): ForkimiCinemaInstallation | null {
  const existing = installations.get(bindings.player);
  if (existing) return existing;

  const host = document.createElement('div');
  host.id = 'vantaCinemaHost';
  host.style.cssText = 'position:absolute;inset:0;z-index:5;pointer-events:none';
  bindings.player.append(host);

  // Keep the real VANTA controls/menus above the WebGL layer. On the scene path
  // (theater and Moon) the module projects the cue onto its own screen, so the
  // flat custom subtitle DOM is hidden; the IMAX engine has no subtitle element
  // of its own, so VANTA's #subOverlay simply stays visible over it.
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

  /** The saved theme, clamped to a theme that exists. */
  const themeName = (): CinemaThemeName => normalizeCinemaTheme(bindings.getTheme?.() ?? CINEMA_THEME_DEFAULT);
  /** The engine a theme needs. Only IMAX ships its own renderer. */
  const engineFor = (theme: CinemaThemeName): CinemaEngine => (theme === 'imax' ? 'imax' : 'scene');
  let currentTheme: CinemaThemeName = themeName();

  /** The only theme with cinema sound: the built-in theater auditorium. */
  const AUDIO_THEME: CinemaThemeName = 'theater';
  /** Reverb preset for a theme, or `null` for themes that play completely dry. */
  const audioPresetFor = (theme: CinemaThemeName): CinemaAudioPreset | null => (theme === AUDIO_THEME ? 'classic' : null);
  let audio: CinemaAudio | null = null;

  // Theatre reverb on the existing video element, for the built-in theater only: the
  // IMAX and Moon themes stay dry. Created on the first Cinema entry so the page never
  // touches audio before the user asks for it; while Cinema Mode is closed (or another
  // theme is selected) the wet path fades to zero and the film plays completely dry.
  // The audio layer is optional: if Web Audio throws, Cinema Mode keeps working.
  const syncAudio = () => {
    const preset = active ? audioPresetFor(currentTheme) : null;
    if (!preset) {
      try {
        audio?.setPreset(null);
      } catch {
        // Sound is optional; the movie keeps its native audio.
      }
      return;
    }
    if (!audio) {
      try {
        audio = attachCinemaAudio(bindings.video, (message) => bindings.notify(message));
      } catch (error) {
        audio = null;
        bindings.notify('Cinema sound is not available; playing the normal audio.');
        return;
      }
    }
    try {
      audio.setPreset(preset);
      audio.unlock();
    } catch {
      // Sound is optional; the movie keeps its native audio.
    }
  };

  const paintSceneClasses = () => {
    const imax = engineFor(currentTheme) === 'imax';
    bindings.player.classList.toggle('cinema-classic', active && !imax);
    bindings.player.classList.toggle('cinema-imax', active && imax);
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
    // Low-tier phones get the cheap build; the full tier keeps the balanced default.
    quality: sceneQuality(),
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
  // the theme switches engine). Both engines share the same host and contract.
  const createScene = (theme: CinemaThemeName = themeName()): CinemaMode => {
    currentTheme = theme;
    const built =
      engineFor(theme) === 'imax'
        ? initImaxCinema(sceneOptions())
        : initCinemaMode({ ...sceneOptions(), theme: sceneThemeFor(theme) });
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
  const setTheme = (theme: string) => {
    const next = normalizeCinemaTheme(theme);
    if (next === currentTheme) return;
    const engineChanged = engineFor(next) !== engineFor(currentTheme);
    if (!engineChanged) {
      // Same engine (theater <-> Moon): CinemaMode rebuilds its own scene live.
      currentTheme = next;
      if (hasScene) cinema.setSettings({ theme: next });
      // The theater-only reverb follows the theme: Moon plays dry, theater brings it back.
      syncAudio();
      return;
    }
    const wasOpen = active && hasScene && cinema.getState().isOpen;
    if (hasScene) {
      cinema.destroy();
      hasScene = false;
    }
    currentTheme = next;
    paintSceneClasses();
    if (!wasOpen) return; // rebuilt lazily on the next open
    try {
      cinema = createScene(next);
      hasScene = true;
      cinema.open();
      syncAudio(); // same room, new auditorium: swap the reverb preset live
    } catch (error) {
      setActive(false);
      bindings.notify(error instanceof Error ? error.message : String(error));
    }
  };
  const installation: ForkimiCinemaInstallation = {
    get cinema() {
      return cinema;
    },
    open,
    close,
    toggle: () => (active ? close() : open()),
    syncTitle,
    setScreenSize: (size: number) => cinema.setSettings({ screenSize: size }),
    setAmbilight: (enabled: boolean) => cinema.setSettings({ ambilight: enabled }),
    setFill: (fill: boolean) => cinema.setSettings({ screenFill: fill }),
    setTheme,
    destroy: () => {
      document.removeEventListener('keydown', onEscape, true);
      if (hasScene) cinema.destroy();
      hasScene = false;
      try {
        audio?.dispose();
      } catch {
        // Sound is optional; teardown must still finish.
      }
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
