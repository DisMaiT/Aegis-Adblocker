# 🛡️ Aegis Ad Blocker

A fast, free, private ad & tracker blocker for **Chrome / Edge / Brave** and **Firefox**.
No accounts, no telemetry, no "please donate" pop-ups — ever. MIT licensed, 100% local.

---

## Download

Prebuilt, ready-to-install extensions live in this repo under [`dist/`](dist):

| Browser | Folder | Zip |
|---|---|---|
| Chrome / Edge / Brave | [`dist/chrome`](dist/chrome) | download the repo, or grab the folder |
| Firefox | [`dist/firefox`](dist/firefox) | same |

The easiest way to get everything: click the green **Code ▾** button at the top of this page → **Download ZIP**, then unzip.

---

## Install

### Chrome / Edge / Brave
1. Download this repo (green **Code ▾** → **Download ZIP**) and unzip it.
2. Open **`chrome://extensions`** (or `edge://extensions` / `brave://extensions`).
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the **`dist/chrome`** folder.
5. Done — the shield icon appears in your toolbar. Pin it for quick access.

### Firefox
Firefox requires add-ons to be signed, so there are two paths:

**Quick (temporary — clears when Firefox restarts):**
1. Open **`about:debugging#/runtime/this-firefox`**.
2. Click **Load Temporary Add-on…** and pick `dist/firefox/manifest.json`.
3. Open the add-on's permissions and **allow it to run on all sites** (Firefox makes site access optional).

**Permanent (free signing by Mozilla):**
1. Zip the **contents** of `dist/firefox` (so `manifest.json` is at the zip root).
2. Upload it at [addons.mozilla.org/developers](https://addons.mozilla.org/developers/) and choose **"On your own"** (self-distribution).
3. Mozilla returns a signed `.xpi` you can install permanently and share with anyone.

**Requires Chrome 121+ / Firefox 128+.**

---

## Features

- **~77,000 network blocking rules** compiled from EasyList + EasyPrivacy + Fanboy
  Annoyance/Social/Cookie lists into the browser's native `declarativeNetRequest`
  engine — the browser drops ad/tracker requests itself, with essentially zero JS overhead.
- **~49,000 cosmetic rules** that hide ad containers, sponsored blocks, cookie-consent
  banners, newsletter pop-ups, and social widgets.
- **YouTube video-ad handling** — ad data is pruned from YouTube's player responses
  before the page reads them, with an auto-skip fallback.
- **Prime Video ad shortener** — Prime stitches ads into the DRM stream so they can't
  be *removed*, but it honors playback speed: Aegis detects the ad break and runs it at
  16× muted, collapsing a 2–3 min break into seconds, then restores normal speed the
  instant the show resumes. *(Verified against live Prime Video.)*
- **URL cleaning** — tracking params (`utm_*`, `gclid`, `fbclid`, `msclkid`, +35 more)
  stripped from links as you navigate.
- **Anti-adblock countermeasures** — blocked ad SDKs are replaced with quiet stubs so
  "disable your ad blocker" walls and page errors are far less likely.
- **Self-updating filters** — a weekly background check pulls what's new upstream and
  applies it dynamically. Manual "update now" button in Settings.
- **Element picker** — "Hide element" in the popup lets you point-and-zap anything, saved per-site.
- **Per-site toggle & allowlist**, **live stats** (per-page + lifetime donut chart),
  **custom filter rules**, and **settings import/export**.
- **100% local** — the extension makes zero network requests of its own (aside from the
  optional filter update you can turn off).

---

## Using it

- Click the **shield icon** for the popup: global on/off, a per-site pause toggle, live
  counters, and a lifetime chart. The version badge is shown next to the name.
- On **YouTube** and **Prime Video**, a highlighted strip in the popup confirms the
  extra module is active on that page.
- **If Prime ads stop speeding up:** check the popup — make sure the site says
  **"Protected"**, not **"Paused."** A paused site disables everything on it.
- **Settings** (gear button) has the annoyance/URL-cleaning toggles, custom rules,
  allowlist, filter updates, and backup.

---

## Build from source

Filter data is compiled in, so updating the lists = rebuilding (fast):

```bash
# from the repo root
git clone --depth 1 https://github.com/easylist/easylist.git lists/repo   # fetch filter lists
python3 tools/convert.py lists/repo src                                   # compile rules
python3 tools/build.py                                                     # assemble dist/chrome + dist/firefox
node tools/e2e_test.mjs                                                    # optional: verify in headless Chromium
```

Requires Python 3 (with Pillow for icons: `pip install pillow`), Node.js, and `zip`.

---

## Project layout

```
src/
  background.js   MV3 worker: dynamic DNR rules (allowlist + custom), CSS injection,
                  stats, badge, self-update engine, messaging hub
  content.js      cosmetic bootstrap, hidden-element counting, element picker
  stubs.js        MAIN-world anti-adblock SDK stubs
  yt.js           MAIN-world YouTube player-response ad pruning + auto-skip
  prime.js        MAIN-world Prime Video ad speed-up (hysteresis, flicker-proof)
  popup.*         per-site controls, live counters, donut chart, version badge
  options.*       settings, allowlist, custom rules, filter updates, backup
  rules/          compiled DNR rulesets (ads/privacy/annoy/cleanurl), cosmetic data,
                  generic stylesheets, and filter fingerprints for self-update
tools/
  convert.py      ABP filter syntax → DNR + cosmetic compiler
  build.py        assembles dist/chrome + dist/firefox, generates icons, zips
  e2e_test.mjs    loads the built extension in Chromium and verifies blocking
dist/
  chrome/         ready-to-load Chrome/Edge/Brave build
  firefox/        ready-to-load Firefox build
```

---

## Honest limitations

- **Video ads can't be *removed* on YouTube/Prime** — they're part of the DRM stream.
  Aegis prunes/auto-skips on YouTube and speeds through on Prime, but a paid "ad-free"
  tier is the only way to make stitched ads truly disappear. No extension can do more.
- **Prime speed-up is 16×, not instant** — a 2.5-min break becomes ~9 seconds. And if
  Amazon ever clamps playback speed during ads (as they do with seeking), it would stop
  working until updated.
- **Stat counts are estimates** — MV3 only exposes matched rules through a quota-limited
  API. The *blocking* is always exact; only the displayed counters are approximate.
- **Some advanced filter options are skipped** during compilation (`$removeparam`,
  `$csp`, `$redirect`, regex filters, ABP extended selectors) — a small fraction of the lists.

---

## Credits & license

- Extension code: **MIT**.
- Filter data compiled from [EasyList](https://easylist.to) & EasyPrivacy
  (GPLv3 / CC BY-SA 3.0). Please support those volunteer projects.
