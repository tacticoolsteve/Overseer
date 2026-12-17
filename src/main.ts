import { app, BrowserWindow, dialog, ipcMain, net, screen, shell } from "electron";
import { mcpAccess } from "./mcpAccess";
import { assistantStatus, dropMcpClientSessions, MCP_URL, startMcpServer, stopMcpServer } from "./mcpServer";
import { connectClient, disconnectClient, type AssistantClient } from "./assistantClients";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { copyFile } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join } from "node:path";
import {
  analyzeOrder,
  pluginType,
  readPluginHeader,
  scanDataDir,
  type DataScan,
  type OrderEntry,
  type PluginFile,
} from "./plugins";
import {
  activateGame,
  appRoot,
  checkSettings,
  configuredGames,
  detectGame,
  ensureFolders,
  ensureSettings,
  folders,
  gameFolderError,
  gameWorkspace,
  installRoot,
  layoutFor,
  listDownloads,
  listTools,
  loadSettings,
  migrateLegacyData,
  resetGameCandidates,
  saveGameLayout,
  saveSettings,
  setRoot,
  setWorkspace,
  THEME_PALETTES,
  type Check,
  type Palette,
  type Settings,
} from "./instance";
import { GAMES, gameById, isGameId, themeForGame, type GameDef } from "./games";
import {
  conflicts,
  contentRoot,
  folderFiles,
  folderStats,
  installFiles,
  OVERWRITE_NAME,
  invalidateModScan,
  installScriptExtender,
  modConflicts,
  modInfo,
  prepareArchive,
  scanMods,
  type ModInfo,
} from "./mods";
import { filesFor, planFromArchive, type FomodPlan } from "./fomod";
import { planPairs, setupChildren, setupEntries, type SetupNode } from "./installplan";
import {
  activeProfile,
  createProfile,
  deleteProfile,
  ensureProfile,
  listProfiles,
  loadProfile,
  saveProfile,
  setActiveProfile,
  type ModEntry,
  type Profile,
} from "./profiles";
import { startVfs, writePluginsTxt } from "./vfs";
import { sortByMasters } from "./sort";
import { sortWithRules } from "./loot";
import { hasTool, toolPath, usvfsDll, vfsHost } from "./resources";
import { isOfficial, orderPlugins } from "./gamefiles";
import { spawn } from "node:child_process";
import {
  DEFAULT_FEED,
  USER_FOLDERS,
  checkUpdate,
  dataBackupDir,
  downloadUpdate,
  installDir,
  runUpdater,
} from "./updater";
import { downloadNxm, parseNxm, registerProtocol } from "./nexus";
import { clearLoader, ensureScriptExtender, placeRootFiles } from "./f4se";
import { folderName, readMeta } from "./downloadmeta";
import { loadTags, resolveTags, resolveVersions, saveTags, setTag } from "./nexustags";
import { linkDownloadArchive } from "./mcpManager";

let win: BrowserWindow | null = null;
let setupWin: BrowserWindow | null = null;
let running: { pid: number } | null = null;
let pendingUpdate: { path: string; version: string } | null = null;

type SetupMode = "first" | "add";
type SetupDraft = {
  gameId: string;
  gameDir: string;
  dataDir: string;
  pluginsTxtDir: string;
  myGamesDir: string;
  theme: "light" | "dark";
};
let setupMode: SetupMode = "first";
let setupDraft: SetupDraft | null = null;

const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) app.quit();

/** After an update that removed the install folder, put the user folders back. */
function restoreUserData(root: string): void {
  const backup = dataBackupDir(root);
  if (!existsSync(backup)) return;
  for (const name of USER_FOLDERS) {
    const from = join(backup, name);
    if (!existsSync(from)) continue;
    cpSync(from, join(root, name), { recursive: true, force: true });
    rmSync(from, { recursive: true, force: true });
  }
  try {
    rmSync(backup, { recursive: true, force: true });
  } catch {
    /* the folder goes on the next start */
  }
}

/** Remove what an earlier update left behind: old zips and old helper copies. */
function cleanUpdateLeftovers(root: string): void {
  try {
    const dir = join(root, "updates");
    if (existsSync(dir)) {
      for (const entry of readdirSync(dir)) {
        rmSync(join(dir, entry), { recursive: true, force: true });
      }
      rmSync(dir, { recursive: true, force: true });
    }
  } catch {
    /* the folder goes on the next start */
  }

  try {
    const temp = app.getPath("temp");
    for (const folder of [temp, root]) {
      for (const entry of readdirSync(folder)) {
        if (/^VaultUpdater-\d+\.exe$/i.test(entry)) rmSync(join(folder, entry), { force: true });
      }
    }
  } catch {
    /* a locked copy goes on the next start */
  }
}

function chooseRoot(): string {
  if (!app.isPackaged) return app.getAppPath();
  const exeDir = dirname(app.getPath("exe"));
  try {
    mkdirSync(exeDir, { recursive: true });
    const probe = join(exeDir, ".write-test");
    writeFileSync(probe, "x");
    rmSync(probe, { force: true });
    return exeDir;
  } catch {
    return app.getPath("userData");
  }
}

/** One Nexus download that is active now, or one that failed and waits to be dismissed. */
type DownloadJob = {
  id: string;
  modId: string;
  name: string;
  title: string;
  version: string;
  received: number;
  total: number;
  percent: number;
  bytesPerSecond: number;
  secondsLeft: number;
  status: "starting" | "downloading" | "error";
  error: string;
  startedAt: number;
  sampleAt: number;
  sampleBytes: number;
};

const downloadJobs = new Map<string, DownloadJob>();
let jobsTimer: ReturnType<typeof setTimeout> | null = null;

function hasActiveDownloads(): boolean {
  return [...downloadJobs.values()].some((job) => job.status !== "error");
}

function jobsSnapshot(): DownloadJob[] {
  return [...downloadJobs.values()]
    .sort((a, b) => a.startedAt - b.startedAt)
    .map((job) => ({ ...job }));
}

/** Send every job to the window. Progress bursts are held to one send per 150 ms. */
function emitJobs(now = false): void {
  if (now) {
    if (jobsTimer) {
      clearTimeout(jobsTimer);
      jobsTimer = null;
    }
    win?.webContents.send("downloads:jobs", jobsSnapshot());
    return;
  }
  if (jobsTimer) return;
  jobsTimer = setTimeout(() => {
    jobsTimer = null;
    win?.webContents.send("downloads:jobs", jobsSnapshot());
  }, 150);
}

/** A click on a Nexus "Mod manager download" link comes in as an nxm:// link. */
async function handleNxm(link: string): Promise<void> {
  const parsed = parseNxm(link);
  if (!parsed) {
    await dialog.showMessageBox({
      type: "warning",
      title: "Nexus link",
      message: "This is not a Nexus Mods file link.",
    });
    return;
  }

  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  const selected = gameById(loadSettings(appRoot()).gameId || "fallout4");
  const linkGame = parsed.game === "falloutnewvegas" ? "newvegas" : parsed.game;
  if (linkGame !== selected.nexus) {
    await dialog.showMessageBox({
      type: "warning",
      title: "Nexus link",
      message: `This link is for another game. Overseer is set to ${selected.name}.`,
    });
    return;
  }

  const root = appRoot();
  const apiKey = loadSettings(root).nexusApiKey;
  if (!apiKey) {
    await dialog.showMessageBox({
      type: "warning",
      title: "Nexus link",
      message: "Add your Nexus Mods API key first.",
      detail: "Open Settings, paste the key, then press Connect.",
    });
    return;
  }

  // The same file link twice runs one download, not two over the same name.
  const id = `${parsed.modId}-${parsed.fileId}`;
  const existing = downloadJobs.get(id);
  if (existing && existing.status !== "error") return;
  if (existing) downloadJobs.delete(id);

  const now = Date.now();
  const job: DownloadJob = {
    id,
    modId: parsed.modId,
    name: "",
    title: `Nexus Mod ${parsed.modId}`,
    version: "",
    received: 0,
    total: 0,
    percent: 0,
    bytesPerSecond: 0,
    secondsLeft: 0,
    status: "starting",
    error: "",
    startedAt: now,
    sampleAt: now,
    sampleBytes: 0,
  };
  downloadJobs.set(id, job);
  win?.webContents.send("nxm:start", { modId: parsed.modId, id });
  emitJobs(true);

  try {
    const result = await downloadNxm({
      link: parsed,
      apiKey,
      destDir: folders(root).downloads,
      onInfo: (info) => {
        job.name = info.name;
        job.title = info.title || info.name;
        job.version = info.version;
        emitJobs(true);
      },
      onProgress: (received, total) => {
        const at = Date.now();
        if (total) job.total = total;
        job.received = received;
        const elapsed = (at - job.sampleAt) / 1000;
        if (elapsed >= 0.4) {
          const speed = Math.max(0, (received - job.sampleBytes) / elapsed);
          job.bytesPerSecond = job.bytesPerSecond ? job.bytesPerSecond * 0.65 + speed * 0.35 : speed;
          job.sampleAt = at;
          job.sampleBytes = received;
          job.secondsLeft =
            job.bytesPerSecond > 1 && job.total > received
              ? Math.ceil((job.total - received) / job.bytesPerSecond)
              : 0;
        }
        job.percent = job.total ? Math.min(100, Math.round((received / job.total) * 100)) : 0;
        job.status = "downloading";
        emitJobs();
      },
    });
    downloadJobs.delete(job.id);
    emitJobs(true);
    win?.webContents.send("nxm:done", { name: result.name });
  } catch (error) {
    job.status = "error";
    job.error = (error as Error).message;
    job.bytesPerSecond = 0;
    job.secondsLeft = 0;
    emitJobs(true);
    win?.webContents.send("nxm:done", { name: job.name, failed: true, error: job.error });
  }
}

type Installs = Record<string, string>;

function installsFile(root: string): string {
  return join(root, "data", "installs.json");
}

function loadInstalls(root: string): Installs {
  try {
    const raw = JSON.parse(readFileSync(installsFile(root), "utf8")) as Installs;
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

function saveInstalls(root: string, value: Installs): void {
  mkdirSync(join(root, "data"), { recursive: true });
  writeFileSync(installsFile(root), `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

/** Archive name to the mod it came from, for archives whose mod is gone. */
type ArchiveLog = Record<string, string>;

function uninstalledFile(root: string): string {
  return join(root, "data", "uninstalled.json");
}

function loadUninstalled(root: string): ArchiveLog {
  try {
    const raw = JSON.parse(readFileSync(uninstalledFile(root), "utf8")) as ArchiveLog;
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

function saveUninstalled(root: string, value: ArchiveLog): void {
  mkdirSync(join(root, "data"), { recursive: true });
  writeFileSync(uninstalledFile(root), `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

/** A program the user pinned to the title bar, with the icon read at add time. */
type Shortcut = { path: string; name: string; icon: string };

function shortcutsFile(root: string): string {
  return join(root, "data", "shortcuts.json");
}

function loadShortcuts(root: string): Shortcut[] {
  try {
    const raw = JSON.parse(readFileSync(shortcutsFile(root), "utf8")) as Shortcut[];
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((one) => one && typeof one.path === "string" && one.path.trim())
      .map((one) => ({
        path: String(one.path),
        name: String(one.name ?? "").trim() || basename(String(one.path), extname(String(one.path))),
        icon: String(one.icon ?? ""),
      }));
  } catch {
    return [];
  }
}

function saveShortcuts(root: string, value: Shortcut[]): void {
  mkdirSync(join(root, "data"), { recursive: true });
  writeFileSync(shortcutsFile(root), `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

/** Archives the user hid from the Downloads list. */
function hiddenFile(root: string): string {
  return join(root, "data", "hidden.json");
}

function loadHidden(root: string): Set<string> {
  try {
    const raw = JSON.parse(readFileSync(hiddenFile(root), "utf8")) as string[];
    return new Set(Array.isArray(raw) ? raw.map((one) => String(one)) : []);
  } catch {
    return new Set();
  }
}

function saveHidden(root: string, value: Set<string>): void {
  mkdirSync(join(root, "data"), { recursive: true });
  writeFileSync(hiddenFile(root), `${JSON.stringify([...value].sort(), null, 2)}\n`, "utf8");
}

/**
 * Mods installed before the tags existed have no Nexus id. The archive name in
 * the downloads folder has one, so take it from there.
 */
function backfillTags(root: string): void {
  const installs = loadInstalls(root);
  if (!Object.keys(installs).length) return;
  const tags = loadTags(root);
  const downloads = folders(root).downloads;
  let changed = false;

  for (const [file, mod] of Object.entries(installs)) {
    if (!mod) continue;
    if (!existsSync(join(folders(root).mods, mod))) continue;
    const tag = tags[mod];
    // Fill what the tag has not got yet: the Nexus id and the archive version.
    if (tag?.nexusId && tag.version) continue;
    const meta = readMeta(downloads, file);
    if (!meta.nexusId && !meta.version) continue;
    tags[mod] = {
      nexusId: tag?.nexusId || meta.nexusId,
      category: tag?.category ?? "",
      title: tag?.title || meta.title,
      version: tag?.version || meta.version,
      latest: tag?.latest ?? "",
      noUpdate: tag?.noUpdate ?? false,
    };
    changed = true;
  }

  if (changed) saveTags(root, tags);
}

/** Remove half-written downloads left from a close or a crash. */
function cleanDownloadParts(root: string): void {
  try {
    const dir = folders(root).downloads;
    for (const entry of readdirSync(dir)) {
      if (entry.toLowerCase().endsWith(".part")) rmSync(join(dir, entry), { force: true });
    }
  } catch {
    /* the folder may not exist yet */
  }
}

/** Remove the unpacked archives of install options that were left open. */
function cleanStaging(root: string): void {
  try {
    const modsDir = folders(root).mods;
    for (const entry of readdirSync(modsDir)) {
      if (entry.startsWith(".staging-")) rmSync(join(modsDir, entry), { recursive: true, force: true });
    }
  } catch {
    /* the folder goes on the next start */
  }
}

/** The desktop and Start Menu shortcuts follow a renamed app file. */
function repairShortcuts(): void {
  const folder = installRoot();
  const exe = app.getPath("exe");
  const lowExe = exe.toLowerCase();
  const lowFolder = folder.toLowerCase();
  const menus = [
    app.getPath("desktop"),
    join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs"),
  ];

  for (const menu of menus) {
    let names: string[] = [];
    try {
      names = readdirSync(menu).filter((one) => one.toLowerCase().endsWith(".lnk"));
    } catch {
      continue;
    }
    for (const name of names) {
      const file = join(menu, name);
      try {
        const link = shell.readShortcutLink(file);
        const target = String(link.target ?? "");
        if (!target || !target.toLowerCase().startsWith(lowFolder)) continue;
        if (name.toLowerCase() === "overseer.lnk" && target.toLowerCase() === lowExe) continue;
        const next = join(menu, "Overseer.lnk");
        shell.writeShortcutLink(next, "create", {
          target: exe,
          cwd: folder,
          icon: exe,
          iconIndex: 0,
          description: "Overseer",
        });
        if (name.toLowerCase() !== "overseer.lnk") rmSync(file, { force: true });
      } catch {
        /* A link the app cannot read stays as it is. */
      }
    }
  }
}

function updateFeed(root: string): string {
  const chosen = (loadSettings(root).updateFeed ?? "").trim();
  if (chosen) {
    if (/^https?:\/\//i.test(chosen)) return chosen;
    // A feed folder that is gone falls back to the online feed.
    if (existsSync(join(chosen, "latest.json"))) return chosen;
    return DEFAULT_FEED;
  }

  // No source is set. Use a feed folder next to the app, if one is there.
  const beside = join(dirname(root), "VaultUpdates");
  if (existsSync(join(beside, "latest.json"))) return beside;

  return DEFAULT_FEED;
}

function readTools() {
  return {
    vfs:
      hasTool(usvfsDll("x64")) &&
      hasTool(vfsHost("x64")) &&
      hasTool(usvfsDll("x86")) &&
      hasTool(vfsHost("x86")),
    sevenZip: hasTool(toolPath("7z.exe")) || hasTool(toolPath("7zr.exe")),
  };
}

/** Every plugin file the game can see: the real Data folder plus the mod folders. */
function pluginFiles(
  settings: ReturnType<typeof loadSettings>,
  mods: ModInfo[],
  known?: DataScan,
  game: GameDef = gameById(settings.gameId || "fallout4"),
) {
  const scan = known ?? scanDataDir(settings.dataDir);
  const files = new Map<string, PluginFile>();
  for (const file of scan.plugins) files.set(file.name.toLowerCase(), file);

  for (const mod of mods) {
    const content = contentRoot(mod.path);
    for (const plugin of mod.plugins) {
      const key = plugin.toLowerCase();
      const existing = files.get(key);
      const path = join(content.root, plugin.replace(/\//g, "\\"));
      if (existing && !isOfficial(plugin, game)) continue;
      try {
        const stat = statSync(path);
        const header = readPluginHeader(path, { mtimeMs: stat.mtimeMs, sizeBytes: stat.size });
        const type = pluginType(plugin);
        files.set(key, {
          name: plugin,
          type,
          light: header.light || type === "esl",
          isMaster: header.isMaster || type === "esm" || type === "esl",
          masters: header.masters,
          sizeBytes: stat.size,
        });
      } catch {
        /* unreadable plugin: keep whatever we had */
      }
    }
  }
  return { scan, files };
}

/** plugin name (lowercase) → the mod that has it. Built once, not once per row. */
function pluginOwners(mods: ModInfo[]): Map<string, string> {
  const owners = new Map<string, string>();
  for (const mod of mods) {
    for (const plugin of mod.plugins) {
      const key = plugin.toLowerCase();
      if (!owners.has(key)) owners.set(key, mod.name);
    }
  }
  return owners;
}

/** Keep the profile in step with the mods folder and the game files. */
function reconcile(profile: Profile, mods: ModInfo[], gameFiles: Set<string>): boolean {
  let changed = false;
  const byName = new Map(mods.map((mod) => [mod.name, mod]));

  // Mods that are gone from disk leave the profile. A separator always stays.
  const kept = profile.mods.filter((entry) => entry.separator || byName.has(entry.name));
  if (kept.length !== profile.mods.length) {
    profile.mods = kept;
    changed = true;
  }

  // New folders in mods/ join the profile, off by default.
  const listed = new Set(profile.mods.map((entry) => entry.name));
  for (const mod of mods) {
    if (listed.has(mod.name)) continue;
    profile.mods.push({ name: mod.name, enabled: false });
    listed.add(mod.name);
    changed = true;
  }

  // An enabled mod always brings its plugins into the list.
  const known = new Set(profile.plugins.map((entry) => entry.name.toLowerCase()));
  for (const entry of profile.mods) {
    if (!entry.enabled) continue;
    const mod = byName.get(entry.name);
    if (!mod) continue;
    for (const plugin of mod.plugins) {
      const key = plugin.toLowerCase();
      if (known.has(key)) continue;
      profile.plugins.push({ name: plugin, active: true });
      known.add(key);
      changed = true;
    }
  }

  // A plugin of a mod that is off leaves the list. A game file always stays.
  const enabledNames = new Set(
    profile.mods.filter((entry) => !entry.separator && entry.enabled).map((entry) => entry.name),
  );
  const enabledOwners = pluginOwners(mods.filter((mod) => enabledNames.has(mod.name)));
  const before = profile.plugins.length;
  profile.plugins = profile.plugins.filter((plugin) => {
    const key = plugin.name.toLowerCase();
    return gameFiles.has(key) || enabledOwners.has(key);
  });
  if (profile.plugins.length !== before) changed = true;

  return changed;
}

function loadRootProfile(fresh = false): {
  profile: Profile;
  mods: ModInfo[];
  settings: ReturnType<typeof loadSettings>;
  scan: DataScan;
} {
  const root = appRoot();
  const settings = loadSettings(root);
  const game = gameById(settings.gameId || "fallout4");
  const mods = scanMods(folders(root).mods, fresh);
  const scan = scanDataDir(settings.dataDir);
  const gameNames = scan.plugins
    .filter(
      (plugin) =>
        isOfficial(plugin.name, game) || !mods.some((mod) => mod.plugins.includes(plugin.name)),
    )
    .map((plugin) => plugin.name);
  const base = orderPlugins(gameNames, game);

  const name = activeProfile(root);
  const profile = name ? loadProfile(root, name) : ensureProfile(root, base);
  const gameFiles = new Set(scan.plugins.map((plugin) => plugin.name.toLowerCase()));
  if (reconcile(profile, mods, gameFiles)) saveProfile(root, profile);
  return { profile, mods, settings, scan };
}

function buildState(fresh = false) {
  const root = appRoot();
  backfillTags(root);
  const { profile, mods, settings, scan } = loadRootProfile(fresh);
  const checks = checkSettings(settings);
  const game = gameById(settings.gameId || "fallout4");
  const { files } = pluginFiles(settings, mods, scan, game);

  const byName = new Map(mods.map((mod) => [mod.name, mod]));
  const owners = pluginOwners(mods);
  const enabled = profile.mods.filter((entry) => !entry.separator && entry.enabled);
  // The list runs top to bottom and the bottom mod loads last, so it wins a shared file.
  const enabledMods = enabled
    .map((entry) => byName.get(entry.name))
    .filter((mod): mod is ModInfo => Boolean(mod));
  // The overwrite folder wins every file it shares with a mod.
  const overwriteDir = folders(root).overwrite;
  const overwriteFiles = folderFiles(overwriteDir);
  const overwriteMod: ModInfo = {
    name: OVERWRITE_NAME,
    path: overwriteDir,
    files: overwriteFiles,
    plugins: [],
    usesDataFolder: false,
  };
  const conflictInfo = conflicts(overwriteFiles.length ? [...enabledMods, overwriteMod] : enabledMods);
  const report = analyzeOrder(profile.plugins, files, scan.archives, { virtual: true, game });

  const downloadsDir = folders(root).downloads;
  let installs = loadInstalls(root);
  const tags = loadTags(root);
  const archiveOf = new Map<string, string>();
  for (const [file, mod] of Object.entries(installs)) {
    if (!archiveOf.has(mod)) archiveOf.set(mod, file);
  }

  const pluginRows = profile.plugins.map((entry) => {
    const file = files.get(entry.name.toLowerCase());
    const owner = owners.get(entry.name.toLowerCase()) ?? "";
    return {
      name: entry.name,
      active: entry.active,
      official: isOfficial(entry.name, game) || (!owner && Boolean(file)),
      locked: !owner,
      mod: owner,
      type: file?.type ?? pluginType(entry.name),
      light: file?.light ?? false,
      masters: file?.masters ?? [],
      missing: !file,
    };
  });

  const versionOf = (name: string) => ({
    version: tags[name]?.version ?? "",
    latest: tags[name]?.latest ?? "",
    updatesOff: Boolean(tags[name]?.noUpdate),
  });

  const relation = (name: string) => ({
    beats: conflictInfo.beats[name] ?? [],
    loses: conflictInfo.loses[name] ?? [],
  });

  let priority = 0;
  const modRows = [
    ...profile.mods.map((entry) => {
      // A separator holds a place and a colour, and nothing else.
      if (entry.separator) {
        return {
          name: entry.name,
          separator: true,
          color: entry.color ?? "",
          collapsed: Boolean(entry.collapsed),
          enabled: false,
          priority: 0,
          files: 0,
          plugins: 0,
          beats: [],
          loses: [],
        };
      }
      priority += 1;
      const info = byName.get(entry.name);
      return {
        name: entry.name,
        enabled: entry.enabled,
        priority,
        onDisk: Boolean(info),
        files: info?.files.length ?? 0,
        plugins: info?.plugins.length ?? 0,
        conflictCount: conflictInfo.perMod[entry.name] ?? 0,
        nexusId: tags[entry.name]?.nexusId ?? 0,
        category: tags[entry.name]?.category ?? "",
        archive: archiveOf.get(entry.name) ?? "",
        ...relation(entry.name),
        ...versionOf(entry.name),
      };
    }),
    ...mods
      .filter((mod) => !profile.mods.some((entry) => entry.name === mod.name))
      .map((mod) => ({
        name: mod.name,
        enabled: false,
        priority: 0,
        onDisk: true,
        files: mod.files.length,
        plugins: mod.plugins.length,
        conflictCount: 0,
        nexusId: tags[mod.name]?.nexusId ?? 0,
        category: tags[mod.name]?.category ?? "",
        archive: archiveOf.get(mod.name) ?? "",
        ...relation(mod.name),
        ...versionOf(mod.name),
      })),
  ];

  // A mod that is gone is not installed, even if an old record says so. Its
  // archive keeps the Uninstalled tag. Folders under tools count as installed.
  const uninstalled = loadUninstalled(root);
  const hidden = loadHidden(root);
  const toolFolders = [
    ...new Set([...listTools(root), ...listTools(installRoot())]),
  ].sort((a, b) => a.localeCompare(b));
  const onDisk = new Set([...mods.map((mod) => mod.name), ...toolFolders]);
  let pruned = false;
  let noted = false;
  for (const [file, mod] of Object.entries(installs)) {
    if (onDisk.has(mod)) continue;
    delete installs[file];
    if (uninstalled[file] !== mod) {
      uninstalled[file] = mod;
      noted = true;
    }
    pruned = true;
  }
    if (pruned) saveInstalls(root, installs);
  if (noted) saveUninstalled(root, uninstalled);

  // A hidden name holds only while its archive is here. Hide All hides what is
  // in the folder now, so a download that comes later always shows.
  const archives = listDownloads(downloadsDir);
  const here = new Set(archives.map((file) => file.name));
  let hiddenPruned = false;
  if (existsSync(downloadsDir)) {
    for (const name of [...hidden]) {
      if (here.has(name)) continue;
      hidden.delete(name);
      hiddenPruned = true;
    }
  }
  if (hiddenPruned) saveHidden(root, hidden);

  // Archives for mods and tools that are already on disk show Installed, even
  // when they were installed before this link existed.
  linkDownloadArchive(
    downloadsDir,
    join(root, "data"),
    mods.map((mod) => mod.name),
    toolFolders,
  );
  installs = loadInstalls(root);
  const modKeys = new Set(mods.map((mod) => mod.name.toLowerCase()));
  const toolKeys = new Set(toolFolders.map((name) => name.toLowerCase()));

  return {
    version: app.getVersion(),
    root,
    settings,
    checks,
    game: {
      id: game.id,
      name: game.name,
      theme: game.theme,
      nexus: game.nexus,
      exe: game.exe,
      mainPlugin: game.mainPlugin,
      loader: game.loader,
      hasLight: game.hasLight,
    },
    games: GAMES.map((one) => ({ id: one.id, name: one.name, theme: one.theme })),
    configuredGames: configuredGames(root).map((one) => ({ id: one.id, name: one.name })),
    tools: readTools(),
    installedTools: toolFolders,
    profiles: listProfiles(root),
    profile: {
      name: profile.name,
      mods: modRows,
      plugins: pluginRows,
    },
    report,
    overwrite: {
      ...folderStats(overwriteDir),
      path: overwriteDir,
      beats: conflictInfo.beats[OVERWRITE_NAME] ?? [],
      loses: conflictInfo.loses[OVERWRITE_NAME] ?? [],
    },
    conflicts: conflictInfo.list.slice(0, 2000),
    downloads: archives.map((file) => {
      const meta = readMeta(downloadsDir, file.name);
      const installed = installs[file.name] ?? "";
      const last = uninstalled[file.name] ?? "";
      const installedKey = installed.toLowerCase();
      return {
        ...file,
        title: meta.title,
        version: meta.version,
        installed,
        tool: Boolean(installed) && !modKeys.has(installedKey) && toolKeys.has(installedKey),
        state: installed ? "installed" : last ? "uninstalled" : "downloaded",
        hidden: hidden.has(file.name),
        nexusId: meta.nexusId || tags[installed]?.nexusId || tags[last]?.nexusId || 0,
      };
    }),
    folders: {
      mods: folders(root).mods,
      downloads: folders(root).downloads,
      overwrite: folders(root).overwrite,
      logs: folders(root).logs,
    },
    running: Boolean(running),
    shortcuts: loadShortcuts(installRoot()),
  };
}

function saveAndBuild(mutate: (profile: Profile, mods: ModInfo[], root: string) => void) {
  const root = appRoot();
  const { profile, mods } = loadRootProfile();
  mutate(profile, mods, root);

  // One entry per mod, even when two paths add the same name.
  const seen = new Set<string>();
  profile.mods = profile.mods.filter((entry) => {
    const key = entry.name.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  saveProfile(root, profile);
  return buildState();
}

/** Add a finished install to the profile, the archive map and the tags. */
function finishInstall(
  root: string,
  result: { mod: string; plugins: string[] },
  archivePath: string,
  replaceRow = false,
) {
  const downloads = folders(root).downloads;
  const fromDownloads = dirname(archivePath).toLowerCase() === downloads.toLowerCase();
  const meta = fromDownloads ? readMeta(downloads, basename(archivePath)) : null;

  if (fromDownloads) {
    const installs = loadInstalls(root);
    installs[basename(archivePath)] = result.mod;
    saveInstalls(root, installs);

    // The archive is installed again, so it is no longer "Uninstalled".
    const uninstalled = loadUninstalled(root);
    if (uninstalled[basename(archivePath)]) {
      delete uninstalled[basename(archivePath)];
      saveUninstalled(root, uninstalled);
    }
  }

  if (meta) {
    // The archive version is what the Nexus version tag compares with.
    setTag(root, result.mod, { version: meta.version });
    if (meta.nexusId) {
      setTag(root, result.mod, {
        nexusId: meta.nexusId,
        category: meta.category,
        title: meta.title,
      });
    }
  }

  return saveAndBuild((profile) => {
    // A reinstall keeps the row where it was, with its on or off state. A new
    // mod goes to the bottom, where it wins the load order.
    const at = profile.mods.findIndex((entry) => !entry.separator && entry.name === result.mod);
    if (replaceRow && at >= 0) {
      profile.mods[at] = { ...profile.mods[at], name: result.mod };
    } else {
      if (at >= 0) profile.mods.splice(at, 1);
      profile.mods.push({ name: result.mod, enabled: true });
    }
    const info = modInfo(join(folders(root).mods, result.mod));
    const known = new Set(profile.plugins.map((entry) => entry.name.toLowerCase()));
    for (const plugin of info.plugins) {
      const key = plugin.toLowerCase();
      if (known.has(key)) continue;
      profile.plugins.push({ name: plugin, active: true });
      known.add(key);
    }
  });
}

/** Install one archive into its own mod folder and turn files on. */
function installFromArchive(root: string, path: string, overrideName = "") {
  const downloads = folders(root).downloads;
  const meta = readMeta(downloads, basename(path));
  const installs = loadInstalls(root);
  const fromDownloads = dirname(path).toLowerCase() === downloads.toLowerCase();

  // A second install of the same archive replaces its old folder, not a "(2)".
  let previous = fromDownloads ? installs[basename(path)] ?? "" : "";
  if (previous && !existsSync(join(folders(root).mods, previous))) previous = "";

  const wanted = overrideName.trim() || previous || folderName(meta.title);
  const prepared = prepareArchive(path, folders(root).mods, wanted || undefined);

  // A Script Extender archive keeps the loader beside its Data folder. Only the
  // Script Extender install reads both halves, so it goes through that one.
  if (
    existsSync(join(prepared.root, "f4se_loader.exe")) ||
    existsSync(join(dirname(prepared.root), "f4se_loader.exe"))
  ) {
    try {
      const result = installScriptExtender(path, folders(root).mods);
      return finishInstall(root, { mod: result.mod, plugins: [] }, path, Boolean(previous));
    } finally {
      rmSync(prepared.staging, { recursive: true, force: true });
    }
  }

  // The install window shows the name, the rows and the install options. The
  // staging folder waits until the window asks for the install or cancels it.
  const plan = planFromArchive(prepared.root);
  const remembered = loadRemember(root)[basename(path).toLowerCase()] ?? null;
  return {
    ...buildState(),
    setup: {
      staging: prepared.staging,
      root: prepared.root,
      name: prepared.wanted,
      archive: fromDownloads ? basename(path) : path,
      replace: Boolean(previous),
      entries: plan ? [] : setupEntries(prepared.root),
      fomod: plan,
      // The same archive keeps its last layout and its last options.
      layout: plan ? null : remembered?.layout ?? null,
      fomodPicks: plan ? remembered?.fomod ?? [] : [],
    },
  };
}

type Remembered = {
  layout: {
    top: { path: string; root: boolean }[];
    skip: string[];
    moves: { from: string; to: string; root: boolean }[];
    dirs: { to: string; root: boolean }[];
  };
  fomod: string[];
};

function rememberFile(root: string): string {
  return join(folders(root).data, "install-remember.json");
}

function loadRemember(root: string): Record<string, Remembered> {
  try {
    const file = rememberFile(root);
    if (!existsSync(file)) return {};
    const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, Remembered>;
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

/** Keep the layout and the options of an archive for its next install. */
function saveRemember(root: string, key: string, value: Remembered): void {
  if (!key) return;
  try {
    const all = loadRemember(root);
    all[key.toLowerCase()] = value;
    mkdirSync(folders(root).data, { recursive: true });
    writeFileSync(rememberFile(root), JSON.stringify(all));
  } catch {
    /* A remembered layout is a nicety, never a reason to fail an install. */
  }
}

type InstallSetup = {
  staging: string;
  root: string;
  name: string;
  archive: string;
  replace: boolean;
  entries: SetupNode[];
  fomod: FomodPlan | null;
  layout: Remembered["layout"] | null;
  fomodPicks: string[];
};

/** The install window sends the name, the ticks, the moves and the options. */
function applyInstall(root: string, data: Record<string, unknown>): unknown {
  const modsDir = folders(root).mods;
  // Only a staging folder of this app may be touched.
  const staging = basename(STR(data.staging).trim());
  const stagingPath = join(modsDir, staging);
  if (!staging.startsWith(".staging-") || !existsSync(stagingPath)) {
    throw new Error("That install is no longer waiting. Install the archive again.");
  }
  if (data.cancel) {
    rmSync(stagingPath, { recursive: true, force: true });
    return buildState();
  }

  const typedRoot = STR(data.root).trim();
  const content = typedRoot && isAbsolute(typedRoot) ? typedRoot : join(stagingPath, typedRoot);
  if (!content.toLowerCase().startsWith(stagingPath.toLowerCase()) || !existsSync(content)) {
    throw new Error("That install is no longer waiting. Install the archive again.");
  }

  const wanted = STR(data.name).trim() || "Mod";
  const replace = Boolean(data.replace);
  const archiveName = basename(STR(data.archive).trim());
  const done = (result: { mod: string; files: number; plugins: string[] }) => {
    rmSync(stagingPath, { recursive: true, force: true });
    const archive = STR(data.archive).trim();
    const archivePath =
      archive && isAbsolute(archive) ? archive : join(folders(root).downloads, basename(archive || wanted));
    return finishInstall(root, result, archivePath, replace);
  };

  // An options archive installs the files its picks name.
  if (data.fomod) {
    const picks = Array.isArray(data.picks) ? data.picks.map((one) => String(one)) : [];
    const pairs = filesFor(content, picks);
    if (!pairs.length) throw new Error("Those options pick no files.");
    saveRemember(root, archiveName, {
      layout: { top: [], skip: [], moves: [], dirs: [] },
      fomod: picks,
    });
    return done(installFiles(content, pairs, modsDir, wanted, replace));
  }

  // The window sends the top rows it keeps, the rows it leaves out, the moves
  // and the folders it made.
  const pick = (one: unknown) => (one ?? {}) as Record<string, unknown>;
  const top = (Array.isArray(data.top) ? data.top : []).map((one) => ({
    path: STR(pick(one).path),
    root: Boolean(pick(one).root),
  }));
  const skip = Array.isArray(data.skip) ? data.skip.map((one) => STR(one)) : [];
  const moves = (Array.isArray(data.moves) ? data.moves : []).map((one) => ({
    from: STR(pick(one).from),
    to: STR(pick(one).to),
    root: Boolean(pick(one).root),
  }));
  const dirs = (Array.isArray(data.dirs) ? data.dirs : []).map((one) => ({
    to: STR(pick(one).to),
    root: Boolean(pick(one).root),
  }));
  const plan = planPairs(content, top, skip, moves, dirs);
  if (!plan.files.length && !plan.dirs.length) {
    throw new Error("Tick at least one file or folder.");
  }
  saveRemember(root, archiveName, { layout: { top, skip, moves, dirs }, fomod: [] });
  return done(installFiles(content, plan.files, modsDir, wanted, replace, plan.dirs));
}

type Handler = (payload: Record<string, unknown>) => unknown | Promise<unknown>;

type WindowState = {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  maximized?: boolean;
};

function windowStateFile(root = installRoot()): string {
  return join(root, "data", "window.json");
}

function readWindowState(): WindowState | null {
  try {
    const file = windowStateFile();
    if (!existsSync(file)) return null;
    const saved = JSON.parse(readFileSync(file, "utf8")) as WindowState;
    return saved && typeof saved === "object" ? saved : null;
  } catch {
    return null;
  }
}

function saveWindowState(): void {
  if (!win) return;
  const box = win.isMaximized() ? win.getNormalBounds() : win.getBounds();
  const state: WindowState = {
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    maximized: win.isMaximized(),
  };
  try {
    mkdirSync(join(installRoot(), "data"), { recursive: true });
    writeFileSync(windowStateFile(), JSON.stringify(state));
  } catch {
    /* A window place is a nicety. Never stop the app for it. */
  }
}

/** Use the saved place only when a screen still shows it, and keep it on the screen. */
function startBounds(): { place: Partial<Electron.Rectangle>; maximized: boolean } {
  const area = screen.getPrimaryDisplay().workArea;
  const saved = readWindowState();
  if (!saved) return { place: { width: 1280, height: 860 }, maximized: false };

  const width = Math.min(Math.max(Number(saved.width) || 1280, 980), area.width);
  const height = Math.min(Math.max(Number(saved.height) || 860, 620), area.height);
  const x = Number(saved.x);
  const y = Number(saved.y);
  const visible =
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    screen.getAllDisplays().some((display) => {
      const work = display.workArea;
      return (
        x + 120 <= work.x + work.width &&
        x + width - 120 >= work.x &&
        y + 40 <= work.y + work.height &&
        y + 40 >= work.y
      );
    });

  const place = visible
    ? { x: Math.round(x), y: Math.round(y), width, height }
    : {
        x: Math.round(area.x + (area.width - width) / 2),
        y: Math.round(area.y + (area.height - height) / 2),
        width,
        height,
      };
  return { place, maximized: Boolean(saved.maximized) };
}

/** The Recycle Bin keeps a wrong delete for Windows to put back. */
async function moveToRecycleBin(target: string): Promise<void> {
  try {
    await shell.trashItem(target);
  } catch {
    throw new Error("Windows could not move it to the Recycle Bin. Nothing was deleted.");
  }
}

function handle(channel: string, fn: Handler): void {
  ipcMain.handle(channel, async (_event, payload: Record<string, unknown> | undefined) => {
    try {
      return { ok: true, data: await fn(payload ?? {}) };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  });
}

function findProfileMod(profile: Profile, name: string): number {
  return profile.mods.findIndex((entry) => entry.name === name);
}

const STR = (value: unknown): string => String(value ?? "");

/** The zoom factor for a UI scale setting. */
function zoomFactor(scale: number): number {
  const value = Number.isFinite(scale) ? scale : 100;
  return Math.min(140, Math.max(85, Math.round(value))) / 100;
}

function registerHandlers(): void {
  // An MCP write changes the profile, the mods or the Downloads map behind the window.
  const notifyMcpChange = () => {
    invalidateModScan();
    win?.webContents.send("state:changed", {});
  };
  handle("assistant:status", () => assistantStatus(installRoot()));
  handle("assistant:toggle", async (data) => {
    const root = installRoot();
    if (data.enabled) {
      if (mcpAccess(root) === "off") mcpAccess(root, "read");
      await startMcpServer(root, app.getVersion(), notifyMcpChange);
    } else {
      mcpAccess(root, "off");
      stopMcpServer();
    }
    return assistantStatus(root);
  });
  handle("assistant:access", async (data) => {
    const root = installRoot();
    const mode = STR(data.mode);
    if (!["read", "trusted", "priority"].includes(mode)) throw Error("Pick A Client Access Mode.");
    mcpAccess(root, mode);
    await startMcpServer(root, app.getVersion(), notifyMcpChange);
    return assistantStatus(root);
  });
  handle("assistant:connect", (data) => {
    const root = installRoot();
    const client = STR(data.client) as AssistantClient;
    if (client !== "freebuff" && client !== "codex") throw Error("Unknown Client.");
    if (!assistantStatus(root).running) throw Error("Turn On The MCP Server First.");
    connectClient(client, MCP_URL);
    return assistantStatus(root);
  });
  handle("assistant:disconnect", (data) => {
    const root = installRoot();
    const client = STR(data.client) as AssistantClient;
    if (client !== "freebuff" && client !== "codex") throw Error("Unknown Client.");
    disconnectClient(client);
    dropMcpClientSessions(client);
    return assistantStatus(root);
  });
  // The refresh button reads every mod folder again, so it is never stale.
  handle("state", () => buildState(true));

  handle("downloads:jobs", () => jobsSnapshot());

  handle("downloads:dismiss", (data) => {
    const id = STR(data.id);
    const job = downloadJobs.get(id);
    if (job && job.status === "error") {
      downloadJobs.delete(id);
      emitJobs(true);
    }
    return { ok: true };
  });

  handle("settings", (data) => {
    const root = installRoot();
    const current = loadSettings(root);
    if (data.gameDir !== undefined) {
      if (!current.gameId) throw new Error("Pick A Game First.");
      const game = gameById(current.gameId);
      const typed = STR(data.gameDir).trim();
      const folderError = gameFolderError(typed);
      if (folderError) throw new Error(folderError);
      const layout = typed
        ? layoutFor(game, typed)
        : {
            gameDir: "",
            dataDir: "",
            pluginsTxtDir: current.pluginsTxtDir,
            myGamesDir: current.myGamesDir,
            source: "",
          };
      saveGameLayout(root, current.gameId, layout);
    }
    if (data.fomodAutoPick !== undefined) {
      saveSettings(root, { fomodAutoPick: Boolean(data.fomodAutoPick) });
    }
    return buildState();
  });

  const setupDraftSettings = (draft: SetupDraft): Settings => {
    const base = loadSettings(installRoot());
    const game = gameById(draft.gameId || "fallout4");
    const layout = layoutFor(game, draft.gameDir);
    return {
      ...base,
      gameId: draft.gameId,
      gameDir: draft.gameDir,
      dataDir: draft.dataDir,
      pluginsTxtDir: draft.pluginsTxtDir || layout.pluginsTxtDir,
      myGamesDir: draft.myGamesDir || layout.myGamesDir,
      theme: draft.theme,
      themePreset: draft.gameId ? game.theme : base.themePreset,
    };
  };

  const ensureDraft = (): SetupDraft => {
    if (setupDraft) return setupDraft;
    const current = loadSettings(installRoot());
    setupDraft = {
      gameId: current.setupDone ? current.gameId : "",
      gameDir: current.setupDone ? current.gameDir : "",
      dataDir: current.setupDone ? current.dataDir : "",
      pluginsTxtDir: current.setupDone ? current.pluginsTxtDir : "",
      myGamesDir: current.setupDone ? current.myGamesDir : "",
      theme: current.theme === "dark" ? "dark" : "light",
    };
    if (setupMode === "first") setupDraft = pickDefaultGame(setupDraft);
    return setupDraft;
  };

  // The moon and sun button keeps its choice in the settings file.
  handle("theme", (data) => {
    const theme = STR(data.theme) === "dark" ? "dark" : "light";
    saveSettings(appRoot(), { theme });
    return { theme };
  });

  // A colour pick in the Custom editor sends one colour, so the rest of the palette stays.
  const mergePalette = (base: Palette, patch: unknown): Palette => {
    const picked = patch && typeof patch === "object" ? (patch as Partial<Palette>) : {};
    const merged: Palette = { ...base };
    for (const key of Object.keys(merged) as (keyof Palette)[]) {
      if (typeof picked[key] === "string") merged[key] = picked[key] as string;
    }
    return merged;
  };

  // The Appearance page keeps the UI scale, the row scale and the theme preset.
  handle("look", (data) => {
    const root = appRoot();
    const current = loadSettings(root);
    const next = saveSettings(
      root,
      data.reset
        ? {
            scale: 100,
            rowSize: "normal",
            themePreset: themeForGame(current.gameId),
          }
        : data.customReset
          ? {
              customLight: { ...THEME_PALETTES[themeForGame(current.gameId)].light },
              customDark: { ...THEME_PALETTES[themeForGame(current.gameId)].dark },
            }
          : {
              scale: data.scale === undefined ? current.scale : Number(data.scale),
              rowSize: data.rowSize === undefined ? current.rowSize : STR(data.rowSize),
              themePreset: data.themePreset === undefined ? current.themePreset : STR(data.themePreset),
              customLight:
                data.customLight === undefined
                  ? current.customLight
                  : mergePalette(current.customLight, data.customLight),
              customDark:
                data.customDark === undefined
                  ? current.customDark
                  : mergePalette(current.customDark, data.customDark),
            },
    );
    win?.webContents.setZoomFactor(zoomFactor(next.scale));
    return buildState();
  });

  // First start and New Game: choose a game and check its folder before it is used.
  const setupPayload = () => {
    const draft = ensureDraft();
    const settings = setupDraftSettings(draft);
    const game = gameById(draft.gameId || "fallout4");
    const checks = checkSettings(settings);
    const taken = new Set(configuredGames(installRoot()).map((one) => one.id));
    const available = setupMode === "add" ? GAMES.filter((one) => !taken.has(one.id)) : GAMES;
    return {
      settings: {
        gameId: draft.gameId,
        theme: draft.theme,
        themePreset: settings.themePreset,
        customLight: settings.customLight,
        customDark: settings.customDark,
        adding: setupMode === "add",
      },
      games: available.map((one) => ({
        id: one.id,
        name: one.name,
        theme: one.theme,
        found: Boolean(draft.gameId === one.id ? draft.gameDir : detectGame(one.id).gameDir),
      })),
      game: {
        id: game.id,
        name: game.name,
        theme: game.theme,
        exe: game.exe,
        mainPlugin: game.mainPlugin,
      },
      folder: {
        gameDir: draft.gameDir,
        dataDir: draft.dataDir,
        pluginsTxtDir: draft.pluginsTxtDir,
      },
      checks,
      ready: Boolean(draft.gameId) && checks.ok,
    };
  };

  handle("setup:state", () => setupPayload());

  handle("setup:pick", (data) => {
    const draft = ensureDraft();
    const gameId = STR(data.gameId).trim().toLowerCase();
    if (!isGameId(gameId)) throw new Error("Pick a game first.");
    if (setupMode === "add" && configuredGames(installRoot()).some((one) => one.id === gameId)) {
      throw new Error("This Game Is Already Added.");
    }
    const game = gameById(gameId);
    const found = detectGame(game.id);
    setupDraft = {
      ...draft,
      gameId: game.id,
      gameDir: found.gameDir,
      dataDir: found.dataDir,
      pluginsTxtDir: found.pluginsTxtDir,
      myGamesDir: found.myGamesDir,
      theme:
        data.theme === undefined
          ? draft.theme
          : STR(data.theme) === "dark"
            ? "dark"
            : "light",
    };
    return setupPayload();
  });

  handle("setup:mode", (data) => {
    const draft = ensureDraft();
    draft.theme = STR(data.mode) === "dark" ? "dark" : "light";
    return setupPayload();
  });

  handle("setup:folder", (data) => {
    const draft = ensureDraft();
    if (!draft.gameId) throw new Error("Pick a game first.");
    const game = gameById(draft.gameId);
    const picked = STR(data.gameDir).trim();
    if (!picked) throw new Error("Pick the game folder first.");
    if (!existsSync(picked)) throw new Error("That folder is not there.");
    const folderError = gameFolderError(picked);
    if (folderError) throw new Error(folderError);
    const layout = layoutFor(game, picked);
    setupDraft = {
      ...draft,
      gameDir: layout.gameDir,
      dataDir: layout.dataDir,
      pluginsTxtDir: layout.pluginsTxtDir,
      myGamesDir: layout.myGamesDir,
    };
    return setupPayload();
  });

  handle("setup:finish", () => {
    const draft = setupDraft;
    if (!draft || !draft.gameId) throw new Error("Pick a game first.");
    if (hasActiveDownloads()) throw new Error("Wait For Downloads To Finish.");
    const game = gameById(draft.gameId);
    if (setupMode === "add" && configuredGames(installRoot()).some((one) => one.id === game.id)) {
      throw new Error("This Game Is Already Added.");
    }
    const folderError = gameFolderError(draft.gameDir);
    if (folderError) throw new Error(folderError);
    const checks = checkSettings(setupDraftSettings(draft));
    if (!checks.ok) throw new Error(checks.game.ok ? checks.data.message : checks.game.message);
    const root = installRoot();
    saveGameLayout(root, game.id, {
      gameDir: draft.gameDir,
      dataDir: draft.dataDir,
      pluginsTxtDir: draft.pluginsTxtDir,
      myGamesDir: draft.myGamesDir,
    });
    if (setupMode === "first") {
      saveSettings(root, { theme: draft.theme, themePreset: game.theme });
    }
    activateGame(root, game.id);
    setWorkspace(gameWorkspace(game.id, root));
    ensureFolders();
    cleanStaging(appRoot());
    cleanDownloadParts(appRoot());
    invalidateModScan();
    setupDraft = null;
    if (setupWin && !setupWin.isDestroyed()) {
      const closing = setupWin;
      setupWin = null;
      if (!win) {
        openSplash();
        createWindow();
      } else {
        win.webContents.send("state:changed", {});
      }
      closing.close();
    } else if (!win) {
      openSplash();
      createWindow();
    }
    return { ok: true };
  });

  handle("setup:close", () => {
    setupDraft = null;
    setTimeout(() => setupWin?.close(), 60);
    return { ok: true };
  });

  const switchGame = (gameId: string) => {
    if (running) throw new Error("Close The Running Game First.");
    if (hasActiveDownloads()) throw new Error("Wait For Downloads To Finish.");
    if (!isGameId(gameId)) throw new Error("Pick A Game First.");
    const root = installRoot();
    if (!configuredGames(root).some((one) => one.id === gameId)) {
      throw new Error("Set Up This Game First.");
    }
    const current = loadSettings(root);
    if (current.gameId === gameId) return buildState();
    activateGame(root, gameId);
    setWorkspace(gameWorkspace(gameId, root));
    ensureFolders();
    cleanStaging(appRoot());
    cleanDownloadParts(appRoot());
    invalidateModScan();
    return buildState();
  };

  handle("games:switch", (data) => switchGame(STR(data.gameId).trim().toLowerCase()));

  handle("setup:open", () => {
    openSetup("add");
    return { ok: true };
  });

  handle("nexus:check", async (data) => {
    const root = appRoot();
    const key = STR(data.key).trim() || loadSettings(root).nexusApiKey;
    if (!key) throw new Error("Paste your Nexus Mods API key first.");

    let response: Response;
    try {
      response = await net.fetch("https://api.nexusmods.com/v1/users/validate.json", {
        headers: { apikey: key, Accept: "application/json" },
      });
    } catch {
      throw new Error("Cannot reach Nexus Mods. Check your connection.");
    }
    if (response.status === 401) throw new Error("Nexus Mods does not accept this key.");
    if (!response.ok) throw new Error(`Nexus Mods answered ${response.status}.`);

    const body = (await response.json()) as { name?: string; is_premium?: boolean };
    saveSettings(root, { nexusApiKey: key });
    return {
      name: body.name ?? "your account",
      premium: Boolean(body.is_premium),
      state: buildState(),
    };
  });

  handle("nexus:keyPage", () => {
    openNexusKey();
    return { ok: true };
  });

  handle("app:openUrl", (data) => {
    const url = STR(data.url);
    if (!/^https:\/\/(www\.)?nexusmods\.com\//i.test(url)) throw new Error("That link is not allowed.");
    void shell.openExternal(url);
    return { ok: true };
  });

  handle("mods:install", (data) => {
    const root = appRoot();
    const typed = STR(data.path).trim();
    if (!typed) throw new Error("Pick an archive first.");
    const path = isAbsolute(typed) ? typed : join(folders(root).downloads, typed);
    const state = installFromArchive(root, path, STR(data.name).trim()) as ReturnType<
      typeof buildState
    > & { setup?: InstallSetup };
    // A dev probe adds every file at once, with no window.
    if (!data.auto || !state.setup) return state;
    const setup = state.setup;
    return applyInstall(root, {
      staging: setup.staging,
      root: setup.root,
      name: setup.name,
      archive: setup.archive,
      replace: setup.replace,
      fomod: Boolean(setup.fomod),
      picks: setup.fomod
        ? setup.fomod.steps.flatMap((step) =>
            step.groups.flatMap((group) =>
              group.options.filter((option) => option.selected).map((option) => option.id),
            ),
          )
        : [],
      top: setup.entries.map((entry) => ({ path: entry.path, root: false })),
      skip: [],
      moves: [],
      dirs: [],
    });
  });

  handle("mods:installApply", (data) => applyInstall(appRoot(), data));

  // The open arrow of the install window asks for the rows inside a folder.
  handle("mods:installList", (data) => {
    const root = appRoot();
    const staging = basename(STR(data.staging).trim());
    const stagingPath = join(folders(root).mods, staging);
    if (!staging.startsWith(".staging-") || !existsSync(stagingPath)) {
      throw new Error("That install is no longer waiting. Install the archive again.");
    }
    const typedRoot = STR(data.root).trim();
    const content = typedRoot && isAbsolute(typedRoot) ? typedRoot : join(stagingPath, typedRoot);
    if (!content.toLowerCase().startsWith(stagingPath.toLowerCase()) || !existsSync(content)) {
      throw new Error("That install is no longer waiting. Install the archive again.");
    }
    return { nodes: setupChildren(content, STR(data.path)) };
  });

  handle("mods:updatesOff", async (data) => {
    const root = appRoot();
    const name = STR(data.name).trim();
    if (!name) throw new Error("Pick a mod first.");
    const off = Boolean(data.off);
    setTag(root, name, off ? { noUpdate: true } : { noUpdate: false });
    if (!off) {
      // Turning the check back on asks Nexus straight away, so the tag gets its colour.
      await resolveVersions(
        root,
        loadSettings(root).nexusApiKey,
        gameById(loadSettings(root).gameId || "fallout4").nexus,
        { force: true, names: [name] },
      );
    }
    return buildState();
  });

  // The double click on a mod shows its winning, losing and safe files.
  handle("mods:conflicts", (data) => {
    const root = appRoot();
    const { profile, mods } = loadRootProfile();
    const name = STR(data.name).trim();
    if (!name) throw new Error("Pick A Mod First.");

    const overwriteDir = folders(root).overwrite;
    const overwriteFiles = folderFiles(overwriteDir);
    const overwriteMod: ModInfo = {
      name: OVERWRITE_NAME,
      path: overwriteDir,
      files: overwriteFiles,
      plugins: [],
      usesDataFolder: false,
      rootFiles: [],
    };
    const enabledEntries = profile.mods.filter((entry) => !entry.separator && entry.enabled);
    // Top to bottom: the bottom mod is last in the list and wins a shared file.
    const enabledMods = enabledEntries
      .map((entry) => mods.find((mod) => mod.name === entry.name))
      .filter((mod): mod is ModInfo => Boolean(mod));

    if (name === OVERWRITE_NAME) {
      if (!overwriteFiles.length) {
        return { name: OVERWRITE_NAME, enabled: true, wins: [], loses: [], only: [], total: 0 };
      }
      return modConflicts(overwriteMod, [...enabledMods, overwriteMod], true);
    }

    const target = mods.find((mod) => mod.name === name);
    if (!target) throw new Error("This Mod Is Not On Disk.");
    // The overwrite folder sits on top of every mod, so it joins the list when it has files.
    const list = overwriteFiles.length ? [...enabledMods, overwriteMod] : enabledMods;
    const on = enabledEntries.some((entry) => entry.name === name);
    return modConflicts(target, list, on);
  });

  handle("mods:reinstall", (data) => {
    const root = appRoot();
    const name = STR(data.name).trim();
    const installs = loadInstalls(root);
    const file = Object.keys(installs).find((one) => installs[one] === name) ?? "";
    if (!file) throw new Error("The archive for this mod is gone. Put it in Downloads again.");
    const path = join(folders(root).downloads, file);
    if (!existsSync(path)) throw new Error("The archive for this mod is gone. Put it in Downloads again.");
    return installFromArchive(root, path, name);
  });

  handle("downloads:reinstall", (data) => {
    const root = appRoot();
    const file = basename(STR(data.name).trim());
    const path = join(folders(root).downloads, file);
    if (!file || !existsSync(path)) throw new Error("That archive is gone.");
    return installFromArchive(root, path);
  });

  handle("shortcuts:add", async () => {
    const root = installRoot();
    const options: Electron.OpenDialogOptions = {
      title: "Create Shortcut",
      defaultPath: root,
      properties: ["openFile"],
      filters: [{ name: "Programs", extensions: ["exe"] }],
    };
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (picked.canceled || !picked.filePaths.length) return buildState();
    const file = picked.filePaths[0];
    const list = loadShortcuts(root);
    if (!list.some((one) => one.path.toLowerCase() === file.toLowerCase())) {
      let icon = "";
      try {
        icon = (await app.getFileIcon(file, { size: "normal" })).toDataURL();
      } catch {
        /* No icon: the title bar shows its own mark. */
      }
      list.push({ path: file, name: basename(file, extname(file)), icon });
      saveShortcuts(root, list);
    }
    return buildState();
  });

  handle("shortcuts:remove", (data) => {
    const root = installRoot();
    const path = STR(data.path).toLowerCase();
    saveShortcuts(
      root,
      loadShortcuts(root).filter((one) => one.path.toLowerCase() !== path),
    );
    return buildState();
  });

  handle("shortcuts:run", (data) => {
    const path = STR(data.path);
    if (!path || !existsSync(path)) throw new Error("That shortcut file is gone.");
    try {
      spawn(path, [], { cwd: dirname(path), detached: true, stdio: "ignore" }).unref();
    } catch {
      throw new Error("The shortcut did not start.");
    }
    return { ok: true };
  });

  handle("downloads:add", async (data) => {
    const root = appRoot();
    const downloads = folders(root).downloads;
    mkdirSync(downloads, { recursive: true });
    const list = Array.isArray(data.paths) ? data.paths.map(STR) : data.path ? [STR(data.path)] : [];
    for (const typed of list) {
      const source = typed.trim();
      if (!source || !existsSync(source) || !/\.(zip|7z|rar)$/i.test(source)) continue;
      const wanted = basename(source);
      const same = join(downloads, wanted);
      if (same.toLowerCase() === source.toLowerCase()) continue;
      let dest = same;
      if (existsSync(dest)) {
        const ext = extname(wanted);
        const base = basename(wanted, ext);
        let index = 2;
        while (existsSync(dest)) dest = join(downloads, `${base} (${index++})${ext}`);
      }
      try {
        await copyFile(source, dest);
      } catch {
        throw new Error(`Could Not Copy ${wanted}.`);
      }
    }
    return buildState();
  });

  handle("downloads:hidden", (data) => {
    const root = appRoot();
    const name = basename(STR(data.name).trim());
    if (!name || name.startsWith(".")) throw new Error("There is no file to hide.");
    const hidden = loadHidden(root);
    if (data.hidden) hidden.add(name);
    else hidden.delete(name);
    saveHidden(root, hidden);
    return buildState();
  });

  handle("downloads:markInstalled", (data) => {
    const root = appRoot();
    const name = basename(STR(data.name).trim());
    if (!name || name.startsWith(".") || !existsSync(join(folders(root).downloads, name)))
      throw new Error("That archive is gone.");
    const wanted = STR(data.target).trim().toLowerCase();
    const modNames = scanMods(folders(root).mods).map((mod) => mod.name);
    const toolNames = [...new Set([...listTools(root), ...listTools(installRoot())])];
    const target = [...modNames, ...toolNames].find((one) => one.toLowerCase() === wanted);
    if (!target) throw new Error("Pick An Installed Mod Or Tool.");
    const installs = loadInstalls(root);
    installs[name] = target;
    saveInstalls(root, installs);
    const uninstalled = loadUninstalled(root);
    if (uninstalled[name]) {
      delete uninstalled[name];
      saveUninstalled(root, uninstalled);
    }
    return buildState();
  });

  handle("downloads:delete", async (data) => {
    const root = appRoot();
    const downloads = folders(root).downloads;
    const name = basename(STR(data.name).trim());
    if (!name || name.startsWith(".")) throw new Error("There is no file to delete.");

    const archive = join(downloads, name);
    if (existsSync(archive)) await moveToRecycleBin(archive);
    const meta = join(downloads, ".meta", `${name}.json`);
    if (existsSync(meta)) rmSync(meta, { force: true });

    const installs = loadInstalls(root);
    if (installs[name]) {
      delete installs[name];
      saveInstalls(root, installs);
    }
    const uninstalled = loadUninstalled(root);
    if (uninstalled[name]) {
      delete uninstalled[name];
      saveUninstalled(root, uninstalled);
    }
    const hidden = loadHidden(root);
    if (hidden.delete(name)) saveHidden(root, hidden);
    return buildState();
  });

  handle("tags:refresh", async () => {
    const root = appRoot();
    backfillTags(root);
    const settings = loadSettings(root);
    const domain = gameById(settings.gameId || "fallout4").nexus;
    const key = settings.nexusApiKey;
    await resolveTags(root, key, domain);
    await resolveVersions(root, key, domain, { force: true });
    return buildState();
  });

  handle("mods:toggle", (data) => {
    const name = STR(data.name);
    const enabled = Boolean(data.enabled);
    return saveAndBuild((profile, mods) => {
      const index = findProfileMod(profile, name);
      // A separator is a label. It has no on and off state.
      if (index >= 0 && profile.mods[index].separator) return;
      if (index < 0) profile.mods.unshift({ name, enabled } as ModEntry);
      else profile.mods[index] = { name, enabled };
      const mod = mods.find((entry) => entry.name === name);
      const own = new Set((mod?.plugins ?? []).map((plugin) => plugin.toLowerCase()));
      profile.plugins = profile.plugins.map((plugin) =>
        own.has(plugin.name.toLowerCase()) ? { ...plugin, active: enabled } : plugin,
      );
    });
  });

  handle("mods:move", (data) => {
    const name = STR(data.name);
    const delta = Number(data.delta ?? 0);
    return saveAndBuild((profile) => {
      const index = findProfileMod(profile, name);
      const next = index + delta;
      if (index < 0 || next < 0 || next >= profile.mods.length) return;
      const [entry] = profile.mods.splice(index, 1);
      profile.mods.splice(next, 0, entry);
    });
  });

  handle("mods:rename", (data) => {
    const root = appRoot();
    const name = STR(data.name).trim();
    const next = STR(data.newName).replace(/[\\/:*?"<>|]/g, "-").trim();
    if (!name) throw new Error("Pick a mod first.");
    if (!next) throw new Error("Type a name first.");
    if (next === name) return buildState();

    const modsDir = folders(root).mods;
    const from = join(modsDir, name);
    const to = join(modsDir, next);
    if (!existsSync(from)) throw new Error("That mod folder is gone.");
    if (existsSync(to)) throw new Error("A mod with that name is already there.");
    renameSync(from, to);
    invalidateModScan();

    // The row keeps its place in the load order priority.
    const active = activeProfile(root);
    if (active) {
      const profile = loadProfile(root, active);
      const entry = profile.mods.find((one) => one.name === name);
      if (entry) {
        entry.name = next;
        saveProfile(root, profile);
      }
    }

    const tags = loadTags(root);
    if (tags[name]) {
      tags[next] = tags[name];
      delete tags[name];
      saveTags(root, tags);
    }

    const installs = loadInstalls(root);
    let changed = false;
    for (const file of Object.keys(installs)) {
      if (installs[file] !== name) continue;
      installs[file] = next;
      changed = true;
    }
    if (changed) saveInstalls(root, installs);

    return buildState();
  });

  handle("mods:delete", async (data) => {
    const root = appRoot();
    const name = STR(data.name);
    const path = join(folders(root).mods, name);
    // The folder can be gone already. The profile row still goes.
    if (name && existsSync(path)) await moveToRecycleBin(path);
    invalidateModScan();

    // The archive stays in Downloads and reads "Uninstalled" from now on.
    const installs = loadInstalls(root);
    const uninstalled = loadUninstalled(root);
    let changed = false;
    for (const [file, mod] of Object.entries(installs)) {
      if (mod !== name) continue;
      delete installs[file];
      uninstalled[file] = mod;
      changed = true;
    }
    if (changed) {
      saveInstalls(root, installs);
      saveUninstalled(root, uninstalled);
    }

    return saveAndBuild((profile) => {
      profile.mods = profile.mods.filter((entry) => entry.name !== name);
    });
  });

  /** Make a separator, or change the name and colour of one. */
  handle("mods:separator", (data) => {
    const original = STR(data.original).trim();
    const name = STR(data.name)
      .replace(/[|\r\n]/g, "-")
      .trim()
      .slice(0, 80);
    const color = /^#[0-9a-f]{6}$/i.test(STR(data.color)) ? STR(data.color) : "#3b5f7a";
    const before = STR(data.before);
    if (!name) throw new Error("Type a name first.");

    return saveAndBuild((profile) => {
      const existing = original
        ? profile.mods.find((entry) => entry.separator && entry.name === original)
        : undefined;
      if (existing) {
        existing.name = name;
        existing.color = color;
        return;
      }
      const taken = profile.mods.some((entry) => entry.name.toLowerCase() === name.toLowerCase());
      if (taken) throw new Error("That name is already in the list.");
      const entry: ModEntry = { name, enabled: false, separator: true, color };
      const at = before ? profile.mods.findIndex((one) => one.name === before) : -1;
      if (at >= 0) profile.mods.splice(at, 0, entry);
      else profile.mods.push(entry);
    });
  });

  /** Close a separator to hide the mods under it, or open it again. */
  handle("mods:separatorCollapse", (data) => {
    const name = STR(data.name);
    const collapsed = Boolean(data.collapsed);
    return saveAndBuild((profile) => {
      const entry = profile.mods.find((one) => one.separator && one.name === name);
      if (entry) entry.collapsed = collapsed;
    });
  });

  handle("mods:separatorDelete", (data) => {
    const name = STR(data.name);
    return saveAndBuild((profile) => {
      profile.mods = profile.mods.filter((entry) => !(entry.separator && entry.name === name));
    });
  });

  /** Empty the overwrite folder. Its files go to the Recycle Bin. */
  handle("overwrite:clear", async () => {
    const root = appRoot();
    const dir = folders(root).overwrite;
    if (!existsSync(dir)) return buildState();
    if (readdirSync(dir).length) {
      await moveToRecycleBin(dir);
      mkdirSync(dir, { recursive: true });
    }
    return buildState();
  });

  handle("mods:orders", (data) => {
    const names = Array.isArray(data.mods) ? data.mods.map(STR) : [];
    return saveAndBuild((profile) => {
      const known = profile.mods.filter((entry) => names.includes(entry.name));
      const rest = profile.mods.filter((entry) => !names.includes(entry.name));
      const ordered = names
        .map((name) => known.find((entry) => entry.name === name))
        .filter((entry): entry is ModEntry => Boolean(entry));
      profile.mods = [...ordered, ...rest];
    });
  });

  handle("plugins:toggle", (data) => {
    const name = STR(data.name);
    const active = Boolean(data.active);
    return saveAndBuild((profile, mods) => {
      const owned = pluginOwners(mods);
      if (!owned.has(name.toLowerCase())) {
        throw new Error("Game files always stay on. You cannot turn them off.");
      }
      const index = profile.plugins.findIndex((entry) => entry.name === name);
      if (index >= 0) profile.plugins[index] = { name: profile.plugins[index].name, active };
    });
  });

  handle("plugins:move", (data) => {
    const name = STR(data.name);
    const delta = Number(data.delta ?? 0);
    return saveAndBuild((profile, mods, root) => {
      const game = gameById(loadSettings(root).gameId || "fallout4");
      const index = profile.plugins.findIndex((entry) => entry.name === name);
      const next = index + delta;
      if (index < 0 || next < 0 || next >= profile.plugins.length) return;
      if (isOfficial(name, game) || isOfficial(profile.plugins[next].name, game)) {
        if (isOfficial(name, game) !== isOfficial(profile.plugins[next].name, game)) return;
      }
      const [entry] = profile.plugins.splice(index, 1);
      profile.plugins.splice(next, 0, entry);
    });
  });

  handle("plugins:orders", (data) => {
    const names = Array.isArray(data.plugins) ? data.plugins.map(STR) : [];
    return saveAndBuild((profile, mods) => {
      const byName = new Map(profile.plugins.map((entry) => [entry.name, entry]));
      const owned = pluginOwners(mods);
      const isGame = (name: string) => !owned.has(name.toLowerCase());
      const movable = names
        .map((name) => byName.get(name))
        .filter((entry): entry is OrderEntry => Boolean(entry) && !isGame(entry.name));
      const queue = [...movable];
      profile.plugins = profile.plugins.map((entry) =>
        isGame(entry.name) ? entry : queue.shift() ?? entry,
      );
    });
  });

  handle("plugins:loot", async () => {
    const root = appRoot();
    const { profile, mods, settings, scan } = loadRootProfile();
    const activeGame = gameById(settings.gameId || "fallout4");
    const before = profile.plugins.map((entry) => entry.name).join("\n");

    let order: OrderEntry[] | null = null;
    let note = "";
    try {
      const result = await sortWithRules(root, profile.plugins, activeGame);
      order = result.order;
      note = result.note;
    } catch (error) {
      note = (error as Error).message;
    }

    // No masterlist: keep the order valid by putting the masters first.
    if (!order) {
      const { files } = pluginFiles(settings, mods, scan, activeGame);
      const game = profile.plugins.filter((entry) => isOfficial(entry.name, activeGame));
      const rest = profile.plugins.filter((entry) => !isOfficial(entry.name, activeGame));
      order = [...sortByMasters(game, files), ...sortByMasters(rest, files)];
      note = `${note} The Built-In Sort Ran Instead.`.trim();
    }

    profile.plugins = order;
    if (order.map((entry) => entry.name).join("\n") !== before) saveProfile(root, profile);
    return { ...buildState(), sortLog: note };
  });

  handle("profile:activate", (data) => {
    const root = appRoot();
    setActiveProfile(root, STR(data.name));
    return buildState();
  });

  handle("profile:create", (data) => {
    const root = appRoot();
    const { profile } = loadRootProfile();
    const created = createProfile(root, STR(data.name), profile);
    setActiveProfile(root, created.name);
    return buildState();
  });

  handle("profile:delete", (data) => {
    const root = appRoot();
    deleteProfile(root, STR(data.name));
    return buildState();
  });

  handle("launch", async () => {
    const root = appRoot();
    let { profile, mods, settings } = loadRootProfile();
    const checks = checkSettings(settings);
    if (!checks.ok) throw new Error(checks.game.ok ? checks.data.message : checks.game.message);
    if (running) throw new Error("The game is already running.");

    // The game starts through the Script Extender. Get it when it is missing.
    const f4se = await ensureScriptExtender({
      root,
      settings,
      mods,
      apiKey: settings.nexusApiKey,
      gameId: settings.gameId,
      onStatus: (text) => win?.webContents.send("launch:status", { text }),
    });

    if (f4se.installed) {
      if (f4se.archive) {
        const installs = loadInstalls(root);
        installs[f4se.archive] = f4se.installed;
        saveInstalls(root, installs);
        const meta = readMeta(folders(root).downloads, basename(f4se.archive));
        if (meta.nexusId) setTag(root, f4se.installed, { nexusId: meta.nexusId });
      }
      saveAndBuild((current) => {
        current.mods = current.mods.filter((entry) => entry.name !== f4se.installed);
        current.mods.push({ name: f4se.installed, enabled: true });
      });
      ({ profile, mods } = loadRootProfile());
    }

    const enabledMods = profile.mods
      .filter((entry) => entry.enabled)
      .map((entry) => mods.find((mod) => mod.name === entry.name))
      .filter((mod): mod is ModInfo => Boolean(mod));

    // Files that belong beside the game program go in for this run and come out again.
    const rootCopies = placeRootFiles(enabledMods, settings.gameDir);

    const { child, result } = startVfs({
      root,
      settings,
      plugins: profile.plugins,
      enabledMods,
      game: gameById(settings.gameId || "fallout4"),
      executable: f4se.loader,
    });
    running = { pid: result.pid };
    // The loader files leave the game folder when the game stops.
    child.on("exit", (code) => {
      running = null;
      clearLoader([...f4se.added, ...rootCopies]);
      win?.webContents.send("launch:ended", { code });
    });
    child.on("error", () => {
      running = null;
      clearLoader([...f4se.added, ...rootCopies]);
      win?.webContents.send("launch:ended", { code: -1 });
    });
    return {
      ...result,
      mods: enabledMods.length,
      scriptExtender: f4se.installed || f4se.version || "ready",
    };
  });

  handle("launch:stop", () => {
    if (!running) return { ok: true, stopped: false };
    try {
      spawn("taskkill", ["/PID", String(running.pid), "/T", "/F"], { windowsHide: true });
    } catch {
      /* ignore */
    }
    running = null;
    return { ok: true, stopped: true };
  });

  handle("modules:reveal", (data) => {
    const root = appRoot();
    const which = STR(data.which);
    const paths: Record<string, string> = {
      mods: folders(root).mods,
      downloads: folders(root).downloads,
      overwrite: folders(root).overwrite,
      logs: folders(root).logs,
      game: loadSettings(root).gameDir || root,
    };
    void shell.openPath(paths[which] ?? root);
    return { ok: true };
  });

  handle("paths:show", (data) => {
    const root = appRoot();
    const kind = STR(data.kind) === "mods" ? "mods" : "downloads";
    const base = kind === "mods" ? folders(root).mods : folders(root).downloads;
    const target = join(base, basename(STR(data.name)));
    if (existsSync(target)) shell.showItemInFolder(target);
    else void shell.openPath(base);
    return { ok: true };
  });

  handle("dialog:pickFolder", async (data) => {
    const current = STR(data.current);
    const options: Electron.OpenDialogOptions = {
      title: STR(data.title) || "Pick a folder",
      properties: ["openDirectory", "createDirectory"],
      defaultPath: current && existsSync(current) ? current : undefined,
    };
    const parent = win ?? setupWin;
    const result = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options);
    return result.canceled ? "" : (result.filePaths[0] ?? "");
  });

  handle("dialog:pickArchive", async () => {
    const result = await dialog.showOpenDialog(win ?? undefined!, {
      title: "Pick a mod archive",
      properties: ["openFile", "multiSelections"],
      defaultPath: folders(appRoot()).downloads,
      filters: [{ name: "Mod archives", extensions: ["zip", "7z", "rar"] }],
    });
    return result.canceled ? [] : result.filePaths;
  });

  handle("update:check", () => checkUpdate(updateFeed(installRoot()), app.getVersion()));

  handle("update:download", async () => {
    const root = installRoot();
    const result = await downloadUpdate({
      feed: updateFeed(root),
      destDir: join(root, "updates"),
      onProgress: (received, total) => {
        win?.webContents.send("update:progress", {
          received,
          total,
          percent: total ? Math.min(100, Math.round((received / total) * 100)) : 0,
        });
      },
    });
    pendingUpdate = { path: result.path, version: result.version };
    return { version: result.version, reused: result.reused, notes: result.notes };
  });

  handle("update:install", () => {
    if (!app.isPackaged) throw new Error("Updates install in the installed app only.");
    if (!pendingUpdate) throw new Error("Download the update first.");
    runUpdater({
      zip: pendingUpdate.path,
      installDir: installDir(),
      relaunch: app.getPath("exe"),
      pid: process.pid,
      log: join(folders(installRoot()).logs, "update.log"),
    });
    const version = pendingUpdate.version;
    pendingUpdate = null;
    setTimeout(() => app.quit(), 500);
    return { version };
  });

  handle("window:minimize", () => {
    win?.minimize();
    return { ok: true };
  });

  handle("window:toggleMaximized", () => {
    if (!win) return { ok: true };
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return { ok: true };
  });

  handle("window:close", () => {
    setTimeout(() => win?.close(), 60);
    return { ok: true };
  });

  handle("app:quit", () => {
    setTimeout(() => app.quit(), 150);
    return { ok: true };
  });
}

const THEME_BACKGROUNDS: Record<string, { light: string; dark: string }> = {
  "vault-tec": { light: "#e8eff6", dark: "#080f08" },
  nordic: { light: "#edf0f3", dark: "#11151a" },
  imperial: { light: "#f2e8d4", dark: "#1c1712" },
  constellation: { light: "#f0eee7", dark: "#151d23" },
  custom: { light: "#e8eff6", dark: "#080f08" },
};

/** The window colour behind the page, so a resize never shows a white flash. */
function backgroundFor(settings: Settings): string {
  const dark = settings.theme === "dark";
  if (settings.themePreset === "custom") {
    const p = dark ? settings.customDark : settings.customLight;
    const hex = String(p?.background ?? "");
    return /^#[0-9a-f]{6}$/i.test(hex) ? hex : dark ? "#080f08" : "#e8eff6";
  }
  const table = THEME_BACKGROUNDS[settings.themePreset];
  return table ? (dark ? table.dark : table.light) : dark ? "#080f08" : "#e8eff6";
}

/** The saved look as URL values for the start window. */
function splashSearch(): string {
  const settings = loadSettings(appRoot());
  const valid = ["vault-tec", "nordic", "imperial", "constellation", "custom"];
  const themePreset = valid.includes(settings.themePreset)
    ? settings.themePreset
    : themeForGame(settings.gameId || "fallout4");
  const mode = settings.theme === "dark" ? "dark" : "light";
  const params = new URLSearchParams({ theme: themePreset, mode });
  if (themePreset === "custom") {
    const p = mode === "dark" ? settings.customDark : settings.customLight;
    params.set(
      "c",
      [p.background, p.surface, p.elevated, p.accent, p.text, p.mutedText, p.border].join(","),
    );
  }
  return params.toString();
}

function createWindow(show = true): BrowserWindow {
  const start = startBounds();
  win = new BrowserWindow({
    ...start.place,
    minWidth: 980,
    minHeight: 620,
    backgroundColor: backgroundFor(loadSettings(appRoot())),
    autoHideMenuBar: true,
    frame: false,
    show: false,
    title: "Overseer",
    webPreferences: {
      preload: join(app.getAppPath(), "build", "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  const saveSoon = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(saveWindowState, 400);
  };
  win.on("resize", saveSoon);
  win.on("move", saveSoon);
  win.on("maximize", saveSoon);
  win.on("unmaximize", saveSoon);
  win.on("close", () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveWindowState();
  });

  win.on("closed", () => {
    win = null;
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  // The saved UI scale comes back with the window.
  win.webContents.setZoomFactor(zoomFactor(loadSettings(appRoot()).scale));
  const self = win;
  // A right click on the title bar opens the app menu, not the Windows window menu.
  // The top left mark is not a menu target: a right click there does nothing.
  self.on("system-context-menu", (event) => {
    event.preventDefault();
    const point = screen.getCursorScreenPoint();
    const box = self.getContentBounds();
    const x = Math.round(point.x - box.x);
    const y = Math.round(point.y - box.y);
    if (x < 110 && y < 76) return;
    self.webContents.send("titlebar:menu", { x, y });
  });
  win.once("ready-to-show", () => {
    if (!show) return;
    // The app window waits, so the splash has the screen to itself.
    void (async () => {
      await waitForSplash();
      await finishSplash();
      if (splash && !splash.isDestroyed()) splash.close();
      self.show();
      if (start.maximized) self.maximize();
    })();
  });
  void win.loadFile(join(app.getAppPath(), "public", "index.html"));
  return win;
}

const smoke = process.argv.includes("--smoke");

// The start window: the logo, the name and the tagline, while the app loads.
let splash: BrowserWindow | null = null;
let splashShownAt = 0;
const SPLASH_MIN_MS = 900;

function openSplash(): void {
  if (smoke || splash) return;
  splash = new BrowserWindow({
    width: 520,
    height: 320,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    center: true,
    alwaysOnTop: true,
    backgroundColor: backgroundFor(loadSettings(appRoot())),
    show: false,
    title: "Overseer",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  const startSplash = splash;
  startSplash.once("ready-to-show", () => {
    if (splash !== startSplash || startSplash.isDestroyed()) return;
    splashShownAt = Date.now();
    startSplash.show();
  });
  startSplash.on("closed", () => {
    if (splash === startSplash) splash = null;
  });
  void startSplash.loadFile(join(app.getAppPath(), "public", "splash.html"), {
    search: splashSearch(),
  });
  // A page that never loads must not keep the splash on the screen.
  setTimeout(() => {
    if (splash === startSplash && !startSplash.isDestroyed()) startSplash.close();
  }, 15000);
}

// First Time Setup starts on the first game it can find, so the folder card shows at once.
function pickDefaultGame(draft: SetupDraft): SetupDraft {
  if (draft.gameId) return draft;
  let fallback: SetupDraft | null = null;
  for (const game of GAMES) {
    const found = detectGame(game.id);
    const next: SetupDraft = {
      ...draft,
      gameId: game.id,
      gameDir: found.gameDir,
      dataDir: found.dataDir,
      pluginsTxtDir: found.pluginsTxtDir,
      myGamesDir: found.myGamesDir,
    };
    if (found.gameDir) return next;
    if (!fallback) fallback = next;
  }
  return fallback ?? draft;
}

// The first start and New Game: a clean window like the splash that picks a game and theme.
function openSetup(mode: SetupMode = "first"): void {
  setupMode = mode;
  resetGameCandidates();
  const current = loadSettings(installRoot());
  if (mode === "first") {
    setupDraft = pickDefaultGame({
      gameId: current.setupDone ? current.gameId : "",
      gameDir: current.setupDone ? current.gameDir : "",
      dataDir: current.setupDone ? current.dataDir : "",
      pluginsTxtDir: current.setupDone ? current.pluginsTxtDir : "",
      myGamesDir: current.setupDone ? current.myGamesDir : "",
      theme: current.theme === "dark" ? "dark" : "light",
    });
  } else {
    setupDraft = {
      gameId: "",
      gameDir: "",
      dataDir: "",
      pluginsTxtDir: "",
      myGamesDir: "",
      theme: current.theme === "dark" ? "dark" : "light",
    };
  }
  if (setupWin && !setupWin.isDestroyed()) {
    setupWin.webContents.reload();
    setupWin.focus();
    return;
  }
  setupWin = new BrowserWindow({
    width: 780,
    height: 660,
    frame: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    center: true,
    backgroundColor: backgroundFor(loadSettings(appRoot())),
    show: false,
    title: "Overseer Setup",
    webPreferences: {
      preload: join(app.getAppPath(), "build", "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  const self = setupWin;
  self.once("ready-to-show", () => {
    if (setupWin === self && !self.isDestroyed()) self.show();
  });
  self.on("closed", () => {
    if (setupWin === self) setupWin = null;
  });
  void self.loadFile(join(app.getAppPath(), "public", "setup.html"));
}

// The API key page belongs in the user own browser, where the login already is.
// The Personal API Key sits at the bottom of the page, so the text fragment scrolls to it.
function openNexusKey(): void {
  void shell.openExternal(
    "https://next.nexusmods.com/settings/api-keys#:~:text=Personal%20API%20Key",
  );
}


/** True once the splash has been on the screen for long enough, or has gone. */
function waitForSplash(): Promise<void> {
  if (!splash) return Promise.resolve();
  const started = Date.now();
  return new Promise((done) => {
    const check = (): void => {
      // A splash that never shows or closes must not hold the app window back.
      if (!splash || Date.now() - started > 4000) {
        done();
        return;
      }
      if (!splashShownAt) {
        setTimeout(check, 40);
        return;
      }
      const left = SPLASH_MIN_MS - (Date.now() - splashShownAt);
      if (left > 0) setTimeout(check, Math.min(left, 80));
      else done();
    };
    check();
  });
}

/** Fill the loading bar to the end, so the bar closes as the app shows. */
function finishSplash(): Promise<void> {
  const current = splash;
  if (!current || current.isDestroyed()) return Promise.resolve();
  return new Promise((done) => {
    let settled = false;
    const timer = setTimeout(finish, 900);
    function finish(): void {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done();
    }
    const run = (): void => {
      if (current.isDestroyed()) {
        finish();
        return;
      }
      current.webContents
        .executeJavaScript("window.finishLoad ? window.finishLoad() : null")
        .then(() => finish())
        .catch(() => finish());
    };
    // The page may still be loading its script, so wait for it before the call.
    if (current.webContents.isLoading()) current.webContents.once("did-finish-load", run);
    else run();
  });
}

app.whenReady().then(async () => {
  if (!singleInstance) return;
  const root = chooseRoot();
  setRoot(root);
  if (app.isPackaged) {
    restoreUserData(root);
    repairShortcuts();
  }
  migrateLegacyData(root);
  const boot = ensureSettings(root);
  if (boot.setupDone && boot.gameId) {
    setWorkspace(gameWorkspace(boot.gameId, root));
    ensureFolders();
    cleanStaging(appRoot());
    cleanDownloadParts(appRoot());
  } else {
    setWorkspace("");
  }
  cleanUpdateLeftovers(root);
  if (mcpAccess(root) !== "off") {
    await startMcpServer(root, app.getVersion(), () => {
      invalidateModScan();
      win?.webContents.send("state:changed", {});
    });
  }

  if (smoke) {
    const state = buildState();
    console.log(
      JSON.stringify(
        {
          version: state.version,
          root: state.root,
          game: state.settings.gameDir,
          gameId: state.game.id,
          theme: state.settings.themePreset,
          setupDone: state.settings.setupDone,
          profile: state.profile.name,
          mods: state.profile.mods.length,
          plugins: state.profile.plugins.length,
          active: state.profile.plugins.filter((plugin) => plugin.active).length,
          problems: state.report.problems.length,
          tools: state.tools,
          packaged: app.isPackaged,
        },
        null,
        2,
      ),
    );

    const nxmArg = process.argv.find((one) => one.startsWith("--nxm="));
    if (nxmArg) {
      console.log("nxm parse =>", JSON.stringify(parseNxm(nxmArg.slice("--nxm=".length))));
      console.log("nxm bad parse =>", JSON.stringify(parseNxm("nxm://other/games/1")));
    }

    const feedArg = process.argv.find((one) => one.startsWith("--feed="));
    if (feedArg) {
      const raw = feedArg.slice("--feed=".length);
      const feed = raw === "auto" ? updateFeed(appRoot()) : raw;
      console.log("update feed =>", feed);
      const info = await checkUpdate(feed, app.getVersion());
      console.log("update check =>", JSON.stringify(info));
      if (info.ok && info.available) {
        try {
          const got = await downloadUpdate({
            feed,
            destDir: join(app.getPath("temp"), "vault-update-test"),
          });
          console.log("update download =>", JSON.stringify(got));
          const again = await downloadUpdate({
            feed,
            destDir: join(app.getPath("temp"), "vault-update-test"),
          });
          console.log("second download reused file =>", JSON.stringify(again.reused));
        } catch (error) {
          console.log("update download failed:", (error as Error).message);
        }
      }
    }

    registerHandlers();
    const probeWindow = createWindow(false);
    await new Promise<void>((resolveLoad) => {
      probeWindow.webContents.once("did-finish-load", () => resolveLoad());
    });

    const probes = [
      "typeof window.vault",
      "document.querySelectorAll('#mod-list .row-item').length",
      "document.querySelectorAll('#plugin-list .row-item').length",
      "document.getElementById('plugins-count').textContent",
      "document.querySelectorAll('#plugin-list .row-item.locked').length",
      "document.querySelectorAll('#plugin-list .row-item.locked input').length",
      "document.querySelectorAll('select').length",
      "document.querySelectorAll('.title-sub').length",
      "Boolean(document.getElementById('status-tools'))",
      "document.getElementById('plugins-foot').textContent",
      "document.querySelectorAll('#profile-list [data-profile]').length",
      "document.querySelectorAll('.rail-logo svg').length",
      "document.getElementById('update-chip').hidden",
      "Boolean(document.getElementById('set-feed'))",
      "Boolean(document.getElementById('set-data'))",
      "Boolean(document.getElementById('set-plugins'))",
      "Boolean(document.getElementById('btn-add-folder'))",
      "Boolean(document.getElementById('btn-import'))",
      "Boolean(document.getElementById('btn-sort'))",
      "Boolean(document.getElementById('btn-detect'))",
      "Boolean(document.getElementById('downloads-path'))",
      "Boolean(document.getElementById('btn-open-downloads'))",
      "document.querySelectorAll('#view-settings .card').length",
      "Boolean(document.getElementById('btn-refresh'))",
      `(() => { const zone = document.getElementById('drop-zone'); const button = document.getElementById('btn-refresh'); return { zone: Boolean(zone), hidden: zone ? zone.hidden : null, refresh: button ? button.title : 'none' }; })()`,
      `(() => { document.querySelector('.nav-item[data-view=\"mods\"]').click(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true })); const id = document.activeElement?.id ?? 'none'; document.activeElement?.blur(); return id; })()`,
      "(() => ({ w: window.outerWidth, h: window.outerHeight, x: window.screenX, y: window.screenY }))()",
      "document.getElementById('btn-loot').textContent",
      "document.querySelectorAll('#mod-list button[data-act=\"up\"], #plugin-list button[data-act=\"up\"]').length",
      "document.querySelectorAll('.row-item[draggable=\"true\"]').length",
      "Boolean(document.getElementById('mods-foot'))",
      "Boolean(document.querySelector('#mods-empty code'))",
      "Boolean(document.getElementById('download-filter'))",
      `(() => { const input = document.getElementById('download-filter'); input.value = 'alpha'; input.dispatchEvent(new Event('input')); const hits = document.querySelectorAll('#download-list li').length; input.value = ''; input.dispatchEvent(new Event('input')); return { hits, all: document.querySelectorAll('#download-list li').length }; })()`,
      `(() => { const button = document.querySelector('#download-list button[data-install]'); return button ? button.textContent : 'no rows'; })()`,
      "document.querySelectorAll('.grip').length",
      "Boolean(document.getElementById('ask-dialog'))",
      "document.querySelectorAll('#ask-dialog button').length",
      `(() => { const rows = [...document.querySelectorAll('#mod-list .row-item')]; if (rows.length < 2) return 'not enough rows'; document.dispatchEvent(new MouseEvent('click', { bubbles: true })); rows[0].dispatchEvent(new MouseEvent('click', { bubbles: true })); rows[1].dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })); return document.querySelectorAll('#mod-list .is-selected').length; })()`,
      `(() => { const rows = [...document.querySelectorAll('#download-list li')]; if (rows.length < 2) return 'not enough rows'; rows[0].dispatchEvent(new MouseEvent('click', { bubbles: true })); rows[1].dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })); return document.querySelectorAll('#download-list li.is-selected').length; })()`,
      `(async () => { for (let index = 0; index < 60; index += 1) { const el = document.getElementById('version'); if (el.className.indexOf('is-') >= 0) return el.className; await new Promise((done) => setTimeout(done, 100)); } return 'no class'; })()`,
      `(async () => {
        const rows = [...document.querySelectorAll('#mod-list .row-item[draggable="true"]')];
        if (rows.length < 2) return 'not enough rows';
        const before = rows.map((row) => row.dataset.name);
        const data = new DataTransfer();
        rows[0].dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: data }));
        rows[1].dispatchEvent(new DragEvent('dragover', { bubbles: true, dataTransfer: data }));
        rows[1].dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: data }));
        await new Promise((done) => setTimeout(done, 900));
        return { before, after: [...document.querySelectorAll('#mod-list .row-item')].map((row) => row.dataset.name) };
      })()`,
      "document.getElementById('btn-launch').textContent",
      "document.querySelectorAll('.badge.game').length",
      "document.getElementById('btn-install').textContent",
      "Boolean(document.getElementById('update-notes'))",
      "document.getElementById('nexus-status').textContent",
      `(() => { const row = document.querySelector('#plugin-list .prio'); const mod = document.querySelector('#mod-list .prio'); return { plugin: row ? getComputedStyle(row).color : 'none', mod: mod ? getComputedStyle(mod).color : 'none' }; })()`,
      `(() => ({ newProfile: document.getElementById('profile-new').textContent, deleteProfile: document.getElementById('profile-delete').textContent }))()`,
      `(() => { const text = document.getElementById('update-dialog').innerText; return { hasNotes: Boolean(document.getElementById('update-notes')), text }; })()`,
      `(() => { const text = document.getElementById('view-settings').innerText; return ['Game Folder', 'API Key', 'Get Key', 'Not Connected'].filter((one) => text.indexOf(one) < 0); })()`,
      `(() => { const tools = document.querySelector('#view-downloads .pane-tools'); const order = [...tools.children].map((one) => one.id); return { order, label: document.getElementById('hidden-toggle-label').innerText.trim() }; })()`,
      `(() => { const card = document.getElementById('set-game-pick').closest('.card'); return { folderInGameCard: Boolean(card.querySelector('#set-game')), cards: document.querySelectorAll('#view-settings .card').length }; })()`,
      `window.vault.invoke('setup:state').then((data) => ({ gameId: data.settings.gameId, folder: data.folder.gameDir, ready: data.ready }), (error) => 'error: ' + error.message)`,
      `(() => { const rows = [...document.querySelectorAll('#plugin-list .row-item')]; return { rows: rows.length, game: document.querySelectorAll('#plugin-list .badge.game').length, light: document.querySelectorAll('#plugin-list .badge.light').length }; })()`,
      `(() => ({ menu: Boolean(document.getElementById('context-menu')), cats: document.querySelectorAll('#mod-list .badge.cat').length }))()`,
      `(() => { const row = document.querySelector('#mod-list .row-item'); if (!row) return 'no row'; row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 60, clientY: 120 })); const menu = document.getElementById('context-menu'); const items = [...menu.querySelectorAll('.context-item')].map((one) => one.textContent); const shown = !menu.hidden; menu.click(); return { shown, items, closed: menu.hidden, display: getComputedStyle(menu).display }; })()`,
      `(() => { const rows = document.querySelectorAll('#download-list li'); const buttons = [...document.querySelectorAll('#download-list button[data-install]')].map((one) => one.textContent); return { rows: rows.length, buttons, done: document.querySelectorAll('#download-list .badge.done').length }; })()`,
      `(() => { const row = document.querySelector('#download-list li'); if (!row) return 'no row'; row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 80, clientY: 220 })); const menu = document.getElementById('context-menu'); const items = [...menu.querySelectorAll('.context-item')].map((one) => one.textContent); menu.click(); return { items, closed: menu.hidden }; })()`,
      `(() => { document.getElementById('version').click(); return { open: document.getElementById('update-dialog').open, line: document.getElementById('update-line').textContent }; })()`,
    ];
    for (const expression of probes) {
      try {
        const value = await probeWindow.webContents.executeJavaScript(expression);
        console.log(`probe ${expression} =>`, JSON.stringify(value));
      } catch (error) {
        console.log(`probe ${expression} failed:`, (error as Error).message);
      }
    }
    try {
      const image = await probeWindow.webContents.capturePage();
      const shot = join(app.getPath("temp"), "vault-smoke.png");
      writeFileSync(shot, image.toPNG());
      console.log("screenshot:", shot);
    } catch (error) {
      console.log("screenshot failed:", (error as Error).message);
    }

    try {
      const opened = await probeWindow.webContents.executeJavaScript(
        `(() => { const button = document.querySelector('#mod-list button[data-act="delete"]'); if (!button) return 'no row'; button.click(); return document.getElementById('ask-dialog').open; })()`,
      );
      console.log("ask dialog open =>", JSON.stringify(opened));
      await new Promise((done) => setTimeout(done, 400));
      const askShot = await probeWindow.webContents.capturePage();
      const askPath = join(app.getPath("temp"), "vault-delete.png");
      writeFileSync(askPath, askShot.toPNG());
      console.log("delete screenshot:", askPath);
      await probeWindow.webContents.executeJavaScript(
        `document.getElementById('ask-cancel').click();`,
      );
    } catch (error) {
      console.log("ask dialog failed:", (error as Error).message);
    }

    try {
      const menu = await probeWindow.webContents.executeJavaScript(
        `(() => { document.getElementById('profile-button').click(); const item = document.querySelector('.profile-item.on'); return { open: !document.getElementById('profile-menu').hidden, items: document.querySelectorAll('#profile-list [data-profile]').length, bg: item ? getComputedStyle(item).backgroundColor : '', color: item ? getComputedStyle(item).color : '' }; })()`,
      );
      console.log("profile menu =>", JSON.stringify(menu));
      await new Promise((done) => setTimeout(done, 300));
      const menuShot = await probeWindow.webContents.capturePage();
      const menuPath = join(app.getPath("temp"), "vault-profile.png");
      writeFileSync(menuPath, menuShot.toPNG());
      console.log("profile screenshot:", menuPath);
      await probeWindow.webContents.executeJavaScript(
        `document.getElementById('profile-button').click();`,
      );
    } catch (error) {
      console.log("profile menu failed:", (error as Error).message);
    }

    const installArg = process.argv.find((one) => one.startsWith("--install="));
    if (installArg) {
      try {
        const archive = installArg.slice("--install=".length);
        const value = await probeWindow.webContents.executeJavaScript(
          `window.vault.invoke('mods:install', { path: ${JSON.stringify(archive)}, auto: true }).then((state) => ({ mods: state.profile.mods.length, rows: state.profile.mods.map((one) => ({ name: one.name, files: one.files, plugins: one.plugins })) }), (error) => 'error: ' + error.message)`,
        );
        console.log("install probe =>", JSON.stringify(value));
        await probeWindow.webContents.reload();
        await new Promise((done) => setTimeout(done, 800));
      } catch (error) {
        console.log("install probe failed:", (error as Error).message);
      }
    }

    const renameArg = process.argv.find((one) => one.startsWith("--rename="));
    if (renameArg) {
      const [from, to] = renameArg.slice("--rename=".length).split(">");
      const value = await probeWindow.webContents.executeJavaScript(
        `window.vault.invoke('mods:rename', { name: ${JSON.stringify(from)}, newName: ${JSON.stringify(to)} }).then((state) => state.profile.mods.map((one) => one.name), (error) => 'error: ' + error.message)`,
      );
      console.log("rename probe =>", JSON.stringify(value));
    }

    const fomodShotArg = process.argv.find((one) => one.startsWith("--fomod-shot="));
    if (fomodShotArg) {
      const file = fomodShotArg.slice("--fomod-shot=".length);
      try {
        await probeWindow.webContents.executeJavaScript(
          `document.querySelector('.nav-item[data-view="downloads"]').click()`,
        );
        await new Promise((done) => setTimeout(done, 300));
        const clicked = await probeWindow.webContents.executeJavaScript(
          `(() => { document.querySelectorAll('dialog[open]').forEach((one) => one.close()); const row = document.querySelector('#download-list li[data-name="' + ${JSON.stringify(file)} + '"]'); if (!row) return 'no row'; row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return 'clicked'; })()`,
        );
        console.log("fomod ui =>", JSON.stringify(clicked));
        await new Promise((done) => setTimeout(done, 1500));
        const open = await probeWindow.webContents.executeJavaScript(
          `(() => { const dialog = document.getElementById('install-dialog'); return { open: dialog.open, options: dialog.querySelectorAll('.fomod-option').length, checked: dialog.querySelectorAll('input:checked').length, name: document.getElementById('install-name').value, modals: [...document.querySelectorAll('dialog[open]')].map((one) => one.id) }; })()`,
        );
        console.log("install dialog =>", JSON.stringify(open));
        const image = await probeWindow.webContents.capturePage();
        const shot = join(app.getPath("temp"), "vault-install.png");
        writeFileSync(shot, image.toPNG());
        console.log("install screenshot:", shot);
      } catch (error) {
        console.log("fomod ui failed:", (error as Error).message);
      }
    }

    const missingArg = process.argv.find((one) => one.startsWith("--delete-missing="));
    if (missingArg) {
      const name = missingArg.slice("--delete-missing=".length);
      rmSync(join(folders(appRoot()).mods, name), { recursive: true, force: true });
      const value = await probeWindow.webContents.executeJavaScript(
        `window.vault.invoke('mods:delete', { name: ${JSON.stringify(name)} }).then((state) => ({ mods: state.profile.mods.map((one) => one.name), downloads: state.downloads.map((one) => one.installed) }), (error) => 'error: ' + error.message)`,
      );
      console.log("delete missing probe =>", JSON.stringify(value));
    }

    if (process.argv.includes("--tags")) {
      const value = await probeWindow.webContents.executeJavaScript(
        `window.vault.invoke('tags:refresh', {}).then((state) => state.profile.mods.map((one) => ({ name: one.name, category: one.category, nexusId: one.nexusId, archive: one.archive })), (error) => 'error: ' + error.message)`,
      );
      console.log("tags probe =>", JSON.stringify(value));
    }

    const reinstallArg = process.argv.find((one) => one.startsWith("--reinstall="));
    if (reinstallArg) {
      const name = reinstallArg.slice("--reinstall=".length);
      const value = await probeWindow.webContents.executeJavaScript(
        `window.vault.invoke('mods:reinstall', { name: ${JSON.stringify(name)} }).then((state) => ({ mods: state.profile.mods.map((one) => one.name), installed: state.downloads.map((one) => one.installed) }), (error) => 'error: ' + error.message)`,
      );
      console.log("reinstall probe =>", JSON.stringify(value));
    }

    const dropArg = process.argv.find((one) => one.startsWith("--delete-download="));
    if (dropArg) {
      const file = dropArg.slice("--delete-download=".length);
      const value = await probeWindow.webContents.executeJavaScript(
        `window.vault.invoke('downloads:delete', { name: ${JSON.stringify(file)} }).then((state) => ({ mods: state.profile.mods.map((one) => one.name), downloads: state.downloads.map((one) => one.name) }), (error) => 'error: ' + error.message)`,
      );
      console.log("delete download probe =>", JSON.stringify(value));
    }

    if (process.argv.includes("--sort")) {
      const value = await probeWindow.webContents.executeJavaScript(
        `window.vault.invoke('plugins:loot', {}).then((state) => state.profile.plugins.map((one) => one.name), (error) => 'error: ' + error.message)`,
      );
      console.log("sort probe =>", JSON.stringify(value));
    }

    const badgeArg = process.argv.find((one) => one.startsWith("--badge="));
    if (badgeArg) {
      try {
        const archive = badgeArg.slice("--badge=".length);
        const file = basename(archive);
        const afterInstall = await probeWindow.webContents.executeJavaScript(
          `window.vault.invoke('mods:install', { path: ${JSON.stringify(archive)}, auto: true }).then((state) => ({ mods: state.profile.mods.length, row: state.downloads.find((one) => one.name === ${JSON.stringify(file)}) }), (error) => 'error: ' + error.message)`,
        );
        console.log("badge after install =>", JSON.stringify(afterInstall));
        const again = await probeWindow.webContents.executeJavaScript(
          `window.vault.invoke('mods:install', { path: ${JSON.stringify(archive)}, auto: true }).then((state) => ({ mods: state.profile.mods.length, names: state.profile.mods.map((one) => one.name) }), (error) => 'error: ' + error.message)`,
        );
        console.log("second install =>", JSON.stringify(again));
        const modName = again?.names?.[0] ?? afterInstall?.row?.installed ?? "";
        const afterDelete = await probeWindow.webContents.executeJavaScript(
          `window.vault.invoke('mods:delete', { name: ${JSON.stringify(modName)} }).then((state) => ({ mods: state.profile.mods.length, row: state.downloads.find((one) => one.name === ${JSON.stringify(file)}) }), (error) => 'error: ' + error.message)`,
        );
        console.log("badge after delete =>", JSON.stringify(afterDelete));
      } catch (error) {
        console.log("badge probe failed:", (error as Error).message);
      }
    }

    const f4seArg = process.argv.find((one) => one.startsWith("--f4se="));
    if (f4seArg) {
      try {
        const gameDir = f4seArg.slice("--f4se=".length);
        const current = loadSettings(appRoot());
        const result = await ensureScriptExtender({
          root: appRoot(),
          settings: { ...current, gameDir },
          mods: scanMods(folders(appRoot()).mods),
          apiKey: current.nexusApiKey,
          gameDir,
        });
        console.log("f4se probe =>", JSON.stringify(result));
      } catch (error) {
        console.log("f4se probe failed:", (error as Error).message);
      }
    }

    for (const name of ["mods", "settings", "downloads"]) {
      try {
        await probeWindow.webContents.executeJavaScript(
          `document.querySelectorAll('dialog[open]').forEach((one) => one.close()); document.querySelector('.nav-item[data-view="${name}"]').click(); document.getAnimations().forEach((one) => { try { one.finish(); } catch {} })`,
        );
        await new Promise((done) => setTimeout(done, 600));
        const image = await probeWindow.webContents.capturePage();
        const file = join(app.getPath("temp"), `vault-${name}.png`);
        writeFileSync(file, image.toPNG());
        console.log(`${name} screenshot:`, file);
      } catch (error) {
        console.log(`${name} screenshot failed:`, (error as Error).message);
      }
    }

    try {
      const noKey = await probeWindow.webContents.executeJavaScript(
        `window.vault.invoke('nexus:check', { key: '' }).then(() => 'ok', (error) => error.message)`,
      );
      console.log("nexus without key =>", JSON.stringify(noKey));
      const badKey = await probeWindow.webContents.executeJavaScript(
        `window.vault.invoke('nexus:check', { key: 'not-a-real-key' }).then(() => 'ok', (error) => error.message)`,
      );
      console.log("nexus with bad key =>", JSON.stringify(badKey));
    } catch (error) {
      console.log("nexus check failed:", (error as Error).message);
    }

    try {
      const line = await probeWindow.webContents.executeJavaScript(
        `(() => { const chip = document.getElementById('update-chip'); if (chip.hidden) return 'chip hidden'; chip.click(); return document.getElementById('update-line').textContent; })()`,
      );
      console.log("update dialog =>", JSON.stringify(line));
      await new Promise((done) => setTimeout(done, 500));
      const image = await probeWindow.webContents.capturePage();
      const shot = join(app.getPath("temp"), "vault-update.png");
      writeFileSync(shot, image.toPNG());
      console.log("update screenshot:", shot);
    } catch (error) {
      console.log("update dialog failed:", (error as Error).message);
    }

    try {
      const types = await probeWindow.webContents.executeJavaScript(
        `(() => { document.querySelectorAll('dialog[open]').forEach((one) => one.close()); const transfer = new DataTransfer(); transfer.items.add(new File(['x'], 'a.zip')); window.dispatchEvent(new DragEvent('dragenter', { bubbles: true, dataTransfer: transfer })); const zone = document.getElementById('drop-zone'); const state = { types: [...transfer.types], shown: !zone.hidden, path: typeof window.vault.pathForFile }; window.dispatchEvent(new DragEvent('dragleave', { bubbles: true, dataTransfer: transfer })); return { ...state, afterLeave: zone.hidden }; })()`,
      );
      console.log("drop probe =>", JSON.stringify(types));
      await probeWindow.webContents.executeJavaScript(
        `(() => { const transfer = new DataTransfer(); transfer.items.add(new File(['x'], 'a.zip')); window.dispatchEvent(new DragEvent('dragenter', { bubbles: true, dataTransfer: transfer })); return !document.getElementById('drop-zone').hidden; })()`,
      );
      await new Promise((done) => setTimeout(done, 250));
      const dropShot = await probeWindow.webContents.capturePage();
      const dropFile = join(app.getPath("temp"), "vault-drop.png");
      writeFileSync(dropFile, dropShot.toPNG());
      console.log("drop screenshot:", dropFile);
      await probeWindow.webContents.executeJavaScript(
        `(() => { const transfer = new DataTransfer(); transfer.items.add(new File(['x'], 'a.zip')); window.dispatchEvent(new DragEvent('dragleave', { bubbles: true, dataTransfer: transfer })); return document.getElementById('drop-zone').hidden; })()`,
      );
    } catch (error) {
      console.log("drop probe failed:", (error as Error).message);
    }


    try {
      saveWindowState();
      console.log("window state =>", readFileSync(windowStateFile(), "utf8"));
    } catch (error) {
      console.log("window state failed:", (error as Error).message);
    }


    app.exit(0);
    return;
  }

  registerHandlers();
  if (!smoke) registerProtocol();
  if (loadSettings(appRoot()).setupDone) {
    openSplash();
    createWindow();
  } else {
    openSetup("first");
  }

  // Ask Nexus which mods have a newer version. The list updates when the answer is in.
  if (!smoke) {
    setTimeout(() => {
      const root = appRoot();
      const settings = loadSettings(root);
      void resolveVersions(root, settings.nexusApiKey, gameById(settings.gameId || "fallout4").nexus)
        .then((result) => {
          if (result.changed) win?.webContents.send("state:changed", {});
        })
        .catch(() => {});
    }, 3000);
  }

  const startupLink = process.argv.find((one) => one.startsWith("nxm://"));
  if (startupLink) setTimeout(() => void handleNxm(startupLink), 1200);

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("second-instance", (_event, argv) => {
  const link = argv.find((one) => one.startsWith("nxm://"));
  if (link) void handleNxm(link);
  else if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
});

app.on("before-quit", () => {
  stopMcpServer();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
