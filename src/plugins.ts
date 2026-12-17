import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { gameById, type GameDef } from "./games";
import { isOfficial } from "./gamefiles";

const TAG_TES4 = 0x34534554; // "TES4"
const TAG_MAST = 0x5453414d; // "MAST"

export const FULL_LIMIT = 254;
export const LIGHT_LIMIT = 4096;
export const ARCHIVE_MAIN_LIMIT = 256;
export const ARCHIVE_TEXTURE_LIMIT = 255;

export type PluginType = "esm" | "esp" | "esl";

export type PluginFile = {
  name: string;
  type: PluginType;
  light: boolean;
  isMaster: boolean;
  masters: string[];
  sizeBytes: number;
  headerError?: string;
};

export type OrderEntry = { name: string; active: boolean };

export type PluginsTxt = {
  path: string;
  exists: boolean;
  mtimeMs: number;
  raw: string;
  entries: OrderEntry[];
  comments: string[];
  eol: "\r\n" | "\n";
};

export type Problem = {
  level: "error" | "warn" | "info";
  message: string;
  plugin?: string;
};

export type Report = {
  problems: Problem[];
  counts: {
    listed: number;
    activeFull: number;
    activeLight: number;
    dataPlugins: number;
    fullLimit: number;
    lightLimit: number;
    archiveMain: number;
    archiveTextures: number;
    archiveMainLimit: number;
    archiveTextureLimit: number;
  };
  notListed: string[];
};

export type DiffLine = { kind: "same" | "add" | "remove"; text: string };

export type DataScan = {
  dir: string;
  exists: boolean;
  error?: string;
  plugins: PluginFile[];
  archives: { main: string[]; textures: string[] };
};

function zstring(buffer: Buffer): string {
  const end = buffer.indexOf(0);
  const slice = end === -1 ? buffer : buffer.subarray(0, end);
  return slice.toString("utf8").replace(/\0+$/g, "");
}

export type PluginHeader = { masters: string[]; isMaster: boolean; light: boolean };

/**
 * A plugin header changes only when the file changes. The answers are kept, so
 * a screen refresh does not open the same plugin file again.
 */
const headerCache = new Map<string, { stamp: string; value: PluginHeader }>();
const HEADER_CACHE_MAX = 5000;

function stampOf(input: { mtimeMs: number; sizeBytes: number }): string {
  return `${input.mtimeMs}:${input.sizeBytes}`;
}

/** Read masters and flags from the TES4 header record. Never reads the whole file. */
export function readPluginHeader(
  file: string,
  known?: { mtimeMs: number; sizeBytes: number },
): PluginHeader {
  let stamp = known ? stampOf(known) : "";
  if (!stamp) {
    try {
      const stat = statSync(file);
      stamp = `${stat.mtimeMs}:${stat.size}`;
    } catch {
      stamp = "";
    }
  }

  const cached = headerCache.get(file);
  if (cached && stamp && cached.stamp === stamp) return cached.value;

  const value = readHeader(file);
  if (stamp) {
    if (headerCache.size >= HEADER_CACHE_MAX) headerCache.clear();
    headerCache.set(file, { stamp, value });
  }
  return value;
}

function readHeader(file: string): PluginHeader {
  const fd = openSync(file, "r");
  try {
    const head = Buffer.alloc(24);
    const got = readSync(fd, head, 0, 24, 0);
    if (got < 24 || head.readUInt32LE(0) !== TAG_TES4) {
      throw new Error("not a Fallout 4 plugin (no TES4 header)");
    }
    const dataSize = head.readUInt32LE(4);
    const flags = head.readUInt32LE(8);
    const limit = Math.min(dataSize, 262144);
    const body = Buffer.alloc(limit);
    const bodyRead = readSync(fd, body, 0, limit, 24);
    const end = Math.min(bodyRead, body.length);

    const masters: string[] = [];
    let offset = 0;
    while (offset + 6 <= end) {
      const tag = body.readUInt32LE(offset);
      const size = body.readUInt16LE(offset + 4);
      offset += 6;
      if (offset + size > end) break;
      if (tag === TAG_MAST) {
        masters.push(zstring(body.subarray(offset, offset + size)));
        if (masters.length > 500) break;
      }
      offset += size;
    }

    return {
      masters,
      isMaster: (flags & 0x1) !== 0,
      light: (flags & 0x200) !== 0,
    };
  } finally {
    closeSync(fd);
  }
}

export function splitLines(text: string): string[] {
  return text.split(/\r?\n/);
}

export function parsePluginsTxt(raw: string): { entries: OrderEntry[]; comments: string[] } {
  const entries: OrderEntry[] = [];
  const comments: string[] = [];
  const seen = new Set<string>();
  for (const line of splitLines(raw)) {
    const text = line.trim();
    if (!text) continue;
    if (text.startsWith("#")) {
      comments.push(text);
      continue;
    }
    const active = text.startsWith("*");
    const name = (active ? text.slice(1) : text).trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({ name, active });
  }
  return { entries, comments };
}

export function readPluginsTxt(dir: string): PluginsTxt {
  const path = dir ? join(dir, "plugins.txt") : "";
  if (!path || !existsSync(path)) {
    return { path, exists: false, mtimeMs: 0, raw: "", entries: [], comments: [], eol: "\r\n" };
  }
  const raw = readFileSync(path, "utf8");
  const parsed = parsePluginsTxt(raw);
  return {
    path,
    exists: true,
    mtimeMs: statSync(path).mtimeMs,
    raw,
    entries: parsed.entries,
    comments: parsed.comments,
    eol: raw.includes("\r\n") ? "\r\n" : "\n",
  };
}

/**
 * Write order back to plugins.txt text.
 * Comment lines are kept, but they move to the top: the game ignores them there.
 */
export function renderPluginsTxt(
  comments: string[],
  order: OrderEntry[],
  eol: "\r\n" | "\n" = "\r\n",
): string {
  const lines: string[] = [];
  for (const comment of comments) lines.push(comment);
  for (const entry of order) lines.push(`${entry.active ? "*" : ""}${entry.name}`);
  return lines.join(eol) + eol;
}

export function pluginType(name: string): PluginType {
  const lower = name.toLowerCase();
  if (lower.endsWith(".esl")) return "esl";
  if (lower.endsWith(".esm")) return "esm";
  return "esp";
}

/** Read the Data folder: plugin list with headers, plus BA2 archive names. */
export function scanDataDir(dir: string): DataScan {
  const empty: DataScan = { dir, exists: false, plugins: [], archives: { main: [], textures: [] } };
  if (!dir || !existsSync(dir)) return { ...empty, error: "Data folder not found." };

  let names: string[] = [];
  try {
    names = readdirSync(dir).filter((name) => /\.(esm|esp|esl)$/i.test(name));
  } catch (error) {
    return { ...empty, error: `Cannot read the Data folder: ${(error as Error).message}` };
  }

  const plugins: PluginFile[] = names.sort((a, b) => a.localeCompare(b)).map((name) => {
    const file = join(dir, name);
    const type = pluginType(name);
    const base: PluginFile = {
      name,
      type,
      light: type === "esl",
      isMaster: type === "esm" || type === "esl",
      masters: [],
      sizeBytes: 0,
    };
    try {
      const stat = statSync(file);
      base.sizeBytes = stat.size;
      const header = readPluginHeader(file, { mtimeMs: stat.mtimeMs, sizeBytes: stat.size });
      base.masters = header.masters;
      base.isMaster = header.isMaster || type === "esm" || type === "esl";
      base.light = header.light || type === "esl";
    } catch (error) {
      base.headerError = (error as Error).message;
    }
    return base;
  });

  const main: string[] = [];
  const textures: string[] = [];
  try {
    for (const name of readdirSync(dir)) {
      if (/ - main\.ba2$/i.test(name)) main.push(name);
      else if (/ - textures\.ba2$/i.test(name)) textures.push(name);
    }
  } catch {
    /* ignore */
  }

  return { dir, exists: true, plugins, archives: { main, textures } };
}

/** Check the order and the Data folder, and report problems. */
export function analyzeOrder(
  order: OrderEntry[],
  files: Map<string, PluginFile>,
  archives: { main: string[]; textures: string[] },
  options: { virtual?: boolean; game?: GameDef } = {},
): Report {
  const game = options.game ?? gameById("fallout4");
  const problems: Problem[] = [];
  const position = new Map<string, number>();
  order.forEach((entry, index) => position.set(entry.name.toLowerCase(), index));

  const active = order.filter((entry) => entry.active);
  const activeKeys = new Set(active.map((entry) => entry.name.toLowerCase()));
  const lower = (name: string) => name.toLowerCase();

  const fileOf = (name: string) => files.get(lower(name));

  // Plugins in the list that are not on disk at all.
  for (const entry of order) {
    if (!fileOf(entry.name) && !options.virtual) {
      problems.push({
        level: "error",
        message: `${entry.name} is in the list but not in the Data folder. Deploy first.`,
        plugin: entry.name,
      });
    }
  }

  const mainKey = game.mainPlugin.toLowerCase();
  const mainEntry = order[position.get(mainKey) ?? -1];
  if (!mainEntry) {
    problems.push({ level: "error", message: `${game.mainPlugin} is not in your plugin list.` });
  } else if (!mainEntry.active) {
    problems.push({ level: "error", message: `${game.mainPlugin} is not active.`, plugin: mainEntry.name });
  } else if ((position.get(mainKey) ?? 0) > 0) {
    problems.push({
      level: "error",
      message: `${game.mainPlugin} must load first, before every other plugin.`,
      plugin: mainEntry.name,
    });
  }

  // Non-official plugins above the first official plugin.
  const firstOfficial = order.findIndex((entry) => isOfficial(entry.name, game));
  if (firstOfficial > 0) {
    for (const entry of order.slice(0, firstOfficial)) {
      if (!isOfficial(entry.name, game)) {
        problems.push({
          level: "error",
          message: `${entry.name} loads before the official game files. Move it below them.`,
          plugin: entry.name,
        });
      }
    }
  }

  // Masters, for active plugins only.
  for (const entry of active) {
    const file = fileOf(entry.name);
    if (!file) continue;
    const ownPosition = position.get(lower(entry.name)) ?? 0;
    for (const master of file.masters) {
      if (!fileOf(master)) {
        problems.push({
          level: "error",
          message: `${entry.name} needs ${master}, but that file is not in the Data folder.`,
          plugin: entry.name,
        });
        continue;
      }
      if (!activeKeys.has(lower(master))) {
        problems.push({
          level: "error",
          message: `${entry.name} needs ${master}, but that master is not active.`,
          plugin: entry.name,
        });
        continue;
      }
      const masterPosition = position.get(lower(master)) ?? -1;
      if (masterPosition > ownPosition) {
        problems.push({
          level: "error",
          message: `${entry.name} loads before its master ${master}.`,
          plugin: entry.name,
        });
      }
    }
    if (file.headerError) {
      problems.push({
        level: "warn",
        message: `${entry.name}: cannot read the plugin header (${file.headerError}).`,
        plugin: entry.name,
      });
    }
  }

  const activeFull = active.filter((entry) => {
    const file = fileOf(entry.name);
    return !file || !file.light;
  }).length;
  const activeLight = active.filter((entry) => fileOf(entry.name)?.light).length;

  if (activeFull > game.fullLimit) {
    problems.push({
      level: "error",
      message: `${activeFull} full plugins active. The game loads at most ${game.fullLimit}.`,
    });
  }
  if (game.hasLight && activeLight > game.lightLimit) {
    problems.push({
      level: "error",
      message: `${activeLight} light plugins active. The game loads at most ${game.lightLimit}.`,
    });
  }
  if (game.hasLight && archives.main.length > ARCHIVE_MAIN_LIMIT) {
    problems.push({
      level: "warn",
      message: `${archives.main.length} main BA2 archives. Older builds load at most ${ARCHIVE_MAIN_LIMIT}; newer builds allow more.`,
    });
  }
  if (game.hasLight && archives.textures.length > ARCHIVE_TEXTURE_LIMIT) {
    problems.push({
      level: "warn",
      message: `${archives.textures.length} texture BA2 archives. Older builds load at most ${ARCHIVE_TEXTURE_LIMIT}.`,
    });
  }

  const notListed = [...files.values()]
    .filter((file) => !position.has(lower(file.name)))
    .map((file) => file.name)
    .sort((a, b) => a.localeCompare(b));

  const counts = {
    listed: order.length,
    activeFull,
    activeLight,
    dataPlugins: files.size,
    fullLimit: game.fullLimit,
    lightLimit: game.lightLimit,
    archiveMain: archives.main.length,
    archiveTextures: archives.textures.length,
    archiveMainLimit: ARCHIVE_MAIN_LIMIT,
    archiveTextureLimit: ARCHIVE_TEXTURE_LIMIT,
  };

  const order_of = problems.sort((a, b) => {
    const rank = { error: 0, warn: 1, info: 2 } as const;
    return rank[a.level] - rank[b.level];
  });

  return { problems: order_of, counts, notListed };
}

/** Line diff between the old and the new plugins.txt. */
export function diffLines(oldText: string, newText: string): DiffLine[] {
  const a = oldText ? oldText.replace(/\r\n/g, "\n").split("\n") : [];
  const b = newText ? newText.replace(/\r\n/g, "\n").split("\n") : [];
  const n = a.length;
  const m = b.length;

  if (n * m > 2_000_000) {
    const out: DiffLine[] = [];
    for (let i = 0; i < Math.max(n, m); i++) {
      if (i < n && i < m && a[i] === b[i]) out.push({ kind: "same", text: a[i] });
      else {
        if (i < n) out.push({ kind: "remove", text: a[i] });
        if (i < m) out.push({ kind: "add", text: b[i] });
      }
    }
    return out;
  }

  const table: Int32Array[] = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i][j] =
        a[i] === b[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i] });
      i++;
      j++;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      out.push({ kind: "remove", text: a[i] });
      i++;
    } else {
      out.push({ kind: "add", text: b[j] });
      j++;
    }
  }
  while (i < n) out.push({ kind: "remove", text: a[i++] });
  while (j < m) out.push({ kind: "add", text: b[j++] });
  return out;
}
