const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const html = readFileSync(join(__dirname, '../index.html'), 'utf8');

function block(start, end) {
  const from = html.indexOf(start), to = html.indexOf(end,from+1);
  assert.ok(from>0 && to>from,start);
  return html.slice(from,to);
}

function setup(extra={}) {
  const nodes = {
    layoutButton:{setAttribute(k,v){this[k]=v;}}, resultGenre:{value:'28'},
    hideSeen:{getAttribute:()=> 'true'}, recentSlot:{}, query:{focus(){}},
    results:{setAttribute(){},classList:{remove(){}},querySelector:()=>null},
    resultCount:{}, resultTitle:{}, searchMessage:{replaceChildren(){}}, moreResults:{}
  };
  const c=vm.createContext({user:{},sortBy:0,minScore:0,era:0,resultType:'all',
    $:id=>nodes[id],save(){},motion(){},applyResults(){},notify(){},esc:x=>String(x).replaceAll('<','&lt;'),
    icon:()=>'',skeleton:()=>'',...extra});
  vm.runInContext([
    block('function arrange(', 'async function discover('),
    block('function filterResults(', 'function narrowLibrary('),
    block('function moveSavedFirst(', 'function applyResults('),
    block('function recentQueries(', 'function runQuery('),
    block('let queryVersion =', 'function mergeResults(')
  ].join('\n'),c);
  return {c,nodes};
}

test('search suggestions prefer a matching person and avoid unrelated names on title searches',()=>{
  const {c}=setup();
  const person=(id,name)=>({id,name,media_type:'person'});
  const people=[person(1,'Zoë Doe'),person(2,'Zoe Doe'),person(3,'Someone else'),{...person(4,'Zoe'),adult:true}];
  assert.deepEqual(c.matchingPeople(people,'zoe').map(x=>x.id),[1]);
  assert.equal(c.matchingPeople([{title:'Dune',media_type:'movie'},person(7,'Abby Dune')],'dune').length,0);
});

test('person filmographies rank films and TV credits, excluding guest noise, duplicate roles and adult titles',()=>{
  const {c}=setup();
  const film={media_type:'movie',id:1,title:'A',popularity:20};
  const series={media_type:'tv',id:1,name:'B',popularity:30};
  const data={cast:[film,series,{...film,id:2,character:'Self - Presenter'},
    {...series,id:2,genre_ids:[10764]},{...film,id:3,adult:true}],
    crew:[{...film,job:'Director'},{...film,id:5,job:'Director',title:'C'},
      {...film,id:6,job:'Screenplay',title:'D'},{...film,id:7,job:'Producer'}]};
  assert.deepEqual(Array.from(c.personTitles(data),x=>x.title||x.name),['B','A','C','D']);
});

test('a stale credits response cannot replace a later search or selection',async()=>{
  let respond;
  const rendered=[];
  const {c}=setup({api:()=>new Promise(resolve=>{respond=resolve;}), track:x=>x, renderSearch:items=>rendered.push(items),resultItems:['Movie']});
  const first=c.showCredits({id:1,name:'Person A'}), oldResponse=respond;
  const second=c.showCredits({id:2,name:'Person B'});
  respond({cast:[{id:10,media_type:'movie',title:'Film B'}]});
  await second;
  oldResponse({cast:[{id:11,media_type:'movie',title:'Film A'}]});
  await first;
  assert.equal(rendered.length,1);
  assert.equal(rendered[0][0].id,10);
});

test('cast aliases stay out of markup and are revealed only for the chosen performer',()=>{
  const cast=[{id:1,name:'First',character:'Secret / Other <alias>'},{id:2,name:'Second',character:'Twist'}];
  const members=cast.map(()=>{
    const button={getAttribute(k){return this[k]},setAttribute(k,v){this[k]=v}};
    return {button,label:{textContent:''},scrollIntoView(){},querySelector(k){return k==='small'?this.label:button}};
  });
  const c=vm.createContext({esc:String,reduced:()=>true,modal:{querySelectorAll:()=>members}});
  vm.runInContext(block('function castGrid(', 'function detailSections('),c);
  const grid=c.castGrid(cast);
  assert.doesNotMatch(grid,/Secret|alias|Twist/);
  assert.match(grid,/More with First/);
  c.bindCastRoles(cast);
  assert.equal(members[0].label.textContent,'');
  members[0].button.onclick();
  assert.equal(members[0].label.textContent,cast[0].character);
  assert.equal(members[1].label.textContent,'');
  members[0].button.onclick();
  assert.equal(members[0].label.textContent,'');
});

test('typing retires old results immediately and ignores queued work from a prior query or detached field',()=>{
  const calls=[],pending=[];
  const {c,nodes}=setup({route:'search',searchTimer:0,clearTimeout(){},setTimeout:fn=>pending.push(fn),search:q=>calls.push(q)});
  nodes.searchPeople={replaceChildren(){}};
  nodes.searchStart={};nodes.clearSearch={};
  nodes.results.setAttribute=(k,v)=>{nodes.results[k]=v};
  nodes.results.getAttribute=k=>nodes.results[k];
  nodes.results.innerHTML='old title';
  for(const value of ['One','Two']) {
    nodes.query.value=value;
    c.queueSearch({target:nodes.query});
  }
  assert.equal(nodes.results.innerHTML,'');
  assert.equal(nodes.results['aria-busy'],'true');
  pending.forEach(fn=>fn());
  assert.deepEqual(calls,['Two']);
  c.queueSearch({target:nodes.query});
  nodes.query={value:'Another page'};
  pending.at(-1)();
  assert.deepEqual(calls,['Two']);
});

test('filters combine TV genre mapping, watched history and rating without mutating results',()=>{
  const {c,nodes}=setup({minScore:7,user:{watched:[{key:'a'}]}});
  const items=[['movie','a',28,7],['tv','b',10759,8],['movie','c',28,6],['movie','d',18,9]]
    .map(([type,key,g,rating])=>({type,key,genres:[g],rating}));
  assert.deepEqual(c.refinedResults(items).map(x=>x.key),['b']);
  nodes.resultGenre.value='0';
  assert.deepEqual(c.refinedResults(items).map(x=>x.key),['b','d']);
  assert.equal(items.length,4);
});

test('saved list ordering and list layout are isolated per profile and respect explicit sorting',()=>{
  let writes=0;
  const profile={list:['a','b','c'].map(key=>({key}))};
  const {c}=setup({user:profile,save(){writes++;}});
  c.moveSavedFirst('b');
  c.moveSavedFirst('missing');
  c.sortBy=1;
  c.moveSavedFirst('c');
  assert.equal(writes,1);
  assert.deepEqual(profile.list.map(x=>x.key),['b','a','c']);
  c.toggleListLayout();
  const layout=()=>/id="layoutButton" aria-pressed="true"/.test(c.resultTools());
  assert.ok(layout());
  c.user={};
  assert.ok(!layout());
  c.user=profile;
  assert.ok(layout());
});

test('recent searches escape user text and allow a single removal, respecting search privacy',()=>{
  const {c}=setup({user:{recentSearches:['Dune','<test>','Dark']}});
  assert.ok(!c.recentQueries().includes('<test>'));
  c.removeQuery(1);
  assert.deepEqual(c.user.recentSearches,['Dune','Dark']);
  c.user.saveSearches=false;
  c.removeQuery(0);
  assert.deepEqual(c.user.recentSearches,['Dune','Dark']);
});

test('storage failures roll back search history and Saved changes',()=>{
  const user={list:[{key:'a'},{key:'b'}],recentSearches:['One','Two']};
  const {c}=setup({user,save:()=>false});
  c.moveSavedFirst('b');
  c.removeQuery(0);
  assert.deepEqual(user.list.map(x=>x.key),['a','b']);
  assert.deepEqual(user.recentSearches,['One','Two']);
});

test('arrow navigation follows responsive grid columns and returns to the search field',()=>{
  let focused=null;
  const target=label=>({focus(){focused=label;},scrollIntoView(){}});
  const rows=[0,1,2,3].map(target);
  const {c,nodes}=setup({getComputedStyle:()=>({gridTemplateColumns:'140px 140px'})});
  nodes.query=target('query');
  nodes.results.getAttribute=()=> 'false';
  nodes.results.querySelectorAll=()=>rows;
  const nav=(target,key)=>c.navigateResults({target,key,preventDefault(){}});
  nav(nodes.query,'ArrowDown');assert.equal(focused,0);
  nav(rows[0],'ArrowDown');assert.equal(focused,2);
  nav(rows[2],'ArrowRight');assert.equal(focused,3);
  nav(rows[3],'ArrowUp');assert.equal(focused,1);
  nav(rows[1],'ArrowUp');assert.equal(focused,'query');
  nav(nodes.query,'ArrowLeft');assert.equal(focused,'query');
});
