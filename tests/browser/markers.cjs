// Exercise the existing player and real media events with seekable, silent PCM fixtures.
const {chromium}=require(process.env.KIP_PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict');
const base=process.env.KIP_BASE_URL || 'http://127.0.0.1:5174';
function wav(duration) {
  const bytes=Buffer.alloc(44+duration*16000);
  bytes.write('RIFF');bytes.writeUInt32LE(bytes.length-8,4);bytes.write('WAVEfmt ',8);
  bytes.writeUInt32LE(16,16);bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22);
  bytes.writeUInt32LE(8000,24);bytes.writeUInt32LE(16000,28);bytes.writeUInt16LE(2,32);
  bytes.writeUInt16LE(16,34);bytes.write('data',36);bytes.writeUInt32LE(bytes.length-44,40);
  return bytes;
}
(async()=>{
  const browser=await chromium.launch({channel:'msedge'});
  try {
    const page=await browser.newPage({reducedMotion:'reduce'});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.name));page.setDefaultTimeout(5500);
    const show={id:1396,key:'tv-1396',type:'tv',title:'Fixture'};
    await page.addInitScript(show=>localStorage.setItem('vanta-1',JSON.stringify({active:0,profiles:[{
      name:'Tester',intro:false,history:[],list:[show],captionsOff:true,autoNext:true,volume:0
    }]})),show);
    await page.route('https://api.themoviedb.org/**',r=>r.fulfill({json:{results:[],imdb_id:'tt0903747',
      episodes:[2,3].map(episode_number=>({episode_number,season_number:1,name:'Test',air_date:'2020-01-01'}))}}));
    await page.route('https://image.tmdb.org/**',r=>r.abort());
    await page.route('**/api/**',r=>r.fulfill({json:{streams:[8,13].map(n=>({url:base+'/fixture-'+n+'.wav'}))}}));
    await page.route('**/fixture-*.wav',r=>{
      const bytes=wav(r.request().url().endsWith('8.wav')?8:13);
      const from=Number(r.request().headers().range?.match(/bytes=(\d+)/)?.[1] || 0);
      return r.fulfill({status:206,headers:{'Content-Range':'bytes '+from+'-'+(bytes.length-1)+'/'+bytes.length,'Accept-Ranges':'bytes'},contentType:'audio/wav',body:bytes.subarray(from)});
    });
    const range=(start_sec,end_sec)=>({start_sec,end_sec,confidence:1});
    await page.route('**/episode-markers?*',r=>r.fulfill({json:r.request().url().endsWith('episode=2') ? {
      imdb_id:'tt0903747',media_type:'tv',season:1,episode:2,intro:range(1,2),outro:range(5,8),post_credits:range(6,7)
    } : {}}));
    await page.goto(base,{waitUntil:'domcontentloaded'});
    await page.locator('.faces button').first().click();
    await page.getByText('Not now',{exact:true}).click();
    await page.waitForFunction(()=>!modal.open);
    const play=async()=>{
      await page.evaluate(()=>start('tv-1396','1x2',true));
      await page.waitForFunction(()=>video.duration===8 && !video.paused && kipMarkers.introEnd()===2);
    };
    const seek=async time=>{
      await page.evaluate(t=>{video.pause();video.currentTime=t},time);
      await page.waitForFunction(t=>!video.seeking && Math.abs(video.currentTime-t)<.02,time);
    };
    const prompt=page.locator('#upNext');
    await play();await seek(1.2);await prompt.getByText('Skip intro').click();
    await page.waitForFunction(()=>!video.seeking && video.currentTime===2 && nextBox.hidden);
    await seek(5.2);await prompt.getByText('Next episode',{exact:true}).first().waitFor();
    await seek(6.2);assert.ok(await prompt.isHidden());
    await seek(5.3);await prompt.getByText('Dismiss').click();
    await seek(5.7);assert.ok(await prompt.isHidden());
    await page.evaluate(()=>video.play());await page.waitForFunction(()=>video.ended);
    assert.equal(await page.evaluate(()=>episode),'1x2');
    await play();await seek(5.2);
    await page.evaluate(()=>setSleep(-1));assert.ok(await prompt.isHidden());
    await page.evaluate(()=>{clearSleep();playStreamAt(1)});
    await page.waitForFunction(()=>video.duration===13 && !video.paused);
    await seek(1.25);assert.ok(await prompt.isHidden());
    await seek(5.5);assert.ok(await prompt.isHidden());
    await page.locator('#file').setInputFiles({name:'test.wav',mimeType:'audio/wav',buffer:wav(8)});
    await page.waitForFunction(()=>video.duration===8 && !video.paused);
    await seek(1.25);assert.ok(await prompt.isHidden());
    assert.ok(await page.evaluate(()=>!nextEpisode && !kipMarkers.introEnd()));
    await play();await seek(5.2);await prompt.waitFor();
    assert.equal(await page.evaluate(()=>episode),'1x2');
    await seek(7.7);await page.evaluate(()=>video.play());
    await page.waitForFunction(()=>episode==='1x3' && !video.paused);
    await seek(1.25);assert.ok(await prompt.isHidden());
    assert.deepEqual(errors,[]);
    console.log('Seek, dismiss, sleep, different cut, local file, post-credits, autoplay and missing timestamps passed.');
  } finally {await browser.close()}
})().catch(e=>{console.error(e.name,e.message.split(/[?\n]/)[0].slice(0,120),e.stack.split('\n').filter(l=>l.includes('markers.cjs:')).join(' '));process.exitCode=1});
