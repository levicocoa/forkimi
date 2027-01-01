import './release-announcement.css';

// Opening a profile is the trigger. Navigation and page loading never show it.
export function installReleaseAnnouncement(b) {
  let artwork;
  function clear() {document.getElementById('releaseAnnouncement')?.remove()}
  function open() {
    clear();
    const announcement=document.createElement('aside');
    announcement.id='releaseAnnouncement';
    announcement.className='releaseAnnouncement';
    announcement.setAttribute('aria-label','Movie announcement');
    announcement.innerHTML='<img class="releaseAnnouncementPoster" alt="" width="44" height="66" hidden>'+
      '<div class="releaseAnnouncementCopy" role="status"><strong>Avengers: Doomsday</strong><p>Now in 4K UHD following leaks.</p></div>'+
      '<button type="button" aria-label="Dismiss movie announcement">×</button>';
    announcement.querySelector('button').onclick=()=>announcement.remove();
    document.body.append(announcement);
    artwork ??= b.api('movie/1003596').then(data=>data.poster_path || '').catch(()=>{artwork=null;return ''});
    artwork.then(path=>{
      if(!path || !announcement.isConnected) return;
      const poster=announcement.querySelector('img');
      poster.src=b.img(path,'w185');poster.hidden=false;
      poster.onerror=()=>{poster.hidden=true};
    });
  }
  return {open,clear};
}
