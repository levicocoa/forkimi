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

test('player offers only Cinema audio, using the existing element and a single lazy graph', () => {
  assert.match(html, /id="cinemaAudioBtn"[^>]*onclick="toggleCinemaAudio\(\)"/);
  assert.match(html, /item\('Cinema audio', 'toggleCinemaAudio\(\)', !!user\.cinemaAudio\)/);
  assert.doesNotMatch(html, /forkimiCinema|vantaCinemaHost|Cinema Mode|forkimi-bridge|from 'three'/);
  assert.equal((html.match(/<video\b/g)||[]).length,1);
  const moduleCode=html.split('<script type="module">').at(-1);
  assert.match(moduleCode,/audio \?\?= attachCinemaAudio\(document.getElementById\('video'\), notify\)/);
  assert.doesNotMatch(moduleCode,/\.src\s*=|\.load\(|new Hls|\.volume\s*=|createElement/);
});

test('playback restores saved audio and exit fades to dry before reset', () => {
  const start = html.slice(html.indexOf('function start(k, ep, fromBeginning = false)'), html.indexOf('async function loadStreamsForCurrent'));
  const exit = html.slice(html.indexOf('function exitPlayer()'), html.indexOf('function refreshWatching()'));
  assert.ok(start.includes('syncCinemaAudio();'));
  assert.match(exit,/player.hidden = true;[\s\S]*syncCinemaAudio\(\);[\s\S]*resetMedia\(\);/);
  assert.ok(html.includes('if (!enabled) return audio?.setPreset(null);'));
});

test('audio toggle preserves strength and previous profiles without enabling old scenes', () => {
  const calls=[];
  const c={user:{cinemaMode:true,cinemaMix:1.2},options:{hidden:true},player:{hidden:false},$:()=>null,save(){},window:{kipAudio:(...args)=>calls.push(args)}};
  require('node:vm').runInNewContext(html.slice(html.indexOf('function soundMix()'),html.indexOf('function setVideoFit(')),c);
  c.syncCinemaAudio(); c.toggleCinemaAudio(); c.player.hidden=true; c.syncCinemaAudio();
  assert.deepEqual(calls,[[false,1.2],[true,1.2],[false,1.2]]);
  assert.equal(c.user.cinemaAudio,true);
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
  assert.ok(!html.includes('vantaCinemaHost'));
  const bridge = fs.readFileSync(path.join(root, 'cinema/forkimi-bridge.ts'), 'utf8');
  assert.match(bridge, /controls: false/);
});

test('Legacy modules remain testable without shipping Three.js to the player', () => {
  assert.ok(!html.includes('forkimi-bridge.ts'));
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(pkg.dependencies.three);
  for (const file of ['index.ts', 'CinemaMode.ts', 'CinemaUI.ts', 'auditorium.ts', 'materials.ts', 'sightlines.ts', 'cinema-mode.css', 'types.ts', 'forkimi-bridge.ts']) {
    assert.ok(fs.existsSync(path.join(root, 'cinema', file)), `missing cinema/${file}`);
  }
});
