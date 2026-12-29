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
    window: {}, user: {}, save() {}, preferredSubLang: 'en', activeSubCues: [], activeSubLang: null, subtitleChoice: 0,
    video: { textTracks: [], audioTracks: [], volume: 1 }, hls: null,
    gate: { hidden: true }, player: { hidden: false }, options: { hidden: true, dataset: {} },
    nextBox: { hidden: true }, modal: { open: false }, menu: { hidden: true },
    document: { addEventListener: (event, handler) => { if (event === 'keydown') keydown = handler; } },
    parseVttCues: () => [{ text: 'A subtitle' }], stopSubClock() {}, startSubClock() {},
    wake() {}, exitPlayer() {}, togglePlay() {}, skip() {}, volumeTo() {}, full() {},
    advance() {}, episode: '', go() {}, motion() {}, icon: () => '', esc: (text) => String(text),
  });
  vm.runInContext(html.slice(html.indexOf('const languages ='),html.indexOf('function languageChoices(')),context);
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

test('language and caption choices are kept on the active profile', () => {
  const { context } = controls();
  context.window.__subTracks = [{ lang: 'en', vttText: 'First' }, { lang: 'es', vttText: 'Second' }];
  context.captions(1);
  assert.equal(context.user.subtitleLanguage, 'es');
  context.captions(-1);
  assert.equal(context.user.captionsOff, true);
  context.toggleCaptions();
  assert.equal(context.activeSubLang, 'es');
  context.hls = { audioTracks: [{lang:'pt-BR'}] };
  context.audio(0);
  assert.equal(context.user.audioLanguage, 'pt');
});

test('autoplay is opt-in, respects dismissal and skips local files and unconfirmed episodes', () => {
  const c = vm.createContext({ user: {}, episode:'1x2', suppressNext:false, localFilename:null });
  vm.runInContext(html.slice(html.indexOf('function shouldAutoplay('),html.indexOf('function toggleAutoNext(')),c);
  const play = (airDate = '2024-02-01') => c.shouldAutoplay({ airDate }, '2024-02-10');
  assert.equal(play(), false);
  c.user.autoNext = true;
  assert.equal(play(), true);
  assert.equal(play(null), false);
  assert.equal(play('2024-02-11'), false);
  c.suppressNext = true;
  assert.equal(play(), false);
  c.suppressNext = false;
  c.localFilename = 'local.mp4';
  assert.equal(play(), false);
});

test('a late episode-list error cannot replace a newer season', async () => {
  let rejectFirst;
  const element = { innerHTML: '', dataset:{} };
  let calls = 0;
  const context = vm.createContext({
    $: () => element, user:{history:[]},modal: { open: true, querySelector:()=>null }, library: new Map([['show', { id: 1 }]]), img:()=>'',
    api: () => ++calls === 1 ? new Promise((resolve, reject) => { rejectFirst = reject; })
      : Promise.resolve({ episodes: [{ episode_number: 1, name: 'New season', air_date:'2020-02-03' }] }),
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

test('SRT and WebVTT keep numeric dialogue, named cues, overlaps and precise end boundaries after seeks',()=>{
  const c=vm.createContext({});
  vm.runInContext(html.slice(html.indexOf('function srtToVtt('),html.indexOf('async function fetchExternalSubs('))+
    html.slice(html.indexOf('function cleanCaption('),html.indexOf('function renderSubOverlay(')),c);
  const cues=c.parseVttCues(c.srtToVtt('1\r\n00:00:02,000 --> 00:00:04,000\r\n42\n\ncue-a\n00:01.000 --> 00:05.000 align:start\nHello\n\nBAD\n00:10.000 --> 00:01.000\nNo'));
  assert.equal(cues.length,2);
  assert.equal(c.captionAt(cues,5),'');assert.equal(c.captionAt(cues,4),'Hello');
  assert.equal(c.captionAt(cues,2),'Hello\n42');assert.equal(c.captionAt(cues,0),'');
  assert.equal(c.parseVttCues('WEBVTT\n\nlabel\n00:01.000 --> 00:03.000\nHi')[0].text,'Hi');
});

test('Kip subtitles disable duplicate native captions and preserve the chosen language',()=>{
  const {context:c}=controls();c.video.textTracks=[{mode:'showing',language:'it'}];
  c.window.__subTracks=[{lang:'en',vttText:'test'}];c.captions(0);
  assert.equal(c.activeSubCues.length,1);assert.equal(c.video.textTracks[0].mode,'disabled');
  assert.equal(c.preferredSubLang,'en');
});

test('subtitle formatting prefixes, colors and timestamp codes never appear over dialogue',()=>{
  const c=vm.createContext({});
  vm.runInContext(html.slice(html.indexOf('function cleanCaption('),html.indexOf('function captionAt(')),c);
  assert.equal(c.cleanCaption('{\\an8}{\\pos(3,4)}<font color="red"><i>One</i></font>\\N<c.yellow>Two</c>'),'One\nTwo');
  assert.equal(c.cleanCaption('<v Speaker><00:01.100>It&#39;s&nbsp;&lt;b&gt;fine&lt;/b&gt; &amp; <literal>'),'It\'s fine & <literal>');
  assert.equal(c.cleanCaption('{Y:i}5 < 6\\h!'),'5 < 6 !');
  assert.doesNotMatch(html,/id="(?:subs|playReady)"|Load WebVTT file|Load SRT/);
});
