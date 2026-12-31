const {test}=require('node:test');
const assert=require('node:assert/strict');
const {webcrypto}=require('node:crypto');
const model=import('../features/model.mjs');
const profiles=import('../features/profile.mjs');
globalThis.crypto??=webcrypto;

test('the same PIN uses distinct salts, survives JSON storage and never enters backups',async()=>{
  const {createPin,verifyPin}=await profiles;
  const {makeBackup,readBackup}=await model;
  const pin='0048';
  const [a,b]=await Promise.all([createPin(pin),createPin(pin)]);
  assert.ok(a.salt!==b.salt && a.verifier!==b.verifier);
  assert.deepEqual(Object.keys(a).sort(),['salt','verifier','version']);
  const lock=JSON.parse(JSON.stringify(a));
  assert.ok(await verifyPin(pin,lock));
  assert.ok(!await verifyPin('0840',lock));
  assert.ok(!await verifyPin(pin,{...lock,version:0}));
  for (const invalid of ['','abcd','10','12345','-123']) {
    assert.ok(!await verifyPin(invalid,lock));
    await assert.rejects(createPin(invalid));
  }
  const backup=makeBackup({name:'Me',pinLock:a,setupPending:true});
  assert.ok(!('pinLock' in backup.profile) && !('setupPending' in backup.profile));
  const imported=readBackup({...backup,profile:{...backup.profile,pinLock:a,pin:'fake',setupPending:true}});
  assert.ok(!('pinLock' in imported) && !('pin' in imported) && !('setupPending' in imported));
});

test('setup commits only playback preferences, preserving other fields and rolling back when storage fails',async()=>{
  const {finishSetup}=await profiles;
  const draft={smartMode:'balanced',autoNight:true,cinemaAudio:true,qualityHeight:0,subtitleLanguage:'off',name:'Other'};
  const original={name:'Jo',subtitleLanguage:'es',theme:'forest',setupPending:true};
  const user={...original};
  const lock={version:1};
  assert.equal(finishSetup(user,draft,()=>false,lock),false);
  assert.deepEqual(user,original);
  assert.equal(finishSetup(user,draft,()=>true,lock),true);
  assert.deepEqual(user,{name:'Jo',subtitleLanguage:'es',theme:'forest',smartMode:'balanced',autoNight:true,cinemaAudio:true,qualityHeight:0,captionsOff:true,pinLock:lock});
  finishSetup(user,{...draft,qualityHeight:'best',subtitleLanguage:'hu'},()=>true,{version:2});
  assert.ok(!('qualityHeight' in user));
  assert.equal(user.captionsOff,false);
  assert.equal(user.subtitleLanguage,'hu');
  assert.equal(user.pinLock,lock);
});

test('profile import validates sound modes, Auto Night, Christmas and playback choices',async()=>{
  const {makeBackup}=await model;
  for (const smartMode of ['original','dialogue','balanced','night']) {
    const prefs={name:'Jo',smartMode,autoNight:true,christmas:false,qualityHeight:480,subtitleLanguage:'en',cinemaAudio:false};
    const {profile}=makeBackup(prefs);
    for (const [key,value] of Object.entries(prefs)) assert.equal(profile[key],value);
  }
  const {profile}=makeBackup({name:'Jo',smartMode:'invalid',autoNight:1,christmas:'0',cinemaAudio:null,qualityHeight:-1,subtitleLanguage:'<script>'});
  for (const key of ['smartMode','autoNight','christmas','cinemaAudio','qualityHeight','subtitleLanguage']) assert.ok(!(key in profile));
});

test('a changed PIN in another tab invalidates stale saves and cached Back pages re-lock',()=>{
  const vm=require('node:vm');
  const html=require('node:fs').readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
  const start=html.indexOf('let staleLocks='), end=html.indexOf('function avatar(',start);
  assert.ok(start>0 && end>start);
  let reloads=0,writes=0;
  const events={},root={},user={name:'Jo',pinLock:{version:1,verifier:'fixture'}};
  const ctx=vm.createContext({user,state:{profiles:[user]},document:{documentElement:root},
    location:{reload(){reloads++}},window:{addEventListener(key,handler){events[key]=handler}},
    localStorage:{setItem(){writes++}}});
  vm.runInContext(html.slice(start,end),ctx);
  events.storage({key:'vanta-1',newValue:JSON.stringify({profiles:[{...user,list:[1]}]})});
  assert.equal(reloads,0);
  assert.equal(ctx.save(),true);
  events.storage({key:'vanta-1',newValue:JSON.stringify({profiles:[{name:'Jo'}]})});
  assert.equal(reloads,1);
  assert.equal(ctx.save(),false);
  assert.equal(writes,1);
  events.pagehide({persisted:true});
  assert.equal(root.hidden,true);
  events.pageshow({persisted:true});
  assert.equal(reloads,2);
});
