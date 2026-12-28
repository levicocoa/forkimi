const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const html = readFileSync(join(__dirname,'../index.html'),'utf8');
const css = readFileSync(join(__dirname,'../settings.css'),'utf8');
function block(start, end) {
  const a=html.indexOf(start), b=html.indexOf(end,a+start.length);
  assert.ok(a>=0 && b>a, start);
  return html.slice(a,b);
}
function setup() {
  const nodes = {imaxOptions:{},prefStatus:{classList:{toggle(){}}}};
  const body = {dataset:{},classList:{toggle(){}}};
  const calls = [];
  const room = Object.fromEntries(['Scene','ScreenSize','Ambilight','Fill','Mix','Spill','View'].map(name=>
    ['set'+name,value=>calls.push([name,value])]));
  const c=vm.createContext({
    icons:{},icon:()=>'',esc:String,avatar:()=>'',matchMedia:()=>({matches:false}),motion(){},
    document:{body,querySelectorAll:()=>[]},modal:{querySelectorAll:()=>[]},window:{forkimiCinema:room},
    $:id=>nodes[id],preferredSubLang:'en',saves:0,save(){c.saves++;return true},
    heroPaused:false,railState(){},queueHero(){},speeds:[.5,1,1.5],
  });
  vm.runInContext([
    block('const makeProfile =','let state;'),
    block('const settingPages =','// HTML5 player.'),
    block('const cinemaSizes =','function setVideoFit('),
    block('function rememberQuery(','function runQuery('),
    block('function toggleCarousel(','function filmstrip('),
  ].join('\n'),c);
  c.user=vm.runInContext("makeProfile('Alex',1)",c);
  function set(name,value) {
    c.changePreference({name,value:String(value),checked:value,type:typeof value==='boolean'?'checkbox':'select-one',dataset:typeof value==='number'?{number:''}:{}});
  }
  return {c,nodes,body,set,calls};
}

test('all six theme previews use the site palettes with readable accents',()=>{
  const {c,body}=setup();
  const palettes = Object.keys(vm.runInContext('themes',c));
  assert.equal(palettes.length,6);
  function luminance(hex) {
    return hex.match(/../g).reduce((sum,pair,i)=>{
      const v=parseInt(pair,16)/255;
      return sum+[.2126,.7152,.0722][i]*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
    },0);
  }
  for (const id of palettes) {
    c.setTheme(id);
    assert.equal(c.user.theme,id);
    assert.equal(body.dataset.theme,id);
    assert.ok(c.appearancePrefs().includes('data-theme="'+id+'" aria-pressed="true"'));
    const tokens=css.split('[data-theme='+id+'] {')[1].split('}')[0];
    const accent=tokens.match(/--accent:#(\w+)/)[1];
    const panel=tokens.match(/--panel:#(\w+)/)[1];
    assert.ok((luminance(accent==='fff'?'ffffff':accent)+.05)/(luminance(panel)+.05)>4.5,id);
  }
  c.setTheme('unknown');
  assert.equal(c.saves,6);
  assert.ok(html.includes('href="./settings.css"'));
});

test('poster density, preview choices and the home pause button share profile state',()=>{
  const {c,body,set}=setup();
  set('posterSize','large');assert.equal(body.dataset.posters,'large');
  set('slideshow',false);assert.equal(c.heroPaused,true);
  c.toggleCarousel({setAttribute(){},blur(){}});
  assert.equal(c.user.slideshow,true);
  set('trailers',false);
  assert.match(html,/user\.trailers!==false && !reduced\(\).*loadTrailer/);
  assert.doesNotMatch(c.appearancePrefs(),/name="trailers"[^>]*checked/);
  assert.match(css,/data-posters=large.*--shelf-cols/);
  assert.match(css,/data-posters=small.*--shelf-cols/);
});

test('playback choices preserve numbers and distinguish adaptive, highest and capped quality',()=>{
  const {c,set,nodes}=setup();
  set('qualityHeight',0);assert.equal(c.user.qualityHeight,0);
  set('qualityHeight',720);assert.equal(c.user.qualityHeight,720);
  set('qualityHeight','best');assert.ok(!Object.hasOwn(c.user,'qualityHeight'));
  set('rate',1.5);set('volume',0);set('remaining',true);set('autoNext',true);set('fitMode','cover');
  assert.equal(c.user.rate,1.5);assert.equal(c.user.volume,0);
  assert.match(c.playbackPrefs(),/value="cover" selected/);
  assert.equal(c.user.remaining,true);assert.equal(c.user.autoNext,true);
  c.save=()=>false;set('rate',1);
  assert.match(nodes.prefStatus.textContent,/Couldn’t save/);
});

test('caption preview and preferences match the player and normalize provider tags',()=>{
  const {c,set,nodes}=setup();
  const sample={style:{},classList:{toggle(_,on){sample.dark=on}}};
  nodes.captionDemo={querySelector:()=>sample};
  set('captionsOn',false);assert.equal(c.user.captionsOff,true);
  set('captionsOn',true);set('captionSize',1.25);set('darkCaptions',true);set('subtitleLanguage','es');
  assert.equal(c.user.captionsOff,false);assert.equal(c.preferredSubLang,'es');
  assert.equal(sample.style.fontSize,'1.25em');assert.equal(sample.dark,true);
  for (const [provider,code] of [['spa','es'],['sp','es'],['pt-BR','pt'],['deu','de'],['JPN','ja'],['hun','hu'],['zh_Hant','zh']]) {
    assert.equal(c.trackLanguage(provider),code);
  }
  assert.match(c.subtitlePrefs(),/value="es" selected/);
});

test('cinema preferences update the bridge without opening a room or the player menu',()=>{
  const {c,set,nodes,calls}=setup();
  set('cinemaScene','classic');assert.ok(nodes.imaxOptions.hidden);
  set('cinemaScene','imax');assert.ok(!nodes.imaxOptions.hidden);
  set('cinemaScreenSize',1.5);set('cinemaMix',0);set('cinemaSpill',.55);set('cinemaScreenFill',true);
  set('cinemaView','booth');set('cinemaAmbilight',true);set('cinemaMode',true);
  assert.deepEqual(Object.fromEntries(calls),{Scene:'imax',ScreenSize:1.5,Mix:0,Spill:.55,Fill:'fill',View:'booth',Ambilight:true});
  assert.match(c.cinemaPrefs(),/name="cinemaMode"[^>]*checked/);
});

test('search privacy suppresses recording and display without deleting saved searches',()=>{
  const {c,set}=setup(); c.rememberQuery('Dune');set('saveSearches',false);
  c.rememberQuery('Other');assert.equal(c.recentQueries(),'');
  set('saveSearches',true);assert.match(c.recentQueries(),/Dune/);
  assert.equal(c.user.recentSearches.length,1);
});

test('settings reset and individual clears keep unrelated user data intact',()=>{
  const {c}=setup();
  const keep={list:[1],watched:[2],favorites:[3],extraField:'local'};
  const u={...c.user,...keep,history:[4],episodeProgress:{tv:{}},recentSearches:['A'],bookmarks:[5],theme:'forest',rate:2,volume:0,reduce:true,cinemaView:'booth',subtitleLanguage:'pt',hideSpoilers:true};
  c.applyProfileAction(u,'preferences');
  assert.deepEqual(u,{...c.user,...keep,history:[4],episodeProgress:{tv:{}},recentSearches:['A'],bookmarks:[5]});
  c.applyProfileAction(u,'searches');assert.equal(u.recentSearches.length,0);assert.equal(u.history.length,1);
  c.applyProfileAction(u,'history');assert.equal(u.history.length,0);assert.equal(Object.keys(u.episodeProgress).length,0);assert.equal(u.bookmarks.length,1);
  c.applyProfileAction(u,'bookmarks');assert.equal(u.bookmarks.length,0);assert.deepEqual(u.watched,[2]);
  assert.match(c.profilePrefs(),/confirmPreference\('history'\)/);
  assert.match(html,/\$\('confirmClear'\)\.onclick = \(\) => \{\s*applyProfileAction/);
});
