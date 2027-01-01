// Historical title requests from the owner's screenshot, with TV episodes combined.
export const POPULAR_SEED=[
  {type:'movie',id:1003596,score:112},{type:'movie',id:693134,score:83},
  {type:'tv',id:224377,score:74},{type:'tv',id:73223,score:41},
  {type:'movie',id:10138,score:21},{type:'movie',id:1145110,score:21},
];
export function chartEntries(data) {
  const entries=new Map();
  for(const entry of Array.isArray(data?.titles)?data.titles:POPULAR_SEED) {
    if(!['movie','tv'].includes(entry?.type) || !Number.isSafeInteger(entry.id) || entry.id<1 || !Number.isFinite(entry.score) || entry.score<0) continue;
    entries.set(entry.type+'-'+entry.id,{type:entry.type,id:entry.id,score:entry.score});
  }
  return [...entries.values()].sort((a,b)=>b.score-a.score).slice(0,10);
}
export function kipChart(b,label) {
  const wrap=document.createElement('div');wrap.innerHTML=b.row(label,'kipTopRail');
  const row=wrap.firstElementChild,rail=row.querySelector('.rail');row.classList.add('chartRow','kipChart');
  row.querySelector('h2').id='kipTopHeading';row.setAttribute('aria-labelledby','kipTopHeading');
  let active=true,loading=false,signature='';
  async function load() {
    if(!active || loading || document.hidden) return;
    loading=true;
    try {
      const entries=chartEntries(await b.popular()),key=entries.map(x=>x.type+'-'+x.id).join(',');
      if(!active || signature===key) return;
      const items=await Promise.all(entries.map(async entry=>{
        try {const data=await b.api(entry.type+'/'+entry.id);if(data.id!==entry.id || data.adult || !(data.title || data.name)) return null;return b.track(data,entry.type)} catch {return null}
      }));
      if(!active) return;
      const titles=items.filter(Boolean);
      if(titles.length) {rail.innerHTML=b.cards(titles,false,true);signature=titles.length===entries.length?key:''}
      else {rail.innerHTML='<p>Couldn’t load the chart. <button type="button">Retry</button></p>';rail.querySelector('button').onclick=load}
      b.railState(rail);
    } finally {loading=false}
  }
  const visible=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)) load()},{rootMargin:'360px'});visible.observe(row);
  const refresh=setInterval(()=>{if(row.isConnected && !row.classList.contains('omitted')) load()},60000);
  const resume=()=>{if(!document.hidden && row.isConnected) load()};document.addEventListener('visibilitychange',resume);
  return {row,disconnect(){active=false;clearInterval(refresh);visible.disconnect();document.removeEventListener('visibilitychange',resume)}};
}
