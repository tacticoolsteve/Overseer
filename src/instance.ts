import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

export type Settings = {
  gameDir: string;
  dataDir: string;
  pluginsTxtDir: string;
  myGamesDir: string;
  updateFeed: string;
  nexusApiKey: string;
  theme: string;
  scale: number;
  lightAccent: string;
  darkAccent: string;
  lightSurface: string;
  darkSurface: string;
  rowSize: string;
  lightBars: string;
  darkBars: string;
  fomodAutoPick: boolean;
};

/** A colour in #rrggbb form, or the fallback. */
function hexOr(value: unknown, fallback: string): string {
  const text = String(value ?? "").trim();
  return /^#[0-9a-f]{6}$/i.test(text) ? text.toLowerCase() : fallback;
}

/** The UI scale stays between 85% and 140%. */
function scaleOr(value: unknown, fallback: number): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(140, Math.max(85, Math.round(number)));
}

export type Folders = {
  root: string;
  mods: string;
  downloads: string;
  profiles: string;
  overwrite: string;
  logs: string;
  data: string;
  backups: string;
};

export const STEAM_APP_ID = "377160";

let rootPath = "";

export function setRoot(path: string): void {
  rootPath = path;
}

export function appRoot(): string {
  return rootPath;
}

export function folders(root = appRoot()): Folders {
  return {
    root,
    mods: join(root, "mods"),
    downloads: join(root, "downloads"),
    profiles: join(root, "profiles"),
    overwrite: join(root, "overwrite"),
    logs: join(root, "logs"),
    data: join(root, "data"),
    backups: join(root, "backups"),
  };
}

export function ensureFolders(root = appRoot()): Folders {
  const list = folders(root);
  for (const value of Object.values(list)) mkdirSync(value, { recursive: true });
  return list;
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function settingsFile(root: string): string {
  return join(root, "data", "settings.json");
}

export function emptySettings(): Settings {
  const home = homeFolders();
  return {
    gameDir: "",
    dataDir: "",
    pluginsTxtDir: home.localAppData,
    myGamesDir: home.myGames,
    updateFeed: "",
    nexusApiKey: "",
    theme: "light",
    scale: 100,
    lightAccent: "#f4c644",
    darkAccent: "#5bff9b",
    lightSurface: "sand",
    darkSurface: "green",
    rowSize: "normal",
    lightBars: "vault",
    darkBars: "pip",
    fomodAutoPick: false,
  };
}

/** A pick from a short list, or the fallback. */
function pickOr(value: unknown, list: string[], fallback: string): string {
  const text = String(value ?? "").trim().toLowerCase();
  return list.includes(text) ? text : fallback;
}

/** The bar colours of 0.21.1 and older, under their new names. */
const BAR_ALIAS: Record<string, string> = {
  slate: "steel",
  forest: "rad",
  plum: "violet",
  rust: "amber",
  black: "pip",
  teal: "cyan",
};

const LIGHT_BARS = ["amber", "vault", "rad", "crimson", "violet", "steel", "bone"];
const DARK_BARS = ["pip", "amber", "cyan", "magenta", "orange", "red", "void"];

function barOr(value: unknown, list: string[], fallback: string): string {
  const text = String(value ?? "").trim().toLowerCase();
  return pickOr(BAR_ALIAS[text] ?? text, list, fallback);
}

/** The surface picks. Each one follows a bar colour of its theme. */
const LIGHT_SURFACES = ["amber", "blue", "green", "crimson", "violet", "steel", "sand"];
const DARK_SURFACES = ["green", "amber", "cyan", "magenta", "orange", "red", "black"];

/** The surface names of 0.21.6 and older, under their new names. */
const SURFACE_ALIAS: Record<string, string> = {
  cream: "amber",
  white: "sand",
  ash: "steel",
  slate: "steel",
  moss: "green",
  charcoal: "black",
  navy: "cyan",
  wine: "red",
  umber: "amber",
};

function surfaceOr(value: unknown, list: string[], fallback: string): string {
  const text = String(value ?? "").trim().toLowerCase();
  return pickOr(SURFACE_ALIAS[text] ?? text, list, fallback);
}

export function loadSettings(root = appRoot()): Settings {
  const file = settingsFile(root);
  const fallback = emptySettings();
  if (!existsSync(file)) return fallback;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<Settings>;
    return {
      gameDir: String(raw.gameDir ?? ""),
      dataDir: String(raw.dataDir ?? ""),
      pluginsTxtDir: String(raw.pluginsTxtDir ?? fallback.pluginsTxtDir),
      myGamesDir: String(raw.myGamesDir ?? fallback.myGamesDir),
      updateFeed: String(raw.updateFeed ?? ""),
      nexusApiKey: String(raw.nexusApiKey ?? ""),
      theme: raw.theme === "dark" ? "dark" : "light",
      scale: scaleOr(raw.scale, fallback.scale),
      lightAccent: hexOr(raw.lightAccent, fallback.lightAccent),
      darkAccent: hexOr(raw.darkAccent, fallback.darkAccent),
      lightSurface: surfaceOr(raw.lightSurface, LIGHT_SURFACES, fallback.lightSurface),
      darkSurface: surfaceOr(raw.darkSurface, DARK_SURFACES, fallback.darkSurface),
      rowSize: pickOr(raw.rowSize, ["compact", "normal", "roomy"], fallback.rowSize),
      lightBars: barOr(raw.lightBars, LIGHT_BARS, fallback.lightBars),
      darkBars: barOr(raw.darkBars, DARK_BARS, fallback.darkBars),
      fomodAutoPick: raw.fomodAutoPick === true,
    };
  } catch {
    return fallback;
  }
}

export function saveSettings(root: string, input: Partial<Settings>): Settings {
  const current = loadSettings(root);
  const settings: Settings = {
    gameDir: String(input.gameDir ?? current.gameDir ?? "").trim(),
    dataDir: String(input.dataDir ?? current.dataDir ?? "").trim(),
    pluginsTxtDir: String(input.pluginsTxtDir ?? current.pluginsTxtDir ?? "").trim(),
    myGamesDir: String(input.myGamesDir ?? current.myGamesDir ?? "").trim(),
    updateFeed: String(input.updateFeed ?? current.updateFeed ?? "").trim(),
    nexusApiKey: String(input.nexusApiKey ?? current.nexusApiKey ?? "").trim(),
    theme: String(input.theme ?? current.theme ?? "light").trim() === "dark" ? "dark" : "light",
    scale: scaleOr(input.scale ?? current.scale, 100),
    lightAccent: hexOr(input.lightAccent ?? current.lightAccent, "#f4c644"),
    darkAccent: hexOr(input.darkAccent ?? current.darkAccent, "#5bff9b"),
    lightSurface: surfaceOr(input.lightSurface ?? current.lightSurface, LIGHT_SURFACES, "sand"),
    darkSurface: surfaceOr(input.darkSurface ?? current.darkSurface, DARK_SURFACES, "green"),
    rowSize: pickOr(input.rowSize ?? current.rowSize, ["compact", "normal", "roomy"], "normal"),
    lightBars: barOr(input.lightBars ?? current.lightBars, LIGHT_BARS, "vault"),
    darkBars: barOr(input.darkBars ?? current.darkBars, DARK_BARS, "pip"),
    fomodAutoPick: input.fomodAutoPick === undefined ? current.fomodAutoPick : Boolean(input.fomodAutoPick),
  };
  // A picked game folder is enough: Data follows from it.
  if (settings.gameDir && !settings.dataDir) settings.dataDir = join(settings.gameDir, "Data");
  mkdirSync(join(root, "data"), { recursive: true });
  writeFileSync(settingsFile(root), JSON.stringify(settings, null, 2) + "\n", "utf8");
  return settings;
}

export function homeFolders(): { myGames: string; localAppData: string } {
  const profile = process.env.USERPROFILE ?? "";
  const local = process.env.LOCALAPPDATA ?? "";
  const oneDrive =
    process.env.OneDrive || process.env.OneDriveConsumer || process.env.OneDriveCommercial || "";

  const documents = [
    oneDrive ? join(oneDrive, "Documents") : "",
    profile ? join(profile, "Documents") : "",
  ].filter((dir): dir is string => Boolean(dir));

  const candidates = documents.map((dir) => join(dir, "My Games", "Fallout4"));
  const myGames = candidates.find((dir) => isDir(dir)) ?? candidates[0] ?? "";

  return {
    myGames,
    localAppData: local ? join(local, "Fallout4") : "",
  };
}

function readRegistryInstallDir(): string {
  if (process.platform !== "win32") return "";
  const keys = [
    `Registry::HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam App ${STEAM_APP_ID}`,
    `Registry::HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam App ${STEAM_APP_ID}`,
  ];
  for (const key of keys) {
    const script = `(Get-ItemProperty -Path '${key}' -ErrorAction SilentlyContinue).InstallLocation`;
    const run = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      encoding: "utf8",
      timeout: 10000,
      windowsHide: true,
    });
    const out = (run.stdout ?? "").trim();
    if (out && isDir(out)) return out;
  }
  return "";
}

function steamLibraryRoots(steamDir: string): string[] {
  const roots = [steamDir];
  const vdf = join(steamDir, "steamapps", "libraryfolders.vdf");
  if (!existsSync(vdf)) return roots;
  try {
    const text = readFileSync(vdf, "utf8");
    for (const match of text.matchAll(/"path"\s*"([^"]+)"/g)) {
      const path = match[1].replace(/\\\\/g, "\\");
      if (isDir(path) && !roots.includes(path)) roots.push(path);
    }
  } catch {
    /* ignore */
  }
  return roots;
}

function steamLibraries(): string[] {
  const found: string[] = [];
  const install = readRegistryInstallDir();
  if (install) found.push(join(install, "steamapps", "common"));

  const steamRoots = [
    process.env["ProgramFiles(x86)"] ? join(process.env["ProgramFiles(x86)"], "Steam") : "",
    process.env.ProgramFiles ? join(process.env.ProgramFiles, "Steam") : "",
    "C:\\Program Files (x86)\\Steam",
    "C:\\Program Files\\Steam",
  ].filter((dir): dir is string => Boolean(dir) && isDir(dir));

  for (const steam of steamRoots) {
    for (const root of steamLibraryRoots(steam)) {
      const common = join(root, "steamapps", "common");
      if (isDir(common) && !found.includes(common)) found.push(common);
    }
  }
  return found;
}

export type Detection = {
  gameDir: string;
  dataDir: string;
  pluginsTxtDir: string;
  myGamesDir: string;
  source: string;
};

export function detectGame(): Detection {
  const home = homeFolders();
  const result: Detection = {
    gameDir: "",
    dataDir: "",
    pluginsTxtDir: home.localAppData,
    myGamesDir: home.myGames,
    source: "",
  };

  const candidates: { dir: string; source: string }[] = [];
  const registry = readRegistryInstallDir();
  if (registry) candidates.push({ dir: registry, source: "Steam registry" });
  for (const common of steamLibraries()) {
    candidates.push({ dir: join(common, "Fallout 4"), source: "Steam library" });
    candidates.push({ dir: join(common, "Fallout 4 GOTY"), source: "Steam library" });
  }
  candidates.push({ dir: "D:\\SteamLibrary\\steamapps\\common\\Fallout 4", source: "common Steam path" });

  for (const candidate of candidates) {
    if (isDir(join(candidate.dir, "Data")) && existsSync(join(candidate.dir, "Data", "Fallout4.esm"))) {
      result.gameDir = candidate.dir;
      result.dataDir = join(candidate.dir, "Data");
      result.source = candidate.source;
      break;
    }
  }
  return result;
}

/** First start: write the folders we can find. */
export function ensureSettings(root = appRoot()): Settings {
  const settings = loadSettings(root);
  if (settings.gameDir && isDir(settings.gameDir)) return settings;
  const found = detectGame();
  return saveSettings(root, {
    gameDir: settings.gameDir || found.gameDir,
    dataDir: settings.dataDir || found.dataDir,
    pluginsTxtDir: settings.pluginsTxtDir || found.pluginsTxtDir,
    myGamesDir: settings.myGamesDir || found.myGamesDir,
    updateFeed: settings.updateFeed,
  });
}

export type Check = { ok: boolean; message: string };

export function checkSettings(settings: Settings): {
  game: Check;
  data: Check;
  pluginsTxt: Check;
  ok: boolean;
} {
  const game: Check = !settings.gameDir
    ? { ok: false, message: "No game folder set." }
    : !existsSync(join(settings.gameDir, "Fallout4.exe"))
      ? { ok: false, message: "Fallout4.exe is not in this folder." }
      : { ok: true, message: settings.gameDir };

  const data: Check = !settings.dataDir
    ? { ok: false, message: "No Data folder set." }
    : !existsSync(join(settings.dataDir, "Fallout4.esm"))
      ? { ok: false, message: "This folder has no Fallout4.esm." }
      : { ok: true, message: settings.dataDir };

  const pluginsTxt: Check = !settings.pluginsTxtDir
    ? { ok: false, message: "No folder set." }
    : isDir(settings.pluginsTxtDir)
      ? { ok: true, message: settings.pluginsTxtDir }
      : { ok: false, message: "Folder not found. Start Fallout 4 once." };

  return { game, data, pluginsTxt, ok: game.ok && data.ok };
}

export function listDownloads(
  dir: string,
): { name: string; sizeBytes: number; kind: string; mtimeMs: number }[] {
  if (!dir || !existsSync(dir)) return [];
  const found: { name: string; sizeBytes: number; kind: string; mtimeMs: number }[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const lower = entry.name.toLowerCase();
    const kind = lower.endsWith(".zip")
      ? "zip"
      : lower.endsWith(".7z")
        ? "7z"
        : lower.endsWith(".rar")
          ? "rar"
          : "";
    if (!kind) continue;
    const path = join(dir, entry.name);
    const stat = statSync(path);
    found.push({ name: entry.name, sizeBytes: stat.size, kind, mtimeMs: stat.mtimeMs });
  }
  // The newest archive sits at the bottom, so installs read top to bottom.
  return found.sort((a, b) => a.mtimeMs - b.mtimeMs || a.name.localeCompare(b.name));
}
