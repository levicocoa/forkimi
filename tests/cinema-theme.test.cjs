const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const mode = fs.readFileSync(path.join(root, 'cinema/CinemaMode.ts'), 'utf8');
const room = fs.readFileSync(path.join(root, 'cinema/auditorium.ts'), 'utf8');
const types = fs.readFileSync(path.join(root, 'cinema/types.ts'), 'utf8');
const registry = fs.readFileSync(path.join(root, 'cinema/themes/index.ts'), 'utf8');
const moonPath = path.join(root, 'cinema/themes/moon.ts');
const moon = fs.readFileSync(moonPath, 'utf8');
const bridge = fs.readFileSync(path.join(root, 'cinema/forkimi-bridge.ts'), 'utf8');

test('the Moon theme is a self-contained module behind a one-entry registry', () => {
  assert.ok(fs.existsSync(moonPath));
  // The registry is the only place that names the theme module.
  assert.match(registry, /from '\.\/moon'/);
  assert.match(registry, /moon: \{ environment: MOON_ENVIRONMENT, build: buildMoonScene \}/);
  // The renderer and the app know theme *names*, never the module: removing
  // cinema/themes/moon.ts plus that one registry line cannot break a reference.
  assert.doesNotMatch(mode, /themes\/moon|buildMoonScene/);
  assert.doesNotMatch(html, /themes\/moon|buildMoonScene/);
  assert.doesNotMatch(types, /themes\/moon|buildMoonScene/);
  assert.match(registry, /Remove this entry, the import above and moon\.ts to drop the theme/);
});

test('the theme registry keeps the theater as the built-in default', () => {
  assert.match(registry, /export const CINEMA_THEME_DEFAULT: CinemaThemeName = 'theater'/);
  // An unknown or stale value must fall back to the theater, never throw.
  assert.match(registry, /export function normalizeCinemaTheme\(theme: unknown\): CinemaThemeName/);
  assert.match(registry, /return Object\.prototype\.hasOwnProperty\.call\(THEME_MODULES, name\) \? \(name as CinemaThemeName\) : CINEMA_THEME_DEFAULT;/);
  // A theme without a module resolves to null, which the renderer reads as
  // "build the theater with the historical values".
  assert.match(registry, /export function resolveCinemaTheme\(theme: CinemaThemeName\): CinemaSceneBuilder \| null/);
  assert.match(registry, /return entry \? entry\.build : null;/);
  assert.match(registry, /return entry \? entry\.environment : null;/);
  assert.match(mode, /if \(builder\) return builder\(renderer, blankTexture, tier\);\s*\n\s*return buildAuditorium\(renderer, blankTexture, tier\);/);
});

test('switching themes rebuilds the scene and re-binds the movie texture', () => {
  assert.match(mode, /const applyTheme = \(theme: CinemaThemeName, immediate = false\) => \{/);
  assert.match(mode, /if \(next === settings\.theme\) return;/);
  assert.match(mode, /disposeSceneContent\(previous\)/);
  assert.match(mode, /auditorium = buildThemeScene\(next\)/);
  assert.match(mode, /auditorium\.screenMaterial\.map = videoTexture \|\| blankTexture;/);
  assert.match(mode, /if \(video && video\.videoWidth && video\.videoHeight\) \{\s*\n\s*auditorium\.setVideoAspect/);
  // The theme name is clamped on the way in, and an unknown value is a no-op.
  // An external theme (its own engine outside this module) builds the theater
  // scene here, so this module never receives a theme it cannot build.
  assert.match(mode, /const next = sceneThemeFor\(normalizeCinemaTheme\(patch\.theme\)\);/);
  assert.match(mode, /theme: sceneThemeFor\(normalizeCinemaTheme\(options\.theme \?\? CINEMA_THEME_DEFAULT\)\)/);
  // A theme that owns resources outside the scene graph releases them here.
  assert.match(mode, /target\.dispose\?\.\(\);/);
  assert.match(mode, /disposeSceneContent\(auditorium\);/);
});

test('the Moon scene satisfies the same contract as the theater auditorium', () => {
  // The renderer reads these from any theme, so the moon builder must return all
  // of them or the shared code would break.
  for (const key of [
    'group',
    'seats',
    'videoMesh',
    'screenMaterial',
    'screenLight',
    'setVideoAspect',
    'setQuality',
    'setScreenIllumination',
    'update',
    'ledMaterial',
  ]) {
    assert.match(moon, new RegExp(`\\n    ${key},`), `moon scene is missing ${key}`);
  }
  assert.match(moon, /\n    materials: \{ textures \},/);
  // The sightline report is built inline from the seat list.
  assert.match(moon, /\n    sightlineReport: \{ \.\.\.MOON_SIGHTLINE_REPORT, seatCount: seats\.length \},/);
  // The movie surface keeps the exact screen contract the subtitle and fallback
  // code depends on: a unit mesh whose local X/Y span +-0.5, scaled to size.
  assert.match(moon, /new THREE\.Mesh\(curvedVideoGeometry\(lowPower \? 16 : 64\), screenMaterial\)/);
  assert.match(moon, /videoMesh\.name = 'VANTA_ActualMovieScreen'/);
  assert.match(moon, /videoMesh\.scale\.set\(width, height, 1\)/);
  assert.match(room, /export function curvedVideoGeometry\(segments = 64\)/);
  // The screen material comes from the shared factory, so the movie pixels are
  // never tone mapped or lit by the theme.
  assert.match(moon, /const screenMaterial = createScreenMaterial\(videoTexture\);/);
});

test('every Moon light intensity is compressed and capped', () => {
  assert.match(moon, /const MOON_SCREEN_LIGHT_MAX = 1\.6;/);
  assert.match(moon, /const MOON_SPOT_LIGHT_MAX = 6;/);
  assert.match(moon, /const MOON_SPILL_LIGHT_MAX = 1\.9;/);
  assert.match(moon, /const compressed = compressLuminance\(luminance\);/);
  assert.match(moon, /screenLight\.intensity = Math\.min\(MOON_SCREEN_LIGHT_MAX, /);
  assert.match(moon, /shadowLight\.intensity = Math\.min\(MOON_SPOT_LIGHT_MAX, /);
  assert.match(moon, /leftSpill\.intensity = rightSpill\.intensity = Math\.min\(/);
  // No bare intensity assignment may survive anywhere in the theme.
  const assignments = moon.match(/\.intensity = (?!Math\.min|rightSpill)/g) || [];
  assert.equal(assignments.length, 0, 'an uncapped light intensity assignment was found');
  assert.match(moon, /leftSpill\.intensity = rightSpill\.intensity = Math\.min\(\s*\n\s*MOON_SPILL_LIGHT_MAX,\s*\n\s*\(0\.35 \+ compressed \* 1\.5\) \* level \* \(lowPower \? LOW_TIER_SPILL_FACTOR : 1\),/);
  // The spill lights stay visible on both tiers, exactly like the theater.
  assert.doesNotMatch(moon, /visible = false/);
});

test('the Moon theme is default-off and remembered once chosen', () => {
  assert.match(html, /cinemaTheme: 'theater',/);
  assert.match(html, /const cinemaThemes = \[\s*\n\s*\['theater', 'Theater'\],\s*\n\s*\['imax', 'IMAX'\],\s*\n\s*\['moon', 'Moon'\],\s*\n\];/);
  assert.match(html, /function cinemaTheme\(\) \{\s*\n\s*const name = user\?\.cinemaTheme;\s*\n\s*return cinemaThemes\.some\(\(\[id\]\) => id === name\) \? name : 'theater';/);
  assert.match(html, /function setCinemaTheme\(theme\) \{\s*\n\s*const next = cinemaThemes\.some\(\(\[id\]\) => id === theme\) \? theme : 'theater';\s*\n\s*if \(user\) user\.cinemaTheme = next;\s*\n\s*save\(\);/);
  assert.match(html, /item\('Cinema theme', "playerOptions\('cinematheme'\)"\)/);
  assert.match(html, /getCinemaTheme: \(\) => \(user \? cinemaTheme\(\) : 'theater'\)/);
  assert.match(html, /getTheme: bindings\.getCinemaTheme/);
  assert.match(bridge, /const themeName = \(\): CinemaThemeName => normalizeCinemaTheme\(bindings\.getTheme\?\.\(\) \?\? CINEMA_THEME_DEFAULT\);/);
  assert.match(bridge, /setTheme,/);
});

test('IMAX is a third selectable theme that ships its own engine', () => {
  // The name is part of the settings type, and index.html offers it as a row.
  assert.match(types, /export type CinemaThemeName = 'theater' \| 'moon' \| 'imax';/);
  assert.match(html, /\['imax', 'IMAX'\],/);
  // The registry accepts it without a module: the bridge picks its engine.
  assert.match(registry, /export const EXTERNAL_THEMES: readonly CinemaThemeName\[\] = \['imax'\];/);
  assert.match(registry, /if \(EXTERNAL_THEMES\.includes\(name as CinemaThemeName\)\) return name as CinemaThemeName;/);
  assert.match(registry, /export function sceneThemeFor\(theme: CinemaThemeName\): CinemaThemeName/);
  // sceneThemeFor keeps CinemaMode on a scene it can build, and the default stays.
  assert.match(registry, /return Object\.prototype\.hasOwnProperty\.call\(THEME_MODULES, theme\) \? theme : CINEMA_THEME_DEFAULT;/);
  assert.match(registry, /export const CINEMA_THEME_DEFAULT: CinemaThemeName = 'theater';/);
  // An external theme has no module, so it resolves to the built-in theater path.
  assert.match(mode, /theme: sceneThemeFor\(normalizeCinemaTheme\(options\.theme \?\? CINEMA_THEME_DEFAULT\)\)/);
});

test('the Moon scene keeps its detail but honours the render tier', () => {
  // Detail: an instanced crater field, instanced rocks, a displaced ground, an
  // Earth with an atmosphere shell and a real starfield - all procedural.
  assert.match(moon, /new THREE\.InstancedMesh\(craterGeometry, craterMaterial, craterCount\)/);
  assert.match(moon, /new THREE\.InstancedMesh\(rockGeometry, rockMaterial, rockCount\)/);
  assert.match(moon, /function buildGroundGeometry\(rings: number, segments: number\)/);
  assert.match(moon, /function buildCraterGeometry\(steps: number, radialSegments: number\)/);
  assert.match(moon, /new THREE\.Points\(starGeometry, starMaterial\)/);
  assert.match(moon, /atmosphere\.name = 'VANTA_EarthAtmosphere';/);
  assert.doesNotMatch(moon, /https?:\/\//, 'the theme must not fetch remote assets');
  // Tier: fewer instances, no atmosphere shell, no shadow casting, and no
  // per-frame animation on the low tier.
  assert.match(moon, /const lowPower = tier === 'low';/);
  assert.match(moon, /const craterCount = lowPower \? 26 : 64;/);
  assert.match(moon, /const rockCount = lowPower \? 60 : 240;/);
  assert.match(moon, /const starCount = lowPower \? STAR_COUNT_LOW : STAR_COUNT_FULL;/);
  assert.match(moon, /if \(!lowPower\) \{\s*\n\s*const atmosphereMaterial/);
  assert.match(moon, /if \(lowPower \|\| !ambientMotion\) return;/);
  // Quality: same high/balanced/low shadow-map ladder, capped like the theater.
  assert.match(moon, /let size = quality === 'high' \? 2048 : 1024;/);
  assert.match(moon, /if \(shadowCap > 0\) size = Math\.min\(size, shadowCap\);/);
});

test('the Moon theme frames the screen in open space with the Earth behind it', () => {
  assert.match(moon, /export const MOON_ENVIRONMENT: CinemaThemeEnvironment = \{/);
  // Space has no fog, and the lens has to reach the starfield.
  assert.match(moon, /fog: null,/);
  assert.match(moon, /cameraNear: 0\.1,/);
  assert.match(moon, /cameraFar: 760,/);
  assert.match(moon, /screenTarget: \[0, SCREEN_CENTER_Y, SCREEN_CENTER_Z\],/);
  // The renderer reads the theme's own framing values rather than the theater's.
  assert.match(mode, /const framingForTheme = \(environment: CinemaThemeEnvironment \| null\) => \(\{/);
  assert.match(mode, /environment \? environment\.screenHalfWidth : CINEMA_SCREEN_HALF_WIDTH/);
  assert.match(mode, /environment \? environment\.rearBound : REAR_WALL_Z_MARGIN/);
  // The Earth sits above and behind the screen, out of reach of the ground.
  assert.match(moon, /const EARTH_POSITION = new THREE\.Vector3\(/);
  assert.match(moon, /earth\.name = 'VANTA_Earth';/);
  // The screen hovers rather than being mounted in a wall.
  assert.match(moon, /videoMesh\.position\.y = SCREEN_CENTER_Y \+ hover;/);
  assert.match(moon, /frameGroup\.position\.y = SCREEN_CENTER_Y \+ hover;/);
});
