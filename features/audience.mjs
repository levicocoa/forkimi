export function playbackCredit(previous,next) {
  if(!previous || !previous.playing || previous.seeking || next.seeking) return 0;
  const elapsed=(next.wall-previous.wall)/1000,advanced=next.time-previous.time;
  if(elapsed<=0 || elapsed>30 || advanced<=0 || advanced>elapsed*previous.rate+1) return 0;
  return Math.min(elapsed,advanced/previous.rate);
}

export function installAudience(b) {
  let browser;
  try {browser=localStorage.getItem('kip-audience-browser');if(!/^[a-f0-9-]{36}$/i.test(browser || '')) {browser=crypto.randomUUID();localStorage.setItem('kip-audience-browser',browser)}}
  catch {browser=crypto.randomUUID()}
  let session,previous,timer,lastSent=0,cache,pending,stalled=false;
  const snapshot=()=>({wall:performance.now(),time:b.video.currentTime,rate:b.video.playbackRate || 1,
    playing:!stalled && !b.video.paused && !b.video.ended && b.video.readyState>=2,seeking:b.video.seeking});
  const endpoint=path=>(b.origin?.() || '')+'/api/'+path;
  function send(playing=false) {
    if(!session) return;
    lastSent=performance.now();
    const body={browser,session:session.token,type:session.type,id:session.id,seq:++session.seq,seconds:session.seconds,playing};
    fetch(endpoint('audience'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),keepalive:true,signal:AbortSignal.timeout(5000)}).catch(()=>{});
  }
  function sample() {
    if(!session) return;
    const next=snapshot();session.seconds+=playbackCredit(previous,next);previous=next;
  }
  function stop() {sample();send(false);session=previous=null;clearInterval(timer);timer=null}
  function tick() {
    const item=b.current();
    if(!item) return stop();
    const key=item.type+'-'+item.id+':'+(item.episode || '')+':'+item.profile;
    if(session && session.key!==key) stop();
    if(!session) {
      if(b.video.paused || b.video.readyState<2) return;
      session={key,type:item.type,id:item.id,token:crypto.randomUUID(),seq:0,seconds:0};
      previous=snapshot();send(true);timer=setInterval(tick,1000);
    } else {sample();if(performance.now()-lastSent>=15000) send(snapshot().playing && !b.video.seeking)}
  }
  b.video.addEventListener('playing',()=>{stalled=false;tick();if(session) send(true)});
  for(const name of ['pause','ended','seeking','seeked','ratechange','waiting']) b.video.addEventListener(name,()=>{sample();if(name==='waiting') stalled=true;if(session) send(snapshot().playing && !b.video.seeking)});
  const watch=new MutationObserver(()=>{if(!b.current()) stop()});
  watch.observe(b.player,{attributes:true,attributeFilter:['hidden']});
  watch.observe(b.gate,{attributes:true,attributeFilter:['hidden']});
  window.addEventListener('pagehide',stop);
  window.addEventListener('pageshow',()=>{if(!b.video.paused) tick()});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden && !session) tick();else sample();if(session) send(snapshot().playing && !b.video.seeking)});
  async function popular(fresh=false) {
    if(!fresh && cache && Date.now()-cache.at<60000) return cache.data;
    if(pending) return pending;
    pending=(async()=>{
      try {const response=await fetch(endpoint('popular'),{signal:AbortSignal.timeout(5000)});if(!response.ok) throw Error();const data=await response.json();if(!Array.isArray(data.titles)) throw Error();cache={at:Date.now(),data};return data}
      catch {return cache?.data || null} finally {pending=null}
    })();
    return pending;
  }
  return {popular,stop,flush:()=>{sample();send(snapshot().playing && !b.video.seeking)}};
}
