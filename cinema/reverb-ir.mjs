/**
 * Synthetic cinema-hall impulse responses for the Web Audio ConvolverNode.
 *
 * Pure maths (no DOM, no Web Audio), so the same generator runs in the browser and
 * in the tests. Each preset is a stereo impulse response: a few discrete early
 * reflections after a short pre-delay, then a diffuse noise tail that decays by 60 dB
 * over `rt60` seconds and gets darker as it dies away (air absorption). Left and right
 * use independent noise so the tail wraps around the listener instead of sitting in
 * the middle of the head like a mono echo.
 */

/** @typedef {'imax' | 'classic'} ReverbPresetName */

/**
 * @typedef {object} ReverbPreset
 * @property {number} rt60            Seconds for the tail to fall 60 dB (the reverb "size").
 * @property {number} preDelayMs      Gap between the direct sound and the first reflection.
 * @property {number[]} earlyMs       Arrival times of the discrete early reflections.
 * @property {number} earlyGain       Level of the first early reflection (later ones decay).
 * @property {number} lateGain        Level of the diffuse tail relative to the early part.
 * @property {number} wet             Reverb return level vs. the untouched dry signal.
 * @property {number} sendLowCutHz    Low cut on what is fed into the reverb (keeps rumble out).
 * @property {number} sendHighCutHz   High cut on the reverb send (distance dulls the top end).
 * @property {number} wetLowShelfHz   Warmth added to the reverb return only (never the dry sound).
 * @property {number} wetLowShelfDb   Gain of that low shelf in dB.
 * @property {number} dampFromHz      Tail brightness right after the onset.
 * @property {number} dampToHz        Tail brightness one RT60 later.
 * @property {number} seed            Deterministic noise seed (tests depend on it).
 */

/** @type {Record<ReverbPresetName, ReverbPreset>} */
export const REVERB_PRESETS = {
  // The big IMAX room: long, enveloping tail but a fairly low return level so dialogue
  // stays dry and clear and the echo is felt more than heard.
  imax: {
    rt60: 2.2,
    preDelayMs: 26,
    earlyMs: [34, 52, 67, 83, 104, 121, 149, 178, 212],
    earlyGain: 0.42,
    lateGain: 1.9,
    wet: 0.21,
    sendLowCutHz: 110,
    sendHighCutHz: 8500,
    wetLowShelfHz: 130,
    wetLowShelfDb: 3,
    dampFromHz: 9000,
    dampToHz: 1800,
    seed: 0x1a2b3c4d,
  },
  // The classic room: smaller, shorter tail, a little less of it.
  classic: {
    rt60: 1.5,
    preDelayMs: 16,
    earlyMs: [22, 36, 48, 61, 79, 96, 118, 141],
    earlyGain: 0.36,
    lateGain: 1.6,
    wet: 0.17,
    sendLowCutHz: 120,
    sendHighCutHz: 7500,
    wetLowShelfHz: 140,
    wetLowShelfDb: 2,
    dampFromHz: 8000,
    dampToHz: 2200,
    seed: 0x5c3e7f11,
  },
};

/** Small deterministic PRNG (mulberry32): same impulse response on every run. */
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

/**
 * Build one stereo impulse response for a preset.
 * @param {ReverbPreset} preset
 * @param {{ sampleRate?: number }} [options]
 * @returns {{ left: Float32Array, right: Float32Array, sampleRate: number, length: number }}
 */
export function createImpulseResponse(preset, options = {}) {
  const sampleRate = Math.max(8000, Math.floor(options.sampleRate || 48000));
  const rng = mulberry32(preset.seed);
  const pre = Math.round((preset.preDelayMs / 1000) * sampleRate);
  // The diffuse tail begins just after the first discrete reflection, then swells in.
  const tailStart = pre + Math.round(((preset.earlyMs[0] + 6) / 1000) * sampleRate);
  const length = tailStart + Math.round(preset.rt60 * 1.1 * sampleRate);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const channels = [left, right];

  // Early reflections: discrete taps, alternating sides, each one weaker than the last.
  for (let k = 0; k < preset.earlyMs.length; k += 1) {
    const at = pre + Math.round((preset.earlyMs[k] / 1000) * sampleRate) + Math.round((rng() - 0.5) * 6);
    if (at <= 0 || at >= length) continue;
    const gain = preset.earlyGain * Math.pow(0.72, k);
    // Each reflection arrives from one side (left wall, right wall, left, ...), so the early
    // part adds no mono centre energy; the side bounce is what makes the room feel wide.
    if (k % 2) right[at] += gain;
    else left[at] -= gain;
  }

  // Diffuse tail: independent noise per channel, exponential decay, progressive damping.
  const decay = Math.log(1000) / preset.rt60; // -60 dB after rt60 seconds
  const ratio = preset.dampToHz / preset.dampFromHz;
  const tailLength = length - tailStart;
  for (let c = 0; c < 2; c += 1) {
    const out = channels[c];
    let lp = 0;
    let lowRemoved = 0;
    for (let n = 0; n < tailLength; n += 1) {
      const t = n / sampleRate;
      const envelope = Math.exp(-t * decay);
      // Bright at the onset, darker as the tail dies: one-pole low-pass per sample.
      const fc = preset.dampFromHz * Math.pow(ratio, Math.min(1, t / preset.rt60));
      const a = 1 - Math.exp((-2 * Math.PI * fc) / sampleRate);
      lp += a * (rng() * 2 - 1 - lp);
      // Gentle one-pole high-pass so the tail does not build up rumble.
      lowRemoved += 0.02 * (lp - lowRemoved);
      // The diffuse field builds up over ~60 ms of scattered reflections, so it swells in
      // behind the discrete early taps instead of starting at full level with them.
      const swell = Math.pow(Math.min(1, n / (0.06 * sampleRate)), 1.5);
      out[tailStart + n] += (lp - lowRemoved) * envelope * swell;
    }
  }

  // Balance the diffuse tail against the early reflections, then give every channel an
  // energy of exactly 1. Convolved with normalize = false that makes the reverb a
  // unity-gain effect: a steady signal returns at the same RMS it went in, so the wet
  // knob in the presets is the true reverb level on every browser (no reliance on the
  // ConvolverNode's own, engine-specific, normalisation).
  let earlyEnergy = 0;
  let tailEnergy = 0;
  for (let c = 0; c < 2; c += 1) {
    const out = channels[c];
    for (let n = 0; n < tailStart && n < length; n += 1) earlyEnergy += out[n] * out[n];
    for (let n = tailStart; n < length; n += 1) tailEnergy += out[n] * out[n];
  }
  const earlyScale = earlyEnergy > 0 ? 1 / Math.sqrt(earlyEnergy) : 0;
  const tailScale = tailEnergy > 0 ? preset.lateGain / Math.sqrt(tailEnergy) : 0;
  for (let n = 0; n < length; n += 1) {
    left[n] *= n < tailStart ? earlyScale : tailScale;
    right[n] *= n < tailStart ? earlyScale : tailScale;
  }

  // Fade the last 40 ms to zero so the buffer never ends on a click, then normalise.
  const fade = Math.min(Math.round(0.04 * sampleRate), Math.floor(length / 4));
  const edges = new Float32Array(length);
  for (let n = 0; n < length; n += 1) {
    const fromEnd = length - 1 - n;
    edges[n] = fromEnd < fade ? fromEnd / fade : 1;
  }
  for (let c = 0; c < 2; c += 1) {
    const out = channels[c];
    let energy = 0;
    for (let n = 0; n < length; n += 1) {
      out[n] *= edges[n];
      energy += out[n] * out[n];
    }
    const norm = energy > 0 ? 1 / Math.sqrt(energy) : 0;
    for (let n = 0; n < length; n += 1) out[n] *= norm;
  }
  return { left, right, sampleRate, length };
}