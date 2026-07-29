/* Aegis — anti-adblock countermeasures (MAIN world, document_start, all sites).
   When ad scripts are blocked, pages that expected them can throw errors or
   show "disable your ad blocker" walls. These lightweight stubs make blocked
   ad SDKs look present-but-quiet, the same technique as uBO's neutering
   scriptlets. Real scripts (on allowlisted sites) simply overwrite the stubs. */
"use strict";
(() => {
  if (window.__aegisStubs) return;
  window.__aegisStubs = true;
  const noop = () => {};
  const def = (obj, key, value) => {
    try {
      if (obj[key] === undefined) obj[key] = value;
    } catch (e) {}
  };

  /* Google Publisher Tag (googletag) */
  const runQueue = { push: (f) => { try { typeof f === "function" && f(); } catch (e) {} } };
  const slot = {};
  const slotFns = ["addService", "setTargeting", "setCollapseEmptyDiv", "setCategoryExclusion",
    "defineSizeMapping", "setClickUrl", "getSlotElementId", "set"];
  for (const f of slotFns) slot[f] = () => slot;
  slot.getSlotElementId = () => "";
  const pubads = {};
  const pubadsFns = ["enableSingleRequest", "enableAsyncRendering", "disableInitialLoad",
    "collapseEmptyDivs", "addEventListener", "removeEventListener", "refresh", "setTargeting",
    "clearTargeting", "set", "setRequestNonPersonalizedAds", "setPrivacySettings", "enableLazyLoad",
    "getSlots", "clear", "display", "updateCorrelator", "enableVideoAds", "setCentering"];
  for (const f of pubadsFns) pubads[f] = f === "getSlots" ? () => [] : () => pubads;
  def(window, "googletag", {
    cmd: runQueue,
    apiReady: true,
    pubadsReady: true,
    defineSlot: () => slot,
    defineOutOfPageSlot: () => slot,
    pubads: () => pubads,
    companionAds: () => pubads,
    enableServices: noop,
    display: noop,
    destroySlots: noop,
    sizeMapping: () => ({ addSize: function () { return this; }, build: () => [] }),
  });

  /* AdSense */
  def(window, "adsbygoogle", Object.assign([], {
    push: noop, loaded: true, requestNonPersonalizedAds: 0, pauseAdRequests: 0,
  }));

  /* Google Analytics (legacy ga + gtag) — keep pages' tracking calls from throwing */
  if (window.ga === undefined) {
    const ga = function (...args) {
      // honor hitCallback so code waiting on "tracking done" continues
      for (const a of args) {
        if (a && typeof a === "object" && typeof a.hitCallback === "function") {
          try { setTimeout(a.hitCallback, 1); } catch (e) {}
        }
      }
    };
    ga.q = []; ga.l = Date.now(); ga.create = noop; ga.getAll = () => []; ga.loaded = true;
    def(window, "ga", ga);
  }
  if (window.gtag === undefined) {
    def(window, "gtag", function (...args) {
      const last = args[args.length - 1];
      if (last && typeof last === "object" && typeof last.event_callback === "function") {
        try { setTimeout(last.event_callback, 1); } catch (e) {}
      }
    });
  }

  /* Misc frequently-probed globals */
  def(window, "google_ad_status", 1);
  def(window, "_gaq", { push: noop, loaded: true });
  def(window, "fbq", Object.assign(noop, { push: noop, loaded: true, queue: [], callMethod: noop }));

  /* Common "adblock bait" — some detectors create a div with these classes and
     check offsetHeight. Our stylesheets hide them, so instead of fighting that,
     pre-answer the canonical bait script (ads.js defining window.canRunAds). */
  def(window, "canRunAds", true);
})();
