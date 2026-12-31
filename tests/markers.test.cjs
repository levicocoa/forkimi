const {test}=require('node:test');
const assert=require('node:assert/strict');
const markers=()=>import('../features/markers.mjs');
const range=(start_sec,end_sec,confidence=1)=>({start_sec,end_sec,confidence});
const imdb='tt0903747';
const data={media_type:'tv',imdb_id:imdb,season:1,episode:2,intro:range(314.5,331),outro:range(2843,2901)};

test('only matching, well formed TV markers are actionable, including fractional edges',async()=>{
  const {segments,activeSegment}=await markers();
  const read=patch=>segments({...data,...patch},imdb,1,2);
  for(const patch of [{episode:3},{season:'1'},{media_type:'movie'},{is_movie:true},{imdb_id:'tt7'},
      {intro:range(500,2850)},{intro:null,outro:null}]) assert.equal(read(patch),null);
  for(const intro of [range(-1,4),range(2,2),range(3,2),range(0,40,.79),range('0',40),range(0,40,2),
        {...range(0,40),end_ms:42000},{start_sec:4,end_sec:40}]) assert.equal(read({intro}).intro,null);
  assert.equal(read({no_intro:true}).intro,null);
  assert.equal(read({no_outro:true}).outro,null);
  for(const [time,expected] of [[314,''],[314.5,'intro'],[331,''],[2842.9,''],[2843,'outro'],[2901,''],[NaN,'']])
    assert.equal(activeSegment(read({}),time,2901),expected);
  for (const d of [0,NaN,Infinity,2880,3010]) assert.equal(activeSegment(read({}),315,d),'');
  assert.equal(activeSegment(read({outro:null}),2890,2901),'');
  assert.equal(activeSegment(read({outro:null}),315,330),'');
});

test('credits stop at post-credit scenes, uncertain scene timings hide the prompt',async()=>{
  const {segments,activeSegment}=await markers();
  const run=(scene,t)=>activeSegment(segments({...data,post_credits:scene},imdb,1,2),t,2901);
  assert.equal(run(range(2860,2880),2844),'outro');
  assert.equal(run(range(2860,2880),2860),'');
  assert.equal(run(range(2860,2880),2890),'');
  assert.equal(run(range(2860,2880,.3),2844),'');
  assert.equal(run(range(2800,2880),2844),'');
});

test('cancel during ID, fetch or JSON parsing never publishes or caches stale markers',async t=>{
  const {markerService}=await markers();
  let delivered=0,finishLookup,resolveBody,signal;
  const service=markerService(path=>path==='tv/1/external_ids'?new Promise(r=>finishLookup=r):{imdb_id:imdb},()=>delivered++);
  const fetch=t.mock.method(globalThis,'fetch',async(url,opts)=>{
    signal=opts.signal;
    return {ok:true,json:()=>new Promise(r=>resolveBody=r)};
  });
  const old=service.load(1,1,2);
  service.clear();finishLookup({imdb_id:imdb});await old;
  assert.equal(fetch.mock.callCount(),0);
  const first=service.load(1396,1,2);
  await new Promise(setImmediate);
  assert.equal(fetch.mock.calls[0].arguments[0],'/episode-markers?imdb_id=tt0903747&season=1&episode=2');
  fetch.mock.mockImplementation(async()=>({ok:true,json:async()=>({...data,episode:3,intro:range(5,20)})}));
  await service.load(1396,1,3);
  assert.ok(signal.aborted);
  resolveBody(data);await first;
  assert.equal(delivered,1);assert.equal(service.introEnd(),20);
  assert.equal(service.active(5,2901),'intro');
  fetch.mock.mockImplementation(async()=>({ok:false}));
  await service.load(1396,1,2);
  assert.equal(fetch.mock.callCount(),3);assert.equal(service.active(315,2901),'');
  await service.load(1396,1,3);assert.equal(fetch.mock.callCount(),3);
  service.clear();assert.equal(service.introEnd(),undefined);
});

test('EdgeOne forwards marker queries to IntroDB only',async()=>{
  const {middleware,config}=await import('../middleware.js');
  const path='/episode-markers?imdb_id='+imdb+'&season=1&episode=2';
  assert.ok(config.matcher.includes('/episode-markers'));
  assert.equal(middleware({request:new Request('https://example.org'+path),rewrite:url=>url}),
    'https://api.introdb.app/segments'+path.slice(path.indexOf('?')));
});
