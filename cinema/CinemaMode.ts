import * as THREE from 'three';
import { buildAuditorium, Auditorium } from './auditorium';
import { createCinemaUI } from './CinemaUI';
import {
  CinemaMode,
  CinemaModeOptions,
  CinemaPlaybackPatch,
  CinemaQuality,
  CinemaSettings,
  CinemaState,
  CinemaUIAdapter,
} from './types';

class PlaybackOnlyVideoTexture extends THREE.VideoTexture {
  override update() {
    const video = this.image as HTMLVideoElement;
    // With requestVideoFrameCallback VideoTexture updates itself only for actual
    // new frames. This branch prevents redundant uploads on older WebViews.
    const supportsFrameCallback = typeof (video as HTMLVideoElement & { requestVideoFrameCallback?: unknown }).requestVideoFrameCallback === 'function';
    if (!supportsFrameCallback && !video.paused && !video.seeking && video.readyState >= 2) {
      this.needsUpdate = true;
    }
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
  const settings: CinemaSettings = {
    quality: options.quality || 'balanced',
    screenSpill: options.screenSpill ?? 1,
    lookSensitivity: options.lookSensitivity ?? 1,
    ambientMotion: options.ambientMotion ?? !reducedMotion,
    screenSize: THREE.MathUtils.clamp(options.screenSize ?? 1.25, 1, 1.8),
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
  root.className = 'vanta-cinema';
  root.setAttribute('aria-hidden', 'true');
  container.appendChild(root);
  container.classList.add('vanta-cinema-host');

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: true,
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
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.className = 'vanta-cinema-canvas';
  renderer.domElement.setAttribute('aria-label', 'Interactive three-dimensional cinema auditorium. Drag to look around.');
  root.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x020203);
  scene.fog = new THREE.FogExp2(0x030304, 0.009);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.08, 120);
  camera.rotation.order = 'YXZ';

  const blankTexture = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  blankTexture.needsUpdate = true;
  const auditorium: Auditorium = buildAuditorium(renderer, blankTexture);
  scene.add(auditorium.group);

  let video: HTMLVideoElement | null = null;
  let videoTexture: PlaybackOnlyVideoTexture | null = null;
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
  const sampledColor = new THREE.Color(0.55, 0.64, 0.82);
  const targetLightColor = sampledColor.clone();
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

  const setSeatTargets = (immediate = false) => {
    const seat = auditorium.seats[state.seatIndex] || auditorium.seats[0];
    desiredPosition.set(...seat.eye);
    desiredBaseYaw = seat.yaw;
    const horizontal = Math.hypot(screenTarget.x - desiredPosition.x, screenTarget.z - desiredPosition.z);
    desiredBasePitch = Math.atan2(screenTarget.y - desiredPosition.y, horizontal);
    // Preserve one seated eye perspective while giving close rows enough
    // vertical field of view for the complete housing and its lower edge.
    const topAngle = Math.atan2(14.5 - desiredPosition.y, horizontal);
    const bottomAngle = Math.atan2(0.3 - desiredPosition.y, horizontal);
    const requiredFov = THREE.MathUtils.radToDeg(topAngle - bottomAngle) + 4;
    // Screen size zooms the seated view: a larger size narrows the field of view,
    // so the same screen fills more of the frame without touching the movie source.
    desiredFov = THREE.MathUtils.clamp(THREE.MathUtils.clamp(requiredFov, 50, 64) / settings.screenSize, 28, 64);
    targetLookYaw = 0;
    targetLookPitch = 0;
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
    videoTexture = new PlaybackOnlyVideoTexture(video);
    videoTexture.colorSpace = THREE.SRGBColorSpace;
    videoTexture.minFilter = THREE.LinearFilter;
    videoTexture.magFilter = THREE.LinearFilter;
    videoTexture.generateMipmaps = false;
    videoTexture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    auditorium.screenMaterial.map = videoTexture;
    auditorium.screenMaterial.needsUpdate = true;
    if (video.videoWidth && video.videoHeight) onMetadata();

    videoAbort = new AbortController();
    const signal = videoAbort.signal;
    const events = ['play', 'pause', 'ended', 'timeupdate', 'durationchange', 'volumechange', 'ratechange', 'progress', 'seeking', 'seeked', 'loadeddata', 'canplay', 'emptied'];
    events.forEach((name) => video!.addEventListener(name, pushState, { signal }));
    const uploadPresentedFrame = () => {
      // A paused movie still needs one upload after initial data or a seek.
      // Continuous paused uploads remain disabled in PlaybackOnlyVideoTexture.
      if (video && video.readyState >= 2 && videoTexture) videoTexture.needsUpdate = true;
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
    if (video && state.playing && video.readyState >= 2 && now - lastLightSample > 240 && sampleContext && !sampleFailed) {
      lastLightSample = now;
      try {
        sampleContext.drawImage(video, 0, 0, sampleCanvas.width, sampleCanvas.height);
        const pixels = sampleContext.getImageData(0, 0, sampleCanvas.width, sampleCanvas.height).data;
        let r = 0;
        let g = 0;
        let b = 0;
        let count = 0;
        for (let i = 0; i < pixels.length; i += 32) {
          r += pixels[i];
          g += pixels[i + 1];
          b += pixels[i + 2];
          count += 1;
        }
        if (count) {
          targetLightColor.setRGB(r / count / 255, g / count / 255, b / count / 255, THREE.SRGBColorSpace);
          targetLightColor.lerp(new THREE.Color(0.55, 0.62, 0.75), 0.24);
          targetLuminance = Math.min(1, (0.2126 * r + 0.7152 * g + 0.0722 * b) / count / 255);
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
    const width = Math.max(1, container.clientWidth || window.innerWidth);
    const height = Math.max(1, container.clientHeight || window.innerHeight);
    const dpr = window.devicePixelRatio || 1;
    const ratio = settings.quality === 'high' ? Math.min(dpr, 1.75) : settings.quality === 'balanced' ? Math.min(dpr, 1.3) : Math.min(dpr, 0.85);
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };

  const setQuality = (quality: CinemaQuality) => {
    settings.quality = quality;
    auditorium.setQuality(quality);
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

  const updatePlaybackState = (patch: CinemaPlaybackPatch) => {
    if (!video) return;
    if (patch.volume !== undefined) options.onVolumeRequest?.(patch.volume);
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
    if (destroyed || (state.isOpen && !isClosing)) return;
    if (isClosing) cancelAnimationFrame(animationFrame);
    window.clearTimeout(closeTimer);
    isClosing = false;
    state.isOpen = true;
    root.classList.remove('is-closing');
    root.classList.add('is-open', 'is-entering');
    root.setAttribute('aria-hidden', 'false');
    ui?.setVisible(true);
    setSeatTargets(false);
    resize();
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
      videoTexture?.dispose();
      blankTexture.dispose();
      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      auditorium.group.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.Points) {
          geometries.add(object.geometry);
          const objectMaterials = Array.isArray(object.material) ? object.material : [object.material];
          objectMaterials.forEach((material) => materials.add(material));
        }
      });
      geometries.forEach((geometry) => geometry.dispose());
      const textures = new Set<THREE.Texture>(Object.values(auditorium.materials.textures));
      materials.forEach((material) => {
        Object.values(material).forEach((value) => {
          if (value instanceof THREE.Texture) textures.add(value);
        });
        material.dispose();
      });
      textures.forEach((texture) => texture.dispose());
      renderer.dispose();
      renderer.forceContextLoss();
      root.remove();
      container.classList.remove('vanta-cinema-host');
    },
  };

  if (options.autoOpen) open();
  return api;
}