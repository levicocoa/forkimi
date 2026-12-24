# VANTA

VANTA runs as a static web app and as a Tauri v2 desktop app with Discord Rich Presence. Both use the same `index.html`.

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
