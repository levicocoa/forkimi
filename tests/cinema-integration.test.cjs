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
  assert.doesNotMatch(bridge, /video\.src\s*=|createElement\(['"]video['"]\)|new Hls/);
});

test('Cinema Mode button and settings entry use the forkimiCinema controller', () => {
  assert.match(html, /id="cinemaBtn"[^>]*onclick="window\.forkimiCinema\?\.toggle\(\)"/);
  assert.match(html, /item\('Cinema Mode', 'window\.forkimiCinema\?\.toggle\(\)', !!user\.cinemaMode\)/);
  assert.match(html, /window\.VANTA_PLAYER = \{/);
});

test('Starting playback restores the saved preference and exiting closes Cinema Mode', () => {
  const start = html.slice(html.indexOf('function start(k, ep)'), html.indexOf('async function loadStreamsForCurrent'));
  assert.match(start, /window\.forkimiCinema\?\.syncTitle\(\);\s*\n\s*if \(user\.cinemaMode\) window\.forkimiCinema\?\.open\(\);/);
  const exit = html.slice(html.indexOf('function exitPlayer()'), html.indexOf('document.addEventListener(\'keydown\''));
  assert.match(exit, /window\.forkimiCinema\?\.close\(\);/);
  assert.ok(exit.indexOf('window.forkimiCinema?.close()') < exit.indexOf('resetMedia()'));
});

test('The module bridge loads lazily and Three.js is a declared dependency', () => {
  assert.match(html, /<script type="module">\s*import \{ installForkimiCinema \} from '\.\/cinema\/forkimi-bridge\.ts';/);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(pkg.dependencies.three);
  for (const file of ['index.ts', 'CinemaMode.ts', 'CinemaUI.ts', 'auditorium.ts', 'materials.ts', 'sightlines.ts', 'cinema-mode.css', 'types.ts', 'forkimi-bridge.ts']) {
    assert.ok(fs.existsSync(path.join(root, 'cinema', file)), `missing cinema/${file}`);
  }
});
