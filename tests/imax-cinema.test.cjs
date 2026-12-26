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
  assert.match(imaxScreen, /export function fitRect\(aspect: number, m: ScreenMetrics = measureScreen\(\), mode: ScreenFit = "fit"\)/);
  assert.match(imaxScreen, /const metrics = measureScreen\(NU, NV\);/);
  assert.match(imaxScreen, /const r = fitRect\(currentAspect, metrics, mode\);\s*\n\s*material\.uniforms\.uRect\.value\.set\(r\.x, r\.y, r\.w, r\.h\);/);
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

/** Independent re-implementation of the screen's cover ("fill") rectangle. */
function fillRect(aspect, m) {
  const safe = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
  let w = m.width;
  let h = w / safe;
  if (h < m.height) {
    h = m.height;
    w = h * safe;
  }
  return { x: (m.width - w) / 2, y: m.bottom + (m.height - h) / 2, w, h };
}

test('Cinema picture Fill covers 100% of the IMAX screen by cropping, never distorting', () => {
  const m = measureFromConfig(screenConfig());
  for (const aspect of [16 / 9, 4 / 3, 2.39, 21 / 9, 1, 0.5, 4, 1.85]) {
    const f = fillRect(aspect, m);
    // No bars: the picture rectangle reaches or passes every edge of the playable area.
    assert.ok(f.x <= 1e-9 && f.x + f.w >= m.width - 1e-9, `fill leaves side bars for ${aspect}`);
    assert.ok(f.y <= m.bottom + 1e-9 && f.y + f.h >= m.top - 1e-9, `fill leaves top/bottom bars for ${aspect}`);
    // Aspect ratio is untouched: all overflow is cropped by the shader, never squashed.
    assert.ok(Math.abs(f.w / f.h - aspect) < 1e-9, `fill distorts aspect ${aspect}`);
    // ...and it is the smallest covering rectangle: exactly one axis matches the screen edge.
    const exactW = Math.abs(f.w - m.width) < 1e-9;
    const exactH = Math.abs(f.h - m.height) < 1e-9;
    assert.ok(exactW !== exactH, `fill should be limited by exactly one axis for ${aspect}`);
    // Centred: overflow is shared evenly between both edges.
    assert.ok(Math.abs(f.x + (f.x + f.w) - m.width) < 1e-9, 'fill must be centred horizontally');
    assert.ok(Math.abs(f.y - m.bottom - (m.top - (f.y + f.h))) < 1e-9, 'fill must be centred vertically');
    // Fill never shows less than Fit.
    const fitR = fit(aspect, m);
    assert.ok(f.w >= fitR.w - 1e-9 && f.h >= fitR.h - 1e-9);
  }
  // 16:9: Fit is 23.58 x 13.26 m (bars top/bottom); Fill grows to the full 15 m height
  // (26.67 m wide) and crops the sides.
  const wideFit = fit(16 / 9, m);
  const wideFill = fillRect(16 / 9, m);
  assert.ok(Math.abs(wideFit.h - 13.262) < 0.002);
  assert.ok(Math.abs(wideFill.h - 15) < 1e-9 && Math.abs(wideFill.w - 15 * (16 / 9)) < 1e-9 && wideFill.x < 0);
  // 4:3: Fit is pillarboxed (20 x 15 m); Fill spans the full 23.58 m width (17.68 m tall) and crops top/bottom.
  const tallFit = fit(4 / 3, m);
  const tallFill = fillRect(4 / 3, m);
  assert.ok(Math.abs(tallFit.w - 20) < 0.002 && Math.abs(tallFit.h - 15) < 1e-9);
  assert.ok(Math.abs(tallFill.w - m.width) < 1e-9 && Math.abs(tallFill.h - m.width / (4 / 3)) < 1e-9 && tallFill.y < m.bottom);
  // 2.39:1: Fill is 15 m tall (35.85 m wide, centred) and the sides of the film are cropped.
  const scopeFill = fillRect(2.39, m);
  assert.ok(Math.abs(scopeFill.h - m.height) < 1e-9 && Math.abs(scopeFill.w - 15 * 2.39) < 1e-9 && scopeFill.x < 0);
  // Only a picture with exactly the screen's own aspect (23.58 x 15 m) fills it edge to edge.
  const exact = fillRect(m.aspect, m);
  assert.ok(Math.abs(exact.w - m.width) < 1e-9 && Math.abs(exact.h - m.height) < 1e-9 && Math.abs(exact.x) < 1e-9 && Math.abs(exact.y - m.bottom) < 1e-9);

  // screen.ts: Fit is the default; Fill is opt-in and the shader crops whatever hangs over the edge.
  assert.match(imaxScreen, /if \(mode === "fill"\) \{\s*\n\s*if \(h < m\.height\) \{\s*\n\s*h = m\.height;\s*\n\s*w = h \* safeAspect;\s*\n\s*\}\s*\n\s*\} else if \(h > m\.height\) \{/);
  assert.match(imaxScreen, /let fitMode: ScreenFit = "fit";/);
  assert.match(imaxScreen, /setFitMode\(mode: ScreenFit\) \{\s*\n\s*const next: ScreenFit = mode === "fill" \? "fill" : "fit";\s*\n\s*if \(next === fitMode\) return false;\s*\n\s*fitMode = next;\s*\n\s*fit\(currentAspect\);\s*\n\s*return true;/);
  assert.match(imaxScreen, /float inside = step\(0\.0, t\.x\) \* step\(t\.x, 1\.0\) \* step\(0\.0, t\.y\) \* step\(t\.y, 1\.0\);/);
  assert.match(imaxScreen, /col = mix\(vec3\(0\.012\), texture2D\(uMap, t\)\.rgb, inside\);/);
  // The latest real aspect ratio is remembered, so switching Fit/Fill refits the playing movie at once.
  assert.match(imaxScreen, /currentAspect = Number\.isFinite\(aspect\) && aspect > 0 \? aspect : 16 \/ 9;\s*\n\s*const r = fitRect\(currentAspect, metrics, mode\);/);
  // Cinema + adapter wiring: default Fit, live updates from settings.
  assert.match(imaxCinema, /setFitMode\(mode: ScreenFit\) \{\s*\n\s*if \(!this\.screen\.setFitMode\(mode\)\) return;\s*\n\s*this\.dirty = true;/);
  assert.match(adapter, /screenFill: options\.screenFill \?\? false,/);
  assert.match(adapter, /cinema\.setFitMode\(settings\.screenFill \? 'fill' : 'fit'\);\s*\n\s*attachVideo\(options\.videoElement \|\| null\);/);
  assert.match(adapter, /if \(patch\.screenFill !== undefined\) \{\s*\n\s*settings\.screenFill = !!patch\.screenFill;\s*\n\s*cinema\.setFitMode\(settings\.screenFill \? 'fill' : 'fit'\);/);
  assert.match(adapter, /state\.screenFill = settings\.screenFill;/);

  // Site: default Fit, persisted per profile, reachable from the Playback list and the window API.
  assert.match(html, /function cinemaFill\(\) \{\s*\n\s*return user && user\.cinemaScreenFill \? 'fill' : 'fit';\s*\n\}/);
  assert.match(html, /function setCinemaFill\(mode\) \{[\s\S]*?user\.cinemaScreenFill = v === 'fill';\s*\n\s*save\(\);\s*\n\s*window\.forkimiCinema\?\.setFill\(v\);/);
  assert.match(html, /'<b>Cinema picture<\/b>' \+\s*\n\s*item\('Fit · whole movie', "setCinemaFill\('fit'\)", current === 'fit'\) \+\s*\n\s*item\('Fill · crop edges \(100% screen\)', "setCinemaFill\('fill'\)", current === 'fill'\);/);
  assert.match(html, /item\('Cinema picture · ' \+ \(cinemaFill\(\) === 'fill' \? 'Fill' : 'Fit'\), "playerOptions\('cinemafit'\)"\) \+/);
  assert.match(html, /getCinemaFill: \(\) => \(user \? cinemaFill\(\) === 'fill' : false\),/);
  assert.match(html, /getFill: bindings\.getCinemaFill,/);
  assert.match(html, /setFill\(mode\) \{\s*\n\s*cinemaInstallation\?\.setFill\(mode === 'fill'\);/);
  assert.match(bridge, /getFill\?: \(\) => boolean;/);
  assert.match(bridge, /screenFill: bindings\.getFill\?\.\(\) \?\? false,/);
  assert.match(bridge, /setFill: \(fill: boolean\) => cinema\.setSettings\(\{ screenFill: fill \}\),/);
});

test('screen-light spill is sampled every frame and eased instead of stepping every 200 ms', () => {
  // The old 200 ms poll is gone: the probe is read on every screen update.
  assert.doesNotMatch(imaxScreen, /lastProbe/);
  assert.doesNotMatch(imaxScreen, /now - lastProbe > 200/);
  const block = imaxScreen.slice(imaxScreen.indexOf('export const SPILL'), imaxScreen.indexOf('};', imaxScreen.indexOf('export const SPILL')));
  const tau = Number(block.match(/tau: ([\d.]+)/)[1]);
  const snapGap = Number(block.match(/snapGap: ([\d.]+)/)[1]);
  assert.ok(tau >= 0.06 && tau <= 0.2, `spill time constant ${tau} s should feel immediate yet smooth`);
  assert.ok(snapGap >= 0.25 && snapGap <= 1, `spill snap gap ${snapGap} s`);
  assert.match(block, /edgePixels: 16/);

  // The sampling block runs whenever a frame is available, with no time gate of its own.
  assert.match(imaxScreen, /if \(img && !sampleBroken\) \{\s*\n\s*\/\/ Sample on every screen frame\./);
  assert.match(imaxScreen, /const gap = lastSample \? \(now - lastSample\) \/ 1000 : Infinity;\s*\n\s*lastSample = now;/);
  assert.match(imaxScreen, /const step = gap > SPILL\.snapGap \? 1 : 1 - Math\.exp\(-gap \/ SPILL\.tau\);/);
  // Frame-rate independent exponential ease of the average and all three edge colours.
  for (const zone of ['left', 'right', 'top']) {
    assert.match(imaxScreen, new RegExp(`ambient\\.${zone}\\.lerp\\(ambientTarget\\.${zone}, step\\);`));
  }
  assert.match(imaxScreen, /average\.lerp\(target, step\);/);
  // The new sample is a plain channel sum (no easing happens in the sampling itself)...
  assert.match(imaxScreen, /target\.setRGB\(r \* whole, g \* whole, b \* whole, THREE\.SRGBColorSpace\);/);
  // ...and the edge colours are the outer two columns / the top two rows of the 8x8 probe.
  assert.match(imaxScreen, /const PROBE = 8;\s*\n\s*const EDGE = 2;/);
  assert.match(imaxScreen, /if \(x < EDGE\) \{\s*\n\s*lr \+= cr;/);
  assert.match(imaxScreen, /if \(x >= PROBE - EDGE\) \{\s*\n\s*rr \+= cr;/);
  assert.match(imaxScreen, /if \(y < EDGE\) \{\s*\n\s*tr \+= cr;/);
  // Snap instead of glide when playback resumes, seeks or switches source.
  assert.match(imaxScreen, /lastSample = 0; \/\/ first frame of a new video snaps the spill instead of gliding from the old one/);
  assert.match(imaxScreen, /lastSample = 0; \/\/ a new source snaps the spill to its first frame/);
  const reset = imaxScreen.slice(imaxScreen.indexOf('const resetSpill = () => {'), imaxScreen.indexOf('/**', imaxScreen.indexOf('const resetSpill = () => {')));
  for (const line of ['target.copy(house);', 'ambientTarget.left.copy(house);', 'ambientTarget.right.copy(house);', 'ambientTarget.top.copy(house);', 'snapSpill();']) {
    assert.ok(reset.includes(line), `idle house spill reset is missing: ${line}`);
  }

  // The auditorium tints from the eased average, not from a per-frame allocation, and reads the eased edges.
  const tint = imaxCinema.slice(imaxCinema.indexOf('private tintLights() {'), imaxCinema.indexOf('resize() {'));
  assert.match(tint, /const c = this\.screen\.average;/);
  assert.match(tint, /\.lerp\(WHITE, 0\.2\);/);
  assert.ok(!/new THREE\.Color/.test(tint), 'tintLights must not allocate a Color every frame');
  assert.match(tint, /this\.applyAmbilight\(\);/);
  assert.match(imaxCinema, /const amb = this\.screen\.ambient;/);
  assert.match(imaxCinema, /if \(this\.screen\.update\(now\)\) \{\s*\n\s*this\.tintLights\(\);\s*\n\s*this\.dirty = true;\s*\n\s*\}/);

  // Numeric check of the easing: a full white flash from black lands ~63% after tau, ~95%
  // after 3 tau, is monotonic and never overshoots; at 30 fps it moves every frame, so no
  // visible stair-stepping, and any colour change is spread over ~8 frames instead of one pop.
  const simulate = (fps, seconds) => {
    let value = 0;
    const out = [];
    // Start as if a sample had just been taken one frame earlier (steady playback, no snap).
    let last = -1000 / fps;
    for (let i = 0; i <= Math.round(fps * seconds); i += 1) {
      const now = (i * 1000) / fps;
      const gap = (now - last) / 1000;
      last = now;
      const step = gap > snapGap ? 1 : 1 - Math.exp(-gap / tau);
      value += (1 - value) * step;
      out.push(value);
    }
    return out;
  };
  for (const fps of [30, 60, 144]) {
    const curve = simulate(fps, 1);
    // curve[i] is the value after (i + 1) / fps seconds.
    const near = (t) => curve[Math.min(curve.length - 1, Math.max(0, Math.round(fps * t) - 1))];
    const slope = Math.exp(-1) / tau; // steepest slope of 1 - e^(-t/tau), at t = tau
    assert.ok(Math.abs(near(tau) - (1 - Math.exp(-1))) <= (0.5 / fps) * slope + 1e-6, `63% step response at tau (${fps} fps): ${near(tau)}`);
    assert.ok(near(3 * tau) > 0.9 && near(3 * tau) < 0.97, `95% response near 3 tau (${fps} fps): ${near(3 * tau)}`);
    assert.ok(near(1) > 0.99, `settled within 1 s (${fps} fps): ${near(1)}`);
    for (let i = 1; i < curve.length; i += 1) {
      assert.ok(curve[i] >= curve[i - 1] - 1e-12 && curve[i] <= 1 + 1e-12, 'easing must be monotonic and never overshoot');
    }
    // Largest single-frame jump stays well under half the step (no pop), vs 100% before.
    const jumps = curve.map((v, i) => (i ? v - curve[i - 1] : v));
    assert.ok(Math.max(...jumps) < 0.34, `largest per-frame jump ${Math.max(...jumps)} should stay smooth`);
  }
  // Frame-rate independent: 15 frames at 30 fps and 30 frames at 60 fps (both 0.5 s) agree.
  assert.ok(Math.abs(simulate(30, 0.5)[14] - simulate(60, 0.5)[29]) < 1e-9, 'ease must not depend on frame rate');
  // After a long pause (gap > snapGap) the first sample snaps straight to the new colour.
  assert.ok(0.5 > snapGap, 'half-second pause snaps');
  assert.ok(1 / 30 < snapGap, 'consecutive frames never snap');
});

test('Ambilight is an off-by-default toggle that feeds the walls and ceiling from the picture edges', () => {
  // Off by default everywhere: adapter defaults, bridge fallback, site preference.
  const adapterDefaults = adapter.slice(adapter.indexOf('const DEFAULT_STATE: CinemaState = {'), adapter.indexOf('};', adapter.indexOf('const DEFAULT_STATE: CinemaState = {')));
  assert.match(adapterDefaults, /ambilight: false,/);
  assert.match(adapter, /ambilight: options\.ambilight \?\? false,/);
  assert.match(adapter, /state\.ambilight = settings\.ambilight;/);
  assert.match(adapter, /cinema\.setAmbilight\(settings\.ambilight\);\s*\n\s*cinema\.setFitMode/);
  assert.match(adapter, /if \(patch\.ambilight !== undefined\) \{\s*\n\s*settings\.ambilight = !!patch\.ambilight;\s*\n\s*cinema\.setAmbilight\(settings\.ambilight\);/);
  assert.match(bridge, /getAmbilight\?: \(\) => boolean;/);
  assert.match(bridge, /ambilight: bindings\.getAmbilight\?\.\(\) \?\? false,/);
  assert.match(bridge, /setAmbilight: \(enabled: boolean\) => cinema\.setSettings\(\{ ambilight: enabled \}\),/);
  assert.match(html, /function cinemaAmbilight\(\) \{\s*\n\s*return !!\(user && user\.cinemaAmbilight\);\s*\n\}/);
  assert.match(html, /function setCinemaAmbilight\(on\) \{[\s\S]*?user\.cinemaAmbilight = v;\s*\n\s*save\(\);\s*\n\s*window\.forkimiCinema\?\.setAmbilight\(v\);/);
  assert.match(html, /item\('Ambilight · ' \+ \(cinemaAmbilight\(\) \? 'On' : 'Off'\), 'setCinemaAmbilight\(' \+ !cinemaAmbilight\(\) \+ '\)', cinemaAmbilight\(\)\) \+/);
  assert.match(html, /getCinemaAmbilight: \(\) => \(user \? cinemaAmbilight\(\) : false\),/);
  assert.match(html, /getAmbilight: bindings\.getCinemaAmbilight,/);
  assert.match(html, /setAmbilight\(on\) \{\s*\n\s*cinemaInstallation\?\.setAmbilight\(!!on\);/);
  // The classic room accepts (and reports) the flag without rendering Ambilight.
  assert.match(read('cinema', 'CinemaMode.ts'), /ambilight: options\.ambilight \?\? false,/);
  assert.match(read('cinema', 'types.ts'), /ambilight: boolean;/);

  // Cinema: glows + lamps are built hidden, are separate from the house dimmer, and are
  // only visible while switched on (fading while the level is above ~0.2%).
  assert.match(imaxCinema, /private ambiOn = false;/);
  assert.match(imaxCinema, /this\.buildAmbilight\(\);/);
  const build = imaxCinema.slice(imaxCinema.indexOf('private buildAmbilight() {'), imaxCinema.indexOf('setAmbilight(enabled: boolean) {'));
  assert.match(build, /this\.ambiGroup\.visible = false;\s*\n\s*this\.scene\.add\(this\.ambiGroup\);/);
  // One call site per zone, each repeated three times across the room: 9 glows + 9 lamps.
  assert.equal((build.match(/glow\("(left|right|top)"/g) || []).length, 3, 'one glow call site per Ambilight zone (left, right, ceiling)');
  assert.equal((build.match(/lamp\("(left|right|top)"/g) || []).length, 3, 'one lamp call site per Ambilight zone');
  assert.match(build, /for \(const z of \[-10\.5, -2\.5, 5\.5\]\) \{\s*\n\s*glow\("left", 10, 10, ROOM\.left \+ 0\.34, 1\.6, z, 0, Math\.PI \/ 2\);\s*\n\s*glow\("right", 10, 10, ROOM\.right - 0\.34, 1\.6, z, 0, -Math\.PI \/ 2\);\s*\n\s*lamp\("left", ROOM\.left \+ 1\.4, 2\.2, z, 17\);\s*\n\s*lamp\("right", ROOM\.right - 1\.4, 2\.2, z, 17\);\s*\n\s*\}/);
  assert.match(build, /for \(const x of \[4\.6, CENTER_X, 14\.6\]\) \{\s*\n\s*glow\("top", 11, 11, x, C - 0\.6, -13\.2, Math\.PI \/ 2, 0\);\s*\n\s*lamp\("top", x, C - 1\.4, -13\.6, 16\);\s*\n\s*\}/);
  assert.ok(!/dimLights\.push/.test(build), 'Ambilight lamps must not ride the house dimmer');
  assert.match(build, /blending: THREE\.AdditiveBlending,\s*\n\s*depthWrite: false,/);
  assert.match(build, /map: this\.materials\.glow,/);
  assert.match(imaxCinema, /setAmbilight\(enabled: boolean\) \{\s*\n\s*const next = !!enabled;\s*\n\s*if \(next === this\.ambiOn\) return;\s*\n\s*this\.ambiOn = next;\s*\n\s*this\.applyAmbilight\(\);\s*\n\s*this\.dirty = true;/);
  const apply = imaxCinema.slice(imaxCinema.indexOf('private applyAmbilight() {'), imaxCinema.indexOf('/* ------------------------------------------------ camera'));
  assert.match(apply, /const show = this\.ambiOn \|\| this\.ambiLevel > 0\.002;/);
  assert.match(apply, /const fade = this\.ambiLevel \* \(this\.screen\.source !== "house" \? 1 : 0\);/);
  assert.match(apply, /mat\.opacity = 0\.62 \* this\.ambiPower\[zone\] \* fade;/);
  assert.match(apply, /light\.intensity = \(zone === "top" \? 12 : 18\) \* this\.ambiPower\[zone\] \* fade;/);
  // Only a real picture throws Ambilight colour; the idle house screen never turns it on.
  assert.match(imaxCinema, /const ambiTarget = this\.ambiOn && this\.screen\.source !== "house" \? 1 : 0;/);
  assert.match(imaxCinema, /this\.ambiLevel \+= \(ambiTarget - this\.ambiLevel\) \* \(1 - Math\.exp\(-dt \* 3\.4\)\);/);
  // All Ambilight resources are released with the scene.
  const dispose = imaxCinema.slice(imaxCinema.indexOf('dispose() {'));
  for (const line of ['this.ambiLights.forEach(({ light }) => light.dispose());', 'this.ambiGeo.dispose();', 'Object.values(this.ambiMats).forEach((m) => m?.dispose());']) {
    assert.ok(dispose.includes(line), `Ambilight dispose is missing: ${line}`);
  }

  // Colour maths, re-implemented independently: a pure red edge gives a strong red wall
  // light, a grey/white edge a soft white one, black gives nothing, and pale colours are
  // pushed towards their hue instead of washing out.
  const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const tint = (r, g, b) => {
    const [lr, lg, lb] = [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)];
    const max = Math.max(lr, lg, lb, 1e-4);
    const n = [lr / max, lg / max, lb / max];
    const l = n[0] * 0.2126 + n[1] * 0.7152 + n[2] * 0.0722;
    const out = n.map((c) => Math.min(1, Math.max(0, l + (c - l) * 1.45)));
    const lum = lr * 0.2126 + lg * 0.7152 + lb * 0.0722;
    return { out, power: Math.min(1, Math.pow(lum, 0.6) * 1.15) };
  };
  const red = tint(1, 0, 0);
  assert.ok(red.out[0] === 1 && red.out[1] < 0.3 && red.out[2] < 0.3, 'red edge must give a red wall glow');
  assert.ok(red.power > 0.35 && red.power < 0.6, `pure red power ${red.power}`);
  const blue = tint(0, 0, 1);
  assert.ok(blue.out[2] === 1 && blue.out[0] < 0.2 && blue.power > 0.15 && blue.power < 0.35);
  const white = tint(1, 1, 1);
  assert.deepEqual(white.out.map((c) => Math.round(c * 1000) / 1000), [1, 1, 1]);
  assert.ok(Math.abs(white.power - 1) < 1e-9);
  const black = tint(0, 0, 0);
  assert.ok(black.power < 0.05, 'near-black edges must stay dark');
  const pastel = tint(0.9, 0.65, 0.55); // washed-out skin/warm tone
  const sat = (c) => Math.max(...c) - Math.min(...c);
  assert.ok(sat(pastel.out) > sat([srgbToLinear(0.9), srgbToLinear(0.65), srgbToLinear(0.55)]) * 1.2, 'pale colours must be made more saturated');
  assert.ok(pastel.out[0] > pastel.out[1] && pastel.out[1] > pastel.out[2], 'hue order preserved');
  // Ambient light obeys the eased level: a step from dark to bright reaches 63% in ~0.3 s (rate 3.4/s).
  let level = 0;
  for (let i = 0; i < 6; i += 1) level += (1 - level) * (1 - Math.exp(-(1 / 30) * 3.4));
  assert.ok(level > 0.45 && level < 0.55, `fade-in after 0.2 s: ${level}`);
});