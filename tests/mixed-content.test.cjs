const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');

// The helper lives next to the other stream helpers, just above proxyUrl().
const code = html.slice(html.indexOf('function rewriteMediaRequestUrl('), html.indexOf('function proxyUrl('));

function rewrite() {
  const context = vm.createContext({
    STREAM_MEDIA_ORIGIN: '',
    STREAM_API_FALLBACK: 'https://movies.go.altare.global',
    window: { location: { hostname: 'site.edgeone.app', protocol: 'https:' } },
  });
  vm.runInContext(code, context);
  return (input) => context.rewriteMediaRequestUrl(input);
}

const inner = 'https://cdn.example/stream/master.m3u8?token=a%2Fb';
const params =
  'url=' + encodeURIComponent(inner) +
  '&headers=' + encodeURIComponent(JSON.stringify({ Referer: 'https://player.example/', 'User-Agent': 'UA/1.0' }));

test('absolute plaintext proxy URLs collapse to the same-origin path', () => {
  const fn = rewrite();
  const rewritten = fn('http://movies.go.altare.global/api/proxy?' + params);
  assert.equal(rewritten, '/api/proxy?' + params);
  assert.equal(rewritten.startsWith('http'), false);
});

test('encoded url/headers params survive the rewrite byte-for-byte', () => {
  const fn = rewrite();
  const input = 'http://movies.go.altare.global/api/proxy?' + params;
  const rewritten = fn(input);
  assert.ok(rewritten.includes('url=' + encodeURIComponent(inner)));
  assert.ok(rewritten.includes('headers=' + encodeURIComponent(JSON.stringify({ Referer: 'https://player.example/', 'User-Agent': 'UA/1.0' }))));
  // Nothing but the origin prefix is dropped.
  assert.equal(rewritten, input.slice('http://movies.go.altare.global'.length));
});

test('rewriting is idempotent', () => {
  const fn = rewrite();
  const once = fn('http://movies.go.altare.global/api/proxy?' + params);
  assert.equal(fn(once), once);
  assert.equal(fn(fn(once)), once);
});

test('https, relative and non-proxy URLs pass through untouched', () => {
  const fn = rewrite();
  for (const url of [
    'https://movies.go.altare.global/api/proxy?' + params,
    '/api/proxy?' + params,
    'https://cdn.example/master.m3u8',
    'master.m3u8',
    '/local/video.mp4',
    'http://192.168.1.5/local.mp4',
    'blob:https://site.edgeone.app/abc',
  ]) {
    assert.equal(fn(url), url);
  }
});

test('a plaintext proxy path without a query string still rewrites', () => {
  const fn = rewrite();
  assert.equal(fn('http://movies.go.altare.global/api/proxy'), '/api/proxy');
  assert.equal(fn('http://MOVIES.go.altare.global/api/proxy?url=x'), '/api/proxy?url=x');
});

test('malformed and empty input never throws', () => {
  const fn = rewrite();
  for (const url of [undefined, null, '', 'http://', ':///api/proxy?', 'http://[bad', 42, {}, [], 'http://movies.go.altare.global/api/proxyx?url=x']) {
    assert.doesNotThrow(() => fn(url));
  }
  assert.equal(fn(undefined), undefined);
  assert.equal(fn(null), null);
  assert.equal(fn(''), '');
});

test('the desktop build keeps its absolute media origin', () => {
  const context = vm.createContext({
    STREAM_MEDIA_ORIGIN: 'https://movies.go.altare.global',
    STREAM_API_FALLBACK: 'https://movies.go.altare.global',
    window: { location: { hostname: 'tauri.localhost', protocol: 'http:' } },
  });
  vm.runInContext(code, context);
  const absolute = 'http://movies.go.altare.global/api/proxy?' + params;
  assert.equal(context.rewriteMediaRequestUrl(absolute), absolute);
});

test('hls.js requests every loader call through the rewrite', () => {
  // Static check: the loader wrapper and loadSource both funnel through the helper.
  const source = html.slice(html.indexOf('function loadVideo('), html.indexOf("$('openFile').onclick"));
  assert.ok(source.includes('Hls.DefaultConfig'));
  assert.ok(source.includes('hlsConfig.loader = class extends BaseLoader'));
  assert.ok(source.includes('loaderContext.url = rewriteMediaRequestUrl(loaderContext.url)'));
  assert.ok(source.includes('hls.loadSource(rewriteMediaRequestUrl(url))'));
  assert.ok(source.includes('video.src = rewriteMediaRequestUrl(url)'));
});
