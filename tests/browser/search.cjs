// Run against Vite using the Playwright setup in tests/browser/personal.cjs.
const {chromium,webkit}=require(process.env.KIP_PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict');
const base=process.env.KIP_BASE_URL || 'http://127.0.0.1:5173';
const wait=delay=>new Promise(resolve=>setTimeout(resolve,delay));
const spoiler='Unannounced alias';
const actor=(id,name)=>({id,name,media_type:'person',profile_path:'/photo.jpg',known_for_department:'Acting',character:spoiler});
const title=(id,name)=>({id,[id%2?'title':'name']:name,media_type:id%2?'movie':'tv',poster_path:'/poster.jpg',genre_ids:[28],vote_average:8});
async function suite(engine,phone){
  const browser=await engine.launch(phone?{}:{channel:'msedge'});
  const page=await browser.newPage({viewport:phone?{width:390,height:844}:{width:1366,height:850},isMobile:phone,hasTouch:phone,reducedMotion:phone?'reduce':'no-preference'});
  page.setDefaultTimeout(6000);
  let errors=[],queries=[];
  page.on('pageerror',e=>errors.push(e.name));
  try {
    await page.addInitScript(()=>localStorage.setItem('vanta-1',JSON.stringify({active:0,profiles:[{name:'Cinema',photo:0,history:[],list:[],intro:false,trailers:false}]})));
    await page.route('**/api/stream/**',route=>route.fulfill({json:{servers:[],loading:false}}));
    await page.route('https://image.tmdb.org/**',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450"><rect width="300" height="450" fill="#268"/></svg>'}));
    await page.route('https://api.themoviedb.org/3/**',async route=>{
      const url=new URL(route.request().url()), path=url.pathname.slice(3), q=url.searchParams.get('query'), n=Number(url.searchParams.get('page'));
      let json={results:[]};
      if(path==='search/multi') {
        queries.push(q+':'+n);
        if(q==='Slow' || n===2) await wait(650);
        const results=Array.from({length:20},(_,i)=>title((n-1)*20+i+1,q+' '+((n-1)*20+i+1)));
        if(q==='Actor') results.unshift(actor(51,'Actor One'),actor(52,'Actor Two'));
        json={results,total_pages:2};
      } else if(path.endsWith('/combined_credits')) {
        const first=path.includes('/51/');
        if(first) await wait(500);
        json={cast:[{...title(101,first?'First film':'Second film'),character:spoiler}]};
      } else if(/^(movie|tv)\/\d+$/.test(path)) {
        const id=Number(path.split('/')[1]);
        json={...title(id,'Film '+id),credits:{cast:[actor(51,'Actor One'),actor(52,'Actor Two')]}};
      } else if(path.startsWith('trending/') || path.startsWith('discover/')) json={results:[title(500,'Trending')],total_pages:1};
      await route.fulfill({json});
    });
    await page.goto(base,{waitUntil:'domcontentloaded'});
    await page.locator('#gate .faces button').first().click();
    await page.getByRole('button',{name:'Not now',exact:true}).click();
    await page.locator('#modal[open]').waitFor({state:'hidden'});
    const search=page.locator(phone?'#dock button:nth-child(2)':'.searchTool');
    const list=page.locator(phone?'#dock button:last-child':'.nav button').filter({hasText:'My List'});
    const input=page.locator('#query');
    await search.click();
    await page.locator('#results .tile').first().waitFor();
    const count=async n=>page.waitForFunction(n=>document.querySelectorAll('#results .tile').length===n,n);
    const settled=()=>page.locator('#results[aria-busy="false"]').waitFor();
    const focus=()=>input.evaluate(el=>el===document.activeElement);
    const noSpoilers=async()=>assert.equal(await page.evaluate(s=>[document.querySelector('main'),document.getElementById('modal')].some(el=>el.innerHTML.includes(s)),spoiler),false);
    const enter=async text=>{await input.fill(text);await input.press('Enter');await settled()};
    const first=page.locator('#results .card').first();
    const people=page.locator('#searchPeople button');
    const more=page.locator('#moreResults');
    await page.evaluate(()=>document.fonts.ready);
    await page.waitForTimeout(500);
    const toolbar=async()=>Math.round((await page.locator('#filterButton').boundingBox()).y);
    const top=await toolbar();
    assert.ok(await focus());
    const slowRequest=page.waitForRequest(req=>new URL(req.url()).searchParams.get('query')==='Slow');
    await input.pressSequentially('Slow',{delay:25});
    assert.equal(await page.locator('#results .tile').count(),0);
    await slowRequest;
    await input.fill('');
    await input.pressSequentially('Fast',{delay:18});
    await input.press('Enter');
    await count(20);
    assert.equal(await focus(),!phone);
    await page.waitForTimeout(700);
    assert.equal(await first.getAttribute('aria-label'),'Fast 1');
    assert.deepEqual(queries,['Slow:1','Fast:1']);
    assert.equal(await toolbar(),top);
    await search.click();
    assert.equal(await input.inputValue(),'Fast');
    assert.ok(await focus());
    if(phone) await page.setViewportSize({width:390,height:460});
    await input.press('Escape');
    await count(1);
    assert.equal(await input.inputValue(),'');
    assert.ok(await focus());
    await input.evaluate(el=>{
      el.value='Composing';
      el.dispatchEvent(new InputEvent('input',{isComposing:true,bubbles:true}));
      el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true}));
    });
    await page.waitForTimeout(285);
    assert.ok(!queries.includes('Composing:1'));
    await input.evaluate(el=>{el.value='Actor';el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}))});
    await people.first().waitFor();
    assert.ok(await focus());
    assert.equal(await toolbar(),top);
    assert.equal(await page.evaluate(()=>window.scrollY),0);
    if(phone) await page.setViewportSize({width:390,height:844});
    await noSpoilers();
    await people.first().click();
    await people.last().click();
    await count(1);
    await page.waitForTimeout(520);
    assert.equal(await first.getAttribute('aria-label'),'Second film');
    await noSpoilers();
    await list.click();await search.click();
    assert.equal(await first.getAttribute('aria-label'),'Second film');
    await people.last().click();
    await count(20);
    await page.locator('.typeSwitch button').last().click();
    await count(10);
    await page.locator('.typeSwitch button').first().click();
    await count(20);
    await page.locator('#clearSearch').click();
    assert.ok(await focus());
    await count(1);
    await enter('Fast');
    await page.evaluate(()=>{window.firstResult=document.querySelector('#results .card')});
    await more.scrollIntoViewIfNeeded();
    await more.evaluate(el=>el.focus({preventScroll:true}));
    const before=await page.evaluate(()=>window.scrollY);
    await page.keyboard.press('Enter');
    await count(40);
    assert.ok(await page.evaluate(()=>window.firstResult===document.querySelector('#results .card')));
    assert.equal(await page.evaluate(()=>document.activeElement.ariaLabel),'Fast 21');
    assert.equal(await page.evaluate(()=>window.scrollY),before);
    await list.click();await search.click();
    await count(40);
    await page.waitForFunction(y=>window.scrollY===y,before);
    await list.click();
    await page.keyboard.press('/');
    await page.waitForFunction(()=>scrollY===0);
    assert.ok(await focus());
    await input.press('ArrowDown');
    assert.equal(await page.evaluate(()=>document.activeElement.ariaLabel),'Fast 1');
    await page.keyboard.press('ArrowUp');
    assert.ok(await focus());
    for (const index of [0,1]) {
      const card=page.locator('#results .card').nth(index);
      await card.click();
      await page.locator('#modal .castRole').first().waitFor({state:'attached'});
      await noSpoilers();
      if (!phone) {
        await page.locator('.castShortcut').last().click();
        await page.locator('#filmography .card').waitFor();
      } else {
        await page.getByRole('tab',{name:'Cast'}).click();
        await page.locator('.cast .person').last().click();
        await page.locator('#filmography .card').waitFor();
      }
      await noSpoilers();
      const role=page.getByRole('button',{name:'Show role for Actor One'});
      await role.focus();await role.press('Enter');
      assert.equal(await page.locator('.castMember small').first().innerText(),spoiler);
      assert.equal(await page.locator('.castMember small').last().innerText(),'');
      await page.getByRole('button',{name:'Hide role for Actor One'}).click();
      await noSpoilers();
      await page.evaluate(()=>history.back());
      await page.locator('#modal[open]').waitFor({state:'hidden'});
      assert.equal(await input.inputValue(),'Fast');
      await count(40);
      assert.ok(await card.evaluate(el=>document.activeElement===el));
    }
    await enter('Later');
    await more.click();
    await list.click();
    await page.waitForTimeout(710);
    assert.equal(await page.locator('#results .card').count(),0);
    await search.click();
    await count(20);
    assert.equal(await input.inputValue(),'Later');
    await enter('Replace');
    await more.click();
    await input.fill('Instead');
    await page.waitForTimeout(750);
    assert.ok(await focus());
    assert.equal(await first.getAttribute('aria-label'),'Instead 1');
    assert.equal(await page.locator('#results .tile').count(),20);
    // Main can look perfectly normal yet stop receiving clicks after a modal
    // closes while a route animation is still in progress. Check real hit tests.
    await search.click();
    await page.waitForFunction(()=>scrollY===0);
    for (let i=0;i<5;i++) {
      await first.click();
      if (!i) await page.locator('#modal .actions [data-list]').first().click();
      await page.keyboard.press('Escape');
      await page.locator('#modal[open]').waitFor({state:'hidden'});
      await list.click();
      await count(1);
      await page.waitForTimeout(355);
      assert.ok(await first.evaluate(el=>{
        const r=el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
      }));
      await search.click();
      await count(20);
      await input.focus();
      assert.ok(await focus());
    }
    assert.deepEqual(errors,[]);
    console.log((phone?'Phone WebKit':'Edge')+' passed search, IME, late responses, pagination, tabs, cast spoilers, filmography and browser Back.');
  } finally { await browser.close(); }
}
(async()=>{ await suite(chromium,false); await suite(webkit,true); })().catch(e=>{
  console.error(e.name,e.message.split('?')[0].slice(0,160),e.stack.split('\n').filter(l=>l.includes('search.cjs:')||l.includes('[stdin]:')).join('\n'));process.exitCode=1;
});
