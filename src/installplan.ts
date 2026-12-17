import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * The install window reads the unpacked archive as a tree: one row for each file
 * and folder, and a folder opens to show what is inside. A row that the game
 * reads is green, so the user can see at a glance that the archive holds the
 * right folders.
 */

export type SetupNode = {
  /** Path from the archive content, with forward slashes. */
  path: string;
  name: string;
  folder: boolean;
  /** Every file under this entry. */
  files: number;
  /** The game folder or file kind, or "" when the game does not read it. */
  kind: string;
  empty: boolean;
};

/** A top row the user keeps. It keeps its own name unless a move says otherwise. */
export type TopPick = { path: string; root: boolean };
/** A row that lands in another place. "to" is the full path it gets. */
export type Move = { from: string; to: string; root: boolean };
/** A folder that holds no file of its own, so the install makes it. */
export type DirPick = { to: string; root: boolean };
export type PlacedFile = { from: string; to: string; root: boolean };

/** The folders the games read inside Data. */
const GAME_FOLDERS: Record<string, string> = {
  f4se: "F4SE",
  fose: "FOSE",
  skse: "SKSE",
  nvse: "NVSE",
  obse: "OBSE",
  obse64: "OBSE",
  sfse: "SFSE",
  facegen: "FaceGen",
  grass: "Grass",
  interface: "Interface",
  lodsettings: "Lod Settings",
  materials: "Materials",
  mcm: "MCM",
  menus: "Menus",
  meshes: "Meshes",
  music: "Music",
  scripts: "Scripts",
  seq: "Seq",
  shadersfx: "Shaders",
  sound: "Sound",
  strings: "Strings",
  terrain: "Terrain",
  textures: "Textures",
  video: "Video",
  vis: "Vis",
};

/** Files that Windows and the browser leave behind. The game reads none of them. */
const NOISE = /^(thumbs\.db|desktop\.ini|\.ds_store)$/i;

export function gameFolder(name: string): string {
  const key = name.toLowerCase().replace(/[_\s-]+/g, "");
  return GAME_FOLDERS[key] ?? "";
}

function fileKind(name: string): string {
  if (/\.(esp|esm|esl)$/i.test(name)) return "Plugin";
  if (/\.(ba2|bsa)$/i.test(name)) return "Archive";
  if (/^(f4se|fose|skse64|nvse|obse64|obse|sfse)_.*\.(exe|dll)$/i.test(name)) return "Script Extender";
  return "";
}

function readDir(dir: string): import("node:fs").Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** The file count of a folder. Installer data and noise files do not count. */
function countFiles(dir: string): number {
  let files = 0;
  const visit = (current: string): void => {
    for (const entry of readDir(current)) {
      if (NOISE.test(entry.name)) continue;
      if (entry.isDirectory()) {
        if (/^fomod$/i.test(entry.name)) continue;
        visit(join(current, entry.name));
        continue;
      }
      if (entry.isFile()) files += 1;
    }
  };
  visit(dir);
  return files;
}

/** One row for each file and folder of a folder. Installer data stays out. */
function listNodes(dir: string, base: string): SetupNode[] {
  const out: SetupNode[] = [];
  for (const entry of readDir(dir)) {
    if (NOISE.test(entry.name) || /^fomod$/i.test(entry.name)) continue;
    const path = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      const files = countFiles(join(dir, entry.name));
      out.push({
        path,
        name: entry.name,
        folder: true,
        files,
        kind: gameFolder(entry.name),
        empty: files === 0,
      });
      continue;
    }
    if (!entry.isFile()) continue;
    out.push({
      path,
      name: entry.name,
      folder: false,
      files: 1,
      kind: fileKind(entry.name),
      empty: false,
    });
  }
  return out.sort((left, right) =>
    left.folder === right.folder ? left.name.localeCompare(right.name) : left.folder ? -1 : 1,
  );
}

/** The top rows of the archive. */
export function setupEntries(rootDir: string): SetupNode[] {
  return listNodes(rootDir, "");
}

/** The rows inside one folder of the archive, for the open arrow of the window. */
export function setupChildren(rootDir: string, path: string): SetupNode[] {
  const rel = safeRel(path);
  if (!rel) return [];
  const full = join(rootDir, rel.replace(/\//g, "\\"));
  if (!existsSync(full)) return [];
  try {
    if (!statSync(full).isDirectory()) return [];
  } catch {
    return [];
  }
  return listNodes(full, rel);
}

/** Every file under a folder, and every folder that holds no file. */
function walkFolder(dir: string, base: string): { files: string[]; dirs: string[] } {
  const files: string[] = [];
  const dirs: string[] = [];
  const visit = (current: string, rel: string): void => {
    for (const entry of readDir(current)) {
      if (NOISE.test(entry.name)) continue;
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (/^fomod$/i.test(entry.name)) continue;
        const before = files.length;
        visit(join(current, entry.name), childRel);
        if (files.length === before) dirs.push(childRel);
        continue;
      }
      if (entry.isFile()) files.push(childRel);
    }
  };
  visit(dir, base);
  return { files, dirs };
}

/** A path the archive may write. Anything odd gives "". */
function safeRel(value: string): string {
  const path = String(value ?? "")
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .trim();
  if (!path || path.includes("..") || /^[a-z]:/i.test(path) || path.startsWith("/")) return "";
  return path;
}

function under(path: string, base: string): boolean {
  return path === base || path.startsWith(`${base}/`);
}

/**
 * The files to copy, and the folders to make. A kept top row keeps its own
 * name. A move puts that row, and every file under it, in the new place.
 */
export function planPairs(
  rootDir: string,
  top: TopPick[],
  skip: string[],
  moves: Move[],
  dirs: DirPick[],
): { files: PlacedFile[]; dirs: DirPick[] } {
  let files: PlacedFile[] = [];
  const folders: DirPick[] = [];

  for (const pick of top) {
    const rel = safeRel(pick.path);
    // The window moves top rows only. Anything deeper goes through a move.
    if (!rel || rel.includes("/")) continue;
    const full = join(rootDir, rel.replace(/\//g, "\\"));
    if (!existsSync(full)) continue;

    let folder = false;
    try {
      folder = statSync(full).isDirectory();
    } catch {
      continue;
    }
    const root = Boolean(pick.root);

    if (!folder) {
      if (NOISE.test(rel)) continue;
      files.push({ from: rel, to: rel, root });
      continue;
    }

    const walked = walkFolder(full, rel);
    for (const file of walked.files) files.push({ from: file, to: file, root });
    // A folder with no file in it still goes in: some mods need it there.
    if (!walked.files.length) folders.push({ to: rel, root });
    for (const dir of walked.dirs) folders.push({ to: dir, root });
  }

  const skipped = skip.map(safeRel).filter(Boolean);
  const moved = moves.map((one) => safeRel(one.from)).filter(Boolean);

  // A row the user unticked leaves its files out. A row the user moved keeps
  // them, even when the row around it was unticked.
  if (skipped.length) {
    files = files.filter(
      (file) =>
        !skipped.some((base) => under(file.from, base)) ||
        moved.some((base) => under(file.from, base)),
    );
  }

  for (const move of moves) {
    const from = safeRel(move.from);
    if (!from) continue;
    const to = safeRel(move.to);
    const root = Boolean(move.root);
    const rest = (path: string): string => {
      if (path === from) return to;
      const tail = path.slice(from.length + 1);
      return to ? `${to}/${tail}` : tail;
    };
    for (const file of files) {
      if (!under(file.from, from)) continue;
      file.to = rest(file.from);
      file.root = root;
    }
    for (const folder of folders) {
      if (!under(folder.to, from)) continue;
      folder.to = rest(folder.to);
      folder.root = root;
    }
  }

  for (const dir of dirs) {
    const to = safeRel(dir.to);
    if (!to) continue;
    folders.push({ to, root: Boolean(dir.root) });
  }

  const seen = new Set<string>();
  const kept: PlacedFile[] = [];
  for (const file of files) {
    if (!file.to) continue;
    const key = `${file.root ? "root" : "data"}|${file.to.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(file);
  }
  const madeDirs: DirPick[] = [];
  const seenDirs = new Set<string>();
  for (const dir of folders) {
    const key = `${dir.root ? "root" : "data"}|${dir.to.toLowerCase()}`;
    if (seenDirs.has(key)) continue;
    seenDirs.add(key);
    madeDirs.push(dir);
  }

  return { files: kept, dirs: madeDirs };
}
