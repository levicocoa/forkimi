// A privacy gate on one device. A profile backup intentionally excludes this verifier.
const pinFormat = /^[0-9]{4}$/;
const encode = bytes => btoa(String.fromCharCode(...bytes));
async function derive(pin, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({name:'PBKDF2', hash:'SHA-256', salt, iterations:600000}, key, 256);
  return encode(new Uint8Array(bits));
}
export async function createPin(pin) {
  if (!pinFormat.test(pin)) throw Error('Enter four digits.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return {version:1, salt:encode(salt), verifier:await derive(pin,salt)};
}
export async function verifyPin(pin, lock) {
  if (!pinFormat.test(pin) || lock?.version!==1 || lock.salt?.length!==24 || lock.verifier?.length!==44) return false;
  const salt = Uint8Array.from(atob(lock.salt),ch=>ch.charCodeAt(0));
  return salt.length===16 && await derive(pin,salt)===lock.verifier;
}

// Only replace fields edited here. Keep the same profile object for the rest of Kip.
function commit(profile, changes, save) {
  const previous = {...profile};
  for (const [key,value] of Object.entries(changes)) {
    if (value===undefined) delete profile[key];
    else profile[key]=value;
  }
  if (save()) return true;
  for (const key of Object.keys(changes)) {
    if (Object.hasOwn(previous,key)) profile[key]=previous[key];
    else delete profile[key];
  }
  return false;
}
export function finishSetup(profile, draft, save, lock) {
  const {smartMode,autoNight,cinemaAudio,qualityHeight,subtitleLanguage} = draft;
  return commit(profile,{
    smartMode,autoNight,cinemaAudio,setupPending:undefined,
    qualityHeight:qualityHeight==='best' ? undefined : Number(qualityHeight),
    captionsOff:subtitleLanguage==='off',
    ...(subtitleLanguage!=='off' ? {subtitleLanguage} : {}),
    ...draft.captions,
    ...(lock && !profile.pinLock ? {pinLock:lock} : {})
  },save);
}

const privacy = 'This PIN only guards Kip on this device. It doesn’t encrypt your history or sign you in to a server. Anyone with browser storage access can remove it.';
const storageError = 'Couldn’t save on this device. Check your browser storage and try again.';
const pinField = (key,label) =>
  `<label class="pinField">${label}<input type="password" inputmode="numeric" autocomplete="off" pattern="[0-9]{4}" required maxlength="4" placeholder="••••" data-pin="${key}"></label>`;
const pinPair = pinField('new','New PIN')+pinField('confirm','Confirm PIN');
const notice = '<div role="alert" class="pinError"></div>';

// A cancelled Web Crypto operation may finish after the dialog has closed.
// Only accept input and commit changes while this exact form is still active.
function bindPinForm(form, onAccept, lock) {
  const dialog = form.closest('dialog');
  const active = ()=>dialog.open && form.isConnected;
  const message = form.querySelector('.pinError');
  const control = key=>form.querySelector('[data-pin="'+key+'"]');
  const error = (text,field)=>{
    message.textContent=text;
    if (field) {field.setAttribute('aria-invalid','true');field.select();field.focus()}
  };
  form.oninput=e=>{
    message.textContent='';
    e.target.removeAttribute('aria-invalid');
  };
  form.onsubmit=async e=>{
    e.preventDefault();
    if (form.hasAttribute('aria-busy')) return;
    const current = control('current'), first = control('new'), second = control('confirm');
    for (const input of [current,first,second]) {
      if (input && !pinFormat.test(input.value)) return error('Enter a four-digit PIN.',input);
    }
    if (first && first.value!==second.value) return error('The PINs don’t match. Try again.',second);
    form.setAttribute('aria-busy','true');
    message.textContent='';
    const controls = form.querySelectorAll('input, button:not([data-cancel])');
    controls.forEach(el=>el.disabled=true);
    let invalid=false;
    try {
      if (current && !await verifyPin(current.value,lock)) {invalid=true;return}
      if (!active()) return;
      const nextLock = first ? await createPin(first.value) : undefined;
      if (active() && !onAccept(nextLock)) error(storageError);
    } catch {
      if (active()) error('PIN protection needs a secure browser connection. Please use HTTPS.');
    } finally {
      form.removeAttribute('aria-busy');
      controls.forEach(el=>el.disabled=false);
      if (invalid && active()) {
        current.value='';
        error('Incorrect PIN. Try again.',current);
      }
    }
  };
}
function openDialog(dialog) {
  dialog.returnValue='';
  dialog.showModal();
  return new Promise(resolve=>dialog.addEventListener('close',()=>{
    dialog.replaceChildren();
    resolve(dialog.returnValue==='saved');
  },{once:true}));
}

// A local preview stays available before the first catalog request.
const previewScene = `<svg viewBox="0 0 568 160" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs>
    <linearGradient id="dusk" x2="0" y2="1">
      <stop stop-color="#12203e"/><stop offset=".45" stop-color="#505e93"/>
      <stop offset=".76" stop-color="#d38c89"/><stop offset="1" stop-color="#ecb281"/>
    </linearGradient>
    <radialGradient id="halo"><stop stop-color="#fff7db" stop-opacity=".42"/><stop offset="1" stop-color="#f6dfff" stop-opacity="0"/></radialGradient>
    <path id="fir" d="M0 0l-5 17 2-1-5 14 3-2-6 13 10-2v12h2V39l10 2-6-13 3 2-5-14 2 1Z"/>
  </defs>
  <path fill="url(#dusk)" d="M0 0h568v160H0z"/>
  <circle cx="377" cy="51" r="62" fill="url(#halo)"/><circle cx="377" cy="51" r="17" fill="#fff6e3"/>
  <path stroke="#fff" stroke-width="1.7" stroke-linecap="round" opacity=".7" d="M33 45h0m41-21h0m49 16h0m17 9h0m34-21h0m52 8h0m47 17h0m49-34h0m93 33h0m73-40h0m57 39h0M205 59h0m41-45h0m174 4h0m36 14h0m-168-4h0"/>
  <path fill="#52557c" d="M0 60l74 26 44-14 53 22 49-21 44 24 56-10 38 14 68-32 76 34 66-39v96H0Z"/>
  <path fill="#293752" d="M0 102l48-33 48 20 62-31 21 14 4-2 32 23 36 12 34 5 40-7 43 13 55-29 27 9 62-48 56 34v78H0Z"/>
  <path fill="#101a30" d="M0 73q66 33 166 37l76 23 94-16 65-12q94-31 167-42v97H0Z"/>
  <g fill="#091020"><path d="M0 107q98-9 171 20t202 0q147-30 195-40v73H0Z"/>
    <use href="#fir" x="111" y="74"/><use href="#fir" x="127" y="93"/><use href="#fir" x="75" y="62"/>
    <use href="#fir" x="481" y="65"/><use href="#fir" x="465" y="77"/><use href="#fir" x="439" y="83"/>
  </g></svg>`;

export function installProfileTools({$,esc,icon,kipLogo,avatar,save,motion,trackLanguage,languageChoices,soundModes,
  captionFields,captionValue,paintCaptions}) {
  async function pin(profile, action='unlock') {
    const dialog=$('profilePin');
    if (dialog.open) return false;
    const lock = profile.pinLock;
    const unlock=action==='unlock', remove=action==='remove';
    const title = unlock ? 'Unlock '+esc(profile.name) : remove ? 'Remove PIN' : lock ? 'Change PIN' : 'Create a PIN';
    dialog.innerHTML=`<form novalidate autocomplete="off">
      ${icon('lock',26)}<h2 id="pinTitle">${title}</h2>
      <p>${unlock?'Enter your four-digit profile PIN.':remove?'Anyone using this device will be able to open your profile.':'Choose four digits. '+privacy}</p>
      ${lock ? pinField('current','Current PIN') : ''}${unlock || remove ? '' : pinPair}${notice}
      <div class="pinActions"><button type="button" class="plain" data-cancel>Cancel</button>
      <button class="btn primary">${unlock?'Continue':remove?'Remove PIN':'Save PIN'}</button></div></form>`;
    const form=dialog.querySelector('form');
    form.querySelector('[data-cancel]').onclick=()=>dialog.close();
    bindPinForm(form,next=>{
      if (!unlock && !commit(profile,{pinLock:next},save)) return false;
      dialog.close('saved');
      return true;
    },lock);
    return openDialog(dialog);
  }

  async function setup(profile) {
    const dialog=$('watchSetup');
    if (dialog.open) return false;
    const lang=trackLanguage(profile.subtitleLanguage||'en');
    const draft={
      smartMode:profile.smartMode || (profile.setupPending?'dialogue':'original'),
      autoNight:!!profile.autoNight, cinemaAudio:!!profile.cinemaAudio,
      qualityHeight:profile.qualityHeight??'best', subtitleLanguage:profile.captionsOff?'off':lang,
      usePin:false, captions:{}
    };
    const quality=[
      ['best','Highest available','Prioritize detail, even if it uses more data.'],
      [0,'Auto','Let the player adapt to your connection.'],
      [480,'Data saver','Aim for 480p when available.']
    ];
    if (!quality.some(([height])=>height===draft.qualityHeight)) quality.push([draft.qualityHeight,draft.qualityHeight+'p','Keep your current choice.']);
    const steps=[
      ['smartMode','Smart volume','How should it sound?',
        'Choose a starting mix for '+esc(profile.name)+'. You can adjust it in the player.',soundModes],
      ['autoNight','Auto Night','Watching late?',
        'From 10 PM to 7 AM, Kip can soften loud scenes. It uses this device’s clock.',[
          [true,'Turn on Auto Night','Switch to Night automatically and return to your mix in the morning.'],
          [false,'Keep my mix','Use the same sound day and night.']]],
      ['cinemaAudio','Cinema audio','Add a little space?',
        'Cinema audio adds a subtle theater reverb. It works with any sound mix.',[
          [true,'Cinema audio','Hear a gentle sense of room around the soundtrack.'],
          [false,'No reverb','Keep the recording’s natural acoustics.']]],
      ['qualityHeight','Picture quality','What looks best?',
        'This applies when a stream offers multiple resolutions.',quality],
      ['subtitleLanguage','Subtitles','Read along?',
        'Pick a language and preview your style. Native tracks may use device settings.',null],
    ];
    if (!profile.pinLock) steps.push(['usePin','Profile PIN','Protect your profile?',privacy,[
      [false,'No PIN','Open this profile with a tap.'],[true,'Set a PIN','Ask for four digits before opening or editing.']
    ]]);
    dialog.innerHTML=`<div class="setupTop"><div class="setupBrand">${kipLogo}Kip</div><button class="plain" type="button">Skip setup</button></div>
      <div class="setupStage"><div class="setupTrack" aria-hidden="true"><i></i></div><div class="setupStep"></div></div>`;
    dialog.querySelector('.plain').onclick=()=>dialog.close();
    const step=dialog.querySelector('.setupStep');
    const track=dialog.querySelector('.setupTrack');
    const arrow='<span>'+icon('back',18)+'</span>';
    let index=-1;
    function welcome() {
      const initial=profile.setupPending;
      return `<form class="setupWelcome">
        <div class="setupPortrait" aria-hidden="true">${avatar(profile)}</div>
        <h2 tabindex="-1" autofocus id="setupTitle" aria-describedby="setupDetail">${initial?'Welcome':'Welcome back'}, <bdi>${esc(profile.name)}</bdi>.</h2>
        <p id="setupDetail">Set up sound, picture quality and subtitles once, so every movie starts the way you like it. Kip saves your choices on this device when you finish.</p>
        <div class="pinActions"><button class="btn primary">Begin ${arrow}</button></div>
        <small>You can skip this and come back in Settings.</small>
      </form>`;
    }
    function subtitleEditor() {
      const current={...profile,...draft.captions};
      const choice=(key,label,value,options)=>`<label class="setupLanguage">${label}<select name="${key}">${options.map(([v,name])=>
        `<option value="${esc(v)}" ${v===value?'selected':''}>${esc(name)}</option>`).join('')}</select></label>`;
      return `<div id="setupPreview" role="img" aria-label="Subtitle preview">${previewScene}<span>There you are.</span></div>
        <div class="setupStyles">${choice('subtitleLanguage','Language',draft.subtitleLanguage,[['off','Off'],...languageChoices(lang)])}
        ${captionFields.map(([key,label,fallback,options])=>choice(key,label,captionValue(key,fallback,current),options)).join('')}</div>`;
    }
    function updatePreview() {
      const off=draft.subtitleLanguage==='off';
      step.querySelector('#setupPreview').hidden=off;
      step.querySelectorAll('.setupStyles label:not(:first-child)').forEach(el=>el.hidden=off);
      paintCaptions($('setupPreview'),{...profile,...draft.captions});
    }
    function render(direction) {
      track.hidden=index<0;
      dialog.classList.toggle('stylingSubs',steps[index]?.[0]==='subtitleLanguage');
      if (index<0) {
        step.innerHTML=welcome();
        step.querySelector('form').onsubmit=e=>{e.preventDefault();index++;render(1)};
        motion(step.querySelector('.setupPortrait'),[{opacity:0,transform:'scale(.82) translateY(15px)'},{}],610);
      } else renderQuestion();
      const form=step.querySelector('form'), heading=$('setupTitle');
      heading.onkeydown=e=>{
        if (e.key==='Enter' && !e.repeat) {e.preventDefault();form.requestSubmit()}
      };
      if (direction) {
        dialog.scrollTop=0;
        heading.focus({preventScroll:true});
      }
      motion(form,[{opacity:0,transform:'translateX('+(32*direction)+'px)'},{}],340);
    }
    function renderQuestion() {
      const [key,label,title,detail,options]=steps[index], last=index===steps.length-1;
      const choices=options ? options.map(([value,name,description])=>
        `<label><input type="radio" name="${key}" value="${esc(value)}" ${value===draft[key]?'checked':''}>
          <span><strong>${esc(name)}</strong><small>${esc(description)}</small></span><i>${icon('check',14)}</i></label>`).join('') :
        subtitleEditor();
      track.querySelector('i').style.transform='scaleX('+((index+1)/steps.length)+')';
      step.innerHTML=`<form autocomplete="off" novalidate>
        <div class="setupCount" id="setupCount">0${index+1} / 0${steps.length} &nbsp; · &nbsp; ${label}</div>
        <h2 tabindex="-1" autofocus id="setupTitle" aria-describedby="setupCount setupDetail">${title}</h2>
        <p id="setupDetail">${detail}</p>
        <fieldset aria-labelledby="setupTitle" class="${key==='smartMode'?'mixGrid':''}">${choices}</fieldset>
        <div class="setupPin"></div>${notice}
        <div class="pinActions"><button class="plain" type="button">${icon('back',17)}Back</button>
          <button class="btn primary">${last?'Finish '+icon('check',18):'Next '+arrow}</button></div></form>`;
      const form=step.querySelector('form');
      function drawPin() {
        form.querySelector('.setupPin').innerHTML=draft.usePin?pinPair:'';
      }
      if (key==='usePin') drawPin();
      if (key==='subtitleLanguage') updatePreview();
      form.onchange=e=>{
        if (key==='subtitleLanguage') {
          const field=captionFields.find(([name])=>name===e.target.name);
          if (field) {
            const [name,,,choices]=field;
            const [value]=choices.find(([v])=>String(v)===e.target.value);
            draft.captions[name]=value;
            if (name==='captionBack') draft.captions.darkCaptions=value>=.88;
          } else if (e.target.name==='subtitleLanguage') draft.subtitleLanguage=e.target.value;
          updatePreview();
          return;
        }
        if (e.target.name!==key) return;
        draft[key]=options.find(([value])=>String(value)===e.target.value)[0];
        if (key==='usePin') drawPin();
      };
      form.querySelector('.plain').onclick=()=>{index--;render(-1)};
      if (last) bindPinForm(form,lock=>{
        if (!finishSetup(profile,draft,save,lock)) return false;
        dialog.close('saved');
        return true;
      });
      else form.onsubmit=e=>{e.preventDefault();index++;render(1)};
    }
    render(0);
    const saved=await openDialog(dialog);
    if (!saved && profile.setupPending) {
      delete profile.setupPending;
      save();
    }
    return saved;
  }
  return {pin,setup};
}
