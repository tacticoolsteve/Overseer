import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { OrderEntry } from "./plugins";
import type { ModInfo } from "./mods";
import type { Settings } from "./instance";
import { folders } from "./instance";
import { lootExe } from "./resources";
import { buildVfsConfig, writePluginsTxt } from "./vfs";
import { spawn } from "node:child_process";
import { toolPath } from "./resources";

export type LootResult = {
  ok: boolean;
  order: OrderEntry[];
  message: string;
  log: string;
};

/** Run LOOT inside the virtual file system so it sees the mod plugins, then read the result. */
export async function sortWithLoot(options: {
  root: string;
  settings: Settings;
  enabledMods: ModInfo[];
  plugins: OrderEntry[];
}): Promise<LootResult> {
  const exe = lootExe();
  if (!existsSync(exe)) {
    return { ok: false, order: options.plugins, message: "LOOT is not in this copy of the app.", log: "" };
  }
  const host = toolPath("VaultVfsHost.exe");
  if (!existsSync(host)) {
    return { ok: false, order: options.plugins, message: "The VFS host is missing.", log: "" };
  }

  const lootData = join(folders(options.root).data, "loot");
  mkdirSync(lootData, { recursive: true });

  writePluginsTxt(options.settings, options.plugins, folders(options.root).backups);

  const logFile = join(folders(options.root).logs, "loot.log");
  const config = buildVfsConfig({
    root: options.root,
    settings: options.settings,
    enabledMods: options.enabledMods,
    plugins: options.plugins,
    executable: exe,
    extraArguments: `--game=Fallout4 --game-path="${options.settings.gameDir}" --auto-sort --loot-data-path="${lootData}"`,
    log: logFile,
  });

  const code = await new Promise<number>((resolvePromise) => {
    const child = spawn(host, [config], { windowsHide: true, stdio: "ignore" });
    const timer = setTimeout(() => child.kill(), 240000);
    child.on("exit", (exitCode) => {
      clearTimeout(timer);
      resolvePromise(exitCode ?? -1);
    });
    child.on("error", () => {
      clearTimeout(timer);
      resolvePromise(-1);
    });
  });

  const log = readText(logFile);
  const pluginsFile = join(options.settings.pluginsTxtDir, "plugins.txt");
  if (!existsSync(pluginsFile)) {
    return { ok: false, order: options.plugins, message: `LOOT did not finish (code ${code}).`, log };
  }

  const raw = readFileSync(pluginsFile, "utf8");
  const order: OrderEntry[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const text = line.trim();
    if (!text || text.startsWith("#")) continue;
    const active = text.startsWith("*");
    const name = (active ? text.slice(1) : text).trim();
    if (!/\.(esm|esp|esl)$/i.test(name)) continue;
    order.push({ name, active });
  }

  if (!order.length) {
    return { ok: false, order: options.plugins, message: "LOOT returned an empty load order.", log };
  }

  return { ok: true, order, message: `LOOT sorted ${order.length} plugins.`, log };
}

function readText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

/** Sort without external tools: masters first, game files in base order. */
export function sortBuiltin(
  plugins: OrderEntry[],
  mastersOf: (name: string) => string[],
): OrderEntry[] {
  const byName = new Map(plugins.map((entry) => [entry.name.toLowerCase(), entry]));
  const order: string[] = [];
  const state = new Map<string, "visiting" | "done">();

  const visit = (entry: OrderEntry) => {
    const key = entry.name.toLowerCase();
    if (state.get(key) === "done" || state.get(key) === "visiting") return;
    state.set(key, "visiting");
    for (const master of mastersOf(entry.name)) {
      const found = byName.get(master.toLowerCase());
      if (found && found.active) visit(found);
    }
    state.set(key, "done");
    order.push(entry.name);
  };

  for (const entry of plugins) {
    if (entry.active) visit(entry);
  }

  const sorted = order.map((name) => byName.get(name.toLowerCase())!).filter(Boolean);
  const inactive = plugins.filter((entry) => !entry.active);
  return [...sorted, ...inactive];
}
