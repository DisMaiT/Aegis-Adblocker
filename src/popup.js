"use strict";
const api = globalThis.browser ?? globalThis.chrome;
const $ = (id) => document.getElementById(id);

const CATS = [
  { key: "ads", label: "Ads", color: "#818cf8" },
  { key: "privacy", label: "Trackers", color: "#34d399" },
  { key: "annoy", label: "Annoyances", color: "#f472b6" },
  { key: "custom", label: "Custom", color: "#fbbf24" },
];

let state = null;

function fmt(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
  if (n >= 1e4) return (n / 1e3).toFixed(1) + "k";
  return String(n);
}

function drawDonut(byCat, hidden) {
  const c = $("donut"), ctx = c.getContext("2d");
  const entries = CATS.map((cat) => ({ ...cat, v: byCat[cat.key] ?? 0 }));
  entries.push({ key: "hidden", label: "Hidden", color: "#60a5fa", v: hidden });
  const total = entries.reduce((s, e) => s + e.v, 0) || 1;
  ctx.clearRect(0, 0, c.width, c.height);
  let angle = -Math.PI / 2;
  const cx = 38, cy = 38, r = 30;
  for (const e of entries) {
    const sweep = (e.v / total) * Math.PI * 2;
    if (sweep <= 0) continue;
    ctx.beginPath();
    ctx.strokeStyle = e.color;
    ctx.lineWidth = 12;
    ctx.arc(cx, cy, r, angle + 0.02, angle + sweep - 0.02);
    ctx.stroke();
    angle += sweep;
  }
  if (total <= 1 && entries.every((e) => !e.v)) {
    ctx.beginPath();
    ctx.strokeStyle = "#2a2f42";
    ctx.lineWidth = 12;
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  const legend = $("legend");
  legend.innerHTML = "";
  for (const e of entries) {
    const row = document.createElement("div");
    const dot = document.createElement("span");
    dot.className = "dot";
    dot.style.background = e.color;
    const name = document.createElement("span");
    name.textContent = e.label;
    const val = document.createElement("b");
    val.textContent = fmt(e.v);
    row.append(dot, name, val);
    legend.append(row);
  }
}

async function refresh() {
  state = await api.runtime.sendMessage({ type: "getPopupState" });
  $("globalToggle").checked = state.enabled;
  $("offBanner").style.display = state.enabled ? "none" : "block";

  if (state.restricted) {
    $("siteCard").style.display = "none";
    $("restricted").style.display = "block";
  } else {
    $("host").textContent = state.host;
    $("siteToggle").checked = !state.siteAllowed;
    $("siteState").textContent = state.siteAllowed
      ? "Paused on this site"
      : state.enabled ? "Protected" : "Paused (global)";
  }
  $("cBlocked").textContent = fmt(state.tabCounts.blocked);
  $("cHidden").textContent = fmt(state.tabCounts.hidden);
  const s = state.stats;
  $("lifeTotal").textContent = fmt(s.blocked + s.hidden);
  drawDonut(s.byCat, s.hidden);
}

$("globalToggle").addEventListener("change", async (e) => {
  await api.runtime.sendMessage({ type: "toggleGlobal", enabled: e.target.checked, tabId: state?.tabId });
  window.close();
});
$("siteToggle").addEventListener("change", async (e) => {
  await api.runtime.sendMessage({
    type: "toggleSite", host: state.host, allow: !e.target.checked, tabId: state.tabId,
  });
  window.close();
});
$("pickBtn").addEventListener("click", async () => {
  await api.runtime.sendMessage({ type: "startPicker" });
  window.close();
});
$("optionsBtn").addEventListener("click", () => api.runtime.openOptionsPage());

refresh();
