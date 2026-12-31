const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const html = require('node:fs').readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');

// Exercise the same local wall clock, player actions and timers as the browser.
function playerClock(nativeOnly = false) {
  const section=(start,end)=>{
    const a=html.indexOf(start), b=html.indexOf(end,a+start.length);
    assert.ok(a>=0 && b>a,start);
    return html.slice(a,b);
  };
  let now = new Date(2026,5,1,21,59,59,950), pending;
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
  }
  const events=[], notices=[];
  const c=vm.createContext({
    user:{autoNight:true,smartMode:'balanced'},player:{hidden:false},
    document:Object.assign(new EventTarget(),{getElementById(){}}), window:new EventTarget(),
    video:{canPlayType:()=>nativeOnly?'probably':''},$:()=>null,save(){},playerOptions(){},
    Date:Clock,setTimeout(run,delay){ pending={run,delay}; },clearTimeout(){ pending=null; },
    notify:text=>notices.push(text),
    attachCinemaAudio(){
      events.push('attached');
      return {setMode:mode=>events.push(mode),setMix(){},setPreset(){},unlock:()=>events.push('unlock')};
    },
  });
  vm.runInContext([
    section('const soundModes=', 'function nightSwitch('),
    section('function soundMix()', 'function setVideoFit('),
    section('let audio, nativeNotice=', '</script>'),
  ].join('\n'),c);
  return {c, events, notices, timer:()=>pending, at(hour){now=new Date(2026,5,2,hour);}};
}

test('Auto Night uses local 22:00 through 06:59, leaving daytime preferences intact',()=>{
  const {c,events,timer,at}=playerClock();
  assert.deepEqual(events,['attached','balanced']);
  assert.equal(timer().delay,150);
  at(22); timer().run();
  assert.equal(events.at(-1),'night');
  assert.equal(timer().delay,9*3600000+100);
  c.selectSound('night');
  assert.equal(c.user.smartMode,'balanced');
  at(6); timer().run();
  assert.equal(events.at(-1),'night');
  at(7); timer().run();
  assert.equal(events.at(-1),'balanced');
  assert.equal(timer().delay,15*3600000+100);
  c.user.smartMode='night';
  c.selectSound('dialogue');
  assert.equal(c.user.autoNight,true,'daytime changes keep the schedule');
  at(23); c.selectSound('original');
  assert.equal(c.user.autoNight,false,'manual override at night takes precedence');
  assert.equal(events.at(-1),'original');
  assert.equal(timer(),null);
  c.selectSound('auto');
  assert.equal(events.at(-1),'night');
});

test('foreground and page restore resync sound, exit cancels timers and a new profile gets its own mode',()=>{
  const {c,events,timer,at}=playerClock();
  c.document.hidden=true;
  at(23); c.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(events.at(-1),'balanced');
  c.document.hidden=false;
  c.document.dispatchEvent(new Event('visibilitychange'));
  assert.deepEqual(events.slice(-2),['night','unlock']);
  at(8); c.window.dispatchEvent(new Event('pageshow'));
  assert.deepEqual(events.slice(-2),['balanced','unlock']);
  c.player.hidden=true; c.syncCinemaAudio();
  assert.equal(events.at(-1),'original');
  assert.equal(timer(),null);
  c.user={smartMode:'dialogue'}; c.player.hidden=false;
  at(23); c.syncCinemaAudio();
  assert.equal(events.at(-1),'dialogue');
  assert.equal(timer(),null);
  assert.equal(c.activeSound({}), 'original');
});

test('native-only HLS never takes over the element, even after changing modes and enabling reverb',()=>{
  const {c,events,notices}=playerClock(true);
  c.user.cinemaAudio=true;
  c.selectSound('night');
  c.syncCinemaAudio();
  assert.deepEqual(events,[]);
  assert.equal(notices.length,1);
});

test('profile backups accept only known smart modes and boolean switches',async()=>{
  const {makeBackup,readBackup}=await import('../features/model.mjs');
  for (const smartMode of ['original','dialogue','balanced','night']) {
    const prefs={smartMode,autoNight:true,cinemaAudio:false,cinemaMix:.6};
    const restored=readBackup(makeBackup({name:'Sam',...prefs}));
    for(const [key,value] of Object.entries(prefs)) assert.equal(restored[key],value);
  }
  const bad={smartMode:'constructor',autoNight:1,cinemaAudio:'true',cinemaMix:30};
  const restored=readBackup({format:'kip-profile',version:1,profile:{name:'Sam',...bad}});
  for(const key of Object.keys(bad)) assert.ok(!(key in restored));
});
