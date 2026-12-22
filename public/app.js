const $ = (id) => document.getElementById(id);

const state = {
  data: null,
  view: "mods",
  modFilter: "",
  pluginFilter: "",
  downloadFilter: "",
  busy: "",
  drag: null,
  list: "mods",
  anchor: null,
  showHidden: false,
  downloadSort: "name",
  jobs: [],
  selected: { mods: new Set(), plugins: new Set(), downloads: new Set() },
};

async function api(channel, payload) {
  return window.vault.invoke(channel, payload ?? {});
}

// ---------- theme ----------

// ---------- look ----------

// look.js holds the presets and paints every tone the window uses.
const { PALETTE_KEYS, DEFAULT_CUSTOM, ROW_SIZES, pickOf, hexOf } = window.OverseerLook;

/** The accent of the theme in use, and every tone the window paints with it. */
function applyLook() {
  const settings = state.data?.settings ?? {};
  const Look = window.OverseerLook;
  Look.paint({
    preset: Look.presetOf(settings),
    mode: themeDark ? "dark" : "light",
    gameId: settings.gameId,
    customLight: settings.customLight,
    customDark: settings.customDark,
    rowSize: settings.rowSize,
  });
}

// The moon shows in the light theme and the sun in the dark one. The choice
// goes in the settings file, so it comes back after a restart.
function applyTheme(dark) {
  document.documentElement.dataset.mode = dark ? "dark" : "light";
  const button = $("theme-toggle");
  if (button) {
    const label = dark ? "Light Mode" : "Dark Mode";
    button.title = label;
    button.setAttribute("aria-label", label);
  }
  applyLook();
}

let themeDark = false;
let themeKnown = false;
applyTheme(false);

$("theme-toggle").addEventListener("click", () => {
  themeDark = !themeDark;
  themeKnown = true;
  applyTheme(themeDark);
  api("theme", { theme: themeDark ? "dark" : "light" }).catch(() => {});
});

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function toast(message, bad = false) {
  const box = $("toast");
  box.textContent = message;
  box.classList.toggle("bad", bad);
  box.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (box.hidden = true), 4200);
}

function bytes(value) {
  if (value >= 1073741824) return `${(value / 1073741824).toFixed(2)} GB`;
  if (value > 1048576) return `${(value / 1048576).toFixed(1)} MB`;
  if (value > 1024) return `${(value / 1024).toFixed(0)} KB`;
  return `${value} B`;
}

/** The time a download still needs, in short words. */
function timeLeftText(seconds) {
  if (!seconds || seconds < 1) return "";
  if (seconds < 60) return `${Math.ceil(seconds)} Sec Left`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes} Min Left`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} Hr ${rest} Min Left` : `${hours} Hr Left`;
}

function problemMap() {
  const map = new Map();
  for (const problem of state.data?.report?.problems ?? []) {
    if (!problem.plugin) continue;
    const key = problem.plugin.toLowerCase();
    map.set(key, [...(map.get(key) ?? []), problem]);
  }
  return map;
}

// ---------- render ----------

function render() {
  const data = state.data;
  if (!data) return;
  // The saved theme comes with the first state. A click before that wins.
  if (!themeKnown) {
    themeKnown = true;
    themeDark = data.settings?.theme === "dark";
    applyTheme(themeDark);
  }
  applyLook();
  $("version").textContent = `v${data.version}`;
  const nexusTab = $("nav-nexus");
  if (nexusTab && data.game) {
    const label = `Open The ${data.game.name} Page On Nexus Mods`;
    nexusTab.title = label;
    nexusTab.setAttribute("aria-label", label);
  }
  renderProfiles();
  renderMods();
  renderPlugins();
  renderDownloads();
  renderShortcuts();
  renderSettings();
  $("btn-launch").disabled = data.running;
}

function renderProfiles() {
  const active = state.data.profile.name;
  $("profile-name").textContent = active;
  $("profile-list").innerHTML = state.data.profiles
    .map(
      (name) =>
        `<button class="profile-item${name === active ? " on" : ""}" data-profile="${escapeHtml(name)}" role="option" aria-selected="${name === active}">${escapeHtml(name)}</button>`,
    )
    .join("");
}

function sameVersion(left, right) {
  const norm = (value) =>
    String(value ?? "")
      .toLowerCase()
      .replace(/^v/, "")
      .replace(/[^a-z0-9.]/g, "");
  return norm(left) === norm(right);
}

function versionBadge(mod) {
  if (!mod.version) return "";
  const known = Boolean(mod.latest);
  const state = mod.updatesOff ? "off" : !known ? "" : sameVersion(mod.version, mod.latest) ? "ok" : "old";
  const hint = mod.updatesOff
    ? "Update Checks Are Off For This Mod"
    : !known
      ? "Not Checked With Nexus Yet"
      : state === "ok"
        ? "This Is The Newest Version On Nexus"
        : `Nexus Has ${mod.latest}`;
  return `<em class="badge ver ${state}" title="${escapeHtml(hint)}">${escapeHtml(mod.version)}</em>`;
}

function isSeparator(mod) {
  return Boolean(mod?.separator);
}

/** A hex colour as hue (0..360), saturation (0..1) and value (0..1). */
function hexToHsv(hex) {
  const raw = String(hex ?? "").replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(raw)) return { h: 205, s: 0.4, v: 0.5 };
  const red = parseInt(raw.slice(0, 2), 16) / 255;
  const green = parseInt(raw.slice(2, 4), 16) / 255;
  const blue = parseInt(raw.slice(4, 6), 16) / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const span = max - min;
  let h = 0;
  if (span) {
    if (max === red) h = ((green - blue) / span + 6) % 6;
    else if (max === green) h = (blue - red) / span + 2;
    else h = (red - green) / span + 4;
    h *= 60;
  }
  return { h, s: max ? span / max : 0, v: max };
}

/** Hue, saturation and value as a #rrggbb colour. */
function hsvToHex(h, s, v) {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(1, s));
  const val = Math.max(0, Math.min(1, v));
  const chroma = val * sat;
  const part = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const lift = val - chroma;
  const bands = [
    [chroma, part, 0],
    [part, chroma, 0],
    [0, chroma, part],
    [0, part, chroma],
    [part, 0, chroma],
    [chroma, 0, part],
  ];
  const band = bands[Math.min(5, Math.floor(hue / 60))];
  const hex = band
    .map((one) => Math.round((one + lift) * 255).toString(16).padStart(2, "0"))
    .join("");
  return `#${hex}`;
}

/** Dark or white text for a separator, so the name always reads. */
function readableText(hex) {
  const raw = String(hex ?? "").replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(raw)) return "#ffffff";
  const red = parseInt(raw.slice(0, 2), 16);
  const green = parseInt(raw.slice(2, 4), 16);
  const blue = parseInt(raw.slice(4, 6), 16);
  const bright = (0.299 * red + 0.587 * green + 0.114 * blue) / 255;
  return bright > 0.62 ? "#1b1b1b" : "#ffffff";
}

/** Green on the mods the picked mod wins. Red on the mods that win over it. */
function paintRelations() {
  const name = state.selected.mods.size === 1 ? [...state.selected.mods][0] : "";
  const entries = state.data?.profile?.mods ?? [];
  const beats = new Set(
    name === "__overwrite" ? (state.data?.overwrite?.beats ?? []) : (entries.find((one) => one.name === name)?.beats ?? []),
  );
  const loses = new Set(
    name === "__overwrite" ? (state.data?.overwrite?.loses ?? []) : (entries.find((one) => one.name === name)?.loses ?? []),
  );
  for (const row of document.querySelectorAll("#mod-list .row-item")) {
    const rowName = row.dataset.name;
    // Green on the mods the picked row wins the file from. Red on the mods that win it.
    row.classList.toggle("wins-file", Boolean(name) && rowName !== name && beats.has(rowName));
    row.classList.toggle("loses-file", Boolean(name) && rowName !== name && loses.has(rowName));
  }
}

function conflictBadges(mod) {
  const badges = [];
  const wins = mod.beats?.length ?? 0;
  const lost = mod.loses?.length ?? 0;
  if (wins) {
    badges.push(
      `<em class="badge plus" title="This Mod Wins ${wins} Shared ${wins === 1 ? "File" : "Files"} Against Other Mods">+${wins}</em>`,
    );
  }
  if (lost) {
    badges.push(
      `<em class="badge minus" title="${lost} Files Of This Mod Are Overwritten By Other Mods">-${lost}</em>`,
    );
  }
  return badges;
}

function renderMods() {
  const data = state.data;
  const filter = state.modFilter.toLowerCase();
  const mods = data.profile.mods.filter((mod) =>
    isSeparator(mod) ? !filter : !filter || mod.name.toLowerCase().includes(filter),
  );

  const modCount = data.profile.mods.filter((mod) => !isSeparator(mod)).length;
  $("mods-count").textContent = String(modCount);
  $("mods-empty").hidden = modCount > 0;

  const overwrite = data.overwrite ?? { files: 0 };
  const overwriteBusy = overwrite.files > 0;
  const overwritePicked = state.selected.mods.has("__overwrite") ? " is-selected" : "";
  const overwriteRow = `<li class="row-item overwrite${overwriteBusy ? " has-files" : ""}${overwritePicked}" data-name="__overwrite" title="${overwriteBusy ? "The Game Wrote Files Here" : "Empty"}">
      <span class="ov-mark"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6.5h6.2l1.8 2.3H21v10.7H3z" /></svg></span>
      <span class="prio">–</span>
      <span class="name">Overwrite</span>
      <span class="badges">${conflictBadges(overwrite).join("")}</span>
      <span class="row-actions"></span>
    </li>`;

  // A closed separator hides the mods below it, up to the next separator.
  const rows = [];
  let hidden = false;
  for (const mod of mods) {
    if (mod.separator) {
      const picked = state.selected.mods.has(mod.name) ? " is-selected" : "";
      const closed = !filter && Boolean(mod.collapsed);
      hidden = closed;
      let count = 0;
      if (closed) {
        const rest = mods.slice(mods.indexOf(mod) + 1);
        const stop = rest.findIndex((one) => isSeparator(one));
        count = stop < 0 ? rest.length : stop;
      }
      rows.push(`<li class="row-item sep${picked}${closed ? " is-closed" : ""}" draggable="${filter ? "false" : "true"}" data-name="${escapeHtml(mod.name)}" data-sep="1" data-sep-color="${escapeHtml(mod.color || "#3b5f7a")}" title="Separator">
        <button type="button" class="sep-arrow" data-act="sep-toggle" title="${closed ? "Expand" : "Minimise"}" aria-label="${closed ? "Expand" : "Minimise"}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${closed ? "M6 15l6-6 6 6" : "M6 9l6 6 6-6"}" /></svg></button>
        <span class="sep-name">${escapeHtml(mod.name)}</span>
        ${closed && count ? `<span class="sep-count">${count} ${count === 1 ? "Mod" : "Mods"}</span>` : ""}
      </li>`);
      continue;
    }
    if (hidden) continue;
    const badges = [];
    if (mod.category) badges.push(`<em class="badge cat" title="Nexus Category">${escapeHtml(mod.category)}</em>`);
    badges.push(versionBadge(mod));
    badges.push(...conflictBadges(mod));
    if (!mod.onDisk) badges.push('<em class="badge warn">Missing</em>');
    const picked = state.selected.mods.has(mod.name) ? " is-selected" : "";
    rows.push(`<li class="row-item ${mod.enabled ? "on" : "off"}${picked}" draggable="${filter ? "false" : "true"}" data-name="${escapeHtml(mod.name)}">
      <label class="tick"><input type="checkbox" data-act="toggle"${mod.enabled ? " checked" : ""} /></label>
      <span class="prio">${mod.priority || "–"}</span>
      <span class="name" title="${escapeHtml(mod.name)}">${escapeHtml(mod.name)}</span>
      <span class="badges">${badges.join("")}</span>
      <span class="row-actions"></span>
    </li>`);
  }

  // The last row that has a file wins, so Overwrite sits at the bottom.
  $("mod-list").innerHTML = [...rows, overwriteRow].join("");

  // Colours come from the data, and a style attribute is blocked by the page rules.
  for (const row of document.querySelectorAll("#mod-list .row-item[data-sep]")) {
    const color = row.dataset.sepColor || "#3b5f7a";
    row.style.setProperty("--sep", color);
    row.style.setProperty("--sep-text", readableText(color));
  }
  paintRelations();
}

function renderPlugins() {
  const data = state.data;
  const filter = state.pluginFilter.toLowerCase();
  const problems = problemMap();
  const plugins = data.profile.plugins.filter(
    (plugin) => !filter || plugin.name.toLowerCase().includes(filter),
  );

  $("plugins-count").textContent = String(data.profile.plugins.length);

  const rows = plugins.map((plugin, index) => {
    const locked = Boolean(plugin.locked);
    const badges = [];
    if (plugin.light) badges.push('<em class="badge light">Light</em>');
    const found = problems.get(plugin.name.toLowerCase()) ?? [];
    const bad = found.filter((problem) => problem.level === "error").length;
    if (bad) badges.push(`<em class="badge warn" title="${escapeHtml(found[0].message)}">!</em>`);
    if (plugin.missing) badges.push('<em class="badge warn">No File</em>');
    const mark = locked
      ? `<span class="lock" title="Game File. It Always Stays On."><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="9.5" rx="2" /><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3" /></svg></span>`
      : `<label class="tick"><input type="checkbox" data-act="toggle"${plugin.active ? " checked" : ""} /></label>`;
    const picked = state.selected.plugins.has(plugin.name) ? " is-selected" : "";
    return `<li class="row-item ${plugin.active ? "on" : "off"}${locked ? " locked" : ""}${picked}" draggable="${filter || locked ? "false" : "true"}" data-name="${escapeHtml(plugin.name)}"${locked ? ' title="Game File. It Always Stays On."' : ""}>
      ${mark}
      <span class="prio">${index + 1}</span>
      <span class="name">${escapeHtml(plugin.name)}</span>
      <span class="badges">${badges.join("")}</span>
    </li>`;
  });

  $("plugin-list").innerHTML = rows.join("");

  const counts = data.report?.counts;
  const hasLight = data.game?.hasLight !== false;
  $("plugins-foot").textContent = counts
    ? hasLight
      ? `${counts.activeFull} full / ${counts.fullLimit} · ${counts.activeLight} light / ${counts.lightLimit}`
      : `${counts.activeFull} full / ${counts.fullLimit}`
    : "";
}

/** The pinned programs in the title bar: the icon only, the name on hover. */
function renderShortcuts() {
  const bar = $("shortcut-bar");
  const list = state.data?.shortcuts ?? [];
  bar.innerHTML = list
    .map(
      (one) =>
        `<button type="button" class="shortcut-icon" data-path="${escapeHtml(one.path)}" title="${escapeHtml(one.name)}" aria-label="${escapeHtml(one.name)}">${
          one.icon ? `<img src="${escapeHtml(one.icon)}" alt="" />` : '<span class="shortcut-mark"></span>'
        }</button>`,
    )
    .join("");
  bar.hidden = !list.length;
}

/** The tag a download row shows: Installed, Uninstalled or Downloaded. */
function downloadTag(file) {
  return file.state || (file.installed ? "installed" : "downloaded");
}

/** The names of the visible archives that carry one tag. */
function downloadsWithTag(tag) {
  return (state.data?.downloads ?? [])
    .filter((one) => !one.hidden && downloadTag(one) === tag)
    .map((one) => one.name);
}

/** A version like 1.2.10 reads above 1.2.9. */
function compareVersion(one, two) {
  const parts = (text) =>
    String(text ?? "")
      .split(/[^0-9]+/)
      .filter(Boolean)
      .map(Number);
  const left = parts(one);
  const right = parts(two);
  for (let at = 0; at < Math.max(left.length, right.length); at += 1) {
    const a = left[at] ?? 0;
    const b = right[at] ?? 0;
    if (a !== b) return a - b;
  }
  return 0;
}

const DOWNLOAD_SORTS = {
  name: (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }),
  version: (a, b) => compareVersion(b.version, a.version) || a.title.localeCompare(b.title),
  size: (a, b) => (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0),
  date: (a, b) => (b.mtimeMs ?? 0) - (a.mtimeMs ?? 0),
};

function renderDownloads() {
  const data = state.data;
  const filter = state.downloadFilter.toLowerCase();
  const files = data.downloads
    .filter(
      (file) =>
        (state.showHidden || !file.hidden) &&
        (!filter ||
          file.title.toLowerCase().includes(filter) ||
          file.name.toLowerCase().includes(filter) ||
          String(file.version ?? "").toLowerCase().includes(filter)),
    )
    .sort(DOWNLOAD_SORTS[state.downloadSort] ?? DOWNLOAD_SORTS.name);

  const hiddenCount = data.downloads.filter((file) => file.hidden).length;

  const jobs = state.jobs ?? [];
  const jobBox = $("download-jobs");
  jobBox.hidden = !jobs.length;
  jobBox.innerHTML = jobs
    .map((job) => {
      const title = job.title || job.name || "Nexus Download";
      const pct = Math.max(0, Math.min(100, Number(job.percent) || 0));
      const failed = job.status === "error";
      const info = [];
      if (job.status === "starting") info.push("Starting…");
      else if (!failed) {
        info.push(`${bytes(job.received)} Of ${job.total ? bytes(job.total) : "…"}`);
        if (job.bytesPerSecond > 0) info.push(`${bytes(job.bytesPerSecond)}/s`);
        const left = timeLeftText(job.secondsLeft);
        if (left) info.push(left);
      }
      return `<div class="dl-job${failed ? " is-error" : ""}" data-job="${escapeHtml(job.id)}">
        <div class="dl-job-top">
          <span class="dl-job-title" title="${escapeHtml(job.name || title)}">${escapeHtml(title)}</span>
          <span class="spacer"></span>
          ${
            failed
              ? `<button class="btn small ghost" data-dismiss-job="${escapeHtml(job.id)}">Dismiss</button>`
              : `<span class="dl-job-pct">${pct}%</span>`
          }
        </div>
        ${failed ? "" : `<div class="dl-job-bar"><span data-width="${pct}"></span></div>`}
        <div class="dl-job-meta${failed ? " bad" : ""}">${escapeHtml(failed ? job.error || "The Download Failed." : info.join(" · "))}</div>
      </div>`;
    })
    .join("");
  // The page blocks inline style attributes, so the fill width is set here.
  for (const fill of jobBox.querySelectorAll("[data-width]")) {
    fill.style.width = `${fill.dataset.width}%`;
  }

  $("downloads-count").textContent = String(files.length);
  $("toggle-hidden").checked = state.showHidden;
  const hiddenLabel = $("hidden-toggle-label");
  if (hiddenLabel) {
    hiddenLabel.title = hiddenCount
      ? `${hiddenCount} Hidden ${hiddenCount === 1 ? "File" : "Files"}`
      : "Show Hidden Files";
  }

  // A list that is empty only because every archive is hidden needs no note.
  const allHidden =
    data.downloads.length > 0 && !state.showHidden && data.downloads.every((file) => file.hidden);
  const empty = $("downloads-empty");
  empty.hidden = files.length > 0 || allHidden;
  empty.textContent = !data.downloads.length
    ? "Put Archives In The Downloads Folder, Then Double Click One To Install."
    : "No Download Matches Your Search.";
  $("download-list").innerHTML = files
    .map((file) => {
      const tag = downloadTag(file);
      const label = tag === "installed" ? "Installed" : tag === "uninstalled" ? "Uninstalled" : "Downloaded";
      const meta = [];
      if (file.version) meta.push(`v${escapeHtml(file.version)}`);
      meta.push(bytes(file.sizeBytes));
      const cls = [
        file.hidden ? "is-hidden" : "",
        state.selected.downloads.has(file.name) ? "is-selected" : "",
      ]
        .filter(Boolean)
        .join(" ");
      return `<li${cls ? ` class="${cls}"` : ""} data-name="${escapeHtml(file.name)}" title="${escapeHtml(file.name)}">
        <span class="dl-text">
          <span class="dl-title" title="${escapeHtml(file.name)}">${escapeHtml(file.title)}</span>
          <span class="dl-meta">${meta.join(" · ")}</span>
        </span>
        <span class="spacer"></span>
        ${Number(file.nexusId) > 0 ? `<button type="button" class="nexus-link" data-name="${escapeHtml(file.name)}" title="Open On Nexus"><img src="nexus-mark.png" alt="" />Nexus</button>` : ""}
        <em class="badge dlstate ${tag}">${label}</em>
      </li>`;
    })
    .join("");
  refreshInstallAll();
}

// The account name from the last good key check. A saved key counts as set up.
let nexusWho = "";

function paintNexusStatus() {
  const status = $("nexus-status");
  if (nexusWho) {
    status.textContent = `Connected As ${nexusWho}.`;
    status.className = "hint ok";
    return;
  }
  const key = state.data?.settings?.nexusApiKey ?? "";
  status.textContent = key ? "Key Saved. Press Connect To Check." : "Not Connected";
  status.className = "hint";
}

function renderSettings() {
  const data = state.data;
  const settings = data.settings;
  const gamePick = $("set-game-pick");
  if (gamePick) {
    const choices = [
      { id: "__new", name: "New Game" },
      ...(data.configuredGames ?? []).map((one) => ({ id: one.id, name: one.name })),
    ];
    const key = choices.map((one) => one.id).join("|");
    if (gamePick.dataset.options !== key) {
      gamePick.innerHTML = choices
        .map((one) => `<option value="${one.id}">${escapeHtml(one.name)}</option>`)
        .join("");
      gamePick.dataset.options = key;
    }
    if (document.activeElement !== gamePick || gamePick.value === "__new") gamePick.value = data.game.id;
  }
  if (document.activeElement?.id !== "set-game") $("set-game").value = settings.gameDir;
  const folderHint = $("settings-folder-hint");
  if (folderHint) folderHint.hidden = Boolean(settings.gameDir);
  if (document.activeElement?.id !== "set-nexus") $("set-nexus").value = settings.nexusApiKey;
  paintNexusStatus();
  paintAppearance();
  const autoBox = $("set-fomod-auto");
  if (autoBox) autoBox.checked = Boolean(settings.fomodAutoPick);
  $("settings-note").textContent = data.checks.ok
    ? ""
    : data.checks.game.ok
      ? data.checks.data.message
      : data.checks.game.message;
}

// A new game gets a clean view: no leftover picks, filters or open drags.
function resetForGame() {
  state.selected = { mods: new Set(), plugins: new Set(), downloads: new Set() };
  state.modFilter = "";
  state.pluginFilter = "";
  state.downloadFilter = "";
  state.showHidden = false;
  state.drag = null;
  state.list = "mods";
  state.anchor = null;
  for (const id of ["mod-filter", "plugin-filter", "download-filter"]) {
    const field = $(id);
    if (field) field.value = "";
  }
  const hidden = $("toggle-hidden");
  if (hidden) hidden.checked = false;
}

async function switchGame(gameId) {
  const before = state.data?.game?.id;
  try {
    const result = await api("games:switch", { gameId });
    state.data = result;
    if (result.game?.id !== before) {
      resetForGame();
      toast(`Switched To ${result.game.name}.`);
    }
    render();
    refreshTags();
  } catch (error) {
    toast(error.message, true);
    const pick = $("set-game-pick");
    if (pick && state.data?.game?.id) pick.value = state.data.game.id;
    renderSettings();
  }
}

async function openNewGame() {
  try {
    await api("setup:open", {});
  } catch (error) {
    toast(error.message, true);
  }
}

// ---------- selection ----------

function listRows(kind) {
  const selector =
    kind === "mods"
      ? "#mod-list .row-item"
      : kind === "plugins"
        ? "#plugin-list .row-item"
        : "#download-list li";
  return [...document.querySelectorAll(selector)];
}

function paintSelection(kind) {
  const set = state.selected[kind];
  for (const row of listRows(kind)) row.classList.toggle("is-selected", set.has(row.dataset.name));
  if (kind === "mods") paintRelations();
}

/** A plain click picks one row, Ctrl adds or drops one row, Shift picks a range. */
function pickMode(event) {
  if (event.shiftKey) return "range";
  if (event.ctrlKey || event.metaKey) return "add";
  return "";
}

function pickRow(kind, name, mode = "") {
  // The overwrite row takes a pick only while it holds files.
  if (name === "__overwrite" && !(state.data?.overwrite?.files > 0)) return;
  // Downloads take one pick at a time: no Shift range and no Ctrl group.
  if (kind === "downloads") {
    const alone = state.selected.downloads.size === 1 && state.selected.downloads.has(name);
    state.list = "downloads";
    state.selected.downloads.clear();
    if (!alone) state.selected.downloads.add(name);
    state.anchor = { kind, name };
    paintSelection("downloads");
    return;
  }
  const set = state.selected[kind];
  state.list = kind;
  if (mode === "range" && state.anchor?.kind === kind) {
    const rows = listRows(kind)
      .map((row) => row.dataset.name)
      .filter((one) => one && one !== "__overwrite");
    const from = rows.indexOf(state.anchor.name);
    const to = rows.indexOf(name);
    if (from >= 0 && to >= 0) {
      set.clear();
      for (const one of rows.slice(Math.min(from, to), Math.max(from, to) + 1)) set.add(one);
      paintSelection(kind);
      return;
    }
  }
  if (mode === "add") {
    if (set.has(name)) set.delete(name);
    else set.add(name);
  } else {
    const alone = set.size === 1 && set.has(name);
    set.clear();
    if (!alone) set.add(name);
  }
  state.anchor = { kind, name };
  paintSelection(kind);
}

/** The rows an action must touch: the whole selection when this row is part of it. */
function picked(kind, name) {
  const set = state.selected[kind];
  if (set.has(name) && set.size > 1) return [...set];
  return [name];
}

function setupSelection(listId, kind) {
  $(listId).addEventListener("click", (event) => {
    if (event.target.closest("button, input, label, a")) return;
    const row = event.target.closest("[data-name]");
    if (!row) return;
    pickRow(kind, row.dataset.name, pickMode(event));
  });
}

setupSelection("mod-list", "mods");
setupSelection("plugin-list", "plugins");
setupSelection("download-list", "downloads");

/** A click on empty space drops the pick, and the conflict colours go with it. */
function clearPicks(kind) {
  const set = state.selected[kind];
  if (!set.size) return;
  set.clear();
  state.anchor = null;
  paintSelection(kind);
}

for (const [id, kind] of [
  ["mods-pane", "mods"],
  ["plugins-pane", "plugins"],
  ["view-downloads", "downloads"],
]) {
  $(id).addEventListener("click", (event) => {
    if (event.target.closest(".row-item, li, button, input, label, a, select")) return;
    clearPicks(kind);
  });
}

// Hidden files show only when the Hidden Files toggle beside the sort box is on.
$("toggle-hidden").addEventListener("change", (event) => {
  state.showHidden = event.target.checked;
  renderDownloads();
});

// ---------- right click ----------

function nexusUrl(nexusId, title) {
  const domain = state.data?.game?.nexus || "fallout4";
  if (Number(nexusId) > 0) return `https://www.nexusmods.com/${domain}/mods/${Number(nexusId)}`;
  return `https://www.nexusmods.com/${domain}/search/?gsearch=${encodeURIComponent(String(title ?? ""))}`;
}

function visitNexus(nexusId, title) {
  api("app:openUrl", { url: nexusUrl(nexusId, title) }).catch((error) => toast(error.message, true));
}

function showInFolder(kind, name) {
  api("paths:show", { kind, name }).catch((error) => toast(error.message, true));
}

function closeContextMenu() {
  const menu = $("context-menu");
  if (!menu.hidden) menu.hidden = true;
  $("game-switch")?.setAttribute("aria-expanded", "false");
  document.body.classList.remove("menu-open");
}

function showContextMenu(event, items) {
  const list = items.filter(Boolean);
  if (!list.length) return;
  const menu = $("context-menu");
  menu.innerHTML = list
    .map(
      (item, index) =>
        `<button class="context-item${item.danger ? " danger" : ""}${item.on ? " is-on" : ""}" data-index="${index}"${item.disabled ? " disabled" : ""}>${escapeHtml(item.label)}${item.on ? '<span class="context-tick">✓</span>' : ""}</button>`,
    )
    .join("");
  menu.hidden = false;
  $("game-switch")?.setAttribute("aria-expanded", "true");
  // The title bar stops being a drag area while the menu is up, so a left
  // click on it closes the menu.
  document.body.classList.add("menu-open");
  const box = menu.getBoundingClientRect();
  const x = Math.min(event.clientX, window.innerWidth - box.width - 6);
  const y = Math.min(event.clientY, window.innerHeight - box.height - 6);
  menu.style.left = `${Math.max(6, x)}px`;
  menu.style.top = `${Math.max(6, y)}px`;
  menu.onclick = (clickEvent) => {
    const button = clickEvent.target.closest("button[data-index]");
    if (!button) return;
    closeContextMenu();
    list[Number(button.dataset.index)]?.action?.();
  };
}

window.addEventListener("click", closeContextMenu, true);
window.addEventListener("blur", closeContextMenu);
window.addEventListener("resize", closeContextMenu);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeContextMenu();
});
document.addEventListener("scroll", closeContextMenu, true);
document.addEventListener("contextmenu", (event) => {
  if (
    !event.target.closest(
      "#mod-list .row-item, #plugin-list .row-item, #download-list li, #view-downloads, #mods-pane, #plugins-pane, #titlebar",
    )
  ) {
    closeContextMenu();
  }
});

// A left click on the mark lists the games. A right click on the mark or the
// light switch does nothing, and never changes the theme.
$("game-switch").addEventListener("click", (event) => {
  event.preventDefault();
  event.stopPropagation();
  const box = event.currentTarget.getBoundingClientRect();
  const games = state.data?.configuredGames ?? [];
  const current = state.data?.game?.id ?? "";
  showContextMenu({ clientX: box.left, clientY: box.bottom + 4 }, [
    { label: "New Game", action: () => void openNewGame() },
    ...games.map((game) => ({
      label: game.name,
      on: game.id === current,
      action: () => {
        if (game.id !== current) void switchGame(game.id);
      },
    })),
  ]);
});

for (const id of ["game-switch", "theme-toggle", "btn-refresh"]) {
  $(id).addEventListener("contextmenu", (event) => {
    event.preventDefault();
    event.stopPropagation();
    closeContextMenu();
  });
}

// A right click on the title bar adds a shortcut. A right click on one removes it.
$("titlebar").addEventListener("contextmenu", (event) => {
  // The profile, the launch button and the window buttons keep their own menus.
  if (event.target.closest("#profile, #btn-launch, .win-controls, #game-switch, #theme-toggle, #btn-refresh")) return;
  event.preventDefault();
  const icon = event.target.closest(".shortcut-icon");
  if (icon) {
    showContextMenu(event, [
      {
        label: "Open Shortcut",
        action: () =>
          api("shortcuts:run", { path: icon.dataset.path }).catch((error) => toast(error.message, true)),
      },
      {
        label: "Remove Shortcut",
        danger: true,
        action: () => run(api("shortcuts:remove", { path: icon.dataset.path }), "Shortcut Removed."),
      },
    ]);
    return;
  }
  showContextMenu(event, [{ label: "Create Shortcut", action: () => run(api("shortcuts:add")) }]);
});

// Windows sends its own window menu for a title bar right click. Main blocks it
// and sends the place, so the bar menu opens here.
window.vault.onTitlebarMenu?.(({ x, y }) => {
  showContextMenu({ clientX: x, clientY: y }, [
    { label: "Create Shortcut", action: () => run(api("shortcuts:add")) },
  ]);
});

$("shortcut-bar").addEventListener("click", (event) => {
  const icon = event.target.closest(".shortcut-icon");
  if (!icon) return;
  api("shortcuts:run", { path: icon.dataset.path }).catch((error) => toast(error.message, true));
});

// A right click on the empty part of Mods still gives the folder and separator actions.
$("mods-pane").addEventListener("contextmenu", (event) => {
  if (event.target.closest("#mod-list .row-item")) return;
  event.preventDefault();
  showContextMenu(event, [
    { label: "Install Archive", action: () => $("btn-install").click() },
    { label: "Open Mods Folder", action: () => api("modules:reveal", { which: "mods" }) },
    { label: "Create Separator", action: () => openSeparator(null) },
  ]);
});

// A right click on the empty part of Downloads still gives the hide actions.
$("view-downloads").addEventListener("contextmenu", (event) => {
  if (event.target.closest("#download-list li")) return;
  event.preventDefault();
  const all = state.data?.downloads ?? [];
  const toHide = all.filter((one) => !one.hidden).map((one) => one.name);
  const toShow = all.filter((one) => one.hidden).map((one) => one.name);
  const installed = downloadsWithTag("installed");
  const uninstalled = downloadsWithTag("uninstalled");
  const downloaded = downloadsWithTag("downloaded");
  showContextMenu(event, [
    { label: "Hide Installed", disabled: !installed.length, action: () => void setHidden(installed, true) },
    {
      label: "Hide Uninstalled",
      disabled: !uninstalled.length,
      action: () => void setHidden(uninstalled, true),
    },
    { label: "Hide Downloaded", disabled: !downloaded.length, action: () => void setHidden(downloaded, true) },
    { label: "Hide All", disabled: !toHide.length, action: () => void setHidden(toHide, true) },
    { label: "Un-Hide All", disabled: !toShow.length, action: () => void setHidden(toShow, false) },
  ]);
});

/** One call for each name. The last state wins. */
async function callEach(channel, names, extra = {}) {
  let last = null;
  for (const name of names) last = await api(channel, { name, ...extra });
  return last;
}

async function uninstallMods(names) {
  // A separator and the overwrite row are not mod folders.
  const entries = state.data?.profile?.mods ?? [];
  names = names.filter(
    (name) => name !== "__overwrite" && !entries.find((one) => one.name === name)?.separator,
  );
  if (!names.length) return;
  const many = names.length > 1;
  const yes = await askConfirm(
    many ? `Uninstall ${names.length} Mods?` : "Uninstall This Mod?",
    many
      ? `${names.length} Mods Leave Your Profile. Their Files Go To The Recycle Bin. The Archives Stay In Downloads.`
      : `"${names[0]}" Leaves Your Profile. Its Files Go To The Recycle Bin. The Archive Stays In Downloads.`,
    "Uninstall",
  );
  if (!yes) return;
  for (const name of names) state.selected.mods.delete(name);
  await run(
    callEach("mods:delete", names),
    many ? `${names.length} Mods Are Uninstalled.` : `${names[0]} Is Uninstalled.`,
  );
}

async function deleteDownloads(names) {
  if (!names.length) return;
  const many = names.length > 1;
  const yes = await askConfirm(
    many ? `Delete ${names.length} Archives?` : "Delete This Archive?",
    many
      ? `${names.length} Archives Go To The Recycle Bin. Installed Mods Stay.`
      : `"${names[0]}" Goes To The Recycle Bin. A Mod That Is Already Installed Stays.`,
  );
  if (!yes) return;
  for (const name of names) state.selected.downloads.delete(name);
  await run(
    callEach("downloads:delete", names),
    many ? `${names.length} Archives Are In The Recycle Bin.` : `${names[0]} Is In The Recycle Bin.`,
  );
}

async function setHidden(names, hidden) {
  if (!names.length) return;
  for (const name of names) state.selected.downloads.delete(name);
  const one = names.length === 1;
  await run(
    callEach("downloads:hidden", names, { hidden }),
    one
      ? `1 Archive ${hidden ? "Hidden" : "Shown"}.`
      : `${names.length} Archives ${hidden ? "Hidden" : "Shown"}.`,
  );
}

let markArchive = "";

function openMarkDialog(name) {
  const data = state.data;
  const mods = (data.profile?.mods ?? [])
    .filter((mod) => !isSeparator(mod) && mod.onDisk !== false)
    .map((mod) => ({ value: mod.name, label: mod.name }));
  const tools = (data.installedTools ?? [])
    .filter((name) => !mods.some((mod) => mod.value.toLowerCase() === name.toLowerCase()))
    .map((name) => ({ value: name, label: `${name} Tool` }));
  const choices = [...mods, ...tools];
  if (!choices.length) {
    toast("No Mods Or Tools Yet.", true);
    return;
  }
  markArchive = name;
  $("mark-target").innerHTML = choices
    .map((one) => `<option value="${escapeHtml(one.value)}">${escapeHtml(one.label)}</option>`)
    .join("");
  $("mark-dialog").showModal();
}

$("mark-cancel").addEventListener("click", () => $("mark-dialog").close());
$("mark-dialog").addEventListener("cancel", () => {
  markArchive = "";
});
$("mark-ok").addEventListener("click", async () => {
  const target = $("mark-target").value;
  const name = markArchive;
  $("mark-dialog").close();
  markArchive = "";
  if (!name || !target) return;
  await run(api("downloads:markInstalled", { name, target }), "Archive Marked Installed.");
});

async function setModsOn(names, enabled) {
  const entries = state.data?.profile?.mods ?? [];
  names = names.filter((name) => !entries.find((one) => one.name === name)?.separator);
  if (!names.length) return;
  const many = names.length > 1;
  await run(
    callEach("mods:toggle", names, { enabled }),
    many ? `${names.length} Mods Are ${enabled ? "Enabled" : "Disabled"}.` : "",
  );
}

async function setPluginsOn(names, active) {
  if (!names.length) return;
  const many = names.length > 1;
  await run(
    callEach("plugins:toggle", names, { active }),
    many ? `${names.length} Plugins Are ${active ? "Enabled" : "Disabled"}.` : "",
  );
}

async function deleteSeparator(name) {
  state.selected.mods.delete(name);
  await run(api("mods:separatorDelete", { name }), "Separator Deleted.");
}

async function clearOverwrite() {
  const yes = await askConfirm("Clear Overwrite?", "", "Clear");
  if (!yes) return;
  state.selected.mods.delete("__overwrite");
  await run(api("overwrite:clear"), "Overwrite Is Empty.");
}

function refreshAll() {
  return run(api("state"), "Refreshed.");
}

$("btn-refresh").addEventListener("click", () => refreshAll());

function refreshTags() {
  return api("tags:refresh")
    .then((data) => {
      if (!data) return;
      state.data = data;
      render();
    })
    .catch(() => {});
}



$("mod-list").addEventListener("contextmenu", (event) => {
  const row = event.target.closest(".row-item");
  if (row?.dataset.name === "__overwrite") {
    event.preventDefault();
    const count = state.data.overwrite?.files ?? 0;
    if (count) pickRow("mods", "__overwrite");
    showContextMenu(event, [
      { label: "Open In Folder", action: () => api("modules:reveal", { which: "overwrite" }) },
      {
        label: "Clear Overwrite",
        danger: true,
        disabled: !count,
        action: () => void clearOverwrite(),
      },
    ]);
    return;
  }
  const mod = row ? state.data.profile.mods.find((one) => one.name === row.dataset.name) : null;
  if (!mod) return;
  // A separator has its name, colour and delete.
  if (isSeparator(mod)) {
    event.preventDefault();
    if (!state.selected.mods.has(mod.name)) pickRow("mods", mod.name);
    showContextMenu(event, [
      { label: "Edit Separator", action: () => openSeparator(mod) },
      { label: "Delete Separator", danger: true, action: () => void deleteSeparator(mod.name) },
    ]);
    return;
  }
  event.preventDefault();
  // A right click inside the selection keeps the whole selection.
  if (!state.selected.mods.has(mod.name) || event.ctrlKey || event.metaKey) {
    pickRow("mods", mod.name, pickMode(event));
  } else {
    state.list = "mods";
    paintSelection("mods");
  }
  const names = picked("mods", mod.name);
  const many = names.length > 1;
  const count = many ? ` ${names.length} Mods` : "";
  showContextMenu(event, [
    { label: "Open On Nexus", disabled: many, action: () => visitNexus(mod.nexusId, mod.name) },
    { label: "Show In Folder", disabled: many, action: () => showInFolder("mods", mod.name) },
    mod.archive && !many
      ? { label: "Reinstall", action: () => reinstallMod(mod.name) }
      : null,
    { label: "Rename", disabled: many, action: () => askName("Rename This Mod", mod.name, "rename", mod.name) },
    {
      label: (mod.enabled ? "Disable" : "Enable") + count,
      action: () => void setModsOn(names, !mod.enabled),
    },
    { label: "Create Separator", action: () => openSeparator(null, mod.name) },
    {
      label: mod.updatesOff ? "Enable Updates" : "Disable Updates",
      disabled: many,
      action: () =>
        run(
          api("mods:updatesOff", { name: mod.name, off: !mod.updatesOff }),
          mod.updatesOff ? "Update Checks Are On." : "Update Checks Are Off.",
        ),
    },
    { label: "Uninstall" + count, danger: true, action: () => void uninstallMods(names) },
  ]);
});

// A right click on a plugin turns it on or off. A game file always stays on.
$("plugin-list").addEventListener("contextmenu", (event) => {
  const row = event.target.closest(".row-item");
  const plugin = row ? state.data.profile.plugins.find((one) => one.name === row.dataset.name) : null;
  if (!plugin) return;
  event.preventDefault();
  if (!state.selected.plugins.has(plugin.name) || event.ctrlKey || event.metaKey) {
    pickRow("plugins", plugin.name, pickMode(event));
  } else {
    state.list = "plugins";
    paintSelection("plugins");
  }
  const names = picked("plugins", plugin.name);
  const count = names.length > 1 ? ` ${names.length} Plugins` : "";
  showContextMenu(event, [
    {
      label: (plugin.active ? "Disable" : "Enable") + count,
      disabled: plugin.locked,
      action: () => void setPluginsOn(names, !plugin.active),
    },
  ]);
});

$("download-list").addEventListener("contextmenu", (event) => {
  const row = event.target.closest("li");
  const file = row ? state.data.downloads.find((one) => one.name === row.dataset.name) : null;
  if (!file) return;
  event.preventDefault();
  // A right click picks this one file, and every action touches only it.
  pickRow("downloads", file.name);
  const hidden = Boolean(file.hidden);
  const toHide = state.data.downloads.filter((one) => !one.hidden).map((one) => one.name);
  const toShow = state.data.downloads.filter((one) => one.hidden).map((one) => one.name);
  const installed = downloadsWithTag("installed");
  const uninstalled = downloadsWithTag("uninstalled");
  const downloaded = downloadsWithTag("downloaded");
  showContextMenu(event, [
    Number(file.nexusId) > 0
      ? { label: "Open On Nexus", action: () => visitNexus(file.nexusId, file.title) }
      : null,
    { label: "Show In Folder", action: () => showInFolder("downloads", file.name) },
    file.tool
      ? null
      : {
          label: file.installed ? "Reinstall" : "Install",
          action: () =>
            installOne(file.name, file.title)
              .then(() => refreshTags())
              .catch((error) => toast(error.message, true)),
        },
    file.installed && !file.tool
      ? { label: "Uninstall", danger: true, action: () => void uninstallMods([file.installed]) }
      : null,
    !file.installed ? { label: "Mark Installed", action: () => openMarkDialog(file.name) } : null,
    { label: hidden ? "Un-Hide" : "Hide", action: () => void setHidden([file.name], !hidden) },
    { label: "Hide Installed", disabled: !installed.length, action: () => void setHidden(installed, true) },
    {
      label: "Hide Uninstalled",
      disabled: !uninstalled.length,
      action: () => void setHidden(uninstalled, true),
    },
    { label: "Hide Downloaded", disabled: !downloaded.length, action: () => void setHidden(downloaded, true) },
    { label: "Hide All", disabled: !toHide.length, action: () => void setHidden(toHide, true) },
    { label: "Un-Hide All", disabled: !toShow.length, action: () => void setHidden(toShow, false) },
    { label: "Delete", danger: true, action: () => void deleteDownloads([file.name]) },
  ]);
});

// ---------- ask ----------

let askDone = null;

function askConfirm(title, message, okLabel = "Delete") {
  const dialog = $("ask-dialog");
  $("ask-title").textContent = title;
  $("ask-message").textContent = message;
  $("ask-message").hidden = !message;
  $("ask-ok").textContent = okLabel;
  return new Promise((resolve) => {
    askDone = (value) => {
      askDone = null;
      dialog.close();
      resolve(value);
    };
    dialog.showModal();
  });
}

$("ask-ok").addEventListener("click", () => askDone?.(true));
$("ask-cancel").addEventListener("click", () => askDone?.(false));
$("ask-dialog").addEventListener("cancel", (event) => {
  event.preventDefault();
  askDone?.(false);
});

// ---------- actions ----------

async function run(promise, message) {
  try {
    const result = await promise;
    if (result && result.profile) state.data = result;
    if (message) toast(message);
    render();
    return result;
  } catch (error) {
    toast(error.message, true);
    render();
    return null;
  }
}

$("mod-list").addEventListener("change", (event) => {
  const row = event.target.closest(".row-item");
  if (!row || event.target.dataset.act !== "toggle") return;
  void setModsOn(picked("mods", row.dataset.name), event.target.checked);
});

$("plugin-list").addEventListener("change", (event) => {
  const row = event.target.closest(".row-item");
  if (!row || event.target.dataset.act !== "toggle") return;
  void setPluginsOn(picked("plugins", row.dataset.name), event.target.checked);
});

// ---------- drag and drop ----------

/** The rows that move with this drag: the whole selection, or just this row. */
function dragNames(kind, row) {
  const set = state.selected[kind];
  if (!set.has(row.dataset.name) || set.size < 2) return [row.dataset.name];
  return listRows(kind)
    .map((one) => one.dataset.name)
    .filter((name) => name && name !== "__overwrite" && set.has(name));
}

/** A picture of every row in the drag. Null when one row moves alone. */
function dragGhost(kind, row) {
  const names = dragNames(kind, row);
  if (names.length < 2) return null;
  const shown = names.slice(0, 6);
  const box = document.createElement("div");
  box.className = "drag-ghost";
  box.innerHTML =
    shown.map((name) => `<span class="drag-ghost-row">${escapeHtml(name)}</span>`).join("") +
    (names.length > shown.length
      ? `<span class="drag-ghost-row more">And ${names.length - shown.length} More</span>`
      : "");
  document.body.appendChild(box);
  return box;
}

function setupDrag(listId, channel, kind) {
  const list = $(listId);
  list.addEventListener("dragstart", (event) => {
    const row = event.target.closest(".row-item");
    if (!row) return;
    state.drag = row.dataset.name;
    event.dataTransfer.effectAllowed = "move";
    // A dragged row inside a selection carries the whole group, and shows it.
    const moving = new Set(dragNames(kind, row));
    for (const one of list.querySelectorAll(".row-item")) {
      if (moving.has(one.dataset.name)) one.classList.add("dragging");
    }
    const ghost = dragGhost(kind, row);
    if (ghost) {
      event.dataTransfer.setDragImage(ghost, 14, 14);
      setTimeout(() => ghost.remove(), 0);
    }
  });
  list.addEventListener("dragend", () => {
    state.drag = null;
    list.querySelectorAll(".dragging, .drop-target").forEach((row) => {
      row.classList.remove("dragging", "drop-target");
    });
  });
  list.addEventListener("dragover", (event) => {
    event.preventDefault();
    const row = event.target.closest(".row-item");
    list.querySelectorAll(".drop-target").forEach((one) => one.classList.remove("drop-target"));
    if (row) row.classList.add("drop-target");
  });
  list.addEventListener("drop", (event) => {
    event.preventDefault();
    const target = event.target.closest(".row-item");
    if (!target || !state.drag) return;
    const rows = [...list.querySelectorAll(".row-item")]
      .map((row) => row.dataset.name)
      .filter((name) => name !== "__overwrite");
    // The whole list moves, so rows hidden under a closed separator keep their place.
    const all = (kind === "mods" ? state.data.profile.mods : state.data.profile.plugins)
      .map((one) => one.name)
      .filter((name) => name !== "__overwrite");
    // A dragged row that sits in the selection takes the whole group with it.
    const set = state.selected[kind];
    const moving = set.has(state.drag) ? all.filter((name) => set.has(name)) : [state.drag];
    const rest = all.filter((name) => !moving.includes(name));
    // A drop on the lower half of a row puts the move after that row. Overwrite means the end.
    const box = target.getBoundingClientRect();
    const after = event.clientY > box.top + box.height / 2;
    let at;
    if (target.dataset.name === "__overwrite") at = rest.length;
    else {
      const index = rest.indexOf(target.dataset.name);
      if (index < 0) return;
      at = index + (after ? 1 : 0);
    }
    rest.splice(at, 0, ...moving);
    run(api(channel, channel === "mods:orders" ? { mods: rest } : { plugins: rest }));
  });
}

setupDrag("mod-list", "mods:orders", "mods");
setupDrag("plugin-list", "plugins:orders", "plugins");

// ---------- drop archives ----------

const ARCHIVE_NAME = /\.(zip|7z|rar)$/i;
let dropDepth = 0;

function dropHasFiles(event) {
  return Array.from(event.dataTransfer?.types ?? []).includes("Files");
}

function setDropHint(open) {
  const zone = $("drop-zone");
  if (!zone) return;
  const allowed = open && (state.view === "mods" || state.view === "downloads");
  zone.hidden = !allowed;
  if (!allowed) return;
  const downloads = state.view === "downloads";
  const title = zone.querySelector(".drop-title");
  const note = zone.querySelector(".drop-note");
  if (title) title.textContent = downloads ? "Add To Downloads" : "Release To Install";
  if (note) {
    note.textContent = downloads
      ? "Archives Stay As Downloads Until You Install Them."
      : "Zip, 7z Or RAR Archives Only.";
  }
}

window.addEventListener("dragenter", (event) => {
  if (!dropHasFiles(event)) return;
  event.preventDefault();
  dropDepth += 1;
  setDropHint(true);
});

window.addEventListener("dragover", (event) => {
  if (!dropHasFiles(event)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
});

window.addEventListener("dragleave", (event) => {
  if (!dropHasFiles(event)) return;
  dropDepth = Math.max(0, dropDepth - 1);
  if (!dropDepth) setDropHint(false);
});

window.addEventListener("drop", async (event) => {
  if (!dropHasFiles(event)) return;
  event.preventDefault();
  dropDepth = 0;
  const view = state.view;
  setDropHint(false);

  const paths = Array.from(event.dataTransfer?.files ?? [])
    .map((file) => window.vault.pathForFile(file))
    .filter((path) => Boolean(path) && ARCHIVE_NAME.test(path));
  if (!paths.length) {
    toast("Drop A .zip, .7z Or .rar Archive.", true);
    return;
  }

  if (view === "downloads") {
    toast(`Adding ${paths.length} ${paths.length === 1 ? "Archive" : "Archives"}…`);
    try {
      const before = state.data?.downloads?.length ?? 0;
      const result = await api("downloads:add", { paths });
      const added = Math.max(0, (result.downloads?.length ?? 0) - before);
      state.data = result;
      state.downloadFilter = "";
      const input = $("download-filter");
      if (input) input.value = "";
      render();
      showView("downloads");
      if (added) toast(`${added} ${added === 1 ? "Archive" : "Archives"} Added To Downloads.`);
    } catch (error) {
      toast(error.message, true);
    }
    return;
  }

  if (view !== "mods") {
    toast("Drop Archives In Mods Or Downloads.", true);
    return;
  }

  let done = 0;
  for (const path of paths) {
    const name = path.split(/[\\/]/).pop();
    toast(`Installing ${name}…`);
    try {
      if (await installOne(path)) done += 1;
    } catch (error) {
      toast(error.message, true);
    }
  }
  render();
  if (done) {
    toast(`${done} ${done === 1 ? "Archive" : "Archives"} Installed.`);
    refreshTags();
  }
});

// ---------- window buttons ----------

$("win-min").addEventListener("click", () => api("window:minimize"));
$("win-max").addEventListener("click", () => api("window:toggleMaximized"));
$("win-close").addEventListener("click", () => api("window:close"));

// ---------- install ----------

// ---------- install window ----------

/** The option groups of a FOMOD archive, shown inside the install window. */
function installOptions(plan, picks = [], autoTick = false) {
  const steps = plan.steps ?? [];
  const chosen = new Set(picks);
  if (!steps.length) {
    return '<p class="hint">This Archive Has No Install Options. Press Install To Add All Its Files.</p>';
  }
  return steps
    .map(
      (step, stepIndex) => `<section class="fomod-step">
        <h3>${escapeHtml(step.title || `Step ${stepIndex + 1}`)}</h3>
        ${(step.groups ?? [])
          .map((group, groupIndex) => {
            // One choice only: radio buttons. Every other group: tick boxes.
            const one = group.type === "SelectExactlyOne" || group.type === "SelectAtMostOne";
            const options = (group.options ?? []).map((option) => ({
              ...option,
              kept: !option.disabled && chosen.has(option.id),
            }));
            const keptPick = autoTick && one ? options.find((option) => option.kept) : null;
            return `<div class="fomod-group">
              ${group.title ? `<p class="fomod-group-title">${escapeHtml(group.title)}</p>` : ""}
              ${options
                .map((option) => {
                  const checked = keptPick
                    ? option === keptPick
                    : one
                      ? option.selected
                      : option.selected || (autoTick && option.kept);
                  return `<label class="fomod-option${option.disabled ? " is-off" : ""}${option.kept ? " is-kept" : ""}">
                    <input type="${one ? "radio" : "checkbox"}" name="fomod-${stepIndex}-${groupIndex}" value="${escapeHtml(option.id)}"${checked ? " checked" : ""}${option.disabled ? " disabled" : ""} />
                    <span class="fomod-text">
                      <span class="fomod-name">${escapeHtml(option.name)}</span>
                      ${option.description ? `<span class="fomod-desc">${escapeHtml(option.description)}</span>` : ""}
                    </span>
                  </label>`;
                })
                .join("")}
            </div>`;
          })
          .join("")}
      </section>`,
    )
    .join("");
}

/** A row of the install tree. A row keeps its own name unless it moves. */
let installNodeSeq = 0;

function installTreeNode(info, depth, parent) {
  return {
    id: `in${++installNodeSeq}`,
    path: info.path ?? "",
    name: info.name,
    folder: Boolean(info.folder),
    files: Number(info.files) || 0,
    kind: info.kind ?? "",
    created: Boolean(info.created),
    depth,
    parent,
    keep: true,
    open: false,
    kids: info.created ? [] : null,
    scope: depth === 0 ? "data" : undefined,
    dest: "",
  };
}

  /**
   * Show the install window: the name, the rows and the moves. A game folder has
   * a green edge and a row the game does not read has a red one. A row goes to
   * Data or to Root, and a row drags into a folder or out of one.
   * Resolves to the new state, or null when cancelled.
   */
function showInstall(setup) {
  const dialog = $("install-dialog");
  const body = $("install-body");
  const status = $("install-status");
  const nameInput = $("install-name");
  const fomod = setup.fomod || null;
  const fomodPicks = setup.fomodPicks ?? [];
  const fomodAutoPick = Boolean(state.data?.settings?.fomodAutoPick);
  const roots = (setup.entries ?? []).map((entry) => installTreeNode(entry, 0, null));
  if (!setup.layout && roots.some((node) => node.kind === "Plugin")) {
    for (const node of roots) {
      if (node.folder ? /^docs$/i.test(node.name) : /\.modgroups$/i.test(node.name)) node.keep = false;
    }
  }
  const all = new Map();
  let creating = false;
  let dragging = null;

  $("install-title").textContent = setup.replace ? "Reinstall Mod" : "Install Mod";
  nameInput.value = setup.name || "Mod";

  const index = (list) => {
    for (const node of list) {
      all.set(node.id, node);
      if (node.kids) index(node.kids);
    }
  };

  const find = (id) => all.get(id) ?? null;

  /** The path a row gets in the mod. An empty dest keeps its own name. */
  const targetOf = (node) => {
    if (node.dest) return node.dest;
    const base = node.parent ? targetOf(node.parent) : "";
    return base ? `${base}/${node.name}` : node.name;
  };

  /** A row follows the top row it sits in. */
  const scopeOf = (node) => {
    let top = node;
    while (top.parent) top = top.parent;
    return top.scope || "data";
  };

  const countOf = (node) => {
    if (!node.keep) return 0;
    if (!node.folder) return 1;
    if (node.kids) return node.kids.reduce((total, kid) => total + countOf(kid), 0);
    return node.files;
  };

  /** Every file a row holds, whatever the ticks say. The meta line shows it. */
  const totalOf = (node) =>
    node.kids
      ? node.kids.reduce((total, kid) => total + totalOf(kid), 0)
      : node.folder
        ? node.files
        : 1;

  const metaOf = (node) => {
    const parts = [];
    if (node.created) parts.push("New Folder");
    else if (node.folder) {
      const files = node.kids ? totalOf(node) : node.files;
      parts.push(files === 0 ? "Empty Folder" : `${files} ${files === 1 ? "File" : "Files"}`);
    } else parts.push("File");
    if (node.kind) parts.push(node.kind);
    return parts.join(" · ");
  };

  const rowHtml = (node) => {
    const cls = ["install-row"];
    if (node.parent) cls.push("flat");
    else if (!node.created) cls.push(node.kind ? "ok" : "warn");
    if (!node.keep) cls.push("off");
    if (node.created) cls.push("made");
    return `<div class="${cls.join(" ")}" data-id="${node.id}" style="margin-left:${node.depth * 22}px" draggable="true">
      ${
        node.folder
          ? `<button class="install-open${node.open ? " open" : ""}" data-open aria-label="${node.open ? "Close" : "Open"}">${node.open ? "−" : "+"}</button>`
          : '<span class="install-open blank"></span>'
      }
      <input type="checkbox"${node.keep ? " checked" : ""} aria-label="${escapeHtml(node.name)}" />
      <span class="install-row-text">
        <span class="install-row-name">${escapeHtml(node.name)}</span>
        <span class="install-row-meta">${escapeHtml(metaOf(node))}</span>
      </span>
      ${
        node.parent
          ? ""
          : `<select class="install-scope-pick" title="Where It Goes" aria-label="Where ${escapeHtml(node.name)} Goes">
              <option value="data"${(node.scope || "data") === "data" ? " selected" : ""}>Data</option>
              <option value="root"${node.scope === "root" ? " selected" : ""}>Root</option>
            </select>`
      }
      ${node.created ? '<button class="btn small ghost" data-remove>Remove</button>' : ""}
    </div>`;
  };

  const paint = () => {
    if (fomod) {
      body.innerHTML = installOptions(fomod, fomodPicks, fomodAutoPick);
      status.className = "install-status ok";
      status.innerHTML = '<span class="install-dot"></span><span>Install Options Ready</span>';
      return;
    }

    all.clear();
    index(roots);

    const kept = roots.filter((node) => node.keep);
    const files = kept.reduce((total, node) => total + countOf(node), 0);
    const unknown = kept.filter((node) => !node.created && !node.kind).length;
    status.className = `install-status ${unknown || !kept.length ? "warn" : "ok"}`;
    status.innerHTML = `<span class="install-dot"></span><span>${
      !kept.length ? "Nothing Ticked" : unknown ? `${unknown} Not Detected` : "Looks Good"
    }</span><span class="install-count">${files} ${files === 1 ? "File" : "Files"}</span>`;

    const rows = [];
    const add = (list) => {
      for (const node of list) {
        rows.push(rowHtml(node));
        if (node.open && node.kids) add(node.kids);
      }
    };
    add(roots);

    body.innerHTML = `
      <div class="install-tools">
        <button class="btn small ghost" data-install-new>New Folder</button>
      </div>
      <div class="install-new"${creating ? "" : " hidden"}>
        <input id="install-new-name" type="text" spellcheck="false" placeholder="Folder Name" />
        <button class="btn small primary" data-install-create>Create</button>
      </div>
      <div class="install-rows">${rows.join("")}</div>`;

    if (creating) $("install-new-name")?.focus();
  };

  /** The rows inside a folder, read from the archive the first time it opens. */
  const ensureKids = async (node) => {
    if (node.kids) return node.kids;
    try {
      const result = await api("mods:installList", {
        staging: setup.staging,
        root: setup.root,
        path: node.path,
      });
      node.kids = (result?.nodes ?? []).map((info) => installTreeNode(info, node.depth + 1, node));
    } catch (error) {
      node.kids = [];
      toast(error.message, true);
    }
    return node.kids;
  };

  const detach = (node) => {
    const list = node.parent ? node.parent.kids ?? [] : roots;
    const at = list.findIndex((one) => one.id === node.id);
    if (at >= 0) list.splice(at, 1);
  };

  const setDepth = (node, depth) => {
    node.depth = depth;
    for (const kid of node.kids ?? []) setDepth(kid, depth + 1);
  };

  const inside = (target, node) => {
    let one = target;
    while (one) {
      if (one.id === node.id) return true;
      one = one.parent;
    }
    return false;
  };

  /** The top row a row sits in. A new top row goes next to it. */
  const topOf = (node) => {
    let one = node;
    while (one.parent) one = one.parent;
    return one;
  };

  /**
   * A drop on the upper or lower part of a row puts the row above or below
   * that row, as its own top row. The place stays Data or Root.
   */
  const moveOut = (node, top, after) => {
    if (top.id === node.id) return;
    const scope = scopeOf(node);
    detach(node);
    node.parent = null;
    setDepth(node, 0);
    node.scope = scope;
    node.dest = "";
    const at = roots.findIndex((one) => one.id === top.id);
    if (at < 0) roots.push(node);
    else roots.splice(at + (after ? 1 : 0), 0, node);
  };

  /** Above, below, or inside a folder, like a row drop in the mod list. */
  const dropSpot = (event, row) => {
    const box = row.getBoundingClientRect();
    const part = box.height ? (event.clientY - box.top) / box.height : 0.5;
    return part < 0.32 ? "before" : part > 0.68 ? "after" : "into";
  };

  /** The row for a path, loading the folders above it when needed. */
  const findPath = async (path) => {
    const parts = String(path ?? "")
      .split("/")
      .filter(Boolean);
    if (!parts.length) return null;
    let node = roots.find((one) => one.path === parts[0]) ?? null;
    for (let at = 1; node && at < parts.length; at += 1) {
      if (!node.folder) return null;
      const kids = await ensureKids(node);
      node = kids.find((one) => one.path === parts.slice(0, at + 1).join("/")) ?? null;
    }
    return node;
  };

  /** Put back the folder layout the last install of this archive used. */
  const applyLayout = async (layout) => {
    const skip = new Set(layout.skip ?? []);
    const moves = [...(layout.moves ?? [])].sort(
      (one, two) => one.from.split("/").length - two.from.split("/").length,
    );
    for (const move of moves) {
      const node = await findPath(move.from);
      if (!node) continue;
      node.dest = move.to === move.from ? "" : move.to;
      node.scope = move.root ? "root" : undefined;
      if (!move.root && !move.to.includes("/") && node.parent) {
        detach(node);
        node.parent = null;
        setDepth(node, 0);
        roots.push(node);
      }
    }
    for (const dir of layout.dirs ?? []) {
      const name = String(dir.to ?? "").split("/").pop();
      if (!name) continue;
      const node = installTreeNode({ name, folder: true, created: true }, 0, null);
      node.dest = dir.to;
      node.scope = dir.root ? "root" : undefined;
      node.open = true;
      roots.push(node);
    }
    const mark = (list) => {
      for (const node of list) {
        if (node.path && skip.has(node.path)) node.keep = false;
        if (node.kids) mark(node.kids);
      }
    };
    mark(roots);
  };

  const moveInto = async (node, folder) => {
    const kids = await ensureKids(folder);
    if (kids.includes(node)) return;
    detach(node);
    node.parent = folder;
    node.scope = undefined;
    setDepth(node, folder.depth + 1);
    node.dest = `${targetOf(folder)}/${node.name}`;
    folder.kids.push(node);
    folder.open = true;
  };

  const createFolder = () => {
    const typed = ($("install-new-name")?.value ?? "").trim();
    const name = typed
      .replace(/[^A-Za-z0-9 _.-]/g, "")
      .replace(/^\.+/, "")
      .trim();
    if (!name) {
      toast("Type A Folder Name.", true);
      return;
    }
    if (roots.some((one) => one.name.toLowerCase() === name.toLowerCase())) {
      toast("That Folder Is Already There.", true);
      return;
    }
    const node = installTreeNode({ name, folder: true, created: true }, 0, null);
    node.open = true;
    roots.unshift(node);
    creating = false;
    paint();
  };

  body.onclick = (event) => {
    const open = event.target.closest("[data-open]");
    if (open) {
      const node = find(open.closest(".install-row")?.dataset.id);
      if (!node) return;
      if (node.open) {
        node.open = false;
        paint();
        return;
      }
      void ensureKids(node).then(() => {
        node.open = true;
        paint();
      });
      return;
    }
    if (event.target.closest("[data-install-new]")) {
      creating = true;
      paint();
      return;
    }
    if (event.target.closest("[data-install-create]")) {
      createFolder();
      return;
    }
    const remove = event.target.closest("[data-remove]");
    if (remove) {
      const node = find(remove.closest(".install-row")?.dataset.id);
      if (!node || !node.created) return;
      detach(node);
      paint();
    }
  };

  body.onchange = (event) => {
    const row = event.target.closest(".install-row");
    const node = row ? find(row.dataset.id) : null;
    if (!node) return;
    if (event.target.classList.contains("install-scope-pick")) {
      node.scope = event.target.value === "root" ? "root" : "data";
      const clear = (list) => {
        for (const one of list) {
          one.scope = undefined;
          clear(one.kids ?? []);
        }
      };
      clear(node.kids ?? []);
      paint();
      return;
    }
    if (event.target.type !== "checkbox") return;
    node.keep = Boolean(event.target.checked);
    paint();
  };

  body.onkeydown = (event) => {
    if (event.key !== "Enter" || event.target.id !== "install-new-name") return;
    event.preventDefault();
    createFolder();
  };

  // A double click on a folder opens it or closes it. The box and the menu
  // keep their own clicks.
  body.ondblclick = (event) => {
    if (event.target.closest("input, select, button")) return;
    const row = event.target.closest(".install-row");
    const node = row ? find(row.dataset.id) : null;
    if (!node || !node.folder) return;
    if (node.open) {
      node.open = false;
      paint();
      return;
    }
    void ensureKids(node).then(() => {
      node.open = true;
      paint();
    });
  };

  const clearDrops = () => {
    for (const one of body.querySelectorAll(".drop, .drop-before, .drop-after")) {
      one.classList.remove("drop", "drop-before", "drop-after");
    }
  };

  body.ondragstart = (event) => {
    const row = event.target.closest?.(".install-row");
    const node = row ? find(row.dataset.id) : null;
    if (!node) return;
    dragging = node;
    try {
      event.dataTransfer.setData("text/plain", node.id);
      event.dataTransfer.effectAllowed = "move";
    } catch {
      /* a drag without data still moves the row */
    }
  };

  body.ondragover = (event) => {
    if (!dragging) return;
    const row = event.target.closest(".install-row");
    const target = row ? find(row.dataset.id) : null;
    // No row goes into itself. A folder takes a row in its middle, and the
    // edge of any row takes a row above or below it.
    if (!target || inside(target, dragging)) return;
    event.preventDefault();
    clearDrops();
    const spot = dropSpot(event, row);
    if (spot === "into" && target.folder) row.classList.add("drop");
    else row.classList.add(spot === "after" ? "drop-after" : "drop-before");
  };

  body.ondragleave = (event) => {
    if (event.target === body) clearDrops();
  };

  body.ondrop = (event) => {
    if (!dragging) return;
    event.preventDefault();
    const moving = dragging;
    const row = event.target.closest(".install-row");
    const target = row ? find(row.dataset.id) : null;
    dragging = null;
    clearDrops();
    if (!target || inside(target, moving)) {
      paint();
      return;
    }
    const spot = dropSpot(event, row);
    if (spot === "into" && target.folder) {
      void moveInto(moving, target).then(() => paint());
      return;
    }
    moveOut(moving, topOf(target), spot === "after");
    paint();
  };

  body.ondragend = () => {
    dragging = null;
    clearDrops();
  };

  paint();

  // The same archive keeps the folder layout of its last install.
  if (setup.layout && !fomod) {
    void applyLayout(setup.layout).then(() => paint());
  }

  return new Promise((resolve) => {
    const finish = async (ok) => {
      body.onclick = null;
      body.onchange = null;
      body.onkeydown = null;
      body.ondblclick = null;
      body.ondragstart = null;
      body.ondragover = null;
      body.ondragleave = null;
      body.ondrop = null;
      body.ondragend = null;
      nameInput.onkeydown = null;

      if (!ok) {
        dialog.close();
        await run(api("mods:installApply", { staging: setup.staging, cancel: true }));
        resolve(null);
        return;
      }

      const wanted = nameInput.value.trim() || setup.name || "Mod";
      const payload = {
        staging: setup.staging,
        root: setup.root,
        name: wanted,
        archive: setup.archive,
        replace: setup.replace,
      };

      if (fomod) {
        payload.fomod = true;
        payload.picks = [...body.querySelectorAll("input:checked")].map((one) => one.value);
      } else {
        // The app starts from the whole archive: a row that stays put needs no
        // word. A row the user leaves out, moves or sends to Root says so here.
        const topSet = new Set();
        const skip = [];
        const moves = [];
        const dirs = [];
        const visit = (node) => {
          if (!node.keep) {
            if (node.path) skip.push(node.path);
            return;
          }
          if (node.path) {
            topSet.add(node.path.split("/")[0]);
            const to = targetOf(node);
            const root = scopeOf(node) === "root";
            if (to !== node.path || root) moves.push({ from: node.path, to, root });
          } else {
            dirs.push({ to: targetOf(node), root: scopeOf(node) === "root" });
          }
          for (const kid of node.kids ?? []) visit(kid);
        };
        for (const node of roots) visit(node);
        const top = [...topSet].map((path) => ({ path, root: false }));
        if (!top.length && !dirs.length) {
          toast("Tick At Least One File Or Folder.", true);
          return;
        }
        Object.assign(payload, { top, skip, moves, dirs });
      }

      dialog.close();
      const result = await run(api("mods:installApply", payload), `${wanted} Installed.`);
      if (result) refreshTags();
      resolve(result);
    };

    $("install-go").onclick = () => void finish(true);
    $("install-cancel").onclick = () => void finish(false);
    nameInput.onkeydown = (event) => {
      if (event.key === "Enter") void finish(true);
    };
    dialog.addEventListener(
      "cancel",
      (event) => {
        event.preventDefault();
        void finish(false);
      },
      { once: true },
    );
    dialog.showModal();
  });
}

/** Install a mod again from its archive. The install window shows again. */
async function reinstallMod(name) {
  const result = await api("mods:reinstall", { name });
  state.data = result;
  render();
  if (result?.setup) {
    await showInstall(result.setup);
    return;
  }
  toast(`Reinstalled ${name}.`);
  refreshTags();
}

/** Install one archive. The install window asks before the files go in. */
async function installOne(path, name = "") {
  const result = await api("mods:install", { path, name });
  state.data = result;
  render();
  if (!result?.setup) return result;
  return showInstall(result.setup);
}

$("btn-install").addEventListener("click", async () => {
  try {
    const paths = await api("dialog:pickArchive");
    if (!paths.length) return;
    let done = 0;
    for (const path of paths) {
      state.busy = `Installing ${path.split(/[\\/]/).pop()}…`;
      toast(state.busy);
      if (await installOne(path)) done += 1;
    }
    if (done) {
      toast(`${done} ${done === 1 ? "Archive" : "Archives"} Installed.`);
      refreshTags();
    }
  } catch (error) {
    toast(error.message, true);
  }
});

// The Nexus mark on a download opens its page, without picking the row.
$("download-list").addEventListener(
  "click",
  (event) => {
    const button = event.target.closest("button.nexus-link");
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    const file = state.data?.downloads.find((one) => one.name === button.dataset.name);
    if (file) void visitNexus(file.nexusId, file.title);
  },
  true,
);

// Double click installs an archive. The Install button is gone.
$("download-list").addEventListener("dblclick", async (event) => {
  if (event.target.closest("button")) return;
  const row = event.target.closest("li[data-name]");
  if (!row) return;
  const file = state.data?.downloads.find((one) => one.name === row.dataset.name);
  if (!file || file.state === "installed") return;
  try {
    await installOne(file.name, file.title);
    refreshTags();
  } catch (error) {
    toast(error.message, true);
  }
});

$("download-jobs").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-dismiss-job]");
  if (!button) return;
  try {
    await api("downloads:dismiss", { id: button.dataset.dismissJob });
    state.jobs = (state.jobs ?? []).filter((job) => job.id !== button.dataset.dismissJob);
    renderDownloads();
  } catch (error) {
    toast(error.message, true);
  }
});

// ---------- install all ----------

let installAllBusy = false;
let installAllDone = 0;
let installAllTotal = 0;

/** Every archive in Downloads that is not installed yet. */
function installAllTargets() {
  return (state.data?.downloads ?? []).filter((file) => file.state !== "installed" && !file.installed);
}

function refreshInstallAll() {
  const button = $("btn-install-all");
  if (!button) return;
  const count = installAllTargets().length;
  button.hidden = count === 0 && !installAllBusy;
  button.disabled = installAllBusy;
  button.textContent = installAllBusy
    ? `Installing ${Math.min(installAllDone + 1, installAllTotal)} Of ${installAllTotal}`
    : "Install All";
}

$("btn-install-all").addEventListener("click", async () => {
  if (installAllBusy) return;
  const targets = installAllTargets();
  if (!targets.length) return;

  installAllBusy = true;
  installAllDone = 0;
  installAllTotal = targets.length;
  refreshInstallAll();

  for (const file of targets) {
    toast(`Installing ${file.title}…`);
    refreshInstallAll();
    try {
      // Every archive opens the install window, FOMOD options included.
      // A cancelled window leaves that archive out and the run goes on.
      if (await installOne(file.name, file.title)) installAllDone += 1;
    } catch (error) {
      toast(`${file.title}: ${error.message}`, true);
    }
  }

  installAllBusy = false;
  render();
  if (installAllDone) refreshTags();
  toast(
    installAllDone === installAllTotal
      ? `${installAllTotal} ${installAllTotal === 1 ? "Archive" : "Archives"} Installed.`
      : `${installAllDone} Of ${installAllTotal} Archives Installed.`,
    installAllDone !== installAllTotal,
  );
});

// ---------- load order tools ----------

$("btn-loot").addEventListener("click", async () => {
  const button = $("btn-loot");
  button.disabled = true;
  const label = button.textContent;
  button.textContent = "Sorting…";
  toast("Sorting The Plugins…");
  try {
    const result = await api("plugins:loot");
    state.data = result;
    render();
    toast(result.sortLog || `Sorted ${result.profile.plugins.length} Plugins.`);
  } catch (error) {
    toast(error.message, true);
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
});

$("btn-conflicts").addEventListener("click", () => {
  const conflicts = state.data.conflicts ?? [];
  $("conflict-list").innerHTML = conflicts.length
    ? conflicts
        .slice(0, 500)
        .map(
          (conflict) => `<li>
            <span class="path" title="${escapeHtml(conflict.path)}">${escapeHtml(conflict.path)}</span>
            <span class="win">${escapeHtml(conflict.winner)}</span>
          </li>`,
        )
        .join("")
    : '<li class="hint">No File Conflicts Between The Enabled Mods.</li>';
  $("conflict-dialog").showModal();
});

$("conflict-close").addEventListener("click", () => $("conflict-dialog").close());

function modLabel(name) {
  return name === "__overwrite" ? "Overwrite" : String(name ?? "");
}

function conflictFileRows(entries, kind) {
  return entries
    .map((entry) => {
      if (kind === "win") {
        const names = entry.others.map(modLabel).join(", ");
        return `<li>
          <span class="path" title="${escapeHtml(entry.path)}">${escapeHtml(entry.path)}</span>
          <span class="side" title="Beats ${escapeHtml(names)}">Beats ${escapeHtml(names)}</span>
        </li>`;
      }
      if (kind === "lose") {
        const winner = modLabel(entry.winner);
        return `<li>
          <span class="path" title="${escapeHtml(entry.path)}">${escapeHtml(entry.path)}</span>
          <span class="side winner" title="Winner: ${escapeHtml(winner)}">Winner: ${escapeHtml(winner)}</span>
        </li>`;
      }
      return `<li>
        <span class="path" title="${escapeHtml(entry)}">${escapeHtml(entry)}</span>
      </li>`;
    })
    .join("");
}

function showModConflicts(report) {
  $("mod-conflicts-name").textContent = modLabel(report?.name ?? "");
  $("mod-conflicts-off").hidden = Boolean(report?.enabled);
  const wins = report?.wins ?? [];
  const loses = report?.loses ?? [];
  const only = report?.only ?? [];
  const group = (kind, title, rows, count) => `<section class="conflict-group ${kind}">
    <h3>${title}<span class="tally">${count}</span></h3>
    ${count ? `<ul class="conflict-files">${rows}</ul>` : '<p class="conflict-none">None.</p>'}
  </section>`;
  $("mod-conflicts-body").innerHTML = [
    group("win", "Winning Files", conflictFileRows(wins, "win"), wins.length),
    group("lose", "Losing Files", conflictFileRows(loses, "lose"), loses.length),
    group("only", "No Conflicts", conflictFileRows(only, "only"), only.length),
  ].join("");
  $("mod-conflicts-dialog").showModal();
}

$("mod-conflicts-close").addEventListener("click", () => $("mod-conflicts-dialog").close());

// ---------- launch ----------

$("btn-launch").addEventListener("click", async () => {
  const button = $("btn-launch");
  button.disabled = true;
  button.textContent = "Starting…";
  try {
    const result = await api("launch");
    toast(result.message);
    state.data = await api("state");
    render();
  } catch (error) {
    toast(error.message, true);
    button.disabled = false;
  } finally {
    button.textContent = "Launch Game";
  }
});

window.vault.onLaunchStatus(({ text }) => {
  if (text) toast(text);
});

// Versions from Nexus arrive after the first paint.
window.vault.onStateChanged(() => {
  api("state")
    .then((data) => {
      const before = state.data?.game?.id;
      state.data = data;
      if (data.game?.id !== before) {
        resetForGame();
        toast(`Switched To ${data.game.name}.`);
      }
      render();
      refreshTags();
    })
    .catch(() => {});
});

window.vault.onLaunchEnded(({ code }) => {
  if (code === 9) toast("A VFS mapping failed. Check the latest VFS log and refresh your mods.", true);
  else if (code) toast(`VFS host stopped (code ${code}). Check the latest VFS log.`, true);
  else toast("The Game Has Stopped.");
  api("state")
    .then((data) => {
      state.data = data;
      render();
    })
    .catch(() => {});
});

// ---------- profiles ----------

function setProfileMenu(open) {
  $("profile-menu").hidden = !open;
  $("profile-button").setAttribute("aria-expanded", String(open));
  $("profile-button").classList.toggle("is-open", open);
}

$("profile-button").addEventListener("click", (event) => {
  event.stopPropagation();
  setProfileMenu($("profile-menu").hidden);
});

$("profile-list").addEventListener("click", (event) => {
  const item = event.target.closest("[data-profile]");
  if (!item) return;
  setProfileMenu(false);
  if (item.dataset.profile === state.data.profile.name) return;
  run(api("profile:activate", { name: item.dataset.profile }), `Profile ${item.dataset.profile} Is On.`);
});

document.addEventListener("click", (event) => {
  if (!event.target.closest("#profile")) setProfileMenu(false);
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") setProfileMenu(false);
});

let nameAction = null;
let renameTarget = "";

function askName(title, value, action, target = "") {
  setProfileMenu(false);
  $("name-title").textContent = title;
  $("name-input").value = value;
  nameAction = action;
  renameTarget = target;
  $("name-dialog").showModal();
}

// ---------- separators ----------

let sepTarget = { original: "", before: "" };
let sepColor = "#3b5f7a";

/** Colours that sit well on the Mods panel. */
const SEP_COLORS = [
  "#1f2a30", "#263f52", "#2c6a8c", "#3b5f7a", "#4a7a96", "#b9d2df",
  "#2f5d3a", "#4d7a3c", "#6a9c54", "#8aa86a", "#b7c78a", "#e9e2c4",
  "#a9814e", "#c9a227", "#e0c78a", "#b94e3f", "#c75b4d", "#a86c9c",
];

function paintSeparatorPreview() {
  const box = $("sep-preview");
  $("sep-swatch").style.setProperty("background", sepColor);
  box.style.background = sepColor;
  box.style.color = readableText(sepColor);
  box.textContent = $("sep-name").value.trim() || "Separator";
}

// The hue stays put when the colour goes to black or grey.
let sepHue = 205;

function paintWheel() {
  const hsv = hexToHsv(sepColor);
  if (hsv.s > 0.001 && hsv.v > 0.001) sepHue = hsv.h;
  $("sep-shade").style.background = `linear-gradient(to top, #000, rgba(0, 0, 0, 0)), linear-gradient(to right, #fff, hsl(${Math.round(sepHue)}, 100%, 50%))`;
  const knob = $("sep-knob");
  knob.style.left = `${hsv.s * 100}%`;
  knob.style.top = `${(1 - hsv.v) * 100}%`;
  knob.style.background = sepColor;
  $("sep-hue-knob").style.top = `${(sepHue / 360) * 100}%`;
}

function setSeparatorColor(hex, keepHex = false, keepWheel = false) {
  sepColor = hex;
  if (!keepHex) $("sep-hex").value = hex.toUpperCase();
  if (!keepWheel) paintWheel();
  paintSeparatorPreview();
}

function closePalette() {
  const palette = $("sep-palette");
  if (palette && !palette.hidden) palette.hidden = true;
}

function buildPalette() {
  const palette = $("sep-chips");
  palette.innerHTML = SEP_COLORS.map(
    (hex) =>
      `<button type="button" class="sep-chip" data-color="${hex}" title="${hex.toUpperCase()}" aria-label="${hex.toUpperCase()}"></button>`,
  ).join("");
  for (const chip of palette.querySelectorAll(".sep-chip")) {
    chip.style.setProperty("background", chip.dataset.color);
  }
}

function openSeparator(entry, before = "") {
  sepTarget = { original: entry?.name ?? "", before };
  $("sep-title").textContent = entry ? "Edit Separator" : "New Separator";
  $("sep-name").value = entry?.name ?? "";
  sepColor = /^#[0-9a-f]{6}$/i.test(entry?.color ?? "") ? entry.color : "#3b5f7a";
  $("sep-hex").value = sepColor.toUpperCase();
  sepHue = hexToHsv(sepColor).h || 205;
  paintWheel();
  closePalette();
  paintSeparatorPreview();
  $("sep-dialog").showModal();
  $("sep-name").focus();
  $("sep-name").select();
}

// The arrow on a separator hides or shows the mods under it.
buildPalette();

$("sep-hex").addEventListener("input", () => {
  const raw = $("sep-hex").value.trim().replace(/^#/, "");
  if (!/^[0-9a-f]{6}$/i.test(raw)) return;
  setSeparatorColor(`#${raw.toLowerCase()}`, true);
});

// A small box of colours. A click outside the box shuts it.
$("sep-swatch").addEventListener("click", () => {
  const palette = $("sep-palette");
  palette.hidden = !palette.hidden;
});

// The dropper reads one colour from anywhere on the screen.
$("sep-drop").addEventListener("click", async () => {
  if (!window.EyeDropper) return;
  try {
    const picked = await new window.EyeDropper().open();
    if (picked?.sRGBHex) setSeparatorColor(picked.sRGBHex.toLowerCase());
  } catch {
    /* Escape was pressed. The colour stays as it was. */
  }
});

// Slide in the shade square to pick the shade, slide the bar to pick the hue.
function pickShade(event) {
  const box = $("sep-shade");
  const rect = box.getBoundingClientRect();
  const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
  const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
  setSeparatorColor(hsvToHex(sepHue, x, 1 - y), false, true);
  paintWheel();
}

function pickHue(event) {
  const bar = $("sep-hue-bar");
  const rect = bar.getBoundingClientRect();
  const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
  sepHue = y * 360;
  const hsv = hexToHsv(sepColor);
  setSeparatorColor(hsvToHex(sepHue, hsv.s, hsv.v), false, true);
  paintWheel();
}

let wheelDrag = "";

for (const [id, pick] of [
  ["sep-shade", pickShade],
  ["sep-hue-bar", pickHue],
]) {
  $(id).addEventListener("pointerdown", (event) => {
    wheelDrag = id;
    try {
      $(id).setPointerCapture(event.pointerId);
    } catch {
      /* the press still counts without a capture */
    }
    pick(event);
  });
}

// The drag goes on outside the box until the button is let go.
window.addEventListener("pointermove", (event) => {
  if (!wheelDrag) return;
  (wheelDrag === "sep-shade" ? pickShade : pickHue)(event);
});

for (const type of ["pointerup", "pointercancel"]) {
  window.addEventListener(type, () => {
    wheelDrag = "";
  });
}

$("sep-palette").addEventListener("click", (event) => {
  const chip = event.target.closest(".sep-chip");
  if (!chip) return;
  setSeparatorColor(chip.dataset.color);
  closePalette();
});

document.addEventListener(
  "click",
  (event) => {
    if ($("sep-palette").hidden) return;
    if (event.target.closest("#sep-palette, #sep-swatch, #sep-drop")) return;
    closePalette();
  },
  true,
);

// The arrow on a separator hides or shows the mods under it.
$("mod-list").addEventListener("click", (event) => {
  const arrow = event.target.closest("[data-act='sep-toggle']");
  if (!arrow) return;
  event.stopPropagation();
  const row = arrow.closest(".row-item");
  const name = row?.dataset.name;
  if (!name) return;
  const entry = (state.data?.profile?.mods ?? []).find((one) => one.name === name);
  run(api("mods:separatorCollapse", { name, collapsed: !entry?.collapsed }));
});

// A double click on a separator opens or closes it. A double click on a mod
// opens its conflict window.
$("mod-list").addEventListener("dblclick", async (event) => {
  if (event.target.closest("button, input, label, [data-act='sep-toggle']")) return;
  const sep = event.target.closest(".row-item[data-sep]");
  if (sep) {
    const forRow = (state.data?.profile?.mods ?? []).find((one) => one.name === sep.dataset.name);
    run(api("mods:separatorCollapse", { name: sep.dataset.name, collapsed: !forRow?.collapsed }));
    return;
  }
  const row = event.target.closest(".row-item[data-name]");
  if (!row) return;
  const name = row.dataset.name;
  if (name === "__overwrite" && !(state.data?.overwrite?.files > 0)) return;
  try {
    const report = await api("mods:conflicts", { name });
    showModConflicts(report);
  } catch (error) {
    toast(error.message, true);
  }
});

$("sep-name").addEventListener("input", paintSeparatorPreview);
$("sep-cancel").addEventListener("click", () => {
  closePalette();
  $("sep-dialog").close();
});
$("sep-dialog").addEventListener("cancel", (event) => {
  event.preventDefault();
  // Escape closes the colour box first, then the dialog.
  if (!$("sep-palette").hidden) closePalette();
  else $("sep-dialog").close();
});

$("sep-ok").addEventListener("click", async () => {
  const name = $("sep-name").value.trim();
  if (!name) {
    toast("Type A Name First.", true);
    return;
  }
  const { original, before } = sepTarget;
  closePalette();
  $("sep-dialog").close();
  await run(api("mods:separator", { original, name, color: sepColor, before }));
});

$("profile-new").addEventListener("click", () => askName("New Profile", "", "create"));
$("profile-delete").addEventListener("click", () => askName("Delete This Profile", state.data.profile.name, "delete"));
$("name-cancel").addEventListener("click", () => $("name-dialog").close());

$("name-ok").addEventListener("click", async () => {
  const value = $("name-input").value.trim();
  $("name-dialog").close();
  if (!value) return;
  if (nameAction === "create") run(api("profile:create", { name: value }), `Profile ${value} Created.`);
  if (nameAction === "rename") {
    const target = renameTarget;
    renameTarget = "";
    const result = await run(api("mods:rename", { name: target, newName: value }));
    if (result) toast(`Renamed To ${value}.`);
  }
  if (nameAction === "delete") {
    const yes = await askConfirm(
      "Delete This Profile?",
      `The Profile "${value}" Is Removed. The Mods Stay On Disk.`,
    );
    if (!yes) return;
    run(api("profile:delete", { name: value }), `Profile ${value} Deleted.`);
  }
});

// ---------- views ----------

// The rail order. A page below slides up into place, a page above slides down.
const VIEW_ORDER = ["mods", "downloads", "settings"];

function showView(name) {
  const from = VIEW_ORDER.indexOf(state.view);
  const to = VIEW_ORDER.indexOf(name);
  state.view = name;
  if (name !== "settings") stopAssistantPoll();
  else if (document.querySelector('.settings-tab[data-settings="assistant"]')?.classList.contains("is-on")) startAssistantPoll();
  document.querySelectorAll(".nav-item").forEach((one) =>
    one.classList.toggle("is-on", one.dataset.view === name),
  );
  document.querySelectorAll(".view").forEach((view) => {
    const on = view.id === `view-${name}`;
    view.classList.toggle("is-on", on);
    view.classList.remove("enter-bottom");
    if (on && from >= 0 && to >= 0 && to > from) view.classList.add("enter-bottom");
  });
}

document.querySelectorAll(".nav-item").forEach((tab) => {
  if (!tab.dataset.view) return;
  tab.addEventListener("click", () => showView(tab.dataset.view));
});

// The Nexus Mods tab opens the page of the chosen game in the browser.
$("nav-nexus").addEventListener("click", () =>
  api("app:openUrl", {
    url: `https://www.nexusmods.com/${state.data?.game?.nexus || "fallout4"}`,
  }).catch((error) => toast(error.message, true)),
);

// ---------- filters ----------

$("mod-filter").addEventListener("input", (event) => {
  state.modFilter = event.target.value.trim();
  renderMods();
});

$("plugin-filter").addEventListener("input", (event) => {
  state.pluginFilter = event.target.value.trim();
  renderPlugins();
});

$("download-filter").addEventListener("input", (event) => {
  state.downloadFilter = event.target.value.trim();
  renderDownloads();
});

$("download-sort").addEventListener("change", (event) => {
  state.downloadSort = event.target.value;
  renderDownloads();
});

// ---------- settings ----------

document.querySelectorAll(".browse").forEach((button) => {
  button.addEventListener("click", async () => {
    const field = $(button.dataset.field);
    try {
      const picked = await window.vault.pickFolder(field.value, "Pick a folder");
      if (picked) field.value = picked;
    } catch (error) {
      toast(error.message, true);
    }
  });
});

$("btn-save-settings").addEventListener("click", async () => {
  try {
    const result = await api("settings", { gameDir: $("set-game").value });
    state.data = result;
    render();
    toast(result.checks.ok ? "Game Folder Saved." : "Saved. Check The Note.", !result.checks.ok);
  } catch (error) {
    toast(error.message, true);
  }
});

$("set-game-pick").addEventListener("change", async (event) => {
  const value = event.target.value;
  if (value === "__new") {
    event.target.value = state.data?.game?.id ?? "";
    renderSettings();
    void openNewGame();
    return;
  }
  if (!value || value === state.data?.game?.id) { renderSettings(); return; }
  await switchGame(value);
});

$("btn-nexus-key").addEventListener("click", () =>
  api("nexus:keyPage", {}).catch((error) => toast(error.message, true)),
);

// ---------- appearance ----------

function buildCustomEditors() {
  for (const mode of ["light", "dark"]) {
    const box = $(`set-custom-${mode}`);
    if (!box) continue;
    box.innerHTML = PALETTE_KEYS.map(
      (one) => `<label class="color-row">
        <span class="color-name">${one.label}</span>
        <input type="color" data-token="${one.key}" aria-label="${one.label} ${mode === "light" ? "Light" : "Dark"}" />
        <span class="color-hex" data-hex="${mode}-${one.key}"></span>
      </label>`,
    ).join("");
  }
}

function paintAppearance() {
  const settings = state.data?.settings ?? {};
  const preset = window.OverseerLook.presetOf(settings);
  const pick = $("set-theme-preset");
  if (pick && document.activeElement !== pick) pick.value = preset;
  const custom = preset === "custom";
  $("custom-light-card").hidden = !custom;
  $("custom-dark-card").hidden = !custom;
  const resetCustom = $("btn-reset-custom");
  if (resetCustom) resetCustom.hidden = !custom;
  // The card for the palette on the screen comes first, so its colours sit above the fold.
  const lightCard = $("custom-light-card");
  const darkCard = $("custom-dark-card");
  const firstCard = document.documentElement.dataset.mode === "dark" ? darkCard : lightCard;
  const secondCard = firstCard === darkCard ? lightCard : darkCard;
  if (firstCard && secondCard && firstCard.nextElementSibling !== secondCard) {
    firstCard.parentElement.insertBefore(firstCard, secondCard);
  }
  for (const mode of ["light", "dark"]) {
    const palette = (mode === "dark" ? settings.customDark : settings.customLight) ?? {};
    for (const one of PALETTE_KEYS) {
      const input = document.querySelector(`#set-custom-${mode} input[data-token="${one.key}"]`);
      const label = document.querySelector(`#set-custom-${mode} [data-hex="${mode}-${one.key}"]`);
      const value = hexOf(palette[one.key], DEFAULT_CUSTOM[mode][one.key]);
      if (input && document.activeElement !== input) input.value = value;
      if (label) label.textContent = value.toUpperCase();
    }
  }
  const scale = Number(settings.scale) || 100;
  for (const one of document.querySelectorAll("#set-scale .seg")) {
    one.classList.toggle("is-on", Number(one.dataset.scale) === scale);
  }
  const rows = pickOf(settings.rowSize, ROW_SIZES, "normal");
  for (const one of document.querySelectorAll("#set-rows .seg")) {
    one.classList.toggle("is-on", one.dataset.rows === rows);
  }
}

buildCustomEditors();

function samePalette(a, b) {
  return PALETTE_KEYS.every((one) => hexOf(a?.[one.key], "") === hexOf(b?.[one.key], ""));
}

/** Read a preset palette straight from style.css. */
function readPresetPalette(preset, mode) {
  const html = document.documentElement;
  const keepTheme = html.dataset.theme;
  const keepMode = html.dataset.mode;
  const saved = PALETTE_KEYS.map((one) => [one.css, html.style.getPropertyValue(one.css)]);
  for (const one of PALETTE_KEYS) html.style.removeProperty(one.css);
  html.dataset.theme = preset;
  html.dataset.mode = mode;
  const style = getComputedStyle(html);
  const palette = {};
  for (const one of PALETTE_KEYS) {
    palette[one.key] = hexOf(
      style.getPropertyValue(one.css).trim().toLowerCase(),
      DEFAULT_CUSTOM[mode][one.key],
    );
  }
  for (const [name, value] of saved) if (value) html.style.setProperty(name, value);
  html.dataset.theme = keepTheme;
  html.dataset.mode = keepMode;
  return palette;
}

$("set-theme-preset").addEventListener("change", async (event) => {
  const preset = event.target.value;
  try {
    const current = state.data?.settings ?? {};
    const payload = { themePreset: preset };
    // The first switch to Custom starts from the preset on the screen.
    if (
      preset === "custom" &&
      current.themePreset &&
      current.themePreset !== "custom" &&
      samePalette(current.customLight, DEFAULT_CUSTOM.light) &&
      samePalette(current.customDark, DEFAULT_CUSTOM.dark)
    ) {
      payload.customLight = readPresetPalette(current.themePreset, "light");
      payload.customDark = readPresetPalette(current.themePreset, "dark");
    }
    const result = await api("look", payload);
    state.data = result;
    render();
  } catch (error) {
    toast(error.message, true);
    event.target.blur?.();
    renderSettings();
  }
});

const customTimers = { light: null, dark: null };
for (const mode of ["light", "dark"]) {
  const box = $(`set-custom-${mode}`);
  box.addEventListener("input", (event) => {
    const input = event.target.closest("input[data-token]");
    if (!input) return;
    const label = box.querySelector(`[data-hex="${mode}-${input.dataset.token}"]`);
    if (label) label.textContent = input.value.toUpperCase();
    const channel = mode === "dark" ? "customDark" : "customLight";
    clearTimeout(customTimers[mode]);
    customTimers[mode] = setTimeout(async () => {
      try {
        const result = await api("look", { [channel]: { [input.dataset.token]: input.value } });
        state.data = result;
        applyLook();
      } catch (error) {
        toast(error.message, true);
        input.blur();
        renderSettings();
      }
    }, 160);
  });
}

$("set-rows").addEventListener("click", async (event) => {
  const one = event.target.closest(".seg");
  if (!one) return;
  try {
    const result = await api("look", { rowSize: one.dataset.rows });
    state.data = result;
    render();
  } catch (error) {
    toast(error.message, true);
  }
});

$("btn-reset-look").addEventListener("click", async () => {
  try {
    const result = await api("look", { reset: true });
    state.data = result;
    render();
    toast("Appearance Reset.");
  } catch (error) {
    toast(error.message, true);
  }
});

$("btn-reset-custom").addEventListener("click", async () => {
  try {
    const result = await api("look", { customReset: true });
    state.data = result;
    render();
    toast("Custom Theme Reset.");
  } catch (error) {
    toast(error.message, true);
  }
});

$("set-fomod-auto").addEventListener("change", async (event) => {
  try {
    const result = await api("settings", { fomodAutoPick: event.target.checked });
    state.data = result;
    render();
  } catch (error) {
    toast(error.message, true);
    renderSettings();
  }
});

$("set-scale").addEventListener("click", async (event) => {
  const one = event.target.closest(".seg");
  if (!one) return;
  try {
    const result = await api("look", { scale: Number(one.dataset.scale) });
    state.data = result;
    render();
  } catch (error) {
    toast(error.message, true);
  }
});

const assistantAccessText = {
  read: "Clients Can Inspect The Profile And Conflicts.",
  trusted: "Clients Can Install Mods, Sort Plugins And Undo.",
  priority: "Clients Can Also Accept Shared File Conflicts Automatically.",
};

let assistantStatus = null;
let assistantTimer = null;
let assistantBusy = false;

function describeAssistantAccess() {
  const pick = $("assistant-mode");
  $("assistant-description").textContent = assistantAccessText[pick.value] ?? "";
  $("assistant-apply").disabled = assistantBusy || !assistantStatus?.running || pick.value === assistantStatus?.mode;
}

function paintAssistant(status) {
  assistantStatus = status;
  const enabled = status.mode !== "off";
  $("assistant-enabled").checked = enabled;
  const row = $("assistant-status");
  const stateText = $("assistant-state");
  const url = $("assistant-url");
  const error = $("assistant-error");
  row.classList.toggle("is-live", status.running);
  row.classList.toggle("is-bad", enabled && !status.running);
  if (status.running) {
    stateText.textContent =
      status.count === 0 ? "Running" : status.count === 1 ? "1 Client Connected" : `${status.count} Clients Connected`;
    url.hidden = false;
    url.textContent = status.url;
  } else {
    stateText.textContent = enabled ? "Server Error" : "Stopped";
    url.hidden = true;
  }
  error.hidden = !(enabled && status.error);
  error.textContent = status.error || "";
  const pick = $("assistant-mode");
  if (!assistantBusy && document.activeElement !== pick) pick.value = enabled ? status.mode : "read";
  pick.disabled = !status.running;
  describeAssistantAccess();
  for (const client of ["freebuff", "codex"]) {
    const name = client === "freebuff" ? "Freebuff" : "Codex";
    const info = status.config?.[client] ?? { linked: false, error: "" };
    const live = (status.clients?.[client] ?? 0) > 0;
    const label = $(`assistant-${client}-state`);
    label.textContent = live ? "✓ Connected" : "Not Connected";
    label.classList.toggle("is-on", live);
    const button = $(`assistant-${client}-btn`);
    button.textContent = info.linked ? "Disconnect" : "Connect";
    button.disabled = assistantBusy || (!status.running && !info.linked);
    button.title = !status.running && !info.linked ? "Turn On The MCP Server First" : "";
    const hint = $(`assistant-${client}-hint`);
    hint.className = info.error ? "hint bad" : "hint";
    hint.textContent = info.error
      ? info.error
      : `Adds Overseer To ${status.paths?.[client] ?? ""}. A Backup Is Saved Next To It. Restart ${name} After Connecting.`;
  }
  $("assistant-enabled").disabled = assistantBusy;
  const apply = $("assistant-apply");
  apply.disabled = assistantBusy || !status.running || pick.value === status.mode;
}

async function refreshAssistant() {
  if (assistantBusy) return;
  try {
    paintAssistant(await api("assistant:status"));
  } catch (error) {
    const box = $("assistant-error");
    if (box) {
      box.hidden = false;
      box.textContent = error.message;
    }
  }
}

function stopAssistantPoll() {
  if (assistantTimer) clearInterval(assistantTimer);
  assistantTimer = null;
}

function startAssistantPoll() {
  stopAssistantPoll();
  void refreshAssistant();
  assistantTimer = setInterval(() => {
    const tab = document.querySelector('.settings-tab[data-settings="assistant"]');
    if (state.view === "settings" && tab?.classList.contains("is-on")) void refreshAssistant();
  }, 1500);
}

async function assistantAction(work) {
  if (assistantBusy) return;
  assistantBusy = true;
  if (assistantStatus) paintAssistant(assistantStatus);
  try {
    paintAssistant(await work());
  } catch (error) {
    toast(error.message, true);
    assistantBusy = false;
    await refreshAssistant();
  } finally {
    assistantBusy = false;
    if (assistantStatus) paintAssistant(assistantStatus);
  }
}

$("assistant-enabled").addEventListener("change", (event) => {
  const enabled = event.target.checked;
  void assistantAction(() => api("assistant:toggle", { enabled }));
});
$("assistant-mode").addEventListener("change", describeAssistantAccess);
$("assistant-apply").addEventListener("click", () => {
  const mode = $("assistant-mode").value;
  void assistantAction(() => api("assistant:access", { mode }));
});
for (const client of ["freebuff", "codex"]) {
  $(`assistant-${client}-btn`).addEventListener("click", () =>
    void assistantAction(() => {
      const linked = Boolean(assistantStatus?.config?.[client]?.linked);
      return api(linked ? "assistant:disconnect" : "assistant:connect", { client });
    }),
  );
}
$("assistant-check").addEventListener("click", async () => {
  $("assistant-result").textContent = "Scanning…";
  try {
    const data = await api("state");
    $("assistant-profile").textContent = data.profile.name;
    const issues = data.report.problems.filter((p) => p.level !== "info");
    $("assistant-result").textContent = [
      `${issues.length} Plugin Issues · ${data.conflicts.length}${data.conflicts.length === 2000 ? "+" : ""} Shared Files`,
      ...issues.slice(0, 3).map((p) => p.message),
    ].join(" · ");
  } catch (error) {
    $("assistant-result").textContent = error.message;
  }
});

for (const tab of document.querySelectorAll(".settings-tab")) {
  tab.addEventListener("click", () => {
    const target = tab.dataset.settings;
    if (target === "assistant") {
      $("assistant-result").textContent = "";
      startAssistantPoll();
    } else {
      stopAssistantPoll();
    }
    for (const one of document.querySelectorAll(".settings-tab")) {
      one.classList.toggle("is-on", one === tab);
    }
    for (const pane of document.querySelectorAll(".settings-pane")) {
      pane.classList.toggle("is-on", pane.dataset.settingsPane === target);
    }
  });
}

$("btn-nexus-connect").addEventListener("click", async () => {
  const status = $("nexus-status");
  status.className = "hint";
  status.textContent = "Checking…";
  try {
    const result = await api("nexus:check", { key: $("set-nexus").value.trim() });
    nexusWho = `${result.name}${result.premium ? " · Premium" : ""}`;
    state.data = result.state;
    render();
  } catch (error) {
    status.textContent = error.message;
    status.className = "hint bad";
  }
});

// A saved key is checked once, so the page shows the account and not "Not Connected".
async function checkSavedNexusKey() {
  if (nexusWho || !state.data?.settings?.nexusApiKey) return;
  try {
    const result = await api("nexus:check", { key: "" });
    nexusWho = `${result.name}${result.premium ? " · Premium" : ""}`;
    state.data = result.state;
    render();
  } catch {
    // Stay on the saved key note.
  }
}

// ---------- updates ----------

let updateInfo = null;
let updateReady = false;

/**
 * The release notes from the update file. A "## Name" line starts a group,
 * a "- " line is a bullet, and the "# version" line is left out.
 */
function paintUpdateNotes(text) {
  const box = $("update-notes");
  if (!box) return;
  box.replaceChildren();
  let list = null;
  let shown = 0;
  let versionSeen = false;
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    // Only the newest release shows. The older sections are history.
    if (line.startsWith("# ")) {
      if (versionSeen) break;
      versionSeen = true;
      continue;
    }
    if (!line) continue;
    if (line.startsWith("## ")) {
      list = null;
      const head = document.createElement("p");
      head.className = "notes-head";
      head.textContent = line.slice(3).trim();
      box.append(head);
      shown += 1;
      continue;
    }
    if (/^[-*] /.test(line)) {
      if (!list) {
        list = document.createElement("ul");
        list.className = "notes-list";
        box.append(list);
      }
      const item = document.createElement("li");
      item.textContent = line.slice(2).trim();
      list.append(item);
      shown += 1;
      continue;
    }
    list = null;
    const para = document.createElement("p");
    para.className = "notes-text";
    para.textContent = line;
    box.append(para);
    shown += 1;
  }
  box.hidden = shown === 0;
  box.scrollTop = 0;
}

function showUpdateChip(info) {
  const chip = $("update-chip");
  if (info?.ok && info.available) {
    chip.textContent = `Update v${info.version}`;
    chip.hidden = false;
  } else {
    chip.hidden = true;
  }
}

function renderUpdate(info, busy = "") {
  updateInfo = info;
  const line = $("update-line");
  line.classList.remove("ok", "bad");
  if (busy) line.textContent = busy;
  else if (!info?.ok) {
    line.textContent = info?.error ?? "The Update Check Failed.";
    line.classList.add("bad");
  } else if (info.available) {
    line.textContent = `Version ${info.version} Is Ready. You Have ${info.currentVersion}.`;
  } else if (info.stale) {
    line.textContent = `You Have ${info.currentVersion}. The Update File Lists ${info.version}, So It Has No Newer Version For You.`;
    line.classList.add("bad");
  } else {
    line.textContent = `You Have The Latest Version ${info.currentVersion}.`;
    line.classList.add("ok");
  }

  $("update-download").hidden = !(info?.ok && info.available) || updateReady;
  $("update-download").disabled = false;
  $("update-install").hidden = !updateReady || !info?.available;
  $("update-install").disabled = !updateReady;
  showUpdateChip(info);

  const version = $("version");
  version.classList.toggle("is-stale", Boolean(info?.ok && info.available));
  version.classList.toggle("is-current", Boolean(info?.ok && !info.available));
}

async function checkUpdates(busy = false) {
  if (busy) renderUpdate(null, "Checking For Updates…");
  try {
    const info = await api("update:check");
    renderUpdate(info);
    return info;
  } catch (error) {
    renderUpdate({ ok: false, error: error.message, currentVersion: state.data?.version ?? "" });
    return updateInfo;
  }
}

async function openUpdateDialog() {
  // Always ask the server, so a fresh release shows without a restart.
  updateReady = false;
  paintUpdateNotes("");
  $("update-download").hidden = true;
  $("update-install").hidden = true;
  $("update-dialog").showModal();
  await checkUpdates(true);
}

$("update-chip").addEventListener("click", openUpdateDialog);
$("version").addEventListener("click", openUpdateDialog);
$("update-close").addEventListener("click", () => $("update-dialog").close());

$("update-download").addEventListener("click", async () => {
  const progress = $("update-progress");
  const bar = progress.querySelector("span");
  progress.hidden = false;
  bar.style.width = "0%";
  $("update-download").disabled = true;
  $("update-line").classList.remove("ok", "bad");
  $("update-line").textContent = "Downloading The Update";
  try {
    const result = await api("update:download");
    updateReady = true;
    progress.hidden = true;
    $("update-line").textContent = `Version ${result.version} Is Downloaded.`;
    paintUpdateNotes(result.notes);
    $("update-download").hidden = true;
    $("update-install").hidden = false;
    $("update-install").disabled = false;
  } catch (error) {
    progress.hidden = true;
    $("update-line").textContent = error.message;
    $("update-line").classList.add("bad");
    paintUpdateNotes("");
    $("update-download").disabled = false;
  }
});

window.vault.onNxmStart(() => {
  showView("downloads");
});

window.vault.onDownloadJobs((jobs) => {
  state.jobs = Array.isArray(jobs) ? jobs : [];
  renderDownloads();
});

window.vault.onNxmDone(async ({ name, failed, error }) => {
  try {
    state.data = await api("state");
    render();
    showView("downloads");
    if (failed) toast(error || "The Nexus Download Failed.", true);
    else toast(`${name} Is In Downloads. Double Click It To Install.`);
  } catch (err) {
    toast(err.message, true);
  }
});

window.vault.onUpdateProgress(({ percent }) => {
  const progress = $("update-progress");
  progress.hidden = false;
  progress.querySelector("span").style.width = `${Math.max(0, Math.min(100, percent || 0))}%`;
});

$("update-install").addEventListener("click", async () => {
  $("update-install").disabled = true;
  $("update-line").classList.remove("ok", "bad");
  $("update-line").textContent = "Overseer Closes And The Update Installs.";
  try {
    await api("update:install");
    toast("The Update Installs Now. The App Starts Again When It Is Done.");
  } catch (error) {
    $("update-install").disabled = false;
    $("update-line").textContent = error.message;
    $("update-line").classList.add("bad");
  }
});

// ---------- shortcuts ----------

function focusSearch() {
  const id = state.view === "downloads" ? "download-filter" : state.view === "mods" ? "mod-filter" : "";
  if (!id) return;
  const field = $(id);
  field.focus();
  field.select();
}

async function deletePicked() {
  if (document.querySelector("dialog[open]")) return;
  if (state.view === "mods") {
    const chosen = [...state.selected.mods];
    const entries = state.data?.profile?.mods ?? [];
    const seps = chosen.filter((name) => entries.find((one) => one.name === name)?.separator);
    const mods = chosen.filter((name) => !seps.includes(name) && name !== "__overwrite");
    for (const name of seps) {
      state.selected.mods.delete(name);
      await run(api("mods:separatorDelete", { name }), `${name} Separator Removed.`);
    }
    if (mods.length) await uninstallMods(mods);
  }
  if (state.view === "downloads") await deleteDownloads([...state.selected.downloads]);
}

document.addEventListener("keydown", (event) => {
  const tag = document.activeElement?.tagName ?? "";
  const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "f") {
    event.preventDefault();
    focusSearch();
    return;
  }

  if (event.key === "F5") {
    event.preventDefault();
    refreshAll();
    return;
  }

  if (event.key === "Delete" && !typing) void deletePicked();

  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a" && !typing) {
    // Downloads hold one pick, so there is no select all there.
    if (state.view === "settings" || state.view === "downloads") return;
    event.preventDefault();
    const kind = state.list ?? "mods";
    const set = state.selected[kind];
    set.clear();
    for (const row of listRows(kind)) {
      if (row.dataset.name && row.dataset.name !== "__overwrite") set.add(row.dataset.name);
    }
    paintSelection(kind);
  }
});

// ---------- boot ----------

api("state")
  .then((data) => {
    state.data = data;
    render();
    api("downloads:jobs")
      .then((jobs) => {
        state.jobs = Array.isArray(jobs) ? jobs : [];
        renderDownloads();
      })
      .catch(() => {});
    checkUpdates(false);
    checkSavedNexusKey();
    refreshTags();
  })
  .catch((error) => toast(error.message, true));
