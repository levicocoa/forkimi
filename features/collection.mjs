// The television adaptation gets its own lead slot. Use the original film
// collection, not the wider Wizarding World list on the franchise page.
import {sortFranchise} from './model.mjs';

export function potterTitles(series,films,track) {
  const items=[],seen=new Set();
  for (const film of films?.parts || []) {
    if (!film?.title || !Number.isInteger(film.id) || film.adult || seen.has(film.id)) continue;
    items.push(track(film,'movie'));
    seen.add(film.id);
  }
  const ordered=sortFranchise(items,'release');
  if (series?.id===224377 && series.name && !series.adult) ordered.unshift(track(series,'tv'));
  return ordered;
}

export function potterCollection(b,label) {
  const wrap=document.createElement('div');
  wrap.innerHTML=b.row(label,'potterRail');
  const row=wrap.firstElementChild,rail=row.querySelector('.rail'),heading=row.querySelector('h2');
  row.classList.add('potterCollection');
  row.setAttribute('aria-labelledby','potterHeading');
  heading.id='potterHeading';
  heading.setAttribute('aria-label',label);
  heading.innerHTML='<span>Harry Potter</span> <small>Collection</small>';
  const sky=document.createElement('div');
  sky.className='potterSky';
  sky.setAttribute('aria-hidden','true');
  sky.innerHTML='<i class="castleMist"></i><i class="castleLights"></i><i class="castleWisp"></i>';
  const pause=document.createElement('button');
  pause.className='icon pauseSky';
  function toggle(paused) {
    row.classList.toggle('stillSky',paused);
    pause.setAttribute('aria-label',(paused?'Play':'Pause')+' collection artwork');
    pause.innerHTML=b.icon(paused?'play':'pause',15);
  }
  toggle(false);
  pause.onclick=()=>toggle(!row.classList.contains('stillSky'));
  row.prepend(sky,pause);
  let active=true;
  // Reserve the poster row before loading. Scrolling or hiding the section
  // needn't compete with the hero for bandwidth on first paint.
  const observer=new IntersectionObserver(entries=>{
    if (!active || !row.isConnected || !entries.some(e=>e.isIntersecting)) return;
    observer.disconnect();
    load();
  },{rootMargin:'480px 0px'});
  observer.observe(row);
  function load() {
    // Catalog artwork from the first film and the English series wordmark.
    const castle=new Image();
    castle.alt='';
    castle.onload=()=>sky.prepend(castle);
    castle.src=b.img('/pajKyahlPPggk0k5LiA2v4kwWqn.jpg',matchMedia('(max-width:620px)').matches?'w780':'w1280');
    const logo=new Image();
    logo.alt='Harry Potter';
    logo.onload=()=>heading.firstElementChild.replaceChildren(logo);
    logo.src=b.img('/yt48YkQPnutGCyCXSXkHnpRjPFM.png','w500');
    loadTitles();
  }
  async function loadTitles() {
    rail.setAttribute('aria-busy','true');
    const [series,films]=await Promise.allSettled([b.api('tv/224377'),b.api('collection/1241')]);
    if(!active || !row.isConnected) return;
    const items=potterTitles(series.value,films.value,b.track);
    rail.removeAttribute('aria-busy');
    if(!items.length) {
      rail.innerHTML='<button class="btn retryCollection">Retry collection</button>';
      rail.firstChild.onclick=()=>{rail.innerHTML=b.skeleton();loadTitles()};
    } else {
      rail.innerHTML=b.cards(items);
      if(items[0].type==='tv') {
        const card=rail.querySelector('.card');
        const badge=card.querySelector('.newBadge');
        if(badge?.textContent==='New') {
          badge.classList.add('seriesTab');
          badge.textContent='New series';
        } else if(!badge) card.insertAdjacentHTML('beforeend','<span class="newBadge seriesTab">Series</span>');
      }
    }
    b.railState(rail);
  }
  return {row,disconnect(){active=false;observer.disconnect()}};
}
