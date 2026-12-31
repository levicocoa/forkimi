// Run against Vite with KIP_BASE_URL and KIP_PLAYWRIGHT_MODULE as in browse.cjs.
const {chromium,webkit}=require(process.env.KIP_PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict');
const base=process.env.KIP_BASE_URL || 'http://127.0.0.1:5173';

async function chart(phone) {
  const browser=await (phone ? webkit.launch() : chromium.launch({channel:'msedge'}));
  try {
    const page=await browser.newPage({isMobile:phone,hasTouch:phone,reducedMotion:'reduce',
      viewport:{width:phone?390:1525,height:844}});
    page.setDefaultTimeout(8000);
    const errors=[];
    page.on('pageerror',err=>errors.push(err.name));
    await page.addInitScript(()=>localStorage.setItem('vanta-1',JSON.stringify({active:0,
      profiles:[{name:'Tester',photo:0,list:[],history:[],intro:false,trailers:false}]})));
    const results=Array.from({length:10},(_,i)=>({id:i+1,title:'Film '+i,overview:'Test',poster_path:'/poster.jpg',
      backdrop_path:'/still.jpg',genre_ids:[12],release_date:new Date(Date.now()-86400000).toISOString().slice(0,10),original_language:'en',vote_average:8}));
    await page.route('https://api.themoviedb.org/**',r=>r.fulfill({json:r.request().url().includes('/discover/')?{results}:{}}));
    await page.route('https://image.tmdb.org/**',r=>r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="60" height="90"/>'}));
    await page.goto(base,{waitUntil:'domcontentloaded'});
    await page.locator('#gate .faces button').first().click();
    await page.getByRole('button',{name:'Not now',exact:true}).click();
    const rail=page.locator('#rail0');
    await rail.locator('.chartNumber').last().waitFor();
    await rail.scrollIntoViewIfNeeded();
    const metrics=()=>rail.evaluate(root=>{
      const edge=root.getBoundingClientRect().right;
      return [...root.children].map(el=>{
        const number=el.querySelector('.chartNumber'), rank=number.getBoundingClientRect();
        const poster=el.querySelector('.card'), card=poster.getBoundingClientRect();
        const badge=el.querySelector('.newBadge').getBoundingClientRect();
        const save=el.querySelector('.quickSave').getBoundingClientRect();
        const tile=el.getBoundingClientRect();
        return {label:poster.getAttribute('aria-label'),value:number.textContent,visible:card.right<=edge+1,
          fits:rank.left>=tile.left-1 && rank.bottom<=card.bottom+1 && rank.top>=card.top && rank.right<=card.left+1,
          corner:Math.abs(badge.left-card.left)<1 && Math.abs(badge.top-card.top)<1 && (badge.right<=save.left || badge.bottom<=save.top),
          width:card.width,height:rank.height/card.height,aspect:card.width/card.height};
      });
    });
    for(const [width,columns] of (phone?[[390,3],[320,3]]:[[990,5],[1366,6],[1525,6],[1920,7]])) {
      await page.setViewportSize({width,height:844});
      // Container query font units settle after the viewport layout frame.
      await page.evaluate(async()=>{await document.fonts.ready;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))});
      if (!phone) assert.equal(await page.locator('#hero .actions .primary').first().evaluate(el=>el.offsetHeight),48);
      await rail.evaluate(root=>root.scrollLeft=0);
      const items=await metrics();
      assert.equal(items.length,10);
      assert.equal(items.filter(item=>item.visible).length,columns,'columns at '+width);
      items.forEach(({label,value,fits,width,height,corner,aspect},i)=>{
        assert.ok(label.startsWith((i+1)+'. ') && value===String(i+1));
        assert.ok(fits && height>.075 && height<.31,'rank '+value+' fits outside the poster at '+width);
        assert.ok(corner && Math.abs(aspect-2/3)<.01,'corner tab and portrait ratio');
        assert.ok(width<270,'poster width');
      });
    }
    await rail.evaluate(el=>el.scrollLeft=el.scrollWidth);
    await page.waitForFunction(()=>{const el=document.getElementById('rail0');return el.scrollWidth-el.clientWidth-el.scrollLeft<2});
    await page.locator('.chartRow .seeAll').click();
    assert.ok(await rail.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    for(const size of ['small','standard','large']) {
      await page.evaluate(size=>{ user.posterSize=size;syncBrowsing(); },size);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
      assert.ok((await metrics()).every(x=>x.fits && x.corner && x.visible),'expanded '+size);
    }
    assert.deepEqual(errors,[]);
    console.log((phone?'WebKit phone':'Edge desktop')+' Top 10 layout passed');
  } finally { await browser.close() }
}
chart(false).then(()=>chart(true)).catch(e=>{console.error(e.message.split('?')[0]);process.exitCode=1});
