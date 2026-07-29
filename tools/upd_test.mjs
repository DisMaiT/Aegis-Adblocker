import { chromium } from "playwright";
const EXT = "/home/claude/adblocker/dist/chrome";
const ctx = await chromium.launchPersistentContext("/tmp/aegis-upd-" + Date.now(), {
  headless: true,
  executablePath: "/opt/pw-browsers/chromium-1194/chrome-linux/chrome",
  args: ["--headless=new", `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
});
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
const extId = new URL(sw.url()).host;
const page = await ctx.newPage();
await page.goto(`chrome-extension://${extId}/options.html`);
const r = await page.evaluate(async () => {
  const t0 = Date.now();
  const res = await chrome.runtime.sendMessage({ type: "updateFilters" });
  return { res, ms: Date.now() - t0 };
});
console.log("update result:", JSON.stringify(r));
const dyn = await sw.evaluate(async () => (await chrome.declarativeNetRequest.getDynamicRules()).length);
console.log("dynamic rules now active:", dyn);
await ctx.close();
process.exit(r.res && r.res.ok ? 0 : 1);
