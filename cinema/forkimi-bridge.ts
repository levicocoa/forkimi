import { initCinemaMode, type CinemaMode } from './index';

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
  onSettingChange?: (enabled: boolean) => void;
}

export interface ForkimiCinemaInstallation {
  cinema: CinemaMode;
  open: () => void;
  close: () => void;
  toggle: () => void;
  syncTitle: () => void;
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

  // Keep the real VANTA controls/menus above the WebGL layer. The existing
  // custom subtitle DOM stays readable by getCustomSubtitleText but is hidden
  // to avoid drawing the same cue both flat and projected on the screen.
  const style = document.createElement('style');
  style.dataset.vantaCinema = 'forkimi';
  style.textContent = `
    #player.cinema-active .bar { z-index: 8; }
    #player.cinema-active #playerMenu,
    #player.cinema-active #upNext,
    #player.cinema-active .center { z-index: 9; }
    #player.cinema-active #subOverlay { visibility: hidden; }
  `;
  document.head.append(style);

  let active = false;
  const setActive = (enabled: boolean) => {
    if (active === enabled) return;
    active = enabled;
    bindings.player.classList.toggle('cinema-active', enabled);
    bindings.onSettingChange?.(enabled);
  };

  let cinema: CinemaMode;
  const close = () => cinema?.close();
  const onEscape = (event: KeyboardEvent) => {
    if (!active || event.key !== 'Escape' || bindings.isPlayerOptionsOpen()) return;
    // The repository's document keydown handler otherwise calls exitPlayer(),
    // which would reset HLS/media. Capture only this key and leave every other
    // existing VANTA shortcut untouched.
    event.preventDefault();
    event.stopImmediatePropagation();
    close();
  };

  try {
    cinema = initCinemaMode({
      videoElement: bindings.video,
      container: host,
      title: bindings.getTitle?.() || bindings.player.querySelector('#playerTop b')?.textContent || 'VANTA Cinema',
      uiMode: 'view',
      keyboardControls: false,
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
  } catch (error) {
    host.remove();
    style.remove();
    bindings.notify(error instanceof Error ? error.message : String(error));
    return null;
  }

  const syncTitle = () => {
    cinema.setTitle(bindings.getTitle?.() || bindings.player.querySelector('#playerTop b')?.textContent || 'VANTA Cinema');
  };
  const open = () => {
    if (bindings.player.hidden) {
      bindings.notify('Start a movie before entering Cinema Mode');
      return;
    }
    syncTitle();
    setActive(true);
    cinema.open();
  };
  const installation: ForkimiCinemaInstallation = {
    cinema,
    open,
    close,
    toggle: () => (active ? close() : open()),
    syncTitle,
    destroy: () => {
      document.removeEventListener('keydown', onEscape, true);
      cinema.destroy();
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
