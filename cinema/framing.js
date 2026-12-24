// Aspect-correct framing helpers for the cinema auditorium. They are plain ESM
// with no three.js or DOM dependency, so the renderer and the unit tests share
// exactly the same maths.

/**
 * Half-width of the projected movie surface in world units: the 28-unit widest
 * screen (auditorium `setVideoAspect` maxWidth) built at the screen wall's 1.08
 * scale. This is what must stay inside the horizontal frame on a narrow viewport.
 */
export const CINEMA_SCREEN_HALF_WIDTH = 15.12;
/** Top and bottom of the screen housing, in auditorium units. */
export const CINEMA_HOUSING_TOP_Y = 14.5;
export const CINEMA_HOUSING_BOTTOM_Y = 0.3;
/** Seating riser slope (ROW_RISE / ROW_SPACING) used to lift a retreated eye. */
export const CINEMA_RISER_SLOPE = 0.54 / 2.12;
/** Landscape/desktop lens bounds, unchanged from the original seated fit. */
export const CINEMA_FOV_MIN = 28;
export const CINEMA_FOV_MAX = 64;
/** A narrow frame needs a much wider lens to keep the same screen width. */
export const CINEMA_PORTRAIT_FOV_MAX = 95;
/** Comfortable lens the portrait retreat aims for, and its default ceiling. */
export const CINEMA_PORTRAIT_TARGET_FOV = 64;
export const CINEMA_PORTRAIT_PULLBACK = 32;

const DEG = 180 / Math.PI;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function safeAspect(aspect) {
  return Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
}

function safeDistance(distance) {
  return Math.max(0.5, Number.isFinite(distance) ? distance : 1);
}

/** Vertical field of view that covers the housing top and bottom edges. */
export function cinemaHousingVerticalFov(eyeY, distance, top = CINEMA_HOUSING_TOP_Y, bottom = CINEMA_HOUSING_BOTTOM_Y) {
  const topAngle = Math.atan2(top - eyeY, distance);
  const bottomAngle = Math.atan2(bottom - eyeY, distance);
  return (topAngle - bottomAngle) * DEG + 4;
}

/** Vertical field of view that covers `halfWidth` horizontally at this aspect. */
export function cinemaScreenHorizontalFov(distance, aspect, halfWidth = CINEMA_SCREEN_HALF_WIDTH) {
  return 2 * Math.atan(halfWidth / (safeDistance(distance) * safeAspect(aspect))) * DEG;
}

/**
 * Distance at which the movie screen exactly fills the frame width for a lens.
 * `fov` is the final vertical field of view.
 */
export function cinemaFitDistance({ aspect, fov = CINEMA_PORTRAIT_TARGET_FOV, halfWidth = CINEMA_SCREEN_HALF_WIDTH }) {
  const lens = clamp(Number.isFinite(fov) ? fov : CINEMA_PORTRAIT_TARGET_FOV, CINEMA_FOV_MIN, CINEMA_PORTRAIT_FOV_MAX);
  return halfWidth / (safeAspect(aspect) * Math.tan((lens * Math.PI) / 360));
}

/**
 * Portrait retreat. A phone in portrait has barely a third of the seated
 * horizontal coverage, so the camera moves back towards the rear rows until the
 * movie screen fits a comfortable lens, bounded by `maxPullback` so the eye
 * stays inside the auditorium. Always zero on landscape/desktop viewports.
 */
export function computePortraitPullback({
  distance,
  aspect,
  maxPullback = CINEMA_PORTRAIT_PULLBACK,
  targetFov = CINEMA_PORTRAIT_TARGET_FOV,
  halfWidth = CINEMA_SCREEN_HALF_WIDTH,
}) {
  const limit = Math.max(0, Number.isFinite(maxPullback) ? maxPullback : 0);
  if (safeAspect(aspect) >= 1 || limit <= 0) return 0;
  return clamp(cinemaFitDistance({ aspect, fov: targetFov, halfWidth }) - safeDistance(distance), 0, limit);
}

/**
 * Seated framing requirements for a viewport aspect. Every returned angle is
 * PRE-zoom, so the caller keeps applying the screen-size zoom itself (dividing
 * the vertical fit by the screen size) exactly as it did before:
 *
 * - Landscape/desktop (aspect >= 1): exactly the original behaviour - the 50-64
 *   degree vertical housing fit divided by the screen-size zoom, clamped to
 *   28-64 degrees, with no camera retreat. Horizontal coverage is always wider
 *   there, so nothing is cropped.
 * - Portrait (aspect < 1): the eye retreats (`pullback`, plus the matching
 *   riser lift) towards the rear rows, and the lens is floored by the vertical
 *   angle the movie screen subtends horizontally, capped at
 *   `CINEMA_PORTRAIT_FOV_MAX`. The screen-size zoom still applies to the seated
 *   vertical fit but never shrinks the lens below that floor, so a phone shows
 *   the whole movie instead of a zoomed crop of its centre.
 */
export function computeCinemaFraming({
  eyeY,
  distance,
  aspect,
  maxPullback = CINEMA_PORTRAIT_PULLBACK,
  halfWidth = CINEMA_SCREEN_HALF_WIDTH,
  housingTop = CINEMA_HOUSING_TOP_Y,
  housingBottom = CINEMA_HOUSING_BOTTOM_Y,
  riserSlope = CINEMA_RISER_SLOPE,
}) {
  const aspectValue = safeAspect(aspect);
  const baseDistance = safeDistance(distance);
  const seatedVerticalFov = (atEyeY, atDistance) => clamp(cinemaHousingVerticalFov(atEyeY, atDistance, housingTop, housingBottom), 50, CINEMA_FOV_MAX);
  if (aspectValue >= 1) {
    return {
      aspect: aspectValue,
      verticalFov: seatedVerticalFov(eyeY, baseDistance),
      // Landscape coverage is always wider than the vertical fit, so no floor.
      horizontalFov: 0,
      maxFov: CINEMA_FOV_MAX,
      pullback: 0,
      distance: baseDistance,
    };
  }
  const pullback = computePortraitPullback({ distance: baseDistance, aspect: aspectValue, maxPullback, halfWidth });
  const retreatedDistance = baseDistance + pullback;
  const retreatedEyeY = eyeY + pullback * riserSlope;
  return {
    aspect: aspectValue,
    verticalFov: seatedVerticalFov(retreatedEyeY, retreatedDistance),
    horizontalFov: cinemaScreenHorizontalFov(retreatedDistance, aspectValue, halfWidth),
    maxFov: CINEMA_PORTRAIT_FOV_MAX,
    pullback,
    distance: retreatedDistance,
  };
}
