const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const view=import('../features/title-view.mjs');

test('shared links round-trip a bounded display name in the fragment only',async()=>{
  const {shareURL,displayName}=await view;
  const base='https://example.org/?tmdb=12&type=tv';
  const name='Taylor & J + Zoë #1';
  const link=new URL(shareURL(base,name));
  assert.equal(new URLSearchParams(link.hash.slice(1)).get('from'),name);
  link.hash='';assert.equal(link.href,base);
  assert.equal(shareURL(base,'   '),base);
  assert.equal(displayName('  Alex\u202E\n '),'Alex');
  assert.equal(displayName('🎥'.repeat(50)),'🎥'.repeat(32));
});

test('greeting treats sender as plain text, consumes the fragment and respects reduced motion',async()=>{
  const {installTitleView}=await view;
  const label={}, messages=[];
  const env={location:new URL('https://example.org/?tmdb=12#from=%3Cimg%3E'),history:{state:{titleKey:'movie-12'},replaceState(state,_,url){assert.equal(state.titleKey,'movie-12'); env.location.href=new URL(url,env.location).href}},document:{createElement:()=>({setAttribute(){},querySelector:()=>label})},setTimeout:()=>{}};
  const create=require('node:vm').runInNewContext('('+installTitleView.toString()+')',{...env,URLSearchParams,displayName:(await view).displayName,shareURL:(await view).shareURL});
  const v=create({main:{addEventListener(){}},modal:{append:m=>messages.push(m)},reduced:()=>true});
  v.greet();v.greet();
  assert.equal(messages.length,1);assert.equal(label.textContent,'<img>');
  assert.doesNotMatch(messages[0].innerHTML,/<img>/);assert.match(messages[0].className,/still/);
});

test('title ratings sit inline and continue watching styles are connected',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  assert.match(html,/id="titleCredits"><\/dl>\s*<div id="personalActions">/);
  assert.match(html,/href=".\/features\/resume.css"/);
  assert.doesNotMatch(html,/class="titleInsight"/);
});
