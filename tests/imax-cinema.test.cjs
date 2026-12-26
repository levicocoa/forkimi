const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');
const html = read('index.html');
const bridge = read('cinema', 'forkimi-bridge.ts');
const adapter = read('cinema', 'imax', 'imax-cinema.ts');
const imaxCinema = read('cinema', 'imax', 'Cinema.ts');
const imaxScreen = read('cinema', 'imax', 'screen.ts');
const imaxConfig = read('cinema', 'imax', 'config.ts');

/** Read `key: number` entries out of the SCREEN object literal in config.ts. */
function screenConfig() {
  const body = imaxConfig.slice(imaxConfig.indexOf('export const SCREEN'), imaxConfig.indexOf('};', imaxConfig.indexOf('export const SCREEN')));
  const out = {};
  for (const [, key, value] of body.matchAll(/(\w+):\s*(-?[\d.]+)/g)) out[key] = Number(value);
  return out;
}

/** Independent re-measure of the model screen straight from its surface definition. */
function measureFromConfig(S, samples = 2000) {
  const point = (u, v) => {
    const s = Math.sin(Math.PI * u);
    const yb = S.bottom - S.droop * s;
    const yt = S.top + S.crown * s;
    return { x: S.x0 + u * (S.x1 - S.x0), y: yb + (yt - yb) * v, z: S.z - S.curve * (1 - (2 * u - 1) ** 2) };
  };
  let arc = 0;
  let prev = point(0, 0);
  for (let i = 1; i <= samples; i += 1) {
    const p = point(i / samples, 0);
    arc += Math.hypot(p.x - prev.x, p.z - prev.z);
    prev = p;
  }
  let top = Infinity;
  let bottom = -Infinity;
  let fullTop = -Infinity;
  let fullBottom = Infinity;
  for (let i = 0; i <= samples; i += 1) {
    const yt = point(i / samples, 1).y;
    const yb = point(i / samples, 0).y;
    top = Math.min(top, yt);
    bottom = Math.max(bottom, yb);
    fullTop = Math.max(fullTop, yt);
    fullBottom = Math.min(fullBottom, yb);
  }
  return { width: arc, height: top - bottom, top, bottom, fullHeight: fullTop - fullBottom, aspect: arc / (top - bottom) };
}

function fit(aspect, m) {
  const safe = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
  let w = m.width;
  let h = w / safe;
  if (h > m.height) {
    h = m.height;
    w = h * safe;
  }
  return { x: (m.width - w) / 2, y: m.bottom + (m.height - h) / 2, w, h };
}

test('IMAX scene ships beside the classic Cinema Mode, not instead of it', () => {
  for (const file of [
    'Cinema.ts',
    'architecture.ts',
    'builder.ts',
    'config.ts',
    'film.ts',
    'floor.ts',
    'materials.ts',
    'screen.ts',
    'seats.ts',
    'textures.ts',
    'imax-cinema.ts',
    'imax-cinema.css',
  ]) {
    assert.ok(fs.existsSync(path.join(root, 'cinema', 'imax', file)), `missing cinema/imax/${file}`);
  }
  for (const file of ['CinemaMode.ts', 'auditorium.ts', 'forkimi-bridge.ts', 'index.ts', 'cinema-mode.css']) {
    assert.ok(fs.existsSync(path.join(root, 'cinema', file)), `classic scene file removed: cinema/${file}`);
  }
  assert.match(bridge, /import \{ initCinemaMode, type CinemaMode, type CinemaModeOptions \} from '\.\/index';/);
  assert.match(bridge, /import \{ initImaxCinema \} from '\.\/imax\/imax-cinema';/);
});

test('the movie is fitted to the measured size of the model screen', () => {
  const S = screenConfig();
  assert.deepEqual(
    { x0: S.x0, x1: S.x1, bottom: S.bottom, top: S.top, droop: S.droop, crown: S.crown, curve: S.curve },
    { x0: -2.1, x1: 21.3, bottom: -6.1, top: 8.9, droop: 1.22, crown: 0.24, curve: 1.25 },
  );
  // Measured from the surface: curved width (arc length along the screen) and the shortest
  // column of the mesh, which excludes the drooping corners and the crowned top centre.
  const m = measureFromConfig(S);
  assert.ok(Math.abs(m.width - 23.5768) < 0.002, `measured curved width ${m.width}`);
  assert.ok(Math.abs(m.height - 15) < 1e-9, `measured playable height ${m.height}`);
  assert.ok(Math.abs(m.aspect - 1.5718) < 0.001, `measured aspect ${m.aspect}`);
  assert.ok(Math.abs(m.fullHeight - 16.46) < 1e-9, `full height ${m.fullHeight}`);

  // Every picture stays inside the measured playable area and keeps its aspect ratio.
  for (const aspect of [16 / 9, 4 / 3, 2.39, 21 / 9, 1]) {
    const r = fit(aspect, m);
    assert.ok(r.x >= -1e-9 && r.x + r.w <= m.width + 1e-9, `x overflow for ${aspect}`);
    assert.ok(r.y >= m.bottom - 1e-9 && r.y + r.h <= m.top + 1e-9, `y overflow for ${aspect}`);
    assert.ok(Math.abs(r.w / r.h - aspect) < 1e-9, `aspect changed for ${aspect}`);
  }
  // 16:9 is full width and slightly letterboxed (13.26 m of the 15 m playable height).
  const wide = fit(16 / 9, m);
  assert.ok(Math.abs(wide.w - m.width) < 1e-9 && Math.abs(wide.h - 13.262) < 0.002);
  // 4:3 is limited by height instead and centred horizontally (pillarboxed).
  const tall = fit(4 / 3, m);
  assert.ok(Math.abs(tall.h - 15) < 1e-9 && Math.abs(tall.x - 1.788) < 0.002);
  // Fit rect falls back to 16:9 when the video has no real dimensions yet.
  assert.deepEqual(fit(NaN, m), wide);

  assert.match(imaxScreen, /export function measureScreen\(NU = 96, NV = 24\): ScreenMetrics/);
  assert.match(imaxScreen, /export function fitRect\(aspect: number, m: ScreenMetrics = measureScreen\(\)\)/);
  assert.match(imaxScreen, /const metrics = measureScreen\(NU, NV\);/);
  assert.match(imaxScreen, /const r = fitRect\(aspect, metrics\);\s*\n\s*material\.uniforms\.uRect\.value\.set\(r\.x, r\.y, r\.w, r\.h\);/);
  // The old hard-coded height guess must be gone.
  assert.doesNotMatch(imaxScreen, /SCREEN\.top - SCREEN\.bottom/);
  // The real frame size of the playing video drives the fit, also when it changes mid-play.
  assert.match(imaxScreen, /fit\(w > 0 && h > 0 \? w \/ h : 16 \/ 9\);/);
  assert.match(imaxScreen, /element\.addEventListener\("loadedmetadata", refit, \{ signal \}\);\s*\n\s*element\.addEventListener\("resize", refit, \{ signal \}\);/);
  assert.match(adapter, /cinema\.setScreenScale\(settings\.screenSize \/ 1\.25\);/);
  assert.match(imaxCinema, /const s = base \* this\.pose\.zoom \* this\.screenScale;/);
  assert.match(adapter, /export const IMAX_SCREEN_FRAME = measureScreen\(\);/);
});

test('the existing VANTA video is the only movie texture for the IMAX scene', () => {
  // Same rule as the classic bridge: never reload, replace or create the movie element.
  for (const [name, src] of [['bridge', bridge], ['adapter', adapter], ['Cinema', imaxCinema]]) {
    assert.doesNotMatch(src, /\.src\s*=|removeAttribute\(['"]src['"]\)|createElement\(['"]video['"]\)|new Hls/, `${name} touches the movie element`);
  }
  // The host element is handed over and only read as a VideoTexture.
  assert.match(bridge, /videoElement: bindings\.video/);
  assert.match(adapter, /const el = video;\s*\n\s*cinema\.attachVideo\(el\);/);
  assert.match(imaxCinema, /attachVideo\(video: HTMLVideoElement\) \{\s*\n\s*this\.screen\.attachVideo\(video\);/);
  assert.match(imaxScreen, /const attachVideo = \(element: HTMLVideoElement\) => \{[\s\S]*?attachedTex = new THREE\.VideoTexture\(element\);/);
  assert.match(imaxScreen, /attachedTex\.colorSpace = THREE\.SRGBColorSpace;/);
  // Before real frames exist the auditorium shows its idle screen, not a black rectangle.
  assert.match(adapter, /const screenReady = \(\) => !!video && video\.readyState >= 2 && video\.videoWidth > 0 && video\.videoHeight > 0;/);
  assert.match(adapter, /const next: ScreenSource = screenReady\(\) \? 'video' : 'house';/);
  // A paused movie lets the scene idle instead of redrawing forever.
  assert.match(imaxScreen, /const active = !attached\.paused && !attached\.seeking;\s*\n\s*if \(!active && now > wakeUntil\) return false;/);
  assert.match(imaxCinema, /if \(!this\.dirty\) return;/);
  // Seamless switching source ('house' <-> 'video') re-binds the attached texture.
  assert.match(imaxScreen, /material\.uniforms\.uMap\.value = attachedTex \?\? videoTex \?\? blank;/);
});

test('a cross-origin movie that WebGL cannot read falls back to the normal player once', () => {
  assert.match(imaxScreen, /} catch \(error\) \{[\s\S]{0,400}?sampleBroken = true;\s*\n\s*hooks\?\.onSampleError\?\.\(error\);/);
  assert.match(imaxCinema, /private failTexture\(message: string\) \{\s*\n\s*if \(this\.textureFailed \|\| this\.disposed\) return;\s*\n\s*this\.textureFailed = true;\s*\n\s*this\.pause\(\);\s*\n\s*this\.events\.onTextureUnavailable\?\.\(message\);/);
  assert.match(imaxCinema, /try \{\s*\n\s*this\.updateCamera\(\);\s*\n\s*this\.renderer\.render\(this\.scene, this\.camera\);\s*\n\s*\} catch \(error\) \{[\s\S]{0,500}?this\.failTexture\(/);
  assert.match(adapter, /onTextureUnavailable: \(message\) => options\.onTextureUnavailable\?\.\(new Error\(message\)\)/);
  assert.match(bridge, /onTextureUnavailable: \(\) => \{\s*\n\s*bindings\.notify\('This source cannot be shown as a video texture\. Continuing in the normal player\.'\);\s*\n\s*close\(\);/);
});

test('house lights dim while the movie plays and come back up when paused or closed', () => {
  assert.match(imaxCinema, /this\.addHouseLights\(\);/);
  assert.match(imaxCinema, /private dimLights: \{ light: THREE\.PointLight; base: number \}\[\] = \[\];/);
  const lights = imaxCinema.slice(imaxCinema.indexOf('private addHouseLights()'), imaxCinema.indexOf('private updateHouseLights()'));
  assert.equal((lights.match(/house\(0x/g) || []).length, 6, 'expected six extra dimming house lights');
  assert.match(imaxCinema, /setHouseLevel\(level: number\) \{/);
  assert.match(imaxCinema, /for \(const \{ light, base \} of this\.dimLights\) light\.intensity = base \* \(0\.05 \+ 0\.95 \* k\);/);
  for (const fixture of ['warmBulb', 'amberDot', 'sconce', 'boothLamp']) {
    assert.match(imaxCinema, new RegExp(`m\\.${fixture}\\.color\\.setHex\\(0x[0-9a-f]+\\)\\.multiplyScalar\\(`), `${fixture} fixture must dim with the house lights`);
  }
  assert.match(imaxCinema, /this\.houseLevel \+= \(this\.houseTarget - this\.houseLevel\) \* \(1 - Math\.exp\(-dt \* 1\.7\)\);/);
  // Movie-time blackout: every room wash/pilaster/fill/hemisphere light rides the same
  // dimmer as the house lights, the curve is squared, and only the two aisle step lights
  // (marked dim = false) stay on. A literal 0.05 floor keeps the dimmed lights 20x darker.
  assert.match(imaxCinema, /if \(dim\) this\.dimLights\.push\(\{ light: l, base: intensity \}\);/);
  assert.equal((imaxCinema.match(/point\(0x[0-9a-f]+, [\d.]+, [^)]*, false\)/g) || []).length, 2, 'only the two aisle step lights stay on');
  assert.match(imaxCinema, /const k = this\.houseLevel \* this\.houseLevel;/);
  assert.match(imaxCinema, /this\.fill\.intensity = 0\.34 \* \(0\.04 \+ 0\.96 \* k\);/);
  assert.match(imaxCinema, /this\.hemi\.intensity = 1\.25 \* k;/);
  for (const fixture of ['warmBulb', 'amberDot', 'sconce', 'boothLamp']) {
    const floor = Number(imaxCinema.match(new RegExp(`m\\.${fixture}\\.color\\.setHex\\(0x[0-9a-f]+\\)\\.multiplyScalar\\((0\\.[\\d]+) \\+`))[1]);
    assert.ok(floor > 0 && floor <= 0.08, `${fixture} must be nearly off at movie time (floor ${floor})`);
  }

  const playing = Number(adapter.match(/const DIM_PLAYING = ([\d.]+);/)[1]);
  const idle = Number(adapter.match(/const DIM_IDLE = ([\d.]+);/)[1]);
  const off = Number(adapter.match(/const DIM_OFF = ([\d.]+);/)[1]);
  assert.equal(playing, 0, 'movie-time target blacks the house out');
  assert.ok(playing < idle && idle < off && off === 1, 'dimmer targets: playing < paused < closed');
  assert.match(adapter, /else if \(isPlaying\(\) && screenReady\(\)\) cinema\.setHouseLevel\(DIM_PLAYING\);\s*\n\s*else cinema\.setHouseLevel\(DIM_IDLE\);/);
  assert.match(adapter, /cinema\.setHouseLevel\(DIM_OFF\);/);
  // Play/pause/buffering changes are observed on the host element.
  assert.match(adapter, /'play',\s*\n\s*'playing',\s*\n\s*'pause',/);
  assert.match(adapter, /events\.forEach\(\(name\) => el\.addEventListener\(name, onMediaEvent, \{ signal \}\)\);/);
});

test('IMAX is a selectable cinema theme the bridge routes to its own engine', () => {
  // One selector only: the existing "Cinema theme" rows list IMAX beside the others.
  assert.match(html, /const cinemaThemes = \[\s*\n\s*\['theater', 'Theater'\],\s*\n\s*\['imax', 'IMAX'\],\s*\n\s*\['moon', 'Moon'\],\s*\n\];/);
  assert.match(html, /item\('Cinema theme', "playerOptions\('cinematheme'\)"\)/);
  assert.match(html, /window\.forkimiCinema\?\.setTheme\(next\);/);
  assert.doesNotMatch(html, /cinemaScene|setCinemaScene|cinemascene|getCinemaScene/);

  // The registry accepts the name through the external theme list (no module here).
  const registry = read('cinema', 'themes', 'index.ts');
  assert.match(registry, /export const EXTERNAL_THEMES: readonly CinemaThemeName\[\] = \['imax'\];/);
  assert.match(registry, /if \(EXTERNAL_THEMES\.includes\(name as CinemaThemeName\)\) return name as CinemaThemeName;/);
  assert.match(registry, /export function sceneThemeFor\(theme: CinemaThemeName\): CinemaThemeName/);

  // The bridge picks the IMAX engine for 'imax' and CinemaMode (theme routed) otherwise.
  assert.match(bridge, /const themeName = \(\): CinemaThemeName => normalizeCinemaTheme\(bindings\.getTheme\?\.\(\) \?\? CINEMA_THEME_DEFAULT\);/);
  assert.match(bridge, /const engineFor = \(theme: CinemaThemeName\): CinemaEngine => \(theme === 'imax' \? 'imax' : 'scene'\);/);
  assert.match(
    bridge,
    /engineFor\(theme\) === 'imax'\s*\n\s*\? initImaxCinema\(sceneOptions\(\)\)\s*\n\s*: initCinemaMode\(\{ \.\.\.sceneOptions\(\), theme: sceneThemeFor\(theme\) \}\);/,
  );
  // Both engines get the same host, video element and VANTA-owned controls.
  assert.match(bridge, /const sceneOptions = \(\): CinemaModeOptions => \(\{\s*\n\s*videoElement: bindings\.video,\s*\n\s*container: host,/);
  assert.match(bridge, /controls: false,\s*\n\s*uiMode: 'view',\s*\n\s*keyboardControls: false,/);
  assert.match(bridge, /quality: sceneQuality\(\),/);
  // Switching themes swaps the engine; an open Cinema Mode reopens, else it is lazy.
  assert.match(bridge, /const engineChanged = engineFor\(next\) !== engineFor\(currentTheme\);/);
  assert.match(bridge, /if \(!engineChanged\) \{\s*\n\s*\/\/ Same engine \(theater <-> Moon\): CinemaMode rebuilds its own scene live\.\s*\n\s*currentTheme = next;\s*\n\s*if \(hasScene\) cinema\.setSettings\(\{ theme: next \}\);/);
  assert.match(bridge, /const wasOpen = active && hasScene && cinema\.getState\(\)\.isOpen;\s*\n\s*if \(hasScene\) \{\s*\n\s*cinema\.destroy\(\);\s*\n\s*hasScene = false;\s*\n\s*\}\s*\n\s*currentTheme = next;\s*\n\s*paintSceneClasses\(\);\s*\n\s*if \(!wasOpen\) return;/);
});

test('the IMAX scene leaves VANTA keyboard shortcuts and subtitles in charge', () => {
  // VANTA owns arrows (seek/volume) and Space; the auditorium does not bind window keys.
  assert.match(adapter, /\{ keyboard: false \},/);
  assert.match(imaxCinema, /private keyboard: boolean;/);
  assert.match(imaxCinema, /this\.keyboard = options\.keyboard !== false;/);
  assert.match(imaxCinema, /if \(this\.keyboard\) \{\s*\n\s*window\.addEventListener\(\s*\n\s*"keydown",/);
  // VANTA's subtitle overlay is only hidden for the classic scene that draws its own.
  assert.match(bridge, /#player\.cinema-active\.cinema-classic #subOverlay \{ visibility: hidden; \}/);
  assert.doesNotMatch(bridge, /#player\.cinema-active #subOverlay/);
  assert.match(html, /#subOverlay \{[\s\S]{0,400}?z-index: 6;/);
  // The canvas sits inside the host (z-index 5), below VANTA's bar (z-index 8).
  assert.match(bridge, /host\.style\.cssText = 'position:absolute;inset:0;z-index:5;pointer-events:none';/);
  assert.match(bridge, /#player\.cinema-active \.bar \{ z-index: 8; \}/);
});