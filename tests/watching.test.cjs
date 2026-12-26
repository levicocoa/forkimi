const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '../index.html'), 'utf8');
const section = (a, b) => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a)));

test('each catalog request resolves to its own rail with Continue Watching present', async () => {
  const nodes = { rows: {} };
  const context = vm.createContext({
    main: {}, route: 'home', fallback: [], dune: {}, state: { active: 0 }, version: 1,
    user: { history: [{ type: 'movie', id: 1 }], list: [] },
    row(name, id) { nodes[id] = { name }; }, $: id => nodes[id], cards: xs => xs[0].title || 'Resume',
    hero() {}, loadTitleLogo() {}, railState() {}, document: { querySelectorAll: () => [] },
    fetchItems: async path => [{ poster: true, title: path }],
  });
  vm.runInContext(section('function browse(', 'function showList(') + ';browse(1)', context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(nodes.ongoing.innerHTML, 'Resume');
  assert.equal(nodes.rail3.innerHTML, 'tv/popular');
  for (const node of Object.values(nodes)) if (node.name) assert.ok(node.innerHTML, node.name);
});

test('switching servers preserves time and retry refreshes only the active session', () => {
  let request;
  const c = vm.createContext({ player: { hidden: false }, current: { title: 'Film' }, session: 3,
    streamDiscoveryRun: 0, loadAttempt: 4, video: { currentTime: 73 }, currentStreams: [{}],
    $: () => ({}), loadStreamsForCurrent: (...args) => { request = args; }, proxyUrl() {}, loadVideo() {} });
  vm.runInContext(section('function retryServers(', 'async function loadQueue('), c);
  c.playStreamAt(0);
  assert.equal(c.resume, 73);
  c.retryServers();
  assert.deepEqual(request, [3, true]);
  assert.equal(c.loadAttempt, 5);
  c.player.hidden = true;
  c.retryServers();
  assert.equal(c.loadAttempt, 5);
});
