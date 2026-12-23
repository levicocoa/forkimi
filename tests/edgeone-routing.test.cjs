const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const origin = "https://movies-production-359442c6.up.railway.app";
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
