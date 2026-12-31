export const UPDATES = [
  {
    id:'2026-12-31-winter',date:'2026-12-31',title:'A quieter movie night',
    sections:[
      {title:'Set up your profile',items:[
        'Personalize playback from the welcome screen. Preview subtitle size, font, color and position before saving. Reopen Playback setup in Settings → Audio.',
        'Try Dialogue boost, Balanced or Night. Auto Night switches at 10 PM and returns to your usual mix at 7 AM. Cinema audio adds reverb separately.',
        'Set a four-digit PIN in Settings → Profile to keep your viewing private on a shared device. Backups leave the PIN behind.'
      ]},
      {title:'Browse without spoilers',items:[
        'Explore the Harry Potter Collection on Home, starting with the new series and all eight films in release order. Pause the castle artwork or move the row in Customize Home.',
        'On phones, the bottom tabs highlight the current view. At the foot of the page, jump back to the top or customize Home.',
        'Title pages keep their artwork steady as details load and return you to the same place when you go back.',
        'Cast lists show actor names first. Open Cast and reveal a role only when you want to know more.',
        'Search keeps your place when you switch tabs. Top 10 ranks sit beside the posters, and Trending Series uses the same portrait artwork as your other rows.',
        'Look for Skip intro and Next episode on supported episodes. IntroDB timings come from the community and can vary by cut. Autoplay waits until the end.',
        'Turn the snow and holiday hat on or off under Settings → Appearance → Christmas theme.'
      ]}
    ]
  },
  {
    id:'2026-12-30-your-home',date:'2026-12-30',title:'Make Home yours',
    sections:[
      {title:'Find something to watch',items:[
        'Open Browse → Customize Home to hide rows, move them up or down and turn hover previews on or off for your profile.',
        'Hold a poster, hover over it or press Space for a quick look. Try Movie picks for a date night or a movie under 90 minutes.',
        'Search for an actor or director to see their work. In My List, switch to list view to move saved titles up.'
      ]},
      {title:'Pick up where you left off',items:[
        'Jump to your next unfinished episode, check the time left in a season or filter for episodes in progress.',
        'Double-tap either side to skip ten seconds on touch screens. Tap the elapsed time to jump to a precise moment, or lock the controls while you watch.'
      ]}
    ]
  },
  {
    id:'2026-12-29-mobile-quality',date:'2026-12-29',title:'Less clutter, clearer quality',
    sections:[
      {title:'On your phone',items:[
        'Home, Search, Anime and My List now stay in a compact bottom bar in both your browser and the Home Screen app.',
        'Browse keeps Movies, TV Shows, genres and the release calendar together. Title pages put the story first and keep release explanations expandable.'
      ]},
      {title:'Clearer release information',items:[
        'Server-reported quality stays separate from the compatible playlist and the quality currently playing. Open menus update as playback changes.',
        'Theatrical warnings check movie metadata throughout the catalog and clear after a dated home release or subscription streaming listing.',
        'Store purchase and rental listings alone do not remove a warning. No subscription countdown is guessed from a digital-store date.'
      ]}
    ]
  },
  {
    id:'2026-12-29-startup',date:'2026-12-29',title:'Keep up with your next watch',
    sections:[
      {title:'New',items:[
        'Follow a series to see its new episodes on Home and in notifications.',
        'Check Release calendar in Browse or notifications for announced dates for saved movies and saved or followed series.',
        'Explore franchise collections from title details, including the Harry Potter films and series.',
        'Back up your profile in Settings to transfer your list, progress and preferences to another device.'
      ]},
      {title:'Improved',items:[
        'A quick prompt after profile selection lets you choose whether to read the latest updates.',
        'Mark a released episode watched from its notification to clear it from notifications and Home. Undo brings it back.',
        'Like, Love and Dislike help shape your recommendations. New badges make recent releases easier to spot.',
        'Recent theatrical films can show a CAM likely warning with a short explanation of HD and 4K availability.',
        'A cleaner title page and a tidier Home keep the focus on what you want to watch.'
      ]}
    ]
  },
  {
    id:'2026-12-29-watching',date:'2026-12-29',title:'A smoother watch, on every screen',
    sections:[
      {title:'Watching',items:[
        'Cleaner subtitles handle overlapping dialogue and remove stray formatting codes.',
        'Search and filter long seasons, hide spoilers, and continue with the next confirmed released episode.',
        'Save a scene from the player and find it again in My List → Scenes.'
      ]},
      {title:'On your phone',items:[
        'Add Kip to your Home Screen for compact navigation, larger tap targets and spacing around your screen’s safe areas.',
        'Home spotlights movies and recent series with sharper featured artwork on high-resolution displays.'
      ]}
    ]
  }
];

export function renderUpdates(esc) {
  const date=day=>new Date(day+'T12:00:00Z').toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric',timeZone:'UTC'});
  return '<section class="body updatesBody"><div class="updatesIntro"><span>Kip updates</span><h1>What’s new</h1><p>New ways to find your next watch, and the little things that make watching better.</p></div><div class="updatesTimeline">'+UPDATES.map((entry,i)=>
    '<article class="updateEntry" aria-labelledby="update-'+entry.id+'"><div class="updateDate"><time datetime="'+entry.date+'">'+date(entry.date)+'</time>'+(i===0?'<span class="updateLatest">Latest</span>':'')+'</div><h2 id="update-'+entry.id+'">'+esc(entry.title)+'</h2>'+entry.sections.map(section=>'<section class="updateSection"><h3>'+esc(section.title)+'</h3><ul>'+section.items.map(text=>'<li>'+esc(text)+'</li>').join('')+'</ul></section>').join('')+'</article>').join('')+'</div></section>';
}

export function installUpdates(b) {
  const latest=UPDATES[0].id;
  const updates={
    badge:()=>b.profile()?.lastUpdateSeen===latest?'':'<span class="updateNew">New</span>',
    prompt() {
      const profile=b.profile();
      if(!profile || profile.lastUpdateSeen===latest || profile.lastUpdatePrompted===latest || b.canPrompt?.()===false) return false;
      b.show('<section class="body updatePromptBody"><span class="updatePromptKicker">Kip updates</span><h1 id="updatePromptTitle">Want to see what’s new?</h1><p>Catch up on the latest features and improvements.</p><div class="actions"><button class="btn primary" data-update-action="open">See what’s new</button><button class="btn" data-update-action="later">Not now</button></div></section>',true);
      b.modal.classList.add('updatesPrompt');
      b.modal.setAttribute('aria-labelledby','updatePromptTitle');
      profile.lastUpdatePrompted=latest;b.save();
      const open=b.modal.querySelector('[data-update-action="open"]'),later=b.modal.querySelector('[data-update-action="later"]');
      open.onclick=()=>{if(b.profile()===profile) updates.open()};
      later.onclick=()=>{if(b.profile()===profile) b.dismiss()};
      later.focus({preventScroll:true});
      return true;
    },
    open() {
      b.show(renderUpdates(b.esc),false,'What’s new');
      b.modal.classList.add('updatesPanel');
      b.modal.setAttribute('aria-label','What’s new on Kip');
      const profile=b.profile();
      if(profile && profile.lastUpdateSeen!==latest) {profile.lastUpdateSeen=latest;b.save()}
    }
  };
  return updates;
}
