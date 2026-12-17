import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { GAMES, gameById, isGameId, themeForGame, type GameDef } from "./games";

export type Palette = {
  background: string;
  surface: string;
  elevated: string;
  accent: string;
  text: string;
  mutedText: string;
  border: string;
};

export type Settings = {
  gameId: string;
  setupDone: boolean;
  gameDir: string;
  dataDir: string;
  pluginsTxtDir: string;
  myGamesDir: string;
  updateFeed: string;
  nexusApiKey: string;
  theme: string;
  themePreset: string;
  scale: number;
  rowSize: string;
  customLight: Palette;
  customDark: Palette;
  fomodAutoPick: boolean;
};

/** The seven base colours of the Vault-Tec theme, the default custom palette. */
export const VAULT_TEC_LIGHT: Palette = {
  background: "#e8eff6",
  surface: "#ffffff",
  elevated: "#d5e3f2",
  accent: "#ffd447",
  text: "#153653",
  mutedText: "#5a7189",
  border: "#b8cce0",
};

export const VAULT_TEC_DARK: Palette = {
  background: "#080f08",
  surface: "#101c10",
  elevated: "#1a2d18",
  accent: "#39ff65",
  text: "#b6efb8",
  mutedText: "#659b65",
  border: "#284a28",
};

export const THEME_PRESETS = ["vault-tec", "nordic", "imperial", "constellation", "custom"];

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

/** The Data folder of a game inside its install folder. */
export function dataDirFor(game: GameDef, gameDir: string): string {
  return game.dataSubdir ? join(gameDir, ...game.dataSubdir.split("\\")) : join(gameDir, "Data");
}

export function emptySettings(): Settings {
  const home = homeFolders(gameById("fallout4"));
  return {
    gameId: "",
    setupDone: false,
    gameDir: "",
    dataDir: "",
    pluginsTxtDir: home.localAppData,
    myGamesDir: home.myGames,
    updateFeed: "",
    nexusApiKey: "",
    theme: "light",
    themePreset: "vault-tec",
    scale: 100,
    rowSize: "normal",
    customLight: { ...VAULT_TEC_LIGHT },
    customDark: { ...VAULT_TEC_DARK },
    fomodAutoPick: false,
  };
}

/** A pick from a short list, or the fallback. */
function pickOr(value: unknown, list: string[], fallback: string): string {
  const text = String(value ?? "").trim().toLowerCase();
  return list.includes(text) ? text : fallback;
}

/** A custom palette with every colour checked; missing keys come from the fallback. */
function paletteOr(value: unknown, fallback: Palette): Palette {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    background: hexOr(raw.background, fallback.background),
    surface: hexOr(raw.surface, fallback.surface),
    elevated: hexOr(raw.elevated, fallback.elevated),
    accent: hexOr(raw.accent, fallback.accent),
    text: hexOr(raw.text, fallback.text),
    mutedText: hexOr(raw.mutedText, fallback.mutedText),
    border: hexOr(raw.border, fallback.border),
  };
}

export function loadSettings(root = appRoot()): Settings {
  const file = settingsFile(root);
  const fallback = emptySettings();
  if (!existsSync(file)) return fallback;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<Settings> & Record<string, unknown>;
    // An install from before the game choice counts as done with Fallout 4.
    const savedGame = isGameId(raw.gameId) ? String(raw.gameId) : "";
    const migrated = raw.setupDone === undefined && Boolean(String(raw.gameDir ?? "").trim());
    const setupDone = raw.setupDone === true || migrated;
    const gameId = savedGame || (setupDone ? "fallout4" : "");
    const rawPreset = String(raw.themePreset ?? "").trim().toLowerCase();
    // The old Overseer theme is gone, so those picks move to the game theme.
    const themePreset = THEME_PRESETS.includes(rawPreset)
      ? rawPreset
      : themeForGame(gameId);
    return {
      gameId,
      setupDone,
      gameDir: String(raw.gameDir ?? ""),
      dataDir: String(raw.dataDir ?? ""),
      pluginsTxtDir: String(raw.pluginsTxtDir ?? fallback.pluginsTxtDir),
      myGamesDir: String(raw.myGamesDir ?? fallback.myGamesDir),
      updateFeed: String(raw.updateFeed ?? ""),
      nexusApiKey: String(raw.nexusApiKey ?? ""),
      theme: raw.theme === "dark" ? "dark" : "light",
      themePreset,
      scale: scaleOr(raw.scale, fallback.scale),
      rowSize: pickOr(raw.rowSize, ["compact", "normal", "roomy"], fallback.rowSize),
      customLight: paletteOr(raw.customLight, VAULT_TEC_LIGHT),
      customDark: paletteOr(raw.customDark, VAULT_TEC_DARK),
      fomodAutoPick: raw.fomodAutoPick === true,
    };
  } catch {
    return fallback;
  }
}

export function saveSettings(root: string, input: Partial<Settings>): Settings {
  const current = loadSettings(root);
  const gameText = input.gameId === undefined ? current.gameId : String(input.gameId ?? "").trim().toLowerCase();
  const gameId = isGameId(gameText) ? gameText : current.gameId;
  const game = gameById(gameId || "fallout4");
  const settings: Settings = {
    gameId,
    setupDone: input.setupDone === undefined ? current.setupDone : Boolean(input.setupDone),
    gameDir: String(input.gameDir ?? current.gameDir ?? "").trim(),
    dataDir: String(input.dataDir ?? current.dataDir ?? "").trim(),
    pluginsTxtDir: String(input.pluginsTxtDir ?? current.pluginsTxtDir ?? "").trim(),
    myGamesDir: String(input.myGamesDir ?? current.myGamesDir ?? "").trim(),
    updateFeed: String(input.updateFeed ?? current.updateFeed ?? "").trim(),
    nexusApiKey: String(input.nexusApiKey ?? current.nexusApiKey ?? "").trim(),
    theme: String(input.theme ?? current.theme ?? "light").trim() === "dark" ? "dark" : "light",
    themePreset: pickOr(
      input.themePreset ?? current.themePreset,
      THEME_PRESETS,
      themeForGame(gameId),
    ),
    scale: scaleOr(input.scale ?? current.scale, 100),
    rowSize: pickOr(input.rowSize ?? current.rowSize, ["compact", "normal", "roomy"], "normal"),
    customLight: paletteOr(input.customLight ?? current.customLight, VAULT_TEC_LIGHT),
    customDark: paletteOr(input.customDark ?? current.customDark, VAULT_TEC_DARK),
    fomodAutoPick: input.fomodAutoPick === undefined ? current.fomodAutoPick : Boolean(input.fomodAutoPick),
  };
  // A picked game folder is enough: Data follows from it.
  if (settings.gameDir && !settings.dataDir) settings.dataDir = dataDirFor(game, settings.gameDir);
  mkdirSync(join(root, "data"), { recursive: true });
  writeFileSync(settingsFile(root), JSON.stringify(settings, null, 2) + "\n", "utf8");
  return settings;
}

/** The game settings and save folders of one game. */
export function homeFolders(game: GameDef = gameById("fallout4")): {
  myGames: string;
  localAppData: string;
} {
  const profile = process.env.USERPROFILE ?? "";
  const local = process.env.LOCALAPPDATA ?? "";
  const oneDrive =
    process.env.OneDrive || process.env.OneDriveConsumer || process.env.OneDriveCommercial || "";

  const documents = [
    oneDrive ? join(oneDrive, "Documents") : "",
    profile ? join(profile, "Documents") : "",
  ].filter((dir): dir is string => Boolean(dir));

  const candidates = documents.map((dir) => join(dir, "My Games", game.homeFolder));
  const myGames = candidates.find((dir) => isDir(dir)) ?? candidates[0] ?? "";
  const localAppData =
    game.pluginsInData || !game.localFolder
      ? ""
      : local
        ? join(local, game.localFolder)
        : "";

  return { myGames, localAppData };
}

/** The folders and checks for a game folder the user picked. */
export function layoutFor(game: GameDef, gameDir: string, source = "Picked folder"): Detection {
  const home = homeFolders(game);
  const dir = gameDir.trim();
  const dataDir = dir ? dataDirFor(game, dir) : "";
  return {
    gameDir: dir,
    dataDir,
    pluginsTxtDir: game.pluginsInData ? dataDir : home.localAppData,
    myGamesDir: home.myGames,
    source,
  };
}

export type Detection = {
  gameDir: string;
  dataDir: string;
  pluginsTxtDir: string;
  myGamesDir: string;
  source: string;
};

type InstallCandidate = { dir: string; source: string };

let candidateCache: InstallCandidate[] | null = null;

function runPowerShell(script: string): string[] {
  try {
    const run = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      encoding: "utf8",
      timeout: 15000,
      windowsHide: true,
    });
    return String(run.stdout ?? "")
      .split(/\r?\n/)
      .map((one) => one.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function steamRoots(): string[] {
  const roots = runPowerShell("(Get-ItemProperty -Path 'HKCU:\\SOFTWARE\\Valve\\Steam' -ErrorAction SilentlyContinue).SteamPath");
  for (const dir of [
    process.env["ProgramFiles(x86)"] ? join(process.env["ProgramFiles(x86)"], "Steam") : "",
    process.env.ProgramFiles ? join(process.env.ProgramFiles, "Steam") : "",
    "C:\\Program Files (x86)\\Steam",
    "C:\\Program Files\\Steam",
  ]) {
    if (dir && isDir(dir)) roots.push(dir);
  }
  return [...new Set(roots.filter((dir) => isDir(dir)))];
}

function steamLibraries(steamDir: string): string[] {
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

function epicInstalls(): string[] {
  const found: string[] = [];
  const dirs = [
    "C:\\ProgramData\\Epic\\EpicGamesLauncher\\Data\\Manifests",
    process.env.ProgramData ? join(process.env.ProgramData, "Epic", "EpicGamesLauncher", "Data", "Manifests") : "",
  ].filter(Boolean);
  for (const dir of dirs) {
    if (!isDir(dir)) continue;
    try {
      for (const entry of readdirSync(dir)) {
        if (!entry.toLowerCase().endsWith(".item")) continue;
        try {
          const raw = JSON.parse(readFileSync(join(dir, entry), "utf8")) as {
            InstallLocation?: string;
          };
          const path = String(raw.InstallLocation ?? "").trim();
          if (path && isDir(path)) found.push(path);
        } catch {
          /* one bad manifest is skipped */
        }
      }
    } catch {
      /* ignore */
    }
  }
  return found;
}

function installCandidates(): InstallCandidate[] {
  if (candidateCache) return candidateCache;
  const list: InstallCandidate[] = [];
  const add = (dir: string, source: string): void => {
    const clean = dir.trim();
    if (!clean) return;
    if (list.some((one) => one.dir.toLowerCase() === clean.toLowerCase())) return;
    list.push({ dir: clean, source });
  };

  // Steam App IDs for every game, in one query.
  const ids = [...new Set(gameByIds().flatMap((game) => game.steamIds))];
  const script = `
    $ids = @(${ids.join(",")})
    foreach ($hive in @('HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall','HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall','HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall')) {
      foreach ($id in $ids) {
        $p = (Get-ItemProperty -Path (Join-Path $hive "Steam App $id") -ErrorAction SilentlyContinue).InstallLocation
        if ($p) { Write-Output $p }
      }
    }`;
  for (const dir of runPowerShell(script)) {
    if (isDir(dir)) add(dir, "Steam registry");
  }

  // GOG installs.
  const gog = runPowerShell(
    "Get-ChildItem 'HKLM:\\SOFTWARE\\WOW6432Node\\GOG.com\\Games' -ErrorAction SilentlyContinue | ForEach-Object { (Get-ItemProperty -Path $_.PSPath -ErrorAction SilentlyContinue).path }",
  );
  for (const dir of gog) {
    if (isDir(dir)) add(dir, "GOG registry");
  }

  // Epic installs.
  for (const dir of epicInstalls()) add(dir, "Epic library");

  // Steam libraries and their game folders.
  const commons: string[] = [];
  for (const steam of steamRoots()) {
    for (const root of steamLibraries(steam)) {
      const common = join(root, "steamapps", "common");
      if (isDir(common) && !commons.includes(common)) commons.push(common);
    }
  }
  for (const common of commons) {
    for (const game of gameByIds()) {
      for (const name of game.folders) {
        const dir = join(common, name);
        if (isDir(dir)) add(dir, "Steam library");
      }
    }
  }

  // Common GOG and custom library paths.
  for (const base of ["C:\\GOG Games", "D:\\GOG Games", "D:\\SteamLibrary\\steamapps\\common"]) {
    if (!isDir(base)) continue;
    for (const game of gameByIds()) {
      for (const name of game.folders) {
        const dir = join(base, name);
        if (isDir(dir)) add(dir, "Common path");
      }
    }
  }

  candidateCache = list;
  return list;
}

function gameByIds(): GameDef[] {
  return GAMES;
}

function looksLikeGame(game: GameDef, dir: string): boolean {
  if (!isDir(dir)) return false;
  const exe = existsSync(join(dir, game.exe)) || Boolean(game.altExe && existsSync(join(dir, ...game.altExe.split("\\"))));
  if (!exe) return false;
  return existsSync(join(dataDirFor(game, dir), game.mainPlugin));
}

/** Find the install folder of one game, or return empty paths. */
export function detectGame(gameId: string): Detection {
  const game = gameById(gameId);
  const home = homeFolders(game);
  const result: Detection = {
    gameDir: "",
    dataDir: "",
    pluginsTxtDir: home.localAppData,
    myGamesDir: home.myGames,
    source: "",
  };

  for (const candidate of installCandidates()) {
    if (!looksLikeGame(game, candidate.dir)) continue;
    result.gameDir = candidate.dir;
    result.dataDir = dataDirFor(game, candidate.dir);
    result.source = candidate.source;
    break;
  }
  return result;
}

/** First start: write the folders we can find for a game that is set up. */
export function ensureSettings(root = appRoot()): Settings {
  const settings = loadSettings(root);
  if (!settings.setupDone && !settings.gameId) return settings;
  if (settings.gameDir && isDir(settings.gameDir)) return settings;
  const game = gameById(settings.gameId || "fallout4");
  if (settings.gameDir) {
    return saveSettings(root, { ...layoutFor(game, settings.gameDir), updateFeed: settings.updateFeed });
  }
  const found = detectGame(game.id);
  return saveSettings(root, {
    gameDir: found.gameDir,
    dataDir: found.dataDir,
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
  const game = gameById(settings.gameId || "fallout4");
  const exeThere =
    Boolean(settings.gameDir) &&
    (existsSync(join(settings.gameDir, game.exe)) ||
      Boolean(game.altExe && existsSync(join(settings.gameDir, ...game.altExe.split("\\")))));

  const gameCheck: Check = !settings.gameDir
    ? { ok: false, message: "No game folder set." }
    : !exeThere
      ? { ok: false, message: `${game.exe} is not in this folder.` }
      : { ok: true, message: settings.gameDir };

  const dataCheck: Check = !settings.dataDir
    ? { ok: false, message: "No Data folder set." }
    : !existsSync(join(settings.dataDir, game.mainPlugin))
      ? { ok: false, message: `This folder has no ${game.mainPlugin}.` }
      : { ok: true, message: settings.dataDir };

  const pluginsTxt: Check = game.pluginsInData
    ? settings.dataDir && isDir(settings.dataDir)
      ? { ok: true, message: settings.dataDir }
      : { ok: false, message: "Folder not found." }
    : !settings.pluginsTxtDir
      ? { ok: false, message: "No folder set." }
      : isDir(settings.pluginsTxtDir)
        ? { ok: true, message: settings.pluginsTxtDir }
        : { ok: false, message: `Folder not found. Start ${game.name} once.` };

  return { game: gameCheck, data: dataCheck, pluginsTxt, ok: gameCheck.ok && dataCheck.ok };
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
