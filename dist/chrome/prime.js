/* Aegis — Prime Video ad shortener (MAIN world, document_start).
   Prime stitches ads into the DRM video stream, so they can't be *removed* by
   an extension, and Prime blocks seeking during ads. But it honors PLAYBACK
   RATE, so during an ad break we mute and run the video fast, collapsing a
   ~2-3 min break into seconds, then restore normal speed when the show resumes.

   Design goals after real-world testing:
   - NEVER touch play/pause. Forcing play() fights Prime's buffering and causes
     stutter. We only ever change playbackRate + muted.
   - Flicker-proof. Ad UI can blink during transitions/buffering, so we require
     several CONSECUTIVE detections before boosting and several consecutive
     clears before restoring (hysteresis). This prevents the speed/mute from
     toggling rapidly.
   - Only write playbackRate/muted on an actual state change, and only restore
     the mute state if WE were the ones who muted.
   Coordinated with the isolated-world content script via "aegis-state". */
"use strict";
(() => {
  if (window.__aegisPrime) return;
  window.__aegisPrime = true;

  let active = true;
  document.addEventListener("aegis-state", (e) => {
    if (e.detail && typeof e.detail.active === "boolean") {
      active = e.detail.active;
      if (!active && boosting) restore();
    }
  });

  const MAX_RATE = 16;
  const ENTER_TICKS = 3;   // consecutive ad detections (×250ms) before boosting  (~0.75s)
  const EXIT_TICKS = 3;    // consecutive clears before restoring                 (~0.75s)

  let boosting = false;
  let userRate = 1;        // the speed the user actually chose
  let weMuted = false;     // did WE mute (so we know whether to unmute on restore)
  let adSeen = 0, adGone = 0;

  function isVisible(el) {
    if (!el || el.getClientRects().length === 0) return false;
    const s = getComputedStyle(el);
    return s.display !== "none" && s.visibility !== "hidden" && s.opacity !== "0";
  }

  // STRICT ad detection: only the explicit Prime ad-timer/marker elements.
  // No loose text scan — that risked false positives on content UI.
  const AD_SELECTORS = [
    ".atvwebplayersdk-ad-timer-text",
    ".atvwebplayersdk-adtimeindicator-text",
    ".atvwebplayersdk-adbadge-text",
    "[class*='adtimeindicator']",
    "[class*='ad-timer']",
  ];
  function inAdBreak() {
    for (const s of AD_SELECTORS) {
      const el = document.querySelector(s);
      if (isVisible(el) && /\d\s*:\s*\d\d/.test(el.textContent || "")) return true;
    }
    // Secondary signal: the player root carries an ad-state class during ads.
    const root = document.querySelector(".atvwebplayersdk-player-container, .webPlayerContainer");
    if (root && /(^|\s)(adModeEnabled|ad-mode|adBreak)/.test(root.className)) return true;
    return false;
  }

  function findVideo() {
    let best = null, area = 0;
    for (const v of document.querySelectorAll("video")) {
      const a = v.clientWidth * v.clientHeight;
      if (a > area) { area = a; best = v; }
    }
    return best;
  }

  function beginBoost(video) {
    if (video.playbackRate <= 4) userRate = video.playbackRate; // remember real speed
    boosting = true;
    weMuted = !video.muted;   // only remember-to-unmute if it wasn't already muted
    try {
      video.playbackRate = MAX_RATE;
      if (weMuted) video.muted = true;
    } catch (e) {}
  }

  function restore(video) {
    const v = video || findVideo();
    boosting = false;
    if (!v) return;
    try {
      if (v.playbackRate > 4) v.playbackRate = userRate || 1;
      if (weMuted) v.muted = false;   // only undo OUR mute
    } catch (e) {}
    weMuted = false;
  }

  function tick() {
    if (!active) { if (boosting) restore(); return; }
    const video = findVideo();
    if (!video) return;
    const ad = inAdBreak();

    if (ad) { adSeen++; adGone = 0; } else { adGone++; adSeen = 0; }

    if (!boosting) {
      if (adSeen >= ENTER_TICKS) beginBoost(video);
    } else {
      if (adGone >= EXIT_TICKS) {
        restore(video);
      } else if (ad) {
        // still in ad: keep rate pinned (Prime may reset it) but DON'T touch play/pause
        try { if (video.playbackRate < MAX_RATE) video.playbackRate = MAX_RATE; } catch (e) {}
      }
    }
  }

  // Safety net: if we somehow left the rate high while clearly not in an ad,
  // snap back. Never touches pause/play or mute unless we own the mute.
  function safety() {
    const v = findVideo();
    if (!v || boosting) return;
    if (v.playbackRate > 4 && !inAdBreak()) {
      try { v.playbackRate = userRate || 1; } catch (e) {}
    }
  }

  const start = () => { setInterval(tick, 250); setInterval(safety, 1000); };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
