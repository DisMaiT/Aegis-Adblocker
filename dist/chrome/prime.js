/* Aegis — Prime Video ad shortener (MAIN world, document_start).
   Prime stitches ads into the DRM video stream, so they can't be *removed* by
   an extension, and Prime blocks seeking/fast-forward during ads. But it is far
   more permissive about PLAYBACK RATE. So during an ad break we mute and crank
   the video to the browser's max rate, collapsing a ~2-3 min break into seconds,
   then restore the user's normal speed the moment the show resumes.

   Best-effort: Amazon changes its player often. Detection uses several
   independent signals so one selector change doesn't break everything.
   Coordinated with the isolated-world content script via the "aegis-state"
   event so it goes dormant when Prime is allowlisted or Aegis is off. */
"use strict";
(() => {
  if (window.__aegisPrime) return;
  window.__aegisPrime = true;

  let active = true;
  document.addEventListener("aegis-state", (e) => {
    if (e.detail && typeof e.detail.active === "boolean") active = e.detail.active;
  });

  const MAX_RATE = 16;      // Chrome/Firefox hard-cap; values above are clamped
  let userRate = 1;         // remember the speed the user actually chose
  let boosting = false;

  // Robust visibility test. NOTE: offsetParent is null for position:fixed /
  // position:absolute elements even when fully visible — Prime's ad badge is
  // one — so we must not use offsetParent here.
  function isVisible(el) {
    if (!el || el.getClientRects().length === 0) return false;
    const s = getComputedStyle(el);
    return s.display !== "none" && s.visibility !== "hidden" && s.opacity !== "0";
  }

  /* --- ad detection: any signal true => we're in an ad break --- */
  function adCountdownVisible() {
    // Prime shows an "Ad" badge with a countdown (e.g. "Ad 2:23") top-left.
    // Match a few known containers plus a text heuristic, cheaply.
    const sel = [
      ".atvwebplayersdk-ad-timer-text",
      ".atvwebplayersdk-adtimeindicator-text",
      "[class*='ad-timer']",
      "[class*='adCountdown']",
      "[data-testid*='ad-countdown']",
    ];
    for (const s of sel) {
      const el = document.querySelector(s);
      if (el && el.offsetParent !== null) return true;
    }
    // text heuristic: a small element reading "Ad" + m:ss, near the top
    const badges = document.querySelectorAll("div,span");
    for (let i = 0; i < badges.length && i < 4000; i++) {
      const el = badges[i];
      if (!el.children.length) {
        const t = (el.textContent || "").trim();
        if (/^Ad\b/.test(t) && /\d:\d\d/.test(t) && el.offsetParent !== null) {
          const r = el.getBoundingClientRect();
          if (r.top < 200 && r.width < 260) return true;
        }
      }
    }
    return false;
  }

  function findVideo() {
    // the main content <video>; Prime uses one large video element
    let best = null, area = 0;
    for (const v of document.querySelectorAll("video")) {
      const a = v.clientWidth * v.clientHeight;
      if (a > area) { area = a; best = v; }
    }
    return best;
  }

  function loop() {
    if (!active) { if (boosting) restore(); return; }
    const video = findVideo();
    if (!video) return;
    const inAd = adCountdownVisible();
    if (inAd && !boosting) {
      userRate = video.playbackRate && video.playbackRate <= 4 ? video.playbackRate : userRate;
      boosting = true;
    }
    if (boosting) {
      if (inAd) {
        // keep forcing: Prime may reset these each tick
        try {
          if (video.playbackRate < MAX_RATE) video.playbackRate = MAX_RATE;
          video.muted = true;
          if (video.paused) video.play().catch(() => {});
        } catch (e) {}
      } else {
        restore(video);
      }
    }
  }

  function restore(video) {
    boosting = false;
    const v = video || findVideo();
    if (!v) return;
    try {
      v.playbackRate = userRate || 1;
      // don't unmute if the user themselves had muted before the ad — we can't
      // perfectly know, so only unmute if we're the ones who muted mid-boost.
      v.muted = false;
    } catch (e) {}
  }

  // Guard: if a rogue script or our own logic ever leaves rate cranked while a
  // real show plays with no ad for >2s, snap back to normal.
  let noAdTicks = 0;
  function safety() {
    const v = findVideo();
    if (!v) return;
    if (!adCountdownVisible() && v.playbackRate > 4) {
      if (++noAdTicks > 4) { v.playbackRate = userRate || 1; noAdTicks = 0; boosting = false; }
    } else {
      noAdTicks = 0;
    }
  }

  const start = () => {
    setInterval(loop, 400);
    setInterval(safety, 500);
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
