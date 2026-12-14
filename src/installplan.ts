import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";

/**
 * The install window reads the unpacked archive and shows one row for each file
 * and folder at the top. A row that the game reads is green, so the user can see
 * at a glance that the archive holds the right folders.
 */

export type SetupEntry = {
  /** Path from the archive content, with forward slashes. */
  path: string;
  name: string;
  folder: boolean;
  /** Every file under this entry. */
  files: number;
  plugins: number;
  /** The game folder or file kind, or "" when the game does not read it. */
  kind: string;
};

/** The folders Fallout 4 reads inside Data. */
const GAME_FOLDERS: Record<string, string> = {
  f4se: "F4SE",
  interface: "Interface",
  lodsettings: "Lod Settings",
  materials: "Materials",
  mcm: "MCM",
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

function gameFolder(name: string): string {
  const key = name.toLowerCase().replace(/[_\s-]+/g, "");
  return GAME_FOLDERS[key] ?? "";
}

function fileKind(name: string): string {
  if (/\.(esp|esm|esl)$/i.test(name)) return "Plugin";
  if (/\.ba2$/i.test(name)) return "Archive";
  if (/^f4se_.*\.(exe|dll)$/i.test(name)) return "Script Extender";
  return "";
}

function isPlugin(name: string): boolean {
  return /\.(esp|esm|esl)$/i.test(name);
}

/** The file count of a folder, and the plugins that would load from its top. */
function countFiles(dir: string): { files: number; plugins: number } {
  let files = 0;
  let plugins = 0;
  const visit = (current: string, top: boolean): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (NOISE.test(entry.name)) continue;
      if (entry.isDirectory()) {
        visit(join(current, entry.name), false);
        continue;
      }
      if (!entry.isFile()) continue;
      files += 1;
      if (top && isPlugin(entry.name)) plugins += 1;
    }
  };
  visit(dir, true);
  return { files, plugins };
}

/** Every file under a folder, relative to it, with forward slashes. */
function filesUnder(dir: string): string[] {
  const out: string[] = [];
  const visit = (current: string, base: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const rel = base ? `${base}/${entry.name}` : entry.name;
      if (entry.isDirectory()) visit(join(current, entry.name), rel);
      else if (entry.isFile()) out.push(rel);
    }
  };
  visit(dir, "");
  return out;
}

/** One row for each top folder and file. Installer data and noise files stay out. */
export function setupEntries(rootDir: string): SetupEntry[] {
  const out: SetupEntry[] = [];
  let entries: import("node:fs").Dirent[] = [];
  try {
    entries = readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return out;
  }

  for (const entry of entries) {
    if (NOISE.test(entry.name) || /^fomod$/i.test(entry.name)) continue;
    if (entry.isDirectory()) {
      let counts: { files: number; plugins: number };
      try {
        counts = countFiles(join(rootDir, entry.name));
      } catch {
        continue;
      }
      if (!counts.files) continue;
      out.push({
        path: entry.name,
        name: entry.name,
        folder: true,
        files: counts.files,
        plugins: counts.plugins,
        kind: gameFolder(entry.name),
      });
      continue;
    }
    if (!entry.isFile()) continue;
    out.push({
      path: entry.name,
      name: entry.name,
      folder: false,
      files: 1,
      plugins: isPlugin(entry.name) ? 1 : 0,
      kind: fileKind(entry.name),
    });
  }

  return out.sort((left, right) =>
    left.folder === right.folder ? left.name.localeCompare(right.name) : left.folder ? -1 : 1,
  );
}

/** Every folder of the archive, so the window can move a file into one. */
export function setupFolders(rootDir: string): string[] {
  const out: string[] = [];
  const visit = (dir: string, base: string, depth: number): void => {
    if (depth > 5) return;
    let entries: import("node:fs").Dirent[] = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      if (/^fomod$/i.test(entry.name)) continue;
      const rel = base ? `${base}/${entry.name}` : entry.name;
      out.push(rel);
      visit(join(dir, entry.name), rel, depth + 1);
    }
  };
  visit(rootDir, "", 0);
  return out.sort((left, right) => left.localeCompare(right));
}

/** A path the archive may write. Anything odd gives "". */
function safeRel(value: string): string {
  const path = String(value ?? "")
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .trim();
  if (!path || path.includes("..") || /^[a-z]:/i.test(path)) return "";
  return path;
}

/**
 * The files to copy: every kept entry, moved to the folder the user picked.
 * An empty destination keeps the entry at the mod root.
 */
export function layoutPairs(
  rootDir: string,
  keep: string[],
  dests: Record<string, string>,
): { from: string; to: string }[] {
  const pairs: { from: string; to: string }[] = [];
  for (const raw of keep) {
    const rel = safeRel(raw);
    // The window moves top rows only.
    if (!rel || rel.includes("/")) continue;
    const full = join(rootDir, rel);
    if (!existsSync(full)) continue;

    let folder = false;
    try {
      folder = statSync(full).isDirectory();
    } catch {
      continue;
    }
    const dest = safeRel(dests?.[raw] ?? "");

    if (!folder) {
      if (NOISE.test(rel)) continue;
      pairs.push({ from: rel, to: dest ? `${dest}/${rel}` : rel });
      continue;
    }

    // The folder keeps its own name. A move puts the whole folder in the new place.
    for (const file of filesUnder(full)) {
      if (NOISE.test(basename(file)) || /^fomod(\/|$)/i.test(file)) continue;
      pairs.push({ from: `${rel}/${file}`, to: dest ? `${dest}/${rel}/${file}` : `${rel}/${file}` });
    }
  }
  return pairs;
}
