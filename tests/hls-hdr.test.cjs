const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const helpers = html.slice(html.indexOf('function hlsLevelHeight('), html.indexOf('function setHlsLevel('));

function context({ hdr = false } = {}) {
  const ctx = vm.createContext({
    window: { innerWidth: 1920, innerHeight: 1080 },
    navigator: { hardwareConcurrency: 8, deviceMemory: 8 },
    matchMedia: (query) => ({ matches: hdr && /dynamic-range/.test(query) }),
  });
  vm.runInContext(helpers, ctx);
  return ctx;
}

test('an SDR display rejects PQ and HLG levels and picks the tallest SDR one', () => {
  const ctx = context();
  assert.equal(ctx.displaySupportsHdr(), false);
  const levels = [
    { height: 720, bitrate: 2_000_000, videoRange: 'SDR' },
    { height: 1080, bitrate: 5_000_000, videoRange: 'SDR' },
    { height: 2160, bitrate: 18_000_000, videoRange: 'PQ' },
    { height: 1440, bitrate: 9_000_000, videoRange: 'HLG' },
  ];
  const levelOk = () => true;
  assert.equal(ctx.hlsPickLevelIndex(levels, 0, levelOk), 1);
});

test('an SDR display rejects HDR levels even when only attrs carry the range', () => {
  const ctx = context();
  const levels = [
    { height: 1080, bitrate: 5_000_000, attrs: { 'VIDEO-RANGE': 'PQ' } },
    { height: 720, bitrate: 2_000_000, attrs: { 'VIDEO-RANGE': 'SDR' } },
  ];
  assert.equal(ctx.hlsPickLevelIndex(levels, 0, () => true), 1);
  // No SDR level at all means nothing to auto-select on an SDR display.
  assert.equal(ctx.hlsPickLevelIndex([levels[0]], 0, () => true), -1);
});

test('the SDR predicate inside loadVideo rejects HDR levels too', () => {
  assert.match(
    html,
    /if \(isHdrLevel\(item\) && !displaySupportsHdr\(\)\) return false;/,
  );
  assert.match(html, /const level = hlsPickLevelIndex\(hls\.levels, hlsMaxLevelHeight\(\), levelOk\);/);
});

test('an HDR-capable display may pick the HDR level', () => {
  const ctx = context({ hdr: true });
  assert.equal(ctx.displaySupportsHdr(), true);
  const levels = [
    { height: 1080, bitrate: 5_000_000, videoRange: 'SDR' },
    { height: 2160, bitrate: 18_000_000, videoRange: 'PQ' },
  ];
  assert.equal(ctx.hlsPickLevelIndex(levels, 0, () => true), 1);

  // At the same ladder step SDR still wins, so the auto pick stays stable.
  const sameHeight = [
    { height: 1080, bitrate: 5_000_000, videoRange: 'SDR' },
    { height: 1080, bitrate: 6_000_000, videoRange: 'PQ' },
  ];
  assert.equal(ctx.hlsPickLevelIndex(sameHeight, 0, () => true), 0);
});

test('isHdrLevel reads videoRange, attrs and tolerates missing data', () => {
  const ctx = context();
  assert.equal(ctx.isHdrLevel({ videoRange: 'PQ' }), true);
  assert.equal(ctx.isHdrLevel({ videoRange: 'hlg' }), true);
  assert.equal(ctx.isHdrLevel({ videoRange: 'SDR' }), false);
  assert.equal(ctx.isHdrLevel({ attrs: { 'VIDEO-RANGE': 'PQ' } }), true);
  assert.equal(ctx.isHdrLevel({ attrs: { 'VIDEO-RANGE': 'SDR' } }), false);
  assert.equal(ctx.isHdrLevel({ height: 1080 }), false);
  assert.equal(ctx.isHdrLevel({}), false);
  assert.equal(ctx.isHdrLevel(null), false);
  assert.equal(ctx.isHdrLevel(undefined), false);
});

test('displaySupportsHdr never throws when matchMedia is unavailable', () => {
  const ctx = vm.createContext({ window: {} });
  vm.runInContext(helpers, ctx);
  assert.equal(ctx.displaySupportsHdr(), false);
});

test('the low-power maxH cap still applies with the HDR filter in place', () => {
  const mobile = vm.createContext({
    window: { innerWidth: 390, innerHeight: 844 },
    navigator: { hardwareConcurrency: 8 },
    matchMedia: (query) => ({ matches: /pointer/.test(query) }),
  });
  vm.runInContext(helpers, mobile);
  assert.equal(mobile.isLowPowerDevice(), true);
  assert.equal(mobile.hlsMaxLevelHeight(), 1080);
  const levels = [
    { height: 480, bitrate: 800_000, videoRange: 'SDR' },
    { height: 1080, bitrate: 5_000_000, videoRange: 'SDR' },
    { height: 2160, bitrate: 18_000_000, videoRange: 'SDR' },
  ];
  assert.equal(mobile.hlsPickLevelIndex(levels, mobile.hlsMaxLevelHeight(), () => true), 1);

  // The cap also stops an HDR level above 1080p on an HDR-capable phone.
  const hdrPhone = vm.createContext({
    window: { innerWidth: 390, innerHeight: 844 },
    navigator: { hardwareConcurrency: 8 },
    matchMedia: (query) => ({ matches: /pointer|dynamic-range/.test(query) }),
  });
  vm.runInContext(helpers, hdrPhone);
  assert.equal(hdrPhone.displaySupportsHdr(), true);
  const hdrLevels = [
    { height: 1080, bitrate: 5_000_000, videoRange: 'SDR' },
    { height: 2160, bitrate: 18_000_000, videoRange: 'PQ' },
  ];
  assert.equal(hdrPhone.hlsPickLevelIndex(hdrLevels, hdrPhone.hlsMaxLevelHeight(), () => true), 0);
});

test('manual selection warns on SDR displays and the menu labels HDR levels', () => {
  assert.match(
    html,
    /if \(isHdrLevel\(picked\) && !displaySupportsHdr\(\)\) \{/,
  );
  assert.match(html, /may look washed out on this display/);
  assert.match(html, /\(hevc \? ' · HEVC' : ''\) \+ \(hdr \? ' · HDR' : ''\)/);
  assert.match(html, /const \{ i, h, br, codec, hdr \}|levels\.forEach\(\(\{ i, h, br, codec, hdr \}\)/);
});
