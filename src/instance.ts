import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { GAMES, gameById, isGameId, themeForGame, type GameDef, type GameTheme } from "./games";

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

/** The Light and Dark colours of each game theme, the same as style.css. */
export const THEME_PALETTES: Record<GameTheme, { light: Palette; dark: Palette }> = {
  "vault-tec": {
    light: { ...VAULT_TEC_LIGHT },
    dark: { ...VAULT_TEC_DARK },
  },
  nordic: {
    light: {
      background: "#edf0f3",
      surface: "#ffffff",
      elevated: "#e3e9ef",
      accent: "#46647d",
      text: "#202d3a",
      mutedText: "#657789",
      border: "#c4cfda",
    },
    dark: {
      background: "#11151a",
      surface: "#1c222a",
      elevated: "#29333e",
      accent: "#b9c8d6",
      text: "#e6edf4",
      mutedText: "#8999a9",
      border: "#374450",
    },
  },
  imperial: {
    light: {
      background: "#f2e8d4",
      surface: "#fff8e9",
      elevated: "#ede0c7",
      accent: "#896025",
      text: "#392c1d",
      mutedText: "#857359",
      border: "#d2be9a",
    },
    dark: {
      background: "#1c1712",
      surface: "#292119",
      elevated: "#3b3024",
      accent: "#d9b779",
      text: "#f1e3ca",
      mutedText: "#b19d80",
      border: "#514332",
    },
  },
  constellation: {
    light: {
      background: "#f0eee7",
      surface: "#fcfbf7",
      elevated: "#e8e3d8",
      accent: "#497d9d",
      text: "#26384a",
      mutedText: "#687786",
      border: "#c9cdd0",
    },
    dark: {
      background: "#151d23",
      surface: "#202c35",
      elevated: "#2b3943",
      accent: "#497d9d",
      text: "#f0e8d7",
      mutedText: "#92a4b4",
      border: "#354858",
    },
  },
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
let workspacePath = "";

/** The install folder. Settings, updates and window state live here. */
export function setRoot(path: string): void {
  rootPath = path;
  workspacePath = "";
}

export function installRoot(): string {
  return rootPath;
}

/** The active game folder that holds mods, downloads, profiles and logs. */
export function setWorkspace(path: string): void {
  workspacePath = path;
}

export function gameWorkspace(gameId: string, root = rootPath): string {
  return join(root, gameById(gameId).folder);
}

export function appRoot(): string {
  return workspacePath || rootPath;
}

/** Folder names for a game copy outside Steam that sits in the install folder. */
const STOCK_GAME_FOLDERS = ["stock game", "game root"];
const GAME_FOLDER_NAME_ERROR = "Name The Game Folder Stock Game Or Game Root.";

/** The error for a game folder that would collide with the game switch folders, or "". */
export function gameFolderError(gameDir: string, root = installRoot()): string {
  if (!gameDir || !root) return "";
  const target = resolve(gameDir);
  const base = resolve(root);
  if (target.toLowerCase() === base.toLowerCase()) return GAME_FOLDER_NAME_ERROR;
  if (dirname(target).toLowerCase() !== base.toLowerCase()) return "";
  if (STOCK_GAME_FOLDERS.includes(basename(target).toLowerCase())) return "";
  return GAME_FOLDER_NAME_ERROR;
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
  return join(rootPath || root, "data", "settings.json");
}

export type GameRecord = {
  gameDir: string;
  dataDir: string;
  pluginsTxtDir: string;
  myGamesDir: string;
};

type Store = {
  activeGame: string;
  setupDone: boolean;
  theme: string;
  themePreset: string;
  scale: number;
  rowSize: string;
  customLight: Palette;
  customDark: Palette;
  updateFeed: string;
  nexusApiKey: string;
  fomodAutoPick: boolean;
  games: Record<string, GameRecord>;
};

function layoutDefaults(game: GameDef): GameRecord {
  const home = homeFolders(game);
  return { gameDir: "", dataDir: "", pluginsTxtDir: home.localAppData, myGamesDir: home.myGames };
}

function recordOr(value: unknown, game: GameDef): GameRecord {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const defaults = layoutDefaults(game);
  return {
    gameDir: String(raw.gameDir ?? "").trim(),
    dataDir: String(raw.dataDir ?? "").trim(),
    pluginsTxtDir: String(raw.pluginsTxtDir ?? defaults.pluginsTxtDir).trim(),
    myGamesDir: String(raw.myGamesDir ?? defaults.myGamesDir).trim(),
  };
}

function readRawSettings(root: string): Record<string, unknown> | null {
  const file = settingsFile(root);
  if (!existsSync(file)) return null;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function emptyStore(): Store {
  const base = emptySettings();
  return {
    activeGame: "",
    setupDone: false,
    theme: base.theme,
    themePreset: base.themePreset,
    scale: base.scale,
    rowSize: base.rowSize,
    customLight: base.customLight,
    customDark: base.customDark,
    updateFeed: "",
    nexusApiKey: "",
    fomodAutoPick: false,
    games: {},
  };
}

/** Read the settings file, including the single game format of 0.25 and older. */
function storeFrom(root = appRoot()): Store {
  const base = emptyStore();
  const raw = readRawSettings(root);
  if (!raw) return base;

  const rawGames = raw.games && typeof raw.games === "object" ? (raw.games as Record<string, unknown>) : null;
  const legacy = !rawGames;
  const games: Record<string, GameRecord> = {};
  if (rawGames) {
    for (const game of GAMES) {
      if (Object.prototype.hasOwnProperty.call(rawGames, game.id)) games[game.id] = recordOr(rawGames[game.id], game);
    }
  }

  const legacyMigrated = raw.setupDone === undefined && Boolean(String(raw.gameDir ?? "").trim());
  const legacyDone = raw.setupDone === true || legacyMigrated;
  if (legacy) {
    const saved = String(raw.gameId ?? "").trim().toLowerCase();
    const gameId = isGameId(saved) ? saved : legacyDone ? "fallout4" : "";
    if (gameId && (legacyDone || String(raw.gameDir ?? "").trim())) {
      const game = gameById(gameId);
      games[gameId] = recordOr(raw, game);
    }
  }

  const activeRaw = String(raw.activeGame ?? raw.gameId ?? "").trim().toLowerCase();
  let activeGame = isGameId(activeRaw) && games[activeRaw] ? activeRaw : "";
  if (legacy && legacyDone && !activeGame) activeGame = isGameId(activeRaw) ? activeRaw : "fallout4";
  const setupDone = (raw.setupDone === true || legacyMigrated || (legacy && legacyDone)) && Boolean(activeGame);
  if (setupDone && !games[activeGame]) games[activeGame] = layoutDefaults(gameById(activeGame));

  const rawPreset = String(raw.themePreset ?? "").trim().toLowerCase();
  const themePreset = THEME_PRESETS.includes(rawPreset) ? rawPreset : themeForGame(activeGame || "fallout4");
  return {
    activeGame,
    setupDone,
    theme: raw.theme === "dark" ? "dark" : "light",
    themePreset,
    scale: scaleOr(raw.scale, base.scale),
    rowSize: pickOr(raw.rowSize, ["compact", "normal", "roomy"], base.rowSize),
    customLight: paletteOr(raw.customLight, VAULT_TEC_LIGHT),
    customDark: paletteOr(raw.customDark, VAULT_TEC_DARK),
    updateFeed: String(raw.updateFeed ?? "").trim(),
    nexusApiKey: String(raw.nexusApiKey ?? "").trim(),
    fomodAutoPick: raw.fomodAutoPick === true,
    games,
  };
}

function writeStore(store: Store): void {
  const root = rootPath || appRoot();
  mkdirSync(join(root, "data"), { recursive: true });
  const out = {
    setupDone: store.setupDone,
    activeGame: store.activeGame,
    gameId: store.activeGame,
    games: store.games,
    theme: store.theme,
    themePreset: store.themePreset,
    scale: store.scale,
    rowSize: store.rowSize,
    customLight: store.customLight,
    customDark: store.customDark,
    updateFeed: store.updateFeed,
    nexusApiKey: store.nexusApiKey,
    fomodAutoPick: store.fomodAutoPick,
  };
  writeFileSync(settingsFile(root), JSON.stringify(out, null, 2) + "\n", "utf8");
}

function storeToSettings(store: Store): Settings {
  const game = gameById(store.activeGame || "fallout4");
  const record = store.activeGame ? store.games[store.activeGame] ?? layoutDefaults(game) : layoutDefaults(game);
  return {
    gameId: store.setupDone ? store.activeGame : "",
    setupDone: store.setupDone,
    ...record,
    updateFeed: store.updateFeed,
    nexusApiKey: store.nexusApiKey,
    theme: store.theme,
    themePreset: store.themePreset,
    scale: store.scale,
    rowSize: store.rowSize,
    customLight: store.customLight,
    customDark: store.customDark,
    fomodAutoPick: store.fomodAutoPick,
  };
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
  return storeToSettings(storeFrom(root));
}

export function saveSettings(root: string, input: Partial<Settings>): Settings {
  const store = storeFrom(root);
  const gameText = input.gameId === undefined ? store.activeGame : String(input.gameId ?? "").trim().toLowerCase();
  const gameId = isGameId(gameText) ? gameText : store.activeGame;
  const next: Store = {
    ...store,
    activeGame: gameId,
    setupDone: input.setupDone === undefined ? store.setupDone : Boolean(input.setupDone),
    updateFeed: input.updateFeed === undefined ? store.updateFeed : String(input.updateFeed ?? "").trim(),
    nexusApiKey: input.nexusApiKey === undefined ? store.nexusApiKey : String(input.nexusApiKey ?? "").trim(),
    theme: input.theme === undefined ? store.theme : String(input.theme).trim() === "dark" ? "dark" : "light",
    themePreset: pickOr(input.themePreset ?? store.themePreset, THEME_PRESETS, themeForGame(gameId || "fallout4")),
    scale: scaleOr(input.scale ?? store.scale, 100),
    rowSize: pickOr(input.rowSize ?? store.rowSize, ["compact", "normal", "roomy"], "normal"),
    customLight: paletteOr(input.customLight ?? store.customLight, VAULT_TEC_LIGHT),
    customDark: paletteOr(input.customDark ?? store.customDark, VAULT_TEC_DARK),
    fomodAutoPick: input.fomodAutoPick === undefined ? store.fomodAutoPick : Boolean(input.fomodAutoPick),
    games: { ...store.games },
  };
  const hasLayout = ["gameDir", "dataDir", "pluginsTxtDir", "myGamesDir"].some((key) => input[key as keyof Settings] !== undefined);
  if (gameId && hasLayout) {
    const game = gameById(gameId);
    const previous = next.games[gameId] ?? layoutDefaults(game);
    const record: GameRecord = {
      gameDir: input.gameDir === undefined ? previous.gameDir : String(input.gameDir ?? "").trim(),
      dataDir: input.dataDir === undefined ? previous.dataDir : String(input.dataDir ?? "").trim(),
      pluginsTxtDir: input.pluginsTxtDir === undefined ? previous.pluginsTxtDir : String(input.pluginsTxtDir ?? "").trim(),
      myGamesDir: input.myGamesDir === undefined ? previous.myGamesDir : String(input.myGamesDir ?? "").trim(),
    };
    // A picked game folder is enough: Data follows from it.
    if (input.gameDir !== undefined && input.dataDir === undefined) record.dataDir = record.gameDir ? dataDirFor(game, record.gameDir) : "";
    if (record.gameDir && !record.dataDir) record.dataDir = dataDirFor(game, record.gameDir);
    next.games[gameId] = record;
  }
  writeStore(next);
  return storeToSettings(next);
}

/** Store one game folder layout without changing the active game or the theme. */
export function saveGameLayout(root: string, gameId: string, layout: GameRecord): Settings {
  const store = storeFrom(root);
  if (!isGameId(gameId)) throw new Error("Pick a game first.");
  const game = gameById(gameId);
  const defaults = layoutDefaults(game);
  store.games[gameId] = {
    gameDir: String(layout.gameDir ?? "").trim(),
    dataDir: String(layout.dataDir ?? "").trim() || (layout.gameDir ? dataDirFor(game, String(layout.gameDir).trim()) : ""),
    pluginsTxtDir: String(layout.pluginsTxtDir ?? "").trim() || defaults.pluginsTxtDir,
    myGamesDir: String(layout.myGamesDir ?? "").trim() || defaults.myGamesDir,
  };
  writeStore(store);
  return storeToSettings(store);
}

/** Make a configured game the active workspace. The theme does not change. */
export function activateGame(root: string, gameId: string): Settings {
  const store = storeFrom(root);
  if (!isGameId(gameId) || !store.games[gameId]) throw new Error("Set Up This Game First.");
  store.activeGame = gameId;
  store.setupDone = true;
  writeStore(store);
  return storeToSettings(store);
}

export function configuredGames(root = appRoot()): { id: string; name: string; layout: GameRecord }[] {
  const store = storeFrom(root);
  return GAMES.filter((game) => Boolean(store.games[game.id])).map((game) => ({
    id: game.id,
    name: game.name,
    layout: store.games[game.id],
  }));
}

/** Move the 0.25 single game folders into that game's own folder. */
export function migrateLegacyData(root = rootPath): void {
  if (!root) return;
  const raw = readRawSettings(root);
  if (!raw) return;
  if (raw.games && typeof raw.games === "object") return;
  const store = storeFrom(root);
  const gameId = store.activeGame;
  if (!gameId || !store.games[gameId]) {
    writeStore(store);
    return;
  }
  if (store.setupDone || store.games[gameId].gameDir) {
    const workspace = gameWorkspace(gameId, root);
    const move = (from: string, to: string): void => {
      if (!existsSync(from)) return;
      if (!existsSync(to)) {
        mkdirSync(join(to, ".."), { recursive: true });
        renameSync(from, to);
        return;
      }
      try {
        for (const entry of readdirSync(from)) {
          const source = join(from, entry);
          const target = join(to, entry);
          if (!existsSync(target)) renameSync(source, target);
          else if (isDir(source) && isDir(target)) move(source, target);
        }
        rmSync(from, { recursive: true, force: true });
      } catch {
        /* keep a copy in place when a file is locked */
      }
    };
    for (const name of ["mods", "downloads", "profiles", "overwrite", "logs", "backups"]) {
      move(join(root, name), join(workspace, name));
    }
    for (const name of ["installs.json", "uninstalled.json", "hidden.json", "modtags.json", "active.txt", "install-remember.json"]) {
      move(join(root, "data", name), join(workspace, "data", name));
    }
  }
  writeStore(store);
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

/** Read the game folders fresh next time a setup window opens. */
export function resetGameCandidates(): void {
  candidateCache = null;
}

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

  // A game copy outside Steam can sit in the install folder as Stock Game or Game Root.
  const root = installRoot();
  if (root) {
    for (const name of ["Stock Game", "Game Root"]) {
      const dir = join(root, name);
      if (isDir(dir)) add(dir, "Overseer folder");
    }
  }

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
    if (gameFolderError(candidate.dir)) continue;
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
  if (!settings.setupDone || !settings.gameId) return settings;
  const game = gameById(settings.gameId);
  if (settings.gameDir && !gameFolderError(settings.gameDir, root)) {
    const layout = layoutFor(game, settings.gameDir);
    return saveSettings(root, { ...layout, gameId: game.id });
  }
  const found = detectGame(game.id);
  return saveSettings(root, {
    gameId: game.id,
    gameDir: found.gameDir,
    dataDir: found.dataDir,
    pluginsTxtDir: found.pluginsTxtDir || settings.pluginsTxtDir,
    myGamesDir: found.myGamesDir || settings.myGamesDir,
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

/** Folders in a tools directory, one folder for each installed tool. */
export function listTools(root: string): string[] {
  const dir = join(root, "tools");
  if (!root || !existsSync(dir)) return [];
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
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
