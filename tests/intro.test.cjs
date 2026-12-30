const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const html=read('index.html');
const css=read('vanta.css').split('/* Matte curtain')[0];
const mark=vm.runInNewContext(html.slice(html.indexOf('const kipPaths ='),html.indexOf('const ib ='))+'\nkipLogo');

test('the Kip play mark and its mirrored cuts retain their proportions throughout the intro',()=>{
  assert.match(mark,/viewBox="0 0 48 48" preserveAspectRatio="xMidYMid meet"/);
  const paths=Array.from(mark.matchAll(/<path d="([^"]+)"/g),m=>m[1]);
  assert.equal(paths.length,3);
  // Horizontal commands carry only x. Mirror all other absolute y coordinates.
  const reflected=paths[1].replace(/([MLQH])([\d. ]+)/g,(_,cmd,pair)=>
    cmd+pair.split(' ').map((v,i)=>i%2?Number((48-v).toFixed(3)):v).join(' '));
  assert.equal(reflected,paths[2]);
  assert.match(css,/\.signature\s*\{[^}]*aspect-ratio:1/);
  assert.doesNotMatch(css,/scale[XY]\(|scale\([^)]*,|url\(/);
});

test('startup skip and timer collisions dismiss exactly once, including first profile creation',()=>{
  for (const key of ['Enter',' ']) {
    let elapsed, hotkey, duration, edits=0, removed=0;
    const el={setAttribute(){},remove(){removed++}},gate={};
    const ctx=vm.createContext({
      state:{profiles:[]},gate,user:null,kipLogo:mark,reduced:()=>false,
      window:{addEventListener(_,cb){hotkey=cb},removeEventListener(){hotkey=null}},
      document:{createElement:()=>el,body:{append(){}}},
      editProfile(n){assert.equal(n,-1);edits++},
      setTimeout(cb,ms){elapsed=cb;duration=ms},clearTimeout(){},
    });
    vm.runInContext(html.slice(html.indexOf('function startup()'),html.indexOf('startup();'))+'\nstartup();',ctx);
    const end=css.match(/animation:identOut (\d+)ms (\d+)ms/);
    assert.equal(duration,Number(end[1])+Number(end[2]));
    assert.equal(gate.inert,true);
    hotkey({key:'ArrowRight'});assert.equal(edits,0);
    hotkey({key,preventDefault(){},stopPropagation(){}});
    el.onclick();elapsed();
    assert.equal(gate.inert,false);assert.equal(edits,1);assert.equal(removed,1);assert.equal(hotkey,null);
  }
});
