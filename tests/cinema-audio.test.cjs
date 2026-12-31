const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');
const bridge = read('cinema', 'forkimi-bridge.ts');
const engine = read('cinema', 'cinema-audio.ts');
const html = read('index.html');
const loadIr = () => import(pathToFileURL(path.join(root, 'cinema', 'reverb-ir.mjs')).href);

const db = (ratio) => 20 * Math.log10(Math.max(ratio, 1e-12));

/** In-place radix-2 FFT (re/im are Float64Array of power-of-two length). */
function fft(re, im, inverse) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k += 1) {
        const ar = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const ai = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k + len / 2] = re[i + k] - ar;
        im[i + k + len / 2] = im[i + k] - ai;
        re[i + k] += ar;
        im[i + k] += ai;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i += 1) re[i] /= n, (im[i] /= n);
}

/** Full linear convolution of a mono signal with a mono impulse response. */
function convolve(signal, ir) {
  const outLength = signal.length + ir.length - 1;
  let n = 1;
  while (n < outLength) n <<= 1;
  const ar = new Float64Array(n);
  const ai = new Float64Array(n);
  const br = new Float64Array(n);
  const bi = new Float64Array(n);
  ar.set(signal);
  br.set(ir);
  fft(ar, ai, false);
  fft(br, bi, false);
  for (let i = 0; i < n; i += 1) {
    const r = ar[i] * br[i] - ai[i] * bi[i];
    const m = ar[i] * bi[i] + ai[i] * br[i];
    ar[i] = r;
    ai[i] = m;
  }
  fft(ar, ai, true);
  return ar.subarray(0, outLength);
}

function rms(view, from, to) {
  let sum = 0;
  for (let i = from; i < to; i += 1) sum += view[i] * view[i];
  return Math.sqrt(sum / Math.max(1, to - from));
}

function correlation(a, b, from, to) {
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = from; i < to; i += 1) {
    ab += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return ab / Math.sqrt(aa * bb || 1);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rng) {
  const u = Math.max(rng(), 1e-9);
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

test('theatre reverb presets: noticeable but restrained, IMAX bigger than classic', async () => {
  const { REVERB_PRESETS } = await loadIr();
  for (const name of ['imax', 'classic']) {
    const p = REVERB_PRESETS[name];
    assert.ok(p, `missing preset ${name}`);
    // Wet return sits between -18 dB and -10.5 dB of the dry sound: clearly audible in
    // the gaps, never louder than the dialogue.
    const wetDb = db(p.wet);
    assert.ok(wetDb >= -18 && wetDb <= -10.5, `${name} wet mix ${wetDb.toFixed(1)} dB is outside the tasteful range`);
    // A real theatre tail: at least a second long, but short enough to stay a room.
    assert.ok(p.rt60 >= 1.2 && p.rt60 <= 2.6, `${name} rt60 ${p.rt60}s`);
    assert.ok(p.preDelayMs >= 10 && p.preDelayMs <= 45, `${name} pre-delay ${p.preDelayMs}ms`);
    // The reverb is fed band-limited so bass stays tight and the top end sounds distant.
    assert.ok(p.sendLowCutHz >= 80 && p.sendHighCutHz <= 10000 && p.sendLowCutHz < p.sendHighCutHz);
    assert.ok(p.dampToHz < p.dampFromHz, 'tail must darken as it decays');
  }
  assert.ok(REVERB_PRESETS.imax.rt60 > REVERB_PRESETS.classic.rt60, 'IMAX room is the larger hall');
  assert.ok(REVERB_PRESETS.imax.preDelayMs > REVERB_PRESETS.classic.preDelayMs, 'IMAX room is further away');
});

test('impulse response: correct size, decorrelated stereo tail, deterministic, no clicks', async t => {
  const { REVERB_PRESETS, createImpulseResponse } = await loadIr();
  const sampleRate = 24000;
  for (const name of ['imax', 'classic']) {
    const preset = REVERB_PRESETS[name];
    const ir = createImpulseResponse(preset, { sampleRate });
    assert.equal(ir.sampleRate, sampleRate);
    assert.ok(ir.left.length === ir.right.length && ir.length === ir.left.length);
    for (const data of [ir.left, ir.right]) {
      for (let i = 0; i < data.length; i += 1) assert.ok(Number.isFinite(data[i]), 'non-finite IR sample');
    }
    // The direct sound is followed by silence for the pre-delay, then the first reflection.
    const pre = Math.round((preset.preDelayMs / 1000) * sampleRate);
    const firstTap = Math.round((preset.earlyMs[0] / 1000) * sampleRate);
    let peak = 0;
    for (let i = 0; i < ir.length; i += 1) peak = Math.max(peak, Math.abs(ir.left[i]), Math.abs(ir.right[i]));
    let first = ir.length;
    for (let i = 0; i < ir.length; i += 1) {
      if (Math.abs(ir.left[i]) + Math.abs(ir.right[i]) > 0.15 * peak) {
        first = i;
        break;
      }
    }
    assert.ok(first >= pre + firstTap - 6 && first <= pre + firstTap + 9, `${name} first reflection at ${first}, expected ~${pre + firstTap}`);
    // The pre-delay is real silence and nothing arrives before the first reflection: the
    // diffuse tail only starts to swell afterwards.
    for (let i = 0; i < pre + firstTap - 8; i += 1) {
      assert.ok(Math.abs(ir.left[i]) + Math.abs(ir.right[i]) < 0.02 * peak, `${name} sound leaked before the first reflection at sample ${i}`);
    }
    for (let i = 0; i < pre; i += 1) assert.equal(ir.left[i], 0, `${name} pre-delay is not silent at sample ${i}`);
    // Each channel carries an energy of exactly 1: with ConvolverNode(normalize = false) the
    // reverb is a unity-gain effect, so the preset's wet value is the real reverb level.
    for (const [side, data] of [['left', ir.left], ['right', ir.right]]) {
      let energy = 0;
      for (let i = 0; i < data.length; i += 1) energy += data[i] ** 2;
      assert.ok(Math.abs(energy - 1) < 0.02, `${name} ${side} IR energy ${energy} (should be 1)`);
    }
    let energy = 0;
    for (let i = 0; i < ir.length; i += 1) energy += ir.left[i] ** 2 + ir.right[i] ** 2;
    // Ends smoothly (fade to zero), never on a hard edge.
    const last = ir.length - 1;
    assert.ok(Math.abs(ir.left[last]) < 1e-3 && Math.abs(ir.right[last]) < 1e-3, `${name} IR ends abruptly`);

    // Schroeder decay curve: extrapolated RT60 (5 dB -> 35 dB) should match the preset.
    const tailStart = pre + Math.round(((preset.earlyMs[0] + 6) / 1000) * sampleRate);
    const edc = new Float64Array(ir.length);
    let acc = 0;
    for (let i = ir.length - 1; i >= 0; i -= 1) {
      acc += ir.left[i] ** 2 + ir.right[i] ** 2;
      edc[i] = acc;
    }
    const total = edc[0];
    const cross = (level) => {
      for (let i = tailStart; i < ir.length; i += 1) if (edc[i] <= total * 10 ** (-level / 10)) return i;
      return ir.length - 1;
    };
    const measured = ((cross(35) - cross(5)) / sampleRate) * 2;
    assert.ok(Math.abs(measured - preset.rt60) / preset.rt60 < 0.2, `${name} measured RT60 ${measured.toFixed(2)}s vs preset ${preset.rt60}s`);

    // Diffuse tail is wide: left and right are independent noise, not a mono echo.
    const corr = correlation(ir.left, ir.right, tailStart, ir.length);
    t.diagnostic([name, 'RT60', measured.toFixed(3), 'tail correlation', corr.toFixed(4)].join(' '));
    assert.ok(Math.abs(corr) < 0.12, `${name} tail L/R correlation ${corr.toFixed(3)} should be near zero`);
    // The late tail carries most of the energy (an enveloping room, not a slap-back).
    let earlyEnergy = 0;
    for (let i = 0; i < tailStart; i += 1) earlyEnergy += ir.left[i] ** 2 + ir.right[i] ** 2;
    assert.ok(earlyEnergy / energy < 0.35, `${name} early reflections dominate (${(earlyEnergy / energy).toFixed(2)})`);

    // Same seed, same room.
    const again = createImpulseResponse(preset, { sampleRate });
    for (let i = 0; i < ir.length; i += 1) assert.equal(again.left[i], ir.left[i]);
  }
});

test('wet/dry mix: reverb sits under the movie, tail is audible after sound stops, peaks stay below full scale', async t => {
  const { REVERB_PRESETS, createImpulseResponse } = await loadIr();
  const sampleRate = 24000;
  const rng = mulberry32(12345);
  const signalSeconds = 1.5;
  const silenceSeconds = 4;
  const total = Math.round((signalSeconds + silenceSeconds) * sampleRate);
  const dry = new Float32Array(total);
  const level = 0.15; // about -16.5 dBFS RMS, like a movie's average level
  for (let i = 0; i < signalSeconds * sampleRate; i += 1) dry[i] = gaussian(rng) * level;

  const results = {};
  for (const name of ['imax', 'classic']) {
    const preset = REVERB_PRESETS[name];
    const ir = createImpulseResponse(preset, { sampleRate });
    // The engine uses ConvolverNode(normalize = false) with this IR, whose channels each
    // carry an energy of 1: a steady signal returns out of the reverb at the same RMS it
    // went in, so the wet gain below is exactly what the browser will apply.
    const wetL = convolve(dry, ir.left);
    const wetR = convolve(dry, ir.right);
    const outL = new Float32Array(total + ir.length);
    const outR = new Float32Array(total + ir.length);
    for (let i = 0; i < outL.length; i += 1) {
      outL[i] = (i < total ? dry[i] : 0) + preset.wet * (i < wetL.length ? wetL[i] : 0);
      outR[i] = (i < total ? dry[i] : 0) + preset.wet * (i < wetR.length ? wetR[i] : 0);
    }
    let peak = 0;
    for (let i = 0; i < outL.length; i += 1) peak = Math.max(peak, Math.abs(outL[i]), Math.abs(outR[i]));

    const steadyFrom = Math.round(0.6 * sampleRate);
    const steadyTo = Math.round(1.4 * sampleRate);
    const dryRms = rms(dry, steadyFrom, steadyTo);
    // Wet only (without the dry signal) during steady playback, relative to dry.
    const wetOnlyRms = Math.sqrt((rms(wetL, steadyFrom, steadyTo) ** 2 + rms(wetR, steadyFrom, steadyTo) ** 2) / 2) * preset.wet;
    const wetToDryDb = db(wetOnlyRms / dryRms);
    assert.ok(Math.abs(wetToDryDb - db(preset.wet)) < 1.5, `${name} wet/dry ${wetToDryDb.toFixed(1)} dB vs preset ${db(preset.wet).toFixed(1)} dB`);
    assert.ok(wetToDryDb < -10 && wetToDryDb > -18, `${name} reverb too loud or inaudible at ${wetToDryDb.toFixed(1)} dB`);

    // The wet signal is wide even though the input is mono.
    const widening = correlation(wetL, wetR, steadyFrom, steadyTo);
    assert.ok(Math.abs(widening) < 0.2, `${name} wet L/R correlation ${widening.toFixed(3)}`);

    // After the sound stops, the tail is clearly there but never as loud as the movie was.
    const stop = signalSeconds * sampleRate;
    const tailEarly = db(rms(outL, stop + 0.15 * sampleRate, stop + 0.35 * sampleRate) / dryRms);
    const tailLate = db(rms(outL, stop + 1.3 * sampleRate, stop + 1.5 * sampleRate) / dryRms);
    assert.ok(tailEarly < -12 && tailEarly > -30, `${name} tail 0.25 s after stop at ${tailEarly.toFixed(1)} dB re movie level`);
    assert.ok(tailEarly - tailLate > 10, `${name} tail barely decays (${tailEarly.toFixed(1)} -> ${tailLate.toFixed(1)} dB)`);
    assert.ok(tailLate > -75, `${name} tail dies instantly (${tailLate.toFixed(1)} dB)`);

    // Real peaks stay under full scale without needing the browser limiter.
    assert.ok(peak < 1, `${name} mix peaks at ${peak.toFixed(3)} (would clip)`);
    t.diagnostic([name, 'wet/dry dB', wetToDryDb.toFixed(2), 'peak', peak.toFixed(4)].join(' '));
    results[name] = { wetToDryDb, tailEarly, tailLate, peak };
  }
  // The IMAX room rings longer than the classic one.
  assert.ok(results.imax.tailLate > results.classic.tailLate, 'IMAX tail should outlast the classic tail');
});

async function graphHarness({ blocked = false, failWet = false, suspended = false, failEQ = false } = {}) {
  const nodes = [], sources = [], impulses = [], timers = new Set();
  let context;
  const param = () => ({ value: 0, ramps: [], cancelAndHoldAtTime() {}, cancelScheduledValues() {},
    setValueAtTime(value) { this.value = value; },
    setTargetAtTime(value, time, seconds) { this.ramps.push({ value, time, seconds }); } });
  function node(type) {
    const n = { type, outputs: [], gain: param(), frequency: param(), Q: param(),
      connect(target) { this.outputs.push(target); return target; },
      disconnect(target) { this.outputs = this.outputs.filter(x => target && x !== target); } };
    nodes.push(n);
    return n;
  }
  class Context extends EventTarget {
    constructor() { super(); context = this; }
    state = suspended ? 'suspended' : 'running'; currentTime = 0; sampleRate = 24000; destination = node('out');
    resume() { return this.allowed ? (this.state = 'running', Promise.resolve()) : Promise.reject(Error('blocked')); }
    createGain() { return node('gain'); }
    createBiquadFilter() { if (failEQ) throw Error('unavailable'); return node('filter'); }
    createConvolver() { if (failWet) throw Error('failed'); return node('convolver'); }
    createBuffer(channels, length) {
      impulses.push(length);
      return { getChannelData: () => new Float32Array(length) };
    }
    createDynamicsCompressor() { return { ...node('limiter'), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }; }
    createMediaElementSource() { const s = node('source'); sources.push(s); return s; }
    close() { return Promise.resolve(); }
  }
  const video = Object.assign(new EventTarget(), { crossOrigin: blocked ? null : 'anonymous', currentSrc: 'https://media.test/movie' });
  const window = { AudioContext: Context, setTimeout(fn) { timers.add(fn); return fn; }, clearTimeout(fn) { timers.delete(fn); } };
  const document = new EventTarget();
  const { attachCinemaAudio } = require('./cinema-module.cjs')('cinema-audio.ts', { './reverb-ir.mjs': await loadIr() },
    { document, location: { origin: 'https://vanta.test' }, window });
  const notices = [];
  const attach = () => attachCinemaAudio(video, text => notices.push(text));
  const wet = () => nodes.filter(n => n.type === 'convolver').map(n => n.outputs[0].outputs[0].gain.ramps.at(-1));
  return { attach, video, sources, impulses, notices, wet, document, context: () => context, flush: () => timers.forEach(fn => fn()) };
}

test('smart modes share the room output and wait for a running context before taking over', async () => {
  const h = await graphHarness({ suspended:true });
  h.video.paused = true;
  const audio = h.attach();
  audio.setMode('original');
  assert.equal(h.context(), undefined);
  audio.setMode('night');
  audio.setPreset('imax');
  await Promise.resolve();
  assert.equal(h.sources.length, 0);
  h.context().allowed = true;
  h.document.dispatchEvent(new Event('touchend'));
  await Promise.resolve();
  assert.equal(h.sources.length, 1);
  const [dry, send] = h.sources[0].outputs;
  const master = dry.outputs[0];
  assert.equal(send.outputs[0].outputs[0].outputs[0].outputs[0].outputs[0], master);
  const [bass, direct] = master.outputs;
  const voice = bass.outputs[0], compressor = voice.outputs[0], trim = compressor.outputs[0];
  assert.equal(voice.type, 'peaking');
  assert.equal(compressor.threshold.value, -32);
  assert.equal(trim.outputs[0], direct.outputs[0]);
  assert.equal(direct.gain.value, 0, 'no uncompressed first samples');
  assert.ok(trim.gain.value > 0 && trim.gain.value < 1);
  Object.assign(h.video,{paused:false,readyState:4});
  for (const mode of ['balanced','dialogue','original','night','original']) audio.setMode(mode);
  assert.equal(direct.gain.ramps.at(-1).value, 1);
  assert.equal(trim.gain.ramps.at(-1).value, 0);
  assert.equal(trim.gain.ramps.at(-1).seconds, direct.gain.ramps.at(-1).seconds);
  assert.equal(h.wet()[0].value, .21);
  audio.setMode('dialogue');
  audio.setPreset(null);
  h.flush();
  assert.equal(h.sources[0].outputs.length, 1);
  assert.ok(trim.gain.ramps.at(-1).value > 0);
  audio.dispose();
  assert.equal(trim.gain.ramps.at(-1).value, 0);
  assert.equal(h.sources.length, 1);
});

test('EQ failure preserves exactly one direct output and no CORS means no capture', async () => {
  for (const blocked of [true,false]) {
    const h = await graphHarness({ blocked,failEQ:true });
    h.attach().setMode('balanced');
    assert.equal(h.notices.length, 1);
    assert.equal(h.sources.length, blocked ? 0 : 1);
    if (!blocked) {
      const master = h.sources[0].outputs[0].outputs[0];
      assert.equal(master.outputs.length, 1);
      assert.equal(master.outputs[0].outputs[0], h.context().destination);
    }
  }
});

test('live crossfades preserve dry unity and stay under the louder wet gain through rapid reversals', async () => {
  const h = await graphHarness();
  const engine = h.attach();
  engine.setMix(0);
  engine.setPreset('imax');
  assert.equal(h.sources.length, 0);
  engine.setMix(1);
  assert.equal(h.wet()[0].value, 0.21);
  engine.setPreset('classic');
  const [old, next] = h.wet();
  assert.equal(old.value, 0);
  assert.equal(next.value, 0.17);
  assert.equal(old.seconds, next.seconds);
  assert.equal(old.time, next.time);
  for (let t = 0; t < 1; t += 0.001) {
    const total = 0.21 * Math.exp(-t/old.seconds) + next.value * (1-Math.exp(-t/next.seconds));
    assert.ok(total <= 0.210001 && total >= 0.169999);
  }
  engine.setPreset('imax');
  assert.equal(h.wet().length, 2);
  engine.setMix(9);
  assert.equal(h.wet()[0].value, 0.21 * 1.2);
  engine.setPreset(null);
  h.flush();
  assert.equal(h.sources[0].outputs.length, 1);
  assert.equal(h.sources[0].outputs[0].gain.value, 1);
  engine.dispose();
  h.attach().setPreset('imax');
  assert.equal(h.sources.length, 1);
});

test('pause lets a room decay, seek discards the tail and reuses the impulse', async () => {
  const h = await graphHarness();
  const engine = h.attach();
  engine.setPreset('classic');
  h.video.dispatchEvent(new Event('pause'));
  assert.equal(h.wet()[0].value, 0.17);
  h.video.dispatchEvent(new Event('seeking'));
  assert.equal(h.wet()[0].value, 0);
  assert.ok(h.wet()[0].seconds < 0.02);
  h.video.dispatchEvent(new Event('seeked'));
  assert.equal(h.wet()[1].value, 0.17);
  assert.equal(h.impulses.length, 1);
  engine.dispose();
  h.flush();
  assert.equal(h.sources[0].outputs.length, 1);
});

test('a non-CORS URL stays native and a failed wet effect leaves the dry path connected', async () => {
  for (const blocked of [true, false]) {
    const h = await graphHarness({ blocked, failWet: true });
    const engine = h.attach();
    engine.setPreset('imax');
    engine.setPreset('classic');
    assert.equal(h.notices.length, 1);
    assert.equal(h.sources.length, blocked ? 0 : 1);
    if (!blocked) assert.equal(h.sources[0].outputs[0].outputs[0].outputs[0].type, 'limiter');
  }
});

test('cinema sound remains isolated from the player and never touches playback sources', () => {
  // Same rule as the cinema scenes: the existing video element is the only media element.
  for (const [name, src] of [['audio engine', engine], ['bridge', bridge]]) {
    assert.doesNotMatch(src, /\.src\s*=|removeAttribute\(['"]src['"]\)|createElement\(['"](video|audio)['"]\)|new Hls|\.load\(\)/, `${name} touches the movie element`);
    assert.doesNotMatch(src, /video\.(volume|muted|playbackRate|currentTime)\s*=/, `${name} changes playback`);
  }
  // One MediaElementSource, built only when the AudioContext is actually running
  // (attaching it while suspended would silence the movie).
  assert.equal((engine.match(/createMediaElementSource\(/g) || []).length, 1);
  assert.match(engine, /if \(!ctx \|\| source \|\| unavailable \|\| disposed \|\| ctx\.state !== 'running'\) return;/);
  assert.match(engine, /const element = ctx\.createMediaElementSource\(video\);/);
  assert.match(engine, /element\.connect\(dry\)\.connect\(master\);/);
  assert.match(engine, /element\.connect\(lowCut\)\.connect\(highCut\)\.connect\(reverb\)\.connect\(warmth\)\.connect\(wetReturn\)\.connect\(master\);/);
  assert.match(engine, /master\.connect\(limiter\)\.connect\(ctx\.destination\);/);
  // Dry path is a plain gain of 1: fidelity untouched; reverb only on the wet branch.
  assert.match(engine, /const dry = ctx\.createGain\(\);\s*\n\s*dry\.gain\.value = 1;/);
  // Normalisation is done in the IR itself (energy 1 per channel), not by the node's
  // engine-specific heuristic, so the wet level is identical on every browser.
  assert.match(engine, /reverb\.normalize = false;/);
  assert.match(read('cinema', 'reverb-ir.mjs'), /const norm = energy > 0 \? 1 \/ Math\.sqrt\(energy\) : 0;/);
  assert.match(engine, /const buffer = ctx\.createBuffer\(2, ir\.length, ir\.sampleRate\);\s*\n\s*buffer\.getChannelData\(0\)\.set\(ir\.left\);\s*\n\s*buffer\.getChannelData\(1\)\.set\(ir\.right\);\s*\n\s*convolver\.buffer = buffer;/);
  assert.match(engine, /ramp\(wet\.gain, preset\.wet, FADE_IN_SECONDS\);/);
  assert.match(engine, /ramp\(wet\.gain, 0, FADE_OUT_SECONDS\);/);
  assert.match(engine, /param\.setTargetAtTime\(value, now, seconds\);/);
  for (const gesture of ["'pointerdown'", "'keydown'", "'touchend'"]) assert.ok(engine.includes(gesture), `missing unlock gesture ${gesture}`);
  assert.match(engine, /const started = ctx\.resume\(\);\s*\n\s*if \(started\) started\.then\(buildGraph\)\.catch\(\(\) => \{\}\);/);
  // If Web Audio is missing or refuses, the movie keeps its normal audio and the user is told once.
  assert.match(engine, /ctx = null;\s*\n\s*fail\('Cinema sound is not available in this browser; playing the normal audio\.'\);/);
  assert.match(engine, /fail\('Cinema sound is not available for this source; playing the normal audio\.'\);/);

  // Bridge: one engine per installation, preset follows the open auditorium, dry when closed.
  assert.match(bridge, /import \{ attachCinemaAudio, type CinemaAudio \} from '\.\/cinema-audio';/);
  assert.match(bridge, /let audio: CinemaAudio \| null = null;/);
  assert.match(bridge, /const syncAudio = \(\) => \{\s*\n\s*if \(!active\) \{\s*\n\s*audio\?\.setPreset\(null\);\s*\n\s*return;\s*\n\s*\}\s*\n\s*audio \?\?= attachCinemaAudio\(bindings\.video, \(message\) => bindings\.notify\(message\)\);\s*\n\s*audio\.setMix\(bindings\.getMix\?\.\(\) \?\? 1\);\s*\n\s*audio\.setPreset\(currentScene\);\s*\n\s*audio\.unlock\(\);\s*\n\s*\};/);
  assert.match(bridge, /paintSceneClasses\(\);\s*\n\s*syncAudio\(\);\s*\n\s*bindings\.onSettingChange\?\.\(enabled\);/);
  assert.match(bridge, /cinema\.open\(\);\s*\n\s*syncAudio\(\); \/\/ same room, new auditorium: swap the reverb preset live/);
  assert.match(bridge, /audio\?\.dispose\(\);\s*\n\s*audio = null;/);
  // The classic and IMAX presets line up with the two auditoriums.
  assert.match(engine, /export type CinemaAudioPreset = ReverbPresetName;/);
  assert.match(bridge, /audio\.setPreset\(currentScene\);/);
  assert.ok(html.includes("import { attachCinemaAudio } from './cinema/cinema-audio.ts';"));
  assert.ok(html.includes("audio.setPreset('imax')"));
  assert.ok(html.includes('audio.setMix(mix)'));
});
