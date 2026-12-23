const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const functions = html.slice(html.indexOf('function captions('), html.indexOf("player.addEventListener('click'"));
const keyboard = html.slice(html.indexOf("document.addEventListener('keydown'"), html.indexOf('// Resolve the editorial feature'));

function controls() {
  let keydown;
  const context = vm.createContext({
    window: {}, activeSubCues: [], activeSubLang: null, subtitleChoice: 0,
    video: { textTracks: [], audioTracks: [], volume: 1 }, hls: null,
    gate: { hidden: true }, player: { hidden: false }, options: { hidden: true, dataset: {} },
    nextBox: { hidden: true }, modal: { open: false }, menu: { hidden: true },
    document: { addEventListener: (event, handler) => { if (event === 'keydown') keydown = handler; } },
    parseVttCues: () => [{ text: 'A subtitle' }], stopSubClock() {}, startSubClock() {},
    wake() {}, exitPlayer() {}, togglePlay() {}, skip() {}, volumeTo() {}, full() {},
    advance() {}, episode: '', go() {}, motion() {}, icon: () => '', esc: (text) => String(text),
  });
  vm.runInContext(functions + ';' + keyboard, context);
  const key = (value, overrides = {}) => {
    let prevented = false;
    keydown({ key: value, target: { tagName: 'SECTION', matches: () => false },
      preventDefault: () => { prevented = true; }, ...overrides });
    return prevented;
  };
  return { context, key };
}

test('C toggles the custom subtitle overlay without requiring native tracks', () => {
  const { context, key } = controls();
  context.window.__subTracks = [{ lang: 'en', vttText: 'subtitles' }];
  assert.equal(key('c'), true);
  assert.equal(context.activeSubCues.length, 1);
  assert.equal(context.activeSubLang, 'en');
  key('c');
  assert.equal(context.activeSubCues.length, 0);
  assert.equal(context.activeSubLang, null);
});

test('browser shortcuts and editable controls retain their native keyboard behavior', () => {
  const { context, key } = controls();
  let fullscreenCalls = 0;
  context.full = () => fullscreenCalls++;
  assert.equal(key('f', { ctrlKey: true }), false);
  assert.equal(key('f', { metaKey: true }), false);
  assert.equal(key('f', { altKey: true }), false);
  assert.equal(key('f', { isComposing: true }), false);
  assert.equal(key('f', { target: { tagName: 'TEXTAREA' } }), false);
  assert.equal(key(' ', { target: { tagName: 'INPUT' } }), false);
  assert.equal(key('ArrowUp', { target: { tagName: 'SELECT' } }), false);
  assert.equal(fullscreenCalls, 0);
  assert.equal(key('f'), true);
  assert.equal(fullscreenCalls, 1);
});

test('HLS alternate audio is visible and can be selected on desktop', () => {
  const { context } = controls();
  context.hls = { audioTrack: 0, audioTracks: [{ name: 'English', lang: 'en' }, { name: 'Japanese', lang: 'ja' }] };
  context.playerOptions('tracks');
  assert.match(context.options.innerHTML, /English/);
  assert.match(context.options.innerHTML, /Japanese/);
  context.audio(1);
  assert.equal(context.hls.audioTrack, 1);
  assert.equal(context.options.hidden, true);
});

test('native audio selection still works without HLS.js', () => {
  const { context } = controls();
  context.video.audioTracks = [{ enabled: true }, { enabled: false }];
  context.audio(1);
  assert.equal(context.video.audioTracks[0].enabled, false);
  assert.equal(context.video.audioTracks[1].enabled, true);
});

test('a late episode-list error cannot replace a newer season', async () => {
  let rejectFirst;
  const element = { innerHTML: '' };
  let calls = 0;
  const context = vm.createContext({
    $: () => element, modal: { open: true }, library: new Map([['show', { id: 1 }]]),
    api: () => ++calls === 1 ? new Promise((resolve, reject) => { rejectFirst = reject; })
      : Promise.resolve({ episodes: [{ episode_number: 1, name: 'New season' }] }),
    esc: (text) => String(text), icon: () => '',
  });
  const code = html.slice(html.indexOf('let epVersion = 0;'), html.indexOf('// Profile gate'));
  vm.runInContext(code, context);
  const first = context.episodes('show', 1);
  await context.episodes('show', 2);
  const latest = element.innerHTML;
  rejectFirst(new Error('old request failed'));
  await first;
  assert.equal(element.innerHTML, latest);
  assert.match(latest, /New season/);
});
