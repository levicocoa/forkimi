const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const code = html.slice(html.indexOf('async function fetchStreams('), html.indexOf('function proxyUrl('));

test('Play reuses the details prefetch, then uses its cached result', async () => {
  let requests = 0;
  let finish;
  const response = new Promise(resolve => { finish = resolve; });
  const pending = new Map();
  const context = vm.createContext({
    STREAM_PENDING: pending, STREAM_CACHE: new Map(), CACHE_TTL: 120000,
    STREAM_API: 'https://example.test', AbortController, setTimeout, clearTimeout,
    fetch: async () => { requests++; await response; return { ok: true, json: async () => ({ streams: [{ url: 'test-stream' }] }) }; },
  });
  vm.runInContext(code, context);
  const item = { type: 'tv', id: 324502 };
  const prefetch = context.fetchStreams(item, '1x1');
  const play = context.fetchStreams(item, '1x1');
  assert.equal(requests, 1);
  finish();
  const streams = await prefetch;
  assert.equal(await play, streams);
  assert.equal(await context.fetchStreams(item, '1x1'), streams);
  assert.equal(requests, 1);
  assert.equal(pending.size, 0);
});
