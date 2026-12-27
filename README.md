# VANTA

VANTA runs as a static web app and as a Tauri v2 desktop app with Discord Rich Presence. Both use the same `index.html`.

## Watching on the web

- Pick a profile to see its Continue Watching row. The info button opens resume, start over, removal and sharing actions. Starting over keeps the current TV episode. My List stays separate from viewing history.
- Press / for Search and Enter to run a query immediately. Search and My List have type, decade, rating and ordering controls. The six most recent searches are saved locally per profile and can be cleared on Search.
- Copy a link from title details. For example, `?tmdb=940009` opens a movie after profile selection and `?tmdb=1399&type=tv` opens a series. Links include only the catalog ID and type. Back and Forward navigate title details.
- The player gear includes Cinema settings, remembered HLS quality, and optional TV autoplay. Dismiss Up Next to skip automatic advancement. The player remembers audio and caption preferences when matching tracks are available. Use Retry servers if playback fails.
- Cinema Mode starts in IMAX 3D. Choose a seat, drag to look around, scroll or pinch to zoom, and press Escape to leave. Under Cinema settings, adjust screen light, Ambilight, framing and reverb, or select Classic. See [the integration guide](cinema/FORKIMI_INTEGRATION.md) for the rendering and sound contracts.

Run `npm.cmd test`, `npx.cmd tsc -p cinema/tsconfig.json` and `npm.cmd run build` from the repository root on Windows. Local Vite proxies the API. EdgeOne uses the root middleware for production.

## Discord setup

1. Open the [Discord Developer Portal](https://discord.com/developers/applications) and select **New Application**. Name it **VANTA**.
2. Copy **Application ID** from **General Information**. VANTA's default application ID is configured in `src-tauri/src/discord.rs`. To override it, set `DISCORD_CLIENT_ID` in the shell that launches or builds VANTA.
3. Open the Discord desktop client and enable activity sharing under **User Settings → Activity Privacy**.

The default ID is included in the binary so installed copies can connect without environment setup. A runtime environment value overrides it. Playback presence can share the title or local filename, playback state, progress, and TMDB poster with Discord.

## Desktop development and builds

Install Node.js 22.12+ (or a newer supported LTS release), stable Rust, and the [Tauri v2 platform prerequisites](https://v2.tauri.app/start/prerequisites/). These include MSVC C++ Build Tools and WebView2 on Windows, Xcode Command Line Tools on macOS, and WebKitGTK 4.1 development packages on Linux. The Tauri v2 CLI is installed by `npm ci`.

```powershell
npm ci
$env:DISCORD_CLIENT_ID = "YOUR_APPLICATION_ID"
npm run tauri -- dev
```

On macOS or Linux, use `export DISCORD_CLIENT_ID=YOUR_APPLICATION_ID` before running the same npm command. Build the native binary and platform installers with `npm run tauri -- build`. Installers are written under `src-tauri/target/release/bundle/`. If you installed the Rust Tauri CLI separately, `cargo tauri dev` and `cargo tauri build` also work.

## Static web deployment

Use `npm ci` and `npm run build`, then publish `dist/`. EdgeOne Pages uses the existing build and API rewrite configuration. Normal browsers use the same page with the Discord bridge inactive.
