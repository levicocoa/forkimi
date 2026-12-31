const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '../index.html'), 'utf8');
function run(start, end, mocks = {}) {
  const a = html.indexOf(start), b = html.indexOf(end,a + start.length);
  assert.ok(a >= 0 && b > a, start);
  const c = vm.createContext(mocks);
  vm.runInContext(html.slice(a,b), c);
  return c;
}

test('intro can be skipped, times out, and honors both motion settings', () => {
  for (const mode of ['reduce','disabled','click','Escape','timer']) {
    let entered = 0, timer, key;
    const el = {setAttribute(){},remove(){}};
    const c = run('function startup()', 'startup();', {
      state:{profiles:[{}]},gate:{},user:{intro:mode !== 'disabled'},kipLogo:'<svg></svg>',
      reduced:()=>mode === 'reduce', profiles(){ entered++; },
      window:{addEventListener(_,fn){key=fn}, removeEventListener(){key=null}},
      document:{createElement:()=>el,body:{append(){}}},
      setTimeout(fn,ms){assert.ok(ms <= 2000); timer=fn},clearTimeout(){timer=null}
    });
    c.startup();
    if (mode==='reduce'||mode==='disabled') assert.equal(el.innerHTML,undefined);
    else assert.equal(el.innerHTML,'<span class="signature"><svg></svg></span>');
    if (mode==='click') el.onclick();
    if (mode==='Escape') key({key:mode,preventDefault(){},stopPropagation(){}});
    if (mode==='timer') timer();
    assert.equal(entered,1);
    assert.ok(!c.gate.inert && !timer && !key);
  }
});

test('movie picker applies time, genre and rating limits, excluding watched titles and repeats', () => {
  const c = run('function nightFilters(', 'function movieNight(');
  const p = c.nightFilters(35,90,7,'2026-01-05');
  assert.equal(p['primary_release_date.lte'],'2026-01-05');
  assert.equal(p['with_runtime.lte'],90);
  assert.equal(p['vote_average.gte'],7);
  assert.equal(p.with_genres,35);
  assert.ok(!('with_runtime.lte' in c.nightFilters(0,0,0,'2026-01-05')));
  const choices = [1,2,3].map(key=>({key,poster:true}));
  const seen = new Set([2]);
  assert.equal(c.freshPick(choices,seen,[choices[0]]).key,3);
  seen.add(3);
  assert.equal(c.freshPick(choices,seen,[choices[0]]),undefined);
});

test('quick save keeps the same button and updates all copies of a title', () => {
  const buttons = [{},{}].map(()=>({setAttribute(k,v){this[k]=v}}));
  const c = run('const saved =', 'function playButton(', {user:{list:[]}, library:new Map([['a',{key:'a'}]]),
    document:{querySelectorAll:()=>buttons}, route:'home',modal:{open:false}, icon:x=>x, notify(){},save(){},motion(){}});
  c.toggleList('a');
  assert.equal(c.user.list.length,1);
  assert.ok(buttons.every(x=>x['aria-pressed'] && x.innerHTML==='check'));
  c.toggleList('a');
  assert.equal(c.user.list.length,0);
  assert.ok(buttons.every(x=>!x['aria-pressed'] && x.innerHTML==='plus'));
});

test('carousel only advances while visible, unpaused and outside the player', () => {
  let callback;
  const root={matches:()=>false,classList:{add(){},remove(){}}};
  const c=run('function queueHero()', 'function toggleCarousel(',{document:{hidden:false},heroPaused:false,
    player:{hidden:true},modal:{open:false},gate:{hidden:true},$:()=>root,reduced:()=>false,slides:[1,2],
    heroTimer:null,clearTimeout(){callback=null},setTimeout(fn){callback=fn}});
  c.queueHero(); assert.ok(callback);
  c.player.hidden=false; c.queueHero(); assert.ok(!callback);
  c.player.hidden=true; c.heroPaused=true; c.queueHero(); assert.ok(!callback);
  c.heroPaused=false; c.modal.open=true; c.queueHero(); assert.ok(!callback);
});

test('expanding and collapsing a row toggles layout and accessible state', () => {
  let open=false;
  const c = run('function expandRow(', 'function row(', {reduced:()=>true,$:()=>({parentElement:{classList:{toggle:()=>open=!open}}}),railState(){},motion(){}});
  const button={setAttribute(k,v){this[k]=v}};
  c.expandRow('rail0',button); assert.equal(button['aria-expanded'],true);
  c.expandRow('rail0',button); assert.equal(button['aria-expanded'],false);
});

test('a finished movie moves to Watched once, an episode never marks a series complete, local files stay private', () => {
  const profile={history:[{key:'movie-1'}],list:[]};
  const c=run('function shelfTitles(', 'function libraryActions(', {user:profile, save(){},player:{hidden:false},localFilename:null,
    video:{currentTime:99,duration:100},current:{key:'movie-1',type:'movie'},episode:''});
  runIn(c,'function record()', 'function paintTimeline()');
  c.record(); c.record();
  assert.equal(profile.history.length,0);
  assert.equal(profile.watched.length,1);
  c.current={key:'tv-2',type:'tv'};
  c.record(); assert.equal(profile.watched.length,1);
  c.video.currentTime=60; c.localFilename='local'; c.record(); assert.equal(profile.history.length,0);
  c.localFilename=null; c.record(); assert.equal(profile.history[0].key,'tv-2');
  assert.equal(c.shelfTitles({},'watched').length,0);
});
function runIn(c,start,end){vm.runInContext(html.slice(html.indexOf(start),html.indexOf(end,html.indexOf(start)+1)),c)}

test('favorite and watched flags are independent of saved titles, other profiles and playback progress', () => {
  const x={key:'movie-5'}, user={list:[x],history:[x]};
  const c=run('function shelfTitles(', 'function switchShelf(', {user,library:new Map([[x.key,x]]),save(){},icon(){},motion(){},
    route:'home',$:()=>({querySelector:()=>({focus(){}})})});
  c.toggleShelf('favorites',x.key); c.toggleShelf('watched',x.key);
  assert.equal(user.favorites[0],x);
  c.toggleShelf('favorites',x.key);
  assert.equal(user.favorites.length,0);
  assert.equal(user.watched[0],x); assert.equal(user.list[0],x); assert.equal(user.history[0],x);
  c.user={}; assert.equal(c.onShelf('watched',x.key),false);
});

test('next search page merges without losing earlier titles or conflating movies and series', () => {
  const c=run('function mergeResults(', 'async function search(');
  const previous=[{key:'movie-1'}];
  const merged=c.mergeResults(previous,[{key:'movie-1'},{key:'movie-2'},{key:'tv-1'},{key:'movie-2'}]);
  assert.deepEqual(merged.map(x=>x.key),['movie-1','movie-2','tv-1']);
  assert.equal(previous.length,1);
});

test('cast lookup hides the current title, duplicates and adult entries', async()=>{
  const panel={firstChild:{},lastChild:{},isConnected:true};
  const cast = [1,2,2,3].map(id=>({key:'tv-'+id,media_type:'tv',poster_path:'p',adult:id===3}));
  const c=run('async function castTitles(', 'let epVersion', {location:{},$:()=>panel,modal:{querySelectorAll:()=>[]},
    skeleton:()=>'', api:async()=>({cast}),track:x=>x,readTitleLink:()=>'tv-1',cards:xs=>xs.map(x=>x.key).join(',')});
  await c.castTitles(1,{getAttribute:()=>''});
  assert.equal(panel.lastChild.innerHTML,'tv-2');
});

test('sleep timer cancels, pauses on deadline, and overrides next episode autoplay', () => {
  let now=0, tick, pauses=0;
  const c=run('let sleepUntil =', 'function sceneMarks(', {
    document:{addEventListener(){}}, $:()=>null, Date:{now:()=>now}, video:{pause(){pauses++}},options:{},nextBox:{},
    setTimeout(fn){tick=fn}, clearTimeout(){tick=null},autoHide:0,player:{hidden:false},paintTimeline(){},wake(){},notify(){},record(){},
    shouldAutoplay:()=>true,nextEpisode:{},advance(){assert.fail('autoplay after end timer')}
  });
  c.setSleep(15); assert.equal(c.sleepLabel(),'15 min');
  c.setSleep(0); assert.equal(tick,null); assert.equal(c.sleepLabel(),'Off');
  c.setSleep(30); now+=60001; tick(); assert.equal(c.sleepLabel(),'29 min');
  now+=30*60000; tick(); assert.equal(pauses,1); assert.equal(tick,null);
  runIn(c,'video.onended =',"window.addEventListener('pagehide'");
  c.setSleep(-1); c.video.onended(); assert.equal(pauses,2); assert.equal(c.sleepLabel(),'Off');
});

test('bookmarks stay with the right profile, episode and second, and can be played or removed', () => {
  const c=run('function sceneMarks(', 'function detailMarks(', {user:{},episode:'2x3',current:{key:'tv-5'},video:{duration:900,currentTime:55.7},
    localFilename:null,options:{hidden:true},clock:String,notify(){},save(){},wake(){},playerOptions(){},start(k,ep){assert.equal(ep,'2x3')}});
  c.saveMark(); c.saveMark(); assert.equal(c.user.bookmarks.length,1);
  c.episode='2x4'; c.saveMark(); c.video.currentTime=0; c.useMark(55); assert.equal(c.video.currentTime,55);
  c.useMark(55,true); assert.equal(c.sceneMarks('tv-5','2x4').length,0);
  c.playMark('tv-5',0); assert.equal(c.resume,55);
  c.user={}; assert.equal(c.sceneMarks('tv-5').length,0);
  c.localFilename='file'; c.saveMark(); assert.equal(c.sceneMarks('tv-5').length,0);
});

test('subtitle timing adjusts both ways, clamps at ten seconds, and styles persist without interpreting markup', () => {
  const lines={textContent:'',replaceChildren(){this.textContent=''},append(el){this.textContent=el.textContent}};
  const c=run('let subtitleDelay =','function startSubClock(', {user:{},player:{classList:{toggle(){}},style:{setProperty(){}}},
    document:{createElement:()=>({})},$:id=>id==='subOverlay'?lines:{},video:{currentTime:2.1}});
  vm.runInContext(html.slice(html.indexOf('const captionSizes ='),html.indexOf('const languages =')),c);
  vm.runInContext("activeSubCues=[{start:2,end:3,text:'<i>Hello</i> <literal>'}]",c);
  c.styleCaptions(1.25,true); assert.equal(c.user.captionSize,1.25); assert.equal(c.user.darkCaptions,true);
  c.adjustTiming(0); assert.equal(lines.textContent,'Hello <literal>');
  c.adjustTiming(.25); assert.equal(lines.textContent,'');
  c.adjustTiming(-.25); assert.equal(lines.textContent,'Hello <literal>');
  c.adjustTiming(20); assert.equal(vm.runInContext('subtitleDelay',c),10);
});

test('toggling the timeline switches between duration and remaining, clamped at zero', () => {
  const total={setAttribute(){}};
  const c=run('function clock(', 'video.ontimeupdate =', {user:{},video:{duration:150,currentTime:70,buffered:[],addEventListener(){}},
    $:id=>id==='total'?total:{},seek:{style:{setProperty(){}}},sleepUntil:0,nextEpisode:null,nextBox:{},episode:'',skipBox:{}});
  c.paintTimeline(); assert.equal(total.textContent,'2:30');
  c.user.remaining=true; c.paintTimeline(); assert.equal(total.textContent,'−1:20');
  c.video.currentTime=200; c.paintTimeline(); assert.equal(total.textContent,'−0:00');
});


test('Kip shares a local mark across startup, profiles, navigation and tab without migrating profiles',()=>{
  const c=run('const kipPaths =','const ib =');
  const mark=vm.runInContext('kipLogo',c);
  assert.equal((mark.match(/<path /g)||[]).length,3);
  assert.doesNotMatch(mark,/url\(|href|<text/);
  assert.ok(html.includes("$('gate').querySelector('.brand').innerHTML = kipLogo"));
  assert.match(html,/aria-label="Kip home".*kipLogo/);
  assert.match(html,/tabIcon.href = 'data:image\/svg\+xml,[\s\S]+?kipPaths/);
  assert.match(html,/localStorage\.getItem\('vanta-1'\)/);
  assert.match(html,/localStorage\.setItem\('vanta-1'/);
});
