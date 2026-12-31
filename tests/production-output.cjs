// Run after npm.cmd run build. Never include generated source in diagnostics.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const ts=require('typescript');
const root=path.resolve(__dirname,'../dist');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const tags=[...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
const assets=[];
for(const [,attrs,body] of tags) {
  if (/application\/(?:ld\+)?json/.test(attrs)) continue;
  assert.equal(body.trim().length,0,'Production HTML contains inline JavaScript');
  const name=attrs.match(/src=".\/(assets\/kip-\d+-([a-f0-9]{12})\.js)"/);
  if(!name) continue;
  const file=path.join(root,name[1]);
  assert.ok(file.startsWith(root+path.sep),'Asset escaped output directory');
  const code=fs.readFileSync(file,'utf8');
  assert.ok(createHash('sha256').update(code).digest('hex').startsWith(name[2]),'Asset hash mismatch');
  assert.ok(!code.includes('sourceMappingURL'),'Production script exposes a source map');
  const tree=ts.createSourceFile('runtime.js',code,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
  assert.equal(tree.parseDiagnostics.length,0,'Generated script failed parsing');
  assets.push(name[1]);
}
assert.ok(assets.length>=4,'Missing extracted application scripts');
for(const name of fs.readdirSync(root,{recursive:true})) {
  assert.ok(!/\.(?:map|ts|tsx)$/.test(name),'Source file in published output');
}
assert.ok(!html.includes('function renderSearch'),'Readable app logic remains inline');
console.log('Production output passed. Four hashed scripts, valid syntax, no inline app logic or source maps.');
