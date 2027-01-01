// The home feed stays in the page. Moving a row preserves its scroll and loaded artwork.
import {homeLayout,homeSections} from './model.mjs';
import {potterCollection} from './collection.mjs';
import {kipChart} from './popular.mjs';
export const feedKeys=homeSections.filter(k=>!['moods','potter','kip'].includes(k));

export const moods = [
  ['Feel-good', {with_genres:'35|10751',without_genres:'27,53,99'}],
  ['On the edge', {with_genres:'53',without_genres:'99'}],
  ['Under 90 min', {'with_runtime.gte':55,'with_runtime.lte':89}],
  ['Mind-bending', {with_genres:'878|9648',without_genres:'99,35'}],
  ['Date night', {with_genres:'10749'}],
  ['All-time greats', {sort_by:'vote_average.desc','vote_count.gte':4000}],
];
export function moodQuery(i,day,page=1) {
  return {include_adult:false,sort_by:'popularity.desc',with_original_language:'en',without_genres:'99',
    'primary_release_date.lte':day,'vote_count.gte':350,'vote_average.gte':6.8,page,...moods[i][1]};
}
export function shiftSection(order,key,offset) {
  const i=order.indexOf(key), next=i+offset;
  if(i<0 || next<0 || next>=order.length) return order;
  const moved=order.slice();
  moved.splice(i,1);
  moved.splice(next,0,key);
  return moved;
}
export function installBrowse(b) {
  const {$,main,modal,icon,esc,motion,profile}=b;
  let collection,popularity;
  const labelFor=rows=>Object.fromEntries([...rows.map(([name],i)=>[feedKeys[i],name]),['moods','Movie picks'],['potter','Harry Potter Collection'],['kip','Top 10 in Kip']]);
  let sections,observer,labels,request=0,mood=0,shufflePage=1;

  function mount(route,rows) {
    if(route!=='home') return;
    sections=new Map(feedKeys.map((k,i)=>[k,$('rail'+i).closest('.row')]));
    labels=labelFor(rows);
    const slot=document.createElement('div');
    slot.id='moviePicks';
    slot.innerHTML=b.row(labels.moods,'moodRail');
    const picks=slot.firstElementChild;
    picks.querySelector('.rowhead').insertAdjacentHTML('afterend',
      '<div class="moodBar"><div class="moodChips" role="group" aria-label="Movie filters">'+moods.map(([name],i)=>
        '<button data-pick="'+i+'" aria-pressed="'+(i===0)+'">'+name+'</button>').join('')+
      '</div><button class="remix" title="Different picks" aria-label="Different picks">'+icon('shuffle',18)+'</button></div>');
    slot.addEventListener('click',e=>{
      const filter=e.target.closest('[data-pick]');
      if(filter) {
        filter.scrollIntoView({behavior:b.reduced()?'instant':'smooth',block:'nearest',inline:'nearest'});
        loadMood(+filter.dataset.pick);
      } else if(e.target.closest('.remix,.moodRetry')) loadMood(mood,e.target.closest('.remix')?shufflePage%4+1:shufflePage);
    });
    sections.set('moods',slot);
    collection=potterCollection(b,labels.potter);
    sections.set('potter',collection.row);
    popularity=kipChart(b,labels.kip);
    sections.set('kip',popularity.row);
    arrange(homeLayout(profile().homeLayout));
    observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting && entry.target===slot) && slot.isConnected) loadMood(0);
    },{rootMargin:'400px 0px'});
    observer.observe(slot);
  }
  function leave() {
    request++;
    collection?.disconnect();
    collection=null;
    popularity?.disconnect();popularity=null;
    observer?.disconnect();
    sections=labels=observer=null;
    dismissPeek();
  }
  function arrange(layout) {
    if(!sections) return;
    const parent=$('rows');
    for(const key of layout.order) {
      const el=sections.get(key);
      el.classList.toggle('omitted',layout.hidden.includes(key));
      parent.append(el);
    }
    parent.querySelectorAll('.rail').forEach(b.railState);
  }
  async function loadMood(i,page=1) {
    const el=$('moodRail'), owner=++request;
    if(!el) return;
    observer?.disconnect();
    mood=i;
    shufflePage=page;
    const wrap=el.closest('#moviePicks');
    wrap.querySelectorAll('[data-pick]').forEach(button=>button.setAttribute('aria-pressed',+button.dataset.pick===i));
    el.setAttribute('aria-busy','true');
    el.innerHTML=b.skeleton();
    el.scrollLeft=0;
    b.railState(el);
    const day=b.today();
    try {
      const results=await b.fetchItems('discover/movie','movie',moodQuery(i,day,page));
      if(owner!==request || !el.isConnected) return;
      const visible=results.filter(x=>b.shelfEligible(x,false,day) && b.acceptable(x));
      el.innerHTML=visible.length?b.cards(visible):'<p>No more matches. Try another filter.</p>';
    } catch {
      if(owner===request) el.innerHTML='<p>Couldn’t load picks. <button class="moodRetry">Retry</button></p>';
    } finally {
      if(owner===request && el.isConnected) {
        el.removeAttribute('aria-busy');
        b.railState(el);
      }
    }
  }

  function organize() {
    const user=profile(),names=labels || labelFor(b.names());
    let layout=homeLayout(user.homeLayout);
    b.show('<section class="layoutSheet"><h1 id="layoutHeading">Customize Home</h1>'+
      '<p>Choose rows and change their order for '+esc(user.name)+'. Continue Watching and new episodes stay first.</p>'+
      '<div class="layoutOptions"></div><div class="layoutFooter"><button class="resetHome">Reset</button><button class="btn primary applyHome">Save changes</button></div></section>',true);
    modal.classList.add('homeEditor');
    modal.setAttribute('aria-labelledby','layoutHeading');
    const options=modal.querySelector('.layoutOptions');
    function render() {
      options.innerHTML=layout.order.map((key,i)=>{
        const enabled=!layout.hidden.includes(key);
        return '<div data-row="'+key+'"><button class="showRow" aria-pressed="'+enabled+'" data-do="toggle"><span>'+icon('check',14)+'</span>'+esc(names[key])+'</button>'+
          ['up','down'].map((dir,j)=>'<button aria-label="Move '+esc(names[key])+' '+dir+'" data-do="'+dir+'" '+(i===(j?layout.order.length-1:0)?'disabled':'')+'>'+icon('down',17)+'</button>').join('')+'</div>';
      }).join('')+'<div data-row="previews"><button class="showRow" data-do="preview" aria-pressed="'+layout.previews+'"><span>'+icon('check',14)+'</span>Preview posters on hover</button></div>';
    }
    render();
    options.onclick=e=>{
      const control=e.target.closest('button');
      if(!control) return;
      const key=control.parentNode.dataset.row,action=control.dataset.do;
      const prev=new Map([...options.children].map(el=>[el.dataset.row,el.offsetTop]));
      if(action==='preview') layout.previews=!layout.previews;
      else if(action==='toggle') {
        if(layout.hidden.includes(key)) layout.hidden=layout.hidden.filter(k=>k!==key);
        else if(layout.hidden.length<layout.order.length-1) layout.hidden.push(key);
        else return;
      } else layout.order=shiftSection(layout.order,key,action==='up'?-1:1);
      render();
      for(const el of options.children) {
        const delta=prev.get(el.dataset.row)-el.offsetTop;
        if(delta) motion(el,[{transform:'translateY('+delta+'px)'},{}],270);
        if(el.dataset.row===key) (el.querySelector('[data-do="'+action+'"]:enabled') || el.firstElementChild).focus({preventScroll:true});
        if(delta && el.dataset.row===key) el.scrollIntoView({block:'nearest'});
      }
    };
    modal.querySelector('.resetHome').onclick=()=>{layout=homeLayout();render()};
    modal.querySelector('.applyHome').onclick=()=>{
      if(profile()!==user) return;
      const old=user.homeLayout;
      user.homeLayout=layout;
      const ok=b.save();
      if(!ok) { user.homeLayout=old; return; }
      arrange(layout);
      b.dismiss();
      if(ok) b.notify('Home preferences saved');
    };
  }

  // One preview element per page. Never start playback or request a stream on hover.
  let openTimer,closeTimer,preview,origin,press,suppressClick;
  function dismissPeek() {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    press=null;
    origin?.removeAttribute('aria-expanded');
    preview?.remove();
    preview=origin=null;
  }
  function available() {return b.gate.hidden && b.player.hidden && b.menu.hidden && !modal.open}
  function peek(card,mode) {
    const tile=card.closest('.tile'), x=b.library.get(tile?.dataset.key);
    if(!x || !available() || !card.isConnected) return;
    dismissPeek();
    origin=card;
    card.setAttribute('aria-expanded','true');
    const box=preview=document.createElement('aside');
    box.className='quickPeek';
    box.setAttribute('aria-label','Preview of '+x.title);
    box.dataset.mode=mode;
    const art=b.img(x.art||x.poster,'w780');
    box.innerHTML=(art?'<img class="peekArt" src="'+esc(art)+'" alt="">':'')+
      '<button class="peekClose" aria-label="Close preview">'+icon('close',18)+'</button>'+
      '<div class="peekText"><h3>'+esc(x.title)+'</h3>'+b.metadata(x)+
      (x.desc?'<p>'+esc(x.desc)+'</p>':'')+'<div class="actions">'+b.playButton(x.key)+b.listButton(x.key)+
      '<button class="btn round peekDetail" aria-label="More info" title="More info">'+icon('info',21)+'</button></div></div>';
    const close=box.querySelector('.peekClose');
    close.onclick=()=>{dismissPeek();if(mode==='keyboard')card.focus({preventScroll:true})};
    box.querySelector('img')?.addEventListener('error',e=>e.target.remove());
    box.querySelector('.peekDetail').onclick=()=>{dismissPeek();b.details(x.key)};
    box.addEventListener('click',e=>{if(e.target.closest('.primary')) dismissPeek()});
    box.onpointerenter=()=>{clearTimeout(closeTimer);clearTimeout(openTimer)};
    box.onpointerleave=()=>{if(mode==='hover' && !box.matches(':focus-within')) closeTimer=setTimeout(dismissPeek,145)};
    box.onfocusout=()=>queueMicrotask(()=>{if(preview===box && !box.matches(':focus-within')) dismissPeek()});
    document.body.append(box);
    const bounds=card.getBoundingClientRect();
    if(mode!=='touch' && innerWidth>700) {
      const width=box.offsetWidth;
      const left=bounds.right+width+24<innerWidth?bounds.right+9:bounds.left-width-9;
      box.style.left=Math.max(14,Math.min(innerWidth-width-14,left))+'px';
      box.style.top=Math.max(12,Math.min(innerHeight-box.offsetHeight-12,(bounds.top+bounds.bottom-box.offsetHeight)/2))+'px';
    }
    if(mode==='keyboard') close.focus({preventScroll:true});
  }
  main.addEventListener('pointerover',e=>{
    const card=e.target.closest('.tile>.card');
    if(!card || !available() || e.pointerType!=='mouse' || !matchMedia('(hover:hover)').matches ||
        profile().homeLayout?.previews===false || card.contains(e.relatedTarget) || origin===card) return;
    clearTimeout(openTimer);
    openTimer=setTimeout(()=>{if(card.matches(':hover')) peek(card,'hover')},650);
  });
  main.addEventListener('pointerout',e=>{
    const card=e.target.closest('.tile>.card');
    if(!card || card.contains(e.relatedTarget) || e.pointerType!=='mouse') return;
    clearTimeout(openTimer);
    if(origin===card && preview?.dataset.mode==='hover' && !preview.matches(':focus-within')) closeTimer=setTimeout(dismissPeek,135);
  });
  document.addEventListener('pointerdown',e=>{
    suppressClick=null;
    if(preview?.contains(e.target)) return;
    dismissPeek();
    const card=e.target.closest('main .tile>.card');
    if(!card || e.pointerType!=='touch' || !e.isPrimary || !available()) return;
    press={x:e.clientX,y:e.clientY};
    openTimer=setTimeout(()=>{peek(card,'touch');suppressClick=card},500);
  },true);
  main.addEventListener('pointermove',e=>{
    if(press && Math.hypot(press.x-e.clientX,press.y-e.clientY)>10) dismissPeek();
  },{passive:true});
  for(const name of ['pointerup','pointercancel']) document.addEventListener(name,()=>{
    if(press) {press=null;clearTimeout(openTimer)}
  },true);
  main.addEventListener('click',e=>{
    if(suppressClick?.contains(e.target) && e.detail!==0) {
      suppressClick=null;
      e.preventDefault();
      e.stopPropagation();
    }
  },true);
  main.addEventListener('contextmenu',e=>{if(e.target.closest('.tile>.card') && (press || suppressClick)) e.preventDefault()});
  window.addEventListener('scroll',e=>{if((preview || press) && !preview?.contains(e.target)) dismissPeek()},{capture:true,passive:true});
  window.addEventListener('resize',dismissPeek);
  document.addEventListener('keydown',e=>{
    if(e.altKey || e.ctrlKey || e.metaKey || e.isComposing || e.defaultPrevented) return;
    if(preview && e.key==='Escape') {
      e.preventDefault();
      const target=origin;
      dismissPeek();
      target.focus({preventScroll:true});
      return;
    }
    if(!available()) return;
    const card=e.target.closest('main .tile>.card');
    if(card && e.key===' ') {
      e.preventDefault();
      if(!e.repeat) peek(card,'keyboard');
      return;
    }
    const rail=e.target.closest('main .rail');
    if(!rail || !['ArrowRight','ArrowLeft','Home','End'].includes(e.key)) return;
    const buttons=[...rail.querySelectorAll('.card,.resumePlay')];
    const i=buttons.indexOf(e.target);
    if(i<0) return;
    e.preventDefault();
    const next=buttons[e.key==='End'?buttons.length-1:e.key==='Home'?0:i+(e.key==='ArrowRight'?1:-1)];
    if(next) {
      next.focus({preventScroll:true});
      next.scrollIntoView({inline:'nearest',block:'nearest',behavior:b.reduced()?'instant':'smooth'});
    }
  },true);
  return {mount,leave,organize,dismissPeek};
}
