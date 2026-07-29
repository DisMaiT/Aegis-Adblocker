/* Aegis — YouTube module (runs in the page's MAIN world at document_start).
   Video ads on YouTube are stitched in server-side, so request blocking can't
   remove them. Instead:
     1. Prune ad data (adPlacements/playerAds/adSlots) from player responses
        before YouTube's own code reads them — covers most pre/mid-rolls.
     2. Fallback: if an ad still plays, jump it to its end and click "Skip".
   Coordination: the isolated-world content script dispatches "aegis-state"
   with {active} so this module goes dormant when YouTube is allowlisted. */
"use strict";
(() => {
  if (window.__aegisYT) return;
  window.__aegisYT = true;

  let active = true;
  document.addEventListener("aegis-state", (e) => {
    if (e.detail && typeof e.detail.active === "boolean") active = e.detail.active;
  });

  const AD_KEYS = ["adPlacements", "playerAds", "adSlots", "adBreakHeartbeatParams"];

  function prune(obj) {
    if (!active || !obj || typeof obj !== "object") return obj;
    try {
      for (const k of AD_KEYS) if (k in obj) delete obj[k];
      if (obj.playerResponse) prune(obj.playerResponse);
      if (obj.playerConfig && obj.playerConfig.daiConfig) delete obj.playerConfig.daiConfig;
      if (obj.auxiliaryUi && obj.auxiliaryUi.messageRenderers) {
        // interstitial "ad break" renderers
        delete obj.auxiliaryUi.messageRenderers.adBreakServiceRenderer;
      }
    } catch (e) { /* never break the page */ }
    return obj;
  }

  /* 1a. Hook JSON.parse (covers XHR-based player fetches) */
  const origParse = JSON.parse;
  JSON.parse = function (...args) {
    return prune(origParse.apply(this, args));
  };

  /* 1b. Hook Response.json (covers fetch-based player fetches) */
  const origJson = Response.prototype.json;
  Response.prototype.json = function (...args) {
    return origJson.apply(this, args).then((data) => prune(data));
  };

  /* 1c. Intercept the inline initial player response on first page load */
  let ytipr;
  try {
    Object.defineProperty(window, "ytInitialPlayerResponse", {
      configurable: true,
      get() { return ytipr; },
      set(v) { ytipr = prune(v); },
    });
  } catch (e) { /* already defined — page loaded before us */ }

  /* 2. Fallback sweeper: skip any ad that still slips through */
  const SKIP_SELECTORS = [
    ".ytp-skip-ad-button",
    ".ytp-ad-skip-button",
    ".ytp-ad-skip-button-modern",
    ".ytp-ad-overlay-close-button",
  ];
  function sweep() {
    if (!active) return;
    const player = document.querySelector(".html5-video-player.ad-showing, .html5-video-player.ad-interrupting");
    if (player) {
      const video = player.querySelector("video");
      if (video && isFinite(video.duration) && video.duration > 0 && video.currentTime < video.duration - 0.2) {
        try {
          video.muted = true;
          video.currentTime = video.duration; // jump to the ad's end
        } catch (e) {}
      }
    }
    for (const sel of SKIP_SELECTORS) {
      const btn = document.querySelector(sel);
      if (btn) { try { btn.click(); } catch (e) {} }
    }
  }
  const start = () => setInterval(sweep, 500);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
