const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '../index.html'), 'utf8');
function run(start, end, mocks = {}) {
  const a = html.indexOf(start), b = html.indexOf(end,a + start.length);
  assert.ok(a >= 0 && b > a, start);
  const c = vm.createContext(mocks);
  vm.runInContext(html.slice(a,b), c);
  return c;
}

test('intro can be skipped, times out, and honors both motion settings', () => {
  for (const mode of ['reduce','disabled','click','Escape','timer']) {
    let entered = 0, timer, key;
    const el = {setAttribute(){},remove(){}};
    const c = run('function startup()', 'startup();', {
      state:{profiles:[{}]},gate:{},user:{intro:mode !== 'disabled'},vantaLogo:'',
      reduced:()=>mode === 'reduce', profiles(){ entered++; },
      window:{addEventListener(_,fn){key=fn}, removeEventListener(){key=null}},
      document:{createElement:()=>el,body:{append(){}}},
      setTimeout(fn,ms){assert.ok(ms <= 2000); timer=fn},clearTimeout(){timer=null}
    });
    c.startup();
    if (mode==='click') el.onclick();
    if (mode==='Escape') key({key:mode,preventDefault(){},stopPropagation(){}});
    if (mode==='timer') timer();
    assert.equal(entered,1);
    assert.ok(!c.gate.inert && !timer && !key);
  }
});

test('movie picker applies time, genre and rating limits, excluding watched titles and repeats', () => {
  const c = run('function nightFilters(', 'function movieNight(');
  const p = c.nightFilters(35,90,7,'2026-01-05');
  assert.equal(p['primary_release_date.lte'],'2026-01-05');
  assert.equal(p['with_runtime.lte'],90);
  assert.equal(p['vote_average.gte'],7);
  assert.equal(p.with_genres,35);
  assert.ok(!('with_runtime.lte' in c.nightFilters(0,0,0,'2026-01-05')));
  const choices = [1,2,3].map(key=>({key,poster:true}));
  const seen = new Set([2]);
  assert.equal(c.freshPick(choices,seen,[choices[0]]).key,3);
  seen.add(3);
  assert.equal(c.freshPick(choices,seen,[choices[0]]),undefined);
});

test('quick save keeps the same button and updates all copies of a title', () => {
  const buttons = [{},{}].map(()=>({setAttribute(k,v){this[k]=v}}));
  const c = run('const saved =', 'function playButton(', {user:{list:[]}, library:new Map([['a',{key:'a'}]]),
    document:{querySelectorAll:()=>buttons}, route:'home',modal:{open:false}, icon:x=>x, notify(){},save(){},motion(){}});
  c.toggleList('a');
  assert.equal(c.user.list.length,1);
  assert.ok(buttons.every(x=>x['aria-pressed'] && x.innerHTML==='check'));
  c.toggleList('a');
  assert.equal(c.user.list.length,0);
  assert.ok(buttons.every(x=>!x['aria-pressed'] && x.innerHTML==='plus'));
});

test('carousel only advances while visible, unpaused and outside the player', () => {
  let callback;
  const root={matches:()=>false,classList:{add(){},remove(){}}};
  const c=run('function queueHero()', 'function toggleCarousel(',{document:{hidden:false},heroPaused:false,
    player:{hidden:true},modal:{open:false},gate:{hidden:true},$:()=>root,reduced:()=>false,slides:[1,2],
    heroTimer:null,clearTimeout(){callback=null},setTimeout(fn){callback=fn}});
  c.queueHero(); assert.ok(callback);
  c.player.hidden=false; c.queueHero(); assert.ok(!callback);
  c.player.hidden=true; c.heroPaused=true; c.queueHero(); assert.ok(!callback);
  c.heroPaused=false; c.modal.open=true; c.queueHero(); assert.ok(!callback);
});

test('expanding and collapsing a row toggles layout and accessible state', () => {
  let open=false;
  const c = run('function expandRow(', 'function row(', {$:()=>({parentElement:{classList:{toggle:()=>open=!open}}}),railState(){},motion(){}});
  const button={setAttribute(k,v){this[k]=v}};
  c.expandRow('rail0',button); assert.equal(button['aria-expanded'],true);
  c.expandRow('rail0',button); assert.equal(button['aria-expanded'],false);
});
