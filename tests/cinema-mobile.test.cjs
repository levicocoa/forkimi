const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const mode = fs.readFileSync(path.join(root, 'cinema/CinemaMode.ts'), 'utf8');
const room = fs.readFileSync(path.join(root, 'cinema/auditorium.ts'), 'utf8');

// The framing and render-tier helpers are plain ESM on purpose, so the unit
// tests can import exactly the code the renderer runs.
const framingUrl = new URL('../cinema/framing.js', `file://${__filename}`);
const perfUrl = new URL('../cinema/perf.js', `file://${__filename}`);

function seatEye(row, number) {
  // Mirrors the seat layout in cinema/auditorium.ts.
  const sidePosition = number % 11;
  const side = number < 11 ? -1 : 1;
  const x = side * (2.25 + sidePosition * 1.14);
  const z = -10.4 + row * 2.12 - x * x * 0.012;
  return { x, eyeY: row * 0.54 + 1.62, eyeZ: z - 0.16 };
}

const SCREEN_TARGET = { x: 0, y: 7.4, z: -20.4 };
const REAR_WALL_Z = 19.6;
const SCREEN_SIZE = 1.25;
const FOV_MIN = 28;

function finalFov(fit, screenSize = SCREEN_SIZE) {
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  return clamp(Math.max(clamp(fit.verticalFov / screenSize, FOV_MIN, fit.maxFov), fit.horizontalFov), FOV_MIN, fit.maxFov);
}

function framingFor(aspect, row = 0, number = 0) {
  const eye = seatEye(row, number);
  const distance = Math.hypot(SCREEN_TARGET.x - eye.x, SCREEN_TARGET.z - eye.eyeZ);
  const unitZ = (SCREEN_TARGET.z - eye.eyeZ) / distance;
  const roomBehind = (REAR_WALL_Z - eye.eyeZ) / -unitZ;
  return { eye, distance, roomBehind };
}

test('landscape framing reproduces the original seated lens exactly', async () => {
  const { computeCinemaFraming } = await import(framingUrl.href);
  for (let row = 0; row < 14; row += 1) {
    for (const number of [0, 5, 10, 11, 16, 21]) {
      const eye = seatEye(row, number);
      const distance = Math.hypot(SCREEN_TARGET.x - eye.x, SCREEN_TARGET.z - eye.eyeZ);
      const topAngle = Math.atan2(14.5 - eye.eyeY, distance);
      const bottomAngle = Math.atan2(0.3 - eye.eyeY, distance);
      const requiredFov = ((topAngle - bottomAngle) * 180) / Math.PI + 4;
      const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
      const original = clamp(clamp(requiredFov, 50, 64) / SCREEN_SIZE, 28, 64);
      const fit = computeCinemaFraming({ eyeY: eye.eyeY, distance, aspect: 16 / 9, maxPullback: 10 });
      assert.equal(fit.pullback, 0, 'landscape must not move the camera');
      assert.equal(fit.horizontalFov, 0, 'landscape needs no horizontal floor');
      assert.ok(Math.abs(finalFov(fit) - original) < 1e-9, `row ${row} seat ${number}`);
    }
  }
});

test('a portrait phone frames the whole movie screen inside the horizontal field of view', async () => {
  const { computeCinemaFraming } = await import(framingUrl.href);
  const { CINEMA_SCREEN_HALF_WIDTH } = await import(framingUrl.href);
  for (const aspect of [0.75, 0.6, 0.5, 0.45, 0.42]) {
    for (const [row, number] of [[0, 0], [0, 10], [3, 0], [8, 0], [13, 0], [13, 21]]) {
      const { eye, distance, roomBehind } = framingFor(aspect, row, number);
      const fit = computeCinemaFraming({
        eyeY: eye.eyeY,
        distance,
        aspect,
        maxPullback: Math.min(32, roomBehind),
      });
      const fov = finalFov(fit);
      const horizontalFov = (2 * Math.atan(Math.tan((fov * Math.PI) / 360) * aspect) * 180) / Math.PI;
      const screenAngle = (2 * Math.atan(CINEMA_SCREEN_HALF_WIDTH / fit.distance) * 180) / Math.PI;
      assert.ok(
        screenAngle <= horizontalFov + 0.2,
        `aspect ${aspect} row ${row} seat ${number}: screen ${screenAngle.toFixed(1)} vs hFov ${horizontalFov.toFixed(1)}`,
      );
      assert.ok(fov >= 50, 'the vertical housing fit is never narrower than before');
    }
  }
});

test('portrait framing retreats the camera instead of cropping, and desktop never does', async () => {
  const { computeCinemaFraming } = await import(framingUrl.href);
  const portrait = framingFor(0.45);
  const fit = computeCinemaFraming({
    eyeY: portrait.eye.eyeY,
    distance: portrait.distance,
    aspect: 0.45,
    maxPullback: Math.min(32, portrait.roomBehind),
  });
  assert.ok(fit.pullback > 0, 'a portrait phone pulls the camera back');
  assert.ok(fit.distance > portrait.distance, 'the retreated eye is further from the screen');
  assert.ok(Math.abs(finalFov(fit) - 78.6) < 1, `expected a wide but bounded lens, got ${finalFov(fit)}`);
  const landscape = computeCinemaFraming({ eyeY: 1.62, distance: 10, aspect: 1.78, maxPullback: 20 });
  assert.equal(landscape.pullback, 0);
  assert.equal(landscape.distance, 10);
});

test('framing is re-evaluated when the viewport aspect changes', () => {
  assert.match(mode, /computeCinemaFraming\(\{/);
  const setSeatTargets = mode.slice(mode.indexOf('const setSeatTargets'), mode.indexOf('setSeatTargets(true)'));
  assert.match(setSeatTargets, /aspect:\s*camera\.aspect/);
  const resize = mode.slice(mode.indexOf('const resize = () => {'), mode.indexOf('const setQuality ='));
  assert.match(resize, /camera\.aspect = nextAspect/);
  assert.match(resize, /setSeatTargets\(false, true\)/);
  assert.match(mode, /document\.addEventListener\('fullscreenchange', onFullscreenChange\)/);
});

test('the mobile tier is detected from a coarse pointer, viewport size and memory', async () => {
  const { resolveRenderTier, computeRenderPixelRatio, shadowMapSizeFor } = await import(perfUrl.href);
  assert.equal(resolveRenderTier({ coarsePointer: true, viewportShortSide: 430 }), 'low');
  assert.equal(resolveRenderTier({ coarsePointer: true, viewportShortSide: 900 }), 'low');
  assert.equal(resolveRenderTier({ coarsePointer: true, viewportShortSide: 1200 }), 'full');
  assert.equal(resolveRenderTier({ coarsePointer: false, viewportShortSide: 430 }), 'full');
  // A bare core or memory count is NOT a low-tier signal: desktops misclassified
  // that way lost the colored spill lights and washed out. Only a coarse pointer
  // may combine with low memory to reach the low tier.
  assert.equal(resolveRenderTier({ coarsePointer: false, hardwareConcurrency: 2 }), 'full');
  assert.equal(resolveRenderTier({ coarsePointer: false, deviceMemory: 2 }), 'full');
  assert.equal(resolveRenderTier({ coarsePointer: true, deviceMemory: 2 }), 'low');
  assert.equal(resolveRenderTier({ coarsePointer: true, deviceMemory: 8 }), 'full');
  assert.equal(resolveRenderTier({ coarsePointer: false, viewportShortSide: 1440, hardwareConcurrency: 8, deviceMemory: 8 }), 'full');
  assert.equal(resolveRenderTier({ coarsePointer: true, viewportShortSide: 1440, hardwareConcurrency: 8, deviceMemory: 2 }), 'low');

  // Desktop ratios are unchanged.
  assert.equal(computeRenderPixelRatio({ quality: 'high', tier: 'full', dpr: 2, width: 1920, height: 1080 }), 1.75);
  assert.equal(computeRenderPixelRatio({ quality: 'balanced', tier: 'full', dpr: 2, width: 1920, height: 1080 }), 1.3);
  assert.equal(computeRenderPixelRatio({ quality: 'low', tier: 'full', dpr: 2, width: 1920, height: 1080 }), 0.85);

  // A high-DPR phone must not shade 3-4 million pixels per frame.
  const phone = computeRenderPixelRatio({ quality: 'high', tier: 'low', dpr: 3, width: 430, height: 932 });
  assert.ok(phone * 430 * 932 <= 1_100_000, `low tier shaded ${Math.round(phone * 430 * 932)} pixels`);
  const tablet = computeRenderPixelRatio({ quality: 'balanced', tier: 'low', dpr: 2, width: 834, height: 1194 });
  assert.ok(tablet * 834 * 1194 <= 1_100_000);

  assert.equal(shadowMapSizeFor({ quality: 'high', tier: 'full' }), 2048);
  assert.equal(shadowMapSizeFor({ quality: 'high', tier: 'low' }), 512);
  assert.equal(shadowMapSizeFor({ quality: 'low', tier: 'low' }), 512);
});

test('the low tier swaps in the cheap rendering path and keeps desktop intact', () => {
  assert.match(mode, /resolveRenderTier\(\{/);
  assert.match(mode, /matchMedia\('\(pointer: coarse\)'\)/);
  assert.match(mode, /antialias: !lowPower/);
  assert.match(mode, /renderer\.shadowMap\.autoUpdate = !lowPower/);
  assert.match(mode, /renderer\.shadowMap\.needsUpdate = true/);
  assert.match(mode, /computeRenderPixelRatio\(\{ quality: settings\.quality, tier, dpr, width, height \}\)/);
  assert.match(mode, /auditorium\.setQuality\(quality, shadowMapSizeFor\(\{ quality, tier \}\)\)/);
  // Desktop path stays byte-for-byte the same 2048 / PCFSoftShadowMap / direct video texture.
  assert.match(room, /quality === 'high' \? 2048 : 1024/);
  assert.match(mode, /THREE\.PCFSoftShadowMap/);
});

test('the low tier stops allocating a Color per light sample and samples less often', () => {
  assert.match(mode, /const neutralSpillColor = new THREE\.Color\(0\.55, 0\.62, 0\.75\)/);
  assert.match(mode, /targetLightColor\.lerp\(neutralSpillColor, 0\.24\)/);
  assert.doesNotMatch(mode, /lerp\(new THREE\.Color/);
  assert.match(mode, /LOW_TIER_LIGHT_SAMPLE_MS/);
  assert.match(mode, /LOW_TIER_SAMPLE_STEP/);
  assert.match(mode, /i \+= lightSampleStep/);
});

test('the low tier downscales the movie frame to ~1080p before upload', () => {
  assert.match(mode, /LOW_TIER_TEXTURE_MAX_WIDTH = 1920/);
  assert.match(mode, /LOW_TIER_TEXTURE_MAX_HEIGHT = 1080/);
  assert.match(mode, /class VideoFrameDownscaler/);
  assert.match(mode, /syncSize\(width: number, height: number\)/);
  // The redundant-upload guard survives for either texture source.
  assert.match(mode, /frameDriven = false/);
  assert.match(mode, /if \(this\.frameDriven\) return;/);
  assert.match(mode, /requestVideoFrameCallback/);
  // Desktop keeps the direct HTMLVideoElement texture.
  assert.match(mode, /const textureSource = downscaler \? \(downscaler\.canvas as unknown as HTMLVideoElement\) : video;/);
  assert.match(mode, /videoTexture = new PlaybackOnlyVideoTexture\(textureSource\);/);
  assert.match(mode, /videoTexture\.frameDriven = Boolean\(downscaler\)/);
});

test('the low tier keeps the colored spill lights, simply at half strength', () => {
  // The spill lights must never be hidden or zeroed: without them only the
  // neutral key light remains and the room loses the film's tint.
  assert.doesNotMatch(room, /leftSpill\.visible = false/);
  assert.doesNotMatch(room, /rightSpill\.visible = false/);
  assert.doesNotMatch(room, /leftSpill\.intensity = rightSpill\.intensity = 0/);
  assert.match(room, /LOW_TIER_SPILL_FACTOR = 0\.5/);
  assert.match(room, /\(lowPower \? LOW_TIER_SPILL_FACTOR : 1\)/);
  // Every key-light intensity is compressed and capped.
  assert.match(room, /SCREEN_LIGHT_MAX_INTENSITY = 6\.5/);
  assert.match(room, /SHADOW_LIGHT_MAX_INTENSITY = 46/);
  assert.match(room, /SPILL_LIGHT_MAX_INTENSITY = 9/);
  assert.match(room, /const compressLuminance = \(v: number\) => Math\.min\(1, Math\.sqrt\(Math\.max\(0, v\)\)\);/);
  assert.match(room, /screenLight\.intensity = Math\.min\(SCREEN_LIGHT_MAX_INTENSITY, \(1\.6 \+ compressed \* 4\.2\) \* level\)/);
  assert.match(room, /shadowLight\.intensity = Math\.min\(SHADOW_LIGHT_MAX_INTENSITY, \(18 \+ compressed \* 65\) \* level\)/);
  // Desktop keeps the 64-segment curved screen; the low tier uses a coarse strip.
  assert.match(room, /function curvedVideoGeometry\(segments = 64\)/);
  assert.match(room, /curvedVideoGeometry\(lowPower \? 16 : 64\)/);
});

test('the low tier caps the HLS source level and desktop stays uncapped', () => {
  const helperSource = html.slice(html.indexOf('function hlsLevelHeight('), html.indexOf('function setHlsLevel('));
  const context = vm.createContext({
    window: { innerWidth: 390, innerHeight: 844 },
    navigator: { hardwareConcurrency: 8 },
    matchMedia: () => ({ matches: true }),
  });
  vm.runInContext(helperSource, context);
  assert.equal(context.isLowPowerDevice(), true);
  assert.equal(context.hlsMaxLevelHeight(), 1080);

  const desktop = vm.createContext({
    window: { innerWidth: 1920, innerHeight: 1080 },
    navigator: { hardwareConcurrency: 8, deviceMemory: 8 },
    matchMedia: () => ({ matches: false }),
  });
  vm.runInContext(helperSource, desktop);
  assert.equal(desktop.isLowPowerDevice(), false);
  assert.equal(desktop.hlsMaxLevelHeight(), 0);

  const levels = [
    { height: 480, bitrate: 800_000 },
    { height: 1080, bitrate: 5_000_000 },
    { height: 2160, bitrate: 18_000_000 },
  ];
  const levelOk = () => true;
  assert.equal(context.hlsPickLevelIndex(levels, context.hlsMaxLevelHeight(), levelOk), 1);
  assert.equal(desktop.hlsPickLevelIndex(levels, desktop.hlsMaxLevelHeight(), levelOk), 2);
  // Bookkeeping and manual selection must survive the refactor.
  assert.match(html, /const level = hlsPickLevelIndex\(hls\.levels, hlsMaxLevelHeight\(\), levelOk\);/);
  assert.match(html, /qualityEvidence = 'hls-level'/);
  assert.doesNotMatch(html, /const pick = \(maxH\) => \{/);
  assert.match(html, /capLevelToPlayerSize: isLowPowerDevice\(\),/);
  assert.match(html, /function setHlsLevel\(level\)/);
});
