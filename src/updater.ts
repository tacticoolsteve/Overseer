import { app, net } from "electron";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { spawn } from "node:child_process";
import { toolPath } from "./resources";

/**
 * The update check reads one small JSON file (the manifest) from a web link or a
 * folder on disk. The manifest names the version and the Setup file to fetch.
 *
 * Example manifest:
 * {
 *   "version": "0.6.1",
 *   "url": "https://github.com/owner/repo/releases/download/0.6.1/Vault-Tec Manager 0.6.1.zip",
 *   "sha256": "…",
 *   "sizeBytes": 145602013,
 *   "notes": "Fixes the profile menu."
 * }
 */
export const DEFAULT_FEED =
  "https://github.com/tacticoolsteve/vault-tec-manager/releases/latest/download/latest.json";

export type Manifest = {
  version: string;
  url: string;
  notes: string;
  sha256: string;
  sizeBytes: number;
};

export type UpdateInfo = {
  ok: boolean;
  feed: string;
  currentVersion: string;
  version: string;
  available: boolean;
  /** The update file is older than this app. No file is published for this version. */
  stale?: boolean;
  notes: string;
  source?: "web" | "folder";
  error?: string;
};

export type Progress = (received: number, total: number) => void;

function versionParts(value: string): number[] {
  return value
    .replace(/^v/i, "")
    .split(/[.\-+]/)
    .map((part) => Number.parseInt(part, 10) || 0);
}

/** True when `latest` is a higher version than `current`. */
export function isNewer(latest: string, current: string): boolean {
  const left = versionParts(latest);
  const right = versionParts(current);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const a = left[index] ?? 0;
    const b = right[index] ?? 0;
    if (a !== b) return a > b;
  }
  return false;
}

function isWebFeed(feed: string): boolean {
  return /^https?:\/\//i.test(feed.trim());
}

/** A feed can be a link or a folder. A link to a folder gets /latest.json. */
function manifestPath(feed: string): string {
  const text = feed.trim();
  if (/\.json$/i.test(text)) return text;
  return `${text.replace(/[\\/]+$/, "")}/latest.json`;
}

function parseManifest(text: string, where: string): Manifest {
  let raw: Partial<Record<string, unknown>>;
  try {
    raw = JSON.parse(text) as Partial<Record<string, unknown>>;
  } catch {
    throw new Error("The update file is not valid JSON.");
  }
  const version = String(raw.version ?? "").trim();
  if (!/^\d+\.\d+\.\d+/.test(version)) throw new Error("The update file has no version number.");
  const url = String(raw.url ?? "").trim();
  if (!url) throw new Error("The update file has no download link.");
  return {
    version,
    url,
    notes: String(raw.notes ?? ""),
    sha256: String(raw.sha256 ?? "").trim().toLowerCase(),
    sizeBytes: Number(raw.sizeBytes ?? 0) || 0,
  };
}

async function readManifest(feed: string): Promise<Manifest> {
  const text = String(feed ?? "").trim();
  if (!text) throw new Error("No update source is set.");
  const where = manifestPath(text);

  if (isWebFeed(where)) {
    // GitHub and its cache keep a copy of the feed for a few minutes, so a new
    // release can read as the older one. A fresh query string asks for the
    // newest file every time.
    const fresh = where.includes("?") ? where : `${where}?t=${Date.now()}`;
    let response: Response;
    try {
      response = await net.fetch(fresh, { cache: "no-store" });
    } catch {
      throw new Error("Cannot reach the update server. Check your connection.");
    }
    if (!response.ok) throw new Error(`The update server answered ${response.status}.`);
    return parseManifest(await response.text(), where);
  }

  if (!existsSync(where)) throw new Error(`The update file is not there: ${where}`);
  return parseManifest(readFileSync(where, "utf8"), where);
}

/** The download link can be absolute, or a file name next to the manifest. */
function resolveAsset(feed: string, url: string): string {
  const text = url.trim();
  if (/^https?:\/\//i.test(text)) return text;
  const where = manifestPath(feed);
  if (isWebFeed(where)) {
    try {
      return new URL(text, where).toString();
    } catch {
      throw new Error("The download link in the update file is not valid.");
    }
  }
  return resolve(dirname(where), text.replace(/\//g, "\\"));
}

export async function checkUpdate(feed: string, currentVersion: string): Promise<UpdateInfo> {
  const base: UpdateInfo = {
    ok: false,
    feed: String(feed ?? ""),
    currentVersion,
    version: currentVersion,
    available: false,
    notes: "",
  };
  try {
    const manifest = await readManifest(feed);
    const newer = isNewer(manifest.version, currentVersion);
    return {
      ...base,
      ok: true,
      version: manifest.version,
      available: newer,
      stale: !newer && isNewer(currentVersion, manifest.version),
      notes: manifest.notes,
      source: isWebFeed(feed) ? "web" : "folder",
    };
  } catch (error) {
    return { ...base, error: (error as Error).message };
  }
}

function downloadName(asset: string, version: string): string {
  let name = "";
  if (/^https?:\/\//i.test(asset)) {
    try {
      name = basename(decodeURIComponent(new URL(asset).pathname));
    } catch {
      name = "";
    }
  } else {
    name = basename(asset);
  }
  name = name.replace(/[\\/:*?"<>|]/g, "-").trim();
  if (!name) name = `Vault-Tec Manager ${version}.zip`;
  if (!/\.[a-z0-9]{2,5}$/i.test(name)) name = `${name}.zip`;
  return name;
}

function digestOf(path: string): string {
  const hash = createHash("sha256");
  hash.update(readFileSync(path));
  return hash.digest("hex");
}

/**
 * Fetch the Setup file into `destDir`. A file that is already there and still
 * matches the manifest is kept, so a second press does not download again.
 */
export async function downloadUpdate(options: {
  feed: string;
  destDir: string;
  onProgress?: Progress;
}): Promise<{ path: string; version: string; reused: boolean; notes: string }> {
  const manifest = await readManifest(options.feed);
  const asset = resolveAsset(options.feed, manifest.url);
  const name = downloadName(asset, manifest.version);

  mkdirSync(options.destDir, { recursive: true });
  const file = join(options.destDir, name);

  if (existsSync(file)) {
    const sizeOk = !manifest.sizeBytes || statSync(file).size === manifest.sizeBytes;
    if (sizeOk && (!manifest.sha256 || digestOf(file) === manifest.sha256)) {
      return { path: file, version: manifest.version, reused: true, notes: manifest.notes };
    }
    rmSync(file, { force: true });
  }

  const hash = createHash("sha256");
  let received = 0;
  let total = manifest.sizeBytes;
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      hash.update(chunk);
      received += chunk.length;
      options.onProgress?.(received, total);
      done(null, chunk);
    },
  });

  try {
    if (isWebFeed(asset)) {
      let response: Response;
      try {
        response = await net.fetch(asset, { cache: "no-store" });
      } catch {
        throw new Error("Cannot reach the download server. Check your connection.");
      }
      if (!response.ok || !response.body) throw new Error(`The download failed (${response.status}).`);
      total = total || Number(response.headers.get("content-length") ?? 0) || 0;
      await pipeline(
        Readable.fromWeb(response.body as never),
        counter,
        createWriteStream(file),
      );
    } else {
      if (!existsSync(asset)) throw new Error(`The update file is not there: ${asset}`);
      total = total || statSync(asset).size;
      await pipeline(createReadStream(asset), counter, createWriteStream(file));
    }
  } catch (error) {
    rmSync(file, { force: true });
    throw error;
  }

  const digest = hash.digest("hex");
  if (manifest.sha256 && digest !== manifest.sha256) {
    rmSync(file, { force: true });
    throw new Error("The update file is damaged. Try the download again.");
  }
  if (manifest.sizeBytes && statSync(file).size !== manifest.sizeBytes) {
    rmSync(file, { force: true });
    throw new Error("The update file is not complete. Try the download again.");
  }
  options.onProgress?.(received, total || received);
  return { path: file, version: manifest.version, reused: false, notes: manifest.notes };
}

export const USER_FOLDERS = [
  "mods",
  "downloads",
  "profiles",
  "data",
  "logs",
  "overwrite",
  "backups",
];

/** The folder next to the install folder that holds the user data during an update. */
export function dataBackupDir(installDir: string): string {
  return join(dirname(installDir), "VaultManager-data-backup");
}

/**
 * Start the hidden updater. It waits for this app to close, writes the new app
 * files from the zip, then starts the app again. The user folders stay as they are.
 */
export function runUpdater(options: {
  zip: string;
  installDir: string;
  relaunch: string;
  pid: number;
  log: string;
}): void {
  const exe = toolPath("VaultUpdater.exe");
  if (!existsSync(exe)) throw new Error("The updater file is missing from the app folder.");
  if (!existsSync(options.zip)) throw new Error("The update file is missing. Download it again.");

  // Run a copy. A running file cannot be replaced, and the update writes over the
  // updater inside the app folder. The app folder comes first: Windows Defender is
  // quicker to block a new .exe in the temp folder. The app removes the copy later.
  let copy = "";
  for (const place of [join(options.installDir, "updates"), app.getPath("temp")]) {
    try {
      mkdirSync(place, { recursive: true });
      const target = join(place, `VaultUpdater-${options.pid}.exe`);
      copyFileSync(exe, target);
      copy = target;
      break;
    } catch {
      copy = "";
    }
  }

  if (!copy) {
    throw new Error("Windows Would Not Copy The Updater. Allow Vault-Tec Manager In Windows Security, Then Try Again.");
  }

  try {
    spawn(
      copy,
      [
        "--pid",
        String(options.pid),
        "--zip",
        options.zip,
        "--dir",
        options.installDir,
        "--exe",
        options.relaunch,
        "--log",
        options.log,
      ],
      { detached: true, stdio: "ignore", windowsHide: true, cwd: dirname(copy) },
    ).unref();
  } catch {
    // Windows Defender can block the file. The app stays open, so try again is safe.
    rmSync(copy, { force: true });
    throw new Error("Windows Stopped The Updater. Allow Vault-Tec Manager In Windows Security, Then Try Again.");
  }
}

export function installDir(): string {
  return dirname(app.getPath("exe"));
}
