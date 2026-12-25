# Cinema Mode rendering and sightline audit

## Video color pipeline

### Problems removed

The original custom screen shader applied a weave, edge vignette, animated blank-frame noise and its own explicit color-space chunk. Those operations made the movie path harder to reason about and meant the source was not being displayed without alteration. The screen also lived in a scene using ACES and a non-1 exposure, making `toneMapped:false` and output conversion essential rather than optional.

### Corrected pipeline

1. The host's existing `HTMLVideoElement` is wrapped by `PlaybackOnlyVideoTexture`.
2. `videoTexture.colorSpace = THREE.SRGBColorSpace` declares the encoded source correctly.
3. Three.js samples that sRGB texture into linear working space.
4. The physical screen uses a stock `MeshBasicMaterial` with a white multiplier, `toneMapped:false`, and `fog:false`.
5. The material is unlit, so RectAreaLight, SpotLight, PointLights, HemisphereLight, shadow maps, and the sampled screen-light canvas cannot affect its pixels.
6. ACES and `toneMappingExposure = 0.82` are therefore used by the physical auditorium materials, not the movie.
7. `renderer.outputColorSpace = THREE.SRGBColorSpace` performs the single linear-to-sRGB output transform through Three.js's standard material chunks.
8. There is no custom gamma function, second sRGB encode, tone-map call, saturation/contrast control, brightness uniform, weave, vignette, noise, bloom, or post-processing pass on the video.

This is intentionally a source-fidelity path, not a brightness workaround. The original black level, contrast, saturation and highlight values are not artistically adjusted. Display-level OS/HDR color management can still make two different surfaces/screens look different and is outside WebGL's control.

### Dynamic light independence

The 24×16 `sampleCanvas` reads a tiny frame average at roughly 4 Hz while playing. Its pixel array is used only to choose RectAreaLight/SpotLight/PointLight colors and intensities. That canvas is never assigned to `screenMaterial.map` and no auditorium material writes back to the video element or VideoTexture. When sampling fails because a source is origin-tainted, `onTextureUnavailable` reports the problem once and playback is not reloaded.

### Room light response

The sampled frame luminance is compressed (`compressLuminance`, a square root) before it reaches the lights, and every screen-driven intensity is clamped at a named module ceiling in `auditorium.ts`: `SCREEN_LIGHT_MAX_INTENSITY` for the RectAreaLight, `SHADOW_LIGHT_MAX_INTENSITY` for the SpotLight, `SPILL_LIGHT_MAX_INTENSITY` for the two PointLights. A bright frame therefore tints the room with the film's color instead of flooding it to white; the paused/non-playing base look is unchanged because the ramp is only different at the top end.

The sampled tint is not desaturated. `CinemaMode` only mixes the sampled color toward the neutral spill (`neutralSpillColor`) when the sampled luminance is below `LOW_LUMINANCE_NEUTRAL_MIX` (0.06), so a near-black frame still reads as neutral ambient rather than a black room while a normal frame keeps its full sampled saturation.

### Render tier and the colored spill lights

`resolveRenderTier` requires a coarse pointer for every `low` verdict: either a short viewport edge ≤ 900 CSS px, or ≤ 2 GB `deviceMemory` combined with the coarse pointer. Bare `hardwareConcurrency ≤ 2` or `deviceMemory ≤ 2` no longer demotes a device, because a power-managed or virtualised desktop reporting two cores still has a fine pointer and a real GPU. `index.html`'s `isLowPowerDevice()` applies the identical rule.

On the low tier the two colored spill lights are never hidden or zeroed. They stay visible at half intensity (`LOW_TIER_SPILL_FACTOR = 0.5`), because deleting them left only the neutral key light and washed the room out. The low tier still keeps its cheaper paths: `antialias: false`, `PCFShadowMap`, a 512 px shadow map, shadows updated only on scene change, a 16-segment curved screen, a capped pixel ratio, a ~1080p texture downscaler and coarser light sampling.

### Cinema themes

The theater is the built-in default and has no theme module: `cinema/themes/index.ts` returns `null` from `resolveCinemaTheme`/`resolveCinemaEnvironment` for it, so the renderer keeps `buildAuditorium` plus the historical background (0x020203), fog (FogExp2 0x030304, 0.009), camera planes (0.08/120) and framing values unchanged. Any other theme supplies its own scene builder and a `CinemaThemeEnvironment` carrying background, fog, camera planes, screen target, screen half width, housing top/bottom, rear bound, riser slope and max pullback; Moon is the only such theme today.

Removing a theme means deleting its module, the import line that names it and its entry in `THEME_MODULES` in `cinema/themes/index.ts` - nothing else in the codebase names a theme module. A saved profile that still names the removed theme falls back to `theater` through `normalizeCinemaTheme`.

The movie screen surface keeps the shared `createScreenMaterial` (unlit, `toneMapped: false`) and the unit-mesh `curvedVideoGeometry` contract, so movie pixels are still never tone mapped or lit by a theme.

Moon's own screen-driven light ceilings (`MOON_SCREEN_LIGHT_MAX`, `MOON_SPOT_LIGHT_MAX`, `MOON_SPILL_LIGHT_MAX`) are much lower than the theater's, because open space has almost nothing to bounce off; every intensity is still `Math.min`-capped with the same compressed luminance.

### IMAX theme

IMAX is the third selectable theme ('theater' is still the default). It lives in `cinema/imax/` and ships its own engine: its own renderer and canvas inside the same `#vantaCinemaHost`, its own seat layout and a screen measured from the generated mesh. `CinemaMode` cannot build it, so the theme name is accepted by `cinema/themes/index.ts` through `EXTERNAL_THEMES` (never through `THEME_MODULES`) and the forkimi bridge picks the engine by theme name: `initImaxCinema` for `'imax'`, `initCinemaMode({ ...options, theme })` otherwise. `sceneThemeFor()` maps an external theme to `'theater'`, so `CinemaMode` is never handed a theme it cannot build.

Removing IMAX means deleting `cinema/imax/`, dropping `'imax'` from `EXTERNAL_THEMES`, deleting the bridge's engine branch (`engineFor`/`initImaxCinema`) and the `cinemaThemes` row in `index.html`; the saved profile then falls back to `theater` through `normalizeCinemaTheme`.

## Screen visibility and all-seat sightlines

### Geometry retained

All 308 chairs, all eight instanced chair parts, curved rows, platforms, stairs, acoustic walls, screen housing, and architectural detail remain. No chairs are hidden or removed.

### Corrections

- Stadium tier rise increased from 0.42 m to 0.54 m. The previous rise allowed the next row's approximately 1.8 m headrest top to intersect lower-screen sightlines.
- Base seated eye height is 1.62 m above each tier, with the eye slightly forward of the seat back rather than inside/behind it.
- Existing rear doors and exit signs now sit on a supporting upper rear concourse consistent with the revised stadium height.
- `calibrateSeatSightlines()` checks every seat against five points across the physical lower screen mask and against every closer-row headrest. If an off-axis line still intersects a headrest, only that viewpoint's camera eye is raised; chair geometry is untouched.
- A second independent pass reports `blockedSeats` and `minimumClearance`. The host displays this real report after scene construction; it is not a hardcoded success label.
- The default remains rear-center seat L1, with the higher stadium tier providing a natural, nearly level view toward screen center.
- Camera FOV is seat-aware between 50° and 64°. Rear seats keep a tighter cinematic composition; close front rows receive enough vertical field of view for the full housing and lower edge. FOV, position and orientation are eased during seat changes.

The audit is a conservative geometric headrest model, not a replacement for GPU screenshots at every seat. It specifically tests lower-screen visibility, which was the observed failure. Extreme manual drag angles can intentionally look away from the screen and are not considered viewing obstructions.

## Playback and resource audit

- Eight instanced meshes represent all chair parts; wall fins and ceiling beams are also instanced.
- Aisle illumination is primarily emissive geometry with only a few real point lights, avoiding dozens of forward-light evaluations.
- Three.js `requestVideoFrameCallback` supplies new-frame updates where supported. The compatibility path uploads only while playing and not seeking. `loadeddata`, `canplay`, and `seeked` force one paused-frame upload when appropriate.
- Light sampling stops while paused. No second media request or canvas capture stream exists.
- Closing cancels the animation frame but retains the auditorium for inexpensive re-entry. It does not rebuild geometry, recreate UI, or reload media.
- Repeated entry/exit uses the same renderer, texture binding, seats, materials, ResizeObserver and event set.
- `destroy()` aborts video listeners, removes track listeners and global listeners, disconnects ResizeObserver, restores fallback styles, cancels animation/timers, disposes video/data/procedural/material textures, geometries, materials and renderer, then removes the DOM.
- Seat/quality CSS updates now occur only when those values change rather than rewriting all 308 seat buttons and the play icon on every playback state push.

## Verification checklist

Use the same paused source frame in normal VANTA and Cinema Mode:

1. Match a frame containing near-black shadow detail, mid-gray, saturated color, and a bright non-clipped highlight.
2. Compare after the entrance transition has fully ended; the intentional entrance fade/brightness animation is not part of steady-state color rendering.
3. Verify that changing screen-spill or exposure-sensitive auditorium quality changes the room but not the movie pixels.
4. Inspect the entire lower physical mask from L1, front center, front outer, middle side, rear center and rear outer seats; use `getSightlineReport()` for the full 308-seat analytic pass.
5. Play/pause, seek while paused, change volume/rate, switch native and custom subtitles, and enter/exit repeatedly while watching `currentTime` and the existing HLS instance identity.
6. Test Low/Balanced/High and confirm source `videoWidth`/`videoHeight` and HLS level do not change.
7. Run the production build and test in the actual packaged WebView. Browser-only success is not proof of Tauri WebView, codec, CORS or DRM compatibility.
