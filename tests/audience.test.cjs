const {test}=require('node:test');
const assert=require('node:assert/strict');
test('watch credit ignores seeks, buffering and paused intervals and normalizes playback speed',async()=>{
  const {playbackCredit}=await import('../features/audience.mjs');
  const previous={wall:1000,time:10,rate:1,playing:true,seeking:false};
  assert.equal(playbackCredit(previous,{...previous,wall:2000,time:11}),1);
  assert.equal(playbackCredit(previous,{...previous,wall:2000,time:10}),0);
  assert.equal(playbackCredit({...previous,playing:false},{...previous,wall:2000,time:11}),0);
  assert.equal(playbackCredit(previous,{...previous,wall:2000,time:600}),0);
  assert.equal(playbackCredit(previous,{...previous,wall:2000,time:11,seeking:true}),0);
  assert.equal(playbackCredit({...previous,rate:2},{...previous,wall:2000,time:12}),1);
  assert.equal(playbackCredit(previous,{...previous,wall:61000,time:70}),0);
});
test('the Kip chart starts with six unique titles, combines episodes, and admits new titles',async()=>{
  const {chartEntries,POPULAR_SEED}=await import('../features/popular.mjs');
  assert.equal(chartEntries().length,6);assert.equal(chartEntries()[3].score,41);
  const live=chartEntries({titles:[...POPULAR_SEED,{type:'movie',id:555,score:120},{type:'proxy',id:1,score:9999}]});
  assert.equal(live[0].id,555);assert.equal(live.length,7);
  assert.equal(chartEntries({titles:Array.from({length:14},(_,id)=>({type:'movie',id:id+1,score:14-id}))}).length,10);
  const {homeLayout}=await import('../features/model.mjs');assert.equal(homeLayout().order[0],'kip');
});

test('browser heartbeats count actual progress once across retries, seeking, pause and profile exit',()=>{
  const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
  const requests=[],listeners={},storage=new Map();let wall=0,tick,current={id:555,type:'movie',profile:0},observer;
  const video={currentTime:0,playbackRate:1,paused:false,ended:false,readyState:4,seeking:false,addEventListener:(name,fn)=>listeners[name]=fn};
  const context=vm.createContext({
    performance:{now:()=>wall},Date,JSON,Map,Math,Number,String,Promise,
    localStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)},crypto:require('node:crypto').webcrypto,
    AbortSignal:{timeout:()=>undefined},setInterval:fn=>(tick=fn,1),clearInterval:()=>{},
    document:{addEventListener(){}},window:{addEventListener(){}},
    MutationObserver:class{constructor(fn){observer=fn}observe(){}},
    fetch:(url,init)=>{requests.push({url,body:JSON.parse(init.body)});return Promise.resolve({ok:true})},
    bridge:{video,player:{},gate:{},current:()=>current},
  });
  const source=fs.readFileSync(path.join(__dirname,'../features/audience.mjs'),'utf8').replaceAll('export function ','function ');
  vm.runInContext(source+';globalThis.tracker=installAudience(bridge)',context);
  listeners.playing();
  for(let i=0;i<60;i++){wall+=1000;video.currentTime++;tick()}
  assert.ok(requests.some(r=>r.body.seconds===60));
  const tokens=new Set(requests.map(r=>r.body.session));assert.equal(tokens.size,1);
  video.seeking=true;video.currentTime+=3000;listeners.seeking();video.seeking=false;listeners.seeked();
  video.paused=true;listeners.pause();wall+=30000;tick();context.tracker.flush();
  assert.equal(requests.at(-1).body.seconds,60);assert.equal(requests.at(-1).body.playing,false);
  current=null;observer();assert.equal(requests.at(-1).body.playing,false);
  assert.ok(requests.every(r=>r.url==='/api/audience'));
  assert.ok(requests.every(r=>Object.keys(r.body).sort().join(',')==='browser,id,playing,seconds,seq,session,type'));
});
