# Kip

Kip is the web app in forkimi. It shares `index.html` with the VANTA desktop app. The web rename keeps the existing `vanta-1` profile data and shared links intact.

## Watching on the web

- Follow a series from its details to see **New episodes for you** on Home. **My List → Following** keeps followed shows together. Following and saving are independent. Use the check button beside a released episode notification to mark that episode watched and remove it from notifications and Home. Undo restores it without inventing playback timestamps.
- The notification bell has **For you**, **New films**, unread indicators and **Mark all as read**. Reading a notification leaves unwatched episodes on Home. Marking an episode watched removes its notification. Episode notifications open the relevant season without starting playback.
- Open **Release calendar** from Browse or notifications for confirmed dates for saved movies and saved or followed shows. It covers the next 90 days and the last two weeks. Missing dates stay unannounced. Catalog dates can change and do not guarantee streaming availability or a release hour. Retry refreshes metadata after a lookup failure.
- Rate a title **Dislike**, **Like** or **Love** in its details. Likes and loves seed recommendations on the next Home visit, with loves preferred. Dislikes are excluded from Home discovery and recommendation shelves. Ratings apply to the current profile.
- **New** poster badges cover titles released in the last 30 days. **New episode** covers a known episode released in the last 14 days and retires when it is played to completion or marked watched. Episode metadata is fetched for saved or followed shows when their releases are checked.
- Collection links in film details open franchise pages with release order and newest-first sorting. Harry Potter title details link to **Harry Potter & the Wizarding World**, including the original films, Fantastic Beasts and the Harry Potter series. Its story order puts Fantastic Beasts first and the separate TV adaptation after the films.
- In **Settings → Profile → Profile backup**, download your list, progress, followed shows, ratings, bookmarks and settings as JSON. Restore previews the backup and creates a separate profile. Existing profiles stay intact. Backups include viewing history, so keep them private. File transfer is manual. Automatic device sync and watch parties are deferred.
- Accurate intro and recap skipping is deferred until verified, episode-specific timing data is available. Kip does not guess skip intervals.

- On iPhone, use Safari’s **Share → Add to Home Screen** and open Kip from its icon. The standalone layout has tabs for Home, Search, Anime and My List. Movies and TV Shows are under Browse. Tap the active tab to return to the top. Streaming requires a connection.
- Home mixes movies with recent popular series. On high-resolution screens the featured backdrop upgrades to the original when available, except on connections reporting data saver or 2G.
- In My List, filter by words or year, hide watched titles, or shuffle to choose from your current results. Scenes groups bookmarks by title. In long seasons, search by episode number or visible title. Sort newest first or show only unwatched episodes. Finishing an episode queues the next confirmed release in Continue Watching.
- Kip displays overlapping captions, removes subtitle formatting codes and stops its caption animation loop when paused. Subtitles load automatically from available tracks.

- Open **Profile → Settings** or press **`,`** while browsing. Changes save automatically for this profile in this browser. Preview six themes, resize posters, or turn off trailers and automatic slides.
- In **Playback**, set defaults for quality, speed and framing, or hide spoilers for unwatched episodes. Preview subtitle styles in **Subtitles**. Quality and language choices depend on the tracks available.
- **Profile** lets you stop saving searches and clear saved searches, progress or bookmarks separately. Each action asks for confirmation. Resetting preferences keeps your list, viewing history and bookmarks.
- Click, tap, or press Escape, Enter or Space to skip the silent startup animation. Profile settings let you turn it off. Reduced motion skips it too.
- Choose a featured thumbnail, swipe the banner on a phone, or pause the slideshow. Use **See all** to expand a row. Hover over or focus a poster to save it with **+**. Touch screens show the button directly.
- **Pick for me** filters released movies by genre, runtime and rating. Pick another skips repeats and titles marked Watched. Search and genre pages can load additional results. Select a cast member on a title page to explore their other credits.
- **My List** groups Saved, Following, Continue, Watched and Scenes for each profile. Movies become watched at 98% completion. Released episodes can be marked watched individually from notifications. Finishing or marking one episode never marks the whole series watched. Older Favorites data remains in profile backups.
- Press **B** or use the bookmark menu to save a scene in a stream. Revisit it from the title page or jump to and remove it from the player. Local files stay out of bookmarks and watch history.
- Click the duration to toggle time remaining. In player settings, set a sleep timer for 15–90 minutes or stop at the end of the current title before autoplay. Exiting the player clears the timer.
- Under **Audio and subtitles → Subtitle appearance & sync**, adjust Kip subtitle size, font, weight, color, edge, background, position and timing. Timing changes in 0.25 second steps and resets on the next title or episode. Native track styling depends on the browser.

- Pick a profile to see its Continue Watching row. The info button opens resume, start over, removal and sharing actions. Starting over keeps the current TV episode. My List stays separate from viewing history.
- Press / for Search and Enter to run a query immediately. Search and My List have type, decade, rating and ordering controls. The six most recent searches are saved locally per profile and can be cleared on Search.
- Copy a link from title details. For example, `?tmdb=940009` opens a movie after profile selection and `?tmdb=1399&type=tv` opens a series. Links include only the catalog ID and type. Back and Forward navigate title details.
- **Episodes** on the title page and in the player shows stills, runtimes and saved progress per profile. Expand the upcoming date for the season schedule. Only episodes with a valid catalog air date on or before your local date can start, including through Next and autoplay. Air dates do not specify a release hour or guarantee a stream. Next can cross into the following season.
- Play, Space and video taps never prompt for a file during loading or failure. Use **Retry servers**, **Episodes**, or the back arrow. Local video is only available through the explicit **Open video file** setting.
- The player gear includes Cinema audio, remembered HLS quality, and optional TV autoplay. Dismiss Up Next to skip automatic advancement. The player remembers audio and caption preferences when matching tracks are available. Use Retry servers if playback fails.
- **Cinema audio** on the player or in **Settings → Audio** adds reverb to normal playback. Choose Subtle, Theater or Immersive. It defaults to off. The old 3D auditoriums are no longer imported by the site.
- **Anime** opens Japanese animation series and film shelves. Leaving the tab restores your regular theme. Home highlights released movies and scripted series. Search still covers the full catalog.

Run `npm.cmd test`, `npx.cmd tsc -p cinema/tsconfig.json` and `npm.cmd run build` from the repository root on Windows. Local Vite proxies the API. EdgeOne uses the root middleware for production. Vercel uses the external rewrite in `vercel.json`. On kipeu.vercel.app only, Vercel Web Analytics is loaded from the same origin with query strings and fragments removed from event URLs. Netlify uses the API rewrite in `public/_redirects`, copied into `dist` during the build. HTTPS pages upgrade insecure playlist URLs. Servers are ranked by reported resolution, then provider preference. Native HLS browsers may adapt playback quality automatically.

Recent theatrical movies can show **CAM likely** when release and provider data lists no home release. This is a warning about the release window. Actual source quality remains unverified. Missing data, provider failures, old films and TV series do not generate CAM warnings. Any listed streaming, rental, purchase, free or ad-supported availability, or a past digital, physical or TV release, suppresses the warning. The title page explains that HD/4K availability and timing vary. Availability data is attributed to JustWatch.

Open **What’s new** from your profile menu or the footer to read dated, customer-facing release notes. A small New indicator in the profile menu clears after you view the latest entry. After profile selection, a small prompt offers the latest unseen update once per release for each profile. Choose See what’s new to open it or Not now to continue. Dismissing the prompt leaves the log available from the menu. Existing title links and active player views stay uninterrupted. The full log works without a network request.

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
