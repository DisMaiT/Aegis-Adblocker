/* Aegis — background (works as Chrome MV3 service worker and Firefox MV3 event page) */
"use strict";
const api = globalThis.browser ?? globalThis.chrome;

const ALLOW_ID_BASE = 1;        // dynamic rule ids for allowlisted sites
const CUSTOM_ID_BASE = 10000;   // dynamic rule ids for user network rules
const isChromeStats = !!(api.declarativeNetRequest && api.declarativeNetRequest.getMatchedRules);

/* ---------------- storage helpers ---------------- */
const DEFAULTS = {
  settings: { enabled: true, cosmetics: true, badge: true },
  allowlist: [],
  customRules: "",
  customCosmetic: {},           // { host: [selector, ...] }  ("*" = every site)
  stats: { blocked: 0, hidden: 0, byCat: { ads: 0, privacy: 0, custom: 0 }, since: 0, days: {} },
};

async function getStore(keys) {
  const data = await api.storage.local.get(keys ?? Object.keys(DEFAULTS));
  const out = {};
  for (const k of keys ?? Object.keys(DEFAULTS)) {
    out[k] = data[k] !== undefined ? data[k] : structuredClone(DEFAULTS[k]);
  }
  return out;
}
const setStore = (obj) => api.storage.local.set(obj);

/* ---------------- cosmetic data (lazy-loaded, cached in memory) ---------------- */
let cosmeticData = null;
async function loadCosmetic() {
  if (!cosmeticData) {
    const res = await fetch(api.runtime.getURL("rules/cosmetic.json"));
    cosmeticData = await res.json();
  }
  return cosmeticData;
}

function hostChain(host) {
  // "a.b.example.com" -> ["a.b.example.com", "b.example.com", "example.com"]
  const parts = host.split(".");
  const out = [];
  for (let i = 0; i < parts.length - 1; i++) out.push(parts.slice(i).join("."));
  return out;
}
const hostMatches = (host, domain) =>
  host === domain || host.endsWith("." + domain);

async function selectorsForHost(host) {
  const data = await loadCosmetic();
  const { customCosmetic } = await getStore(["customCosmetic"]);
  const chain = hostChain(host);
  let hide = [], unhide = [];
  for (const h of chain) {
    if (data.domains[h]) hide = hide.concat(data.domains[h]);
    if (data.unhide[h]) unhide = unhide.concat(data.unhide[h]);
    if (customCosmetic[h]) hide = hide.concat(customCosmetic[h]);
  }
  if (customCosmetic["*"]) hide = hide.concat(customCosmetic["*"]);
  for (const [sel, excluded] of data.genericExcept ?? []) {
    if (!excluded.some((d) => hostMatches(host, d))) hide.push(sel);
  }
  const genericDisabled = (data.disabled ?? []).some((d) => hostMatches(host, d));
  return { hide: [...new Set(hide)], unhide: [...new Set(unhide)], genericDisabled };
}

/* ---------------- allowlist & global toggle via dynamic DNR rules ---------------- */
async function isAllowlisted(host) {
  const { allowlist } = await getStore(["allowlist"]);
  return allowlist.some((d) => hostMatches(host, d));
}

async function rebuildDynamicRules() {
  const { settings, allowlist, customRules } = await getStore(["settings", "allowlist", "customRules"]);
  const existing = await api.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.map((r) => r.id);
  const addRules = [];

  if (settings.enabled) {
    allowlist.forEach((domain, i) => {
      addRules.push({
        id: ALLOW_ID_BASE + i,
        priority: 1000000,
        action: { type: "allowAllRequests" },
        condition: {
          requestDomains: [domain],
          resourceTypes: ["main_frame", "sub_frame"],
        },
      });
    });
    const parsed = parseUserRules(customRules);
    parsed.forEach((rule, i) => {
      rule.id = CUSTOM_ID_BASE + i;
      addRules.push(rule);
    });
  }
  await api.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });

  // master switch: enable/disable static rulesets
  const rulesets = (await api.declarativeNetRequest.getEnabledRulesets?.()) ?? [];
  const all = await api.declarativeNetRequest.getAvailableStaticRulesets?.();
  if (all) {
    await api.declarativeNetRequest.updateEnabledRulesets({
      disableRulesetIds: settings.enabled ? [] : rulesets,
      enableRulesetIds: settings.enabled ? all.filter((id) => !rulesets.includes(id)) : [],
    }).catch(() => {});
  }
}

/* Minimal ABP-subset parser for user network rules */
const RES_MAP = {
  script: "script", image: "image", img: "image", stylesheet: "stylesheet", css: "stylesheet",
  xmlhttprequest: "xmlhttprequest", xhr: "xmlhttprequest", subdocument: "sub_frame",
  frame: "sub_frame", media: "media", font: "font", websocket: "websocket",
  ping: "ping", other: "other", document: "main_frame", doc: "main_frame", object: "object",
};
function parseUserRules(text) {
  const out = [];
  for (let raw of (text || "").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("!") || line.startsWith("[")) continue;
    if (line.includes("##") || line.includes("#@#")) continue; // cosmetic handled elsewhere
    let allow = line.startsWith("@@");
    let body = allow ? line.slice(2) : line;
    let urlFilter = body, cond = {};
    const dollar = body.lastIndexOf("$");
    if (dollar > 0) {
      const opts = body.slice(dollar + 1);
      if (/^~?[a-z][a-z0-9_=|.,~*-]*$/i.test(opts)) {
        urlFilter = body.slice(0, dollar);
        const types = [], exTypes = [];
        let bad = false;
        for (const o of opts.split(",")) {
          const neg = o.startsWith("~");
          const key = (neg ? o.slice(1) : o).toLowerCase();
          if (key.startsWith("domain=")) {
            const doms = key.slice(7).split("|").filter(Boolean);
            const inc = doms.filter((d) => !d.startsWith("~"));
            const exc = doms.filter((d) => d.startsWith("~")).map((d) => d.slice(1));
            if (inc.length) cond.initiatorDomains = inc;
            else if (exc.length) cond.excludedInitiatorDomains = exc;
          } else if (key === "third-party" || key === "3p") {
            cond.domainType = neg ? "firstParty" : "thirdParty";
          } else if (key === "first-party" || key === "1p") {
            cond.domainType = neg ? "thirdParty" : "firstParty";
          } else if (RES_MAP[key]) {
            (neg ? exTypes : types).push(RES_MAP[key]);
          } else { bad = true; break; }
        }
        if (bad) continue;
        if (types.length) cond.resourceTypes = [...new Set(types)];
        else if (exTypes.length) cond.excludedResourceTypes = [...new Set(exTypes.concat("main_frame"))];
      }
    }
    if (!urlFilter || urlFilter === "*" || /[^\x20-\x7e]/.test(urlFilter)) continue;
    if (urlFilter.startsWith("/") && urlFilter.endsWith("/")) continue; // no regex
    cond.urlFilter = urlFilter;
    out.push({
      priority: allow ? 200000 : 100000,
      action: { type: allow ? "allow" : "block" },
      condition: cond,
    });
  }
  return out.slice(0, 4900);
}

/* ---------------- stats ---------------- */
const tabCounts = new Map(); // tabId -> {blocked, hidden}
function bumpTab(tabId, field, n) {
  if (tabId < 0) return;
  const c = tabCounts.get(tabId) ?? { blocked: 0, hidden: 0 };
  c[field] += n;
  tabCounts.set(tabId, c);
  updateBadge(tabId);
}
async function bumpTotals(field, n, cat) {
  const { stats } = await getStore(["stats"]);
  if (!stats.since) stats.since = Date.now();
  stats[field] += n;
  if (cat) stats.byCat[cat] = (stats.byCat[cat] ?? 0) + n;
  const day = new Date().toISOString().slice(0, 10);
  stats.days[day] = (stats.days[day] ?? 0) + n;
  // keep last 30 days only
  const keys = Object.keys(stats.days).sort();
  while (keys.length > 30) delete stats.days[keys.shift()];
  await setStore({ stats });
}
async function updateBadge(tabId) {
  const { settings } = await getStore(["settings"]);
  const c = tabCounts.get(tabId);
  const total = c ? c.blocked + c.hidden : 0;
  try {
    await api.action.setBadgeBackgroundColor({ color: "#4f46e5" });
    await api.action.setBadgeText({
      tabId,
      text: settings.badge && settings.enabled && total > 0 ? String(total > 999 ? "999+" : total) : "",
    });
  } catch (e) { /* tab gone */ }
}

/* Chrome: poll matched DNR rules (quota-limited API — throttle hard) */
let lastPoll = 0;
let seenStamp = 0;
async function pollMatchedRules() {
  if (!isChromeStats) return;
  const now = Date.now();
  if (now - lastPoll < 35000) return; // stay under 20 calls / 10 min quota
  lastPoll = now;
  try {
    const { rulesMatchedInfo } = await api.declarativeNetRequest.getMatchedRules({});
    let maxStamp = seenStamp;
    const perTab = new Map();
    for (const info of rulesMatchedInfo) {
      if (info.timeStamp <= seenStamp) continue;
      maxStamp = Math.max(maxStamp, info.timeStamp);
      const rs = info.rule.rulesetId || "";
      const cat = rs.startsWith("ads") ? "ads" : rs.startsWith("privacy") ? "privacy" : "custom";
      perTab.set(info.tabId, (perTab.get(info.tabId) ?? 0) + 1);
      await bumpTotals("blocked", 1, cat);
    }
    seenStamp = maxStamp;
    for (const [tabId, n] of perTab) bumpTab(tabId, "blocked", n);
  } catch (e) { /* quota exceeded or unavailable */ }
}

/* Firefox: observational webRequest + compiled domain set */
let domainSets = null;
async function loadDomainSets() {
  if (!domainSets) {
    const res = await fetch(api.runtime.getURL("rules/blocked_domains.json"));
    const j = await res.json();
    domainSets = { ads: new Set(j.ads), privacy: new Set(j.privacy) };
  }
  return domainSets;
}
if (!isChromeStats && api.webRequest) {
  api.webRequest.onBeforeRequest.addListener(async (details) => {
    try {
      const { settings } = await getStore(["settings"]);
      if (!settings.enabled) return;
      const host = new URL(details.url).hostname;
      if (details.initiator || details.originUrl) {
        const originHost = new URL(details.initiator || details.originUrl).hostname;
        if (await isAllowlisted(originHost)) return;
      }
      const sets = await loadDomainSets();
      for (const h of hostChain(host)) {
        if (sets.ads.has(h)) { bumpTab(details.tabId, "blocked", 1); bumpTotals("blocked", 1, "ads"); return; }
        if (sets.privacy.has(h)) { bumpTab(details.tabId, "blocked", 1); bumpTotals("blocked", 1, "privacy"); return; }
      }
    } catch (e) { /* ignore */ }
  }, { urls: ["<all_urls>"] });
}

/* ---------------- tab lifecycle ---------------- */
api.tabs.onRemoved.addListener((tabId) => tabCounts.delete(tabId));
api.webNavigation?.onCommitted.addListener((d) => {
  if (d.frameId === 0) {
    tabCounts.set(d.tabId, { blocked: 0, hidden: 0 });
    updateBadge(d.tabId);
  }
});
api.webNavigation?.onCompleted.addListener((d) => {
  if (d.frameId === 0) setTimeout(pollMatchedRules, 2500);
});

/* ---------------- messaging ---------------- */
api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    switch (msg.type) {
      case "pageInit": {
        // from content script at document_start
        const host = msg.host;
        const { settings } = await getStore(["settings"]);
        const allowed = await isAllowlisted(host);
        const active = settings.enabled && settings.cosmetics && !allowed;
        if (active && sender.tab) {
          const target = { tabId: sender.tab.id, frameIds: [sender.frameId ?? 0] };
          const { hide, unhide, genericDisabled } = await selectorsForHost(host);
          try {
            if (!genericDisabled) {
              await api.scripting.insertCSS({ target, files: ["rules/generic.css"] });
            }
            if (hide.length) {
              const css = chunkCss(hide, "display:none!important");
              await api.scripting.insertCSS({ target, css });
            }
            if (unhide.length) {
              const css = chunkCss(unhide, "display:revert!important");
              await api.scripting.insertCSS({ target, css });
            }
          } catch (e) { /* frame may be gone or page restricted */ }
          sendResponse({ active: true, hide });
        } else {
          sendResponse({ active: false, hide: [] });
        }
        break;
      }
      case "hiddenCount":
        if (sender.tab) bumpTab(sender.tab.id, "hidden", msg.count);
        await bumpTotals("hidden", msg.count, null);
        sendResponse({ ok: true });
        break;
      case "getPopupState": {
        const tab = (await api.tabs.query({ active: true, currentWindow: true }))[0];
        let host = "";
        try { host = new URL(tab.url).hostname; } catch (e) {}
        const { settings, stats, allowlist } = await getStore(["settings", "stats", "allowlist"]);
        pollMatchedRules();
        sendResponse({
          host,
          tabId: tab?.id,
          restricted: !host || !/^https?:/.test(tab?.url ?? ""),
          enabled: settings.enabled,
          siteAllowed: host ? await isAllowlisted(host) : false,
          tabCounts: tabCounts.get(tab?.id) ?? { blocked: 0, hidden: 0 },
          stats,
          allowlistLen: allowlist.length,
          engine: isChromeStats ? "chrome" : "firefox",
        });
        break;
      }
      case "toggleSite": {
        const { allowlist } = await getStore(["allowlist"]);
        const i = allowlist.findIndex((d) => hostMatches(msg.host, d));
        if (msg.allow && i === -1) allowlist.push(msg.host);
        if (!msg.allow && i !== -1) allowlist.splice(i, 1);
        await setStore({ allowlist });
        await rebuildDynamicRules();
        if (msg.tabId) api.tabs.reload(msg.tabId);
        sendResponse({ ok: true });
        break;
      }
      case "toggleGlobal": {
        const { settings } = await getStore(["settings"]);
        settings.enabled = msg.enabled;
        await setStore({ settings });
        await rebuildDynamicRules();
        if (msg.tabId) api.tabs.reload(msg.tabId);
        sendResponse({ ok: true });
        break;
      }
      case "startPicker": {
        const tab = (await api.tabs.query({ active: true, currentWindow: true }))[0];
        if (tab) await api.tabs.sendMessage(tab.id, { type: "picker" }).catch(() => {});
        sendResponse({ ok: true });
        break;
      }
      case "addCosmetic": {
        const { customCosmetic } = await getStore(["customCosmetic"]);
        const key = msg.host || "*";
        customCosmetic[key] = [...new Set([...(customCosmetic[key] ?? []), msg.selector])];
        await setStore({ customCosmetic });
        await bumpTotals("hidden", 1, "custom");
        if (sender.tab) {
          api.scripting.insertCSS({
            target: { tabId: sender.tab.id },
            css: `${msg.selector}{display:none!important}`,
          }).catch(() => {});
        }
        sendResponse({ ok: true });
        break;
      }
      case "settingsChanged":
        await rebuildDynamicRules();
        sendResponse({ ok: true });
        break;
      default:
        sendResponse({ ok: false });
    }
  })();
  return true; // async
});

function chunkCss(selectors, decl) {
  const parts = [];
  for (let i = 0; i < selectors.length; i += 200) {
    parts.push(selectors.slice(i, i + 200).join(",") + `{${decl}}`);
  }
  return parts.join("\n");
}

/* ---------------- install ---------------- */
api.runtime.onInstalled.addListener(async () => {
  const cur = await api.storage.local.get(null);
  const init = {};
  for (const [k, v] of Object.entries(DEFAULTS)) if (cur[k] === undefined) init[k] = v;
  if (Object.keys(init).length) await setStore(init);
  await rebuildDynamicRules();
});
api.runtime.onStartup?.addListener(() => rebuildDynamicRules());
