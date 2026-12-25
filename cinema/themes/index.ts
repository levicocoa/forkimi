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
 * A theme that ships its own engine (its own renderer/canvas, selected by the
 * bridge instead of by `CinemaMode`) is listed in EXTERNAL_THEMES instead.
 *
 * Removing a theme:
 *  - module theme: delete its module, the one import line at the top of this
 *    file and its entry in THEME_MODULES;
 *  - external theme: delete its engine directory (e.g. `cinema/imax/`), its
 *    entry in EXTERNAL_THEMES, the bridge's engine branch and the
 *    `cinemaThemes` row in index.html.
 * Nothing else in the codebase names a theme module, so the build stays clean
 * and the theater keeps working; a saved profile that still names a removed
 * theme simply falls back to `theater`.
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
 * Themes `CinemaMode` cannot build itself. The IMAX scene ships its own engine
 * (own renderer/canvas) in `cinema/imax/` and the forkimi bridge picks it by
 * theme name, so it is a valid selectable theme with no module here.
 */
export const EXTERNAL_THEMES: readonly CinemaThemeName[] = ['imax'];

/**
 * Clamps any incoming name to a theme that actually exists. An unknown or
 * missing name falls back to the built-in theater, so a stale saved value from
 * an older profile can never break the scene.
 */
export function normalizeCinemaTheme(theme: unknown): CinemaThemeName {
  const name = typeof theme === 'string' ? theme : '';
  if (name === CINEMA_THEME_DEFAULT) return CINEMA_THEME_DEFAULT;
  if (EXTERNAL_THEMES.includes(name as CinemaThemeName)) return name as CinemaThemeName;
  return Object.prototype.hasOwnProperty.call(THEME_MODULES, name) ? (name as CinemaThemeName) : CINEMA_THEME_DEFAULT;
}

/** Every selectable theme name, theater first, with no duplicates. */
export function cinemaThemeNames(): CinemaThemeName[] {
  const names: CinemaThemeName[] = [CINEMA_THEME_DEFAULT];
  for (const name of [...(Object.keys(THEME_MODULES) as CinemaThemeName[]), ...EXTERNAL_THEMES]) {
    if (!names.includes(name)) names.push(name);
  }
  return names;
}

/**
 * The theme `CinemaMode` should build for a selectable theme. Themes with no
 * module of their own (the built-in theater and the external engines) fall back
 * to 'theater', so `CinemaMode` is never handed a scene it cannot build.
 */
export function sceneThemeFor(theme: CinemaThemeName): CinemaThemeName {
  return Object.prototype.hasOwnProperty.call(THEME_MODULES, theme) ? theme : CINEMA_THEME_DEFAULT;
}

/**
 * The builder for a modular theme, or `null` for the built-in theater and for
 * external themes, which ship their own engine outside `CinemaMode`.
 */
export function resolveCinemaTheme(theme: CinemaThemeName): CinemaSceneBuilder | null {
  const entry = THEME_MODULES[theme];
  return entry ? entry.build : null;
}

/**
 * The scene environment (background, fog, lens planes, framing) for a theme, or
 * `null` for the theater and external themes, meaning "keep the exact
 * historical values".
 */
export function resolveCinemaEnvironment(theme: CinemaThemeName): CinemaThemeEnvironment | null {
  const entry = THEME_MODULES[theme];
  return entry ? entry.environment : null;
}
