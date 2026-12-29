const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.join(__dirname,'..');
const source=fs.readFileSync(path.join(root,'features/personal.mjs'),'utf8');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const css=fs.readFileSync(path.join(root,'features/personal.css'),'utf8');
const model=()=>import('../features/model.mjs');
const show={key:'tv-224377',id:224377,type:'tv',title:'Harry Potter',released:'2026-12-25'};
const movie={key:'movie-671',id:671,type:'movie',title:'Harry Potter and the Philosopher’s Stone',released:'2001-11-16'};
const profile=()=>({name:'Tester',photo:1,list:[],history:[]});
async function setup(extra={}) {
  const m=await model(),calls=[], nodes={personalActions:{innerHTML:''}};
  const library=new Map([[show.key,show],[movie.key,movie]]);
  let p=profile();
  const context=vm.createContext({...m,document:{querySelector:()=>null}});
  const program=source.replace(/^import .*?;\r?\n/gm,'').replace('export function installPersonal','function installPersonal');
  vm.runInContext(program,context);
  const b={profile:()=>p,today:()=> '2026-12-29',route:()=> 'list',version:()=>1,
    $:id=>nodes[id],esc:x=>String(x??'').replaceAll('<','&lt;'),icon:()=>'',library,
    api:async path=>{calls.push(path);return {}},track:(x,t)=>({...x,key:t+'-'+x.id,type:t,title:x.title||x.name,released:x.release_date||x.first_air_date}),
    save:()=>true,notify:()=>{},...extra};
  return {f:context.installPersonal(b),b,nodes,calls,setProfile:x=>p=x,getProfile:()=>p};
}

test('New badges use real local calendar days, reject future and invalid dates, and retire watched episodes',async()=>{
  const {dayNumber,newLabel}=await model();
  assert.ok(Number.isNaN(dayNumber('2026-02-30')));
  assert.equal(dayNumber('2028-02-29')-dayNumber('2028-02-28'),1);
  assert.equal(newLabel({...movie,released:'2026-12-30'},'2026-12-29'),'');
  assert.equal(newLabel({...movie,released:'2026-12-01'},'2026-12-29'),'New');
  assert.equal(newLabel(movie,'2026-12-29'),'');
  const latest={day:'2026-12-28',code:'1x2'};
  assert.equal(newLabel(show,'2026-12-29',latest),'New episode');
  assert.equal(newLabel({...show,released:'2020-01-01'},'2026-12-29',latest,{[show.key]:{'1x2':{time:99,total:100}}}), '');
  assert.equal(newLabel(show,'2026-12-29',{day:'2027-01-03',code:'1x3'}),'New');
});

test('release calendar deduplicates confirmed dates across season and show metadata and never invents unscheduled episodes',async()=>{
  const {releaseEvents}=await model();
  const ep=(n,day,season=1)=>({season_number:season,episode_number:n,air_date:day,name:'Episode '+n});
  const result=releaseEvents(show,{last_episode_to_air:ep(2,'2026-12-28'),next_episode_to_air:ep(3,'2027-01-03')},[{season_number:1,episodes:[ep(1,'2026-12-25'),ep(2,'2026-12-28'),ep(3,'2027-01-03'),ep(4,''),ep(5,'2027-02-30'),ep(6,'2028-01-01'),ep(1,'2026-12-28',0)]}],'2026-12-29');
  assert.equal(result.length,3);
  assert.deepEqual(result.map(x=>x.code),['1x1','1x2','1x3']);
  assert.deepEqual(result.map(x=>x.released),[true,true,false]);
  const malformed=releaseEvents(show,{next_episode_to_air:ep(1.5,'2027-01-01')},[],'2026-12-29');
  assert.equal(malformed.length,0);
});

test('following and ratings stay independent of My List and other profiles, and toggling removes only the chosen preference',async()=>{
  const {f,getProfile,setProfile}=await setup(),p=getProfile();
  f.follow(show.key);assert.equal(p.following.length,1);assert.equal(p.list.length,0);
  f.rate(movie.key,3);assert.equal(p.ratings[movie.key].value,3);assert.equal(f.preferred(p)[0].key,movie.key);
  const second=profile();setProfile(second);assert.ok(!f.controls(show.key).includes('>Following'));
  assert.equal(f.preferred(second).length,0);assert.equal(second.ratings,undefined);
  setProfile(p);f.follow(show.key);assert.equal(p.following.length,0);
  f.rate(movie.key,3);assert.equal(p.ratings[movie.key],undefined);
});

test('dislikes exclude homepage recommendations while loves seed recommendations even after reload',async()=>{
  const {f,getProfile}=await setup(),p=getProfile();
  f.rate(movie.key,1);assert.equal(f.acceptable(movie),false);assert.equal(f.acceptable(show),true);
  assert.equal(f.preferred(p).length,0);
  f.rate(movie.key,3);
  const reload=await setup();reload.setProfile(JSON.parse(JSON.stringify(p)));reload.b.library.clear();
  assert.equal(reload.f.preferred(reload.getProfile())[0].key,movie.key);
  assert.ok(html.includes('kipFeatures?.preferred(user)'));assert.ok(html.includes('kipFeatures?.acceptable(x)'));
});

test('release lookups deduplicate saved and followed shows, cache by profile and day, and isolate partial failures',async()=>{
  const {f,getProfile,calls,b}=await setup(),p=getProfile();
  p.following=[show];p.list=[show,{...movie,released:'2027-01-02'}];
  b.api=()=>{}; // The installer captures the API function, so use a fresh host for fixtures.
  let requests=0;
  const host=await setup({api:async path=>{
    requests++;
    if(path.startsWith('movie/')) throw Error('offline');
    if(path.includes('/season/')) return {season_number:1,episodes:[{episode_number:1,air_date:'2026-12-25'}]};
    return {id:224377,name:'Harry Potter',first_air_date:'2026-12-25',last_episode_to_air:{season_number:1,episode_number:1,air_date:'2026-12-25'}};
  }});
  host.setProfile(p);
  const [a,c]=await Promise.all([host.f.schedule(p),host.f.schedule(p)]);
  assert.equal(a,c);assert.equal(requests,3);assert.equal(a.events.length,1);assert.equal(a.failures.length,1);
  await host.f.schedule(p);assert.equal(requests,3);
  await host.f.schedule(p,true);assert.equal(requests,6);
  const second=profile();await host.f.schedule(second);assert.equal(requests,6);
  assert.equal(calls.length,0);
});

test('calendar includes saved future films and new episodes but leaves missing dates unannounced',async()=>{
  const {f,getProfile}=await setup({api:async path=>path.startsWith('movie/')?{id:671,title:movie.title,release_date:'2027-01-02'}:{id:224377,name:show.title,first_air_date:'',last_episode_to_air:null,next_episode_to_air:null}});
  getProfile().list=[{...movie,released:'2027-01-02'},show];
  const result=await f.schedule(getProfile());assert.equal(result.events.length,1);
  assert.equal(result.events[0].day,'2027-01-02');assert.equal(result.events[0].released,false);
  assert.equal(result.events[0].id,'movie-671:movie');
});

test('franchise orders are stable and Harry Potter collection includes both films and the new series',async()=>{
  const {sortFranchise}=await model();
  const items=[{key:'a',released:'2026-12-25'},{key:'b',released:'2001-11-16'},{key:'c',released:'2016-11-16'}];
  assert.deepEqual(sortFranchise(items,'release').map(x=>x.key),['b','c','a']);
  assert.deepEqual(sortFranchise(items,'newest').map(x=>x.key),['a','c','b']);
  assert.deepEqual(sortFranchise(items,'story',['c','b','a']).map(x=>x.key),['c','b','a']);
  assert.equal(items[0].key,'a');
  assert.ok(source.includes("api('collection/1241')"));assert.ok(source.includes("api('collection/435259')"));assert.ok(source.includes("api('tv/224377')"));
});

test('backup round trips progress, episode times, captions, followed shows, ratings and bookmarks without account credentials',async()=>{
  const {makeBackup,readBackup}=await model();
  const p={...profile(),list:[movie],following:[show],history:[{...show,episode:'1x2',time:100,total:300}],episodeProgress:{'tv-224377':{'1x1':{time:300,total:300},'1x2':{time:100,total:300}}},ratings:{'movie-671':{value:3,at:123,item:movie}},bookmarks:[{key:movie.key,time:45,titleInfo:movie}],intro:false,reduce:true,theme:'rose',captionFont:'rounded',captionColor:'mint',captionEdge:'line',captionPosition:22,captionBack:.42,cinemaMix:1.2,volume:.7,subtitleLanguage:'hu',notificationRead:['tv-224377:1x1'],token:'private',apiKey:'private'};
  const backup=makeBackup(p),out=readBackup(JSON.parse(JSON.stringify(backup)));
  assert.equal(out.history[0].episode,'1x2');assert.equal(out.episodeProgress['tv-224377']['1x2'].time,100);
  assert.equal(out.ratings['movie-671'].item.key,movie.key);assert.equal(out.following[0].key,show.key);
  assert.equal(out.bookmarks[0].time,45);assert.equal(out.intro,false);assert.equal(out.captionFont,'rounded');assert.equal(out.captionColor,'mint');assert.equal(out.captionPosition,22);assert.equal(out.cinemaMix,1.2);
  assert.equal(out.token,undefined);assert.equal(out.apiKey,undefined);assert.notEqual(out,p);
  assert.deepEqual(p.list,[movie]);
});

test('backup rejects unrelated JSON, malformed titles, unsafe paths and invalid numeric progress',async()=>{
  const {readBackup}=await model();
  for(const input of [null,{},[],{format:'kip-profile',version:2,profile:profile()}]) assert.throws(()=>readBackup(input));
  const p={...profile(),list:[{...movie,poster:'https://evil.test/track'},{...movie,key:'<script>'}],episodeProgress:{'tv-224377':{'1x1':{time:-1,total:100},'1x2':{time:10,total:0}}},ratings:{'__proto__':{value:3},'movie-671':{value:99}},volume:3,captionColor:'url(evil)',bookmarks:[{key:'movie-671',time:-3}]};
  const out=readBackup({format:'kip-profile',version:1,profile:p});
  assert.equal(out.list.length,1);assert.equal(out.list[0].poster,undefined);
  assert.deepEqual(out.episodeProgress['tv-224377'],{});assert.deepEqual(out.ratings,{});assert.equal(out.bookmarks.length,0);assert.equal(out.volume,undefined);assert.equal(out.captionColor,undefined);
});

test('notification reads do not remove unwatched shows from the new episodes row',()=>{
  assert.ok(source.includes('following(p).some(x=>x.key===e.key) && unwatched(p,e)'));
  assert.ok(source.includes("p.notificationRead=[...new Set"));
  assert.ok(source.includes('owner()!==p'));assert.ok(source.includes('v!==b.version()'));
  assert.ok(source.includes("if(!el.isConnected || owner()!==p) return"));
});

test('personal UI preserves the player, respects reduced motion and provides mobile notification access',()=>{
  assert.doesNotMatch(source,/new Hls|createElement\(['"](?:video|audio)['"]\)|video\.src|video\.load\(/);
  assert.match(css,/@media\(prefers-reduced-motion:reduce\)/);assert.ok(css.includes('body.reduce .calendarDay'));
  assert.ok(css.includes('.tools .bellButton{display:flex'));assert.ok(css.includes('.card:has(.rank) .newBadge'));
  assert.ok(source.includes('Restore as new profile'));assert.ok(html.includes('state.profiles.pop()'));
});

test('marking an aired episode watched dismisses it without fabricating playback or changing other episodes',async()=>{
  const {markEpisodeWatched,episodeWatched,newLabel}=await model();
  const event={id:'tv-224377:1x2',key:show.key,code:'1x2',day:'2026-12-28'};
  const p={...profile(),following:[show],list:[show],history:[{...show,episode:'1x2',time:100,total:300},movie],episodeProgress:{[show.key]:{'1x1':{time:20,total:100},'1x2':{time:100,total:300}}}};
  assert.equal(markEpisodeWatched(p,event,'2026-12-29'),true);
  assert.equal(episodeWatched(p,show.key,'1x2'),true);assert.equal(episodeWatched(p,show.key,'1x1'),false);
  assert.equal(p.episodeProgress[show.key]['1x2'].time,100);assert.equal(p.history.length,1);assert.equal(p.history[0].key,movie.key);
  assert.equal(p.notificationRead[0],event.id);assert.equal(p.following.length,1);assert.equal(p.list.length,1);
  assert.notEqual(newLabel(show,'2026-12-29',{day:event.day,code:event.code},p.episodeProgress,p.episodeWatched),'New episode');
  for(const e of [{...event,day:'2027-01-03'},{...event,day:'2026-02-30'},{...event,code:'0x3'},{...event,key:'movie-671'}]) assert.equal(markEpisodeWatched(p,e,'2026-12-29'),false);
});

test('episode watched marks survive backup restore and reject malformed keys',async()=>{
  const {makeBackup,readBackup}=await model();
  const backup=makeBackup({...profile(),episodeWatched:{'tv-224377':{'1x2':true,'1x3':false,'x':true},'movie-671':{'1x1':true}}});
  const out=readBackup(JSON.parse(JSON.stringify(backup)));
  assert.deepEqual(out.episodeWatched,{'tv-224377':{'1x2':true}});
  assert.ok(html.includes('user.episodeWatched?.[x.key]?.[e.code]===true'));
});

test('the detail view no longer renders favorite or whole-title watched actions and Home has no pinned Harry Potter shortcut',()=>{
  const details=html.slice(html.indexOf('async function details('),html.indexOf('async function castTitles('));
  assert.ok(!details.includes('libraryActions(k)'));
  const home=source.slice(source.indexOf('async function home('),source.indexOf('function refreshHome('));
  assert.ok(!home.includes('Harry Potter collection'));assert.ok(!home.includes('personalHomeTools'));
  assert.ok(html.includes('class="discoverShortcuts"'));assert.ok(html.includes('kipFeatures.calendar()'));
  assert.ok(source.includes('class="calendarLink"'));
  assert.ok(source.includes('class="episodeDone"'));assert.ok(source.includes('undoWatched'));
});
