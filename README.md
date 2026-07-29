# Aegis Ad Blocker

A fast, free, private ad & tracker blocker for Chrome/Edge/Brave and Firefox.
No accounts, no telemetry, no "please donate" popups — ever. MIT licensed.

## What's inside

- **~77,000 network blocking rules** compiled from EasyList + EasyPrivacy +
  Fanboy Annoyance/Social/Cookie lists into the browser's native
  `declarativeNetRequest` engine — the browser itself drops ad and tracker
  requests before they leave your machine, with essentially zero JS overhead.
- **~49,000 cosmetic rules** that hide ad containers, sponsored blocks,
  cookie-consent banners, newsletter pop-ups, and social-media widgets.
- **YouTube video-ad handling** — ad data is pruned from YouTube's player
  responses before the page reads them, with an auto-skip fallback for
  anything that slips through.
- **Prime Video ad shortener** — Prime stitches ads into the DRM video stream so
  they can't be removed, but it honors playback speed: Aegis detects the ad break
  and runs it at 16× muted, collapsing a ~2-3 minute break into a few seconds,
  then restores your normal speed the instant the show resumes. (Verified against
  live Prime Video.)
- **URL cleaning** — tracking parameters (`utm_*`, `gclid`, `fbclid`, `msclkid`,
  and ~35 more) are stripped from links as you navigate, natively via DNR.
- **Anti-adblock countermeasures** — blocked ad SDKs (googletag, adsbygoogle,
  ga/gtag) are replaced with quiet stubs so "disable your ad blocker" walls and
  page errors are far less likely.
- **Self-updating filters** — a weekly background check fetches what's new in
  EasyList/EasyPrivacy upstream, diffs it against the compiled-in lists via
  fingerprints, and applies just the new rules dynamically. Manual "update now"
  button in Settings, and a toggle to turn the weekly check off.
- **Element picker** — click "Hide element" in the popup, point at anything on a
  page, and zap it forever (saved per-site, manageable in Settings).
- **Per-site toggle & allowlist** — one switch in the popup pauses Aegis on a site.
- **Live stats** — per-page blocked/hidden counters, badge on the toolbar icon, and
  a lifetime donut chart split by Ads / Trackers / Custom.
- **Custom filter rules** — write your own AdBlock-style rules in Settings
  (`||example-ads.com^`, `@@||goodsite.com^`, `$script,third-party,domain=…`).
- **Import/export** of all settings as JSON.
- **100% local.** The extension makes zero network requests of its own.

## Install

### Chrome / Edge / Brave (from `dist/chrome` or `aegis-chrome-1.0.0.zip`)
1. Unzip (or use the `dist/chrome` folder directly).
2. Open `chrome://extensions`, turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the folder.

### Firefox (from `aegis-firefox-1.0.0.zip`)
1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and pick the zip (or `manifest.json` in `dist/firefox`).
3. For a permanent install the add-on must be signed by Mozilla — submit the zip at
   https://addons.mozilla.org/developers/ (free, works for self-distribution too).
4. Firefox treats site access as optional: after installing, open the add-on's
   permissions and allow it to run on all sites so cosmetic filtering works everywhere.

Requires Chrome 121+ / Firefox 128+.

## Rebuilding / updating the filter lists

Filter data is compiled in, so updating = rebuilding (fast):

```bash
cd tools
git clone --depth 1 https://github.com/easylist/easylist.git ../lists/repo   # refresh lists
python3 convert.py ../lists/repo ../src                                       # compile rules
python3 build.py                                                              # rebuild dist/ + zips
node e2e_test.mjs                                                             # optional: verify in headless Chromium
```

## Architecture

```
src/
  background.js     service worker / event page: DNR dynamic rules (allowlist +
                    custom rules), CSS injection, stats, badge, messaging hub
  content.js        cosmetic bootstrap, hidden-element counting, element picker
  popup.*           per-site controls + live counters + donut chart
  options.*         settings, allowlist, custom rules, backup
  rules/
    ads_*.json      compiled EasyList network rules (static DNR rulesets)
    privacy_*.json  compiled EasyPrivacy network rules
    generic.css     precompiled generic element-hiding stylesheet
    cosmetic.json   per-domain hide/unhide selectors + exceptions
    blocked_domains.json  domain sets used for stats counting on Firefox
tools/
  convert.py        ABP filter syntax -> DNR + cosmetic compiler
  build.py          assembles dist/chrome + dist/firefox, icons, zips
  e2e_test.mjs      loads the built extension in Chromium and verifies blocking
```

## Honest limitations

- **Request counts are estimates.** Chrome's MV3 API only exposes matched rules
  through a quota-limited polling API; Firefox counts via an observational domain
  match. Cosmetic "hidden" counts sample the most common selectors. The *blocking*
  itself is always exact — only the counters are approximate.
- **No YouTube server-side ad skipping.** Ads stitched into the video stream
  (YouTube, Twitch) can't be removed by request blocking in MV3. Static/banner/
  tracker requests on those sites are still blocked.
- **Some advanced filter options are skipped** during compilation (`$removeparam`,
  `$csp`, `$redirect`, regex filters, ABP extended selectors). These are a small
  fraction of the lists; the converter prints exact skip counts.
- Filter lists update when you rebuild, not automatically (that's also why there's
  nothing phoning home).

## Credits & license

- Extension code: MIT.
- Filter data compiled from [EasyList](https://easylist.to) and EasyPrivacy
  (GPLv3 / CC BY-SA 3.0) — please support those volunteer projects.
