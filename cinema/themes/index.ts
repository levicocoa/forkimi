import type * as THREE from 'three';
import type { CinemaRenderTier } from '../perf';
import type { CinemaScene, CinemaThemeEnvironment, CinemaThemeName } from '../types';
import { MOON_ENVIRONMENT, buildMoonScene } from './moon';

/**
 * Cinema theme registry.
 *
 * The theater is the built-in default and has no module of its own: `null` from
 * `resolveCinemaTheme`/`resolveCinemaEnvironment` means "use buildAuditorium and
 * the historical theater values", so the default path is unchanged.
 *
 * Adding a theme means one exported environment + builder and one entry below.
 * Removing a theme means deleting its module, the one import line at the top of
 * this file and its entry in THEME_MODULES - all inside this file plus the
 * module itself. Nothing else in the codebase names a theme module, so the build
 * stays clean and the theater keeps working; a saved profile that still says
 * `moon` simply falls back to `theater`.
 */
export type CinemaSceneBuilder = (
  renderer: THREE.WebGLRenderer,
  videoTexture: THREE.Texture,
  tier: CinemaRenderTier,
) => CinemaScene;

export const CINEMA_THEME_DEFAULT: CinemaThemeName = 'theater';

/** Every theme that has its own module. The theater is handled outside it. */
const THEME_MODULES: Record<string, { environment: CinemaThemeEnvironment; build: CinemaSceneBuilder }> = {
  // Moon theme. Remove this entry, the import above and moon.ts to drop the theme.
  moon: { environment: MOON_ENVIRONMENT, build: buildMoonScene },
};

/**
 * Clamps any incoming name to a theme that actually exists. An unknown or
 * missing name falls back to the built-in theater, so a stale saved value from
 * an older profile can never break the scene.
 */
export function normalizeCinemaTheme(theme: unknown): CinemaThemeName {
  const name = typeof theme === 'string' ? theme : '';
  if (name === CINEMA_THEME_DEFAULT) return CINEMA_THEME_DEFAULT;
  return Object.prototype.hasOwnProperty.call(THEME_MODULES, name) ? (name as CinemaThemeName) : CINEMA_THEME_DEFAULT;
}

/** Every selectable theme name, theater first. Used by the app's theme list. */
export function cinemaThemeNames(): CinemaThemeName[] {
  return [CINEMA_THEME_DEFAULT, ...(Object.keys(THEME_MODULES) as CinemaThemeName[])];
}

/**
 * The builder for a modular theme, or `null` for the built-in theater, which the
 * renderer builds with `buildAuditorium` and its unchanged historical values.
 */
export function resolveCinemaTheme(theme: CinemaThemeName): CinemaSceneBuilder | null {
  const entry = THEME_MODULES[theme];
  return entry ? entry.build : null;
}

/**
 * The scene environment (background, fog, lens planes, framing) for a theme, or
 * `null` for the theater, meaning "keep the exact historical values".
 */
export function resolveCinemaEnvironment(theme: CinemaThemeName): CinemaThemeEnvironment | null {
  const entry = THEME_MODULES[theme];
  return entry ? entry.environment : null;
}
