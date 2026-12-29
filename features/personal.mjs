import {dayNumber,newLabel,releaseEvents,ratingSeed,sortFranchise,readBackup,makeBackup,episodeWatched,markEpisodeWatched} from './model.mjs';
import './personal.css';

// The host keeps playback, navigation and profile persistence authoritative.
export function installPersonal(b) {
  const {$,esc,icon,api,track,img,cards,show,save,notify}=b;
  const data=new WeakMap(), latest=new Map();
  let panelTicket=0, newsTab='personal', calendarOffset=0, franchiseItems=[], franchiseTitle='', franchiseStory=[], lastWatched;
  const owner=()=>b.profile();
  const today=()=>b.today();
  const short=day=>new Date(day+'T12:00:00').toLocaleDateString(undefined,{month:'short',day:'numeric'});
  const dated=day=>new Date(day+'T12:00:00').toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'});
  const following=p=>p.following || [];
  const titles=p=>[...new Map([...following(p),...p.list].map(x=>[x.key,x])).values()];
  const unwatched=(p,e)=>!e.code || !episodeWatched(p,e.key,e.code);
  const unseen=(p,e)=>!(p.notificationRead || []).includes(e.id) && unwatched(p,e);
  const button=(text,action,active=false)=>'<button aria-pressed="'+active+'" onclick="kipFeatures.'+action+'">'+text+'</button>';

  async function schedule(p,force=false,scope='all') {
    const selected=scope==='following'?following(p):titles(p);
    const signature=selected.map(x=>x.key).sort().join(',')+today();
    if(!data.has(p)) data.set(p,new Map());
    const cache=data.get(p),cached=cache.get(scope);
    if(!force && cached?.signature===signature) return cached.promise;
    const promise=(async()=>{
      const events=[], failures=[], items=selected;
      for(let i=0;i<items.length;i+=4) await Promise.all(items.slice(i,i+4).map(async item=>{
        try {
          const d=await api(item.type+'/'+item.id,{},force || !!cached);
          if(Number(d.id)!==Number(item.id) || !(d.title || d.name)) throw Error('Title unavailable');
          const x=track(d,item.type);
          if(item.type==='movie') {
            const distance=dayNumber(d.release_date)-dayNumber(today());
            if(distance>=-14 && distance<=90) events.push({id:x.key+':movie',key:x.key,item:x,day:d.release_date,released:distance<=0});
            return;
          }
          if(d.last_episode_to_air) {
            const e=d.last_episode_to_air;
            latest.set(x.key,{day:e.air_date,code:e.season_number+'x'+e.episode_number});
          }
          const seasons=[...new Set([d.last_episode_to_air?.season_number,d.next_episode_to_air?.season_number])].filter(n=>Number.isInteger(n) && n>0);
          const seasonData=await Promise.all(seasons.map(async n=>{
            try {return await api('tv/'+x.id+'/season/'+n,{},force || !!cached)} catch {failures.push(x.key);return {}}
          }));
          events.push(...releaseEvents(x,d,seasonData,today()));
        } catch {failures.push(item.key)}
      }));
      return {events:events.sort((a,b)=>a.day.localeCompare(b.day)||a.item.title.localeCompare(b.item.title)),failures};
    })();
    cache.set(scope,{signature,promise});
    return promise;
  }
  function controls(k) {
    const x=b.library.get(k);
    if(!x) return '';
    const p=owner(), followed=following(p).some(t=>t.key===k), rating=p.ratings?.[k]?.value;
    return '<div class="personalControls">'+(x.type==='tv'?'<button class="followShow" data-follow="'+k+'" aria-pressed="'+followed+'" onclick="kipFeatures.follow(\''+k+'\')">'+icon(followed?'check':'bell',16)+(followed?'Following':'Follow series')+'</button>':'')+
      '<div class="titleRatings" role="group" aria-label="Your rating">'+[[1,'Dislike'],[2,'Like'],[3,'Love']].map(([v,label])=>'<button title="'+label+'" aria-label="'+label+'" aria-pressed="'+(v===rating)+'" onclick="kipFeatures.rate(\''+k+'\','+v+')">'+(v===3?icon('heart',15):'<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" '+(v===1?'style="transform:rotate(180deg)"':'')+' aria-hidden="true"><path d="M7 10v11H3V10zm0 10h11a2 2 0 0 0 2-1.6l1-7A2 2 0 0 0 19 9h-6l1-5a2 2 0 0 0-3-2L7 10"/></svg>')+'<span>'+label+'</span></button>').join('')+'</div></div>';
  }
  function refreshControls(k) {const el=$('personalActions');if(el) el.innerHTML=controls(k)}
  function follow(k) {
    const p=owner(), x=b.library.get(k);
    if(x?.type!=='tv') return;
    const active=following(p).some(t=>t.key===k);
    p.following=active?following(p).filter(t=>t.key!==k):[x,...following(p)];
    save();data.delete(p);refreshControls(k);
    notify(active?'Series unfollowed':'Following '+x.title);refreshHome();
  }
  function rate(k,value) {
    const p=owner();p.ratings ||= {};
    if(p.ratings[k]?.value===value) delete p.ratings[k];
    else p.ratings[k]={value,at:Date.now(),item:b.library.get(k)};
    save();refreshControls(k);
    notify(p.ratings[k] ? ['','You disliked this title','You liked this title','You loved this title'][value] : 'Rating removed');
  }
  function badge(x) {
    const label=newLabel(x,today(),latest.get(x.key),owner()?.episodeProgress,owner()?.episodeWatched);
    return label?'<span class="newBadge">'+label+'</span>':'';
  }
  function updateDot(p,events) {
    if(owner()!==p) return;
    const count=events.filter(e=>e.released && unseen(p,e)).length, el=document.querySelector('.bellButton');
    if(el) {el.classList.toggle('hasNews',count>0);el.setAttribute('aria-label',count?count+' new releases. Notifications':'Notifications')}
  }
  async function refreshBell() {const p=owner();if(p) {const result=await schedule(p,false,'following');updateDot(p,result.events)}}
  function skeleton(label) {return '<div class="personalLoading" role="status">'+esc(label)+'<div class="skeleton"></div><div class="skeleton"></div></div>'}
  function eventRow(e,p,calendar=false) {
    const read=!unseen(p,e), episode=e.code?'Season '+e.season+' · Episode '+e.number:'Movie';
    const watched=e.code && !unwatched(p,e);
    return '<div class="noticeEntry"><button class="noticeRow '+(read?'read':'')+'" data-release="'+e.id+'" onclick="kipFeatures.openEvent(\''+e.id+'\',\''+e.key+'\')">'+
      (e.item.poster?'<img loading="lazy" alt="" src="'+img(e.item.poster,'w185')+'">':'<span class="noticePlaceholder">'+icon('play',20)+'</span>')+
      '<span class="noticeCopy"><strong>'+esc(e.item.title)+'</strong><small>'+esc(episode)+'</small><span class="releaseState">'+(watched?'Watched':e.released?(e.code?'New episode':'Recently released'):'Coming '+short(e.day))+'</span></span>'+
      (calendar?'<time datetime="'+e.day+'">'+short(e.day)+'</time>':(!read&&e.released?'<i class="unreadDot" aria-label="Unread"></i>':icon('right',15)))+'</button>'+
      (e.code && e.released?'<button class="episodeDone" title="'+(watched?'Watched':'Mark watched')+'" aria-label="'+(watched?'Watched':'Mark')+' S'+e.season+' E'+e.number+(watched?'':' watched')+'" '+(watched?'disabled':'onclick="kipFeatures.watched(\''+e.id+'\')"')+'>'+icon('check',16)+'</button>':'')+'</div>';
  }
  function noticeHead() {
    return '<div class="noticeHead"><div><h2>Notifications</h2><p>Keep up with your next watch.</p></div><button class="icon" aria-label="Close notifications" onclick="menu.hidden=true">'+icon('close',18)+'</button></div>'+
      '<div class="noticeTabs">'+button('For you',"news('personal')",newsTab==='personal')+button('New films',"news('films')",newsTab==='films')+'<button class="calendarLink" onclick="kipFeatures.calendar()">'+icon('calendar',16)+'Calendar</button></div><div id="noticeBody" class="noticeBody" role="region" aria-label="Recent releases" aria-live="polite"></div>';
  }
  async function news(tab='personal',force=false) {
    const p=owner(), ticket=++panelTicket;newsTab=tab;b.menu.hidden=false;b.menu.dataset.kind='news';b.menu.className='menu kipNews';
    b.menu.innerHTML=noticeHead();$('noticeBody').innerHTML=skeleton('Checking releases');
    try {
      let result;
      if(tab==='films') {
        const d=await api('discover/movie',{'primary_release_date.gte':new Date((dayNumber(today())-14)*86400000).toISOString().slice(0,10),'primary_release_date.lte':today(),with_original_language:'en','vote_count.gte':30,sort_by:'popularity.desc',include_adult:false});
        result={events:(d.results || []).filter(x=>!x.adult && x.poster_path).slice(0,12).map(d=>{const x=track(d,'movie');return {id:x.key+':movie',key:x.key,item:x,day:d.release_date,released:true}}),failures:[]};
      } else result=await schedule(p,force);
      if(ticket!==panelTicket || owner()!==p || b.menu.hidden || b.menu.dataset.kind!=='news') return;
      const events=result.events.filter(e=>e.released && unwatched(p,e)).sort((a,b)=>b.day.localeCompare(a.day));
      if(tab==='personal') updateDot(p,result.events);
      $('noticeBody').innerHTML=events.length?events.map(e=>eventRow(e,p)).join(''):'<div class="personalEmpty">'+icon('bell',28)+'<h3>'+ (titles(p).length?'You’re all caught up':'Make this yours')+'</h3><p>'+(titles(p).length?'No releases in the last two weeks. Your calendar shows what’s coming.':'Follow a series or save a movie to get its releases here.')+'</p></div>';
      if(result.failures.length) $('noticeBody').insertAdjacentHTML('afterbegin','<p class="personalWarning">Some release dates could not be checked. <button onclick="kipFeatures.news(\'personal\',true)">Retry</button></p>');
      if(events.length) $('noticeBody').insertAdjacentHTML('beforeend','<button class="markRead" onclick="kipFeatures.markRead()">Mark all as read</button>');
      if(lastWatched?.profile===p) $('noticeBody').insertAdjacentHTML('beforeend','<div class="watchedUndo" role="status">Episode marked watched<button onclick="kipFeatures.undoWatched()">Undo</button></div>');
    } catch {if(ticket===panelTicket && owner()===p && $('noticeBody')) $('noticeBody').innerHTML='<div class="personalEmpty"><h3>Releases unavailable</h3><p>Your saved titles are safe.</p><button class="btn" onclick="kipFeatures.news(\''+tab+'\',true)">Try again</button></div>'}
  }
  async function watched(id) {
    const p=owner(),result=await schedule(p),event=result.events.find(e=>e.id===id && e.code && e.released);
    if(owner()!==p || !event || !unwatched(p,event)) return;
    const before={profile:p,event,marked:p.episodeWatched?.[event.key]?.[event.code],read:(p.notificationRead || []).includes(id),history:p.history.find(x=>x.key===event.key && x.episode===event.code)};
    if(!markEpisodeWatched(p,event,today())) return;
    if(save()===false) {restoreWatched(before);return notify('Couldn’t save this change')}
    lastWatched=before;
    b.refreshWatching?.();refreshHome();refreshBell();
    if(!b.menu.hidden && b.menu.dataset.kind==='news') news(newsTab);
    else if($('personalCalendar')) calendar(calendarOffset);
    notify('Episode marked watched');
  }
  function restoreWatched(before) {
    const {profile:p,event:e}=before;
    if(before.marked===undefined) delete p.episodeWatched[e.key][e.code];
    else p.episodeWatched[e.key][e.code]=before.marked;
    if(!before.read) p.notificationRead=p.notificationRead.filter(id=>id!==e.id);
    if(before.history && !p.history.some(x=>x.key===e.key)) p.history.unshift(before.history);
  }
  function undoWatched() {
    if(lastWatched?.profile!==owner()) return;
    const previous=lastWatched;
    restoreWatched(previous);
    if(save()===false) {markEpisodeWatched(owner(),previous.event,today());return notify('Couldn’t save this change')}
    lastWatched=undefined;b.refreshWatching?.();refreshHome();refreshBell();
    if($('personalCalendar')) calendar(calendarOffset);else news(newsTab);
  }
  async function markRead() {
    const p=owner(), ids=[...b.menu.querySelectorAll('.noticeRow')].map(el=>el.dataset.release);
    p.notificationRead=[...new Set([...(p.notificationRead||[]),...ids])].slice(-500);save();
    const result=await schedule(p);updateDot(p,result.events);if(owner()===p) news(newsTab);
  }
  function openEvent(id,k) {
    const p=owner();p.notificationRead=[...new Set([...(p.notificationRead||[]),id])].slice(-500);save();
    b.menu.hidden=true;refreshBell();
    const code=id.slice(id.indexOf(':')+1);
    b.details(k,/^\d+x\d+$/.test(code)?code:undefined);
  }
  async function calendar(offset=0,force=false) {
    b.menu.hidden=true;calendarOffset=offset;
    const p=owner();
    show('<section class="body stack"><div class="calendarIntro"><p>Release calendar</p><h1>Your next watch, lined up.</h1><span>Confirmed dates over the next 90 days and releases from the last two weeks. Based on your saved movies and saved or followed series. Schedules can change.</span></div>'+
      '<div class="calendarTools"><button class="btn" onclick="kipFeatures.calendar(0)">This month</button><div><button class="icon" aria-label="Previous month" onclick="kipFeatures.calendar('+Math.max(0,offset-1)+')" '+(offset===0?'disabled':'')+'>'+icon('left',18)+'</button><strong id="calendarMonth"></strong><button class="icon" aria-label="Next month" onclick="kipFeatures.calendar('+Math.min(3,offset+1)+')" '+(offset===3?'disabled':'')+'>'+icon('right',18)+'</button></div></div><div id="personalCalendar">'+skeleton('Checking your release dates')+'</div></section>',false,'Release calendar');
    const el=$('personalCalendar'),start=new Date(today()+'T12:00:00');start.setDate(1);start.setMonth(start.getMonth()+offset);
    $('calendarMonth').textContent=start.toLocaleDateString(undefined,{month:'long',year:'numeric'});
    const prefix=start.getFullYear()+'-'+String(start.getMonth()+1).padStart(2,'0'),result=await schedule(p,force);
    if(!el.isConnected || owner()!==p) return;
    const events=result.events.filter(e=>e.day.startsWith(prefix)),groups=new Map();
    events.forEach(e=>{if(!groups.has(e.day)) groups.set(e.day,[]);groups.get(e.day).push(e)});
    el.innerHTML=[...groups].map(([day,items])=>'<section class="calendarDay"><h3><time datetime="'+day+'">'+esc(dated(day))+'</time></h3><div>'+items.map(e=>eventRow(e,p,true)).join('')+'</div></section>').join('') || '<div class="personalEmpty">'+icon('calendar',30)+'<h3>No confirmed dates this month</h3><p>'+(titles(p).length?'Followed shows without announced dates will appear below.':'Follow a series or save a movie to build your calendar.')+'</p></div>';
    const scheduled=new Set(result.events.filter(e=>!e.released).map(e=>e.key)),waiting=following(p).filter(x=>!scheduled.has(x.key));
    if(waiting.length) el.insertAdjacentHTML('beforeend','<section class="calendarWaiting"><h3>Following · no upcoming date confirmed</h3><div class="grid">'+cards(waiting)+'</div></section>');
    if(result.failures.length) el.insertAdjacentHTML('afterbegin','<p class="personalWarning">Some titles could not be checked. <button onclick="kipFeatures.calendar('+calendarOffset+',true)">Retry</button></p>');
    if(lastWatched?.profile===p) el.insertAdjacentHTML('beforeend','<div class="watchedUndo" role="status">Episode marked watched<button onclick="kipFeatures.undoWatched()">Undo</button></div>');
  }
  async function home(v) {
    const p=owner(),container=$('rows');
    if(!container) return;
    $('personalHome')?.remove();
    const area=document.createElement('div');area.id='personalHome';
    const resume=$('ongoing')?.closest('section');
    if(resume) resume.after(area);else container.prepend(area);
    area.innerHTML='<div class="personalHomeTools"><button onclick="kipFeatures.calendar()">'+icon('calendar',16)+'Release calendar</button></div>';
    if(!titles(p).length) {updateDot(p,[]);return}
    const result=await schedule(p,false,'following');
    if(!area.isConnected || owner()!==p || v!==b.version()) return;
    updateDot(p,result.events);
    const seen=new Set(),items=result.events.filter(e=>e.code && e.released && following(p).some(x=>x.key===e.key) && unwatched(p,e)).reverse().filter(e=>!seen.has(e.key) && seen.add(e.key)).map(e=>e.item);
    if(items.length) {area.insertAdjacentHTML('beforeend',b.row('New episodes for you','followedEpisodes'));$('followedEpisodes').innerHTML=cards(items);b.railState($('followedEpisodes'))}
  }
  function refreshHome() {if(b.route()==='home') home(b.version())}
  function franchiseLink(x,d) {
    const wizard=x.key==='tv-224377'||[1241,435259].includes(d.belongs_to_collection?.id),collection=d.belongs_to_collection;
    if(!wizard && !collection) return '';
    const id=wizard?'wizarding':String(collection.id),title=wizard?'Harry Potter & the Wizarding World':collection.name;
    return '<button class="franchiseLink" onclick="kipFeatures.franchise(\''+id+'\')"><span>'+icon('collection',19)+'<span><small>Explore the collection</small><strong>'+esc(title)+'</strong></span></span>'+icon('right',18)+'</button>';
  }
  async function franchise(id) {
    b.menu.hidden=true;
    show('<section class="body stack"><div id="franchiseView">'+skeleton('Loading collection')+'</div></section>',false,'Collection');
    const el=$('franchiseView');
    try {
      let items=[],title='',desc='';
      if(id==='wizarding') {
        const [harry,beasts,series]=await Promise.all([api('collection/1241'),api('collection/435259'),api('tv/224377')]);
        items=[...harry.parts,...beasts.parts].filter(x=>!x.adult).map(x=>track(x,'movie'));
        if(series.id===224377) items.push(track(series,'tv'));
        title='Harry Potter & the Wizarding World';desc='The original films, Fantastic Beasts, and the Harry Potter series. Start anywhere, or follow the story from the beginning.';
        franchiseStory=[...sortFranchise(items.filter(x=>beasts.parts.some(p=>p.id===x.id)),'release'),...sortFranchise(items.filter(x=>harry.parts.some(p=>p.id===x.id)),'release'),...items.filter(x=>x.type==='tv')].map(x=>x.key);
      } else {
        if(!/^\d+$/.test(id)) throw Error();
        const d=await api('collection/'+id);items=d.parts.filter(x=>!x.adult).map(x=>track(x,'movie'));title=d.name;desc=d.overview;franchiseStory=[];
      }
      if(!el.isConnected) return;
      franchiseItems=items;franchiseTitle=title;
      el.innerHTML='<div class="franchiseIntro"><p>Collection</p><h1>'+esc(title)+'</h1><p>'+esc(desc)+'</p></div><div class="franchiseTools"><span>'+items.length+' titles</span><label>Watch order<select aria-label="Collection order" onchange="kipFeatures.orderFranchise(this.value)"><option value="release">Release order</option><option value="newest">Newest first</option>'+(id==='wizarding'?'<option value="story">Story order · films first</option>':'')+'</select></label></div><div class="grid" id="franchiseTitles"></div>';
      orderFranchise('release');
    } catch {if(el.isConnected) el.innerHTML='<div class="personalEmpty"><h2>Collection unavailable</h2><button class="btn" onclick="kipFeatures.franchise(\''+esc(id)+'\')">Try again</button></div>'}
  }
  function orderFranchise(order) {
    if(!$('franchiseTitles')) return;
    $('franchiseTitles').innerHTML=cards(sortFranchise(franchiseItems,order,franchiseStory));$('franchiseTitles').setAttribute('aria-label',franchiseTitle);
  }
  function backupUI() {
    return '<section class="backupPanel"><h3>Profile backup</h3><p>Keep your list, progress, followed shows, ratings, saved scenes and settings. Transfer the file to another device and restore it there.</p><div class="actions"><button class="btn" onclick="kipFeatures.exportProfile()">Download backup</button><button class="btn" onclick="document.getElementById(\'profileBackupFile\').click()">Restore backup</button></div><input id="profileBackupFile" type="file" accept=".json,application/json" hidden onchange="kipFeatures.importProfile(this)"><small>Contains your viewing history. Keep it somewhere private. Restoring creates a separate profile.</small><p id="backupStatus" role="status"></p><div id="backupPreview"></div></section>';
  }
  function exportProfile() {
    const blob=new Blob([JSON.stringify(makeBackup(owner()),null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download='kip-profile-'+today()+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);$('backupStatus').textContent='Backup downloaded. Keep it private.';
  }
  async function importProfile(input) {
    const file=input.files?.[0],status=$('backupStatus'),preview=$('backupPreview'),p=owner();
    if(!file) return;
    preview.replaceChildren();status.textContent='Checking backup…';
    try {
      if(file.size>5*1024*1024) throw Error('This file is too large. Choose a Kip profile backup under 5 MB.');
      const restored=readBackup(JSON.parse(await file.text()));
      if(!preview.isConnected || owner()!==p) return;
      status.textContent='Ready to restore';
      preview.innerHTML='<div class="backupConfirm"><h4>'+esc(restored.name)+'</h4><p>'+restored.list.length+' saved titles · '+restored.history.length+' in progress · '+restored.following.length+' followed shows</p><p>Your current profiles will stay as they are.</p><button class="btn primary" id="confirmRestore">Restore as new profile</button></div>';
      $('confirmRestore').onclick=()=>{
        if(owner()!==p) return;
        if(b.restoreProfile(restored)) {status.textContent='Profile restored. Choose it in Switch profile.';preview.replaceChildren();notify('Profile restored')}
        else status.textContent='Couldn’t save the restored profile. Free up browser storage and try again.';
      };
    } catch(e) {if(status.isConnected) status.textContent=e instanceof SyntaxError?'This file isn’t valid JSON. Choose a Kip profile backup.':e.message}
    input.value='';
  }
  return {controls,follow,rate,badge,news,calendar,markRead,watched,undoWatched,openEvent,home,franchise,franchiseLink,orderFranchise,backupUI,exportProfile,importProfile,refreshBell,
    preferred:p=>ratingSeed(p).map(k=>b.library.get(k)||p.ratings[k].item).filter(Boolean),acceptable:x=>owner()?.ratings?.[x.key]?.value!==1,schedule,updateDot};
}
