import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type DownloadMeta = {
  title: string;
  version: string;
  source: string;
  /** The Nexus Mods page number, for example 4598. 0 when the name has none. */
  nexusId: number;
  /** The Nexus category name, when it is known. */
  category: string;
};

function metaDir(downloadsDir: string): string {
  return join(downloadsDir, ".meta");
}

function metaFile(downloadsDir: string, fileName: string): string {
  return join(metaDir(downloadsDir), `${fileName}.json`);
}

/** Names like "Sim Settlements 2-47976-1-0-2-1614266000.zip". */
function splitNexusName(base: string): DownloadMeta | null {
  const match = base.match(/^(.*?)-(\d{2,})-(.+)$/);
  if (!match) return null;

  let title = match[1].replace(/[-_\s]+$/, "").trim();
  const nexusId = Number(match[2]) || 0;
  const rest = match[3].replace(/-\d{10}$/, "");
  const parts = rest.split("-").filter(Boolean);

  let version = "";
  if (parts.length && parts.every((part) => /^\d+$/.test(part))) {
    version = parts.map((part) => String(Number(part))).join(".");
  } else if (parts.length) {
    version = parts.join("-");
  }

  // "LooksMenu v1.6.20-12631-..." keeps the version in the name.
  const inTitle = title.match(/\s[vV]?(\d+(?:\.\d+)+[a-z]?)$/);
  if (inTitle && inTitle.index !== undefined) {
    version = inTitle[1];
    title = title.slice(0, inTitle.index).trim();
  }

  if (!title) return null;
  return { title, version, source: "", nexusId, category: "" };
}

/** Nexus names: "Unofficial Fallout 4 Patch 4598 2.2.2a 2026-08-18T21-17Z seiQXqqfJ.7z" */
export function readName(fileName: string): DownloadMeta {
  let base = String(fileName ?? "").replace(/\.[a-z0-9]+$/i, "").trim();

  // Drop the date stamp of a Nexus file.
  base = base.replace(/\s*\d{4}-\d{2}-\d{2}T[\w:.\-]+/i, "").trim();

  // Drop a trailing random token, for example "seiQXqqfJ".
  base = base
    .replace(/\s+[A-Za-z0-9]{8,14}$/, (token) =>
      /[a-z]/.test(token) && /[A-Z]/.test(token) ? "" : token,
    )
    .trim();

  const dashed = splitNexusName(base);
  if (dashed) return dashed;

  let parts = base.split(/[\s_]+/).filter(Boolean);

  // The last version-looking part is the version.
  let version = "";
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    if (/^v?\d+\.\d+/.test(parts[index])) {
      version = parts[index].replace(/^v/i, "");
      parts.splice(index, 1);
      break;
    }
  }

  // A bare number that follows the title is the mod number, for example "4598".
  let nexusId = 0;
  if (parts.length > 1 && /^\d{3,7}$/.test(parts[parts.length - 1])) {
    nexusId = Number(parts[parts.length - 1]) || 0;
    parts = parts.slice(0, -1);
  }

  const title = parts.join(" ").trim() || base || String(fileName ?? "");
  return { title, version, source: "", nexusId, category: "" };
}

const META_CACHE_MAX = 2000;
const metaCache = new Map<string, { stamp: string; value: DownloadMeta }>();

export function readMeta(downloadsDir: string, fileName: string): DownloadMeta {
  const file = metaFile(downloadsDir, fileName);
  // A sidecar file that is not there is cheap to miss, so cache that too.
  let stamp = "-";
  try {
    const stat = statSync(file);
    stamp = `${stat.mtimeMs}:${stat.size}`;
  } catch {
    stamp = "-";
  }
  const cached = metaCache.get(file);
  if (cached && cached.stamp === stamp) return cached.value;

  const value = computeMeta(fileName, file);
  if (metaCache.size >= META_CACHE_MAX) metaCache.clear();
  metaCache.set(file, { stamp, value });
  return value;
}

function computeMeta(fileName: string, file: string): DownloadMeta {
  if (existsSync(file)) {
    try {
      const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<DownloadMeta>;
      const fallback = readName(fileName);
      return {
        title: String(raw.title ?? "").trim() || fallback.title,
        version: String(raw.version ?? "").trim() || fallback.version,
        source: String(raw.source ?? "nexus"),
        nexusId: Number(raw.nexusId ?? 0) || fallback.nexusId,
        category: String(raw.category ?? "").trim() || fallback.category,
      };
    } catch {
      /* fall through to the name */
    }
  }
  return readName(fileName);
}

export function writeMeta(downloadsDir: string, fileName: string, meta: Partial<DownloadMeta>): void {
  mkdirSync(metaDir(downloadsDir), { recursive: true });
  const fallback = readName(fileName);
  const value: DownloadMeta = {
    title: String(meta.title ?? "").trim() || fallback.title,
    version: String(meta.version ?? "").trim() || fallback.version,
    source: String(meta.source ?? "nexus"),
    nexusId: Number(meta.nexusId ?? 0) || fallback.nexusId,
    category: String(meta.category ?? "").trim() || fallback.category,
  };
  writeFileSync(metaFile(downloadsDir, fileName), `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

/** A short name for a mod folder. */
export function folderName(title: string): string {
  return String(title ?? "")
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}
