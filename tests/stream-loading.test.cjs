const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const code = html.slice(html.indexOf('async function fetchStreams('), html.indexOf('function proxyUrl('));

function setup(fetch) {
  const context = vm.createContext({
    STREAM_PENDING: new Map(), STREAM_CACHE: new Map(), CACHE_TTL: 120000,
    STREAM_API: '', STREAM_API_FALLBACK: 'https://railway.test',
    AbortController, setTimeout, clearTimeout, fetch,
    streamDiscoveryRun: 0, session: 4, player: { hidden: false },
    options: { hidden: true }, currentStreams: [], currentStreamIdx: 0,
    buildCandidateList: streams => streams.map(stream => ({ ...stream })),
    compareServers: (a, b) => (b.maxHeight || 0) - (a.maxHeight || 0),
  });
  vm.runInContext(code, context);
  return context;
}

const response = (streams, complete = true) => ({ ok: true, json: async () => ({ streams, complete }) });

test('Play reuses the details prefetch, then uses its cached result', async () => {
  let requests = 0;
  let finish;
  const response = new Promise(resolve => { finish = resolve; });
  const pending = new Map();
  const context = vm.createContext({
    STREAM_PENDING: pending, STREAM_CACHE: new Map(), CACHE_TTL: 120000,
    STREAM_API: 'https://example.test', AbortController, setTimeout, clearTimeout,
    fetch: async () => { requests++; await response; return { ok: true, json: async () => ({ streams: [{ url: 'test-stream' }] }) }; },
  });
  vm.runInContext(code, context);
  const item = { type: 'tv', id: 324502 };
  const prefetch = context.fetchStreams(item, '1x1');
  const play = context.fetchStreams(item, '1x1');
  assert.equal(requests, 1);
  finish();
  const streams = await prefetch;
  assert.equal(await play, streams);
  assert.equal(await context.fetchStreams(item, '1x1'), streams);
  assert.equal(requests, 1);
  assert.equal(pending.size, 0);
});

test('partial results append new servers while preserving the active source', async () => {
  const requests = [];
  const first = { url: 'first', providerName: 'First' };
  const second = { url: 'second', providerName: 'Second' };
  const context = setup(async url => {
    requests.push(url);
    return requests.length === 1 ? response([first], false) : response([first, second], true);
  });
  const item = { type: 'tv', id: 123 };
  const initial = await context.fetchStreams(item, '1x2');
  context.currentStreams = [initial[0]];
  await context.continueStreamDiscovery(item, '1x2', 4);
  assert.equal(context.currentStreams[0], initial[0]);
  assert.deepEqual(context.currentStreams.map(s => s.url), ['first', 'second']);
  assert.equal(context.currentStreamIdx, 0);
  assert.equal(requests.length, 2);
  assert.ok(requests.every(url => url.includes('fast=1')));
});

test('leaving playback cancels discovery before its next request', async () => {
  let requests = 0;
  const context = setup(async () => { requests++; return response([{ url: 'first' }], false); });
  const item = { type: 'movie', id: 1 };
  await context.fetchStreams(item);
  const discovery = context.continueStreamDiscovery(item, '', 4);
  context.session++;
  await discovery;
  assert.equal(requests, 1);
});

test('static-only hosting falls back to Railway and reuses it for playback URLs', async () => {
  const requests = [];
  const context = setup(async url => {
    requests.push(url);
    return url.startsWith('/') ? { ok: true, json: async () => { throw new SyntaxError('HTML response'); } } : response([{ url: 'video' }]);
  });
  const streams = await context.fetchStreams({ type: 'movie', id: 1 });
  assert.equal(streams.length, 1);
  assert.equal(requests.length, 2);
  assert.equal(context.STREAM_API, 'https://railway.test');
});

test('a valid empty response does not trigger another scrape on the fallback', async () => {
  let requests = 0;
  const context = setup(async () => { requests++; return response([]); });
  assert.equal((await context.fetchStreams({ type: 'movie', id: 1 })).length, 0);
  assert.equal(requests, 1);
});

test('an empty in-progress response is cached so playback can poll the shared job', async () => {
  let requests = 0;
  let selected;
  const context = setup(async () => {
    requests++;
    return requests === 1 ? response([], false) : response([{ url: 'arrived-later' }]);
  });
  const item = { type: 'movie', id: 8 };
  assert.deepEqual(await context.fetchStreams(item), []);
  assert.equal(context.STREAM_CACHE.get('movie:8').streams.length, 0);
  assert.equal(context.STREAM_CACHE.get('movie:8').complete, false);
  context.playStreamAt = index => { selected = index; };
  await context.continueStreamDiscovery(item, '', 4);
  // discovery only collects; the player starts the best candidate after it finishes
  assert.equal(selected, undefined);
  assert.equal(context.currentStreams[0].url, 'arrived-later');
});

test('a transient polling failure preserves partial streams for the next attempt', async () => {
  const context = setup(async () => { throw new Error('offline'); });
  context.STREAM_CACHE.set('movie:1', { ts: Date.now(), complete: false, streams: [{ url: 'first' }] });
  const streams = await context.fetchStreams({ type: 'movie', id: 1 }, '', false, true);
  assert.equal(streams[0].url, 'first');
  assert.equal(context.STREAM_CACHE.get('movie:1').complete, false);
});

test('refresh bypasses cached streams and requests fresh links', async () => {
  let requested;
  const context = setup(async url => { requested = url; return response([{ url: 'fresh' }]); });
  context.STREAM_CACHE.set('movie:1', { ts: Date.now(), complete: true, streams: [{ url: 'expired' }] });
  const streams = await context.fetchStreams({ type: 'movie', id: 1 }, '', true);
  assert.ok(requested.includes('fast=1&wait=0&refresh=1'));
  assert.equal(streams[0].url, 'fresh');
});

test('an unsupported first source waits for alternatives before refreshing', async () => {
  const recoveryCode = html.slice(html.indexOf('async function recoverPlayback('), html.indexOf('function flash('));
  let finish;
  let selected;
  const discovery = new Promise(resolve => { finish = resolve; });
  const context = vm.createContext({
    player: { hidden: false }, video: { currentTime: 12 },
    loadAttempt: 1, streamDiscoveryTask: discovery,
    currentStreamIdx: 0, currentStreams: [{ url: 'unsupported' }],
    $: () => ({}), notify() {},
    playStreamAt: index => { selected = index; },
  });
  vm.runInContext(recoveryCode, context);
  const recovery = context.recoverPlayback(1, { provider: 'First' });
  assert.equal(selected, undefined);
  context.currentStreams.push({ url: 'supported' });
  finish();
  await recovery;
  assert.equal(selected, 1);
  assert.equal(context.resume, 12);
});

test('highest quality ranks first, preferred servers break ties', () => {
  const listCode = html.slice(html.indexOf('function parseAdvertisedHeight('), html.indexOf('async function fetchStreams('));
  const context = vm.createContext({});
  vm.runInContext(listCode, context);
  const list = context.buildCandidateList([
    { url: 'a.m3u8', type: 'hls', providerName: 'VidSrc', quality: '2160p' },
    { url: 'b.m3u8', type: 'hls', providerName: 'Videasy Phoenix', quality: '1080p' },
    { url: 'c.m3u8', type: 'hls', providerName: 'CineSrc Nebula', quality: '1080p' },
    { url: 'd.m3u8', type: 'hls', providerName: 'CineSrc Light', quality: '2160p' },
    { url: 'e.m3u8', type: 'hls', providerName: 'VidNest Beta', quality: '1080p' },
    { url: 'f.m3u8', type: 'hls', providerName: 'VidFast HD', quality: '720p' },
  ]);
  assert.deepEqual(list.map(s => s.provider), [
    'CineSrc Light', 'VidSrc', 'VidNest Beta', 'CineSrc Nebula', 'Videasy Phoenix', 'VidFast HD',
  ]);
});

test('polls promote a previously unlabeled URL after resolution arrives', async () => {
  const c=setup(async()=>response([{url:'late', maxHeight:2160}],true));
  c.STREAM_CACHE.set('movie:1',{complete:false});
  c.currentStreams=[{url:'early',maxHeight:720},{url:'late'}];
  await c.continueStreamDiscovery({type:'movie',id:1},'',4);
  assert.deepEqual(c.currentStreams.map(x=>x.url),['late','early']);
});

test('Netlify rewrites API paths and HTTPS pages upgrade insecure HLS subrequests',()=>{
  assert.equal(fs.readFileSync(path.join(__dirname,'../public/_redirects'),'utf8').trim().split(/\s+/).join(' '),'/api/* https://movies.go.altare.global/api/:splat 200');
  const snippet=html.slice(html.indexOf("if (location.protocol === 'https:')"),html.indexOf('const STREAM_CACHE'));
  const meta=[];
  for(const protocol of ['https:','http:']) vm.runInNewContext(snippet,{location:{protocol},document:{createElement:()=>({}),head:{append:x=>meta.push(x)}}});
  assert.deepEqual(meta,[{httpEquiv:'Content-Security-Policy',content:'upgrade-insecure-requests'}]);
});

test('empty prefetch is retried and incremental polls keep earlier links in replay cache',async()=>{
  const replies=[response([]),response([{url:'first',maxHeight:720}],false),response([{url:'second',maxHeight:1080}])];
  const c=setup(async()=>replies.shift()), item={type:'movie',id:13};
  await c.fetchStreams(item);
  c.currentStreams=await c.fetchStreams(item);
  const seen=[];
  await c.continueStreamDiscovery(item,'',4,x=>seen.push(x[0].maxHeight));
  assert.deepEqual(seen,[720,1080]);
  assert.deepEqual(Array.from(await c.fetchStreams(item),x=>x.url),['first','second']);
});

test('manual server selection cancels discovery and late results cannot replace that server',async()=>{
  const c=setup(async()=>assert.fail('poll after manual selection'));
  c.STREAM_CACHE.set('movie:13',{complete:false});
  c.currentStreams=[{url:'first',maxHeight:720}];
  Object.assign(c,{video:{currentTime:0},proxyUrl:u=>u,loadVideo:url=>c.selected=url});
  vm.runInContext(html.slice(html.indexOf('function playStreamAt('),html.indexOf('async function loadQueue(')),c);
  c.streamDiscoveryTask=c.continueStreamDiscovery({type:'movie',id:13},'',4);
  const pending=c.streamDiscoveryTask;
  c.playStreamAt(0);
  assert.equal(c.selected,'first');assert.equal(await pending,false);assert.equal(c.streamDiscoveryTask,null);
});

test('a later provider claim cannot overwrite resolution already read from the active playlist',async()=>{
  const c=setup(async()=>response([{url:'active',maxHeight:2160,qualityLabel:'4K'}],true));
  c.STREAM_CACHE.set('movie:1',{complete:false});
  c.currentStreams=[{url:'active',maxHeight:1080,manifestHeight:1080,playingHeight:720,advertisedHeight:2160,qualityLabel:'720p',qualityEvidence:'hls-level'}];
  await c.continueStreamDiscovery({type:'movie',id:1},'',4);
  assert.equal(c.currentStreams[0].maxHeight,1080);assert.equal(c.currentStreams[0].playingHeight,720);
  assert.equal(c.currentStreams[0].qualityLabel,'720p');assert.equal(c.currentStreams[0].advertisedHeight,2160);
});
