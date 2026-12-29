const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '../index.html'), 'utf8');
const section = (a, b) => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a)));

test('each catalog request resolves to its own rail with Continue Watching present', async () => {
  const nodes = { rows: {} };
  const context = vm.createContext({
    localDay:()=> '2026-12-28',main: {}, route: 'home', fallback: [], dune: {}, state: { active: 0 }, version: 1,
    user: { history: [{ type: 'movie', id: 1 }], list: [] },
    row(name, id, items) { nodes[id] = { name, innerHTML: items && 'Resume' }; }, $: id => nodes[id], cards: xs => xs[0].title || 'Resume',
    hero() {}, loadTitleLogo() {}, railState() {}, document: { querySelectorAll: () => [] },
    fetchItems: async path => [{ poster: true, title: path, released:"2025-01-01",desc:"Plot" }],
  });
  vm.runInContext(section('function animeFilter(', 'function showList(') + ';browse(1)', context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(nodes.ongoing.innerHTML, 'Resume');
  assert.equal(nodes.rail2.innerHTML, 'discover/tv');
  for (const node of Object.values(nodes)) if (node.name) assert.ok(node.innerHTML, node.name);
});

test('resume and start over respect the current profile and episode', () => {
  const c = vm.createContext({});
  vm.runInContext(section('function playbackPosition(', 'function start(') + section('function clock(', 'function record(') + section('function watchLabel(', 'function resumeCard('), c);
  const movie = { type: 'movie' }, show = { type: 'tv' };
  const progress = { episode: '2x7', time: 3777 };
  assert.equal(c.playbackPosition(movie, null, { time: 123 }).time, 123);
  assert.equal(c.playbackPosition(movie, null, { time: 123 }, true).time, 0);
  assert.equal(c.playbackPosition(show, null, progress).time, 3777);
  assert.equal(c.playbackPosition(show, null, progress, true).code, '2x7');
  assert.equal(c.playbackPosition(show, '2x8', progress).time, 0);
  assert.equal(c.playbackPosition(show).code, '1x1');
  assert.equal(c.watchLabel(progress), 'S2 E7 · 1:02:57');
});

test('removing a resume entry leaves other titles and My List intact', () => {
  const user = { history: [{key:'movie-1'}, {key:'tv-1'}], list: [{key:'movie-1'}] };
  const c = vm.createContext({ user, save() {}, refreshWatching() {}, details() {} });
  vm.runInContext(section('function forgetProgress(', 'function cards('), c);
  c.forgetProgress('movie-1');
  assert.deepEqual(user.history, [{key:'tv-1'}]);
  assert.equal(user.list.length, 1);
});

test('title links distinguish television from films and never share progress or playback URLs', () => {
  const location = new URL('https://app.test/path?profile=5&progress=35#chapter');
  const c = vm.createContext({ URL, location });
  vm.runInContext(section('function readTitleLink(', 'function clearTitleLink('), c);
  assert.equal(c.readTitleLink('https://app.test/?tmdb=940009'), 'movie-940009');
  const url = c.titleURL({ id: 123, type: 'tv', url: 'private', time: 10 });
  assert.equal(url, 'https://app.test/path?tmdb=123&type=tv');
  assert.equal(c.readTitleLink(url), 'tv-123');
  for (const bad of ['-1','2.1','0','12/3','1&type=person','1e9','12345678901'])
    assert.equal(c.readTitleLink('https://app.test/?tmdb=' + bad), null);
});

test('late deep-link metadata cannot replace a newer navigation', async () => {
  let resolve;
  const c = vm.createContext({ URL, location: new URL('https://app.test/?tmdb=21'), gate: { hidden: true },
    player: { hidden: true }, modal: { replaceChildren() {} }, detailId: 0, library: new Map(),
    show() {}, api: () => new Promise(r => { resolve = r; }), details: () => assert.fail('stale title') });
  vm.runInContext(section('function readTitleLink(', 'function titleURL(') + section('async function openTitleLink(', "window.addEventListener('popstate'"), c);
  const first = c.openTitleLink();
  c.location.search = '';
  await c.openTitleLink();
  resolve({ title:'Older',id:21 });
  await first;
});

test('filtering by type, rating and decade preserves original list order', () => {
  const c = vm.createContext({ sortBy: 1, minScore: 7, era: 2020, resultType: 'movie' });
  vm.runInContext(section('function arrange(', 'async function discover(') + section('function filterResults(', 'function resultTools('), c);
  const items = [['tv',8,2022],['movie',7,2021],['movie',9,2025],['movie',8,2018],['movie',4,2023]]
    .map(([type,rating,year]) => ({type,rating,year}));
  assert.deepEqual(c.filterResults(items).map(x => x.rating), [9,7]);
  assert.equal(items[0].type, 'tv');
});

test('search history is bounded, case insensitive and profile-specific', () => {
  const c = vm.createContext({user:{}, save() {}});
  vm.runInContext(section('function rememberQuery(', 'function recentQueries('), c);
  for (let i = 0; i < 8; i++) c.rememberQuery('film '+i);
  c.rememberQuery('Film 5');
  assert.equal(c.user.recentSearches.length, 6);
  assert.equal(c.user.recentSearches[0], 'Film 5');
  assert.equal(c.user.recentSearches.includes('film 5'), false);
  c.user = {};
  c.rememberQuery('another');
  assert.equal(c.user.recentSearches.length, 1);
  assert.ok(html.includes("if (e.key !== 'Enter' || e.isComposing) return;"));
});

test('switching servers preserves time and retry refreshes only the active session', () => {
  let request;
  const c = vm.createContext({ player: { hidden: false }, current: { title: 'Film' }, session: 3,
    streamDiscoveryRun: 0, loadAttempt: 4, video: { currentTime: 73 }, currentStreams: [{}],
    $: () => ({}), loadStreamsForCurrent: (...args) => { request = args; }, proxyUrl() {}, loadVideo() {} });
  vm.runInContext(section('function retryServers(', 'async function loadQueue('), c);
  c.playStreamAt(0);
  assert.equal(c.resume, 73);
  c.retryServers();
  assert.deepEqual(request, [3, true]);
  assert.equal(c.loadAttempt, 5);
  c.player.hidden = true;
  c.retryServers();
  assert.equal(c.loadAttempt, 5);
});

test('home shelves prioritize released movies and keep unscripted TV out',()=>{
  const ctx=vm.createContext({});
  vm.runInContext(section('function animeFilter(', 'function browse('),ctx);
  const today='2026-12-28', rows=ctx.catalogRows('home',null,today);
  assert.equal(rows[0][1],'discover/movie');
  assert.ok(rows.every(([,path,type,params])=>path==='discover/'+type && params.include_adult===false && params['vote_count.gte']>=80));
  const title={desc:'Plot',poster:'/cover',released:today,genres:[18]};
  assert.ok(ctx.shelfEligible(title,false,today));
  for(const genre of [10767,10764,10763,10766,99])assert.ok(!ctx.shelfEligible({...title,genres:[genre]},false,today));
  assert.ok(!ctx.shelfEligible({...title,released:'2027-01-01'},false,today));
});

test('Kip Anime uses Japanese animation queries on both movie and series shelves',()=>{
  const ctx=vm.createContext({});
  vm.runInContext(section('function animeFilter(', 'function browse('),ctx);
  const rows=ctx.catalogRows('anime',null,'2026-12-28');
  assert.deepEqual([...new Set(rows.map(row=>row[2]))],['tv','movie']);
  assert.ok(rows.every(([,,type,params])=>params.with_original_language==='ja' && params.with_genres.split(',').includes('16')));
  assert.ok(ctx.isAnime({language:'ja',genres:[16,35]}));
  assert.ok(!ctx.isAnime({language:'ja',genres:[35]}));
  assert.ok(!ctx.isAnime({language:'en',genres:[16]}));
  assert.ok(html.includes("classList.toggle('anime',route==='anime')"));
});

test('trailer keeps artwork until playback and restores it on pause, buffering and end',async()=>{
  let handler,visible=false,removed=false;
  const frame={contentWindow:{},addEventListener(){}};
  const preview={append(){},remove(){removed=true},classList:{add(){visible=true},remove(){visible=false}}};
  const ctx=vm.createContext({URLSearchParams,location:{origin:'https://example.test'},detailId:5,
    api:async()=>({results:[{site:'YouTube',key:'clip',type:'Trailer'}]}),modal:{open:true,querySelector:()=>({append(){}})},
    document:{createElement:t=>t==='iframe'?frame:preview},window:{addEventListener:(_,f)=>handler=f,removeEventListener(){}},
    setInterval(){},setTimeout(){},clearInterval(){},clearTimeout(){}});
  vm.runInContext(section('async function loadTrailer(', 'function readTitleLink('),ctx);
  await ctx.loadTrailer({id:4,type:'movie'},5);
  function send(playerState,currentTime,origin='https://www.youtube-nocookie.com'){
    handler({origin,source:frame.contentWindow,data:JSON.stringify({event:'infoDelivery',info:{playerState,currentTime,duration:50}})});
  }
  send(1,4,'https://other.test');assert.equal(visible,false);
  send(1,.3);assert.equal(visible,false);send(1,2);assert.equal(visible,true);
  send(2,3);assert.equal(visible,false);send(1,3);send(3,4);assert.equal(visible,false);
  send(1,49.5);assert.ok(removed);assert.ok(frame.src.includes('controls=0'));
});

test('library matching combines title words, accents, year and the hide-watched switch',()=>{
  const c=vm.createContext({});vm.runInContext(section('function narrowLibrary(', 'function libraryMatches('),c);
  const items=[{key:'a',title:'Amélie',year:'2001'},{key:'b',title:'Amelie',year:'2002'}];
  assert.deepEqual(c.narrowLibrary(items,'2001 amelie',[],false),[items[0]]);
  assert.deepEqual(c.narrowLibrary(items,'am',[items[0]],true),[items[1]]);
  assert.equal(items.length,2);assert.ok(html.includes("const choices=libraryMatches(shelfTitles(user,shelf))"));
});
test('Scenes deduplicates saved moments, falls back to local artwork and uses the active profile only',()=>{
  const titleInfo={key:'movie-9',title:'Night'},mark={key:titleInfo.key,titleInfo};
  const c=vm.createContext({library:new Map()});vm.runInContext(section('function shelfTitles(', 'function onShelf('),c);
  const xs=c.shelfTitles({bookmarks:[mark,mark]},'scenes');assert.equal(xs.length,1);assert.equal(xs[0],titleInfo);
  assert.equal(c.shelfTitles({},'scenes').length,0);
});

test('Home spotlights recent popular series alongside movies without changing the movie chart',()=>{
  const c=vm.createContext({});vm.runInContext(section('function animeFilter(', 'function browse('),c);
  const rows=c.catalogRows('home',null,'2026-12-29');
  assert.equal(rows[0][2],'movie');const params=rows.find(r=>r[0]==='Trending Series')[3];
  assert.ok(params['vote_count.gte']<=350);assert.equal(params['first_air_date.lte'],'2026-12-29');
  const feature=key=>({key,art:'cover',desc:'story'}), movies=['a','b','c','d','e'].map(feature);
  const mixed=c.mixFeatures(movies,[feature('tv-224377'),feature('s')]);
  assert.deepEqual(Array.from(mixed,x=>x.key),['a','tv-224377','b','s','c']);
  assert.equal(c.mixFeatures(movies,[]).length,5);
});
test('hero upgrades for desktop and high-density portrait crops without ignoring data saver',()=>{
  const c=vm.createContext({});vm.runInContext(section('function shouldSharpen(', 'async function hero('),c);
  assert.equal(c.shouldSharpen(1920,800,1),true);assert.equal(c.shouldSharpen(358,422,3),true);
  assert.equal(c.shouldSharpen(390,360,1),false);assert.equal(c.shouldSharpen(1920,800,2,{saveData:true}),false);
  assert.ok(html.includes("original.src = img(x.art,'original')"));
});
