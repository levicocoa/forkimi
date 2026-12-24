# EdgeOne website with the Railway API

The browser uses the website origin for `/api`. The root `middleware.js` sends
only API requests to the existing Railway service. EdgeOne continues serving the
website and images normally; Railway continues running the Bun backend. This
presents one website origin without migrating the working extraction runtime.

## Deploy on EdgeOne

1. Import or reconnect the `levicocoa/forkimi` repository to the existing EdgeOne
   project, with repository root as the project root and `main` as production.
2. Build and deploy from Git. `edgeone.json` supplies `npm ci`, `npm run build`,
   and the `dist` output directory. The root `middleware.js` must be included in
   the deployment source; uploading only the contents of `dist` does not include it.
3. Open `/api/sources` on the deployed website. It should return JSON containing
   `cinesrc` and `vidlink`, rather than the website HTML.
4. Play a known working title and check its server menu. The API routes preserve
   query parameters, including signed nested media URLs. Native rewrite forwards
   the request without downloading media into a JavaScript response body.

If the Railway service changes, update `MOVIES_API_ORIGIN` in `middleware.js`
and the local Vite proxy configuration together. The browser must continue using
same-origin `/api` paths. A direct-upload deployment must include the root
middleware source through EdgeOne tooling, or use Git deployment.

If the site receives HTML or a failed response from its API route during rollout,
the stream loader falls back to the existing Railway origin for discovery and
playback. A valid empty stream response does not trigger a second scrape.

## Local preview on Windows

Run `npm ci` once, then `npm run dev` in this repository. Open
`http://localhost:5173`. Vite forwards `/api` requests to the same Railway
backend; media does not require running the scraper on your PC. To use another
backend, copy `.env.example` to `.env.local` and change `MOVIES_API_ORIGIN`.

The browser requests `fast=1` to receive the first validated stream and polls
while `complete:false` to append alternatives without restarting playback.

## Web origin contract for media

The page uses two origins, and only the first one may leave the site origin:

- `STREAM_API` is the **discovery** origin for `/api/stream/...`. On the web build
  it starts empty and may fall back to the absolute Railway origin when the
  same-origin route does not answer with JSON.
- `STREAM_MEDIA_ORIGIN` is the **media/proxy** origin used by `proxyUrl()` and by
  subtitle fetches. On the web build it is always `''`, so every playlist, segment
  and subtitle request stays same-origin `/api/proxy?url=...`. Only the bundled
  desktop build (`tauri.localhost` / `tauri:`) prefixes the absolute origin.

Do not make the media origin follow the discovery fallback: a cross-origin
`/api/proxy` URL makes hls.js XHR fail CORS and playback breaks on the web only.

Post-deploy check: open `/api/sources` on the deployed site. It must return JSON
listing sources (`cinesrc`, `vidlink`), not the website HTML. A one-shot
`/api/sources` probe runs at startup and surfaces that state in the player error
message, so an HTML answer means the root `middleware.js` was not deployed.

## Why the API stays on Railway

EdgeOne lists 4 cores and 6 GB for its standard **build machine**. These resources
run the build, rather than an always-running backend process. EdgeOne Cloud
Functions have a Node.js runtime, a 30-second default maximum duration, and a
6 MB request/response body limit. The current backend uses Bun and can return
8 MB range chunks. Moving that server unchanged into a Cloud Function would
therefore change its runtime and break some media responses.

The middleware uses EdgeOne native external URL rewriting, documented separately
from Cloud Function handlers. It only makes the routing decision. This setup
does not move Railway CPU work to EdgeOne or promise faster upstream extraction;
startup improvements come from prefetching, sharing in-flight requests, and
returning validated streams earlier.

## Official platform references

- [Middleware: root file, route matching, and absolute URL rewrites](https://pages.edgeone.ai/document/middleware)
- [edgeone.json: build machine, Node version, output, and response headers](https://pages.edgeone.ai/document/edgeone-json)
- [Cloud Functions: supported runtimes and request/response limits](https://pages.edgeone.ai/document/cloud-functions)

The deployment configuration and rewrite behavior have local tests. A live
EdgeOne deployment must still pass the `/api/sources` and playback checks above;
local Vite does not execute EdgeOne middleware.
