// Device tier detection and render budget helpers for VANTA Cinema Mode. They
// are plain ESM so the renderer and the unit tests share the same decisions.

/** A `low` tier exists for touch-first phones/tablets and very cheap hardware. */
export const LOW_TIER_MAX_SHORT_SIDE = 900;
export const LOW_TIER_MAX_CORES = 2;
export const LOW_TIER_MAX_MEMORY_GB = 2;
/** Total pixels the low tier will shade per frame (~1.1 MP, a 1440x760 budget). */
export const LOW_TIER_MAX_PIXELS = 1_100_000;
/** Frame samples that drive the auditorium spill light. */
export const FULL_TIER_LIGHT_SAMPLE_MS = 240;
export const LOW_TIER_LIGHT_SAMPLE_MS = 900;
/** Screen light readback stride through the 24x16 sample canvas. */
export const FULL_TIER_SAMPLE_STEP = 32;
export const LOW_TIER_SAMPLE_STEP = 96;

/**
 * Rendering tier heuristic. Every `low` verdict requires a coarse pointer:
 *
 * - `low` for a coarse-pointer (touch-first) device whose short viewport edge is
 *   at most 900 CSS pixels, which covers every phone and most tablets while
 *   leaving touch laptops and desktop windows alone,
 * - `low` for a coarse-pointer device that also reports at most two gigabytes of
 *   device memory, where the full scene is hopeless even on a large tablet,
 * - `full` for everything else, which is the unchanged desktop/Tauri path.
 *
 * Bare CPU-core or device-memory counts are deliberately NOT a low-tier signal:
 * a virtualised or power-managed desktop reporting two cores or two gigabytes
 * still has a fine pointer and a real GPU, and demoting it hid the auditorium's
 * colored spill lights and flattened the whole room to a single white key light.
 * `hardwareConcurrency` stays in the signature so the call site and the tests
 * keep passing it, but it no longer decides the tier on its own.
 */
export function resolveRenderTier({ coarsePointer = false, viewportShortSide = 0, hardwareConcurrency = 0, deviceMemory = 0 } = {}) {
  if (!coarsePointer) return 'full';
  if (viewportShortSide > 0 && viewportShortSide <= LOW_TIER_MAX_SHORT_SIDE) return 'low';
  if (deviceMemory > 0 && deviceMemory <= LOW_TIER_MAX_MEMORY_GB) return 'low';
  // `hardwareConcurrency` is intentionally not consulted; see the comment above.
  return 'full';
}

/** Pixel ratio the full tier has always used, per quality setting. */
function basePixelRatio(quality, dpr) {
  if (quality === 'high') return Math.min(dpr, 1.75);
  if (quality === 'balanced') return Math.min(dpr, 1.3);
  return Math.min(dpr, 0.85);
}

/**
 * Effective pixel ratio for the current quality, tier and viewport. The full
 * tier keeps the historical values; the low tier additionally caps the ratio
 * and the total shaded pixels so a high-DPR phone cannot render 3-4 million
 * pixels per frame.
 */
export function computeRenderPixelRatio({ quality = 'balanced', tier = 'full', dpr = 1, width = 1, height = 1 } = {}) {
  const ratio = basePixelRatio(quality, dpr);
  if (tier !== 'low') return ratio;
  const capped = quality === 'high' ? Math.min(ratio, 1.25) : quality === 'balanced' ? Math.min(ratio, 1) : Math.min(ratio, 0.75);
  const pixels = Math.max(1, width) * Math.max(1, height);
  const budgetRatio = Math.sqrt(LOW_TIER_MAX_PIXELS / pixels);
  return Math.max(0.5, Math.min(capped, budgetRatio));
}

/** Shadow map edge length per quality; the low tier keeps a single cheap map. */
export function shadowMapSizeFor({ quality = 'balanced', tier = 'full' } = {}) {
  if (tier === 'low') return 512;
  return quality === 'high' ? 2048 : 1024;
}
