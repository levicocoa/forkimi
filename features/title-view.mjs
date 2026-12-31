// Use explicit feedback and actual genre overlaps. A community score is never
// presented as a prediction about a viewer who hasn't rated the title.
export function tasteLinks(item,profile,genres) {
  const tags=new Map(genres.filter(g=>g?.id && g.name).map(g=>[g.id,g.name]));
  const signals=new Map();
  const add=(x,label,weight)=>{
    if(!x?.title || x.key===item.key || profile.ratings?.[x.key]?.value===1 || signals.has(x.key)) return;
    const matches=[...new Set(x.genres || [])].filter(id=>tags.has(id));
    if(matches.length) signals.set(x.key,{key:x.key,label,title:x.title,tags:matches.map(id=>tags.get(id)),weight});
  };
  const votes=Object.values(profile.ratings || {}).sort((a,b)=>b.value-a.value || b.at-a.at);
  for(const vote of votes) if(vote.value>=2) add(vote.item,vote.value===3?'Loved':'Liked',vote.value);
  for(const x of profile.history || []) add(x,'Watching',1);
  for(const x of profile.list || []) add(x,'Saved',0);
  return [...signals.values()].sort((a,b)=>b.weight-a.weight || b.tags.length-a.tags.length).slice(0,2);
}
export function titleClip(rect,w,h) {
  if(!rect || rect.right<=0 || rect.left>=w || rect.top>=h || rect.bottom<=0) return '';
  const inset=[rect.top,w-rect.right,h-rect.bottom,rect.left].map(n=>Math.max(0,Math.round(n))+'px');
  return 'inset('+inset.join(' ')+' round 13px)';
}

// A display name is an untrusted label, never an authenticated identity.
export function displayName(value) {
  return Array.from(String(value || '').replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,'').replace(/\s+/g,' ').trim()).slice(0,32).join('');
}
export function shareURL(base,name) {
  const url=new URL(base), label=displayName(name);
  if(label) url.hash=new URLSearchParams({from:label}).toString();
  return url.href;
}
export function installTitleView(b) {
  const {main,modal,$,esc,icon,reduced}=b;
  let clicked,opener,source,selected,finishShare;
  const flights=[];
  // Grab the actual tile before the dialog steals focus, including on touch Safari.
  main.addEventListener('click',event=>{
    const target=event.target.closest('.card,.resultEntry,.resumeCard,#hero');
    if(!target) return;
    // A microtask can run between capture and the inline button listener.
    clicked={target,button:event.target.closest('button')};
    setTimeout(()=>{clicked=null},0);
  },true);
  function capture(key) {
    if(modal.open && modal.classList.contains('titleSheet')) return;
    if(clicked) {
      source=clicked.target;
      opener=clicked.button;
    }
    else if(!source?.isConnected || selected!==key) {
      opener=null;
      const visible=el=>el && titleClip(el.getBoundingClientRect(),innerWidth,innerHeight);
      const cards=Array.from(main.querySelectorAll('.tile[data-key="'+key+'"] .card'));
      const hero=$('hero');
      source=cards.find(visible) || (hero?.dataset.title===key && visible(hero)?hero:null);
    }
    selected=key;
  }
  function cancel() {
    finishShare?.(false);
    for(const animation of flights.splice(0)) animation.cancel();
    source?.classList.remove('titleOrigin');
  }
  // Match the visible part of the same backdrop, even when one image is a
  // center crop and the other is panned, or a different resolution is loaded.
  function artStart(art,rect) {
    if(!art || !rect || modal.scrollTop>1) return '';
    const frame=art.parentElement.getBoundingClientRect();
    const width=art.offsetWidth, height=art.offsetHeight;
    if(!width || !height) return '';
    const photo=source.id==='hero' && source.querySelector('.art:last-of-type');
    let scale=Math.max(rect.width/width,rect.height/height,.5);
    let x=rect.left+(rect.width-width*scale)/2;
    let y=rect.top+(rect.height-height*scale)/2;
    if(photo?.naturalWidth && photo.src.split('/').pop()===art.src.split('/').pop()) {
      const aspect=photo.naturalWidth/photo.naturalHeight;
      const crop=(el,w,h)=>{
        const [px,py]=getComputedStyle(el).objectPosition.split(' ').map(v=>parseFloat(v)/100);
        const size=Math.max(w,h*aspect);
        return {size,x:(w-size)*px,y:(h-size/aspect)*py};
      };
      const box=photo.getBoundingClientRect();
      const from=crop(photo,box.width,box.height),to=crop(art,width,height);
      scale=from.size/to.size;
      x=box.left+from.x-to.x*scale;
      y=box.top+from.y-to.y*scale;
    }
    return 'translate('+(x-frame.left)+'px,'+(y-frame.top)+'px) scale('+scale+')';
  }
  function animate(closing=false,nested=false) {
    if(reduced() || !modal.classList.contains('titleSheet') || !modal.animate) {
      cancel();
      return;
    }
    // Reversing partway through the entrance must start on the displayed frame.
    const art=modal.querySelector('.detailHero>.art');
    const copy=Array.from(modal.querySelectorAll('.detailTop,.detailHero>.stack,#featuredCast,.detailBody,.trailerPreview'));
    const read=(el,property)=>getComputedStyle(el)[property];
    const full='inset(0px 0px 0px 0px round 0px)';
    const mask=closing && read(modal,'clipPath');
    const opacity=closing?Number(read(modal,'opacity')):1;
    const picture=closing && art?read(art,'transform'):'none';
    const visible=copy.map(el=>closing?read(el,'opacity'):1);
    cancel();
    const rect=!nested && source?.isConnected ? source.getBoundingClientRect() : null;
    const clip=titleClip(rect,modal.offsetWidth,modal.offsetHeight);
    const origin=clip && artStart(art,rect);
    const duration=clip?(closing?445:535):300;
    const draw=(el,frames,options={})=>{
      const animation=el.animate(frames,{duration,fill:closing?'forwards':'backwards',...options});
      flights.push(animation);
      return animation;
    };
    // The edges and artwork travel together. Give the typography its own
    // shorter fade while the sheet is still full size, outside the crop.
    let travelEnd;
    if(clip) {
      if(!closing && source.matches('.card:is(:hover,:focus-visible)')) source.classList.add('titleOrigin');
      const travel=closing?{duration:duration-90,delay:90,easing:'cubic-bezier(.44,0,.2,1)'}
        :{easing:'cubic-bezier(.18,.76,.2,1)'};
      const path=(small,large)=>closing?[large,small]:[small,large];
      travelEnd=draw(modal,{clipPath:path(clip,mask && mask!=='none'?mask:full)}, {...travel,fill:'both'});
      if(origin) draw(art,{transform:path(origin,picture)}, {...travel,fill:'both'});
    }
    copy.forEach((el,i)=>draw(el,{opacity:closing?[visible[i],0]:[0,1]},
      closing?{duration:145,easing:'ease-out'}:{duration:280,delay:clip?165:45,easing:'ease-out'}));
    // Let the artwork occupy the frame before copy appears. On the way
    // back, dissolve near the destination so two sets of titles never mix.
    const fade=draw(modal,closing ? {opacity:[opacity,0]} : {opacity:[0,1]}, {
      id:closing?'titleReturn':'titleOpen',
      duration:clip ? (closing ? 185 : 175) : duration,
      delay:clip && closing ? duration-185 : 0,
      fill:'both',easing:'ease-in-out',
    });
    // Leave no filled effects on a persistent element after the transition.
    return (travelEnd || fade).finished.then(()=>{if(flights.includes(fade) && !closing) cancel()},()=>{});
  }
  function restore() {
    cancel();
    const button=opener?.isConnected?opener:source?.matches('button')?source:source?.querySelector('.actions .primary,.resumePlay');
    if(button?.isConnected && titleClip(button.getBoundingClientRect(),innerWidth,innerHeight)) button.focus({preventScroll:true});
    source=opener=null;
    selected=null;
  }
  function populate(x,d) {
    const genres=d.genres || [];
    const by=d.created_by?.length ? d.created_by : d.credits?.crew?.filter(a=>a.job==='Director');
    const cast=d.credits?.cast?.slice(0,4);
    const names=xs=>xs?.map(a=>a.name).filter(Boolean).join(', ');
    const network=names(d.networks);
    $('titleGenres').textContent=names(genres.slice(0,3))?.replaceAll(', ','  ·  ') || '';
    const lines=[[d.created_by?.length?'Created by':'Directed by',names(by?.slice(0,3))],['Starring',names(cast)],['Network',network]];
    $('titleCredits').innerHTML=lines.filter(([,v])=>v).map(([label,v])=>'<div><dt>'+label+'</dt><dd>'+esc(v)+'</dd></div>').join('');
    const match=tasteLinks(x,b.profile(),genres)[0];
    if(match) $('titleCredits').insertAdjacentHTML('beforeend','<div><dt>'+match.label+'</dt><dd>'+esc(match.title)+' · '+esc(match.tags[0])+'</dd></div>');
    const featured=$('featuredCast');
    const people=(d.credits?.cast || []).slice(0,12).map((actor,i)=>({...actor,i}))
      .filter(a=>a.name && Number.isInteger(a.id) && /^\/[\w.-]+$/.test(a.profile_path)).slice(0,3);
    if(people.length>=2) {
      featured.innerHTML='<button class="castHead" onclick="exploreCast()">Cast '+icon('right',16)+'</button><div>'+people.map(a=>
        '<button class="castShortcut" onclick="exploreCast('+a.i+')" aria-label="More with '+esc(a.name)+'">'+
        '<img src="'+b.img(a.profile_path,'w185')+'" alt="" onerror="this.remove()">'+
        '<span><strong>'+esc(a.name)+'</strong><small>View credits</small></span></button>').join('')+'</div>';
      featured.hidden=false;
    }
    const star=$('detailMeta').querySelector('.star');
    if(star) {
      star.title='TMDB audience score out of 10'+(d.vote_count>0?' · '+Number(d.vote_count).toLocaleString('en-US')+' votes':'');
      star.setAttribute('aria-label',x.rating+' out of 10, '+star.title);
    }
  }
  function greet() {
    if(!location.hash.startsWith('#from=')) return;
    const name=displayName(new URLSearchParams(location.hash.slice(1)).get('from'));
    history.replaceState(history.state,'',location.pathname+location.search);
    if(!name) return;
    const still=reduced();
    const message=document.createElement('div');
    message.className='sharedTitle'+(still?' still':'');
    message.setAttribute('role','status');
    const byline='<span class="sender"><bdi></bdi> shared this with you</span>';
    if(still) {
      message.innerHTML=byline;
      message.querySelector('bdi').textContent=name;
      modal.append(message);
      setTimeout(()=>message.remove(),4400);
      return true;
    }
    // Keep the reveal inside the dialog top layer. The title loads underneath
    // without playing its usual card zoom, trailer or staggered entry.
    message.innerHTML='<div class="giftIris"></div><div class="giftByline">'+b.kipLogo+byline+'</div>'+
      '<button type="button" aria-label="Skip shared title introduction">Skip '+icon('right',16)+'</button>';
    message.querySelector('bdi').textContent=name;
    if (name.length>14) message.querySelector('bdi').classList.add('longName');
    const art=modal.querySelector('.detailHero>.art');
    if(art) {
      const picture=document.createElement('img');
      picture.alt=''; picture.src=art.src;
      picture.onerror=()=>picture.remove();
      message.querySelector('.giftIris').append(picture);
    }
    modal.classList.add('receiving','fromShare');
    const behind=Array.from(modal.children).filter(el=>!el.inert);
    behind.forEach(el=>el.inert=true);
    modal.append(message);
    message.querySelector('button').focus({preventScroll:true});
    const finish=(reveal=true)=>{
      if(finishShare!==finish) return;
      finishShare=null;
      clearTimeout(timer);
      modal.removeEventListener('cancel',skip,true);
      modal.classList.remove('receiving');
      behind.forEach(el=>el.inert=false);
      message.remove();
      if(reveal && modal.open) {
        modal.querySelector('.backTitle')?.focus({preventScroll:true});
        message.dispatchEvent(new Event('revealed'));
      }
    };
    const skip=e=>{ e.preventDefault(); e.stopImmediatePropagation(); finish(); };
    finishShare=finish;
    modal.addEventListener('cancel',skip,true);
    message.onclick=skip;
    message.onanimationend=e=>{if(e.animationName==='giftOut') finish()};
    const timer=setTimeout(finish,3500);
    return true;
  }
  return {capture,cancel,animate,restore,populate,shareURL,greet};
}
