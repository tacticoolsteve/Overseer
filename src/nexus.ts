import { app, net } from "electron";
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { writeMeta } from "./downloadmeta";

const API = "https://api.nexusmods.com/v1";

export type NxmLink = {
  game: string;
  modId: string;
  fileId: string;
  key: string;
  expires: string;
};

/** nxm://fallout4/mods/1234/files/5678?key=…&expires=…&user_id=… */
export function parseNxm(link: string): NxmLink | null {
  const text = String(link ?? "").trim();
  const match = text.match(/^nxm:\/\/([^/]+)\/mods\/(\d+)\/files\/(\d+)/i);
  if (!match) return null;
  const query = new URLSearchParams(text.split("?")[1] ?? "");
  return {
    game: match[1].toLowerCase(),
    modId: match[2],
    fileId: match[3],
    key: query.get("key") ?? "",
    expires: query.get("expires") ?? "",
  };
}

function keyQuery(link: NxmLink): string {
  if (!link.key || !link.expires) return "";
  return `?key=${encodeURIComponent(link.key)}&expires=${encodeURIComponent(link.expires)}`;
}

async function apiJson<T>(url: string, key: string): Promise<T> {
  let response: Response;
  try {
    response = await net.fetch(url, {
      headers: { apikey: key, Accept: "application/json" },
      cache: "no-store",
    });
  } catch {
    throw new Error("Cannot reach Nexus Mods. Check your connection.");
  }
  if (response.status === 401) throw new Error("Nexus Mods does not accept your API key.");
  if (response.status === 403) {
    throw new Error(
      "Nexus Mods will not give a download link. A Premium account is needed for links. Download the file in your browser, then press Install.",
    );
  }
  if (response.status === 404) throw new Error("Nexus Mods cannot find that file.");
  if (!response.ok) throw new Error(`Nexus Mods answered ${response.status}.`);
  return (await response.json()) as T;
}

function safeName(name: string, fallback: string): string {
  const text = basename(String(name ?? ""))
    .replace(/[\\/:*?"<>|]/g, "-")
    .trim();
  return text || fallback;
}

/**
 * Fetch a file to a `.part` name, then rename it to its real name. The list
 * never shows a half-written archive, and two files can download at once.
 */
export async function saveDownload(
  url: string,
  dest: string,
  onProgress?: (received: number, total: number) => void,
): Promise<void> {
  const part = `${dest}.part`;
  let response: Response;
  try {
    response = await net.fetch(url, { cache: "no-store" });
  } catch {
    throw new Error("The Nexus download server did not answer.");
  }
  if (!response.ok || !response.body) throw new Error(`The download failed (${response.status}).`);

  const total = Number(response.headers.get("content-length") ?? 0) || 0;
  let received = 0;
  try {
    await pipeline(
      Readable.fromWeb(response.body as never),
      new Transform({
        transform(chunk: Buffer, _encoding, done) {
          received += chunk.length;
          onProgress?.(received, total);
          done(null, chunk);
        },
      }),
      createWriteStream(part),
    );
  } catch (error) {
    rmSync(part, { force: true });
    throw error;
  }
  rmSync(dest, { force: true });
  renameSync(part, dest);
}

/** Ask Nexus for the file, then save it in the downloads folder. */
export async function downloadNxm(options: {
  link: NxmLink;
  apiKey: string;
  destDir: string;
  onInfo?: (info: { name: string; title: string; version: string }) => void;
  onProgress?: (received: number, total: number) => void;
}): Promise<{ name: string; path: string }> {
  const { link, apiKey, destDir } = options;

  const details = await apiJson<{
    file_name?: string;
    name?: string;
    mod_version?: string;
    version?: string;
  }>(`${API}/games/${link.game}/mods/${link.modId}/files/${link.fileId}.json`, apiKey);
  const name = safeName(details.file_name ?? "", `Nexus ${link.modId}-${link.fileId}.zip`);

  // The page name and version, so the list does not show the archive name.
  let title = "";
  try {
    const mod = await apiJson<{ name?: string }>(`${API}/games/${link.game}/mods/${link.modId}.json`, apiKey);
    title = mod.name ?? "";
  } catch {
    /* the file name is enough */
  }
  const version = String(details.mod_version ?? details.version ?? "");
  options.onInfo?.({ name, title, version });

  const links = await apiJson<{ URI: string }[]>(
    `${API}/games/${link.game}/mods/${link.modId}/files/${link.fileId}/download_link.json${keyQuery(link)}`,
    apiKey,
  );
  const url = Array.isArray(links) ? links[0]?.URI : "";
  if (!url) throw new Error("Nexus Mods gave no download link.");

  mkdirSync(destDir, { recursive: true });
  const file = join(destDir, name);
  await saveDownload(url, file, options.onProgress);

  if (!existsSync(file)) throw new Error("The download did not land in the downloads folder.");
  writeMeta(destDir, name, {
    title,
    version,
    source: "nexus",
    nexusId: Number(link.modId) || 0,
  });
  return { name, path: file };
}

/** Make this app the handler for nxm links. */
export function registerProtocol(): boolean {
  if (!app.isPackaged) return false;
  try {
    return app.setAsDefaultProtocolClient("nxm");
  } catch {
    return false;
  }
}
