export declare const CINEMA_SCREEN_HALF_WIDTH: number;
export declare const CINEMA_HOUSING_TOP_Y: number;
export declare const CINEMA_HOUSING_BOTTOM_Y: number;
export declare const CINEMA_RISER_SLOPE: number;
export declare const CINEMA_FOV_MIN: number;
export declare const CINEMA_FOV_MAX: number;
export declare const CINEMA_PORTRAIT_FOV_MAX: number;
export declare const CINEMA_PORTRAIT_TARGET_FOV: number;
export declare const CINEMA_PORTRAIT_PULLBACK: number;

/** Pre-zoom framing requirements for a viewport aspect. */
export interface CinemaFraming {
  aspect: number;
  /** Vertical fit of the screen housing, before the screen-size zoom. */
  verticalFov: number;
  /** Lens a narrow frame needs for the movie screen width; 0 on landscape. */
  horizontalFov: number;
  /** Upper clamp for the final lens. */
  maxFov: number;
  /** Portrait retreat in world units (0 on landscape/desktop). */
  pullback: number;
  /** Distance from the (possibly retreated) eye to the screen target. */
  distance: number;
}

export declare function cinemaHousingVerticalFov(eyeY: number, distance: number, top?: number, bottom?: number): number;
export declare function cinemaScreenHorizontalFov(distance: number, aspect: number, halfWidth?: number): number;

export declare function cinemaFitDistance(input: {
  aspect: number;
  fov?: number;
  halfWidth?: number;
}): number;

export declare function computePortraitPullback(input: {
  distance: number;
  aspect: number;
  maxPullback?: number;
  targetFov?: number;
  halfWidth?: number;
}): number;

export declare function computeCinemaFraming(input: {
  eyeY: number;
  distance: number;
  aspect: number;
  maxPullback?: number;
  halfWidth?: number;
  housingTop?: number;
  housingBottom?: number;
  riserSlope?: number;
}): CinemaFraming;
