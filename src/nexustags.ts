import { net } from "electron";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { folders } from "./instance";

const API = "https://api.nexusmods.com/v1/games/fallout4";
const WEEK = 7 * 24 * 60 * 60 * 1000;

export type ModTag = {
  /** The Nexus Mods page number, for example 4598. */
  nexusId: number;
  /** The Nexus category name, for example "Bug Fixes". */
  category: string;
  title: string;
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
  const current = tags[name] ?? { nexusId: 0, category: "", title: "" };
  tags[name] = {
    nexusId: Number(tag.nexusId ?? current.nexusId ?? 0) || 0,
    category: String(tag.category ?? current.category ?? "").trim(),
    title: String(tag.title ?? current.title ?? "").trim(),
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
async function categoryNames(root: string, key: string): Promise<Record<string, string>> {
  const file = dataFile(root, "nexus-categories.json");
  const cache = readJson<{ at: number; names: Record<string, string> }>(file, { at: 0, names: {} });
  if (cache.at && Date.now() - cache.at < WEEK && Object.keys(cache.names ?? {}).length) {
    return cache.names;
  }

  const body = await apiJson<{ categories?: { category_id?: number; name?: string }[] }>(
    `${API}.json`,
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
  limit = 40,
): Promise<{ changed: boolean; error?: string }> {
  const key = String(apiKey ?? "").trim();
  if (!key) return { changed: false };

  const tags = loadTags(root);
  const pending = Object.entries(tags)
    .filter(([, tag]) => tag.nexusId > 0 && !tag.category)
    .slice(0, limit);
  if (!pending.length) return { changed: false };

  const cacheFile = dataFile(root, "nexus-mods.json");
  const cache = readJson<Record<string, { category: string }>>(cacheFile, {});

  let names: Record<string, string>;
  try {
    names = await categoryNames(root, key);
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
        const info = await apiJson<{ category_id?: number }>(`${API}/mods/${id}.json`, key);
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
        cache[id] = { category };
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
