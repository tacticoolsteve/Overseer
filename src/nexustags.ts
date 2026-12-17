import { net } from "electron";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { folders } from "./instance";

const WEEK = 7 * 24 * 60 * 60 * 1000;
const VERSION_AGE = 6 * 60 * 60 * 1000;

function apiBase(game: string): string {
  return `https://api.nexusmods.com/v1/games/${encodeURIComponent(game || "fallout4")}`;
}

/** Cache names stay the same for Fallout 4, so old caches still count. */
function cacheFileFor(root: string, base: string, game: string): string {
  const name = game === "fallout4" ? `${base}.json` : `${base}-${game}.json`;
  return dataFile(root, name);
}

export type ModTag = {
  /** The Nexus Mods page number, for example 4598. */
  nexusId: number;
  /** The Nexus category name, for example "Bug Fixes". */
  category: string;
  title: string;
  /** The version of the installed archive, for example "2.2.2a". */
  version: string;
  /** The newest version on the Nexus Mods page. */
  latest: string;
  /** True when the user stopped the version check for this mod. */
  noUpdate: boolean;
};

export type Tags = Record<string, ModTag>;

function dataFile(root: string, name: string): string {
  return join(folders(root).data, name);
}

function readJson<T>(file: string, fallback: T): T {
  if (!existsSync(file)) return fallback;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}

function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

export function loadTags(root: string): Tags {
  const raw = readJson<Record<string, Partial<ModTag>>>(dataFile(root, "modtags.json"), {});
  const tags: Tags = {};
  for (const [name, value] of Object.entries(raw)) {
    if (!name || !value || typeof value !== "object") continue;
    tags[name] = {
      nexusId: Number(value.nexusId ?? 0) || 0,
      category: String(value.category ?? "").trim(),
      title: String(value.title ?? "").trim(),
      version: String(value.version ?? "").trim(),
      latest: String(value.latest ?? "").trim(),
      noUpdate: Boolean(value.noUpdate),
    };
  }
  return tags;
}

export function saveTags(root: string, tags: Tags): void {
  writeJson(dataFile(root, "modtags.json"), tags);
}

/** Keep the Nexus id and the category of one installed mod. */
export function setTag(root: string, name: string, tag: Partial<ModTag>): void {
  if (!name) return;
  const tags = loadTags(root);
  const current = tags[name] ?? {
    nexusId: 0,
    category: "",
    title: "",
    version: "",
    latest: "",
    noUpdate: false,
  };
  tags[name] = {
    nexusId: Number(tag.nexusId ?? current.nexusId ?? 0) || 0,
    category: String(tag.category ?? current.category ?? "").trim(),
    title: String(tag.title ?? current.title ?? "").trim(),
    version: String(tag.version ?? current.version ?? "").trim(),
    latest: String(tag.latest ?? current.latest ?? "").trim(),
    noUpdate: Boolean(tag.noUpdate ?? current.noUpdate),
  };
  saveTags(root, tags);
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
  if (!response.ok) throw new Error(`Nexus Mods answered ${response.status}.`);
  return (await response.json()) as T;
}

/** Category id → name. Cached for a week, because the list changes seldom. */
async function categoryNames(root: string, key: string, game: string): Promise<Record<string, string>> {
  const file = cacheFileFor(root, "nexus-categories", game);
  const cache = readJson<{ at: number; names: Record<string, string> }>(file, { at: 0, names: {} });
  if (cache.at && Date.now() - cache.at < WEEK && Object.keys(cache.names ?? {}).length) {
    return cache.names;
  }

  const body = await apiJson<{ categories?: { category_id?: number; name?: string }[] }>(
    `${apiBase(game)}.json`,
    key,
  );
  const names: Record<string, string> = {};
  for (const category of body.categories ?? []) {
    const id = String(category.category_id ?? "");
    const name = String(category.name ?? "").trim();
    if (id && name) names[id] = name;
  }
  if (Object.keys(names).length) writeJson(file, { at: Date.now(), names });
  return names;
}

/**
 * Ask Nexus for the category of every mod that still has no tag. The answers
 * are kept, so each mod is asked about once.
 */
export async function resolveTags(
  root: string,
  apiKey: string,
  game = "fallout4",
  limit = 40,
): Promise<{ changed: boolean; error?: string }> {
  const key = String(apiKey ?? "").trim();
  if (!key) return { changed: false };
  const domain = String(game || "fallout4").toLowerCase();

  const tags = loadTags(root);
  const pending = Object.entries(tags)
    .filter(([, tag]) => tag.nexusId > 0 && !tag.category)
    .slice(0, limit);
  if (!pending.length) return { changed: false };

  const cacheFile = cacheFileFor(root, "nexus-mods", domain);
  const cache = readJson<Record<string, { category: string; version: string; at: number }>>(
    cacheFile,
    {},
  );

  let names: Record<string, string>;
  try {
    names = await categoryNames(root, key, domain);
  } catch (error) {
    return { changed: false, error: (error as Error).message };
  }

  let changed = false;
  let cached = false;
  for (const [mod, tag] of pending) {
    const id = String(tag.nexusId);
    let category = String(cache[id]?.category ?? "").trim();
    if (!category) {
      try {
        const info = await apiJson<{ category_id?: number }>(`${apiBase(domain)}/mods/${id}.json`, key);
        category = names[String(info.category_id ?? "")] ?? "";
      } catch (error) {
        const message = (error as Error).message;
        // A bad key stops every later call. One missing mod does not.
        if (/API key/i.test(message)) {
          if (changed) saveTags(root, tags);
          return { changed, error: message };
        }
        continue;
      }
      if (category) {
        const seen = cache[id] ?? { category: "", version: "", at: 0 };
        cache[id] = { ...seen, category };
        cached = true;
      }
      await new Promise((done) => setTimeout(done, 100));
    }
    if (category && tags[mod] && tags[mod].category !== category) {
      tags[mod] = { ...tags[mod], category };
      changed = true;
    }
  }

  if (changed) saveTags(root, tags);
  if (cached) writeJson(cacheFile, cache);
  return { changed };
}

/**
 * Ask Nexus for the newest version of every mod that has a page number.
 * Each answer is kept for six hours. A mod with updates off is not asked about.
 */
export async function resolveVersions(
  root: string,
  apiKey: string,
  game = "fallout4",
  options: { force?: boolean; limit?: number; names?: string[] } = {},
): Promise<{ changed: boolean; error?: string }> {
  const key = String(apiKey ?? "").trim();
  if (!key) return { changed: false };
  const domain = String(game || "fallout4").toLowerCase();

  const only = options.names ? new Set(options.names.map((name) => String(name))) : null;
  const tags = loadTags(root);
  const pending = Object.entries(tags)
    .filter(([name, tag]) => tag.nexusId > 0 && !tag.noUpdate && (!only || only.has(name)))
    .slice(0, options.limit ?? 80);
  if (!pending.length) return { changed: false };

  const cacheFile = cacheFileFor(root, "nexus-mods", domain);
  const cache = readJson<Record<string, { category?: string; version?: string; at?: number }>>(
    cacheFile,
    {},
  );
  const now = Date.now();
  let changed = false;
  let cached = false;

  for (const [mod, tag] of pending) {
    const id = String(tag.nexusId);
    const seen = cache[id] ?? {};
    let version = String(seen.version ?? "").trim();
    const fresh = !options.force && seen.at && now - seen.at < VERSION_AGE;

    if (!version || !fresh) {
      try {
        const info = await apiJson<{ version?: string }>(`${apiBase(domain)}/mods/${id}.json`, key);
        version = String(info.version ?? "").trim();
      } catch (error) {
        const message = (error as Error).message;
        // A bad key stops every later call. One missing mod does not.
        if (/API key/i.test(message)) {
          if (changed) saveTags(root, tags);
          if (cached) writeJson(cacheFile, cache);
          return { changed, error: message };
        }
        continue;
      }
      cache[id] = { ...seen, version, at: now };
      cached = true;
      await new Promise((done) => setTimeout(done, 100));
    }

    if (version && tags[mod] && tags[mod].latest !== version) {
      tags[mod] = { ...tags[mod], latest: version };
      changed = true;
    }
  }

  if (changed) saveTags(root, tags);
  if (cached) writeJson(cacheFile, cache);
  return { changed };
}
