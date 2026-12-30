const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
function section(begin,end) {
  const at = html.indexOf(begin), stop = html.indexOf(end,at);
  assert.ok(at >= 0 && stop > at,begin);
  return html.slice(at,stop);
}
function fixture(code,globals={}) {
  const c = vm.createContext(globals);
  vm.runInContext(code,c);
  return c;
}

test('finish estimate scales remaining time by playback speed and suppresses unknown durations',()=>{
  const c = fixture(section('function finishMinute(', 'function updateFinish('));
  assert.equal(c.finishMinute(7200,3600,1,120000),62);
  assert.equal(c.finishMinute(7200,3600,2,120000),32);
  assert.equal(c.finishMinute(7200,3600,.5,120000),122);
  for (const args of [[NaN,0,1],[Infinity,0,1],[300,300,1],[300,200,0],[300,NaN,1]])
    assert.equal(c.finishMinute(...args,0),null);
});

test('a precise jump validates the whole time before touching playback or closing the form',()=>{
  const error = {};
  let painted = 0;
  const c = fixture(section('function parseJump(', 'function jumpPanel('),{
    video:{duration:4500,currentTime:20},options:{hidden:false},$:()=>error,clock:String,
    wake(){},player:{focus(){}},paintTimeline(){painted++},
  });
  const jump = (...values)=>c.jumpToTime({querySelectorAll:()=>values.map(value=>({value}))});
  for (const fields of [['','',''],['1','15','01'],['00','60','1'],['0','1','60'],['1','-1',''],['','1.5','5']]) {
    jump(...fields);
    assert.equal(c.video.currentTime,20);
    assert.equal(c.options.hidden,false);
    assert.equal(painted,0);
    assert.match(error.textContent,/valid time/);
  }
  jump('01','02','03');
  assert.equal(c.video.currentTime,3723);
  assert.equal(c.options.hidden,true);
  assert.equal(painted,1);
  assert.equal(c.parseJump(['','00','00'],4500),0);
  assert.equal(c.parseJump(['01','15','00'],4500),4500);
  assert.equal(c.parseJump(['00','00','00'],Infinity),null);
});

function touchFixture() {
  const deltas = [];
  const c = fixture(section('function skip(n,', 'video.onratechange ='),{
    video:{duration:120,currentTime:55,src:'movie',getBoundingClientRect:()=>({left:0,width:400})},
    session:3,seek:{disabled:false},options:{hidden:true},player:{classList:{contains:()=>false}},
    tapToWake:false,videoClickTimer:0,clearTimeout(){},flash(){},
  });
  c.showTapFeedback = (n,delta)=>deltas.push(delta);
  vm.runInContext('touchVideoTap = true;',c);
  const tap = (clientX,timeStamp)=>c.video.onclick({clientX,timeStamp,detail:1});
  return {c,tap,deltas};
}
test('touch repeats seek on the same edge, accumulating actual deltas and clamping to the duration',()=>{
  const {c,tap,deltas} = touchFixture();
  c.video.currentTime = 95;
  tap(360,0);
  assert.equal(c.video.currentTime,95);
  tap(360,110);tap(360,215);tap(360,310);
  assert.equal(c.video.currentTime,120);
  assert.deepEqual(deltas,[10,10,5]);
  tap(20,340);tap(20,500);
  assert.equal(c.video.currentTime,110);
  tap(20,990);
  assert.equal(c.video.currentTime,110);
  assert.equal(c.tapSide(200,400),0);
});
test('touch gestures never carry between episodes, dismissing a menu, and new taps',()=>{
  const {c,tap,deltas} = touchFixture();
  tap(340,0);
  c.session++;
  tap(340,120);
  c.options.hidden = false;
  tap(340,220);
  assert.equal(c.options.hidden,true);
  tap(340,310);
  assert.equal(c.video.currentTime,55);
  assert.deepEqual(deltas,[]);
});
test('touch lock dismisses menus, reveals the unlock button and releases on interrupted playback or Escape',()=>{
  const handlers = {},shield = {hidden:true},unlock = {};
  const addEventListener = (event,fn)=>handlers[event]=fn;
  const c = fixture(section('function setTouchLock(', 'let tapToWake ='),{
    player:{addEventListener,focus(){}},video:{addEventListener},options:{hidden:false},wake(){},
    $:id=>id==='touchShield'?shield:unlock,clearTimeout(){},videoClickTimer:0,icon:()=>'',
  });
  for (const event of ['pause','ended','emptied','error','keydown']) {
    c.setTouchLock(true);
    assert.equal(shield.hidden,false);
    assert.match(unlock.innerHTML,/Unlock controls/);
    assert.equal(c.options.hidden,true);
    handlers[event]({key:'Escape',preventDefault(){}});
    assert.equal(shield.hidden,true);
  }
});
