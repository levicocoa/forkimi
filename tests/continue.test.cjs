const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const source=html.slice(html.indexOf('function resumeCard('),html.indexOf('function seriesFrame('));
const show={key:'tv-1',title:'A & B',episode:'1x3',time:83,total:900};
const movie={key:'movie-2',title:'Movie',time:125,total:400};
function profile(){
  return {history:[show,movie],list:[movie,show],episodeProgress:{'tv-1':{'1x2':{time:999},'1x3':{time:83}}}};
}
function fixture(){
  const c=vm.createContext({user:profile(),saves:0,opened:0,refreshes:0,
    save(){c.saves++;return true},refreshWatching(){c.refreshes++},details(){c.opened++},
    icon:x=>x,img:()=>'',esc:text=>text.replaceAll('&','&amp;'),library:new Map(),watchLabel:()=>'',
    main:{append(el){c.notice=el;el.isConnected=true},querySelector(){return null}},
    document:{createElement(){return {button:{matches:()=>false},label:{},remove(){this.isConnected=false},
      querySelector(selector){return selector==='button'?this.button:this.label}}}},
    CSS:{escape:x=>x},motion(){},setTimeout(fn){c.expire=fn},clearTimeout(){},
  });
  vm.runInContext(source,c);
  c.remove=key=>c.forgetProgress(key,{matches:()=>false});
  return c;
}

test('home and My List share an accessible remove button separate from play and details',()=>{
  const c=fixture(), card=c.resumeCard(show);
  assert.match(card,/class="resumePlay"[^>]*onclick="start\('tv-1'\)"/);
  assert.match(card,/class="resumeInfo"[^>]*onclick="details\('tv-1'\)"/);
  assert.match(card,/class="resumeRemove" aria-label="Remove A &amp; B from Continue Watching"[^>]*onclick="forgetProgress\('tv-1',this\)"/);
  assert.match(html,/if \(progress\) return xs\.map\(resumeCard\)/);
  assert.match(html,/cards\(matches,history\)/);
});
test('Undo restores original order and exact progress for consecutive removals including an empty rail',()=>{
  const c=fixture();
  c.remove(show.key);
  assert.deepEqual(c.user.history,[movie]);
  assert.deepEqual(c.user.episodeProgress[show.key],{'1x2':{time:999}});
  assert.deepEqual(c.user.list,[movie,show]);
  assert.equal(c.opened,0);
  c.remove(movie.key);
  assert.deepEqual(c.user.history,[]);
  assert.equal(c.notice.label.textContent,'Removed 2 titles');
  c.notice.button.onclick();
  assert.deepEqual(c.user,profile());
  assert.equal(c.saves,3);
  assert.equal(c.refreshes,3);
});
test('stale, expired or detached offers cannot restore progress into another profile or overwrite playback',()=>{
  const c=fixture(), owner=c.user;
  c.remove(movie.key);
  c.user={history:[]};
  c.notice.button.onclick();
  assert.deepEqual(c.user.history,[]);
  assert.deepEqual(owner.history,[show]);
  c.user=owner;
  c.remove(show.key);
  c.expire();
  c.notice.button.onclick();
  assert.deepEqual(owner.history,[]);
  c.user=profile();
  c.remove(show.key);
  const newer={...show,time:309};
  c.user.history.unshift(newer);
  c.notice.button.onclick();
  assert.deepEqual(c.user.history,[newer,movie]);
});
test('failed saves roll back removal, while the existing details action reopens the title',()=>{
  const c=fixture();
  c.save=()=>false;
  c.remove(show.key);
  assert.deepEqual(c.user,profile());
  assert.equal(c.notice,undefined);
  c.save=()=>true;
  c.forgetProgress(movie.key);
  assert.equal(c.opened,1);
  assert.deepEqual(c.user.history,[show]);
  assert.equal(c.notice,undefined);
});
