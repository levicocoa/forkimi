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

test('Vercel leaves the EdgeOne handler alone and routes API calls to the same Bun service',async()=>{
  const {middleware}=await getMiddleware();
  assert.equal(middleware(new Request('https://kipeu.vercel.app/api/sources')),undefined);
  const rules=JSON.parse(fs.readFileSync(path.join(__dirname,'../vercel.json'),'utf8'));
  assert.deepEqual(rules.rewrites,[{source:'/episode-markers',destination:'https://api.introdb.app/segments'},{source:'/api/:path*',destination:origin+'/api/:path*'}]);
  assert.equal(rules.headers[0].headers[0].value,'no-store');
});
test('Web Analytics runs only on Kip production and strips the query and fragment before sending',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  const start=html.indexOf('// Same-origin Vercel Web Analytics');
  const code=html.slice(start,html.indexOf('</script>',start));
  for(const hostname of ['localhost','kipeu.netlify.app','kipeu.vercel.app']) {
    const tags=[],window={},location=new URL('https://'+hostname+'/?tmdb=12#test');
    require('node:vm').runInNewContext(code,{URL,location,window,document:{head:{append:t=>tags.push(t)},createElement:()=>({})}});
    if (hostname!=='kipeu.vercel.app') {assert.equal(tags.length,0);continue}
    assert.equal(tags.length,1);assert.equal(tags[0].src,'/_vercel/insights/script.js');
    assert.equal(window.vaq[0][0],'beforeSend');assert.equal(window.vaq[0][1]({url:location.href}).url,location.origin+'/');
  }
});
