// IntroDB identifies episodes by the show's IMDb id. Never infer a segment from runtime.
export function segments(data, imdb, season, episode) {
  if (!/^tt[0-9]+$/.test(imdb) || data?.is_movie || data?.imdb_id!==imdb || data.media_type!=='tv' || data.season!==season || data.episode!==episode) return null;
  function read(key) {
    const m=data[key];
    if (data['no_'+key] || !Number.isFinite(m?.confidence) || m.confidence<.8 || m.confidence>1 ||
        !Number.isFinite(m.start_sec) || !Number.isFinite(m.end_sec) || m.start_sec<0 || m.end_sec<=m.start_sec) return null;
    for (const edge of ['start','end']) {
      const ms=m[edge+'_ms'];
      if (ms!=null && (!Number.isInteger(ms) || Math.abs(ms-m[edge+'_sec']*1000)>1)) return null;
    }
    return {start:m.start_sec,end:m.end_sec};
  }
  const intro=read('intro'), outro=read('outro'), post=read('post_credits');
  if (!intro && !outro) return null;
  if (intro && outro && intro.end>outro.start) return null;
  if (post && (post.start<(intro?.end || 0) || post.start<(outro?.start || 0))) return null;
  // A reported scene with unreliable boundaries is reason to withhold the credits prompt.
  return {intro,outro:data.post_credits!=null && !post ? null : outro,post};
}
export function activeSegment(data,time,duration) {
  if (!data || !Number.isFinite(time) || !Number.isFinite(duration) || duration<=0 || time>=duration) return '';
  const {intro,outro,post}=data;
  // Reject obvious alternate cuts. Never scale the timestamps to fit.
  if (intro && intro.end>=duration) return '';
  const end=Math.max(outro?.end || 0,post?.end || 0);
  if (end>duration+3 || (outro && end<duration-3)) return '';
  if (intro && intro.end<duration && time>=intro.start && time<intro.end) return 'intro';
  if (outro && time>=outro.start && time<outro.end && (!post || time<post.start)) return 'outro';
  return '';
}
export function markerService(api, refresh) {
  let data, request;
  const cache=new Map();
  function clear(){ request?.abort(); request=null; data=null; }
  async function load(id,season,episode){
    clear();
    if (![id,season,episode].every(n=>Number.isSafeInteger(n) && n>0)) return;
    const ctl=request=new AbortController();
    const timeout=setTimeout(()=>ctl.abort(),6500);
    try {
      const {imdb_id:imdb}=await api('tv/'+id+'/external_ids');
      if (ctl.signal.aborted || !/^tt\d+$/.test(imdb)) return;
      const url='/episode-markers?'+new URLSearchParams({imdb_id:imdb,season,episode});
      const cached=cache.get(url);
      let value=cached?.value;
      if (!cached || Date.now()>=cached.expires) {
        const response=await fetch(url,{signal:ctl.signal,credentials:'omit',referrerPolicy:'no-referrer'});
        if (!response.ok) return;
        value=segments(await response.json(),imdb,season,episode);
        if (ctl.signal.aborted) return;
        if (cache.size>=100) cache.delete(cache.keys().next().value);
        cache.set(url,{value,expires:Date.now()+3600000});
      }
      if (ctl.signal.aborted) return;
      data=value;
      refresh();
    } catch { /* Timing data is optional and must never block streaming. */ }
    finally { clearTimeout(timeout); if (request===ctl) request=null; }
  }
  return {load,clear,active:(t,d)=>activeSegment(data,t,d),introEnd:()=>data?.intro?.end};
}
