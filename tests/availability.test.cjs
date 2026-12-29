const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {pathToFileURL}=require('node:url');
const file=path.join(__dirname,'../features/availability.mjs');
const moduleData=()=>import(pathToFileURL(file).href);
const item={id:1003596,key:'movie-1003596',type:'movie',released:'2026-12-16'};
const release=(type,date)=>({type,release_date:date+'T00:00:00.000Z'});
const data=(releases,providers={})=>({id:item.id,release_dates:{results:[{iso_3166_1:'US',release_dates:releases}]},'watch/providers':{results:providers}});

test('recent theatrical release with complete empty availability data gets a qualified CAM warning',async()=>{
  const {classifyAvailability}=await moduleData();
  const result=classifyAvailability(item,data([release(3,'2026-12-18')]),'2026-12-29');
  assert.equal(result.state,'theatrical');assert.equal(result.label,'CAM likely');
  assert.equal(result.checked,'2026-12-29');
});

test('availability anywhere and past digital, physical or TV releases suppress CAM warnings',async()=>{
  const {classifyAvailability}=await moduleData();
  for(const kind of ['flatrate','rent','buy','free','ads']) {
    const result=classifyAvailability(item,data([release(3,'2026-12-18')],{GB:{[kind]:[{provider_id:8,provider_name:'Netflix'}]}}),'2026-12-29');
    assert.equal(result.state,'home');assert.equal(result.label,'');assert.deepEqual(result.services,['Netflix']);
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
  const f=await host(async()=>{requests++;if(failed) throw Error('offline');return data([release(3,'2026-12-18'),...(home?[release(4,'2026-12-29')]:[])])});
  assert.equal((await f.check(item)).label,'CAM likely');
  failed=true;assert.equal((await f.check(item,true)).label,'');
  failed=false;home=true;assert.equal((await f.check(item,true)).state,'home');
  assert.equal(requests,3);
  assert.equal((await f.check({...item,id:671,key:'movie-671',released:'2001-11-16'})).label,'');assert.equal(requests,3);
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
