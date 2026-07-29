/* Aegis — content script: cosmetic filtering bootstrap, hidden-element counting, element picker */
"use strict";
(() => {
  const api = globalThis.browser ?? globalThis.chrome;
  const host = location.hostname;
  if (!host) return;

  let pageSelectors = [];

  /* Ask background to inject cosmetic CSS for this frame */
  api.runtime.sendMessage({ type: "pageInit", host }, (resp) => {
    if (api.runtime.lastError) return;
    // tell the MAIN-world YouTube module (yt.js) whether we're active here
    try {
      document.dispatchEvent(new CustomEvent("aegis-state", { detail: { active: !!(resp && resp.active) } }));
    } catch (e) {}
    if (!resp || !resp.active) return;
    pageSelectors = resp.hide || [];
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", scheduleCount, { once: true });
    } else {
      scheduleCount();
    }
  });

  /* ---- hidden-element counting (top frame only, conservative estimate) ---- */
  const HOT_GENERIC = [
    ".adsbygoogle", ".ad-banner", ".ad-container", ".ad-wrapper", ".ad-slot",
    ".advertisement", ".google-ad", ".sponsored-content", ".banner-ad",
    "#ad-container", "[id^='div-gpt-ad']", "[id^='google_ads_']",
    "ins.adsbygoogle", "iframe[src*='doubleclick.net']", "iframe[src*='adsystem']",
    ".ad-leaderboard", ".ad-sidebar", ".sidebar-ad", ".sticky-ad", ".video-ads",
  ];
  let counted = false;
  function scheduleCount() {
    if (window !== window.top || counted) return;
    counted = true;
    setTimeout(() => {
      let n = 0;
      const seen = new Set();
      const tally = (sel) => {
        try {
          document.querySelectorAll(sel).forEach((el) => {
            if (!seen.has(el)) { seen.add(el); n++; }
          });
        } catch (e) { /* invalid selector for this engine */ }
      };
      pageSelectors.slice(0, 400).forEach(tally);
      HOT_GENERIC.forEach(tally);
      if (n > 0) api.runtime.sendMessage({ type: "hiddenCount", count: n }, () => api.runtime.lastError);
    }, 1800);
  }

  /* ---- element picker ---- */
  let picker = null;
  api.runtime.onMessage.addListener((msg, _s, sendResponse) => {
    if (msg.type === "picker" && window === window.top) {
      startPicker();
      sendResponse({ ok: true });
    }
    return false;
  });

  function cssEscapeIdent(s) {
    return (window.CSS && CSS.escape) ? CSS.escape(s) : s.replace(/[^\w-]/g, "\\$&");
  }
  const CLASS_OK = /^[A-Za-z_-][\w-]*$/;
  const RANDOMISH = /^(?=.*\d)[\w-]{10,}$/; // long class names w/ digits: likely generated

  function selectorFor(el) {
    if (el.id && CLASS_OK.test(el.id) && !RANDOMISH.test(el.id)) {
      return "#" + cssEscapeIdent(el.id);
    }
    const classes = [...el.classList].filter((c) => CLASS_OK.test(c) && !RANDOMISH.test(c)).slice(0, 3);
    if (classes.length) {
      const sel = el.tagName.toLowerCase() + classes.map((c) => "." + cssEscapeIdent(c)).join("");
      try { if (document.querySelectorAll(sel).length <= 5) return sel; } catch (e) {}
    }
    // structural path fallback
    const path = [];
    let node = el;
    for (let depth = 0; node && node !== document.body && depth < 5; depth++) {
      let part = node.tagName.toLowerCase();
      if (node.id && CLASS_OK.test(node.id)) { path.unshift("#" + cssEscapeIdent(node.id)); break; }
      const parent = node.parentElement;
      if (parent) {
        const same = [...parent.children].filter((c) => c.tagName === node.tagName);
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`;
      }
      path.unshift(part);
      node = parent;
    }
    return path.join(" > ");
  }

  function startPicker() {
    if (picker) return;
    let target = null;

    const box = document.createElement("div");
    box.style.cssText = "position:fixed;z-index:2147483646;pointer-events:none;" +
      "background:rgba(99,102,241,.25);outline:2px solid #6366f1;border-radius:3px;" +
      "transition:all .06s ease;display:none";
    const bar = document.createElement("div");
    bar.style.cssText = "position:fixed;z-index:2147483647;top:12px;left:50%;transform:translateX(-50%);" +
      "background:#111827;color:#f9fafb;font:13px/1.5 system-ui,sans-serif;padding:10px 14px;" +
      "border-radius:10px;box-shadow:0 8px 30px rgba(0,0,0,.4);display:flex;gap:10px;align-items:center;max-width:90vw";
    const label = document.createElement("code");
    label.style.cssText = "color:#a5b4fc;max-width:40vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
    label.textContent = "Point at an element…";
    const mkBtn = (txt, bg) => {
      const b = document.createElement("button");
      b.textContent = txt;
      b.style.cssText = `background:${bg};color:#fff;border:0;border-radius:6px;padding:5px 12px;` +
        "font:600 12px system-ui,sans-serif;cursor:pointer";
      return b;
    };
    const hideBtn = mkBtn("Hide it", "#4f46e5");
    const upBtn = mkBtn("▲ Wider", "#374151");
    const cancelBtn = mkBtn("Cancel (Esc)", "#374151");
    bar.append(label, hideBtn, upBtn, cancelBtn);
    document.documentElement.append(box, bar);

    const position = (el) => {
      const r = el.getBoundingClientRect();
      box.style.display = "block";
      box.style.left = r.left + "px";
      box.style.top = r.top + "px";
      box.style.width = r.width + "px";
      box.style.height = r.height + "px";
      label.textContent = selectorFor(el);
    };
    const onMove = (e) => {
      if (locked) return;
      const el = document.elementFromPoint(e.clientX, e.clientY);
      if (!el || el === box || bar.contains(el) || el === document.documentElement || el === document.body) return;
      target = el;
      position(el);
    };
    let locked = false;
    const onClick = (e) => {
      if (bar.contains(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      locked = true;
    };
    const onKey = (e) => {
      if (e.key === "Escape") cleanup();
      if (e.key === "ArrowUp") { e.preventDefault(); widen(); }
    };
    const widen = () => {
      if (target && target.parentElement && target.parentElement !== document.body) {
        target = target.parentElement;
        position(target);
        locked = true;
      }
    };
    upBtn.addEventListener("click", widen);
    hideBtn.addEventListener("click", () => {
      if (!target) return;
      const selector = selectorFor(target);
      api.runtime.sendMessage({ type: "addCosmetic", host, selector }, () => api.runtime.lastError);
      target.style.setProperty("display", "none", "important");
      cleanup();
    });
    cancelBtn.addEventListener("click", cleanup);

    function cleanup() {
      document.removeEventListener("mousemove", onMove, true);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("keydown", onKey, true);
      box.remove();
      bar.remove();
      picker = null;
    }
    document.addEventListener("mousemove", onMove, true);
    document.addEventListener("click", onClick, true);
    document.addEventListener("keydown", onKey, true);
    picker = { cleanup };
  }
})();
