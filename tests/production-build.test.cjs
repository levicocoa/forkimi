const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const load = () => import('../features/production-build.mjs');

test('production literal encoding preserves Unicode, escapes, regexes and template expressions', async () => {
  const {encodeLiterals} = await load();
  const source = [
    'const a = "plain text";',
    'const b = '+JSON.stringify(String.fromCharCode(34,92,10,0,0x96ea,0xd83c,0xdf84))+';',
    'const c = "雪 ❄️ 🎄";',
    'const d = `template without substitutions`;',
    'const e = `hello ${a} ${"world"}`;',
    'const regex = /[\\"\x41]+/g;',
    'globalThis.values = [a,b,c,d,e,regex.source];',
  ].join('\n');
  const before = {}, after = {};
  vm.runInNewContext(source, before);
  const code = encodeLiterals(source);
  vm.runInNewContext(code, after);
  assert.deepEqual(Array.from(after.values), Array.from(before.values));
  assert.ok(!code.includes('plain text') && !code.includes('雪'));
});

test('production keeps strict directives and rejects invalid JavaScript', async () => {
  const {encodeLiterals} = await load();
  const state = {};
  vm.runInNewContext(encodeLiterals('"use strict";globalThis.strict=(function(){return this===undefined})();'), state);
  assert.equal(state.strict, true);
  assert.throws(() => encodeLiterals('const = ;'), /Cannot parse/);
});

test('production leaves tagged-template raw spelling intact', async () => {
  const {encodeLiterals} = await load();
  const tick=String.fromCharCode(96);
  const source='globalThis.raw=String.raw'+tick+String.fromCharCode(92)+'n'+tick+';';
  const state={};
  vm.runInNewContext(encodeLiterals(source),state);
  assert.equal(state.raw,String.fromCharCode(92)+'n');
});

test('production externalizes and minifies classic scripts while preserving HTML handlers and shared globals', async () => {
  const {protectHtml} = await load();
  const assets = new Map();
  const html = '<button onclick="add()">Save</button>' +
    '<script>/* private source comment */const counter={value:0};function add(){const amountToAdd=2;counter.value+=amountToAdd}</script>' +
    '<script>add();globalThis.read=()=>counter.value;</script>';
  const result = await protectHtml(html, (name, code) => assets.set(name, code));
  assert.equal(assets.size, 2);
  assert.ok(!result.includes('const counter') && !result.includes('function add'));
  assert.ok(result.includes('onclick="add()"'));
  const state = vm.createContext({});
  for (const [name, code] of assets) {
    assert.match(name, /^assets\/kip-\d+-[a-f0-9]{12}\.js$/);
    assert.ok(!code.includes('private source comment') && !code.includes('amountToAdd'));
    assert.ok(result.includes('src="./'+name+'"'));
    vm.runInContext(code, state);
  }
  vm.runInContext('add()', state);
  assert.equal(state.read(), 4);
});

test('production retains module type, non-JS data, external integrity and script order', async () => {
  const {protectHtml} = await load();
  const html = '<script src="https://example.com/lib.js" integrity="sha384-fixture" crossorigin="anonymous"></script>' +
    '<script type="application/ld+json">{"name":"Fixture"}</script>' +
    '<script type="module" crossorigin>globalThis.fixture="module text";</script>' +
    '<script>globalThis.last=true</script>';
  const assets = [];
  const result = await protectHtml(html, (name, code) => assets.push({name,code}));
  assert.equal(assets.length, 2);
  assert.ok(result.includes('integrity="sha384-fixture"'));
  assert.ok(result.includes('<script type="application/ld+json">{"name":"Fixture"}</script>'));
  assert.ok(result.indexOf('lib.js') < result.indexOf('kip-0-'));
  assert.ok(result.indexOf('kip-0-') < result.indexOf('kip-1-'));
  assert.match(result, /<script type="module" crossorigin src=/);
  assert.ok(!assets[0].code.includes('module text'));
  const state={};
  vm.runInNewContext(assets[0].code,state);
  assert.equal(state.fixture,'module text');
});

test('production hashes are deterministic, change with content and omit source maps', async () => {
  const {protectHtml, productionBuild} = await load();
  async function build(value) {
    const assets = [];
    const html = await protectHtml('<script>globalThis.value='+value+'</script>', (name, code) => assets.push({name,code}));
    return {html,assets};
  }
  const a=await build(1), b=await build(1), c=await build(2);
  assert.deepEqual(a,b);
  assert.notEqual(a.assets[0].name,c.assets[0].name);
  assert.ok(a.assets.every(asset=>!asset.code.includes('sourceMappingURL')));
  const plugin=productionBuild();
  assert.equal(plugin.apply,'build');
  assert.equal(plugin.enforce,'post');
  assert.equal(plugin.generateBundle.order,'post');
  await assert.rejects(plugin.generateBundle.handler.call({}, {}, {'runtime.js.map':{type:'asset',fileName:'runtime.js.map'}}), /source maps/);
});

