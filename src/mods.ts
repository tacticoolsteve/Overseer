import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { unzipTo } from "./zip";
import { resourcePath } from "./resources";
import { gameFolder } from "./installplan";

/**
 * Files that belong beside Fallout4.exe, not inside Data, sit in this folder of
 * the mod. The app copies them into the game folder for a run.
 */
export const ROOT_DIR = ".root";

export type ModInfo = {
  name: string;
  path: string;
  files: string[];
  plugins: string[];
  usesDataFolder: boolean;
  /** Files that go beside Fallout4.exe, relative to the root folder of the mod. */
  rootFiles: string[];
};

/** A mod keeps its files at the top, or inside a Data folder (how MO2 packs them). */
export function contentRoot(modPath: string): { root: string; usesDataFolder: boolean } {
  const data = join(modPath, "Data");
  if (existsSync(data) && statSync(data).isDirectory()) return { root: data, usesDataFolder: true };
  return { root: modPath, usesDataFolder: false };
}

/**
 * Read every file under a folder in one walk. With sizes on it also adds each
 * file's size, so the folder is walked and each file is read once.
 */
function walkInto(dir: string, withSizes: boolean): { files: string[]; sizeBytes: number } {
  const files: string[] = [];
  let sizeBytes = 0;
  const visit = (current: string, base: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const rel = base ? `${base}/${entry.name}` : entry.name;
      const full = join(current, entry.name);
      // The game root folder of a mod holds files for the game folder alone.
      if (!base && entry.isDirectory() && entry.name === ROOT_DIR) continue;
      if (entry.isDirectory()) {
        visit(full, rel);
      } else if (entry.isFile()) {
        files.push(rel);
        if (!withSizes) continue;
        try {
          sizeBytes += statSync(full).size;
        } catch {
          /* file vanished */
        }
      }
    }
  };
  visit(dir, "");
  return { files, sizeBytes };
}

function walk(dir: string): string[] {
  return walkInto(dir, false).files;
}

/**
 * The file list is what the app uses. Sizes are not read here: one stat for
 * every file made the list many times slower and nothing shows the number.
 */
export function modInfo(modPath: string): ModInfo {
  const content = contentRoot(modPath);
  const files = walk(content.root);
  return {
    name: basename(modPath),
    path: modPath,
    files,
    plugins: files.filter((file) => !file.includes("/") && /\.(esm|esp|esl)$/i.test(file)),
    usesDataFolder: content.usesDataFolder,
    rootFiles: existsSync(join(modPath, ROOT_DIR)) ? walk(join(modPath, ROOT_DIR)) : [],
  };
}

/**
 * The mod list is read again only when a mod folder may have changed. The
 * refresh button asks for a fresh read; a change in this app does the same.
 */
let modCache: { dir: string; at: number; generation: number; mods: ModInfo[] } | null = null;
let modGeneration = 0;
const MOD_CACHE_MS = 5000;

/** Forget the mod list. Call it after any change to the mods folder. */
export function invalidateModScan(): void {
  modGeneration += 1;
}

export function scanMods(modsDir: string, fresh = false): ModInfo[] {
  if (!modsDir || !existsSync(modsDir)) return [];
  const now = Date.now();
  if (
    !fresh &&
    modCache &&
    modCache.dir === modsDir &&
    modCache.generation === modGeneration &&
    now - modCache.at < MOD_CACHE_MS
  ) {
    return modCache.mods;
  }

  const mods: ModInfo[] = [];
  for (const entry of readdirSync(modsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    mods.push(modInfo(join(modsDir, entry.name)));
  }
  mods.sort((a, b) => a.name.localeCompare(b.name));
  modCache = { dir: modsDir, at: now, generation: modGeneration, mods };
  return mods;
}

/** Count and total size of the files in a folder. Used for the overwrite folder. */
export function folderStats(dir: string): { files: number; sizeBytes: number } {
  if (!dir || !existsSync(dir)) return { files: 0, sizeBytes: 0 };
  const { files, sizeBytes } = walkInto(dir, true);
  return { files: files.length, sizeBytes };
}

/** Every file path under a folder. Used to read the overwrite folder as a mod. */
export function folderFiles(dir: string): string[] {
  if (!dir || !existsSync(dir)) return [];
  return walk(dir);
}

/** The name the app gives the overwrite folder when it sits in a conflict list. */
export const OVERWRITE_NAME = "__overwrite";

/**
 * Pick the folder inside the unpacked archive that holds the mod files. A game
 * folder such as F4SE or Meshes stays where it is: the archive name around it
 * says nothing, and its own name is what the window must show.
 */
function findArchiveRoot(dir: string): string {
  const entries = readdirSync(dir, { withFileTypes: true });
  const only = entries.length === 1 && entries[0].isDirectory() ? entries[0].name : "";
  const wrap = only && !gameFolder(only) && !/^data$/i.test(only) ? join(dir, only) : dir;

  const data = join(wrap, "Data");
  if (existsSync(data) && statSync(data).isDirectory()) return data;
  return wrap;
}

function freeName(modsDir: string, wanted: string): string {
  const base = wanted || "Mod";
  let name = base;
  let index = 2;
  while (existsSync(join(modsDir, name))) name = `${base} (${index++})`;
  return name;
}

/** The console 7-Zip build. The full 7z.exe reads RAR; 7zr.exe is the fallback. */
function sevenZipTool(): string {
  for (const name of ["7z.exe", "7zr.exe"]) {
    const found = resourcePath("bin", name);
    if (existsSync(found)) return found;
  }
  throw new Error("The 7-Zip tool is missing from the app folder.");
}

export function unpack(archive: string, dest: string): string[] {
  const ext = extname(archive).toLowerCase();
  if (ext === ".zip") {
    const result = unzipTo(archive, dest);
    if (!result.files.length) throw new Error("The archive has no files in it.");
    return result.files;
  }
  if (ext === ".7z" || ext === ".rar") {
    const sevenZip = sevenZipTool();
    const run = spawnSync(sevenZip, ["x", archive, `-o${dest}`, "-y"], {
      windowsHide: true,
      encoding: "utf8",
    });
    if (run.status !== 0) {
      throw new Error(`7-Zip could not open the archive: ${(run.stderr || "").trim().split("\n")[0]}`);
    }
    const files = walk(dest);
    if (!files.length) throw new Error("The archive has no files in it.");
    return files;
  }
  throw new Error("Only .zip, .7z and .rar archives work.");
}

/** The start of a staging folder. A dot at the front keeps it out of the mod list. */
export const STAGING_PREFIX = ".staging-";

export type PreparedArchive = {
  /** The unpacked files. Keep it until the install is done or cancelled. */
  staging: string;
  /** The folder in the staging area that holds the mod files. */
  root: string;
  /** The folder name the mod gets. */
  wanted: string;
};

/** Unpack an archive next to the mods folder, but do not install it yet. */
export function prepareArchive(
  archivePath: string,
  modsDir: string,
  wantedName?: string,
): PreparedArchive {
  if (!existsSync(archivePath)) throw new Error(`Archive not found: ${archivePath}`);
  const archive = resolve(archivePath);

  mkdirSync(modsDir, { recursive: true });
  const staging = join(modsDir, `${STAGING_PREFIX}${Date.now()}`);
  unpack(archive, staging);
  const root = findArchiveRoot(staging);
  const wanted = wantedName?.trim() || basename(archive, extname(archive));
  return { staging, root, wanted };
}

/**
 * A fomod folder is only for the installer. The game never reads it, so the
 * install drops it and the mod folder holds game files alone.
 */
function dropFomod(modPath: string): void {
  for (const dir of [modPath, join(modPath, "Data"), join(modPath, ROOT_DIR)]) {
    rmSync(join(dir, "fomod"), { recursive: true, force: true });
  }
}

/** Move a prepared folder into the mods folder under its own name. */
export function adoptFolder(
  modsDir: string,
  root: string,
  wanted: string,
  replace = false,
): { mod: string; files: number; plugins: string[] } {
  const name = replace ? wanted : freeName(modsDir, wanted);
  const target = join(modsDir, name);
  if (replace) rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    renameSync(join(root, entry.name), join(target, entry.name));
  }
  dropFomod(target);

  invalidateModScan();
  const info = modInfo(target);
  return { mod: info.name, files: info.files.length, plugins: info.plugins };
}

/** Copy the files that the install window picked into a new mod folder. */
export function installFiles(
  root: string,
  pairs: { from: string; to: string; root?: boolean }[],
  modsDir: string,
  wanted: string,
  replace = false,
  dirs: { to: string; root?: boolean }[] = [],
): { mod: string; files: number; plugins: string[] } {
  const name = replace ? wanted : freeName(modsDir, wanted);
  const target = join(modsDir, name);
  if (replace) rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });

  // A file the game reads in Data goes to the mod. A file for the game folder
  // goes to the root folder of the mod, and a run copies it out.
  const place = (to: string, root: boolean): string =>
    join(target, root ? ROOT_DIR : "", to.replace(/\//g, "\\"));

  for (const pair of pairs) {
    const to = pair.to.replace(/\\/g, "/");
    // An archive must never write outside its own folder.
    if (!to || to.includes("..") || to.startsWith("/") || /^[a-z]:/i.test(to)) continue;
    const from = join(root, pair.from.replace(/\//g, "\\"));
    if (!existsSync(from)) continue;
    const dest = place(to, Boolean(pair.root));
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(from, dest);
  }

  for (const dir of dirs) {
    const to = dir.to.replace(/\\/g, "/");
    if (!to || to.includes("..") || to.startsWith("/") || /^[a-z]:/i.test(to)) continue;
    mkdirSync(place(to, Boolean(dir.root)), { recursive: true });
  }
  dropFomod(target);

  invalidateModScan();
  const info = modInfo(target);
  return { mod: info.name, files: info.files.length, plugins: info.plugins };
}

/**
 * Unpack an archive into its own folder in the mods folder.
 * replace: a second install of the same archive takes the place of the first.
 */
export function installArchive(
  archivePath: string,
  modsDir: string,
  wantedName?: string,
  replace = false,
): { mod: string; files: number; plugins: string[] } {
  const prepared = prepareArchive(archivePath, modsDir, wantedName);
  try {
    return adoptFolder(modsDir, prepared.root, prepared.wanted, replace);
  } finally {
    rmSync(prepared.staging, { recursive: true, force: true });
  }
}

export const F4SE_NAME = "Fallout 4 Script Extender (F4SE)";

/**
 * F4SE keeps the loader and the dll at the top and the script files in Data.
 * The loader must stay a real file, so its own folder is kept apart.
 */
export function installScriptExtender(
  archivePath: string,
  modsDir: string,
): { mod: string; loader: string; files: number } {
  if (!existsSync(archivePath)) throw new Error(`Archive not found: ${archivePath}`);
  mkdirSync(modsDir, { recursive: true });

  const temp = join(modsDir, `.f4se-${Date.now()}`);
  const unpacked = unpack(archivePath, temp);
  const loaderFile = unpacked.find((file) => /(^|\/)f4se_loader\.exe$/i.test(file));
  if (!loaderFile) {
    rmSync(temp, { recursive: true, force: true });
    throw new Error("This archive has no f4se_loader.exe. It is not the Script Extender.");
  }

  const parts = loaderFile.split("/");
  parts.pop();
  const root = parts.length ? join(temp, ...parts) : temp;

  const target = join(modsDir, F4SE_NAME);
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });

  // The archive keeps its game files in Data and the loader beside it. The mod
  // folder holds one flat set, so the app counts every file and the VFS maps it
  // into Data. The loader and its dlls also go to the game folder at launch.
  const data = join(root, "Data");
  if (existsSync(data)) {
    for (const entry of readdirSync(data, { withFileTypes: true })) {
      const dest = join(target, entry.name);
      if (existsSync(dest)) continue;
      renameSync(join(data, entry.name), dest);
    }
    rmSync(data, { recursive: true, force: true });
  }

  for (const entry of readdirSync(root, { withFileTypes: true })) {
    // The source code is large and the game does not need it.
    if (entry.isDirectory() && /^src$/i.test(entry.name)) continue;
    const dest = join(target, entry.name);
    if (existsSync(dest)) continue;
    renameSync(join(root, entry.name), dest);
  }
  rmSync(temp, { recursive: true, force: true });
  invalidateModScan();

  return { mod: F4SE_NAME, loader: join(target, "f4se_loader.exe"), files: walk(target).length };
}

export function deleteMod(modPath: string): void {
  rmSync(modPath, { recursive: true, force: true });
  invalidateModScan();
}

/** Every file path with the mods that provide it. Used for conflicts and for the VFS. */
export function fileOwners(mods: ModInfo[]): Map<string, string[]> {
  const owners = new Map<string, string[]>();
  for (const mod of mods) {
    for (const file of mod.files) {
      const key = file.toLowerCase();
      const list = owners.get(key) ?? [];
      list.push(mod.name);
      owners.set(key, list);
    }
  }
  return owners;
}

export type ConflictInfo = {
  path: string;
  mods: string[];
  winner: string;
};

/**
 * A FOMOD folder is installer data. Many mods ship one, and the game reads it
 * never, so a shared fomod/info.xml is not a conflict the user can act on.
 */
function installerFile(file: string): boolean {
  return /^fomod\//i.test(file);
}

/**
 * enabledMods: lowest priority first. The last mod in the list wins a file.
 */
export function conflicts(enabledMods: ModInfo[]): {
  list: ConflictInfo[];
  perMod: Record<string, number>;
  /** Beats: the mods whose same file this mod wins. */
  beats: Record<string, string[]>;
  /** Loses: the mods that win a file this mod also has. */
  loses: Record<string, string[]>;
} {
  const owners = new Map<string, string | string[]>();
  for (const mod of enabledMods) {
    for (const file of mod.files) {
      if (installerFile(file)) continue;
      const key = file.toLowerCase();
      const prior = owners.get(key);
      if (prior === undefined) owners.set(key, mod.name);
      else if (typeof prior === "string") owners.set(key, [prior, mod.name]);
      else prior.push(mod.name);
    }
  }

  const list: ConflictInfo[] = [];
  const perMod: Record<string, number> = {};
  const beats: Record<string, string[]> = {};
  const loses: Record<string, string[]> = {};
  for (const [key, mods] of owners) {
    if (typeof mods === "string") continue;
    const winner = mods[mods.length - 1];
    list.push({ path: key, mods, winner });
    const wins = (beats[winner] ??= []);
    for (const mod of mods) {
      if (mod === winner) continue;
      perMod[mod] = (perMod[mod] ?? 0) + 1;
      if (!wins.includes(mod)) wins.push(mod);
      const beaten = (loses[mod] ??= []);
      if (!beaten.includes(winner)) beaten.push(winner);
    }
  }
  list.sort((a, b) => a.path.localeCompare(b.path));
  for (const name of Object.keys(beats)) beats[name].sort((a, b) => a.localeCompare(b));
  for (const name of Object.keys(loses)) loses[name].sort((a, b) => a.localeCompare(b));
  return { list, perMod, beats, loses };
}

export type ModConflictFile = {
  path: string;
  /** The other mods that share this file. */
  others: string[];
  /** The mod whose copy the game uses. */
  winner: string;
};

export type ModConflictReport = {
  name: string;
  enabled: boolean;
  /** Files this mod wins against another enabled mod. */
  wins: ModConflictFile[];
  /** Files another enabled mod wins against this mod. */
  loses: ModConflictFile[];
  /** Files that no other enabled mod shares. */
  only: string[];
  total: number;
};

/**
 * Sort every file of one mod into winning, losing and no conflicts, against
 * the enabled mods and the overwrite folder. A mod that is off has no
 * conflicts, so its files all sit in the no conflicts group.
 */
export function modConflicts(
  target: ModInfo,
  enabledMods: ModInfo[],
  targetEnabled: boolean,
): ModConflictReport {
  const files = [...target.files].sort((a, b) => a.localeCompare(b));
  if (!targetEnabled) {
    return { name: target.name, enabled: false, wins: [], loses: [], only: files, total: files.length };
  }

  const owners = new Map<string, string[]>();
  for (const mod of enabledMods) {
    for (const file of mod.files) {
      if (installerFile(file)) continue;
      const key = file.toLowerCase();
      const list = owners.get(key) ?? [];
      list.push(mod.name);
      owners.set(key, list);
    }
  }

  const wins: ModConflictFile[] = [];
  const loses: ModConflictFile[] = [];
  const only: string[] = [];
  for (const file of files) {
    if (installerFile(file)) {
      only.push(file);
      continue;
    }
    const ownersOf = owners.get(file.toLowerCase()) ?? [target.name];
    if (ownersOf.length < 2) {
      only.push(file);
      continue;
    }
    const winner = ownersOf[ownersOf.length - 1];
    const others = ownersOf.filter((name) => name !== target.name);
    if (winner === target.name) wins.push({ path: file, others, winner });
    else loses.push({ path: file, others, winner });
  }
  return { name: target.name, enabled: true, wins, loses, only, total: files.length };
}

export function modFolder(modsDir: string, name: string): string {
  return join(modsDir, name);
}

export function archiveFolderFor(file: string): string {
  return dirname(file);
}
