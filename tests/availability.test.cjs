const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {pathToFileURL}=require('node:url');
const file=path.join(__dirname,'../features/availability.mjs');
const moduleData=()=>import(pathToFileURL(file).href);
const item={id:999990,key:'movie-999990',type:'movie',released:'2026-12-16'};
const release=(type,date)=>({type,release_date:date+'T00:00:00.000Z'});
const data=(releases,providers={})=>({id:item.id,release_dates:{results:[{iso_3166_1:'US',release_dates:releases}]},'watch/providers':{results:providers}});

test('recent theatrical release with complete empty availability data gets a qualified CAM warning',async()=>{
  const {classifyAvailability}=await moduleData();
  const result=classifyAvailability(item,data([release(3,'2026-12-18')]),'2026-12-29');
  assert.equal(result.state,'theatrical');assert.equal(result.label,'CAM likely');
  assert.equal(result.checked,'2026-12-29');
});

test('Doomsday announcement overrides theatrical and missing metadata immediately on every surface',async()=>{
  const {classifyAvailability}=await moduleData();
  const doomsday={id:1003596,key:'movie-1003596',type:'movie'};
  const f=await host(async()=>{throw Error('Announcement should not need a metadata request')});
  for(const record of [null,{...data([release(3,'2026-12-18')]),id:doomsday.id}]) {
    const result=classifyAvailability(doomsday,record,'2027-01-01');
    assert.equal(result.label,'4K UHD');assert.equal(result.state,'announced');assert.equal(f.notice(result),'');
  }
  for(const poster of [false,true]) {
    assert.match(f.slot(doomsday,poster),/uhdBadge/);assert.match(f.slot(doomsday,poster),/4K UHD/);
    assert.doesNotMatch(f.slot(doomsday,poster),/CAM likely|unverified/);
  }
  assert.equal((await f.check(doomsday)).label,'4K UHD');
  assert.equal((await f.check(doomsday,true)).label,'4K UHD');
  assert.equal(classifyAvailability({...doomsday,type:'tv'},null,'2027-01-01').label,'');
});

test('subscriptions and elapsed home-release dates clear warnings while standalone store listings do not',async()=>{
  const {classifyAvailability}=await moduleData();
  for(const kind of ['flatrate','rent','buy','free','ads']) {
    const result=classifyAvailability(item,data([release(3,'2026-12-18')],{GB:{[kind]:[{provider_id:8,provider_name:'Netflix'}]}}),'2026-12-29');
    assert.equal(result.state,kind==='flatrate'?'home':'theatrical');assert.equal(result.label,kind==='flatrate'?'':'CAM likely');
    assert.deepEqual(result.services,kind==='flatrate'?['Netflix']:[]);
  }
  for(const type of [4,5,6]) assert.equal(classifyAvailability(item,data([release(3,'2026-12-18'),release(type,'2026-12-28')]),'2026-12-29').label,'');
});

test('future digital releases do not imply availability and upcoming theatrical films never get CAM labels',async()=>{
  const {classifyAvailability}=await moduleData();
  assert.equal(classifyAvailability(item,data([release(3,'2026-12-18'),release(4,'2027-02-01')]),'2026-12-29').label,'CAM likely');
  assert.equal(classifyAvailability(item,data([release(3,'2027-12-18')]),'2026-12-29').state,'upcoming');
  assert.equal(classifyAvailability(item,data([release(3,'2027-12-18')]),'2026-12-29').label,'');
});

test('missing providers, malformed dates, old films, premieres and series remain unclassified',async()=>{
  const {classifyAvailability}=await moduleData();
  for(const value of [null,{id:item.id},{id:item.id,release_dates:{results:[]}},data([release(3,'2001-11-16')]),data([release(1,'2026-12-18')]),data([release(3,'2026-02-30')])])
    assert.equal(classifyAvailability(item,value,'2026-12-29').label,'');
  assert.equal(classifyAvailability({...item,type:'tv'},data([release(3,'2026-12-18')]),'2026-12-29').label,'');
  assert.equal(classifyAvailability(item,{...data([release(3,'2026-12-18')]),id:42},'2026-12-29').label,'');
  assert.equal(classifyAvailability(item,data([release(3,'2026-12-18')]),'invalid').label,'');
});

async function host(api) {
  const m=await import('../features/model.mjs');
  const context=vm.createContext({dayNumber:m.dayNumber,document:{body:{},querySelectorAll:()=>[]},MutationObserver:class{observe(){}}});
  const source=fs.readFileSync(file,'utf8').replace(/^import .*?;\r?\n/gm,'').replaceAll('export function ','function ');
  vm.runInContext(source,context);
  return context.installAvailability({api,today:()=> '2026-12-29',library:new Map(),esc:String});
}

test('visible-title release lookups deduplicate requests and limit concurrency to three',async()=>{
  let requests=0,active=0,max=0;
  const f=await host(async path=>{requests++;active++;max=Math.max(max,active);await new Promise(r=>setTimeout(r,5));active--;return {...data([release(3,'2026-12-18')]),id:Number(path.split('/')[1])}});
  const first=f.check(item),duplicate=f.check(item);
  assert.equal(first,duplicate);
  const jobs=[first,...Array.from({length:8},(_,i)=>f.check({...item,id:100+i,key:'movie-'+(100+i)}))];
  const result=await Promise.all(jobs);
  assert.equal(requests,9);assert.equal(max,3);assert.ok(result.every(x=>x.label==='CAM likely'));
  await f.check(item);assert.equal(requests,9);
});

test('network failure stays unknown and an explicit retry can clear a prior warning',async()=>{
  let requests=0,failed=false,home=false;
  const f=await host(async()=>{requests++;if(failed) throw Error('offline');return data([release(3,'2026-12-18')],home?{US:{flatrate:[{provider_id:8,provider_name:'Netflix'}]}}:{})});
  assert.equal((await f.check(item)).label,'CAM likely');
  failed=true;assert.equal((await f.check(item,true)).label,'');
  failed=false;home=true;assert.equal((await f.check(item,true)).state,'home');
  assert.equal(requests,3);
  // Older or missing catalog dates must not prevent the detailed metadata lookup.
  assert.equal((await f.check({...item,id:671,key:'movie-671',released:'2001-11-16'})).label,'');assert.equal(requests,4);
});

test('all title surfaces can check missing or old summary dates and TV uses its provider endpoint',async()=>{
  const paths=[];
  const f=await host(async(path,params)=>{paths.push([path,params.append_to_response]);return {...data([release(3,'2026-12-18')]),id:Number(path.split('/')[1])}});
  const undated={...item,id:1170608,key:'movie-1170608',released:''};
  assert.match(f.slot(undated,true),/data-release-quality="movie-1170608"/);
  assert.equal((await f.check(undated)).label,'CAM likely');
  assert.equal((await f.check({...item,released:'2026-01-01'})).label,'CAM likely');
  assert.equal((await f.check({...item,type:'tv',key:'tv-'+item.id})).label,'');
  assert.equal(paths[2][0],'tv/'+item.id);assert.equal(paths[2][1],'watch/providers');
  assert.equal(f.slot({...item,type:'tv'}),'');
});

test('Dune purchase-only listing retains CAM likely and never adds a storefront panel',async()=>{
  const {classifyAvailability}=await moduleData();
  const dune={...item,id:1170608,key:'movie-1170608'};
  const record={...data([release(3,'2026-12-18')],{CA:{buy:[{provider_id:140,provider_name:'CosmoGo'}]}}),id:dune.id};
  const result=classifyAvailability(dune,record,'2026-12-29');
  assert.equal(result.label,'CAM likely');assert.equal(result.state,'theatrical');assert.deepEqual(result.services,[]);
  const f=await host(async()=>record);
  const text=f.notice(result);assert.match(text,/CAM likely/);assert.match(text,/Theatrical release/);
  assert.doesNotMatch(text,/CosmoGo|Digital availability listed|availabilityInfo|pre-orders/);
  const subscription=classifyAvailability(dune,{...record,'watch/providers':{results:{US:{flatrate:[{provider_id:8,provider_name:'Netflix'}]}}}},'2026-12-29');
  assert.equal(subscription.label,'');assert.equal(f.notice(subscription),'');
});

test('digital-store release dates never turn into invented subscription countdowns',async()=>{
  const {classifyAvailability}=await moduleData(),f=await host(async()=>{});
  const result=classifyAvailability(item,data([release(3,'2026-12-18'),release(4,'2027-02-01'),release(4,'2027-01-30'),release(5,'2027-01-01')]),'2026-12-29');
  assert.equal(result.label,'CAM likely');assert.equal(result.nextDigital,undefined);
  assert.doesNotMatch(f.notice(result),/digitalCountdown|2027-01-30|32 days/);
  const none=classifyAvailability(item,data([release(3,'2026-12-18')]),'2026-12-29');
  assert.equal(none.nextDigital,undefined);assert.match(f.notice(none),/Theatrical release/);
  assert.doesNotMatch(f.notice(none),/digitalCountdown|in \d+ days/);
});

test('Hunger Games clears its warning after the dated digital release even before a subscription window',async()=>{
  const {classifyAvailability}=await moduleData(),f=await host(async()=>{});
  const hunger={id:1300968,key:'movie-1300968',type:'movie',released:'2026-11-18'};
  const record={...data([release(3,'2026-11-18'),release(4,'2026-12-28')],{CA:{buy:[{provider_id:140,provider_name:'CosmoGo'}]}}),id:hunger.id};
  const after=classifyAvailability(hunger,record,'2026-12-29');
  assert.equal(after.label,'');assert.equal(after.state,'home');assert.equal(after.day,'2026-12-28');
  assert.equal(after.reason,'dated-home-release');assert.equal(f.notice(after),'');
  const before=classifyAvailability(hunger,record,'2026-12-27');
  assert.equal(before.label,'CAM likely');
});

test('theater-only films stay eligible beyond four months while old catalog gaps remain unknown',async()=>{
  const {classifyAvailability}=await moduleData();
  assert.equal(classifyAvailability(item,data([release(3,'2026-07-01')]),'2026-12-29').label,'CAM likely');
  assert.equal(classifyAvailability(item,data([release(3,'2001-07-01')]),'2026-12-29').label,'');
  assert.equal(classifyAvailability({...item,type:'tv'},data([],{GB:{flatrate:[{provider_id:8,provider_name:'Netflix'}]}}),'2026-12-29').state,'home');
});

test('quality notices stay concise, preserve uncertainty and keep provider attribution in the site footer',async()=>{
  const f=await host(async()=>data([release(3,'2026-12-18')]));
  const text=f.notice(await f.check(item));
  assert.match(text,/CAM likely/);assert.match(text,/Some available copies may/);assert.match(text,/isn’t guaranteed/);
  assert.doesNotMatch(text,/<small>|Release data via|checked \d|Resolution alone/);
  const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  const footer=html.slice(html.indexOf('<footer>'),html.indexOf('</footer>'));
  assert.match(footer,/JustWatch/);assert.match(footer,/TMDB/);
  const source=fs.readFileSync(file,'utf8');
  assert.doesNotMatch(source,/createElement\(['"](?:video|audio)['"]\)|video\.src|new Hls/);
});
