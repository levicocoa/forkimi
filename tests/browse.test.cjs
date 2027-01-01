const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
const block=(a,b)=>html.slice(html.indexOf(a),html.indexOf(b,html.indexOf(a)));

test('Home row IDs represent the same feed with or without a recommendation seed',async()=>{
  const {homeSections}=await import('../features/model.mjs');
  const ctx={};
  vm.runInNewContext(block('function animeFilter(', 'function browse('),ctx);
  for(const seed of [null,{type:'tv',id:1}]) {
    const sections=ctx.catalogRows('home',seed,'2026-12-30');
    const {feedKeys:keys}=await import('../features/browse.mjs');
    assert.deepEqual(keys,homeSections.filter(k=>!['moods','potter','kip'].includes(k)));
    assert.equal(sections.length,keys.length);
    const names=Object.fromEntries(sections.map(([name],i)=>[keys[i],name]));
    assert.equal(names.chart,'Top 10 Movies');
    assert.equal(names.series,'Trending Series');
    assert.equal(names.picks,seed?'Recommended For You':'Critically Acclaimed');
    assert.equal(names.comedy,'Comedy');
  }
});

test('custom rows preserve order through backup and reject unknown or all-hidden layouts',async()=>{
  const {homeLayout,homeSections,readBackup,makeBackup}=await import('../features/model.mjs');
  const pref={order:['series','chart','series','invalid'],hidden:['comedy','invalid'],previews:false};
  const result=readBackup(makeBackup({name:'Viewer',homeLayout:pref})).homeLayout;
  assert.deepEqual(result.order.slice(0,2),['series','chart']);
  assert.equal(result.order.length,homeSections.length);
  assert.deepEqual(result.hidden,['comedy']);
  assert.equal(result.previews,false);
  assert.deepEqual(homeLayout({hidden:homeSections}).hidden,[]);
  assert.deepEqual(homeLayout({order:'chart'}).order,homeSections);
  assert.equal(homeLayout().previews,true);
  assert.equal(readBackup(makeBackup({name:'Old profile'})).homeLayout,undefined);
});

test('moving Home sections keeps the draft separate from the saved layout',async()=>{
  const {shiftSection}=await import('../features/browse.mjs');
  const keys=['chart','series','new'];
  assert.deepEqual(shiftSection(keys,'chart',1),['series','chart','new']);
  assert.deepEqual(shiftSection(keys,'series',-1),['series','chart','new']);
  assert.deepEqual(shiftSection(keys,'chart',-1),keys);
  assert.deepEqual(shiftSection(keys,'new',1),keys);
  assert.deepEqual(keys,['chart','series','new']);
});

test('Movie picks use released titles and keep runtime, rating and page boundaries independent',async()=>{
  const {moodQuery,moods}=await import('../features/browse.mjs');
  const today='2026-12-30';
  for(let i=0;i<moods.length;i++) {
    const query=moodQuery(i,today,3);
    assert.equal(query.include_adult,false);
    assert.equal(query['primary_release_date.lte'],today);
    assert.ok(query['vote_count.gte']>=350);
    assert.equal(query.page,3);
  }
  assert.equal(moodQuery(moods.findIndex(([label])=>label==='Under 90 min'),today)['with_runtime.lte'],89);
  assert.equal(moodQuery(0,today).page,1);
});

test('off-screen features never advance and resume only on a visible active page',()=>{
  let pending=false;
  const root={dataset:{offscreen:'1'},matches:()=>false,classList:{add(){},remove(){}}};
  const c={document:{hidden:false},heroPaused:false,player:{hidden:true},modal:{open:false},gate:{hidden:true},$:()=>root,
    reduced:()=>false,slides:[1,2],heroTimer:null,clearTimeout(){pending=false},setTimeout(){pending=true}};
  vm.runInNewContext(block('function queueHero()', 'function toggleCarousel('),c);
  c.queueHero();assert.equal(pending,false);
  delete root.dataset.offscreen;c.queueHero();assert.equal(pending,true);
  c.document.hidden=true;c.queueHero();assert.equal(pending,false);
});

test('scrolling by page lands on whole cards and only disables row arrows',()=>{
  const controls=[{},{},{}];
  let movement;
  const el={children:[{offsetLeft:50},{offsetLeft:262}],clientWidth:1140,scrollWidth:2200,scrollLeft:0,
    parentElement:{querySelectorAll:q=>q.includes('rowhead')?controls:[]},querySelector:()=>true,scrollBy:x=>movement=x};
  const c={$:()=>el,user:{reduce:true},getComputedStyle:()=>({paddingLeft:'50px'})};
  vm.runInNewContext(block('function railState(', "window.addEventListener('resize'"),c);
  c.railState(el);assert.equal(controls[0].disabled,true);assert.equal(controls[1].disabled,false);
  c.scrollRail('rail0',1);assert.equal(movement.left,1060);assert.equal(movement.behavior,'instant');
  el.scrollLeft=1060;c.railState(el);assert.equal(controls[1].disabled,true);
  c.scrollRail('rail0',-1);assert.equal(movement.left,-1060);
});

test('Harry Potter leads with the series, orders the films and tolerates partial catalogs',async()=>{
  const {potterTitles}=await import('../features/collection.mjs');
  const track=(x,type)=>({key:type+'-'+x.id,released:x.release_date});
  const film=(id,day)=>({id,title:'Film '+id,release_date:day});
  const series={id:224377,name:'Harry Potter'};
  const films={parts:[film(672,'2002-11-15'),film(671,'2001-11-16'),film(671),{...film(2),adult:true},null]};
  assert.deepEqual(potterTitles(series,films,track).map(x=>x.key),['tv-224377','movie-671','movie-672']);
  assert.equal(potterTitles(series,undefined,track).length,1);
  assert.equal(potterTitles(null,films,track).length,2);
  assert.deepEqual(potterTitles({id:1},null,track),[]);
  const {homeLayout}=await import('../features/model.mjs');
  assert.deepEqual(homeLayout().order.slice(0,4),['kip','chart','new','potter']);
  assert.deepEqual(homeLayout({order:['series','new','comedy']}).order.slice(0,4),['series','new','potter','comedy']);
  assert.deepEqual(homeLayout({hidden:['potter']}).hidden,['potter']);
});
