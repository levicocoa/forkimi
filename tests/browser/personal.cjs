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

async function checkPotterCollection(page) {
  const row=page.locator('.row:has(#potterRail)');
  const titles=row.locator('#potterRail .tile');
  const order=async()=>titles.evaluateAll(tiles=>tiles.map(tile=>tile.dataset.key));
  const expected=['tv-224377',...movies.map(id=>'movie-'+id)];
  await row.scrollIntoViewIfNeeded();
  await titles.nth(8).waitFor({state:'attached'});
  await row.getByRole('heading',{name:'Harry Potter Collection',exact:true}).waitFor();
  assert.deepEqual(await order(),expected);
  const sky=row.locator('.potterSky');
  await sky.waitFor();
  assert.ok(await sky.evaluate(el=>el.getAnimations({subtree:true}).every(a=>a.playState!=='running')),
    'Reduced motion leaves the collection artwork still');
  const fits=()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth);
  assert.ok(await fits(),'Collection stays inside the page');
  await titles.first().locator('.card').click();
  await page.locator('#modal.titleSheet #episodes').waitFor();
  assert.equal(await page.evaluate(()=>history.state.titleKey),'tv-224377');
  await page.locator('#modal .backTitle').click();
  await page.waitForFunction(()=>!document.getElementById('modal').open);
  const expand=row.locator('.seeAll');
  await expand.click();
  assert.equal(await expand.getAttribute('aria-expanded'),'true');
  assert.deepEqual(await order(),expected);
  assert.ok(await fits(),'Expanded collection stays inside the page');
  await expand.click();
  assert.equal(await expand.getAttribute('aria-expanded'),'false');
  assert.deepEqual(await order(),expected);
  await page.evaluate(()=>scrollTo(0,0));
}

async function suite(engine,phone,installed=phone) {
  const browser=await engine.launch(engine===chromium?{headless:true,channel:'msedge'}:{headless:true});
  const errors=[];
  try {
    const page=await browser.newPage({viewport:phone?{width:390,height:844}:{width:1366,height:900},...(phone?{isMobile:true,hasTouch:true}:{}),reducedMotion:'reduce'});
    page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));
    await page.clock.setFixedTime(new Date('2026-12-29T12:00:00'));
    await page.addInitScript(({seed,installed})=>{if(!localStorage.getItem('vanta-1')) localStorage.setItem('vanta-1',JSON.stringify({active:0,profiles:[seed]}));if(installed) Object.defineProperty(navigator,'standalone',{value:true})},{seed,installed});
    await page.route('https://api.themoviedb.org/3/**',async route=>{
      const url=new URL(route.request().url()),p=url.pathname.replace('/3/','');
      let body={results:[]};
      if(p==='tv/224377') body=title(224377,'tv');
      else if(p==='tv/224377/season/1') body={season_number:1,episodes:[episode(1,'2026-12-25'),episode(2,'2026-12-28'),episode(3,'2027-01-03'),episode(4,null)]};
      else if(p==='collection/1241') body={id:1241,name:'Harry Potter',overview:'The original collection.',parts:movies.map((id,i)=>({...title(id),release_date:(2001+i)+'-11-16'})).reverse()};
      else if(p==='collection/435259') body={id:435259,name:'Fantastic Beasts',parts:beasts.map((id,i)=>({...title(id),release_date:(2016+i*2)+'-11-16'}))};
      else if(/^movie\/\d+$/.test(p)) body=title(Number(p.split('/')[1]));
      else if(p.startsWith('discover/') || p.startsWith('trending/')) body={results:(p.includes('/tv')?[title(224377,'tv')]:movies.map(id=>title(id))),total_pages:1};
      await route.fulfill({json:body});
    });
    await page.route('**/api/stream/**',r=>r.fulfill({json:{servers:[],loading:false}}));
    await page.goto(base,{waitUntil:'domcontentloaded'});
    const announcement=page.getByRole('complementary',{name:'Movie announcement'});
    assert.equal(await announcement.count(),0);
    await page.locator('#gate .faces button').first().click();
    await page.waitForFunction(()=>document.getElementById('gate').hidden && !!window.kipFeatures);
    await page.locator('.updatesPrompt').waitFor();
    await page.getByRole('button',{name:'Not now',exact:true}).click();
    await page.waitForFunction(()=>!document.getElementById('modal').open);
    await announcement.waitFor();
    await announcement.locator('strong').waitFor();
    assert.match(await announcement.innerText(),/Avengers: Doomsday/);
    assert.match(await announcement.innerText(),/4K UHD following leaks/);
    const box=await announcement.boundingBox();
    assert.ok(box && box.y<35 && box.x>=0 && box.x+box.width<=(phone?390:1366));
    await announcement.getByRole('button',{name:'Dismiss movie announcement'}).click();
    assert.equal(await page.evaluate(()=>user.lastUpdatePrompted),'2026-12-31-winter');
    assert.equal(await page.evaluate(()=>user.lastUpdateSeen),undefined);
    await checkPotterCollection(page);
    if(phone) {
      const tabs=page.getByRole('navigation',{name:'App tabs'});
      assert.ok(await tabs.isVisible());assert.equal(await tabs.locator('button').count(),4);
      await tabs.getByRole('button',{name:'Search',exact:true}).click();
      await page.locator('#query').fill('Harry');
      await tabs.getByRole('button',{name:'Home',exact:true}).click();
      await tabs.getByRole('button',{name:'Search',exact:true}).click();
      assert.equal(await page.locator('#query').inputValue(),'Harry');
      await tabs.getByRole('button',{name:'Home',exact:true}).click();
      await page.getByRole('button',{name:'Browse',exact:true}).click();
      assert.ok(await page.locator('.appChannels').isVisible());
      await page.locator('.appChannels').getByRole('button',{name:'TV Shows',exact:true}).click();
      await tabs.getByRole('button',{name:'Home',exact:true}).click();
      const anime=tabs.getByRole('button',{name:'Anime',exact:true});
      await anime.focus();await page.keyboard.press('Enter');
      assert.equal(await anime.getAttribute('aria-current'),'page');
      assert.ok(await anime.evaluate(el=>el===document.activeElement));
      assert.equal(await tabs.locator('[aria-current=page]').count(),1);
      for(const [width,height] of [[320,568],[360,844],[390,844],[430,844],[768,844],[568,320],[844,390]]) {
        await page.setViewportSize({width,height});
        await page.waitForTimeout(100);
        const layout=await page.evaluate(()=>({width:innerWidth,doc:document.documentElement.scrollWidth,padding:getComputedStyle(document.documentElement).padding,
          buttons:[...document.querySelectorAll('#header .brand,#header .browseTab,#header .tools>button')].filter(e=>e.getBoundingClientRect().width).map(e=>e.getBoundingClientRect().toJSON())}));
        assert.equal(layout.padding,'0px');assert.ok(layout.doc<=layout.width);
        assert.ok(layout.buttons.every(r=>r.left>=0 && r.right<=layout.width));
        assert.ok(layout.buttons.every((r,i)=>i===0 || r.left>=layout.buttons[i-1].right));
        const dock=await tabs.evaluate(nav=>{
          const all=[...nav.querySelectorAll('button')];
          return all.map(button=>{
            const r=button.getBoundingClientRect();
            const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
            return button.contains(hit) && r.width>=44 && r.height>=44 && r.left>=0 && r.top>=0 &&
              r.right<=innerWidth && r.bottom<=innerHeight && button.scrollWidth<=button.clientWidth+1;
          });
        });
        assert.deepEqual(dock,[true,true,true,true],width+'x'+height+' dock tap targets');
        if(width===320 || height===320) {
          await page.evaluate(()=>scrollTo(0,document.documentElement.scrollHeight));
          await page.waitForFunction(()=>document.querySelector('footer').getBoundingClientRect().bottom<=document.getElementById('dock').getBoundingClientRect().top);
          await page.locator('footer .toTop').click();
          await page.waitForFunction(()=>scrollY===0);
          assert.ok(await page.locator('#header .brand').evaluate(el=>el===document.activeElement));
          const browse=page.locator('#header .browseTab');
          await browse.focus();await page.keyboard.press('Enter');
          await page.waitForFunction(()=>document.querySelector('.browseTab').getAttribute('aria-expanded')==='true');
          const menuBox=await page.locator('#menu').boundingBox();
          assert.ok(menuBox.x>=0 && menuBox.x+menuBox.width<=width && menuBox.y+menuBox.height<=(await tabs.boundingBox()).y);
          await page.keyboard.press('Escape');
          await page.waitForFunction(()=>document.querySelector('.browseTab').getAttribute('aria-expanded')==='false');
          assert.ok(await browse.evaluate(el=>el===document.activeElement));
        }
      }
      await page.setViewportSize({width:390,height:844});
      await tabs.getByRole('button',{name:'Home',exact:true}).click();
    } else assert.ok(await page.locator('#dock').isHidden());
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
    await page.locator('#detailMeta .uhdBadge').waitFor();
    assert.equal(await page.locator('#detailMeta .uhdBadge').innerText(),'4K UHD');
    assert.equal(await page.locator('#detailMeta .camBadge,.qualityNotice').count(),0);
    await page.evaluate(async()=>{
      const d={id:1170608,title:'Dune: Part Three',release_date:'2026-12-15',overview:'A recent release',genres:[],vote_average:8,
        release_dates:{results:[{iso_3166_1:'CA',release_dates:[{type:3,release_date:'2026-12-18T00:00:00.000Z'}]}]},
        'watch/providers':{results:{CA:{buy:[{provider_id:140,provider_name:'CosmoGo'}]}}}};
      track(d,'movie');cache.set('movie/1170608'+JSON.stringify({append_to_response:'release_dates,watch/providers'}),Promise.resolve(d));
      await details('movie-1170608');
    });
    await page.locator('.qualityNotice').waitFor();
    assert.equal(await page.locator('#detailMeta .camBadge').count(),1);
    assert.equal(await page.locator('.availabilityInfo').count(),0);
    assert.ok(!(await page.locator('#modal').innerText()).includes('CosmoGo'));
    await page.evaluate(async()=>{
      const d={id:1300968,title:'The Hunger Games: Sunrise on the Reaping',release_date:'2026-11-18',overview:'A digitally released film',genres:[],vote_average:8,
        release_dates:{results:[{iso_3166_1:'US',release_dates:[{type:3,release_date:'2026-11-18T00:00:00.000Z'},{type:4,release_date:'2026-12-28T00:00:00.000Z'}]}]},
        'watch/providers':{results:{CA:{buy:[{provider_id:140,provider_name:'CosmoGo'}]}}}};
      track(d,'movie');cache.set('movie/1300968'+JSON.stringify({append_to_response:'release_dates,watch/providers'}),Promise.resolve(d));
      await details('movie-1300968');await kipRelease.check(library.get('movie-1300968'));
    });
    assert.equal(await page.locator('#detailMeta .camBadge').count(),0);
    assert.equal(await page.locator('.qualityNotice,.availabilityInfo').count(),0);
    await page.evaluate(async()=>{
      const d={id:999991,title:'Digital release fixture',release_date:'2026-12-15',overview:'A listed future digital release',genres:[],vote_average:8,
        release_dates:{results:[{iso_3166_1:'US',release_dates:[{type:3,release_date:'2026-12-18T00:00:00.000Z'},{type:4,release_date:'2027-01-30T00:00:00.000Z'}]}]},'watch/providers':{results:{}}};
      track(d,'movie');cache.set('movie/999991'+JSON.stringify({append_to_response:'release_dates,watch/providers'}),Promise.resolve(d));
      await details('movie-999991');
    });
    await page.locator('.qualityNotice summary').click();
    assert.equal(await page.locator('.digitalCountdown').count(),0);
    assert.ok(!(await page.locator('.qualityNotice').innerText()).includes('2027-01-30'));
    assert.equal(await page.locator('#detailMeta .camBadge').count(),1);
    await page.evaluate(()=>dismiss());await page.waitForFunction(()=>!document.getElementById('modal').open);
    // Mock the media engine. No film or third-party media URL is fetched by this regression check.
    await page.evaluate(()=>{
      window.__qualityOriginal={Hls:window.Hls,play:video.play};
      window.Hls=class {
        static isSupported(){return true}
        static Events={MANIFEST_PARSED:'manifest',LEVEL_SWITCHED:'level',ERROR:'error'};
        static ErrorTypes={MEDIA_ERROR:'media',NETWORK_ERROR:'network'};
        constructor(){this.levels=[];this.currentLevel=-1;this.events={}}
        on(name,fn){this.events[name]=fn}
        loadSource(){} attachMedia(){} startLoad(){} destroy(){}
      };
      video.play=()=>Promise.resolve();player.hidden=false;
      currentStreams=buildCandidateList([{url:'https://fixture.invalid/master.m3u8',quality:'4K',provider:'Test server',type:'hls'}]);currentStreamIdx=0;
      loadVideo(currentStreams[0].url,true,currentStreams[0]);
      playerOptions('quality',true);
    });
    assert.equal(await page.locator('.qualityCurrent').innerText(),'Reported up to 2160p');
    await page.evaluate(()=>{hls.levels=[{height:1080,bitrate:3000000}];hls.events.manifest()});
    assert.equal(await page.locator('.qualityCurrent').innerText(),'Up to 1080p');
    assert.match(await page.locator('#playerMenu').innerText(),/Server reported up to 2160p. Its compatible playlist tops out at 1080p/);
    await page.evaluate(()=>hls.events.level(null,{level:0}));
    assert.equal(await page.locator('.qualityCurrent').innerText(),'1080p');
    await page.evaluate(()=>{resetMedia();player.hidden=true;window.Hls=__qualityOriginal.Hls;video.play=__qualityOriginal.play;delete window.__qualityOriginal});
    await page.evaluate(()=>dropdown('user'));
    assert.equal(await page.locator('#menu .updateNew').count(),1);
    await page.locator('#menu button').filter({hasText:'What’s new'}).click();
    await page.locator('.updatesPanel .updateEntry').first().waitFor();
    assert.equal(await page.locator('.updatesPanel .updateEntry').count(),5);
    if(phone) {
      const size=await page.evaluate(()=>({width:innerWidth,modal:modal.getBoundingClientRect().toJSON()}));
      assert.ok(size.modal.left>=0 && size.modal.right<=size.width);
    }
    assert.equal(await page.evaluate(()=>user.lastUpdateSeen),'2026-12-31-winter');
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
    assert.equal(await announcement.count(),0);
    await page.locator('#gate .faces button').first().click();
    await announcement.waitFor();
    await announcement.getByRole('button',{name:'Dismiss movie announcement'}).click();
    await page.waitForFunction(()=>document.getElementById('gate').hidden && !!document.getElementById('personalHome'));
    assert.equal(await page.locator('#followedEpisodes').count(),0);
    assert.equal(await page.locator('.updatesPrompt').count(),0);
    assert.equal(await page.evaluate(()=>user.ratings['tv-224377'].value),3);
    assert.equal(await page.evaluate(()=>user.episodeWatched['tv-224377']['1x2']),true);
    assert.equal(await page.evaluate(()=>state.profiles.length),2);
    assert.deepEqual(errors,[]);
    console.log((phone?'WebKit phone '+(installed?'PWA':'browser'):'Edge desktop')+' passed navigation, Home collection, release availability, follow, notifications, calendar, unreleased-episode guard, franchise order, backup restore, persistence and layout checks.');
  } finally {await browser.close()}
}
(async()=>{await suite(chromium,false);await suite(webkit,true);await suite(webkit,true,false)})().catch(e=>{console.error(e.stack);process.exitCode=1});
