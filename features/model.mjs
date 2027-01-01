const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
export function dayNumber(day) {
  if (!dayPattern.test(day || '')) return NaN;
  const n = Date.parse(day + 'T00:00:00Z');
  return Number.isFinite(n) && new Date(n).toISOString().slice(0,10) === day ? n / 86400000 : NaN;
}
export function episodeWatched(profile,key,code) {
  const progress=profile.episodeProgress?.[key]?.[code];
  return profile.episodeWatched?.[key]?.[code]===true || !!(progress?.total && progress.time / progress.total >= .98);
}
export function markEpisodeWatched(profile,event,today) {
  if(!/^tv-[1-9]\d*$/.test(event?.key || '') || !/^[1-9]\d*x[1-9]\d*$/.test(event?.code || '') || !(dayNumber(event.day)<=dayNumber(today))) return false;
  profile.episodeWatched ||= {};
  profile.episodeWatched[event.key] ||= {};
  profile.episodeWatched[event.key][event.code]=true;
  profile.notificationRead=[...new Set([...(profile.notificationRead || []),event.id])].slice(-500);
  profile.history=(profile.history || []).filter(x=>x.key!==event.key || x.episode!==event.code);
  return true;
}
export function newLabel(item, today, latest, progress, marked) {
  const now = dayNumber(today);
  if (item.type === 'tv' && latest) {
    const age = now - dayNumber(latest.day);
    if (age >= 0 && age <= 14 && !episodeWatched({episodeProgress:progress,episodeWatched:marked},item.key,latest.code)) return 'New episode';
  }
  const age = now - dayNumber(item.released);
  return age >= 0 && age <= 30 ? 'New' : '';
}
export function releaseEvents(item, show, seasonData, today) {
  const now = dayNumber(today), events = new Map();
  const add = episode => {
    const day = episode.air_date, distance = dayNumber(day) - now;
    if (!(distance >= -14 && distance <= 90) || !Number.isInteger(episode.season_number) || episode.season_number<1 || !Number.isInteger(episode.episode_number) || episode.episode_number<1) return;
    const code = episode.season_number + 'x' + episode.episode_number;
    events.set(code, {id:item.key + ':' + code, key:item.key, item, day, code,
      season:episode.season_number, number:episode.episode_number, name:episode.name || '', released:distance <= 0});
  };
  for (const season of seasonData) for (const episode of season.episodes || []) add({...episode,season_number:season.season_number});
  if (show.last_episode_to_air) add(show.last_episode_to_air);
  if (show.next_episode_to_air) add(show.next_episode_to_air);
  return [...events.values()];
}
export function ratingSeed(profile) {
  return Object.entries(profile.ratings || {}).filter(([,r])=>r.value >= 2)
    .sort((a,b)=>b[1].value-a[1].value || b[1].at-a[1].at).map(([key])=>key);
}
export function sortFranchise(items, order, storyOrder = []) {
  const list = [...items];
  if (order === 'story') return list.sort((a,b)=> {
    const rank = x => {const i=storyOrder.indexOf(x.key);return i<0?Infinity:i};
    return rank(a)-rank(b) || String(a.released || '9999').localeCompare(b.released || '9999');
  });
  return list.sort((a,b)=>(order==='newest'?-1:1)*String(a.released || '9999').localeCompare(b.released || '9999'));
}
// New sections are appended to custom layouts. Never let a backup hide the entire Home view.
export const homeSections = ['kip','chart','new','potter','moods','series','picks','adventure','rated','crime','scifi','comedy'];
export function homeLayout(pref) {
  const known = list => Array.isArray(list) ? [...new Set(list.filter(k=>homeSections.includes(k)))] : [];
  const saved = known(pref?.order);
  // Keep the viewer's existing order while introducing the collection near the top.
  if (saved.includes('new') && !saved.includes('potter')) saved.splice(saved.indexOf('new')+1,0,'potter');
  const order = [...new Set([...saved, ...homeSections])];
  const hidden = known(pref?.hidden);
  return {order,hidden:hidden.length<order.length ? hidden : [],previews:pref?.previews!==false};
}
const lists = ['list','history','favorites','watched','following'];
function safeTitle(x) {
  if (!x || !/^(movie|tv)-[1-9]\d{0,9}$/.test(x.key || '') || typeof x.title !== 'string') return null;
  const [type,id] = x.key.split('-');
  const value={key:x.key,id:Number(id),type,title:x.title.slice(0,250)};
  for (const field of ['poster','art']) if (typeof x[field] === 'string' && /^\/[a-zA-Z0-9_.-]+$/.test(x[field])) value[field]=x[field];
  for (const field of ['year','released','desc','language','rating','duration']) if (typeof x[field] === 'string') value[field]=x[field].slice(0,3000);
  if (Array.isArray(x.genres)) value.genres=x.genres.filter(Number.isInteger);
  if (Number.isFinite(x.time) && x.time>=0) value.time=x.time;
  if (Number.isFinite(x.total) && x.total>=0) value.total=x.total;
  if (/^\d+x\d+$/.test(x.episode || '')) value.episode=x.episode;
  if (x.queued === true) value.queued=true;
  return value;
}
// Allow fields explicitly. Backup JSON never becomes application HTML or credentials.
export function readBackup(input) {
  if (!input || input.format !== 'kip-profile' || input.version !== 1 || !input.profile || typeof input.profile.name!=='string') throw Error('Choose a Kip profile backup');
  const p=input.profile, out={name:p.name.slice(0,20) || 'Restored profile',photo:Number.isInteger(p.photo)?Math.max(0,Math.min(5,p.photo)):0};
  for (const field of lists) out[field]=Array.isArray(p[field]) ? [...new Map(p[field].map(safeTitle).filter(Boolean).map(x=>[x.key,x])).values()] : [];
  if (p.homeLayout) out.homeLayout=homeLayout(p.homeLayout);
  out.following=out.following.filter(x=>x.type==='tv');
  out.episodeProgress={};
  out.episodeWatched={};
  for(const [key,episodes] of Object.entries(p.episodeWatched || {})) {
    if(!/^tv-[1-9]\d*$/.test(key) || !episodes || typeof episodes!=='object') continue;
    const valid=Object.fromEntries(Object.entries(episodes).filter(([code,value])=>/^[1-9]\d*x[1-9]\d*$/.test(code) && value===true));
    if(Object.keys(valid).length) out.episodeWatched[key]=valid;
  }
  for (const [key,episodes] of Object.entries(p.episodeProgress || {})) {
    if (!/^tv-\d+$/.test(key) || !episodes || typeof episodes!=='object') continue;
    const rows={};
    for (const [code,v] of Object.entries(episodes)) if (/^\d+x\d+$/.test(code) && v && Number.isFinite(v.time) && Number.isFinite(v.total) && v.time>=0 && v.total>0) rows[code]={episode:code,time:v.time,total:v.total};
    out.episodeProgress[key]=rows;
  }
  out.bookmarks=(Array.isArray(p.bookmarks)?p.bookmarks:[]).filter(m=>m && /^(movie|tv)-\d+$/.test(m.key) && Number.isFinite(m.time) && m.time>=0 && (!m.episode || /^\d+x\d+$/.test(m.episode))).map(m=>({key:m.key,episode:m.episode || '',time:m.time,...(safeTitle(m.titleInfo)?{titleInfo:safeTitle(m.titleInfo)}:{})}));
  out.ratings={};
  for(const [key,r] of Object.entries(p.ratings || {})) if (/^(movie|tv)-\d+$/.test(key) && [1,2,3].includes(r?.value)) out.ratings[key]={value:r.value,at:Number.isFinite(r.at)?r.at:0,...(safeTitle(r.item)?.key===key?{item:safeTitle(r.item)}:{})};
  out.notificationRead=Array.isArray(p.notificationRead)?p.notificationRead.filter(x=>typeof x==='string' && /^(movie|tv)-\d+:(?:movie|\d+x\d+)$/.test(x)).slice(-500):[];
  out.recentSearches=p.saveSearches===false?[]:(Array.isArray(p.recentSearches)?p.recentSearches.filter(x=>typeof x==='string').slice(0,6).map(x=>x.slice(0,100)):[]);
  for(const key of ['lastUpdateSeen','lastUpdatePrompted']) if(typeof p[key]==='string' && /^\d{4}-\d{2}-\d{2}-[a-z0-9-]{1,60}$/.test(p[key])) out[key]=p[key];
  const strings={theme:['original','midnight','indigo','ember','forest','rose'],posterSize:['small','standard','large'],fitMode:['contain','cover','stretch','fill'],captionFont:['sans','serif','mono','rounded'],captionColor:['white','cream','yellow','mint','blue','pink'],captionEdge:['soft','line','none']};
  for(const [key,allowed] of Object.entries(strings)) if(allowed.includes(p[key])) out[key]=p[key];
  if (['original','dialogue','balanced','night'].includes(p.smartMode)) out.smartMode=p.smartMode;
  for(const key of ['autoNight','christmas','reduce','autoNext','hideSpoilers','captionsOff','darkCaptions','cinemaAudio','remaining','trailers','slideshow','saveSearches','intro']) if(typeof p[key]==='boolean') out[key]=p[key];
  const ranges={volume:[0,1],rate:[.25,3],qualityHeight:[0,8640],captionSize:[.5,3],captionBack:[0,1],captionWeight:[100,900],captionPosition:[3,78],cinemaMix:[0,1.5]};
  for(const [key,[lo,hi]] of Object.entries(ranges)) if(Number.isFinite(p[key]) && p[key]>=lo && p[key]<=hi) out[key]=p[key];
  for(const key of ['audioLanguage','subtitleLanguage']) if(typeof p[key]==='string' && /^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/.test(p[key])) out[key]=p[key];
  return out;
}
export function makeBackup(profile) {
  const result={format:'kip-profile',version:1,exportedAt:new Date().toISOString(),profile};
  return {...result,profile:readBackup(result)};
}
