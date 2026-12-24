# VANTA Cinema Mode — integration entry point

## Use the repository-specific guide

For the actual **`levicocoa/forkimi`** application, follow [`FORKIMI_INTEGRATION.md`](./FORKIMI_INTEGRATION.md). It documents the real single-file DOM player, `video`, `hls`, `loadVideo()`, `resetMedia()`, `playerOptions()`, custom/native subtitles, persistence, EdgeOne/Railway streaming, and the supplied `forkimi-bridge.ts`.

The earlier demonstration names such as `vantaPlayer.getVideoElement()` and `vantaStore` are **not** APIs in that repository and must not be used.

## Module contract

```ts
import { initCinemaMode } from './cinema';

const cinema = initCinemaMode({
  videoElement,       // existing HTMLVideoElement, never a URL
  container,          // positioned full-size host
  title: 'Now playing',
  controls: true,
  uiMode: 'full',     // 'view' keeps the host player's transport authoritative
  keyboardControls: true,
  onExit() {},
  onError(error) {},
  onTextureUnavailable(error) {},
});
```

The host owns media loading and provider selection. The module never sets `video.src`, calls `load()`, creates a second video, attaches HLS, revokes blob URLs, re-encodes media, or bypasses DRM.

### Lifecycle

- `open()` / `close()` / `toggle()` — change only the viewing layer; do not tear down playback.
- `setVideo(element)` — rebind only if the host genuinely replaces its media element.
- `setTitle(title)` — update the cinema title.
- `updatePlaybackState(patch)` — optional adapter for play, time, volume, mute and rate.
- `setSeat(index)` / `getSeats()` — move among the 308 designated viewpoints.
- `getSightlineReport()` — return the measured one-time lower-screen geometric audit.
- `setQuality()` / `setSettings()` — auditorium rendering and camera options only.
- `setSubtitleTrack(language)` — select native TextTracks where used.
- `resize()` — normally automatic through ResizeObserver.
- `requestFullscreen()` — DOM fullscreen or the supplied host adapter.
- `getState()` — live playback, source size, seat, rendering and texture state.
- `destroy()` — final resource cleanup; not required for ordinary close/reopen.

### Host-player controls and subtitles

Set `uiMode:'view'` to hide the module transport while retaining camera/seat/graphics/exit controls. Set `keyboardControls:false` when the host already owns global shortcuts.

For a custom cue renderer, supply `getSubtitleText`, `getSubtitleLanguage`, and optionally `onSubtitleRequest`. Native `TextTrack` cues are supported automatically.

### Dependencies

```bash
npm install three
npm install -D @types/three
```

Three.js is the module's only runtime dependency. No models, images, HDRIs, post-processing packages or demo movie catalog are required.

### Rendering and quality

The movie uses an unlit `MeshBasicMaterial`, `VideoTexture.colorSpace = SRGBColorSpace`, `renderer.outputColorSpace = SRGBColorSpace`, `toneMapped:false`, and no fog or pixel-altering shader effects. ACES/exposure and dynamic movie-colored lights affect only the physical auditorium. The tiny light-sampling canvas is separate from the screen map.

Low/Balanced/High changes only auditorium render scale, dust/beam detail and shadow maps. It never changes movie source resolution, bitrate, decoder, HLS level or texture size.

### Compatibility

Cross-origin media needs CORS before source loading. HLS/MSE works through the host's existing element when frames are origin-clean. Local/blob media depends on WebView codecs. DRM and iframes cannot be assumed to support VideoTexture; preserve the real native player/fallback and never bypass provider security.

The public `forkimi` tree contains no Tauri wrapper, so its Tauri version cannot be inferred. See the repository guide for the required desktop follow-up.

### Clean removal

Call `destroy()`, remove the host/settings entry and `cinema/` directory, and uninstall Three.js if unused. The host's playback/provider implementation remains unchanged.
