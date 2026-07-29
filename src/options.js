"use strict";
const api = globalThis.browser ?? globalThis.chrome;
const $ = (id) => document.getElementById(id);

async function load() {
  const d = await api.storage.local.get(["settings", "allowlist", "customRules", "customCosmetic", "stats"]);
  const settings = Object.assign(
    { enabled: true, cosmetics: true, badge: true, annoyances: true, cleanUrls: true, autoUpdate: true },
    d.settings ?? {});
  const stats = d.stats ?? { blocked: 0, hidden: 0, byCat: {}, since: 0, days: {} };

  $("optEnabled").checked = settings.enabled;
  $("optCosmetics").checked = settings.cosmetics;
  $("optBadge").checked = settings.badge;
  $("optAnnoyances").checked = settings.annoyances;
  $("optCleanUrls").checked = settings.cleanUrls;
  $("optAutoUpdate").checked = settings.autoUpdate;
  $("customRules").value = d.customRules ?? "";

  // stats
  const today = new Date().toISOString().slice(0, 10);
  const grid = $("statGrid");
  grid.innerHTML = "";
  const mk = (n, l) => {
    const div = document.createElement("div");
    div.className = "stat";
    const nn = document.createElement("div"); nn.className = "n"; nn.textContent = n.toLocaleString();
    const ll = document.createElement("div"); ll.className = "l"; ll.textContent = l;
    div.append(nn, ll);
    grid.append(div);
  };
  mk(stats.blocked, "Requests blocked");
  mk(stats.hidden, "Elements hidden");
  mk(stats.days?.[today] ?? 0, "Today");
  mk(stats.byCat?.privacy ?? 0, "Trackers stopped");

  // allowlist
  const ul = $("allowList");
  ul.innerHTML = "";
  for (const domain of d.allowlist ?? []) {
    const li = document.createElement("li");
    const span = document.createElement("span"); span.className = "host"; span.textContent = domain;
    const btn = document.createElement("button"); btn.textContent = "Resume blocking";
    btn.addEventListener("click", async () => {
      const cur = (await api.storage.local.get("allowlist")).allowlist ?? [];
      await api.storage.local.set({ allowlist: cur.filter((x) => x !== domain) });
      await api.runtime.sendMessage({ type: "settingsChanged" });
      load();
    });
    li.append(span, btn);
    ul.append(li);
  }

  // custom cosmetic
  const cl = $("cosmeticList");
  cl.innerHTML = "";
  let any = false;
  for (const [host, sels] of Object.entries(d.customCosmetic ?? {})) {
    for (const sel of sels) {
      any = true;
      const li = document.createElement("li");
      const hostEl = document.createElement("span"); hostEl.className = "host";
      hostEl.textContent = host === "*" ? "all sites" : host;
      const code = document.createElement("code"); code.textContent = sel;
      const btn = document.createElement("button"); btn.textContent = "Remove";
      btn.addEventListener("click", async () => {
        const cc = (await api.storage.local.get("customCosmetic")).customCosmetic ?? {};
        cc[host] = (cc[host] ?? []).filter((s) => s !== sel);
        if (!cc[host].length) delete cc[host];
        await api.storage.local.set({ customCosmetic: cc });
        load();
      });
      li.append(hostEl, code, btn);
      cl.append(li);
    }
  }
  $("cosmeticEmpty").style.display = any ? "none" : "block";
}

async function loadUpdateStatus() {
  const st = await api.runtime.sendMessage({ type: "getUpdateStatus" });
  const el = $("updStatus");
  if (st && st.last) {
    const days = Math.round((Date.now() - st.last) / 86400000);
    el.textContent = `Last checked ${days === 0 ? "today" : days + " day(s) ago"} — ` +
      `${st.extraNet} extra network rules, ${st.extraCos} extra cosmetic rules active.`;
  } else {
    el.textContent = "Not checked yet — running on the built-in lists.";
  }
}
loadUpdateStatus();

$("updateNow").addEventListener("click", async () => {
  const note = $("updNote");
  note.textContent = "Checking…";
  const r = await api.runtime.sendMessage({ type: "updateFilters" });
  note.textContent = r && r.ok ? `Done — ${r.newNet} new network, ${r.newCos} new cosmetic ✓`
                               : "Could not update (offline?)";
  loadUpdateStatus();
  setTimeout(() => (note.textContent = ""), 6000);
});

for (const [id, key] of [["optEnabled", "enabled"], ["optCosmetics", "cosmetics"], ["optBadge", "badge"],
                         ["optAnnoyances", "annoyances"], ["optCleanUrls", "cleanUrls"],
                         ["optAutoUpdate", "autoUpdate"]]) {
  $(id).addEventListener("change", async (e) => {
    const d = await api.storage.local.get("settings");
    const settings = d.settings ?? { enabled: true, cosmetics: true, badge: true };
    settings[key] = e.target.checked;
    await api.storage.local.set({ settings });
    await api.runtime.sendMessage({ type: "settingsChanged" });
  });
}

$("allowAdd").addEventListener("click", async () => {
  const v = $("allowInput").value.trim().toLowerCase().replace(/^https?:\/\//, "").split("/")[0];
  if (!v || !v.includes(".")) return;
  const cur = (await api.storage.local.get("allowlist")).allowlist ?? [];
  if (!cur.includes(v)) cur.push(v);
  await api.storage.local.set({ allowlist: cur });
  await api.runtime.sendMessage({ type: "settingsChanged" });
  $("allowInput").value = "";
  load();
});

$("saveRules").addEventListener("click", async () => {
  await api.storage.local.set({ customRules: $("customRules").value });
  await api.runtime.sendMessage({ type: "settingsChanged" });
  const note = $("saveNote");
  note.style.display = "inline";
  setTimeout(() => (note.style.display = "none"), 1800);
});

$("resetStats").addEventListener("click", async () => {
  await api.storage.local.set({
    stats: { blocked: 0, hidden: 0, byCat: { ads: 0, privacy: 0, custom: 0 }, since: Date.now(), days: {} },
  });
  load();
});

$("exportBtn").addEventListener("click", async () => {
  const d = await api.storage.local.get(["settings", "allowlist", "customRules", "customCosmetic", "stats"]);
  const blob = new Blob([JSON.stringify(d, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "aegis-settings.json";
  a.click();
  URL.revokeObjectURL(a.href);
});
$("importBtn").addEventListener("click", () => $("importFile").click());
$("importFile").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const clean = {};
    for (const k of ["settings", "allowlist", "customRules", "customCosmetic", "stats"]) {
      if (data[k] !== undefined) clean[k] = data[k];
    }
    await api.storage.local.set(clean);
    await api.runtime.sendMessage({ type: "settingsChanged" });
    load();
  } catch (err) {
    alert("That file doesn't look like an Aegis settings export.");
  }
});

load();
