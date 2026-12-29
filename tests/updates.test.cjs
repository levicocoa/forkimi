const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const model=()=>import('../features/updates.mjs');
const esc=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

test('consumer updates are dated, newest first, and describe shipped features',async()=>{
  const {UPDATES}=await model();
  assert.ok(UPDATES.length>=2);
  const ids=new Set();
  for(const [i,entry] of UPDATES.entries()) {
    assert.match(entry.id,/^\d{4}-\d{2}-\d{2}-[a-z0-9-]+$/);assert.ok(!ids.has(entry.id));ids.add(entry.id);
    assert.match(entry.date,/^\d{4}-\d{2}-\d{2}$/);assert.ok(entry.date<='2026-12-29');
    if(i) assert.ok(UPDATES[i-1].date>=entry.date);
    assert.ok(entry.title.length);assert.ok(entry.sections.length);
    for(const section of entry.sections) {assert.ok(section.title);assert.ok(section.items.every(x=>typeof x==='string' && x.length>20))}
  }
  const copy=JSON.stringify(UPDATES);
  assert.doesNotMatch(copy,/watch parties|automatic device sync|API keys|GitHub|deployments/i);
  assert.match(copy,/Release calendar/);assert.match(copy,/Undo/);assert.match(copy,/subtitles/);
});

test('updates render accessible headings and dates, with one Latest marker and escaped content',async()=>{
  const {UPDATES,renderUpdates}=await model();
  const first=UPDATES[0],prior=first.title;
  try {
    first.title='<img src=x onerror=alert(1)>';
    const view=renderUpdates(esc);
    assert.ok(view.includes('&lt;img'));assert.ok(!view.includes('<img src=x'));
    assert.equal((view.match(/class="updateLatest"/g)||[]).length,1);
    assert.equal((view.match(/<article /g)||[]).length,UPDATES.length);
    assert.ok(view.includes('<time datetime="2026-12-29">December 29, 2026</time>'));
    assert.match(view,/aria-labelledby="update-/);assert.match(view,/<h1>What’s new<\/h1>/);
  } finally {first.title=prior}
});

test('opening updates marks only the active profile as read and never opens automatically',async()=>{
  const {installUpdates,UPDATES}=await model();
  let profile={name:'A'},saves=0,shows=0;
  const other={name:'B'},classes=[],attributes=[];
  const updates=installUpdates({profile:()=>profile,save:()=>saves++,esc,show:()=>shows++,modal:{classList:{add:x=>classes.push(x)},setAttribute:(...x)=>attributes.push(x)}});
  assert.equal(shows,0);assert.match(updates.badge(),/New/);
  updates.open();assert.equal(profile.lastUpdateSeen,UPDATES[0].id);assert.equal(updates.badge(),'');assert.equal(shows,1);assert.equal(saves,1);
  updates.open();assert.equal(saves,1);
  profile=other;assert.match(updates.badge(),/New/);assert.equal(other.lastUpdateSeen,undefined);
  assert.ok(classes.includes('updatesPanel'));assert.ok(attributes.some(([key])=>key==='aria-label'));
});

test('update log read state survives validated profile backups',async()=>{
  const {makeBackup,readBackup}=await import('../features/model.mjs');
  const out=readBackup(makeBackup({name:'A',lastUpdateSeen:'2026-12-29-releases'}));
  assert.equal(out.lastUpdateSeen,'2026-12-29-releases');
  assert.equal(readBackup({format:'kip-profile',version:1,profile:{name:'A',lastUpdateSeen:'<script>'}}).lastUpdateSeen,undefined);
});

test('calendar is available in Browse and notifications, and updates are reachable from the profile and footer',()=>{
  const personal=fs.readFileSync(path.join(__dirname,'../features/personal.mjs'),'utf8');
  assert.ok(html.includes('class="discoverShortcuts"'));assert.ok(html.includes('onclick="kipFeatures.calendar()"'));
  assert.ok(personal.includes('class="calendarLink"'));
  const footer=html.slice(html.indexOf('<footer>'),html.indexOf('</footer>'));
  assert.ok(footer.includes('kipUpdates.open()'));
  const dropdown=html.slice(html.indexOf('function dropdown('),html.indexOf("document.addEventListener('click'"));
  assert.ok(dropdown.includes('kipUpdates.open()'));assert.ok(dropdown.includes('kipUpdates?.badge()'));
  assert.ok(!personal.includes('class="personalHomeTools"'));
});
