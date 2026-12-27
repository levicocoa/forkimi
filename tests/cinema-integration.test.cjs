const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

test('Cinema Mode keeps the existing player element and loads a CORS-clean video', () => {
  assert.match(html, /<video id="video"[^>]*crossorigin="anonymous"/);
  const bridge = fs.readFileSync(path.join(root, 'cinema/forkimi-bridge.ts'), 'utf8');
  assert.match(bridge, /videoElement: bindings\.video/);
  assert.match(bridge, /controls: false/);
  assert.doesNotMatch(bridge, /video\.src\s*=|createElement\(['"]video['"]\)|new Hls/);
});

test('Cinema Mode button and settings entry use the forkimiCinema controller', () => {
  assert.match(html, /id="cinemaBtn"[^>]*onclick="window\.forkimiCinema\?\.toggle\(\)"/);
  assert.match(html, /item\('Cinema Mode', 'window\.forkimiCinema\?\.toggle\(\)', !!user\.cinemaMode\)/);
  assert.match(html, /window\.VANTA_PLAYER = \{/);
});

test('Starting playback restores the saved preference and exiting closes Cinema Mode', () => {
  const start = html.slice(html.indexOf('function start(k, ep, fromBeginning = false)'), html.indexOf('async function loadStreamsForCurrent'));
  assert.match(start, /window\.forkimiCinema\?\.syncTitle\(\);\s*\n\s*if \(user\.cinemaMode\) window\.forkimiCinema\?\.open\(\);/);
  const exit = html.slice(html.indexOf('function exitPlayer()'), html.indexOf('document.addEventListener(\'keydown\''));
  assert.match(exit, /window\.forkimiCinema\?\.close\(\);/);
  assert.ok(exit.indexOf('window.forkimiCinema?.close()') < exit.indexOf('resetMedia()'));
});

test('Cinema screen size is adjustable from Settings and persisted per profile', () => {
  assert.match(html, /item\('Cinema screen size', "playerOptions\('cinemasize'\)"\)/);
  assert.match(html, /const cinemaSizes = \[/);
  assert.match(html, /function setCinemaScreenSize\(size\)[\s\S]*user\.cinemaScreenSize = v;\s*\n\s*save\(\);\s*\n\s*window\.forkimiCinema\?\.setScreenSize\(v\);/);
  assert.match(html, /getCinemaScreenSize: \(\) => \(user \? cinemaScreenSize\(\) : 1\.25\)/);
  assert.match(html, /getScreenSize: bindings\.getCinemaScreenSize/);
  assert.match(html, /setScreenSize\(size\) \{\s*\n\s*cinemaInstallation\?\.setScreenSize\(size\);/);
  const bridge = fs.readFileSync(path.join(root, 'cinema/forkimi-bridge.ts'), 'utf8');
  assert.match(bridge, /setScreenSize: \(size: number\) => current\(\)\?\.setSettings\(\{ screenSize: size \}\)/);
  const mode = fs.readFileSync(path.join(root, 'cinema/CinemaMode.ts'), 'utf8');
  assert.match(mode, /screenSize: 1\.25/);
  assert.match(mode, /\/ settings\.screenSize/);
});

test('The cinema auditorium has no drifting dust or projector beam and the screen is larger', () => {
  const room = fs.readFileSync(path.join(root, 'cinema/auditorium.ts'), 'utf8');
  assert.doesNotMatch(room, /dustCount|ConeGeometry|PointsMaterial/);
  assert.match(room, /screenWall\.scale\.set\(1\.08, 1\.08, 1\)/);
  assert.match(room, /screenWall\.add\(videoMesh\)/);
});

test('The module overlay UI is hidden while VANTA controls stay in charge', () => {
  assert.match(html, /#vantaCinemaHost \.vanta-cinema-ui \{\s*\n\s*display: none !important;/);
  const bridge = fs.readFileSync(path.join(root, 'cinema/forkimi-bridge.ts'), 'utf8');
  assert.match(bridge, /controls: false/);
});

test('The module bridge loads lazily and Three.js is a declared dependency', () => {
  assert.match(html, /<script type="module">\s*import \{ installForkimiCinema \} from '\.\/cinema\/forkimi-bridge\.ts';/);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(pkg.dependencies.three);
  for (const file of ['index.ts', 'CinemaMode.ts', 'CinemaUI.ts', 'auditorium.ts', 'materials.ts', 'sightlines.ts', 'cinema-mode.css', 'types.ts', 'forkimi-bridge.ts']) {
    assert.ok(fs.existsSync(path.join(root, 'cinema', file)), `missing cinema/${file}`);
  }
});
