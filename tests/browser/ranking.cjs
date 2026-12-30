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
    await page.addInitScript(()=>localStorage.setItem('vanta-1',JSON.stringify({active:0,
      profiles:[{name:'Tester',photo:0,list:[],history:[],intro:false,trailers:false}]})));
    const results=Array.from({length:10},(_,i)=>({id:i+1,title:'Film '+i,overview:'Test',poster_path:'/poster.jpg',
      backdrop_path:'/still.jpg',genre_ids:[12],release_date:'2025-01-01',original_language:'en',vote_average:8}));
    await page.route('https://api.themoviedb.org/**',r=>r.fulfill({json:r.request().url().includes('/discover/')?{results}:{}}));
    await page.route('https://image.tmdb.org/**',r=>r.abort());
    await page.goto(base,{waitUntil:'domcontentloaded'});
    await page.locator('#gate .faces button').first().click();
    await page.getByRole('button',{name:'Not now',exact:true}).click();
    const rail=page.locator('#rail0');
    await rail.locator('.chartNumber').last().waitFor();
    await rail.scrollIntoViewIfNeeded();
    for(const [width,columns] of (phone?[[320,3],[390,3]]:[[990,5],[1366,6],[1525,6],[1920,7]])) {
      await page.setViewportSize({width,height:844});
      if (!phone) assert.equal(await page.locator('#hero .actions .primary').first().evaluate(el=>el.offsetHeight),48);
      const items=await rail.evaluate(root=>{
        root.scrollLeft=0;
        const edge=root.getBoundingClientRect().right;
        return [...root.children].map(el=>{
          const number=el.querySelector('.chartNumber'), rank=number.getBoundingClientRect();
          const poster=el.querySelector('.card'), card=poster.getBoundingClientRect();
          return {label:poster.getAttribute('aria-label'),value:number.textContent,visible:card.right<=edge,
            fits:rank.left>=el.getBoundingClientRect().left-1 && rank.bottom<=card.bottom+1 && rank.right<card.right,
            width:card.width,height:rank.height/card.height,layer:Number(getComputedStyle(number).zIndex)};
        });
      });
      assert.equal(items.length,10);
      assert.equal(items.filter(item=>item.visible).length,columns,'columns at '+width);
      items.forEach(({label,value,fits,width,height,layer},i)=>{
        assert.ok(label.startsWith((i+1)+'. ') && value===String(i+1));
        assert.ok(fits && layer>0 && height<.31,'rank '+value+' fits the poster');
        assert.ok(width<270,'poster width');
      });
    }
    await rail.evaluate(el=>el.scrollLeft=el.scrollWidth);
    await page.waitForFunction(()=>{const el=document.getElementById('rail0');return el.scrollWidth-el.clientWidth-el.scrollLeft<2});
    await page.locator('.chartRow .seeAll').click();
    assert.ok(await rail.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    console.log((phone?'WebKit phone':'Edge desktop')+' Top 10 layout passed');
  } finally { await browser.close() }
}
chart(false).then(()=>chart(true)).catch(e=>{console.error(e.message.split('?')[0]);process.exitCode=1});
