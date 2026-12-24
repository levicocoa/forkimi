const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(require('node:path').join(__dirname, '../index.html'), 'utf8');
const code = html.slice(html.indexOf('function loadVideo('), html.indexOf("$('openFile').onclick"));

function player(supported = true, supportsHevc = false) {
  const events = {};
  let recoveries = 0;
  class Hls {
    static isSupported() { return supported; }
    static Events = { MANIFEST_PARSED: 'manifest', LEVEL_SWITCHED: 'level', ERROR: 'error' };
    static ErrorTypes = { MEDIA_ERROR: 'media', NETWORK_ERROR: 'network' };
    constructor() {
      this.levels = [
        { height: 720, videoCodec: 'avc1.64001f' },
        { height: 2160, videoCodec: 'hvc1.1.6.L93.B0' },
      ];
      this.currentLevel = -1;
    }
    on(name, fn) { events[name] = fn; }
    loadSource() {}
    attachMedia() {}
    recoverMediaError() {}
    startLoad() {}
  }
  const video = { canPlayType: () => 'maybe', removeAttribute() {}, load() {}, play: () => Promise.resolve() };
  const context = vm.createContext({
    video, Hls, window: { Hls, MediaSource: { isTypeSupported: type => supportsHevc || type.includes('avc1') } },
    loadAttempt: 0, hls: null, user: { rate: 1 }, $: () => ({}),
    recoverPlayback: () => recoveries++, wake() {}, notify() {}, console: { warn() {} },
  });
  // loadVideo relies on the page-level HLS level-height helper.
  vm.runInContext(html.slice(html.indexOf('function hlsLevelHeight('), html.indexOf('function setHlsLevel(')), context);
  // ...and on the mixed-content URL rewrite applied to every media request.
  vm.runInContext(html.slice(html.indexOf('function rewriteMediaRequestUrl('), html.indexOf('function proxyUrl(')), context);
  vm.runInContext(code, context);
  context.loadVideo('https://example.test/master.m3u8', true);
  return { context, video, events, recoveries: () => recoveries };
}

test('desktop uses HLS.js despite advertised native HLS and selects an MSE codec', () => {
  const p = player();
  assert.ok(p.context.hls);
  p.events.manifest();
  assert.equal(p.context.hls.currentLevel, 0);
});

test('native mobile playback remains available without MSE', () => {
  const p = player(false);
  assert.equal(p.context.hls, null);
  assert.equal(p.video.src, 'https://example.test/master.m3u8');
});

test('an unlabeled source selects 4K when the WebView supports the manifest codec', () => {
  const p = player(true, true);
  p.events.manifest();
  assert.equal(p.context.hls.currentLevel, 1);
});

for (const type of ['media', 'network']) {
  test(type + ' fatal errors eventually advance to another source', () => {
    const p = player();
    for (let i = 0; i < 3; i++) p.events.error(null, { fatal: true, type });
    assert.equal(p.recoveries(), 1);
  });
}

test('HEVC-only playlist falls through when MSE cannot decode it', () => {
  const p = player();
  p.context.hls.levels.shift();
  p.events.manifest();
  assert.equal(p.recoveries(), 1);
});
