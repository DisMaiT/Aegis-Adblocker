/* Load the built extension into Chromium and verify install + blocking + cosmetics. */
import { chromium } from "playwright";
import http from "http";

const EXT = new URL("../dist/chrome", import.meta.url).pathname;

// Local test page: references a known ad domain + has a generic ad element
const server = http.createServer((req, res) => {
  res.setHeader("content-type", "text/html");
  res.end(`<!doctype html><title>t</title>
    <div class="adsbygoogle-box" id="adEl" style="width:300px;height:250px">AD</div>
    <div id="content">hello</div>
    <script>
      window.results = {};
      fetch("https://securepubads.g.doubleclick.net/tag/js/gpt.js")
        .then(() => { window.results.ad = "loaded"; })
        .catch(() => { window.results.ad = "blocked"; });
      fetch("https://www.google-analytics.com/analytics.js")
        .then(() => { window.results.ga = "loaded"; })
        .catch(() => { window.results.ga = "blocked"; });
      fetch("/ok").then(() => { window.results.own = "loaded"; }).catch(() => { window.results.own = "blocked"; });
    </script>`);
});
await new Promise((r) => server.listen(8931, r));

const ctx = await chromium.launchPersistentContext("/tmp/aegis-profile-" + Math.random().toString(36).slice(2), {
  headless: true,
  executablePath: "/opt/pw-browsers/chromium-1194/chrome-linux/chrome",
  args: [
    "--headless=new",
    `--disable-extensions-except=${EXT}`,
    `--load-extension=${EXT}`,
  ],
});

// find service worker (proves background installed)
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
const extId = new URL(sw.url()).host;
console.log("extension loaded, id:", extId);

// check enabled rulesets from inside the SW
const rulesets = await sw.evaluate(() => chrome.declarativeNetRequest.getEnabledRulesets());
console.log("enabled rulesets:", rulesets);

const page = await ctx.newPage();
await page.goto("http://localhost:8931/", { waitUntil: "networkidle" }).catch(() => {});
await page.waitForTimeout(2500);

const results = await page.evaluate(() => window.results);
console.log("network results:", results);

// URL cleaning: navigation with tracking params should be redirected to a clean URL
const page2 = await ctx.newPage();
await page2.goto("http://localhost:8931/?utm_source=test&utm_campaign=x&keep=1").catch(() => {});
await page2.waitForTimeout(600);
const cleanedUrl = page2.url();
const cleaned = !cleanedUrl.includes("utm_source") && cleanedUrl.includes("keep=1");
console.log("url cleaning:", cleanedUrl, cleaned ? "(CLEANED ok)" : "(NOT cleaned!)");

// anti-adblock stubs present in MAIN world
const stubs = await page2.evaluate(() => ({
  googletag: typeof window.googletag === "object" && !!window.googletag.apiReady,
  adsbygoogle: typeof window.adsbygoogle !== "undefined",
  canRunAds: window.canRunAds === true,
}));
console.log("stubs:", stubs);
await page2.close();

const adVisible = await page.evaluate(() => {
  const el = document.getElementById("adEl");
  return el ? getComputedStyle(el).display : "missing";
});
console.log("cosmetic: .adsbygoogle-box display =", adVisible, adVisible === "none" ? "(HIDDEN ok)" : "(NOT hidden!)");

// popup page renders without errors?
const popup = await ctx.newPage();
const errors = [];
popup.on("pageerror", (e) => errors.push("popup: " + e.message));
await popup.goto(`chrome-extension://${extId}/popup.html`);
await popup.waitForTimeout(1200);
const popupHost = await popup.evaluate(() => document.getElementById("host").textContent);
console.log("popup rendered, host field:", JSON.stringify(popupHost), "errors:", errors);

const opts = await ctx.newPage();
opts.on("pageerror", (e) => errors.push("options: " + e.message));
await opts.goto(`chrome-extension://${extId}/options.html`);
await opts.waitForTimeout(800);
const statCount = await opts.evaluate(() => document.querySelectorAll(".stat").length);
console.log("options rendered, stat tiles:", statCount, "errors:", errors);

const pass =
  results?.ad === "blocked" && results?.ga === "blocked" && results?.own === "loaded" &&
  adVisible === "none" && rulesets.length >= 5 && errors.length === 0 &&
  cleaned && stubs.googletag && stubs.adsbygoogle && stubs.canRunAds;
console.log(pass ? "E2E: PASS" : "E2E: FAIL");
await ctx.close();
server.close();
process.exit(pass ? 0 : 1);
