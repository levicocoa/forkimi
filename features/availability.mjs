import {dayNumber} from './model.mjs';

// A release window is evidence about distribution. It cannot verify a stream's capture quality.
export function classifyAvailability(item,data,today) {
  const unknown={state:'unknown',label:'',services:[],checked:today};
  if(item.type!=='movie' || Number(data?.id)!==Number(item.id)) return unknown;
  const now=dayNumber(today);
  if(!Number.isFinite(now)) return unknown;
  const regions=data.release_dates?.results, providers=data['watch/providers']?.results;
  if(!Array.isArray(regions) || !providers || typeof providers!=='object' || Array.isArray(providers)) return unknown;
  const releases=regions.flatMap(region=>Array.isArray(region.release_dates)?region.release_dates:[])
    .map(r=>({type:r.type,day:String(r.release_date || '').slice(0,10)})).filter(r=>Number.isFinite(dayNumber(r.day)));
  const services=[...new Set(Object.values(providers).flatMap(region=>['flatrate','rent','buy','free','ads'].flatMap(kind=>Array.isArray(region?.[kind])?region[kind]:[]))
    .filter(p=>p && Number.isInteger(p.provider_id) && typeof p.provider_name==='string').map(p=>p.provider_name.slice(0,100)))];
  const home=releases.filter(r=>[4,5,6].includes(r.type) && r.day<=today).sort((a,b)=>a.day.localeCompare(b.day));
  if(services.length || home.length) return {state:'home',label:'',services,day:home[0]?.day || '',checked:today};
  const theatrical=releases.filter(r=>[2,3].includes(r.type) && r.day<=today).sort((a,b)=>a.day.localeCompare(b.day));
  const age=theatrical.length?now-dayNumber(theatrical[0].day):Infinity;
  // Old releases and incomplete provider responses remain unclassified.
  if(age>=0 && age<=120) return {state:'theatrical',label:'CAM likely',services:[],day:theatrical[0].day,checked:today};
  if(releases.some(r=>[2,3].includes(r.type) && r.day>today)) return {...unknown,state:'upcoming'};
  return unknown;
}

export function installAvailability(b) {
  const results=new Map(),pending=new Map(),queued=[],seen=new WeakSet();
  let active=0;
  const eligible=x=>x?.type==='movie' && Number.isFinite(dayNumber(x.released)) && dayNumber(b.today())-dayNumber(x.released)>=-30 && dayNumber(b.today())-dayNumber(x.released)<=120;
  const cached=key=>{const result=results.get(key);return result?.checked===b.today()?result:undefined};
  const badge=result=>result?.label?'<span class="tag camBadge" title="Recent theatrical release. No home release is listed. Actual source quality is unverified.">'+result.label+'</span>':'';
  function slot(x,poster=false) {
    if(!eligible(x)) return '';
    return '<span class="releaseQuality '+(poster?'cardQuality':'')+'" data-release-quality="'+x.key+'">'+badge(cached(x.key))+'</span>';
  }
  function notice(result) {
    if(result?.state!=='theatrical') return '';
    return '<aside class="qualityNotice"><div><span class="tag camBadge">CAM likely</span><strong>No streaming or digital release listed yet</strong></div><p>Some available copies may be cinema recordings. HD and 4K versions depend on a digital release and the sources available. A next-day upgrade isn’t guaranteed.</p><small>Release data via TMDB. Availability via JustWatch, checked '+b.esc(result.checked)+'. Listings vary by country and can be incomplete. Resolution alone does not verify source quality.</small></aside>';
  }
  function render(key,result) {
    document.querySelectorAll('[data-release-quality="'+key+'"]').forEach(el=>el.innerHTML=badge(result));
    document.querySelectorAll('[data-release-notice="'+key+'"]').forEach(el=>el.innerHTML=notice(result));
  }
  async function drain() {
    while(active<3 && queued.length) {
      const job=queued.shift();active++;
      (async()=>{
        let result;
        try {
          const data=await b.api('movie/'+job.item.id,{append_to_response:'release_dates,watch/providers'},job.fresh);
          result=classifyAvailability(job.item,data,b.today());
        } catch {result={state:'unknown',label:'',services:[],checked:b.today()}}
        results.set(job.item.key,result);render(job.item.key,result);pending.delete(job.item.key);job.resolve(result);
      })().finally(()=>{active--;drain()});
    }
  }
  function check(item,fresh=false) {
    if(!eligible(item)) return Promise.resolve({state:'unknown',label:'',services:[],checked:b.today()});
    if(!fresh && cached(item.key)) return Promise.resolve(cached(item.key));
    if(pending.has(item.key)) return pending.get(item.key);
    const promise=new Promise(resolve=>queued.push({item,fresh:fresh || results.has(item.key),resolve}));
    pending.set(item.key,promise);drain();return promise;
  }
  const observe=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
    for(const entry of entries) if(entry.isIntersecting) {
      observe.unobserve(entry.target);
      const key=entry.target.dataset.releaseQuality || entry.target.dataset.releaseNotice;
      const item=b.library.get(key);
      if(item) check(item).then(result=>render(key,result));
    }
  },{rootMargin:'120px'}):null;
  function scan(root) {
    const nodes=[];
    if(root.matches?.('[data-release-quality],[data-release-notice]')) nodes.push(root);
    if(root.querySelectorAll) nodes.push(...root.querySelectorAll('[data-release-quality],[data-release-notice]'));
    for(const el of nodes) {
      if(seen.has(el)) continue;
      seen.add(el);
      const key=el.dataset.releaseQuality || el.dataset.releaseNotice,item=b.library.get(key),result=cached(key);
      if(result) render(key,result);
      else if(item) {
        if(observe) observe.observe(el);
        else check(item);
      }
    }
  }
  const mutations=new MutationObserver(records=>{for(const record of records) for(const node of record.addedNodes) if(node.nodeType===1) scan(node)});
  mutations.observe(document.body,{subtree:true,childList:true});scan(document.body);
  return {slot,check,notice,scan};
}
