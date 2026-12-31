// Uses the same local Playwright installation and environment variables as personal.cjs.
const {chromium,webkit}=require(process.env.KIP_PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict');
const base=process.env.KIP_BASE_URL || 'http://127.0.0.1:5173';

async function browse(engine,phone) {
  const browser=await engine.launch(phone?{}:{channel:'msedge'});
  try {
    const page=await browser.newPage({viewport:phone?{width:390,height:844}:{width:1366,height:840},
      isMobile:phone,hasTouch:phone,reducedMotion:phone?'reduce':'no-preference'});
    const errors=[],calls=[];
    page.setDefaultTimeout(6500);
    page.on('pageerror',err=>errors.push(err.name+': '+err.message.split('?')[0]));
    await page.addInitScript(()=>{
      if(!localStorage.getItem('vanta-1')) localStorage.setItem('vanta-1',JSON.stringify({active:0,profiles:[{name:'Home test',photo:0,history:[],list:[],intro:false,trailers:false}]}));
    });
    let streams=0;
    await page.route('**/api/stream/**',r=>{streams++;return r.fulfill({json:{servers:[]}})});
    await page.route('https://api.themoviedb.org/**',r=>{
      const url=new URL(r.request().url());
      const tv=url.pathname.endsWith('/tv');
      const short=url.searchParams.get('with_runtime.lte');
      if(short) calls.push([short,url.searchParams.get('page')]);
      const results=Array.from({length:12},(_,i)=>({id:i+1,poster_path:'/poster.jpg',backdrop_path:i%2?'/cool.jpg':'/warm.jpg',
        [tv?'name':'title']:(tv?'Series ':'Movie ')+(i+1),overview:'Catalog preview',original_language:'en',vote_average:7.9,
        [tv?'first_air_date':'release_date']:'2025-01-01',genre_ids:[18,80]}));
      return r.fulfill({json:url.pathname.includes('/discover/')?{results}:{}});
    });
    await page.route('https://image.tmdb.org/**',r=>r.fulfill({contentType:'image/svg+xml',headers:{'access-control-allow-origin':'*'},body:
      '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="54"><rect width="96" height="54" fill="'+(r.request().url().includes('cool')?'#354aad':'#ae5628')+'"/></svg>'}));
    await page.goto(base,{waitUntil:'domcontentloaded'});
    const enter=async()=>{
      await page.locator('#gate .faces button').first().click();
      await page.waitForFunction(()=>gate.hidden && document.querySelector('#hero[data-title]'));
    };
    await enter();
    await page.getByRole('button',{name:'Not now',exact:true}).click();
    await page.locator('#modal[open]').waitFor({state:'hidden'});
    const frames=page.locator('#hero .frames button');
    assert.equal(await frames.count(),5);
    if(phone) assert.equal(await page.locator('#hero .cycle').count(),0);
    await frames.first().focus();
    await page.keyboard.press('ArrowRight');
    await page.locator('#hero[data-title="tv-1"]').waitFor();
    assert.ok(await frames.nth(1).evaluate(el=>document.activeElement===el));
    assert.equal(await page.locator('.chartNumber').count(),10);
    const trending=page.locator('.row').filter({hasText:'Trending Series'});
    assert.equal(await trending.locator('.card img[loading=lazy]').count(),12);
    assert.ok(await trending.locator('.card').first().evaluate(el=>Math.abs(el.offsetWidth/el.offsetHeight-2/3)<.01));
    const first=page.locator('.chartTile .card').first();
    if(phone) {
      await first.dispatchEvent('pointerdown',{pointerType:'touch',isPrimary:true,clientX:87,clientY:560});
      await page.locator('.quickPeek').waitFor();
      await first.dispatchEvent('pointerup',{pointerType:'touch',isPrimary:true});
      await first.dispatchEvent('click',{detail:1});
      assert.equal(await page.locator('#modal[open]').count(),0);
    } else {
      await first.hover();
      await page.locator('.quickPeek').waitFor();
      await page.mouse.move(4,4);
      await page.locator('.quickPeek').waitFor({state:'hidden'});
      await first.focus();
      await page.keyboard.press('Space');
    }
    await page.locator('.quickPeek [data-list]').click();
    assert.equal(await page.evaluate(()=>user.list[0].key),'movie-1');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.quickPeek').count(),0);
    await page.locator('[data-pick="2"]').click();
    await page.locator('#moodRail .card').first().waitFor();
    await page.locator('.remix').click();
    await page.locator('#moodRail .card').first().waitFor();
    assert.deepEqual(calls,[['89','1'],['89','2']]);
    assert.ok(await page.locator('[data-pick="0"]').isEnabled());
    await page.locator('.browseTab').click();
    await page.locator('#menu .organizeHome').click();
    await page.locator('[data-row="new"] [data-do="up"]').click();
    await page.locator('[data-row="chart"] .showRow').click();
    await page.locator('[data-row="previews"] .showRow').click();
    await page.locator('.applyHome').click();
    await page.reload({waitUntil:'domcontentloaded'});
    await enter();
    assert.ok(await page.locator('.chartRow').isHidden());
    assert.equal(await page.locator('#rows>.row .rail').first().getAttribute('id'),'rail1');
    assert.equal(await page.evaluate(()=>user.homeLayout.previews),false);
    assert.equal(await page.evaluate(()=>document.querySelectorAll('video,audio').length),1);
    assert.equal(streams,0);
    assert.deepEqual(errors,[]);
    console.log((phone?'WebKit mobile':'Edge desktop')+' passed Home layout, filmstrip, poster previews, My List, Movie picks, no media requests and reload checks.');
  } finally {await browser.close()}
}
(async()=>{await browse(chromium,false);await browse(webkit,true)})().catch(e=>{console.error(e.message.split('?')[0].slice(0,300),e.stack.split('\n').filter(l=>l.includes('browse.cjs:')).join('\n'));process.exitCode=1});
