# Personal features

The browser module in personal.mjs uses host bindings from index.html. Playback stays in the existing player. No shared service, account credentials, analytics or extra media elements are introduced.

The model module validates calendar dates, builds release events, orders collections and validates profile backups. Backups use format kip-profile and version 1. Only known title fields and supported preferences are accepted. Imported files are limited to 5 MB and restore into a new profile. A failed storage write rolls back the added profile in memory.

Release metadata comes from the existing TMDB client. At most four titles are checked concurrently, with only the seasons containing the last or next announced episode fetched. Home background checks cover followed shows. Opening notifications or the calendar checks saved titles too. Checks are cached per profile, title set and local day. Retry and changed-day refreshes bypass the TMDB memory cache. Missing dates never become playable episodes.

New-title badges last 30 days. Known new episodes last 14 days or until 98% watched. Reading a notification marks only its unread state. It does not change viewing progress. Following, personal ratings, Favorites and My List remain independent.

Run npm.cmd test for model and integration coverage. With Vite running, the optional real-browser suite runs with node tests/browser/personal.cjs. It requires an existing Playwright installation with Edge and WebKit available. Set KIP_PLAYWRIGHT_MODULE to that installation if it is outside the project. KIP_BASE_URL can target a local production preview. Browser contexts use isolated fixture profiles and catalog responses. The suite checks desktop and phone PWA flows, reload persistence, backup import and export, layout bounds and unreleased-episode guards. It does not attempt movie playback.
