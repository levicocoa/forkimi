const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(require('node:path').join(__dirname, '../index.html'), 'utf8');
const code = html.slice(html.indexOf('function loadVideo('), html.indexOf("$('file').onchange"));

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
    sleepPaused: false, loadAttempt: 0, hls: null, user: { rate: 1 }, $: () => ({}),
    options: { hidden:true,dataset:{} },
    recoverPlayback: () => recoveries++, wake() {}, notify() {}, console: { warn() {} },
  });
  // loadVideo relies on the page-level HLS level-height helper.
  vm.runInContext(html.slice(html.indexOf('function hlsLevelHeight('), html.indexOf('function setHlsLevel(')), context);
  vm.runInContext(html.slice(html.indexOf('const languages ='),html.indexOf('function languageChoices(')),context);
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

test('old profiles with missing or invalid playback speed start safely at normal speed',()=>{
  const {context:c,events,video}=player();
  for(const value of [undefined,NaN,Infinity,-1,0,10,'invalid']) {
    c.user.rate=value;events.manifest();assert.equal(video.playbackRate,1);
  }
  c.user.rate=1.5;events.manifest();assert.equal(video.playbackRate,1.5);
});

test('remembered HLS height selects a compatible rendition or automatic adaptation', () => {
  const p = player(true, true);
  p.context.user.qualityHeight = 1080;
  p.events.manifest();
  assert.equal(p.context.hls.currentLevel, 0);
  p.context.user.qualityHeight = 480;
  p.events.manifest();
  assert.equal(p.context.hls.currentLevel, 0);
  p.context.user.qualityHeight = 0;
  p.events.manifest();
  assert.equal(p.context.hls.currentLevel, -1);
});

test('saved language chooses alternate audio independent of playlist order', () => {
  const p = player();
  p.context.user.audioLanguage = 'ja';
  p.context.hls.audioTracks = [{lang:'en'}, {lang:'ja-JP'}];
  p.events.manifest();
  assert.equal(p.context.hls.audioTrack, 1);
});

test('an unlabeled source selects 4K when the WebView supports the manifest codec', () => {
  const p = player(true, true);
  p.events.manifest();
  assert.equal(p.context.hls.currentLevel, 1);
});

test('standard displays prefer SDR rather than a higher HDR rendition; HDR displays retain HDR',()=>{
  const {context:c,events}=player(true,true);
  c.hls.levels=[{height:2160,videoCodec:'hvc1',attrs:{'VIDEO-RANGE':'PQ'}},{height:1080,videoCodec:'avc1',attrs:{'VIDEO-RANGE':'SDR'}}];
  events.manifest();assert.equal(c.hls.currentLevel,1);
  c.window.matchMedia=()=>({matches:true});events.manifest();assert.equal(c.hls.currentLevel,0);
  c.window.matchMedia=()=>({matches:false});
  assert.equal(c.bestRendition([{height:2160,videoRange:'HLG',videoCodec:'hvc1'}]),0);
  assert.equal(c.levelVideoRange({attrs:{'VIDEO-RANGE':'PQ'}}),'PQ');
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

test('a late playlist cannot resume playback after sleep timer expiry', () => {
  const p = player();
  let plays = 0;
  p.video.play = () => { plays++; return Promise.resolve(); };
  p.context.sleepPaused = true;
  p.events.manifest();
  assert.equal(plays,0);
  p.context.sleepPaused = false;
  p.events.manifest();
  assert.equal(plays,1);
});

test('fatal master playlist failure skips the broken server immediately',()=>{
  const p = player();
  p.events.error(null,{fatal:true,type:'network',details:'manifestLoadError'});
  assert.equal(p.recoveries(),1);
});

test('Highest available clears a remembered cap and honors device codec support and bitrate',()=>{
  const {context:c}=player();
  Object.assign(c,{currentStreamIdx:0,currentStreams:[{}],save(){},options:{}});
  vm.runInContext(html.slice(html.indexOf('function setHlsLevel('),html.indexOf('function soundMix(')),c);
  c.user.qualityHeight=480;
  c.hls.levels.push({height:1080,videoCodec:'avc1',bitrate:1e6},{height:1080,videoCodec:'avc1',bitrate:3e6});
  c.setHlsLevel(-2);
  assert.equal(c.hls.currentLevel,3);
  assert.ok(!Object.hasOwn(c.user,'qualityHeight'));
  c.window.ManagedMediaSource={isTypeSupported:()=>true};
  delete c.window.MediaSource;
  c.loadVideo('https://example.test/master.m3u8',true);
  assert.equal(c.video.disableRemotePlayback,true);
  c.setHlsLevel(-2);
  assert.equal(c.hls.currentLevel,1);
});

test('reported 4K never becomes a confirmed playback label when the playlist has only 1080p',()=>{
  const {context:c,events}=player();
  const source={maxHeight:2160,advertisedHeight:2160,playingHeight:2160,qualityLabel:'2160p'};
  let refreshes=0;
  Object.assign(c,{currentStreams:[source],currentStreamIdx:0,options:{hidden:false,dataset:{kind:'quality'}},playerOptions:()=>refreshes++});
  c.loadVideo('https://example.test/master.m3u8',true,source);
  assert.equal(source.playingHeight,undefined);assert.equal(source.qualityLabel,'');
  assert.equal(c.streamQualityLabel(source,true),'Reported up to 2160p');
  c.hls.levels=[{height:720,videoCodec:'avc1'},{height:1080,videoCodec:'avc1'}];
  events.manifest();
  assert.equal(source.manifestHeight,1080);assert.equal(source.maxHeight,1080);
  assert.equal(source.advertisedHeight,2160);assert.equal(c.streamQualityLabel(source,true),'Up to 1080p');
  events.level(null,{level:1});
  assert.equal(c.streamQualityLabel(source,true),'1080p');assert.equal(refreshes,2);
  events.level(null,{level:0});
  assert.equal(c.streamQualityLabel(source,true),'720p');assert.equal(source.maxHeight,1080);
  assert.equal(c.streamQualityLabel(source),'Up to 1080p');
});

test('native playback labels follow decoder resize without snapping cropped dimensions to a quality tier',()=>{
  const {context:c}=player(false);const listeners={};let refreshed=0;
  Object.assign(c,{currentStreams:[{advertisedHeight:2160}],currentStreamIdx:0,objectURL:null,options:{hidden:false,dataset:{kind:'quality'}},playerOptions:()=>refreshed++});
  Object.assign(c.video,{videoWidth:1280,videoHeight:534,addEventListener:(name,fn)=>listeners[name]=fn});
  vm.runInContext(html.slice(html.indexOf('function updateDecodedQuality('),html.indexOf('video.onwaiting =')),c);
  listeners.loadedmetadata();assert.equal(c.streamQualityLabel(c.currentStreams[0],true),'534p');
  c.video.videoWidth=1920;c.video.videoHeight=1080;listeners.resize();
  assert.equal(c.streamQualityLabel(c.currentStreams[0],true),'1080p');assert.equal(refreshed,2);
});
