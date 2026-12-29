const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name));
const html=read('index.html').toString();
const block=(a,b)=>html.slice(html.indexOf(a),html.indexOf(b,html.indexOf(a)));

test('Home Screen metadata uses same-origin launch and correctly sized PNG icons',()=>{
  const manifest=JSON.parse(read('public/manifest.webmanifest'));
  assert.equal(manifest.start_url,'/');assert.equal(manifest.display,'standalone');
  assert.match(html,/rel="manifest" href="\/manifest.webmanifest"/);
  assert.match(html,/apple-touch-icon.*kip-180.png/);
  for(const {src,sizes} of [...manifest.icons,{src:'/kip-180.png',sizes:'180x180'}]){
    const file=read('public'+src);
    assert.equal(file.toString('ascii',1,4),'PNG');
    assert.equal(file.readUInt32BE(16)+'x'+file.readUInt32BE(20),sizes);
  }
});

test('standalone detection accepts iOS and display mode while leaving regular browser tabs alone',()=>{
  for(const [ios,mode] of [[true,false],[false,true],[false,false]]){
    let flag;
    vm.runInNewContext(block('const installedApp','const bundledDesktop'),{navigator:{standalone:ios},matchMedia:()=>({matches:mode}),document:{documentElement:{classList:{toggle:(k,v)=>flag=v}}}});
    assert.equal(flag,ios||mode);
  }
  const css=read('mobile.css').toString();
  for(const side of ['left','right','top','bottom']) assert.ok(css.includes('safe-area-inset-'+side));
  assert.match(css,/#gate:not.*#player:not.*#dock.*display:none/);
});

test('dock restores search and scroll per profile and lets the current tab scroll to top',()=>{
  let view,top;
  const profile={};
  const c=vm.createContext({user:profile,icon:()=>'',route:'search',shelf:'list',resultType:'tv',sortBy:1,minScore:0,era:0,
    window:{scrollY:501,scrollTo:x=>top=x.top},menu:{},reduced:()=>true,main:{querySelectorAll:()=>[]},
    $:()=>({value:'Harry'}),go:(id,next)=>{view=next;c.route=id}});
  vm.runInContext(block('function appTabs(', 'function header('),c);
  assert.equal(c.appTabs('movie').match(/aria-current="page"/g).length,1);
  c.selectTab('home');c.selectTab('search');assert.equal(view.query,'Harry');assert.equal(view.scroll,501);
  c.selectTab('home');c.selectTab('home');assert.equal(top,0);
  c.user={};c.selectTab('search');assert.equal(view,undefined);
  c.user.saveSearches=false;c.selectTab('home');c.selectTab('search');assert.equal(view.query,'');
});

test('discovery sort waits for Apply so rating and decade choices are kept',()=>{
  assert.ok(html.includes('<select id="discoverSort">'));
  assert.match(html,/refine\(.*discoverSort.*rating.*decade.*Apply/);
});

test('phone browser navigation follows viewport changes without sharing the compact-dialog class',()=>{
  const states=[];let change;const viewport={matches:true,addEventListener:(name,fn)=>{assert.equal(name,'change');change=fn}};
  vm.runInNewContext(block('const compactViewport','let STREAM_API'),{matchMedia:query=>{assert.equal(query,'(max-width: 960px)');return viewport},document:{documentElement:{classList:{toggle:(name,on)=>states.push([name,on])}}}});
  assert.deepEqual(states,[['mobile-layout',true]]);viewport.matches=false;change();
  assert.deepEqual(states[1],['mobile-layout',false]);
  assert.ok(block('function header(', 'function dropdown(').includes("$('dock').innerHTML=appTabs(route)"));
  assert.ok(!block('function header(', 'function dropdown(').includes('if (installedApp)'));
  const css=read('mobile.css').toString();assert.ok(css.includes(':is(.installed,.mobile-layout)'));assert.ok(!css.includes('.compact'));
  assert.ok(html.includes('class="mobilePick" onclick="movieNight()"'));
});
