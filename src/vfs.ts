import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import type { OrderEntry } from "./plugins";
import type { ModInfo } from "./mods";
import { contentRoot } from "./mods";
import type { Settings } from "./instance";
import { folders } from "./instance";
import { toolPath, usvfsDll } from "./resources";

const VFS_INSTANCE = "VaultManager";

export type LaunchOptions = {
  root: string;
  settings: Settings;
  plugins: OrderEntry[];
  /** Lowest priority first. */
  enabledMods: ModInfo[];
  executable?: string;
  extraArguments?: string;
  log?: string;
};

function timestamp(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

/** The game reads plugins.txt from LocalAppData. Back it up, then write the profile order. */
export function writePluginsTxt(
  settings: Settings,
  plugins: OrderEntry[],
  backupsDir: string,
): { path: string; backup: string; written: number } {
  if (!settings.pluginsTxtDir) throw new Error("Set the game plugins folder in Setup first.");
  const target = join(settings.pluginsTxtDir, "plugins.txt");
  let backup = "";
  if (existsSync(target)) {
    mkdirSync(backupsDir, { recursive: true });
    backup = join(backupsDir, `plugins-${timestamp()}.txt`);
    copyFileSync(target, backup);
  }
  const lines = plugins.map((entry) => `${entry.active ? "*" : ""}${entry.name}`);
  mkdirSync(settings.pluginsTxtDir, { recursive: true });
  writeFileSync(target, lines.join("\r\n") + (lines.length ? "\r\n" : ""), "utf8");
  return { path: target, backup, written: plugins.filter((entry) => entry.active).length };
}

function configPath(root: string): string {
  return join(folders(root).logs, "vfs-last.txt");
}

/**
 * Build the VFS config: every enabled mod folder on top of the game's Data folder,
 * lowest priority first, then the overwrite folder so game writes land there.
 */
export function buildVfsConfig(options: LaunchOptions): string {
  const { root, settings, enabledMods } = options;
  const dll = usvfsDll();
  if (!existsSync(dll)) throw new Error("The virtual file system file is missing (usvfs_x64.dll).");
  if (!settings.dataDir) throw new Error("Set the game Data folder in Setup first.");

  const lines: string[] = [
    `instance=${VFS_INSTANCE}`,
    `dll=${dll}`,
    `log=${options.log ?? join(folders(root).logs, `vfs-${timestamp()}.log`)}`,
  ];

  const executable = options.executable ?? join(settings.gameDir, "Fallout4.exe");
  const f4se = join(settings.gameDir, "f4se_loader.exe");
  const start = options.executable ?? (existsSync(f4se) ? f4se : executable);

  lines.push(`executable=${start}`);
  lines.push(`arguments=${options.extraArguments ?? ""}`);
  lines.push(`cwd=${settings.gameDir}`);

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
  const host = toolPath("VaultVfsHost.exe");
  if (!existsSync(host)) throw new Error("The VFS host is missing from the app folder.");

  const config = buildVfsConfig(options);
  const pluginInfo = writePluginsTxt(options.settings, options.plugins, folders(options.root).backups);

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
