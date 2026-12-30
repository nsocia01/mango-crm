// Opens the site in a real browser and fails if it got slow or wasteful.
// Limits are in budget.json. A site with a login or live data adds setup.mjs.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";

const here = import.meta.dirname;
const budget = JSON.parse(fs.readFileSync(path.join(here, "budget.json"), "utf8"));
const root = path.resolve(process.argv[2] ?? path.join(here, "..", budget.dir));
const extra = fs.existsSync(path.join(here, "setup.mjs")) ? await import("./setup.mjs") : {};

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2" };
const server = http.createServer((req, res) => {
  let file = path.join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!file.startsWith(root)) return res.writeHead(403).end();
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
  if (!fs.existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" }).end(fs.readFileSync(file));
}).listen(0);
const site = `http://localhost:${server.address().port}`;

let failed = 0;
const report = (what, value, limit, unit = "") => {
  const ok = value <= limit;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}: ${value}${unit} (limit ${limit}${unit})`);
};

const browser = await chromium.launch();
for (const [size, viewport] of [["computer", { width: 1280, height: 850 }], ["phone", { width: 390, height: 844 }]]) {
  for (const address of budget.pages) {
    console.log(`\n${address} on a ${size}`);
    const page = await (await browser.newContext({ viewport })).newPage();
    let dataRequests = 0, kb = 0, biggestImage = 0;
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => { if (["fetch", "xhr"].includes(r.resourceType()) && r.method() !== "OPTIONS") dataRequests++; });
    page.on("response", async (r) => {
      if (!r.url().startsWith(site)) return;
      const n = (await r.body().catch(() => "")).length / 1024;
      kb += n;
      if (r.request().resourceType() === "image") biggestImage = Math.max(biggestImage, n);
    });
    await page.addInitScript(() => {
      window.__shift = 0;
      new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__shift += e.value; }).observe({ type: "layout-shift", buffered: true });
      // A redraw = one element's contents thrown away and rebuilt.
      window.__redraws = new Map();
      new MutationObserver((list) => {
        for (const m of list) if (m.removedNodes.length && [...m.addedNodes].some((n) => n.querySelectorAll?.("*").length > 5)) window.__redraws.set(m.target, (window.__redraws.get(m.target) ?? 0) + 1);
      }).observe(document, { childList: true, subtree: true });
    });
    await extra.before?.(page);
    await page.goto(site + address);
    await extra.ready?.(page);
    await page.waitForTimeout(2500);

    if (budget.maxDataRequestsOnLoad != null) report("data requests to load", dataRequests, budget.maxDataRequestsOnLoad);
    report("page weight", Math.round(kb), budget.maxPageKB, " KB");
    report("largest image", Math.round(biggestImage), budget.maxImageKB, " KB");
    report("layout jumping while loading", +(await page.evaluate(() => window.__shift)).toFixed(3), 0.1);
    report("sideways scrolling", await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - innerWidth)), 0, " px");
    report("blur on things that stay put while you scroll", await page.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => {
      const s = getComputedStyle(e);
      return /sticky|fixed/.test(s.position) && e.offsetHeight && s.backdropFilter && s.backdropFilter !== "none";
    }).length), 0);

    const measure = async (what, act, maxRedraws, maxRequests) => {
      await page.evaluate(() => window.__redraws.clear());
      dataRequests = 0;
      await act();
      await page.waitForTimeout(1500);
      report(`${what}, redraws`, await page.evaluate(() => Math.max(0, ...window.__redraws.values())), maxRedraws);
      report(`${what}, data requests`, dataRequests, maxRequests);
    };
    await measure("sitting still", async () => {}, 0, 0);
    await measure("coming back to the tab", () => page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); dispatchEvent(new Event("focus")); }), 0, 1);
    for (const a of extra.actions ?? []) await measure(a.name, () => a.run(page), a.maxRedraws ?? 1, a.maxRequests ?? 1);
    report("errors on the page", errors.length, 0);
    for (const e of errors) console.log("     " + e);
    await page.context().close();
  }
}
await browser.close();
server.close();
console.log(failed ? `\n${failed} over the limit. Fix the page; don't raise a limit without asking Nathan.` : "\nAll within limits.");
process.exit(failed ? 1 : 0);
