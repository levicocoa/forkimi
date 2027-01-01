// Synthetic picture only: no provider, movie, trailer or soundtrack is fetched.
const {chromium,webkit}=require(process.env.KIP_PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const base=process.env.KIP_BASE_URL || 'http://127.0.0.1:5173';
const seed={name:'Viewer',photo:0,list:[],history:[],reduce:true,trailers:false,intro:false,lastUpdateSeen:'2026-12-31-winter'};
const chart=[['movie',1003596,112],['movie',693134,83],['tv',224377,74],['tv',73223,41],['movie',10138,21],['movie',1145110,21]].map(([type,id,score])=>({type,id,score}));
const names={1003596:'Avengers: Doomsday',693134:'Dune: Part Two',224377:'Harry Potter',73223:'Black Clover',10138:'Iron Man 2'};
async function suite(phone) {
  const browser=await (phone?webkit.launch():chromium.launch({channel:'msedge'}));
  try {
    const page=await browser.newPage({viewport:{width:phone?390:1366,height:phone?844:900},isMobile:phone,hasTouch:phone,reducedMotion:'reduce'}),errors=[];
    page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(seed=>localStorage.setItem('vanta-1',JSON.stringify({active:0,profiles:[seed]})),seed);
    await page.route('https://api.themoviedb.org/3/**',async route=>{
      const path=new URL(route.request().url()).pathname.replace('/3/',''),match=path.match(/^(movie|tv)\/([0-9]+)$/);
      const id=Number(match?.[2]),type=match?.[1];
      const title=(id,type)=>({id,[type==='tv'?'name':'title']:names[id] || 'Film '+id,poster_path:id===1003596?'/doomsday-fixture.jpg':'/poster-fixture.jpg',release_date:'2026-12-01',first_air_date:'2026-12-01',overview:'Fixture description',genres:[],vote_average:8,credits:{cast:[],crew:[]},similar:{results:[]},recommendations:{results:[]}});
      let body=match?title(id,type):{results:[],total_pages:1};
      if(path.startsWith('discover/')) body={results:[title(693134,'movie')],total_pages:1};
      if(path==='collection/1241') body={id:1241,parts:[]};
      await route.fulfill({json:body});
    });
    await page.route('https://image.tmdb.org/**',route=>route.fulfill({contentType:'image/png',body:fs.readFileSync('public/kip-192.png')}));
    let currentChart=chart;
    await page.route('**/api/popular',route=>route.fulfill({json:{titles:currentChart}}));
    await page.route('**/api/stream/**',route=>route.fulfill({json:{streams:[],complete:true}}));
    await page.goto(base,{waitUntil:'domcontentloaded'});
    const notice=page.getByRole('complementary',{name:'Movie announcement'});
    assert.equal(await notice.count(),0);
    await page.locator('#gate .faces button').first().click();await notice.waitFor();
    await page.waitForFunction(()=>document.querySelector('.releaseAnnouncementPoster')?.src.includes('doomsday-fixture'));
    for(const width of phone?[320,390]:[1366]) {
      await page.setViewportSize({width,height:phone?844:900});
      await page.waitForFunction(width=>{const r=document.getElementById('releaseAnnouncement')?.getBoundingClientRect();return innerWidth===width && r && r.left>=0 && r.right<=width},width);
      const box=await notice.boundingBox();assert.ok(box.y<35);
    }
    await notice.getByRole('button',{name:'Dismiss movie announcement'}).click();
    await page.locator('#kipTopRail .tile').nth(5).waitFor();
    assert.deepEqual(await page.locator('#kipTopRail .tile').evaluateAll(nodes=>nodes.map(n=>n.dataset.key)),chart.map(x=>x.type+'-'+x.id));
    assert.equal(await page.locator('#kipTopRail .chartNumber').count(),6);
    currentChart=[{type:'movie',id:555,score:120},...chart];
    await page.evaluate(async()=>{await kipAudience.popular(true);document.dispatchEvent(new Event('visibilitychange'))});
    await page.waitForFunction(()=>document.querySelector('#kipTopRail .tile')?.dataset.key==='movie-555');
    assert.equal(await page.locator('#kipTopRail .tile').count(),7);
    await page.evaluate(()=>go('search'));assert.equal(await notice.count(),0);
    await page.evaluate(()=>profiles());assert.equal(await notice.count(),0);
    await page.locator('#gate .add').click();await page.fill('#profileName','New viewer');await page.click('#profileForm button');
    await page.getByRole('button',{name:'Skip setup',exact:true}).click();await notice.waitFor();
    await notice.getByRole('button',{name:'Dismiss movie announcement'}).click();
    if(phone) {
      assert.equal(await page.evaluate(()=>getComputedStyle(video).filter),'none');
      assert.deepEqual(errors,[]);
      console.log('WebKit phone passed profile-only poster notice, profile creation, chart growth and ordering. Native video color requires device verification; this WebKit build cannot play the generated test fixture.');
      return;
    }
    // Put a silent generated grayscale pattern through the real HTML video surface.
    const colors=[0,8,16,32,64,128,192,255];
    await page.evaluate(async colors=>{
      const canvas=document.createElement('canvas');canvas.width=640;canvas.height=360;
      const ctx=canvas.getContext('2d');colors.forEach((value,i)=>{ctx.fillStyle='rgb('+value+','+value+','+value+')';ctx.fillRect(i*80,0,80,360)});
      localFilename='Synthetic picture check';player.hidden=false;
      for(const child of player.children) if(child!==video) child.hidden=true;
      video.onvolumechange=null;video.muted=true;video.onloadedmetadata=null;video.loop=true;
      video.srcObject=canvas.captureStream(10);
      await video.play();player.classList.add('idle');
      window.__testCanvas=canvas;
    },colors);
    await page.waitForFunction(()=>video.readyState>=2);
    const styles=await page.evaluate(()=>({filter:getComputedStyle(video).filter,opacity:getComputedStyle(video).opacity,blend:getComputedStyle(video).mixBlendMode,playerFilter:getComputedStyle(player).filter}));
    assert.deepEqual(styles,{filter:'none',opacity:'1',blend:'normal',playerFilter:'none'});
    const shot=await page.screenshot();
    const pixels=await page.evaluate(async encoded=>{
      const img=new Image();img.src='data:image/png;base64,'+encoded;await img.decode();
      const canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height;const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);
      return Array.from({length:8},(_,i)=>Array.from(ctx.getImageData(Math.floor(img.width*(i+.5)/8),Math.floor(img.height/2),1,1).data).slice(0,3));
    },shot.toString('base64'));
    for(const [i,rgb]of pixels.entries()) assert.ok(rgb.every(value=>Math.abs(value-colors[i])<=4),'Grayscale remains intact: '+JSON.stringify({i,rgb,expected:colors[i]}));
    fs.writeFileSync('.local/picture-'+(phone?'phone':'desktop')+'.png',shot);
    assert.deepEqual(errors,[]);
    console.log((phone?'WebKit phone':'Edge desktop')+' passed profile-only poster notice, top chart updates and native grayscale fidelity: '+JSON.stringify(pixels.map(rgb=>rgb[0])));
  } finally {await browser.close()}
}
(async()=>{await suite(false);await suite(true)})().catch(error=>{console.error(error.stack);process.exitCode=1});
