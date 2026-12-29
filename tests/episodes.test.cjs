const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '../index.html'), 'utf8');
function block(from, until) {
  const i = html.indexOf(from), j = html.indexOf(until, i+1);
  assert.ok(i >= 0 && j > i);
  return html.slice(i, j);
}
const ep = (episode_number, air_date) => ({episode_number, air_date, name:'Title '+episode_number, runtime:42});
const past = '2020-06-30', future = '2099-03-01';
function fixture(episodes=[]) {
  const nodes = {};
  const ctx = vm.createContext({
    user:{history:[]}, episode:'1x1', current:{id:33,key:'tv-33',type:'tv'},
    session:4, loadAttempt:1, localFilename:null, nextEpisode:null, requests:[], starts:[],
    video:{currentTime:42,duration:120}, player:{hidden:false},
    api:async()=>({episodes}), icon:()=>'', img:()=>'', esc:String, clock:String,
    $:id=>nodes[id] ||= {hidden:true}, paintTimeline(){}, save(){}, wake(){},
    fetchStreams(){ctx.requests.push('stream')}, fetchExternalSubs(){ctx.requests.push('subs')},
    start(...args){ctx.starts.push(args)}, playerOptions(kind){ctx.menu=kind},
    sourceProblem(title,msg){ctx.notice=title+' '+msg},
  });
  vm.runInContext([
    block('let epVersion = 0;', '// Profile gate'),
    block('async function loadQueue(', 'function shouldAutoplay('),
    block('function advance()', 'function hlsLevelHeight('),
    block('async function loadStreamsForCurrent(', 'function sourceProblem('),
    block('function record()', 'function paintTimeline()'),
    block('function playbackPosition(', 'function start('),
  ].join('\n'),ctx);
  return ctx;
}

test('both episode lists use the local day, omit unscheduled titles, and show an expandable calendar',()=>{
  const c=fixture();
  assert.equal(c.localDay(new Date(2026,2,4,23,59)), '2026-03-04');
  const episodes=[ep(5,'2026-02-30'),ep(2,'2026-03-04'),ep(4,null),ep(3,'2026-03-05'),ep(1,past)];
  const list=c.episodeList({episodes},1,'2026-03-04');
  for(const drawer of [true,false]) {
    const view=c.seasonMarkup(c.current,list,drawer);
    assert.deepEqual(view.match(/data-code="[^"]+"/g),['data-code="1x1"','data-code="1x2"']);
    assert.match(view,/2 of 5 episodes released/);
    assert.match(view,/Episode 3 arrives .*March 5, 2026/);
    assert.match(view,/Date to be announced/);
    assert.doesNotMatch(view,/Title [345]|1x[345]/);
    assert.doesNotMatch(view.split('</details>')[0],/onclick/);
  }
  assert.match(c.seasonMarkup(c.current,[],false),/No air dates/);
});

test('upcoming, absent and undated episodes never reach streams or subtitles, even on retry',async()=>{
  for (const list of [[ep(1,future)],[],[ep(1,null)]]) {
    const c=fixture(list);
    await c.loadStreamsForCurrent(4,true);
    assert.match(c.notice,/Coming soon/);
    if(list[0]?.air_date) assert.match(c.notice,/March 1, 2099/);
    assert.deepEqual(c.requests,[]);
    assert.equal(c.nextEpisode,null);
  }
});

test('catalog failure, stale results, gaps and unreleased episodes cannot fabricate Next',async()=>{
  for(const list of [[ep(1,past),ep(3,past)],[ep(1,past),ep(2,future)]]) {
    const c=fixture(list);
    await c.loadQueue(4,1,1);
    c.advance();
    assert.equal(c.menu,'episodes');
    assert.deepEqual(c.starts,[]);
  }
  const c=fixture([ep(1,past),ep(2,past)]);
  await c.loadQueue(3,1,1);
  assert.equal(c.nextEpisode,null);
  c.api=async()=>{throw Error('offline')};
  await c.loadStreamsForCurrent(4);
  assert.match(c.notice,/connect/);
  assert.equal(c.nextEpisode,null);
  assert.deepEqual(c.requests,[]);
});

test('Next follows consecutive aired episodes and can cross into a confirmed new season',async()=>{
  const c=fixture([ep(1,past),ep(2,past)]);
  await c.loadQueue(4,1,1);
  assert.equal(c.$('nextControl').hidden,false);
  c.advance();
  c.setNextEpisode(null);
  c.rememberSeasons(c.current.key,{seasons:[{season_number:0},{season_number:2},{season_number:1}]});
  assert.match(c.episodeSection(c.current.key,'2x2',true),/value="2" selected/);
  c.api=async()=>({episodes:[ep(1,future)]});
  await c.nextSeason(c.current,1,4);
  assert.equal(c.nextEpisode,null);
  c.api=async()=>({episodes:[ep(1,past)]});
  await c.nextSeason(c.current,1,4);
  c.advance();
  assert.deepEqual(c.starts,[['tv-33','1x2'],['tv-33','2x1']]);
});

test('per-episode times persist separately, mark watched, honor old history and ignore local files',()=>{
  const c=fixture();
  c.user.history=[{key:'tv-33',episode:'1x1',time:5,total:120}];
  assert.equal(c.episodeProgress('tv-33','1x1').time,5);
  c.record();
  c.episode='1x2'; c.video.currentTime=119; c.record();
  const first=c.episodeProgress('tv-33','1x1');
  assert.equal(c.playbackPosition(c.current,'1x1',first,false).time,42);
  assert.equal(c.playbackPosition(c.current,'1x1',first,true).time,0);
  const view=c.seasonMarkup(c.current,c.episodeList({episodes:[ep(1,past),ep(2,past)]},1),false);
  assert.match(view,/Watched/); assert.match(view,/Resume 42/);
  c.localFilename='local.mp4'; c.video.currentTime=20; c.record();
  assert.equal(c.episodeProgress('tv-33','1x2').time,119);
  c.user={history:[]}; assert.equal(c.episodeProgress('tv-33','1x1'),undefined);
});

test('video and keyboard playback never open a file when a source is missing or broken',()=>{
  const c=fixture();
  Object.assign(c,{tapToWake:false,options:{hidden:true},clearTimeout(){},full(){}});
  vm.runInContext('let videoClickTimer;'+block('function togglePlay()', 'video.onratechange ='),c);
  for(const source of [{src:''},{src:'broken',error:{}}]) {
    Object.assign(c.video,source);
    c.togglePlay(); c.video.onclick({detail:1}); c.video.ondblclick();
  }
  assert.equal((html.match(/\$\('file'\)\.click\(\)/g)||[]).length,1);
  assert.match(html,/item\('Open video file'.*\$\('file'\)\.click\(\)/);
});


test('spoiler protection withholds unwatched titles, stills and summaries from both pickers',()=>{
  const c=fixture();
  c.user.hideSpoilers=true;c.img=path=>path;
  const list=c.episodeList({episodes:[{...ep(1,past),overview:'Twist',still_path:'spoiler.jpg'}]},1);
  const x={...c.current,art:'show.jpg'};
  for (const drawer of [false,true]) {
    const view=c.seasonMarkup(x,list,drawer);
    assert.match(view,/show.jpg/);assert.match(view,/Episode 1/);
    assert.doesNotMatch(view,/Title 1|Twist|spoiler.jpg/);
  }
  c.video.currentTime=120;c.record();
  const watched=c.seasonMarkup(x,list,false);
  assert.match(watched,/Title 1/);assert.match(watched,/Twist/);assert.match(watched,/spoiler.jpg/);
});

test('finished episodes queue only the next released episode and keep its partial progress',async()=>{
  const c=fixture([ep(1,past),ep(2,past)]);
  await c.loadQueue(4,1,1);c.video.currentTime=119;c.record();c.record();
  assert.equal(c.user.history.length,1);assert.equal(c.user.history[0].episode,'1x2');assert.equal(c.user.history[0].queued,true);
  c.user.episodeProgress['tv-33']['1x2']={time:60,total:120,episode:'1x2'};c.record();
  assert.equal(c.user.history[0].time,60);assert.equal(c.user.history[0].queued,false);
  c.nextEpisode={code:'1x3',released:false};c.record();assert.equal(c.user.history.length,0);
});
test('picker searches visible titles or exact numbers and offers sorting without leaking spoilers',()=>{
  const c=fixture();assert.ok(c.matchesEpisode(2,'The Start','start'));assert.ok(!c.matchesEpisode(12,'Episode 12','2'));
  assert.ok(c.matchesEpisode(2,'Episode 2','02'));c.user.hideSpoilers=true;
  const list=c.episodeList({episodes:Array.from({length:8},(_,i)=>ep(i+1,past))},1);
  const view=c.seasonMarkup(c.current,list,false);
  assert.match(view,/Episode number/);assert.match(view,/Newest first/);assert.match(view,/Unwatched/);assert.doesNotMatch(view,/Title [0-9]/);
});
