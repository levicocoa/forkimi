## Current Kip audio integration

Kip imports only `attachCinemaAudio` from `cinema-audio.ts`. The on-screen player owns playback, the single CORS-enabled video and all source changes. The optional Cinema audio switch still controls the same IMAX impulse response and fades out the room when disabled or on player exit. The 3D scene and bridge instructions below describe the retired integration.

- Smart volume applies bass shelving, speech-band EQ and linked compression to the sum of the dry track and room return. It processes the whole mix without separating voices. Original bypasses this branch. Switching while playing ramps both returns. The final limiter compensates for its own makeup gain to preserve quiet levels. Leaving both effects off from startup keeps playback native.
- The profile stores `smartMode` (original, dialogue, balanced or night) separately from `autoNight`. Auto Night runs from 22:00 until 07:00 on the device's local clock and restores the saved daytime mode. The player checks the boundary timer, foreground events and page restores. Selecting another mode manually at night turns off the schedule and displays a notice. Tapping the already-active Night option leaves the daytime choice intact.
- Web Audio gets one source only once the context runs. Gestures retry suspended contexts. On devices that support native HLS but lack HLS.js playback support, Kip leaves all sources on the native path because a Web Audio source cannot be detached when swapping servers. A failed smart branch restores the direct connection. The stock volume and mute controls stay with the player.
- `npm.cmd test` checks profile validation, timing, overrides, resume, fallback and graph transitions. With Vite running and Playwright configured, `node tests/browser/sound.cjs` measures startup, recovery, sustained and repeated bursts, over-range impulses and rapid mode changes in Edge. It also plays a generated local PCM fixture through the browser decoder, seeks and checks for audio at the final output. The measurements are synthetic. Real hardware, native iOS HLS and subjective listening still need separate checks.

The decoded PCM check waits for 350 ms of AudioContext processing before each measurement, with a four-second wall-clock timeout. Opening the Windows output device can take hundreds of milliseconds while the audio clock advances only a few frames. The check keeps the same level and single-output assertions and fails if the clock stalls.

# Cinema Mode integration for `levicocoa/forkimi`

Repository inspected: <https://github.com/levicocoa/forkimi>  
Inspected branch/tree: `main`, tree `9d35a437eb7f1d6369af965666a2570b0a83db26`

This document is based on the repository's actual `index.html`, `package.json`, `vite.config.ts`, deployment files, and tests. It does not use the earlier demonstration's imaginary `vantaPlayer`, `vantaStore`, or React setting APIs.

## 1. What the repository actually contains

- The application is a **single-page, plain DOM JavaScript application in a 4,177-line root `index.html`**. It is not a React component application even though React 19 packages and the React Vite plugin are present.
- Styling is inline CSS in that HTML file, using Manrope, dark full-screen layouts, `.menu`, `.option`, `.glass`, `.btn`, and the fixed `#player` layer.
- Vite 7, Tailwind 4 tooling, TypeScript tooling, and `vite-plugin-singlefile` are present. The current UI does not have a `src/` component tree.
- Streaming discovery uses same-origin `/api`, a Railway fallback, `STREAM_CACHE`, `STREAM_PENDING`, partial `currentStreams`, `currentStreamIdx`, `streamDiscoveryTask`, and provider recovery. EdgeOne's `middleware.js` rewrites API/media requests to Railway without buffering media in a cloud function.
- Deployment documentation names the existing `cinesrc` and `vidlink` source endpoints.
- There is **no `src-tauri/`, `tauri.conf.json`, Cargo manifest, or `@tauri-apps/*` dependency** in the inspected tree. Therefore no Tauri version can truthfully be inferred. The integration below targets the actual web application first. If a private/unpushed desktop wrapper exists, its own manifest must be inspected separately.

## 2. Actual player and media lifecycle

The real player uses:

- One persistent `video` element inside fixed `#player`.
- One nullable global `hls` instance.
- `loadVideo(url, isHls, source)` to establish playback.
- `resetMedia()` when the real player is torn down.
- `playStreamAt()`, `recoverPlayback()`, `loadAttempt`, and `resume` for source changes and recovery.
- `video.onloadedmetadata`, `onwaiting`, `oncanplay`, `onplaying`, `ontimeupdate`, `onvolumechange`, `onended`, and related direct DOM handlers.
- `togglePlay()`, `skip()`, `volumeTo()`, `paintTimeline()`, `record()`, `full()`, `exitPlayer()`, and `wake()` for playback/UI behavior.
- `objectURL` for local files and `activeBlobUrls` for provider-related blob resources. Cinema Mode must not revoke either.
- `user.rate`, `user.volume`, `user.fitMode`, `save()`, `playerOptions()`, `#playerMenu`, and the existing `item(label, action, selected)` menu convention for playback settings.

The repository tests explicitly verify that desktop playback prefers **HLS.js/MediaSource even when native HLS is advertised**. Native HLS remains the no-MSE/mobile path. The HLS configuration uses workers, explicit source-quality selection, codec checks, alternate audio, and fatal media/network recovery. Do not replace this with native HLS or attach a second Hls instance.

Subtitles have two real paths:

1. Native `video.textTracks`, including user-loaded WebVTT track elements.
2. VANTA's parsed custom cue path using `window.__subTracks`, `activeSubCues`, `activeSubLang`, `parseVttCues()`, `captions()`, and `#subOverlay`.

The supplied bridge supports both. It does not assume every subtitle is a native TextTrack.

## 3. Files to copy

Copy the self-contained module and the repository bridge:

```text
cinema/
  index.ts
  CinemaMode.ts
  CinemaUI.ts
  auditorium.ts
  materials.ts
  sightlines.ts
  cinema-mode.css
  types.ts
  forkimi-bridge.ts
```

Install:

```bash
npm install three
npm install -D @types/three
```

Do not copy the demonstration `src/App.tsx`, `src/data/movies.ts`, sample movie catalog, or demo subtitles into `forkimi`.

## 4. Enable CORS before media loading, not during Cinema Mode entry

Add `crossorigin="anonymous"` to the existing video markup, or set `video.crossOrigin = 'anonymous'` during initial player setup **before `loadVideo()` assigns a source or HLS attaches**.

Do not set it for the first time when opening Cinema Mode and then reload the movie: that would violate playback preservation. If an already-playing cross-origin source is origin-tainted, the bridge reports the limitation and returns to the still-playing normal player.

Same-origin `/api/proxy` media and CORS-enabled HLS.js/MSE sources are the best candidates. A proxy must forward Range requests and required headers without buffering or weakening provider authorization. The existing EdgeOne tests specifically preserve encoded nested media URLs and Range headers; retain that behavior.

## 5. Add a separate module script; do not convert the existing script

Do **not** convert the whole existing classic script to `type="module"`: its functions are used by inline `onclick` attributes and global DOM handlers. Instead, add a new module script after it. Vite can bundle this static import into the existing single-file build.

The following uses only actual repository bindings, plus the new `window.forkimiCinema` controller being installed here:

```html
<script type="module">
  import { installForkimiCinema } from './cinema/forkimi-bridge.ts';

  let cinemaInstallation = null;

  function ensureCinema() {
    if (cinemaInstallation) return cinemaInstallation;
    cinemaInstallation = installForkimiCinema({
      video,                                      // actual existing element
      player,                                     // actual #player element
      notify,                                     // actual toast function
      captions,                                   // actual subtitle selector
      full,                                       // actual fullscreen function
      isPlayerOptionsOpen: () => !options.hidden,
      getCustomSubtitleText: () => $('subOverlay').textContent || '',
      getCustomSubtitleLanguage: () => activeSubCues.length ? (activeSubLang || 'on') : 'off',
      getTitle: () => $('playerTop').querySelector('b')?.textContent || 'VANTA Cinema',
      onSettingChange: enabled => {
        user.cinemaMode = enabled;
        save();                                   // actual existing persistence
      },
    });
    return cinemaInstallation;
  }

  // Deliberately lazy: Three.js scene construction occurs only on first entry.
  window.forkimiCinema = {
    open() { ensureCinema()?.open(); },
    close() { cinemaInstallation?.close(); },
    toggle() {
      if (cinemaInstallation?.cinema.getState().isOpen) cinemaInstallation.close();
      else ensureCinema()?.open();
    },
    syncTitle() { cinemaInstallation?.syncTitle(); },
    destroy() {
      cinemaInstallation?.destroy();
      cinemaInstallation = null;
    },
  };
</script>
```

If the browser's module global-resolution behavior is undesirable in a target WebView, explicitly assign the existing references to a small window bridge in the classic script and read them here. Do not recreate the video or HLS object to work around scope issues.

## 6. Add Cinema Mode to the real playback Settings menu

In the existing `playerOptions()` function's general **Playback** branch, add an entry using its existing local `item()` helper:

```js
item('Cinema Mode', 'window.forkimiCinema.toggle()', !!user.cinemaMode)
```

Place it beside Speed, Quality, Picture size, Servers, and Audio & subtitles. This is the repository's actual Settings convention; there is no React Settings component to modify.

The bridge uses `uiMode: 'view'`: VANTA's own transport, seeking, volume, playback speed, HLS quality, audio, subtitle, server, picture-size and episode menus remain authoritative. Cinema Mode adds only camera/seat, graphics, and exit UI.

To restore Cinema Mode for a newly started movie when the persisted preference is enabled, call this near the end of the existing `start()` path, **after** the real player has been shown and its existing source-loading path has begun:

```js
window.forkimiCinema?.syncTitle();
if (user.cinemaMode) window.forkimiCinema?.open();
```

This does not call `loadVideo()` and does not begin another provider/HLS request.

At the beginning of the real `exitPlayer()`, before its existing `resetMedia()`, add:

```js
window.forkimiCinema?.close();
```

Closing Cinema Mode itself must never call `exitPlayer()` or `resetMedia()`. The bridge captures Escape only while Cinema Mode is active and the VANTA options menu is closed. Space, arrows, C, M, F, N, and other existing VANTA shortcuts remain with the repository's document keydown handler because `keyboardControls` is false.

## 7. Why playback and providers remain intact

- `initCinemaMode` receives the real `video`, not a URL.
- It never assigns `video.src`, calls `load()`, creates another video, or invokes `Hls.attachMedia()`.
- `loadVideo()`, `playStreamAt()`, partial provider discovery, `recoverPlayback()`, `loadAttempt`, and `resume` remain untouched.
- Entering/exiting does not call `record()` more often, increment `loadAttempt`, revoke `objectURL`/`activeBlobUrls`, destroy `hls`, or alter current time.
- Movie/provider changes still use the same element, so `setVideo()` is not needed. The bridge only refreshes the displayed title.
- The native player remains mounted beneath the auditorium. `exitPlayer()` retains its existing teardown behavior only when the user genuinely leaves playback.

## 8. Compatibility expectations and fallbacks

| Source type | Cinema Mode expectation |
| --- | --- |
| HLS.js + MSE through the existing proxy | Supported when decoded frames are origin-clean; keep the existing Hls instance |
| Native HLS | Supported where the WebView decodes it and CORS permits texture upload |
| Progressive MP4/WebM/custom URL | Supported with codec and CORS permission |
| Local file / `blob:` URL | Supported when the WebView supports the codecs; no blob revocation on view changes |
| HEVC/AV1/MKV/AC-3/DTS | Entirely WebView/OS codec dependent; Cinema Mode adds no decoder |
| DRM-protected video | May be blocked from WebGL by design; never bypass protection |
| Iframe provider | Cannot become a VideoTexture; retain the real iframe/native fallback where the provider permits it |
| WebGL2 unavailable/context lost | Keep normal VANTA playback and report the limitation |

No iframe-based provider implementation was found in the inspected player, so the bridge does not pretend one exists. The core module still accepts `fallbackElement` for a future real provider. For an origin-tainted video, the bridge deliberately closes Cinema Mode and preserves the existing native playback session instead of reloading with different credentials.

## 9. Desktop/Tauri follow-up required

The desktop wrapper lives in `src-tauri/`. For native packaging checks, follow the repository README.

1. Inspect the installed Tauri version and capabilities.
2. Verify WebGL2 in the exact WebView: Chromium/WebView2, WebKitGTK, or WKWebView.
3. Keep the same frontend integration. The existing `full()` uses `player.requestFullscreen()`; no Tauri API is required for DOM fullscreen where supported.
4. If native window fullscreen is needed, adapt the real desktop wrapper through `onFullscreenRequest`; do not import an assumed Tauri version.
5. Test remote media CSP/connect-src, custom protocols, blob URLs, WebGL disabled flags, and OS codec availability in the packaged app, not only in a desktop browser.

## 10. Clean removal

Call `window.forkimiCinema?.destroy()`, remove the new module script and Playback menu item, delete `cinema/`, and uninstall Three.js if unused. The original player requires no provider rollback because its source loading, HLS session, recovery, persistence and normal exit path were never replaced.

## 11. IMAX 3D scene

Cinema Mode can build two auditoriums. `cinema/imax/` holds the imported IMAX 3D scene (`Cinema.ts`, `screen.ts`, `seats.ts`, `architecture.ts`, `builder.ts`, `floor.ts`, `materials.ts`, `textures.ts`, `film.ts`, `config.ts`) plus the adapter `imax-cinema.ts` / `imax-cinema.css`; the classic scene files stay where they were. `forkimi-bridge.ts` picks the scene from `bindings.getScene?.()` (anything other than `'classic'` means `'imax'`) and talks to either one through the same `CinemaMode` contract.

- **Setting:** Player gear → Cinema settings → "Cinema scene · IMAX 3D / Classic" writes `user.cinemaScene` and calls `window.forkimiCinema.setScene(v)` (also `VANTA_PLAYER.setCinemaScene`, readable with `VANTA_PLAYER.getCinemaScene()`). A scene swap destroys the running scene; if Cinema Mode is open it reopens straight away in the new auditorium, otherwise the next open builds it. "Cinema screen size" still applies (it scales the camera's apparent screen; 1.25 = neutral).
- **Cinema picture (Fit / Fill):** Player gear → Cinema settings → "Cinema picture · Fit/Fill" opens a submenu. **Fit** (default) shows the whole movie with bars, exactly as before. **Fill** crops the edges so the picture covers 100 % of the curved IMAX screen (`fitRect(aspect, metrics, "fill")` returns the smallest covering rectangle with the movie's aspect intact; the shader's `inside` test crops the overflow). The choice is stored per profile as `user.cinemaScreenFill`, applied live through `cinema.setFitMode()` / `setSettings({ screenFill })`, and survives aspect changes and scene rebuilds. `window.forkimiCinema.setFill('fit' | 'fill')`.
- **Seat and screen light** live in the VANTA gear menu. Six views include the centered default, a side aisle and the booth. Drag, pinch, scroll or pick an individual seat to adjust the view. Reduced motion skips the seat flight. The balanced preset caps rendering at 2.3 million pixels and uses simplified instanced seats.
- **Ambilight** defaults off. The three screen panels follow separate movie regions. A single 8×8 readback of the visible crop also drives twelve linear RGB samples across the four edges. The shader in `spill.ts` blends them across the actual walls, ceiling and floor with distance falloff. Ambilight raises this reflection over the natural spill with a 3.4/s fade. Screen light controls both effects from Off to Vivid. These settings persist per profile. Classic retains its own lighting.
- **Video source:** the adapter receives the existing VANTA `video` element and attaches it as a `THREE.VideoTexture`. It never sets `src`, calls `load()`, creates a second video or touches HLS/audio. While the movie has no frames yet, the screen shows its idle "house" picture; the real picture replaces it when `readyState >= 2` and real `videoWidth`/`videoHeight` exist. If WebGL cannot read the frames (tainted cross-origin source), the scene reports `onTextureUnavailable` once, the host shows a notice and closes Cinema Mode back to the normal player.
- **Measured screen:** `measureScreen()` in `screen.ts` measures the generated screen mesh from its own surface function: playable width is the arc length along the curved bottom edge (23.58 m), playable height is the shortest column (15 m; the drooping corners and crowned top are excluded). `fitRect(aspect, metrics, mode)` letterboxes or pillarboxes ("fit") or crops to cover ("fill") the playing video's real aspect into that rectangle, refits on `loadedmetadata`/`resize` and whenever the fit mode changes, and falls back to 16:9 before dimensions exist. `createScreen()` exposes the same values as `metrics`; `IMAX_SCREEN_FRAME` and `cinema.getScreenMetrics()` expose them outside.
- **Screen-light spill:** `screen.ts` reads the 8×8 probe on every screen frame (~30 Hz, no 200 ms gate any more) and eases the average (and the three Ambilight edge colours) towards it with a frame-rate-independent exponential step, `1 - exp(-dt / SPILL.tau)` with `tau = 0.11 s` (63 % of a change in ~0.1 s, 95 % in ~0.33 s). The first sample after attaching a video, switching source, or resuming after a gap longer than `SPILL.snapGap` (0.4 s — pause, seek) snaps straight to the picture instead of gliding from the old colour. `Cinema.tintLights()` follows the eased `screen.average` each frame for the three `RectAreaLight` panels and the key light, without allocating colours.
- **Dimming lights:** `addHouseLights()` adds six warm `PointLight`s on the gantries/walls, and the wall washes, pilaster/louvre points, rear fill and hemisphere light all share the same `dimLights` dimmer; only the two blue aisle step lights stay constant. `setHouseLevel(level)` fades the dimmer quadratically (`k = level²`): dimmed lights bottom out at 5 % of their base (20× darker), the visible fixtures (`warmBulb`, `amberDot`, `sconce`, `boothLamp`) at 3–8 %, the fill at 4 % and the hemisphere at zero. The adapter targets `0` while a movie is playing (house blacked out — only the screen lights the room), 0.55 when paused/buffering or showing the house screen, and back to 1 when closed; brightness eases in the render loop at 1.7/s.
- **Controls and keys:** the IMAX scene is created with `{ keyboard: false }`, so WASD/arrows/R do not take over VANTA's shortcuts (Space, arrows, C, M, F, N stay with the player). Mouse drag to look, wheel to zoom and clicking a seat still work, as does Escape to leave.
- **Subtitles:** the classic scene hides VANTA's `#subOverlay` because it projects cues itself. The IMAX scene has no subtitle overlay of its own, so VANTA's `#subOverlay` (z-index 6) stays visible above the canvas host (z-index 5) and below the bar/menus (8/9).

Removal follows section 10; delete `cinema/imax/` as well. `tests/imax-cinema.test.cjs` covers the file layout, measured screen math and fit/fill rectangles, the "existing video only" rule, the cross-origin fallback, the dimming lights, the eased screen spill (step-response numbers at 30/60/144 fps), the Ambilight toggle/colour maths/wiring, Fill-mode wiring and settings persistence, scene selection/switching, and the keyboard/subtitle rules.

## 12. Cinema sound (theatre reverb)

While Cinema Mode is open, the movie's audio also gets a live theatre reverb, built with the Web Audio API — the browser equivalent of Roblox's reverb effect on a sound (decay time, pre-delay, early reflections, wet/dry level, damping). `cinema/reverb-ir.mjs` (+ `.d.mts`) is the pure-maths impulse-response generator and `cinema/cinema-audio.ts` is the audio graph; the bridge owns one engine and switches it with the auditorium.

- **Graph:** `video → MediaElementAudioSourceNode`, then two branches into a master gain and a safety limiter: the **dry** branch is a plain gain of 1 (no EQ, no level change), and the **wet** branch is `high-pass → low-pass → ConvolverNode → warmth low-shelf → wet gain`. Everything in the wet branch only affects the reverb return.
- **Impulse response:** a few discrete early reflections after a pre-delay (alternating left/right walls), then a diffuse noise tail that decays 60 dB over the preset's RT60 and is progressively damped. Left and right use independent noise, so the tail is wide instead of a mono echo. Each channel is normalised to energy 1 and the convolver runs with `normalize = false`, so the wet gain in the preset is the true reverb level on every browser.
- **Presets** (`REVERB_PRESETS`): `imax` — RT60 2.2 s (measured ≈ 2.0 s), pre-delay 26 ms, wet 0.21 (−13.6 dB under the dry sound), warm low shelf on the return; `classic` — RT60 1.5 s (measured ≈ 1.4 s), pre-delay 16 ms, wet 0.17 (−15.4 dB). Audible in the gaps, never louder than dialogue. Change `wet`/`rt60` there to taste; `tests/cinema-audio.test.cjs` keeps the wet mix inside −18…−10.5 dB.
- **Reverb** in Cinema settings selects Off, Subtle (60%), Theater (100%, default) or Immersive (120%) for this profile. The value scales only the wet gain. Off before first entry leaves the native path intact. Closing Cinema Mode fades the return to silence. After 800 ms the old branch is disconnected.
- **Transitions** use two independent convolvers during a scene swap. Matching 90 ms exponential time constants keep the summed gain bounded. Rapid reversals can reuse the fading room. Pauses let the tail decay naturally. Seeking or emptying the element fades the old room with a 12 ms time constant and starts fresh using a cached response. The dry path and safety limiter stay connected, with no extra dialogue delay from the effect.
- **Measurements** at 24 kHz with the deterministic noise fixture are unchanged. IMAX measures 2.019 s RT60, −13.56 dB wet/dry, 0.0047 tail correlation and 0.8539 peak. Classic measures 1.397 s, −15.42 dB, −0.0002 and 0.8480. These are impulse and convolution tests before the Web Audio filters and limiter. They do not predict every film’s peak.
- **Cross-origin sources** must retain the host’s anonymous CORS setting. The engine declines initial attachment for an unapproved external URL without CORS. Browsers cannot reliably distinguish a silent scene from a muted cross-origin source after attachment. A source already bound to Web Audio cannot be detached to restore native sound. Keep the player’s same-origin media proxy and CORS settings intact.
- **Safety:** the `MediaElementAudioSourceNode` is attached only once the `AudioContext` is actually `running` (a suspended context would silence the movie). A context is created on the first Cinema entry (user gesture); `pointerdown`, `keydown` and `touchend` retry `resume()` until it runs. If Web Audio is missing or refuses, the movie continues with its native audio and the user gets one notice. The volume/mute controls of VANTA still apply to the element and therefore to the sound. Nothing here sets `src`, calls `load()`, creates media elements or touches HLS.
- **Tests:** `tests/cinema-audio.test.cjs` checks the presets, measures the impulse response (RT60 via Schroeder decay, silence before the first reflection, unity energy, near-zero L/R correlation, determinism), simulates dry + wet convolution on noise (wet/dry level, audible decaying tail after the sound stops, no clipping peaks), and checks the wiring (single `createMediaElementSource`, running-state guard, dry path untouched, bridge on/off/swap rules).

Removal: delete `cinema/cinema-audio.ts`, `cinema/reverb-ir.mjs`, `cinema/reverb-ir.d.mts` and the `attachCinemaAudio` import / `syncAudio` lines in `cinema/forkimi-bridge.ts` (or restore the bridge from section 11's list).
