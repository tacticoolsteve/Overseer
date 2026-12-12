import { app, net } from "electron";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { spawn } from "node:child_process";

/**
 * The update check reads one small JSON file (the manifest) from a web link or a
 * folder on disk. The manifest names the version and the Setup file to fetch.
 *
 * Example manifest:
 * {
 *   "version": "0.6.1",
 *   "url": "https://github.com/owner/repo/releases/download/0.6.1/Vault Manager Setup 0.6.1.exe",
 *   "sha256": "…",
 *   "sizeBytes": 145602013,
 *   "notes": "Fixes the profile menu."
 * }
 */
export const DEFAULT_FEED =
  "https://raw.githubusercontent.com/tacticoolsteve/vault-manager/main/updates/latest.json";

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
    let response: Response;
    try {
      response = await net.fetch(where, { cache: "no-store" });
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
  if (!name) name = `Vault Manager Setup ${version}.exe`;
  if (!/\.exe$/i.test(name)) name = `${name}.exe`;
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
}): Promise<{ path: string; version: string; reused: boolean }> {
  const manifest = await readManifest(options.feed);
  const asset = resolveAsset(options.feed, manifest.url);
  const name = downloadName(asset, manifest.version);

  mkdirSync(options.destDir, { recursive: true });
  const file = join(options.destDir, name);

  if (existsSync(file)) {
    const sizeOk = !manifest.sizeBytes || statSync(file).size === manifest.sizeBytes;
    if (sizeOk && (!manifest.sha256 || digestOf(file) === manifest.sha256)) {
      return { path: file, version: manifest.version, reused: true };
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
  return { path: file, version: manifest.version, reused: false };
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
 * Start the Setup file after this app has closed, then start the app again.
 * The user folders move out of the install folder first, because an installer
 * can remove the folder it installs to. They move back after the install.
 */
export function runInstaller(setupPath: string, installDir: string, relaunch: string): void {
  const script = join(dirname(setupPath), "apply-update.cmd");
  const backup = dataBackupDir(installDir);
  const lines = ["@echo off", "ping -n 4 127.0.0.1 >nul"];

  for (const name of USER_FOLDERS) {
    const from = join(installDir, name);
    lines.push(`if not exist "${from}" goto skip_${name}`);
    lines.push(`if exist "${join(backup, name)}" rmdir /s /q "${join(backup, name)}"`);
    lines.push(`robocopy "${from}" "${join(backup, name)}" /e /move /nfl /ndl /njh /njs >nul`);
    lines.push(`:skip_${name}`);
  }

  lines.push(`start "" /wait "${setupPath}" /S /D=${installDir}`);

  for (const name of USER_FOLDERS) {
    lines.push(`if not exist "${join(backup, name)}" goto keep_${name}`);
    lines.push(`robocopy "${join(backup, name)}" "${join(installDir, name)}" /e /move /nfl /ndl /njh /njs >nul`);
    lines.push(`:keep_${name}`);
  }

  lines.push(`rmdir /s /q "${backup}" 2>nul`);
  lines.push(`start "" "${relaunch}"`);
  writeFileSync(script, `${lines.join("\r\n")}\r\n`, "utf8");
  spawn("cmd.exe", ["/c", script], { detached: true, stdio: "ignore", windowsHide: true }).unref();
}

export function installDir(): string {
  return dirname(app.getPath("exe"));
}
