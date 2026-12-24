import { CinemaQuality, CinemaSeat, CinemaUIAdapter } from './types';

const paths: Record<string, string> = {
  play: '<path d="m8 5 11 7-11 7V5Z"/>',
  pause: '<path d="M9 5v14M15 5v14"/>',
  volume: '<path d="M11 5 6 9H3v6h3l5 4V5ZM15 9a4 4 0 0 1 0 6M18 6a8 8 0 0 1 0 12"/>',
  mute: '<path d="M11 5 6 9H3v6h3l5 4V5ZM16 9l5 6M21 9l-5 6"/>',
  fullscreen: '<path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5"/>',
  exit: '<path d="M18 6 6 18M6 6l12 12"/>',
  seats: '<path d="M5 11V7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v4M3 12a2 2 0 0 1 2 2v3h14v-3a2 2 0 0 1 4 0v5H1v-5a2 2 0 0 1 2-2ZM5 19v2M19 19v2"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.83 2.83-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21h-4v-.09A1.7 1.7 0 0 0 8.6 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.6-1H3v-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.88l-.06-.06 2.83-2.83.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-.6 1.7 1.7 0 0 0 .4-1.1V3h4v.09A1.7 1.7 0 0 0 15 4.6a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.83 2.83-.06.06A1.7 1.7 0 0 0 19.4 9c.35.24.9.83 1.6 1H21v4h-.09A1.7 1.7 0 0 0 19.4 15Z"/>',
  captions: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 10a2 2 0 1 0 0 4M17 10a2 2 0 1 0 0 4"/>',
  previous: '<path d="m15 18-6-6 6-6"/>',
  next: '<path d="m9 18 6-6-6-6"/>',
  reset: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5"/>',
};

function icon(name: string, className = '') {
  return `<svg class="vanta-cinema-icon ${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || ''}</svg>`;
}

function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return hours
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    : `${minutes}:${String(secs).padStart(2, '0')}`;
}

interface UIHandlers {
  onPlayPause: () => void;
  onSeek: (time: number) => void;
  onVolume: (volume: number) => void;
  onMute: () => void;
  onRate: (rate: number) => void;
  onExit: () => void;
  onFullscreen: () => void;
  onSeat: (index: number) => void;
  onQuality: (quality: CinemaQuality) => void;
  onSpill: (spill: number) => void;
  onSensitivity: (sensitivity: number) => void;
  onAmbientMotion: (enabled: boolean) => void;
  onSubtitle: (language: string) => void;
  onResetView: () => void;
}

export function createCinemaUI(seats: readonly CinemaSeat[], handlers: UIHandlers, mode: 'full' | 'view' = 'full'): CinemaUIAdapter {
  const element = document.createElement('div');
  element.className = `vanta-cinema-ui${mode === 'view' ? ' is-view-mode' : ''}`;
  element.setAttribute('aria-label', 'Cinema Mode controls');

  const rows = Array.from({ length: 14 }, (_, row) => {
    const rowSeats = seats.filter((seat) => seat.row === row);
    return `<div class="vanta-cinema-seat-row"><span>${String.fromCharCode(65 + row)}</span><div>${rowSeats.map((seat) => `<button type="button" data-seat="${seat.index}" aria-label="Sit in seat ${seat.label}" title="Seat ${seat.label}"></button>`).join('')}</div><span>${String.fromCharCode(65 + row)}</span></div>`;
  }).join('');

  element.innerHTML = `
    <div class="vanta-cinema-topbar">
      <div class="vanta-cinema-brand">
        <span class="vanta-cinema-brandmark"><i></i><i></i></span>
        <div><strong>VANTA <em>CINEMA</em></strong><span data-role="title">Now playing</span></div>
      </div>
      <div class="vanta-cinema-top-actions">
        <div class="vanta-cinema-signal"><span></span><b data-role="texture">VIDEO TEXTURE</b><small data-role="resolution">Waiting for metadata</small></div>
        <button class="vanta-cinema-icon-button" type="button" data-action="settings" aria-label="Cinema graphics settings" title="Graphics settings">${icon('settings')}</button>
        <button class="vanta-cinema-exit" type="button" data-action="exit">${icon('exit')}<span>Exit cinema</span><kbd>Esc</kbd></button>
      </div>
    </div>

    <div class="vanta-cinema-look-hint"><span class="vanta-cinema-mouse"></span><div><b>Drag to look around</b><small>Arrow keys change seats · R resets view</small></div></div>

    <section class="vanta-cinema-panel vanta-cinema-settings-panel" data-panel="settings" aria-label="Cinema settings">
      <div class="vanta-cinema-panel-heading"><div><small>AUDITORIUM 01</small><h2>Cinema settings</h2></div><button type="button" data-action="close-panels" aria-label="Close settings">${icon('exit')}</button></div>
      <label class="vanta-cinema-setting-label">Rendering quality</label>
      <div class="vanta-cinema-segmented">
        <button type="button" data-quality="low">Efficiency</button><button type="button" data-quality="balanced">Balanced</button><button type="button" data-quality="high">High</button>
      </div>
      <p class="vanta-cinema-setting-note">Changes auditorium render scale and shadows only. The movie is always decoded at its original resolution.</p>
      <label class="vanta-cinema-range-label"><span>Screen light spill</span><output data-role="spill-value">100%</output></label>
      <input data-control="spill" type="range" min="0" max="1.5" step="0.05" value="1" aria-label="Screen light spill" />
      <label class="vanta-cinema-range-label"><span>Look sensitivity</span><output data-role="sensitivity-value">100%</output></label>
      <input data-control="sensitivity" type="range" min="0.3" max="2" step="0.1" value="1" aria-label="Look sensitivity" />
      <label class="vanta-cinema-switch-row"><span><b>Ambient motion</b><small>Projector haze and subtle camera breathing</small></span><input data-control="motion" type="checkbox" checked /><i></i></label>
      <button class="vanta-cinema-reset-view" type="button" data-action="reset-view">${icon('reset')} Reset camera view</button>
    </section>

    <section class="vanta-cinema-panel vanta-cinema-seat-panel" data-panel="seats" aria-label="Choose a cinema seat">
      <div class="vanta-cinema-panel-heading"><div><small>308 DESIGNATED VIEWPOINTS</small><h2>Choose your seat</h2></div><button type="button" data-action="close-panels" aria-label="Close seat map">${icon('exit')}</button></div>
      <div class="vanta-cinema-mini-screen"><span>SCREEN</span></div>
      <div class="vanta-cinema-seat-map">${rows}</div>
      <div class="vanta-cinema-seat-footer"><span><i></i>Your viewpoint</span><b data-role="selected-seat">—</b></div>
    </section>

    <div class="vanta-cinema-bottom">
      <div class="vanta-cinema-seat-switcher">
        <button type="button" data-action="previous-seat" aria-label="Previous seat">${icon('previous')}</button>
        <button type="button" data-action="seats" class="vanta-cinema-current-seat"><small>YOUR SEAT</small><b data-role="seat">—</b></button>
        <button type="button" data-action="next-seat" aria-label="Next seat">${icon('next')}</button>
      </div>
      <div class="vanta-cinema-transport">
        <div class="vanta-cinema-timeline">
          <input data-control="seek" type="range" min="0" max="1000" value="0" step="1" aria-label="Seek movie" />
          <div class="vanta-cinema-time"><span data-role="current">0:00</span><span data-role="duration">0:00</span></div>
        </div>
        <div class="vanta-cinema-control-row">
          <div class="vanta-cinema-control-group">
            <button class="vanta-cinema-play" type="button" data-action="play" aria-label="Play or pause">${icon('play')}</button>
            <div class="vanta-cinema-volume">${icon('volume')}<input data-control="volume" type="range" min="0" max="1" step="0.01" value="1" aria-label="Movie volume" /></div>
            <button class="vanta-cinema-text-button" type="button" data-action="mute" aria-label="Mute or unmute">Mute</button>
            <button class="vanta-cinema-text-button" type="button" data-action="rate" title="Playback speed"><span data-role="rate">1×</span></button>
            <button class="vanta-cinema-text-button vanta-cinema-subtitle-button" type="button" data-action="subtitle">${icon('captions')}<span data-role="subtitle-language">CC</span></button>
          </div>
          <div class="vanta-cinema-control-group">
            <span class="vanta-cinema-fps" data-role="fps">— FPS</span>
            <button class="vanta-cinema-icon-button" type="button" data-action="fullscreen" aria-label="Toggle fullscreen" title="Fullscreen (F)">${icon('fullscreen')}</button>
          </div>
        </div>
      </div>
    </div>
    <div class="vanta-cinema-toast" role="status" data-role="toast"></div>
  `;

  const query = <T extends HTMLElement = HTMLElement>(selector: string) => element.querySelector<T>(selector)!;
  const playButton = query('[data-action="play"]');
  const seek = query<HTMLInputElement>('[data-control="seek"]');
  const volume = query<HTMLInputElement>('[data-control="volume"]');
  let activePanel: string | null = null;
  let idleTimer = 0;
  let wasPlaying = false;
  let lastRate = 1;
  let renderedSeat = -1;
  let renderedQuality: CinemaQuality | null = null;

  const closePanels = () => {
    activePanel = null;
    element.querySelectorAll('.vanta-cinema-panel').forEach((panel) => panel.classList.remove('is-open'));
    element.classList.remove('has-panel');
  };

  const togglePanel = (name: string) => {
    if (activePanel === name) return closePanels();
    closePanels();
    activePanel = name;
    query(`[data-panel="${name}"]`).classList.add('is-open');
    element.classList.add('has-panel');
  };

  const wake = () => {
    element.classList.remove('is-idle');
    window.clearTimeout(idleTimer);
    if (wasPlaying && !activePanel) {
      idleTimer = window.setTimeout(() => element.classList.add('is-idle'), 3400);
    }
  };

  const onClick = (event: Event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>('button');
    if (!target) return;
    wake();
    if (target.dataset.seat !== undefined) {
      handlers.onSeat(Number(target.dataset.seat));
      closePanels();
      return;
    }
    if (target.dataset.quality) {
      handlers.onQuality(target.dataset.quality as CinemaQuality);
      return;
    }
    switch (target.dataset.action) {
      case 'play': handlers.onPlayPause(); break;
      case 'exit': handlers.onExit(); break;
      case 'fullscreen': handlers.onFullscreen(); break;
      case 'settings': togglePanel('settings'); break;
      case 'seats': togglePanel('seats'); break;
      case 'close-panels': closePanels(); break;
      case 'previous-seat': {
        const current = Number(element.dataset.seatIndex || 0);
        handlers.onSeat((current - 1 + seats.length) % seats.length);
        break;
      }
      case 'next-seat': {
        const current = Number(element.dataset.seatIndex || 0);
        handlers.onSeat((current + 1) % seats.length);
        break;
      }
      case 'mute': handlers.onMute(); break;
      case 'rate': {
        const rates = [0.5, 0.75, 1, 1.25, 1.5, 2];
        const index = rates.indexOf(lastRate);
        const next = rates[(index + 1 + rates.length) % rates.length];
        handlers.onRate(next);
        break;
      }
      case 'subtitle': {
        const current = element.dataset.subtitleLanguage || 'off';
        handlers.onSubtitle(current === 'off' ? 'en' : 'off');
        break;
      }
      case 'reset-view': handlers.onResetView(); break;
    }
  };

  const onInput = (event: Event) => {
    const input = event.target as HTMLInputElement;
    wake();
    switch (input.dataset.control) {
      case 'seek': {
        const duration = Number(seek.dataset.duration || 0);
        if (duration > 0) handlers.onSeek((Number(input.value) / 1000) * duration);
        break;
      }
      case 'volume': handlers.onVolume(Number(input.value)); break;
      case 'spill':
        handlers.onSpill(Number(input.value));
        query('[data-role="spill-value"]').textContent = `${Math.round(Number(input.value) * 100)}%`;
        break;
      case 'sensitivity':
        handlers.onSensitivity(Number(input.value));
        query('[data-role="sensitivity-value"]').textContent = `${Math.round(Number(input.value) * 100)}%`;
        break;
      case 'motion': handlers.onAmbientMotion(input.checked); break;
    }
  };

  element.addEventListener('click', onClick);
  element.addEventListener('input', onInput);
  element.addEventListener('pointermove', wake);
  element.addEventListener('pointerdown', wake);
  element.addEventListener('vanta-cinema-activity', wake);

  return {
    element,
    setTitle(title) {
      query('[data-role="title"]').textContent = title || 'Now playing';
    },
    setVisible(visible) {
      element.classList.toggle('is-visible', visible);
      if (!visible) closePanels();
      wake();
    },
    update(state) {
      const playStateChanged = wasPlaying !== state.playing;
      wasPlaying = state.playing;
      lastRate = state.playbackRate;
      element.dataset.seatIndex = String(state.seatIndex);
      element.dataset.subtitleLanguage = state.subtitleLanguage;
      if (playStateChanged) {
        playButton.innerHTML = icon(state.playing ? 'pause' : 'play');
        playButton.setAttribute('aria-label', state.playing ? 'Pause movie' : 'Play movie');
      }
      query('[data-role="current"]').textContent = formatTime(state.currentTime);
      query('[data-role="duration"]').textContent = formatTime(state.duration);
      query('[data-role="seat"]').textContent = state.seatLabel;
      query('[data-role="selected-seat"]').textContent = `Seat ${state.seatLabel}`;
      query('[data-role="rate"]').textContent = `${state.playbackRate}×`;
      query('[data-role="fps"]').textContent = state.fps ? `${state.fps} FPS` : '— FPS';
      query('[data-role="resolution"]').textContent = state.videoWidth
        ? `${state.videoWidth} × ${state.videoHeight} · source quality`
        : 'Waiting for metadata';
      query('[data-role="texture"]').textContent = state.textureMode === 'video' ? 'VIDEO TEXTURE' : state.textureMode === 'native-fallback' ? 'NATIVE PLAYBACK LAYER' : 'NO MEDIA';
      element.classList.toggle('is-muted', state.muted || state.volume === 0);
      query('[data-action="mute"]').textContent = state.muted ? 'Unmute' : 'Mute';
      query('[data-role="subtitle-language"]').textContent = state.subtitleLanguage === 'off' ? 'CC off' : `CC ${state.subtitleLanguage.toUpperCase()}`;
      query('[data-action="fullscreen"]').classList.toggle('is-active', state.fullscreen);
      if (document.activeElement !== seek) {
        seek.value = String(state.duration ? Math.round((state.currentTime / state.duration) * 1000) : 0);
      }
      seek.dataset.duration = String(state.duration || 0);
      const played = state.duration ? (state.currentTime / state.duration) * 100 : 0;
      const buffered = state.duration ? (state.buffered / state.duration) * 100 : 0;
      seek.style.setProperty('--played', `${played}%`);
      seek.style.setProperty('--buffered', `${buffered}%`);
      if (document.activeElement !== volume) volume.value = String(state.muted ? 0 : state.volume);
      volume.style.setProperty('--played', `${(state.muted ? 0 : state.volume) * 100}%`);
      if (renderedSeat !== state.seatIndex) {
        element.querySelector('[data-seat].is-selected')?.classList.remove('is-selected');
        element.querySelector(`[data-seat="${state.seatIndex}"]`)?.classList.add('is-selected');
        renderedSeat = state.seatIndex;
      }
      if (renderedQuality !== state.quality) {
        element.querySelectorAll<HTMLElement>('[data-quality]').forEach((button) => button.classList.toggle('is-active', button.dataset.quality === state.quality));
        renderedQuality = state.quality;
      }
      const spill = query<HTMLInputElement>('[data-control="spill"]');
      const sensitivity = query<HTMLInputElement>('[data-control="sensitivity"]');
      if (document.activeElement !== spill) spill.value = String(state.screenSpill);
      if (document.activeElement !== sensitivity) sensitivity.value = String(state.lookSensitivity);
      query<HTMLInputElement>('[data-control="motion"]').checked = state.ambientMotion;
      if (playStateChanged) wake();
    },
    destroy() {
      window.clearTimeout(idleTimer);
      element.removeEventListener('click', onClick);
      element.removeEventListener('input', onInput);
      element.removeEventListener('pointermove', wake);
      element.removeEventListener('pointerdown', wake);
      element.removeEventListener('vanta-cinema-activity', wake);
      element.remove();
    },
  };
}
