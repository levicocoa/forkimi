// Run against Vite. The audio check renders the production graph, never a network stream.
const {chromium,webkit}=require(process.env.KIP_PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict');
const measure=async () => {
  const {smartBus,connectOutput}=await import('/cinema/cinema-audio.ts');
  const result={};
  for(const name of ['original','dialogue','balanced','night']) {
    const rate=48000, ctx=new OfflineAudioContext(1,rate*4,rate);
    const src=ctx.createBufferSource(), buf=ctx.createBuffer(1,rate*4,rate), x=buf.getChannelData(0);
    for(let i=0;i<x.length;i++) {
      const t=i/rate;
      x[i]=.012*Math.sin(2*Math.PI*1800*t)+(t>=1 && t<2?.85*Math.sin(2*Math.PI*90*t):0);
    }
    src.buffer=buf;
    const master=ctx.createGain();
    src.connect(master);
    smartBus(ctx,master,connectOutput(ctx,master))(name,true);src.start();
    const y=(await ctx.startRendering()).getChannelData(0);
    const rms=(a,b)=>10*Math.log10(y.slice(rate*a,rate*b).reduce((s,v)=>s+v*v,0)/((b-a)*rate));
    result[name]=[rms(.6,.9),rms(1.4,1.9),rms(3.4,3.9),20*Math.log10(y.reduce((a,b)=>Math.max(a,Math.abs(b)),0))].map(v=>+v.toFixed(2));
  }
  return result;
};
async function check(phone) {
  const browser=await (phone?webkit.launch():chromium.launch({channel:'msedge'}));
  try {
    const page=await browser.newPage({viewport:{width:phone?390:1525,height:844},isMobile:phone,hasTouch:phone,reducedMotion:'reduce'});
    page.setDefaultTimeout(6500);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.name));
    await page.route('https://api.themoviedb.org/**',r=>r.fulfill({json:{results:[],imdb_id:'tt0903747'}}));
    await page.route('**/episode-markers?*',r=>r.fulfill({json:{imdb_id:'tt0903747',season:1,episode:2,media_type:'tv',intro:{start_sec:314.5,end_sec:331,confidence:1},outro:{start_sec:2843,end_sec:2901,confidence:1}}}));
    const shared=new URL('/?tmdb=693134&type=movie#from=Sam',process.env.KIP_BASE_URL||'http://127.0.0.1:5174').href;
    await page.route('**/api/stream/**',r=>r.fulfill({json:{servers:[],loading:false}}));
    await page.goto(shared,{waitUntil:'domcontentloaded'});
    await page.fill('#profileName','Jo');
    await page.click('#profileForm button');
    const setup=page.locator('#watchSetup'), pin=page.locator('#profilePin'), gate=page.locator('#gate');
    const next=()=>setup.locator('.primary').click();
    const pick=name=>setup.getByText(name,{exact:true}).click();
    const fillPin=(root,key,value)=>root.locator('[data-pin='+key+']').fill(value);
    const submitPin=async value=>{
      await fillPin(pin,'current',value);
      await pin.locator('[data-pin=current]').press('Enter');
    };
    const closeSettings=async ()=>{
      await page.evaluate(()=>dismiss());
      await page.waitForFunction(()=>!modal.open);
    };
    const readPreferences=()=>page.evaluate(()=>[user.smartMode,user.autoNight,user.cinemaAudio,user.qualityHeight,user.captionsOff]);
    const expected=['balanced',true,true,480,true];
    await setup.waitFor();
    assert.ok(await setup.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.clientHeight>=innerHeight-1 && el.clientWidth>=document.body.clientWidth-1));
    assert.ok(await page.evaluate(()=>!gate.hidden && !modal.open && !main.children.length));
    assert.equal(await setup.locator('#setupTitle').textContent(),'Welcome, Jo.');
    await setup.locator('#setupTitle').press('Enter');
    await pick('Back');
    await pick('Begin');
    await pick('Balanced');
    await next();
    await pick('Turn on Auto Night');
    await pick('Back');
    assert.ok(await setup.locator('[value=balanced]').isChecked());
    await page.keyboard.press('Enter');
    assert.ok(await setup.locator('[name=autoNight][value=true]').isChecked());
    await next();
    await pick('Cinema audio');
    await next();
    await pick('Data saver');
    await next();
    const style={captionSize:1.8,captionFont:'mono',captionWeight:900,captionColor:'yellow',captionEdge:'line',captionBack:.88,captionPosition:78};
    const preview=setup.locator('#setupPreview');
    const option=key=>setup.locator('select[name='+key+']');
    const readStyle=()=>page.evaluate(keys=>Object.fromEntries(keys.map(key=>[key,user[key]])),Object.keys(style));
    for (const [key,value] of Object.entries(style)) await option(key).selectOption(String(value));
    assert.ok(await preview.evaluate(el=>{
      const s=getComputedStyle(el.querySelector('span'));
      return el.classList.contains('captionsTop') && s.color==='rgb(255, 229, 86)' && s.fontWeight==='900' &&
        s.backgroundColor==='rgba(0, 0, 0, 0.88)' && s.fontFamily.includes('monospace') && s.textShadow!=='none';
    }));
    if (phone) {
      await page.setViewportSize({width:320,height:568});
      await option('captionPosition').focus();
      assert.ok(await setup.evaluate(el=>{
        const p=el.querySelector('#setupPreview').getBoundingClientRect();
        const s=el.querySelector('#setupPreview span').getBoundingClientRect();
        return el.scrollWidth<=el.clientWidth+1 && s.left>=p.left && s.right<=p.right && s.top>=p.top && s.bottom<=p.bottom;
      }));
      await page.setViewportSize({width:390,height:844});
    }
    await option('subtitleLanguage').selectOption('off');
    assert.ok(await preview.isHidden());
    await next();
    await pick('Back');
    assert.equal(await option('subtitleLanguage').inputValue(),'off');
    await option('subtitleLanguage').selectOption('es');
    assert.ok(await preview.isVisible());
    for (const [key,value] of Object.entries(style)) assert.equal(await option(key).inputValue(),String(value));
    await option('subtitleLanguage').selectOption('off');
    await next();
    await pick('Set a PIN');
    await fillPin(setup,'new','0764');
    await fillPin(setup,'confirm','0765');
    await next();
    await setup.getByText(/don’t match/).waitFor();
    assert.ok(await page.evaluate(()=>{
      const p=JSON.parse(localStorage.getItem('vanta-1')).profiles[0];
      return p.setupPending && !p.captionSize && !user.captionSize && !p.pinLock && !p.smartMode && !user.smartMode && !user.pinLock && !modal.open;
    }));
    await fillPin(setup,'confirm','0764');
    await next();
    await page.waitForFunction(()=>gate.hidden && !user.setupPending && !!user.pinLock);
    assert.deepEqual(await readPreferences(),expected);
    assert.ok(await page.evaluate(()=>Object.keys(user.pinLock).sort().join(',')==='salt,verifier,version' && !document.querySelector('[data-pin]')));
    await page.locator('#modal .sender').waitFor();
    await closeSettings();
    await page.evaluate(()=>settings('audio'));
    await page.getByText('Playback setup',{exact:true}).click();
    assert.equal(await setup.locator('#setupTitle').textContent(),'Welcome back, Jo.');
    await pick('Begin');
    await pick('Original');
    for (let i=0;i<4;i++) await next();
    await option('subtitleLanguage').selectOption('hu');
    await option('captionSize').selectOption('1');
    await pick('Skip setup');
    await setup.waitFor({state:'hidden'});
    assert.deepEqual(await readPreferences(),expected);
    assert.deepEqual(await readStyle(),style);
    await closeSettings();

    await page.evaluate(()=>profiles());
    await gate.locator('.add').click();
    await page.fill('#profileName','Guest');
    await page.click('#profileForm button');
    await pick('Begin');
    await pick('Night');
    await pick('Skip setup');
    await page.waitForFunction(()=>gate.hidden && !user.setupPending);
    assert.ok(await page.evaluate(()=>!user.smartMode && !user.pinLock && !modal.open));
    await page.reload({waitUntil:'domcontentloaded'});
    await gate.getByText('Guest',{exact:true}).click();
    await page.waitForFunction(()=>gate.hidden);
    assert.equal(await setup.isVisible(),false);
    await page.evaluate(()=>profiles(true));
    const jo=gate.locator('.faces button').first();
    await jo.click();
    assert.equal(await page.locator('#profileForm').count(),0);
    await submitPin('0764');
    await gate.getByText('Delete profile',{exact:true}).click();
    await submitPin('0000');
    await pin.getByText(/Incorrect PIN/).waitFor();
    assert.equal(await page.locator('#confirmDelete').count(),0);
    await page.keyboard.press('Escape');
    await pin.waitFor({state:'hidden'});
    await gate.getByText('Cancel',{exact:true}).click();
    assert.equal(await page.evaluate(()=>state.profiles.length),2);

    await page.goto(shared,{waitUntil:'domcontentloaded'});
    await jo.click();
    await submitPin('0000');
    await pin.getByText(/Incorrect PIN/).waitFor();
    assert.ok(await page.evaluate(()=>!gate.hidden && !modal.open && user.name==='Guest' && location.hash==='#from=Sam'));
    await pin.getByText('Cancel').click();
    await jo.click();
    await submitPin('0764');
    await page.locator('#modal .sender').waitFor();
    assert.deepEqual(await readPreferences(),expected);
    assert.deepEqual(await readStyle(),style);
    await closeSettings();
    await page.evaluate(()=>settings('profile'));
    await page.getByText('Change PIN',{exact:true}).click();
    await fillPin(pin,'new','5403');
    await fillPin(pin,'confirm','5403');
    await submitPin('0000');
    await pin.getByText(/Incorrect PIN/).waitFor();
    await submitPin('0764');
    await pin.waitFor({state:'hidden'});
    await page.locator('#prefBody').getByText('Remove PIN').click();
    await submitPin('0764');
    await pin.getByText(/Incorrect PIN/).waitFor();
    await submitPin('5403');
    await page.locator('#prefBody').getByText('Create PIN').waitFor();
    assert.ok(await page.evaluate(()=>!user.pinLock && !JSON.parse(localStorage.getItem('vanta-1')).profiles[0].pinLock));
    await closeSettings();
    await page.evaluate(async()=>{
      player.hidden=false; episode='1x2';
      Object.defineProperties(video,{duration:{value:2901},currentTime:{value:315,writable:true}});
      nextEpisode={code:'1x3',released:true,name:'Next'};
      await kipMarkers.load(1396,1,2);
    });
    await page.locator('#upNext button').first().click();
    assert.equal(await page.evaluate(()=>video.currentTime),331);
    await page.evaluate(()=>{video.currentTime=2843; paintTimeline()});
    await page.locator('#upNext .primary').waitFor();
    await page.locator('#upNext').getByText('Dismiss').click();
    await page.evaluate(()=>{paintTimeline();playerOptions('settings')});
    assert.equal(await page.locator('#upNext').isVisible(),false);
    await page.locator('#playerMenu').getByText('Smart volume').click();
    await page.locator('#playerMenu').getByText('Dialogue boost',{exact:true}).click();
    assert.equal(await page.evaluate(()=>user.smartMode),'dialogue');
    // The production build intentionally does not expose TypeScript sources.
    // Run this graph measurement against Vite as well as the built UI checks.
    if (!phone && process.env.KIP_PRODUCTION!=='1') {
      const levels=await page.evaluate(measure);
      console.log(levels);
      for(const [mode,[quiet,loud,recovery,peak]] of Object.entries(levels)) {
        assert.ok(Math.abs(quiet-recovery)<1 && peak<0);
        if (mode!=='original') assert.ok(quiet>levels.original[0]+3 && loud<levels.original[1]-3);
      }
      assert.ok(levels.night[1]-levels.night[0]<16);
    }
    assert.deepEqual(errors,[]);
    console.log(phone?'Phone passed':'Desktop passed');
  } finally { await browser.close(); }
}
check(false).then(()=>check(true)).catch(e=>{console.error(e.message.split('?')[0].slice(0,400));process.exitCode=1});
