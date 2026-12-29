// Optional browser regression suite. Supply KIP_PLAYWRIGHT_MODULE if Playwright is installed outside this repo.
// Start Vite, then run node tests/browser/personal.cjs. KIP_BASE_URL can target a local build preview.
const {chromium,webkit}=require(process.env.KIP_PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const base=process.env.KIP_BASE_URL || 'http://127.0.0.1:5173';
const title=(id,type='movie')=>({id,[type==='movie'?'title':'name']:type==='tv'?'Harry Potter':'Film '+id,poster_path:'/wuMc08IPKEatf9rnMNXvIDxqP4W.jpg',backdrop_path:null,overview:'A story for this browser test.',genres:[{id:12,name:'Adventure'}],genre_ids:[12],vote_average:8,vote_count:3000,popularity:50,original_language:'en',adult:false,...(type==='movie'?{release_date:id===1003596?'2026-12-16':'2001-11-16',runtime:150,belongs_to_collection:{id:1241,name:'Harry Potter'}}:{first_air_date:'2026-12-25',number_of_seasons:1,seasons:[{season_number:1,name:'Season 1',episode_count:4}],last_episode_to_air:episode(2,'2026-12-28'),next_episode_to_air:episode(3,'2027-01-03')}),credits:{crew:[],cast:[]},similar:{results:[]},recommendations:{results:[]}});
const episode=(n,day)=>({id:100+n,season_number:1,episode_number:n,air_date:day,name:'Test episode '+n,overview:'A hidden spoiler',runtime:50,still_path:null});
const seed={name:'Tester',photo:0,list:[],history:[],reduce:true,trailers:false,intro:false};
const movies=[671,672,673,674,675,767,12444,12445],beasts=[259316,338952,338953];

async function suite(engine,phone) {
  const browser=await engine.launch(engine===chromium?{headless:true,channel:'msedge'}:{headless:true});
  const errors=[];
  try {
    const page=await browser.newPage({viewport:phone?{width:390,height:844}:{width:1366,height:900},...(phone?{isMobile:true,hasTouch:true}:{}),reducedMotion:'reduce'});
    page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(({seed,phone})=>{if(!localStorage.getItem('vanta-1')) localStorage.setItem('vanta-1',JSON.stringify({active:0,profiles:[seed]}));if(phone) Object.defineProperty(navigator,'standalone',{value:true})},{seed,phone});
    await page.route('https://api.themoviedb.org/3/**',async route=>{
      const url=new URL(route.request().url()),p=url.pathname.replace('/3/','');
      let body={results:[]};
      if(p==='tv/224377') body=title(224377,'tv');
      else if(p==='tv/224377/season/1') body={season_number:1,episodes:[episode(1,'2026-12-25'),episode(2,'2026-12-28'),episode(3,'2027-01-03'),episode(4,null)]};
      else if(p==='collection/1241') body={id:1241,name:'Harry Potter',overview:'The original collection.',parts:movies.map((id,i)=>({...title(id),release_date:(2001+i)+'-11-16'}))};
      else if(p==='collection/435259') body={id:435259,name:'Fantastic Beasts',parts:beasts.map((id,i)=>({...title(id),release_date:(2016+i*2)+'-11-16'}))};
      else if(/^movie\/\d+$/.test(p)) body=title(Number(p.split('/')[1]));
      else if(p.startsWith('discover/') || p.startsWith('trending/')) body={results:(p.includes('/tv')?[title(224377,'tv')]:movies.map(id=>title(id))),total_pages:1};
      await route.fulfill({json:body});
    });
    await page.route('**/api/stream/**',r=>r.fulfill({json:{servers:[],loading:false}}));
    await page.goto(base,{waitUntil:'domcontentloaded'});
    await page.locator('#gate .faces button').first().click();
    await page.waitForFunction(()=>document.getElementById('gate').hidden && !!window.kipFeatures);
    await page.locator('.updatesPrompt').waitFor();
    await page.getByRole('button',{name:'Not now',exact:true}).click();
    await page.waitForFunction(()=>!document.getElementById('modal').open);
    assert.equal(await page.evaluate(()=>user.lastUpdatePrompted),'2026-12-29-startup');
    assert.equal(await page.evaluate(()=>user.lastUpdateSeen),undefined);
    await page.evaluate(async()=>{track(await api('tv/224377'),'tv');await details('tv-224377')});
    await page.locator('.followShow').click();
    assert.equal(await page.getByRole('button',{name:'Favorite',exact:true}).count(),0);
    assert.equal(await page.getByRole('button',{name:'Mark watched',exact:true}).count(),0);
    await page.getByRole('button',{name:'Love',exact:true}).click();
    assert.equal(await page.evaluate(()=>user.following[0].key),'tv-224377');
    assert.equal(await page.evaluate(()=>user.ratings['tv-224377'].value),3);
    await page.evaluate(()=>dismiss());await page.waitForFunction(()=>!document.getElementById('modal').open);
    await page.locator('#followedEpisodes .tile').waitFor();
    assert.equal(await page.locator('#followedEpisodes .tile').count(),1);
    assert.equal(await page.locator('.personalHomeTools').count(),0);
    await page.evaluate(()=>dropdown('discovery'));
    await page.getByRole('button',{name:'Release calendar',exact:true}).click();
    await page.locator('#personalCalendar').waitFor();
    await page.evaluate(()=>dismiss());await page.waitForFunction(()=>!document.getElementById('modal').open);
    await page.getByRole('button',{name:/Notifications/}).click();
    await page.locator('#noticeBody .noticeRow').first().waitFor();
    assert.equal(await page.locator('#noticeBody .noticeRow').count(),2);
    await page.getByRole('button',{name:'Mark all as read'}).click();
    await page.waitForFunction(()=>document.querySelectorAll('#noticeBody .noticeRow.read').length===2);
    assert.equal(await page.locator('#followedEpisodes .tile').count(),1);
    await page.getByRole('button',{name:'Mark S1 E2 watched',exact:true}).click();
    await page.waitForFunction(()=>document.querySelectorAll('#noticeBody .noticeRow').length===1);
    assert.equal(await page.evaluate(()=>user.episodeWatched['tv-224377']['1x2']),true);
    assert.equal(await page.evaluate(()=>user.episodeProgress?.['tv-224377']?.['1x2']),undefined);
    await page.getByRole('button',{name:'Undo',exact:true}).click();
    await page.waitForFunction(()=>document.querySelectorAll('#noticeBody .noticeRow').length===2);
    assert.equal(await page.evaluate(()=>user.episodeWatched['tv-224377']['1x2']),undefined);
    await page.getByRole('button',{name:'Mark S1 E2 watched',exact:true}).click();
    await page.waitForFunction(()=>document.querySelectorAll('#noticeBody .noticeRow').length===1);
    await page.getByRole('button',{name:'Mark S1 E1 watched',exact:true}).click();
    await page.waitForFunction(()=>document.querySelectorAll('#noticeBody .noticeRow').length===0 && !document.getElementById('followedEpisodes'));
    await page.locator('.calendarLink').click();
    await page.locator('#personalCalendar .calendarDay').first().waitFor();
    assert.equal(await page.locator('#personalCalendar .noticeRow').count(),2);
    await page.getByRole('button',{name:'Next month',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('#calendarMonth')?.textContent.includes('2027') && document.querySelector('#personalCalendar .noticeRow'));
    assert.match(await page.locator('#personalCalendar').innerText(),/Coming/);
    assert.equal(await page.locator('#personalCalendar .noticeRow').count(),1);
    assert.ok(!(await page.locator('#personalCalendar').innerText()).includes('Episode 4'));
    await page.locator('#personalCalendar .noticeRow').click();
    await page.locator('#episodes').waitFor();
    await page.waitForFunction(()=>!document.querySelector('#episodes .skeleton'));
    assert.equal(await page.locator('#episodes button[onclick*="1x3"]').count(),0);
    await page.locator('.franchiseLink').click();
    await page.locator('#franchiseTitles .tile').first().waitFor();
    assert.equal(await page.locator('#franchiseTitles .tile').count(),12);
    await page.getByRole('combobox',{name:'Collection order'}).selectOption('story');
    assert.ok((await page.locator('#franchiseTitles .card').first().getAttribute('onclick')).includes('movie-259316'));
    if(phone) {
      const size=await page.evaluate(()=>({width:innerWidth,doc:document.documentElement.scrollWidth,modal:modal.getBoundingClientRect().toJSON()}));
      assert.ok(size.doc<=size.width);assert.ok(size.modal.left>=0 && size.modal.right<=size.width);
    }
    await page.evaluate(async()=>{
      const d={id:1003596,title:'Avengers: Doomsday',release_date:'2026-12-16',overview:'Test theatrical release',genres:[],vote_average:8,
        release_dates:{results:[{iso_3166_1:'US',release_dates:[{type:3,release_date:'2026-12-18T00:00:00.000Z'}]}]},'watch/providers':{results:{}}};
      track(d,'movie');
      // Seed only this deterministic release metadata response in the host API cache.
      cache.set('movie/1003596'+JSON.stringify({append_to_response:'release_dates,watch/providers'}),Promise.resolve(d));
      await details('movie-1003596');
    });
    await page.locator('.qualityNotice').waitFor();
    assert.match(await page.locator('.qualityNotice').innerText(),/CAM likely/);
    assert.match(await page.locator('.qualityNotice').innerText(),/isn’t guaranteed/);
    assert.equal(await page.locator('#detailMeta .camBadge').count(),1);
    assert.equal(await page.locator('.qualityNotice small').count(),0);
    assert.ok(!(await page.locator('.qualityNotice').innerText()).includes('Release data via'));
    await page.evaluate(()=>dismiss());await page.waitForFunction(()=>!document.getElementById('modal').open);
    await page.evaluate(()=>dropdown('user'));
    assert.equal(await page.locator('#menu .updateNew').count(),1);
    await page.locator('#menu button').filter({hasText:'What’s new'}).click();
    await page.locator('.updatesPanel .updateEntry').first().waitFor();
    assert.equal(await page.locator('.updatesPanel .updateEntry').count(),2);
    if(phone) {
      const size=await page.evaluate(()=>({width:innerWidth,modal:modal.getBoundingClientRect().toJSON()}));
      assert.ok(size.modal.left>=0 && size.modal.right<=size.width);
    }
    assert.equal(await page.evaluate(()=>user.lastUpdateSeen),'2026-12-29-startup');
    await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.getElementById('modal').open);
    await page.evaluate(()=>dropdown('user'));
    assert.equal(await page.locator('#menu .updateNew').count(),0);
    await page.evaluate(()=>menu.hidden=true);
    await page.locator('footer button').filter({hasText:'What’s new'}).click();
    await page.locator('.updatesPanel').waitFor();
    await page.evaluate(()=>settings('profile'));
    const downloadPromise=page.waitForEvent('download');
    await page.getByRole('button',{name:'Download backup'}).click();
    const download=await downloadPromise;
    const backup=JSON.parse(await fs.readFile(await download.path(),'utf8'));
    assert.equal(backup.profile.following[0].key,'tv-224377');assert.equal(backup.profile.ratings['tv-224377'].value,3);
    assert.equal(backup.profile.episodeWatched['tv-224377']['1x2'],true);
    await page.locator('#profileBackupFile').setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from('{broken')});
    await page.waitForFunction(()=>document.getElementById('backupStatus')?.textContent.includes('valid JSON'));
    assert.equal(await page.evaluate(()=>state.profiles.length),1);
    await page.locator('#profileBackupFile').setInputFiles({name:'kip.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});
    await page.getByRole('button',{name:'Restore as new profile'}).click();
    assert.equal(await page.evaluate(()=>state.profiles.length),2);
    assert.equal(await page.evaluate(()=>state.active),0);
    assert.equal(await page.evaluate(()=>state.profiles[1].following[0].key),'tv-224377');
    await page.evaluate(()=>go('list'));
    await page.getByRole('button',{name:'Following',exact:true}).click();
    assert.equal(await page.locator('#results .tile').count(),1);
    await page.reload({waitUntil:'domcontentloaded'});
    await page.locator('#gate .faces button').first().click();
    await page.waitForFunction(()=>document.getElementById('gate').hidden && !!document.getElementById('personalHome'));
    assert.equal(await page.locator('#followedEpisodes').count(),0);
    assert.equal(await page.locator('.updatesPrompt').count(),0);
    assert.equal(await page.evaluate(()=>user.ratings['tv-224377'].value),3);
    assert.equal(await page.evaluate(()=>user.episodeWatched['tv-224377']['1x2']),true);
    assert.equal(await page.evaluate(()=>state.profiles.length),2);
    assert.deepEqual(errors,[]);
    console.log((phone?'WebKit phone PWA':'Edge desktop')+' passed follow, notifications, calendar, unreleased-episode guard, franchise order, backup restore, persistence and layout checks.');
  } finally {await browser.close()}
}
(async()=>{await suite(chromium,false);await suite(webkit,true)})().catch(e=>{console.error(e.stack);process.exitCode=1});
