import {
  copyFileSync,
  existsSync,
  mkdirSync,
  constants,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { join, basename, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createWriteStream } from "node:fs";
import { net } from "electron";
import { installScriptExtender, ROOT_DIR, type ModInfo } from "./mods";
import { folders, type Settings } from "./instance";
import { writeMeta } from "./downloadmeta";
import { resourcePath } from "./resources";
import { gameById, gameExeFor, type GameDef } from "./games";

const API = "https://api.nexusmods.com/v1";
const NEXUS_GAME = "fallout4";
const NEXUS_MOD = "42147";
export const F4SE_MOD_NAME = "Fallout 4 Script Extender (F4SE)";

type NexusFile = {
  file_id: number;
  name: string;
  mod_version: string;
  file_name: string;
  category_name: string;
  uploaded_time: string;
};

export type F4seResult = {
  /** The loader to start. */
  loader: string;
  /** The loader files this launch put in the game folder. */
  added: string[];
  /** The mod that was added, if the app downloaded it. */
  installed: string;
  /** The build that was added, for example "0.7.9". */
  version: string;
  /** The archive name in the downloads folder. */
  archive: string;
  /** The game version that the build matches. */
  runtime: string;
};

/** The game version, for example "1.11.240". The Script Extender needs an exact match. */
export function gameRuntime(gameDir: string, exeName = "Fallout4.exe"): string {
  const exe = join(gameDir, exeName);
  if (!existsSync(exe)) return "";
  const script = `(Get-Item -LiteralPath '${exe.replace(/'/g, "''")}').VersionInfo.FileVersion`;
  const run = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    encoding: "utf8",
    timeout: 15000,
    windowsHide: true,
  });
  const match = String(run.stdout ?? "").match(/(\d+\.\d+\.\d+)/);
  return match ? match[1] : "";
}

function modWithLoader(mods: ModInfo[], game: GameDef): ModInfo | undefined {
  return mods.findLast(
    (mod) =>
      existsSync(join(mod.path, game.loader)) ||
      existsSync(join(mod.path, ROOT_DIR, game.loader)),
  );
}

// Only files created by this run may be removed, even if an existing file is identical.
function copyTemporary(from: string, dest: string, added: string[]): void {
  if (existsSync(dest)) return;
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(from, dest, constants.COPYFILE_EXCL);
  added.push(dest);
}

function placeLoader(
  modPath: string,
  gameDir: string,
  game: GameDef,
): { loader: string; added: string[] } {
  const added: string[] = [];
  const pattern = new RegExp(`^${game.loaderStem}.*\\.(exe|dll)$`, "i");
  const loader = join(gameDir, game.loader);
  try {
    for (const dir of [join(modPath, ROOT_DIR), modPath]) {
      if (!existsSync(dir)) continue;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isFile() || !pattern.test(entry.name)) continue;
        copyTemporary(join(dir, entry.name), join(gameDir, entry.name), added);
      }
    }
    if (!existsSync(loader)) throw new Error(`The Script Extender has no ${game.loader}.`);
    return { loader, added };
  } catch (error) {
    clearLoader(added);
    throw error;
  }
}

/**
 * Copy the game root files of the enabled mods beside Fallout4.exe for a run.
 * The mods come top to bottom, so the bottom mod wins a shared file, like a
 * Data file. A file that is already there is the user's, so
 * it stays. The copies come out again when the game stops.
 */
export function placeRootFiles(mods: ModInfo[], gameDir: string): string[] {
  const winners = new Map<string, { from: string; dest: string }>();
  for (const mod of mods) {
    for (const rel of mod.rootFiles) {
      const clean = rel.replace(/\\/g, "/");
      const from = join(mod.path, ROOT_DIR, clean.replace(/\//g, "\\"));
      const dest = join(gameDir, clean.replace(/\//g, "\\"));
      winners.set(dest.toLowerCase(), { from, dest });
    }
  }
  const added: string[] = [];
  try {
    for (const { from, dest } of winners.values()) copyTemporary(from, dest, added);
    return added;
  } catch (error) {
    clearLoader(added);
    throw error;
  }
}

/** Take the loader files out again, so the game folder keeps no extra copy. */
export function clearLoader(added: string[]): void {
  if (!added.length) return;
  // Windows can hold a DLL for a moment after the game closes, so keep trying
  // until every file is gone instead of giving up after a few seconds.
  let left = [...added];
  let tries = 0;
  const remove = (): void => {
    left = left.filter((path) => {
      try {
        if (!existsSync(path)) return false;
        rmSync(path, { force: true });
      } catch {
        return true;
      }
      return existsSync(path);
    });
    tries += 1;
    if (left.length && tries < 20) setTimeout(remove, 700);
  };
  remove();
}

async function apiGet<T>(path: string, key: string): Promise<T> {
  let response: Response;
  try {
    response = await net.fetch(`${API}${path}`, {
      headers: { apikey: key, Accept: "application/json" },
      cache: "no-store",
    });
  } catch {
    throw new Error("Cannot reach Nexus Mods. Check your connection.");
  }
  if (response.status === 401) throw new Error("Nexus Mods does not accept your API key.");
  if (response.status === 403) {
    throw new Error(
      "Nexus Mods needs a Premium account to give the Script Extender without the website.",
    );
  }
  if (!response.ok) throw new Error(`Nexus Mods answered ${response.status}.`);
  return (await response.json()) as T;
}

/** Download one Nexus file into the downloads folder. */
async function downloadFile(file: NexusFile, dir: string, key: string): Promise<string> {
  const links = await apiGet<{ URI: string }[]>(
    `/games/${NEXUS_GAME}/mods/${NEXUS_MOD}/files/${file.file_id}/download_link.json`,
    key,
  );
  const url = Array.isArray(links) ? links[0]?.URI : "";
  if (!url) throw new Error("Nexus Mods gave no download link.");

  const name = basename(String(file.file_name ?? "").replace(/[\\/:*?"<>|]/g, "-"));
  if (!name) throw new Error("The file has no name.");
  mkdirSync(dir, { recursive: true });
  let path = join(dir, name);
  for (let i = 1; existsSync(path); i++) path = join(dir, `${i}-${name}`);

  let response: Response;
  try {
    response = await net.fetch(url, { cache: "no-store" });
  } catch {
    throw new Error("The Nexus download server did not answer.");
  }
  if (!response.ok || !response.body) throw new Error(`The download failed (${response.status}).`);

  try {
    await pipeline(Readable.fromWeb(response.body as never), createWriteStream(path));
  } catch (error) {
    rmSync(path, { force: true });
    throw error;
  }
  return path;
}

/** True when the archive holds f4se_<game version>.dll. */
function matchesRuntime(archive: string, runtime: string): boolean {
  const seven = resourcePath("bin", "7zr.exe");
  if (!existsSync(seven)) return true;
  const run = spawnSync(seven, ["l", "-ba", archive], {
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (run.status !== 0) return true;
  const wanted = `f4se_${runtime.replace(/\./g, "_")}.dll`.toLowerCase();
  return String(run.stdout ?? "").toLowerCase().includes(wanted);
}

/**
 * Stage an enabled extender, or install a missing F4SE without starting it.
 * A copy that the user put in the game folder is used as it is.
 */
export async function ensureScriptExtender(options: {
  root: string;
  settings: Settings;
  mods: ModInfo[];
  enabledMods?: ModInfo[];
  apiKey: string;
  gameDir?: string;
  gameId?: string;
  onStatus?: (text: string) => void;
}): Promise<F4seResult> {
  const { root, mods } = options;
  const game = gameById(options.gameId || options.settings.gameId || "fallout4");
  const gameDir = options.gameDir || options.settings.gameDir;
  if (!gameDir) throw new Error("Set the game folder in Setup first.");

  const own = modWithLoader(options.enabledMods ?? mods, game);
  if (own) {
    const placed = placeLoader(own.path, gameDir, game);
    return {
      loader: placed.loader,
      added: placed.added,
      installed: "",
      version: "",
      archive: "",
      runtime: "",
    };
  }

  const manual = join(gameDir, game.loader);
  if (existsSync(manual)) {
    return { loader: manual, added: [], installed: "", version: "", archive: "", runtime: "" };
  }

  // Only Fallout 4 can fetch its Script Extender from Nexus on its own. Other
  // games start with their own program, or with a Script Extender mod.
  if (game.id !== "fallout4") {
    return {
      loader: existsSync(gameExeFor(game, gameDir, existsSync)) ? gameExeFor(game, gameDir, existsSync) : "",
      added: [],
      installed: "",
      version: "",
      archive: "",
      runtime: "",
    };
  }

  const disabled = modWithLoader(mods, game);
  if (disabled) throw new Error(`Enable ${disabled.name} in this profile before launching.`);

  const key = options.apiKey.trim();
  if (!key) {
    throw new Error(
      "Add your Nexus Mods API key in Settings so the app can get the Script Extender.",
    );
  }

  const runtime = gameRuntime(gameDir, game.exe);
  options.onStatus?.("Looking for the Script Extender…");

  const list = await apiGet<{ files: NexusFile[] }>(
    `/games/${NEXUS_GAME}/mods/${NEXUS_MOD}/files.json`,
    key,
  );
  const candidates = (list.files ?? [])
    .filter((file) => /script extender/i.test(file.name) && /\.7z$/i.test(file.file_name ?? ""))
    .sort((a, b) => String(b.uploaded_time).localeCompare(String(a.uploaded_time)));

  if (!candidates.length) throw new Error("Nexus Mods has no Script Extender file.");

  const downloadsDir = folders(root).downloads;
  for (const file of candidates.slice(0, 12)) {
    options.onStatus?.(`Getting Script Extender ${file.mod_version}…`);
    const archive = await downloadFile(file, downloadsDir, key);

    if (runtime && !matchesRuntime(archive, runtime)) {
      rmSync(archive, { force: true });
      continue;
    }

    const info = installScriptExtender(archive, folders(root).mods);
    writeMeta(downloadsDir, basename(archive), {
      title: F4SE_MOD_NAME,
      version: file.mod_version,
      source: "nexus",
    });

    // Installation ends here. Stage binaries only on the next explicit launch.
    return {
      loader: info.loader,
      added: [],
      installed: info.mod,
      version: file.mod_version,
      archive: basename(archive),
      runtime,
    };
  }

  throw new Error(
    `There is no Script Extender build for game version ${runtime || "unknown"}. Update the game, or install the Script Extender yourself.`,
  );
}

/** The size of a folder, for the log. */
export function folderSize(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}
