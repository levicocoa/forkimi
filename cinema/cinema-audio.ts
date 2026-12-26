import { REVERB_PRESETS, createImpulseResponse, type ReverbPresetName } from './reverb-ir.mjs';

/**
 * Cinema sound for VANTA: a live theatre reverb on whatever the existing video element
 * is playing (any provider, any audio track), built with the Web Audio API.
 *
 *   video ─▶ MediaElementSource ─▶ dry ───────────────────────────────▶ master ─▶ limiter ─▶ out
 *                                  └▶ low cut ─▶ high cut ─▶ convolver ─▶ warmth ─▶ wet ─┘
 *
 * The dry path is untouched (no EQ, no gain change), so the film sounds exactly as it
 * did unless Cinema Mode is open. While Cinema Mode is open the wet path fades in to
 * the preset level ('imax' for the IMAX 3D auditorium, 'classic' for the old one);
 * closing Cinema Mode fades it back to zero but keeps the graph alive so the audio
 * never stops. Nothing here touches video.src, HLS or the element's own volume/mute.
 *
 * Safety: a MediaElementSource routes ALL of the element's audio through the graph, and
 * a suspended AudioContext means silence. The source is therefore only attached once
 * the context is actually running; until then (or if Web Audio is unavailable) the
 * browser keeps playing the audio natively, just without the reverb.
 */

export type CinemaAudioPreset = ReverbPresetName;

export interface CinemaAudio {
  /** Fade the theatre reverb to a preset, or to null for plain (dry) audio. */
  setPreset: (preset: CinemaAudioPreset | null) => void;
  /** Call from a user gesture: starts/resumes the AudioContext. */
  unlock: () => void;
  /** Current AudioContext state, 'none' before creation, 'unavailable' without Web Audio. */
  state: () => AudioContextState | 'none' | 'unavailable';
  /** Fade out and stop reacting to gestures. The dry signal keeps playing. */
  dispose: () => void;
}

type AudioContextCtor = new (options?: AudioContextOptions) => AudioContext;

function audioContextCtor(): AudioContextCtor | null {
  const w = window as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/** Time constant for fading the wet path in (slow swell) and out (quick, click-free). */
const FADE_IN_SECONDS = 0.25;
const FADE_OUT_SECONDS = 0.09;

export function attachCinemaAudio(video: HTMLVideoElement, onUnavailable?: (message: string) => void): CinemaAudio {
  const Ctor = audioContextCtor();
  let ctx: AudioContext | null = null;
  let source: MediaElementAudioSourceNode | null = null;
  let convolver: ConvolverNode | null = null;
  let wet: GainNode | null = null;
  let sendLow: BiquadFilterNode | null = null;
  let sendHigh: BiquadFilterNode | null = null;
  let wetWarmth: BiquadFilterNode | null = null;
  let wanted: CinemaAudioPreset | null = null;
  let loaded: CinemaAudioPreset | null = null;
  let unavailable = !Ctor;
  let notified = false;
  let disposed = false;

  const fail = (message: string) => {
    unavailable = true;
    if (notified) return;
    notified = true;
    onUnavailable?.(message);
  };

  const ramp = (param: AudioParam, value: number, seconds: number) => {
    if (!ctx) return;
    const now = ctx.currentTime;
    param.cancelScheduledValues(now);
    param.setTargetAtTime(value, now, seconds);
  };

  /** Build the impulse response for a preset at the context's own sample rate. */
  const loadImpulse = (name: CinemaAudioPreset) => {
    if (!ctx || !convolver) return;
    const preset = REVERB_PRESETS[name];
    const ir = createImpulseResponse(preset, { sampleRate: ctx.sampleRate });
    const buffer = ctx.createBuffer(2, ir.length, ir.sampleRate);
    buffer.getChannelData(0).set(ir.left);
    buffer.getChannelData(1).set(ir.right);
    convolver.buffer = buffer;
    loaded = name;
  };

  /** Push the wanted preset into the running graph (or fade to dry). */
  const apply = () => {
    if (!ctx || !convolver || !wet || !sendLow || !sendHigh || !wetWarmth) return;
    if (wanted) {
      if (loaded !== wanted) loadImpulse(wanted);
      const preset = REVERB_PRESETS[wanted];
      sendLow.frequency.setTargetAtTime(preset.sendLowCutHz, ctx.currentTime, 0.05);
      sendHigh.frequency.setTargetAtTime(preset.sendHighCutHz, ctx.currentTime, 0.05);
      wetWarmth.frequency.setTargetAtTime(preset.wetLowShelfHz, ctx.currentTime, 0.05);
      wetWarmth.gain.setTargetAtTime(preset.wetLowShelfDb, ctx.currentTime, 0.05);
      ramp(wet.gain, preset.wet, FADE_IN_SECONDS);
    } else {
      ramp(wet.gain, 0, FADE_OUT_SECONDS);
    }
  };

  /**
   * Wire the graph. Only called when the context is running, because attaching the
   * source while suspended would silence the movie.
   */
  const buildGraph = () => {
    if (!ctx || source || unavailable || disposed || ctx.state !== 'running') return;
    try {
      const element = ctx.createMediaElementSource(video);
      const dry = ctx.createGain();
      dry.gain.value = 1;
      const master = ctx.createGain();
      master.gain.value = 1;
      // Safety net only: catches the rare peak where dry + wet would exceed full scale.
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -2;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.2;

      const lowCut = ctx.createBiquadFilter();
      lowCut.type = 'highpass';
      lowCut.Q.value = 0.7;
      const highCut = ctx.createBiquadFilter();
      highCut.type = 'lowpass';
      highCut.Q.value = 0.7;
      const reverb = ctx.createConvolver();
      // The impulse response already carries an exact unity-gain energy, so the reverb
      // level is the same on every browser instead of depending on the node's own
      // normalisation heuristic.
      reverb.normalize = false;
      const warmth = ctx.createBiquadFilter();
      warmth.type = 'lowshelf';
      const wetReturn = ctx.createGain();
      wetReturn.gain.value = 0;

      element.connect(dry).connect(master);
      element.connect(lowCut).connect(highCut).connect(reverb).connect(warmth).connect(wetReturn).connect(master);
      master.connect(limiter).connect(ctx.destination);

      source = element;
      convolver = reverb;
      wet = wetReturn;
      sendLow = lowCut;
      sendHigh = highCut;
      wetWarmth = warmth;
      loaded = null;
      apply();
    } catch (error) {
      // Already attached elsewhere or refused by the browser: keep native audio.
      fail('Cinema sound is not available for this source; playing the normal audio.');
    }
  };

  const ensureContext = () => {
    if (ctx || unavailable || disposed || !Ctor) return;
    try {
      ctx = new Ctor({ latencyHint: 'playback' });
      ctx.addEventListener('statechange', () => {
        if (ctx?.state === 'running') buildGraph();
      });
    } catch (error) {
      ctx = null;
      fail('Cinema sound is not available in this browser; playing the normal audio.');
    }
  };

  /** Must be called from inside a user gesture the first time (autoplay policies). */
  const unlock = () => {
    if (disposed) return;
    ensureContext();
    if (!ctx || ctx.state === 'running') {
      if (ctx) buildGraph();
      return;
    }
    try {
      const started = ctx.resume();
      if (started) started.then(buildGraph).catch(() => {});
    } catch (error) {
      // Stays suspended: the movie keeps its native audio, no reverb for now.
    }
  };

  const setPreset = (preset: CinemaAudioPreset | null) => {
    if (disposed) return;
    wanted = preset;
    if (preset) unlock();
    if (ctx?.state === 'running') buildGraph();
    apply();
  };

  // Browsers refuse to start audio outside a gesture, so any interaction retries.
  const gestures: (keyof DocumentEventMap)[] = ['pointerdown', 'keydown', 'touchend'];
  const onGesture = () => {
    if (wanted) unlock();
  };
  for (const name of gestures) document.addEventListener(name, onGesture, { capture: true, passive: true });

  return {
    setPreset,
    unlock,
    state: () => (unavailable || !Ctor ? 'unavailable' : ctx ? ctx.state : 'none'),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      wanted = null;
      for (const name of gestures) document.removeEventListener(name, onGesture, { capture: true });
      if (ctx && wet) ramp(wet.gain, 0, FADE_OUT_SECONDS);
    },
  };
}