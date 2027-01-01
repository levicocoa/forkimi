# Picture and audience audit · January 1, 2027

## Washed-out playback

The shipped player displays its existing HTML video element directly. The Three.js cinema renderers remain legacy modules and are not connected to this player. Cinema audio and Smart volume use Web Audio only.

The active video and its player have no brightness, contrast, saturation or gamma filter, no translucent white overlay and no opacity reduction. The controls place dark gradients over the picture while visible. The winter snow is hidden during playback. The backdrop artwork is hidden once a source loads. The API proxy rewrites playlist URLs and forwards video bytes; it does not decode, re-encode or grade frames.

The default Highest available path did force the largest compatible rendition and then the highest bitrate, checking codec support but ignoring VIDEO-RANGE. That can select a PQ or HLG variant even on a standard display. The revised selection prefers an SDR ladder when the browser does not report high video dynamic range and an SDR ladder exists. An HDR-only source remains playable. Explicit Quality choices still expose the available renditions and now label SDR, PQ and HLG. Auto adaptation and native HLS remain controlled by their existing media engines. Unlabeled sources cannot establish their true color range.

Desktop Edge was tested with a silent, generated grayscale pattern through the real native video surface. Expected values [0,8,16,32,64,128,192,255] rendered as [0,8,16,31,64,128,192,255]. Black remains black. This excludes a general lifted-black filter in the desktop player; it does not establish the color correctness of an external encode, HDR metadata or a particular device. The WebKit phone suite passes UI checks but its local build cannot play the generated video fixture, so mobile video color still requires a physical-device check. No third-party movie or soundtrack was fetched for this audit.

The specific source of every reported washed-out film is not proven. A same-scene comparison with a user-provided clip or authorized local media would be needed to distinguish source mastering, HDR conversion, browser decoding and display settings. No arbitrary contrast or brightness correction was added.

## Requests are not viewers

The frontend's continueStreamDiscovery polls the title endpoint every second for up to 30 seconds while results remain incomplete. A single playback attempt can therefore produce an initial title lookup plus many polls. Source retries, replays, server changes, refreshes and separate TV episodes introduce more requests. The number is variable; 13 is not a conversion factor for people.

/api/proxy additionally carries media playlists, separate media segments and MP4 byte ranges. Its 8,667 requests in the supplied screenshot do not mean 8,667 viewers. The screenshot cannot recover historical unique viewers. There is no mathematically valid total obtained by dividing these request counts by 13.

The supplied title-request snapshot is:

| Title | Requests |
| --- | ---: |
| Avengers: Doomsday | 112 |
| Dune: Part Two | 83 |
| Harry Potter | 74 |
| Black Clover | 41 (episode 1: 21; episode 3: 20) |
| Iron Man 2 | 21 |
| King | 21 |

These initialize chart scores only. They never initialize viewer totals. The chart score is starting requests plus new qualified plays. It is a cumulative popularity chart, not a unique-viewer ranking or a claim about ten existing titles.

## New measurement

The audience client samples playback progress and sends a cumulative heartbeat about every 15 seconds, plus playback-state transitions. Paused time, stationary buffering, jumps from seeking and failed starts receive no watch-time credit. Playback speed is normalized to elapsed watch time. Server changes within a title keep the session; changing title, episode or profile starts another session. Local-file playback is excluded.

The backend deduplicates session sequence numbers, caps credited time to server elapsed time and counts a session once after at least 60 seconds. It stores hashed random browser identifiers, never profile names, IP addresses, playback URLs or subtitle content. Current watchers expire after 45 seconds without a playing heartbeat. Session details are retained for 31 days, with bounded storage; cumulative title plays remain for the chart. Unique browsers estimate browser installations, not identifiable people. A shared browser can represent several people and one person can use several browsers. This is client-reported measurement, not an authenticated or fraud-proof audience census.

The owner panel at /audience.html separates unique watching browsers, qualified playback sessions, watch hours and playing browsers. Its 1/7/30-day views describe sessions active within that period. It also shows starting requests and new plays separately. Localhost starts with zero measured viewers because historical requests cannot establish those values.

## Local preview and production

The frontend repository is forkimi. Its companion backend repository is movies. Both repositories need their corresponding changes for production counting.

1. In movies, run node src/audience-server.js. It binds only 127.0.0.1:5176 and loads no streaming providers. Its data file is data/audience-local.json.
2. In forkimi, run npm run dev and open http://127.0.0.1:5173/. The two audience paths proxy to port 5176; movie playback retains the existing API target. KIP_AUDIENCE_API_ORIGIN can override the development audience server.
3. Open http://127.0.0.1:5173/audience.html for owner counts. Playback begins contributing once it qualifies. Synthetic browser tests use fixtures and do not populate this dataset.

For production, deploy the movies backend changes as well as the frontend. Set AUDIENCE_ADMIN_TOKEN to a random secret of at least 24 characters. The owner panel asks for this secret and keeps it only in the password input; it is not embedded in the frontend or saved in browser storage. Production GET /api/audience remains unauthorized without it, including when a reverse proxy connects from loopback. The public chart remains accessible.

Set AUDIENCE_DATA_FILE to a path on a persistent backend volume, for example /data/audience.json. Without a persistent volume, a replacement deployment can lose new counts. The local preview and production use separate files. Only one backend writer should use a data file; horizontal replicas need shared storage before scaling this implementation.

## Checks

- Frontend unit tests cover SDR/HDR selection, range labels, chart seeds, new title inclusion and playback-credit accounting.
- Backend audience tests cover unique-browser vs session counts, sequence replay, time caps, persistence, authenticated owner access, malformed payloads and size limits.
- tests/browser/audience-picture.cjs covers profile selection and creation, the top poster notice, chart ordering/growth and desktop native grayscale fidelity.
- tests/browser/personal.cjs covers desktop, phone PWA and regular phone navigation, availability, profile persistence and notification behavior.
- Build and production-output validation remain required.
