const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const origin = "https://movies.go.altare.global";
const getMiddleware = () => import("../middleware.js");

test("EdgeOne rewrites stream requests to the fixed Railway origin", async () => {
  const { middleware } = await getMiddleware();
  const request = new Request("https://site.edgeone.app/api/stream/tv/324502/1/1?refresh=1&fast=1");
  const result = middleware({ request, rewrite: url => url });
  assert.equal(result, origin + "/api/stream/tv/324502/1/1?refresh=1&fast=1");
});

test("EdgeOne preserves encoded nested media URLs and Range request headers", async () => {
  const { middleware } = await getMiddleware();
  const query = "url=" + encodeURIComponent("https://media.example/master.m3u8?token=a%2Fb&v=2") +
    "&headers=" + encodeURIComponent(JSON.stringify({ Referer: "https://player.example/" }));
  const request = new Request("https://site.edgeone.app/api/proxy?" + query, { headers: { Range: "bytes=0-1023" } });
  assert.equal(middleware({ request, rewrite: url => url }), origin + "/api/proxy?" + query);
  assert.equal(request.headers.get("Range"), "bytes=0-1023");
});

test("EdgeOne keeps the browser media route same-origin and rewrites /api/proxy with its query", async () => {
  const { middleware, config } = await getMiddleware();
  // Browser builds prefix proxy URLs with an empty origin, so the route must match here.
  assert.ok(config.matcher.includes("/api/:path*"));
  assert.ok(config.matcher.includes("/api"));
  const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
  assert.ok(html.includes("const STREAM_MEDIA_ORIGIN = bundledDesktop ? (window.VANTA_API_ORIGIN || STREAM_API_FALLBACK) : '';"));
  const query = "url=" + encodeURIComponent("https://media.example/master.m3u8?token=a%2Fb") +
    "&headers=" + encodeURIComponent(JSON.stringify({ Referer: "https://player.example/" }));
  const result = middleware({ request: new Request("https://site.edgeone.app/api/proxy?" + query), rewrite: url => url });
  assert.equal(new URL(result).origin, origin);
  assert.equal(result, origin + "/api/proxy?" + query);
});

test("EdgeOne lets static pages and assets continue through the normal route", async () => {
  const { middleware } = await getMiddleware();
  for (const pathname of ["/", "/index.html", "/assets/poster.jpg", "/apiary"]) {
    assert.equal(middleware({ request: new Request("https://site.edgeone.app" + pathname), next: () => "static" }), "static");
  }
});

test("EdgeOne never treats an API path as an external origin", async () => {
  const { middleware } = await getMiddleware();
  const result = middleware({ request: new Request("https://site.edgeone.app/api//other.example/path"), rewrite: url => url });
  assert.equal(new URL(result).origin, origin);
});

test("EdgeOne build uses the production output and avoids caching API responses", () => {
  const config = JSON.parse(fs.readFileSync(path.join(__dirname, "../edgeone.json"), "utf8"));
  assert.equal(config.outputDirectory, "dist");
  assert.ok(config.headers.some(rule => rule.source === "/api/*" && rule.headers.some(header => header.key === "Cache-Control" && header.value === "no-store")));
});
