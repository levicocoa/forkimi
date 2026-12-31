// Chromium must use system scrollbars. The default Playwright switch hides them.
const {chromium,webkit}=require(process.env.KIP_PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict');
const base=process.env.KIP_BASE_URL || 'http://127.0.0.1:5174';
async function check(phone) {
  const browser=await (phone?webkit.launch():chromium.launch({channel:'msedge',ignoreDefaultArgs:['--hide-scrollbars'],args:['--disable-features=OverlayScrollbar']}));
  try {
    const page=await browser.newPage({viewport:{width:phone?390:1525,height:844},hasTouch:phone,isMobile:phone});
    page.setDefaultTimeout(6000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.name));
    await page.addInitScript(()=>{
      if (!localStorage.getItem('vanta-1')) localStorage.setItem('vanta-1',JSON.stringify({active:0,
        profiles:[{name:'Viewer',photo:0,list:[],history:[],intro:false,slideshow:false,trailers:false}]}));
    });
    const results=Array.from({length:14},(_,i)=>({id:i+1,title:'Title '+(i+1),overview:'Overview',poster_path:'/poster.jpg',
      backdrop_path:'/art.jpg',genre_ids:[12],release_date:'2025-01-01',original_language:'en',vote_average:8}));
    await page.route('https://image.tmdb.org/**',r=>r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="90" height="135"/>'}));
    await page.route('**/api/**',r=>r.fulfill({json:{streams:[]}}));
    await page.route('https://api.themoviedb.org/**',r=>{
      const path=new URL(r.request().url()).pathname;
      const movie=results.find(x=>path.endsWith('/movie/'+x.id));
      return r.fulfill({json:movie || {results}});
    });
    const position=()=>page.evaluate(()=>['#header .tools','#hero .actions'].map(key=>document.querySelector(key).getBoundingClientRect().left));
    const close=async()=>{await page.keyboard.press('Escape');await page.waitForFunction(()=>!modal.open)};
    const launch=async()=>{
      await page.goto(base,{waitUntil:'domcontentloaded'});
      await page.locator('#gate .faces button').first().click();
      await page.locator('#hero .actions').waitFor({state:'attached'});
    };
    await launch();
    const during=await position();
    await page.getByRole('button',{name:'Not now',exact:true}).click();
    await page.waitForFunction(()=>!modal.open);
    const home=await position();
    const bar=await page.evaluate(()=>innerWidth-document.documentElement.clientWidth);
    if(!phone) assert.ok(bar>0,'real scrollbar');
    assert.deepEqual(during,home);
    const more=page.locator('#hero button').filter({hasText:'More Info'});
    await page.evaluate(()=>scrollTo(0,95));
    const y=await page.evaluate(()=>scrollY);
    await more.click();await page.locator('#modal.titleSheet').waitFor();
    assert.deepEqual(await position(),home);
    if(phone) await page.evaluate(()=>modal.scrollTop=350);
    else await page.mouse.wheel(0,350);
    await close();
    assert.equal(await page.evaluate(()=>scrollY),y);
    assert.ok(await more.evaluate(el=>document.activeElement===el));
    assert.deepEqual(await position(),home);
    // Use the restored keyboard focus so Playwright doesn't recenter the page.
    await page.keyboard.press('Enter');
    await page.locator('#modal.titleSheet').waitFor();
    await page.locator('#modal .actions .primary').first().click();
    await page.locator('#player').waitFor();
    assert.ok(await page.locator('.snowfall').isHidden());
    assert.deepEqual(await position(),home);
    await page.evaluate(()=>exitPlayer());
    await page.locator('#modal.titleSheet').waitFor();
    await close();
    assert.deepEqual(await position(),home);
    assert.equal(await page.evaluate(()=>scrollY),y);
    assert.ok(await more.evaluate(el=>document.activeElement===el));
    await page.locator('#hero [data-list]').click();
    const nav=page.locator(phone?'#dock':'#header .nav');
    const list=nav.getByText('My List',{exact:true});
    for(let i=0;i<4;i++) {
      await list.click();
      await page.locator('#results .card').click();
      await close();
      await page.locator('#listQuery').fill('title');
      assert.equal(await page.locator('#results .tile').count(),1);
      await nav.getByText('Home',{exact:true}).click();
    }
    await page.evaluate(()=>{
      const item=user.list[0];
      user.list=Array.from({length:1200},(_,i)=>({...item,key:'movie-'+i,id:i,title:'Saved '+i}));
      go('list');
      if ($('results').children.length>=1200) throw Error('List rendered synchronously');
      $('listQuery').value='Saved 1189'; applyResults();
    });
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#results .card').count(),1);
    await page.evaluate(()=>{user.list=[];settings()});
    const snow=page.locator('.snowfall');
    await page.locator('label:has(input[name=christmas])').first().click();
    assert.ok(await snow.isHidden());
    await page.evaluate(()=>{openPreference('audio')});
    await page.getByText('Playback setup',{exact:true}).click();
    await page.getByText('Skip setup',{exact:true}).click();
    await page.waitForFunction(()=>!$('watchSetup').open && modal.open);
    assert.equal(await page.evaluate(()=>getComputedStyle(document.body).overflowY),'hidden');
    await close();await launch();await page.waitForFunction(()=>gate.hidden);
    assert.ok(await snow.isHidden());
    assert.deepEqual(errors,[]);
    console.log(phone?'WebKit phone':'Edge desktop',{bar,home},'stable through title, player, My List and nested setup.');
  } finally {await browser.close()}
}
check(false).then(()=>check(true)).catch(e=>{console.error(e.name,e.message.split(/[?\n]/)[0].slice(0,120),e.stack.split('\n').filter(l=>l.includes('navigation.cjs:')).join(' '));process.exitCode=1});
