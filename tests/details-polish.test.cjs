const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '../index.html'), 'utf8');
function section(start,end) {
  const i=html.indexOf(start), j=html.indexOf(end,i+1);
  assert.ok(i>=0 && j>i);
  return html.slice(i,j);
}
function setup() {
  const el={}, ctx=vm.createContext({
    $:id=>el[id], el, icon:()=>'', img:()=>'', esc:v=>String(v).replaceAll('<','&lt;'), clock:String,
    user:{history:[]},window:{addEventListener(){}},
    modal:{scrollTop:450,getBoundingClientRect:()=>({top:50}),querySelector:()=>({offsetHeight:50})},
  });
  vm.runInContext(section('function fitStory()', 'async function castTitles(')+section('let epVersion = 0;', '// Profile gate'),ctx);
  return ctx;
}
const key='tv-9';
const ep=(number,length=42,released=true)=>({number,code:'1x'+number,length,released,name:'Title '+number,airDate:released?'2024-08-01':null});

test('season estimate excludes unreleased and completed episodes, uses actual progress and withholds missing durations',()=>{
  const c=setup();
  const episodes=[ep(1),ep(2),ep(3),ep(4),ep(5,75,false)];
  c.user.episodeWatched={[key]:{'1x1':true}};
  c.user.episodeProgress={[key]:{'1x2':{time:196,total:200},'1x3':{time:1200,total:2701}}};
  const {finished,remaining,firstOpen}=c.seasonProgress(key,episodes.slice(0,4));
  assert.equal(finished,2);
  assert.equal(remaining,68);
  assert.equal(firstOpen.code,'1x3');
  const view=c.seasonMarkup({key},episodes,false);
  assert.match(view,/4 of 5 episodes released · 2 watched · 1h 8m left/);
  assert.match(view,/Jump to E3/);
  assert.match(view,/In progress/);
  assert.doesNotMatch(view,/Title 5|1x5/);
  assert.equal(c.seasonProgress(key,[ep(6,null)]).remaining,null);
  assert.doesNotMatch(c.seasonMarkup({key},[ep(6,null)],false),/left|NaN|Jump to|In progress/);
  assert.equal(c.formatRuntime(60),'1h');
  assert.equal(c.formatRuntime(42),'42m');
  c.user.history=[{key,episode:'1x4',time:100,total:1200}];
  assert.match(c.seasonMarkup({key},episodes,false),/Jump to E4/);
  c.user.history=[{key,episode:'1x5',queued:true}];
  assert.match(c.seasonMarkup({key},episodes,false),/Jump to E3/);
});

test('a release alert focuses the chosen episode or its schedule without starting playback',async()=>{
  for (const released of [true,false]) {
    const c=setup();
    const schedule={open:false};
    let scrolled=false,selector;
    c.el.episodes={dataset:{},closest:()=>null,querySelector:s=>{
      if(s==='.schedule') return schedule;
      selector=s;return {scrollIntoView(){scrolled=true}};
    }};
    c.library=new Map([[key,{key,id:9}]]);
    c.modal.open=true;c.reduced=()=>true;c.updateSeriesAction=()=>{};
    c.api=async()=>({episodes:[{episode_number:7,air_date:released?'2023-01-01':'2099-01-01'}]});
    await c.episodes(key,1,false,'1x7');
    assert.equal(scrolled,true);
    assert.equal(selector,released?'[data-code="1x7"]':'.premiere');
    assert.equal(schedule.open,!released);
  }
});

test('in-progress filter combines with episode search, and jumping restores the list and focuses one result',()=>{
  const c=setup();
  const input={value:'2'}, mode={value:'started'}, empty={};
  const tiles=[1,2,3,4].map(number=>({
    dataset:{code:'1x'+number,watched:String(number===1)},
    querySelector:s=>s==='strong'?{textContent:'Title '+number}:number<4,
    focus(){this.focused=true},scrollIntoView({behavior}){this.scroll=behavior},
  }));
  const rows={children:tiles,classList:{contains:()=>false}};
  const el={querySelector:s=>({'.epRows':rows,'input':input,'select':mode,'.noEpisodes':empty,'[data-code="1x3"]':tiles[2]})[s]};
  c.filterSeason(el);
  assert.deepEqual(tiles.map(t=>t.hidden),[true,false,true,true]);
  input.value='';c.filterSeason(el);
  assert.deepEqual(tiles.map(t=>t.hidden),[true,false,false,true]);
  input.value='4'; c.filterSeason(el);assert.equal(empty.hidden,false);
  c.reduced=()=>true;
  c.resetEpisodes(el,'1x3');
  assert.equal(mode.value,'all');assert.equal(input.value,'');assert.equal(empty.hidden,true);
  assert.ok(tiles.every(t=>!t.hidden));assert.equal(tiles[2].focused,true);assert.equal(tiles[2].scroll,'instant');
});

test('keyboard tabs wrap, update the visible panel and reset deeply scrolled content to its section heading',()=>{
  const c=setup();
  const html=c.detailSections([['Episodes','one'],['Cast','two']]);
  assert.match(html,/role="tablist"/);assert.match(html,/aria-controls="titlePanel0" aria-selected="true" tabindex="0"/);
  assert.match(html,/role="tabpanel" id="titlePanel1" aria-labelledby="titleTab1" hidden/);
  assert.equal(c.detailSections([['Details','only']]),'only');
  const list={parentElement:{getBoundingClientRect:()=>({top:-150})}};
  list.children=[0,1].map(n=>{
    c.el[n]={};
    return {getAttribute:()=>n,setAttribute(k,v){this[k]=v},parentElement:list,focus(){this.focused=true}};
  });
  const press=(key,i)=>c.stepDetail({key,currentTarget:list,target:list.children[i],preventDefault(){}});
  press('ArrowLeft',0);
  assert.equal(c.modal.scrollTop,200);
  assert.equal(c.el[0].hidden,true); assert.equal(c.el[1].hidden,false);
  assert.equal(list.children[1]['aria-selected'],'true');assert.equal(list.children[1].tabIndex,0);assert.equal(list.children[1].focused,true);
  press('ArrowRight',1);assert.equal(c.el[0].hidden,false);
  press('End',0);assert.equal(c.el[1].hidden,false);
  press('Home',1);assert.equal(c.el[0].hidden,false);
});

test('synopsis only expands on demand and facts render escaped names and human-readable dates',()=>{
  const c=setup();
  c.el.overview={clientHeight:75,scrollHeight:120,classList:{toggle(){}}};
  const btn=c.el.expandStory={getAttribute(k){return this[k]},setAttribute(k,v){this[k]=v}};
  c.fitStory();assert.equal(btn.hidden,false);
  c.toggleStory(btn);assert.equal(btn['aria-expanded'],'true');assert.equal(btn.textContent,'Show less');
  c.el.overview.clientHeight=120;c.toggleStory(btn);assert.equal(btn.hidden,true);
  const facts=c.titleFacts({type:'movie',title:'Story'},{genres:[{name:'Drama'}],credits:{crew:[{job:'Director',name:'<script>'}]},release_date:'2026-12-28',original_title:'Story'});
  assert.match(facts,/Drama/); assert.match(facts,/&lt;script>/); assert.match(facts,/December 28, 2026/);
  assert.doesNotMatch(facts,/<script>|Original title|undefined/);
});

test('nested title navigation restores its parent tab and delayed title artwork is guarded',()=>{
  const details=section('async function details(', 'function fitStory()');
  assert.match(details,/history\.replaceState\(\{\.\.\.history\.state,titleKey:previous,tab\}/);
  assert.match(details,/Back to previous title.*history\.back\(\)/);
  assert.match(details,/if \(tab\) switchDetail\(tab\)/);
  assert.match(details,/if \(id!==detailId \|\| !modal.open \|\| !titleLogos\.has\(k\)\) return/);
  assert.match(details,/selectedEpisode \|\| prior\?\.episode/);
});
