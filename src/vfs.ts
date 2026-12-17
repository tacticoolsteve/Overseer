import { copyFileSync, existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import type { OrderEntry } from "./plugins";
import type { ModInfo } from "./mods";
import { contentRoot } from "./mods";
import type { Settings } from "./instance";
import { folders } from "./instance";
import { exeArch, vfsHost, usvfsDll, type VfsArch } from "./resources";
import { gameById, gameExeFor, type GameDef } from "./games";

const VFS_INSTANCE = "Overseer";

export type LaunchOptions = {
  root: string;
  settings: Settings;
  plugins: OrderEntry[];
  /** Lowest priority first. */
  enabledMods: ModInfo[];
  game?: GameDef;
  executable?: string;
  extraArguments?: string;
  log?: string;
};

function timestamp(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

function backupFile(file: string, backupsDir: string, label: string): string {
  if (!existsSync(file)) return "";
  mkdirSync(backupsDir, { recursive: true });
  const out = join(backupsDir, `${label}-${timestamp()}.txt`);
  copyFileSync(file, out);
  return out;
}

/** The real file for a plugin: the top enabled mod copy first, then the game Data folder. */
function pluginFile(name: string, settings: Settings, enabledMods: ModInfo[]): string {
  for (let index = enabledMods.length - 1; index >= 0; index -= 1) {
    const file = join(contentRoot(enabledMods[index].path).root, name);
    if (existsSync(file)) return file;
  }
  const own = join(settings.dataDir, name);
  return existsSync(own) ? own : "";
}

/** Older games order plugins by file time, so stamp the active plugins in order. */
function stampPluginOrder(
  settings: Settings,
  active: OrderEntry[],
  enabledMods: ModInfo[],
): void {
  const base = Date.UTC(2020, 0, 1) / 1000;
  active.forEach((entry, index) => {
    const file = pluginFile(entry.name, settings, enabledMods);
    if (!file) return;
    try {
      utimesSync(file, base + index * 2, base + index * 2);
    } catch {
      /* a read-only file keeps its own time */
    }
  });
}

/** The game reads plugins.txt from LocalAppData. Back it up, then write the profile order. */
export function writePluginsTxt(
  settings: Settings,
  plugins: OrderEntry[],
  backupsDir: string,
  game: GameDef = gameById(settings.gameId || "fallout4"),
  enabledMods: ModInfo[] = [],
): { path: string; backup: string; written: number } {
  if (!settings.pluginsTxtDir) throw new Error("Set the game plugins folder in Setup first.");
  const target = join(settings.pluginsTxtDir, "plugins.txt");
  const backup = backupFile(target, backupsDir, "plugins");
  const active = plugins.filter((entry) => entry.active);
  const star = game.pluginFormat === "star";
  // Modern games mark active plugins with a star; older games list active names only.
  const lines = star
    ? plugins.map((entry) => `${entry.active ? "*" : ""}${entry.name}`)
    : active.map((entry) => entry.name);
  mkdirSync(settings.pluginsTxtDir, { recursive: true });
  writeFileSync(target, lines.join("\r\n") + (lines.length ? "\r\n" : ""), "utf8");
  if (!star) {
    // Mod tools keep the full order in loadorder.txt beside plugins.txt.
    const orderFile = join(settings.pluginsTxtDir, "loadorder.txt");
    backupFile(orderFile, backupsDir, "loadorder");
    const orderLines = plugins.map((entry) => entry.name);
    writeFileSync(orderFile, orderLines.join("\r\n") + (orderLines.length ? "\r\n" : ""), "utf8");
  }
  if (game.pluginOrder === "time") stampPluginOrder(settings, active, enabledMods);
  return { path: target, backup, written: active.length };
}

function configPath(root: string): string {
  return join(folders(root).logs, "vfs-last.txt");
}

/** The program the VFS host starts, and the game program it waits for. */
function startTarget(options: LaunchOptions): { start: string; gameExe: string; game: GameDef } {
  const game = options.game ?? gameById(options.settings.gameId || "fallout4");
  const gameExe = gameExeFor(game, options.settings.gameDir, existsSync);
  const loader = join(options.settings.gameDir, game.loader);
  const start = options.executable || (existsSync(loader) ? loader : gameExe);
  return { start, gameExe, game };
}

/**
 * Build the VFS config: every enabled mod folder on top of the game's Data folder,
 * lowest priority first, then the overwrite folder so game writes land there.
 */
export function buildVfsConfig(options: LaunchOptions): string {
  const { root, settings, enabledMods } = options;
  if (!settings.dataDir) throw new Error("Set the game Data folder in Setup first.");
  const { start, gameExe, game } = startTarget(options);
  const arch: VfsArch = exeArch(start);
  const dll = usvfsDll(arch);
  if (!existsSync(dll)) throw new Error("The virtual file system file is missing (usvfs_x64.dll).");

  const lines: string[] = [
    `instance=${VFS_INSTANCE}`,
    `dll=${dll}`,
    `log=${options.log ?? join(folders(root).logs, `vfs-${timestamp()}.log`)}`,
  ];

  lines.push(`executable=${start}`);
  lines.push(`arguments=${options.extraArguments ?? ""}`);
  lines.push(`cwd=${settings.gameDir}`);
  lines.push(`process=${basename(gameExe, extname(gameExe))}`);
  lines.push(`game=${game.id}`);

  for (const mod of enabledMods) {
    const content = contentRoot(mod.path);
    lines.push(`map=${content.root}|${settings.dataDir}|0`);
  }

  const overwrite = folders(root).overwrite;
  mkdirSync(overwrite, { recursive: true });
  lines.push(`map=${overwrite}|${settings.dataDir}|1`);

  const file = configPath(root);
  mkdirSync(folders(root).logs, { recursive: true });
  writeFileSync(file, lines.join("\r\n") + "\r\n", "utf8");
  return file;
}

export type LaunchResult = {
  ok: boolean;
  pid: number;
  config: string;
  pluginsPath: string;
  backup: string;
  message: string;
};

/** Start a program inside the virtual file system. The host waits for it to exit. */
export function startVfs(options: LaunchOptions): { child: ChildProcess; result: LaunchResult } {
  const arch: VfsArch = exeArch(startTarget(options).start);
  const host = vfsHost(arch);
  if (!existsSync(host)) throw new Error("The VFS host is missing from the app folder.");

  const config = buildVfsConfig(options);
  const pluginInfo = writePluginsTxt(
    options.settings,
    options.plugins,
    folders(options.root).backups,
    options.game ?? gameById(options.settings.gameId || "fallout4"),
    options.enabledMods,
  );

  const child = spawn(host, [config], {
    cwd: options.root,
    windowsHide: true,
    stdio: "ignore",
  });

  return {
    child,
    result: {
      ok: true,
      pid: child.pid ?? 0,
      config,
      pluginsPath: pluginInfo.path,
      backup: pluginInfo.backup,
      message: `${options.enabledMods.length} mods are on top of the game folder for this run.`,
    },
  };
}

export function readLog(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}
