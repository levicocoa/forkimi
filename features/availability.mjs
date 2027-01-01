import {dayNumber} from './model.mjs';

// Catalog announcement supplied by the site owner, independent of release metadata.
function qualityOverride(item,today) {
  if(item?.type==='movie' && item.id===1003596)
    return {state:'announced',label:'4K UHD',services:[],checked:today};
}

// A release window is evidence about distribution. It cannot verify a stream's capture quality.
export function classifyAvailability(item,data,today) {
  const override=qualityOverride(item,today);
  if(override) return override;
  const unknown={state:'unknown',label:'',services:[],checked:today};
  if(!['movie','tv'].includes(item.type) || Number(data?.id)!==Number(item.id)) return unknown;
  const now=dayNumber(today);
  if(!Number.isFinite(now)) return unknown;
  const regions=data.release_dates?.results, providers=data['watch/providers']?.results;
  if(!providers || typeof providers!=='object' || Array.isArray(providers)) return unknown;
  const releases=(Array.isArray(regions)?regions:[]).flatMap(region=>Array.isArray(region?.release_dates)?region.release_dates.map(r=>({...r,country:region.iso_3166_1})):[])
    .filter(r=>r && typeof r==='object').map(r=>({type:r.type,day:String(r.release_date || '').slice(0,10),country:/^[A-Z]{2}$/.test(r.country)?r.country:''})).filter(r=>Number.isFinite(dayNumber(r.day)));
  const services=[];
  for(const [country,region] of Object.entries(providers)) {
    if(!/^[A-Z]{2}$/.test(country)) continue;
    // Store listings alone can be pre-orders. Dated home releases are checked separately.
    for(const p of Array.isArray(region?.flatrate)?region.flatrate:[]) {
      if(p && Number.isInteger(p.provider_id) && typeof p.provider_name==='string' && p.provider_name.trim())
        services.push(p.provider_name.slice(0,100));
    }
  }
  if(services.length) return {state:'home',label:'',services:[...new Set(services)],reason:'subscription',checked:today};
  // TV provider lookups can establish digital availability. Missing listings never imply a camera recording.
  if(item.type!=='movie' || !Array.isArray(regions)) return unknown;
  const home=releases.filter(r=>[4,5,6].includes(r.type) && r.day<=today).sort((a,b)=>a.day.localeCompare(b.day));
  if(home.length) return {state:'home',label:'',services:[],day:home[0].day,reason:'dated-home-release',checked:today};
  const theatrical=releases.filter(r=>[2,3].includes(r.type) && r.day<=today).sort((a,b)=>a.day.localeCompare(b.day));
  const age=theatrical.length?now-dayNumber(theatrical[0].day):Infinity;
  // Cover this year's theatrical releases without relabeling decades-old films with sparse records.
  if(age>=0 && age<=365) return {state:'theatrical',label:'CAM likely',services:[],day:theatrical[0].day,checked:today};
  if(releases.some(r=>[2,3].includes(r.type) && r.day>today)) return {...unknown,state:'upcoming'};
  return unknown;
}

export function installAvailability(b) {
  const results=new Map(),pending=new Map(),queued=[],seen=new WeakSet();
  let active=0;
  const eligible=x=>['movie','tv'].includes(x?.type) && Number.isInteger(x.id) && x.id>0;
  const cached=key=>{const result=qualityOverride(b.library.get(key),b.today()) || results.get(key);return result?.checked===b.today()?result:undefined};
  const badge=result=>result?.label?'<span class="tag '+(result.state==='announced'?'uhdBadge':'camBadge')+'" title="'+(result.state==='announced'?'Avengers: Doomsday · 4K UHD':'Recent theatrical release. No completed home release or subscription streaming is listed. Source quality is unverified.')+'">'+result.label+'</span>':'';
  function slot(x,poster=false) {
    if(!eligible(x) || x.type!=='movie') return '';
    return '<span class="releaseQuality '+(poster?'cardQuality':'')+'" data-release-quality="'+x.key+'">'+badge(qualityOverride(x,b.today()) || cached(x.key))+'</span>';
  }
  function notice(result) {
    if(result?.state!=='theatrical') return '';
    return '<details class="qualityNotice"><summary><span class="tag camBadge">CAM likely</span><strong>Theatrical release</strong></summary><div><p>Some available copies may be cinema recordings. HD and 4K depend on the source. A next-day upgrade isn’t guaranteed.</p></div></details>';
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
          const data=await b.api(job.item.type+'/'+job.item.id,{append_to_response:job.item.type==='movie'?'release_dates,watch/providers':'watch/providers'},job.fresh);
          result=classifyAvailability(job.item,data,b.today());
        } catch {result={state:'unknown',label:'',services:[],checked:b.today()}}
        results.set(job.item.key,result);render(job.item.key,result);pending.delete(job.item.key);job.resolve(result);
      })().finally(()=>{active--;drain()});
    }
  }
  function check(item,fresh=false) {
    if(!eligible(item)) return Promise.resolve({state:'unknown',label:'',services:[],checked:b.today()});
    const override=qualityOverride(item,b.today());
    if(override) {results.set(item.key,override);render(item.key,override);return Promise.resolve(override)}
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
