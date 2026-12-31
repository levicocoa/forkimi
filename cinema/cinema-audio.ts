import { REVERB_PRESETS, createImpulseResponse, type ReverbPresetName } from './reverb-ir.mjs';

// Voice presence and bass control ahead of a linked broadband compressor.
// The browser compressor supplies its own makeup gain. Trim the return to
// leave peak headroom, particularly for the stronger night curve.
const curves = {
  dialogue: { bass:-2, voice:4, threshold:-23, ratio:2.4, attack:.004, release:.16, trim:-3 },
  balanced: { bass:-1, voice:1.5, threshold:-25, ratio:3, attack:.003, release:.17, trim:-4 },
  night: { bass:-6, voice:2, threshold:-32, ratio:6, attack:.002, release:.16, trim:-8 },
} as const;
type Mode = keyof typeof curves | 'original';

/** Keep the final safety stage at unity below its knee. The native compressor
 * adds 60% of its full-scale reduction back to the signal automatically. */
export function connectOutput(ctx: BaseAudioContext, master: GainNode) {
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -3;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0;
  limiter.release.value = 0.2;
  const makeup = -limiter.threshold.value * (1 - 1 / limiter.ratio.value) * 0.6;
  master.gain.value = 10 ** (-makeup / 20);
  master.connect(limiter).connect(ctx.destination);
  return limiter;
}

function fade(param: AudioParam, value: number, now: number, seconds: number) {
  if (typeof param.cancelAndHoldAtTime === 'function') param.cancelAndHoldAtTime(now);
  else param.cancelScheduledValues(now);
  param.setTargetAtTime(value, now, seconds);
}

export function smartBus(ctx: BaseAudioContext, master: GainNode, limiter: DynamicsCompressorNode) {
  const direct=ctx.createGain(), bass=ctx.createBiquadFilter(), voice=ctx.createBiquadFilter();
  const compressor=ctx.createDynamicsCompressor(), output=ctx.createGain();
  bass.type='lowshelf'; bass.frequency.value=175;
  voice.type='peaking'; voice.frequency.value=2200; voice.Q.value=.74;
  compressor.knee.value=12;
  output.gain.value=0;
  bass.connect(voice).connect(compressor).connect(output).connect(limiter);
  direct.connect(limiter);
  master.connect(bass);
  master.connect(direct);
  master.disconnect(limiter);
  return (mode:Mode, immediate=false) => {
    const now=ctx.currentTime;
    function move(param:AudioParam, value:number) {
      if (immediate) {
        param.cancelScheduledValues(now);
        param.setValueAtTime(value,now);
      } else fade(param,value,now,.018);
    }
    const p=mode==='original' ? null : curves[mode];
    if (p) {
      move(bass.gain,p.bass); move(voice.gain,p.voice);
      move(compressor.threshold,p.threshold); move(compressor.ratio,p.ratio);
      move(compressor.attack,p.attack); move(compressor.release,p.release);
    }
    move(output.gain,p ? 10**(p.trim/20) : 0);
    move(direct.gain,p ? 0 : 1);
  };
}

export type CinemaAudioPreset = ReverbPresetName;

export interface CinemaAudio {
  setMode: (mode: Mode) => void;
  /** Fade the theatre reverb to a preset, or to null for plain (dry) audio. */
  setPreset: (preset: CinemaAudioPreset | null) => void;
  setMix: (scale: number) => void;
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

// Browsers only allow one source per element, even across bridge reinstalls.
const graphs = new WeakMap<HTMLVideoElement, {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
  master: GainNode;
  limiter: DynamicsCompressorNode;
  adjust?: ReturnType<typeof smartBus>;
}>();

export function attachCinemaAudio(video: HTMLVideoElement, onUnavailable?: (message: string) => void): CinemaAudio {
  const Ctor = audioContextCtor();
  const existing = graphs.get(video);
  let ctx = existing?.ctx ?? null;
  let source = existing?.source ?? null;
  let masterBus = existing?.master ?? null;
  let wanted: CinemaAudioPreset | null = null;
  let mode: Mode = 'original';
  function applyMode() {
    const graph=graphs.get(video);
    if (!graph) return;
    try {
      if (mode!=='original') graph.adjust ??= smartBus(graph.ctx,graph.master,graph.limiter);
      // A saved setting must already be in effect on the very first sample.
      graph.adjust?.(mode, video.paused || video.readyState < 2);
    } catch {
      mode='original';
      // A partially installed bus or failed parameter automation must never
      // leave the only route to the speakers muted, or duplicate the signal.
      graph.adjust=undefined;
      graph.master.disconnect();
      graph.master.connect(graph.limiter);
      onUnavailable?.('Smart volume unavailable. Using original sound.');
    }
  }
  let mix = 1;
  let seeking = false;
  const buffers = new Map<CinemaAudioPreset, AudioBuffer>();
  type Room = { name: CinemaAudioPreset; wet: GainNode; input: BiquadFilterNode };
  let room: Room | null = null;
  let retiring: Room | null = null;
  let cleanup = 0;
  let canReuse = false;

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
    fade(param, value, ctx.currentTime, seconds);
  };

  function loadImpulse(name: CinemaAudioPreset, convolver: ConvolverNode, ctx: AudioContext) {
    const cached = buffers.get(name);
    if (cached) {
      convolver.buffer = cached;
      return;
    }
    const ir = createImpulseResponse(REVERB_PRESETS[name], { sampleRate: ctx.sampleRate });
    const buffer = ctx.createBuffer(2, ir.length, ir.sampleRate);
    buffer.getChannelData(0).set(ir.left);
    buffer.getChannelData(1).set(ir.right);
    convolver.buffer = buffer;
    buffers.set(name, buffer);
  }

  function createRoom(name: CinemaAudioPreset, ctx: AudioContext, element: MediaElementAudioSourceNode, master: GainNode): Room {
    const preset = REVERB_PRESETS[name];
    const lowCut = ctx.createBiquadFilter();
    lowCut.type = 'highpass';
    lowCut.frequency.value = preset.sendLowCutHz;
    lowCut.Q.value = 0.7;
    const highCut = ctx.createBiquadFilter();
    highCut.type = 'lowpass';
    highCut.frequency.value = preset.sendHighCutHz;
    highCut.Q.value = 0.7;
    const reverb = ctx.createConvolver();
    reverb.normalize = false;
    loadImpulse(name, reverb, ctx);
    const warmth = ctx.createBiquadFilter();
    warmth.type = 'lowshelf';
    warmth.frequency.value = preset.wetLowShelfHz;
    warmth.gain.value = preset.wetLowShelfDb;
    const wetReturn = ctx.createGain();
    wetReturn.gain.value = 0;
    element.connect(lowCut).connect(highCut).connect(reverb).connect(warmth).connect(wetReturn).connect(master);
    return { name, wet: wetReturn, input: lowCut };
  }

  const disconnect = () => {
    window.clearTimeout(cleanup);
    if (!retiring) return;
    source?.disconnect(retiring.input);
    retiring.wet.disconnect();
    retiring = null;
  };

  // Stop feeding the old room only after it has faded below -69 dB. Seeks
  // deliberately discard the previous soundtrack's decay much more quickly.
  const retire = (cut = false) => {
    if (cut) canReuse = false;
    if (!room) return;
    disconnect();
    canReuse = !cut;
    retiring = room;
    room = null;
    const { wet } = retiring;
    if (cut) ramp(wet.gain, 0, 0.012);
    else ramp(wet.gain, 0, FADE_OUT_SECONDS);
    cleanup = window.setTimeout(disconnect, cut ? 100 : 800);
  };

  const apply = () => {
    if (!wanted || !mix || seeking || disposed) return retire();
    if (!ctx || !source || !masterBus || ctx.state !== 'running' || unavailable) return;
    const switching = !!room && room.name !== wanted;
    try {
      // Reversing an in-flight crossfade should continue from the current gains.
      const reuse = canReuse && retiring?.name === wanted ? retiring : null;
      if (reuse) {
        window.clearTimeout(cleanup);
        retiring = null;
      }
      if (switching) retire();
      room ??= reuse ?? createRoom(wanted, ctx, source, masterBus);
      const { wet } = room;
      const preset = REVERB_PRESETS[wanted];
      // Matching time constants keep the summed return bounded through a swap.
      if (!switching && mix === 1) ramp(wet.gain, preset.wet, FADE_IN_SECONDS);
      else ramp(wet.gain, preset.wet * mix, switching ? FADE_OUT_SECONDS : FADE_IN_SECONDS);
    } catch {
      retire();
      fail('Theatre reverb unavailable. Continuing with dry audio.');
    }
  };

  const buildGraph = () => {
    if (!ctx || source || unavailable || disposed || ctx.state !== 'running') return;
    if (mode==='original' && (!wanted || !mix)) return;
    if (!video.crossOrigin && (!video.currentSrc || new URL(video.currentSrc, document.baseURI).origin !== location.origin)) {
      fail('Cinema sound requires a CORS-enabled source. Keeping native audio.');
      return;
    }
    try {
      // Complete the output before taking ownership of native audio. Optional
      // effects can fail independently without breaking the direct signal.
      const dry = ctx.createGain();
      dry.gain.value = 1;
      const master = ctx.createGain();
      const limiter = connectOutput(ctx, master);
      const element = ctx.createMediaElementSource(video);
      element.connect(dry).connect(master);
      source = element;
      masterBus = master;
      graphs.set(video, { ctx, source, master, limiter });
      applyMode();
      apply();
    } catch {
      fail('Cinema sound is not available for this source; playing the normal audio.');
    }
  };

  function onState() {
    if (ctx?.state !== 'running') return;
    if (source) apply();
    else buildGraph();
  }
  ctx?.addEventListener('statechange', onState);

  const ensureContext = () => {
    if (ctx || unavailable || disposed || !Ctor) return;
    try {
      ctx = new Ctor({ latencyHint: 'playback' });
      ctx.addEventListener('statechange', onState);
    } catch (error) {
      ctx = null;
      fail('Cinema sound is not available in this browser; playing the normal audio.');
    }
  };

  /** Must be called from inside a user gesture the first time (autoplay policies). */
  const unlock = () => {
    if (disposed || (!source && mode==='original' && (!wanted || !mix))) return;
    if (!Ctor) return fail('Cinema sound is not available in this browser; playing the normal audio.');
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
    apply();
  };

  const onCut = (event: Event) => {
    seeking = event.type === 'seeking' || event.type === 'emptied';
    if (seeking) retire(true);
    else if (!room) apply();
  };
  const cuts = ['seeking', 'seeked', 'emptied', 'playing', 'loadeddata'];
  for (const name of cuts) video.addEventListener(name, onCut);

  // Browsers refuse to start audio outside a gesture, so any interaction retries.
  const gestures: (keyof DocumentEventMap)[] = ['pointerdown', 'keydown', 'touchend'];
  const onGesture = () => {
    if (mode!=='original' || wanted || source) unlock();
  };
  for (const name of gestures) document.addEventListener(name, onGesture, { capture: true, passive: true });

  return {
    setMode(next) {
      if (disposed || next===mode) return;
      mode=Object.hasOwn(curves,next) ? next : 'original';
      if (source) applyMode();
      if (mode!=='original') unlock();
    },
    setPreset,
    setMix(scale) {
      if (disposed) return;
      mix = Number.isFinite(scale) ? Math.max(0, Math.min(scale, 1.2)) : 1;
      if (wanted && mix) unlock();
      apply();
    },
    unlock,
    state: () => (unavailable || !Ctor ? 'unavailable' : ctx ? ctx.state : 'none'),
    dispose: () => {
      if (disposed) return;
      mode='original';
      applyMode();
      disposed = true;
      wanted = null;
      for (const name of gestures) document.removeEventListener(name, onGesture, { capture: true });
      ctx?.removeEventListener('statechange', onState);
      for (const name of cuts) video.removeEventListener(name, onCut);
      retire();
      buffers.clear();
      if (ctx && !source) void ctx.close().catch(() => {});
    },
  };
}
