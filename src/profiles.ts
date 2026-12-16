import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { OrderEntry } from "./plugins";
import { folders } from "./instance";

/** A row in the mod list: a mod, or a separator that holds a place and a colour. */
export type ModEntry = {
  name: string;
  enabled: boolean;
  separator?: boolean;
  color?: string;
  collapsed?: boolean;
};

/** A separator line in modlist.txt: "#sep|Name|#RRGGBB|1" for a closed one. A comment for other tools. */
const SEP_PREFIX = "#sep|";
export type Profile = { name: string; mods: ModEntry[]; plugins: OrderEntry[] };

export function cleanName(name: string): string {
  return String(name ?? "")
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

export function listProfiles(root: string): string[] {
  const dir = folders(root).profiles;
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
}

function profileDir(root: string, name: string): string {
  return join(folders(root).profiles, name);
}

/** modlist.txt: one mod per line, "+" enabled, "-" disabled, top of the list first. The bottom mod loads last and wins. */
function readModlist(file: string): ModEntry[] {
  if (!existsSync(file)) return [];
  const out: ModEntry[] = [];
  const seen = new Set<string>();
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const text = line.trim();
    if (text.startsWith(SEP_PREFIX)) {
      const [, name, color, collapsed] = text.split("|");
      const clean = (name ?? "").trim();
      if (!clean || seen.has(clean.toLowerCase())) continue;
      seen.add(clean.toLowerCase());
      out.push({
        name: clean,
        enabled: false,
        separator: true,
        color: color ?? "",
        collapsed: collapsed === "1",
      });
      continue;
    }
    if (!text || text.startsWith("#")) continue;
    const enabled = text.startsWith("+");
    const name = (enabled || text.startsWith("-") ? text.slice(1) : text).trim();
    if (!name || name.includes("/") || name.includes("\\")) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name, enabled });
  }
  return out;
}

function writeModlist(file: string, mods: ModEntry[]): void {
  const lines = mods.map((mod) =>
    mod.separator
      ? `${SEP_PREFIX}${mod.name}|${mod.color ?? ""}${mod.collapsed ? "|1" : ""}`
      : `${mod.enabled ? "+" : "-"}${mod.name}`,
  );
  writeFileSync(file, lines.join("\r\n") + (lines.length ? "\r\n" : ""), "utf8");
}

function readPlugins(file: string): OrderEntry[] {
  if (!existsSync(file)) return [];
  const out: OrderEntry[] = [];
  const seen = new Set<string>();
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const text = line.trim();
    if (!text || text.startsWith("#")) continue;
    const active = text.startsWith("*");
    const name = (active ? text.slice(1) : text).trim();
    if (!/\.(esm|esp|esl)$/i.test(name)) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name, active });
  }
  return out;
}

function writePlugins(file: string, plugins: OrderEntry[]): void {
  const lines = plugins.map((entry) => `${entry.active ? "*" : ""}${entry.name}`);
  writeFileSync(file, lines.join("\r\n") + (lines.length ? "\r\n" : ""), "utf8");
}

export function loadProfile(root: string, name: string): Profile {
  const dir = profileDir(root, name);
  return {
    name,
    mods: readModlist(join(dir, "modlist.txt")),
    plugins: readPlugins(join(dir, "plugins.txt")),
  };
}

export function saveProfile(root: string, profile: Profile): void {
  const dir = profileDir(root, profile.name);
  mkdirSync(dir, { recursive: true });
  writeModlist(join(dir, "modlist.txt"), profile.mods);
  writePlugins(join(dir, "plugins.txt"), profile.plugins);
}

export function activeProfileFile(root: string): string {
  return join(folders(root).data, "active.txt");
}

export function activeProfile(root: string): string {
  const file = activeProfileFile(root);
  const names = listProfiles(root);
  const saved = existsSync(file) ? readFileSync(file, "utf8").trim() : "";
  if (saved && names.includes(saved)) return saved;
  return names[0] ?? "";
}

export function setActiveProfile(root: string, name: string): void {
  mkdirSync(folders(root).data, { recursive: true });
  writeFileSync(activeProfileFile(root), name, "utf8");
}

/** First start: one profile with all base game plugins on. */
export function ensureProfile(root: string, basePlugins: string[]): Profile {
  const names = listProfiles(root);
  let name = activeProfile(root);
  if (!name) {
    name = names[0] ?? "Default";
    setActiveProfile(root, name);
  }
  const file = join(profileDir(root, name), "plugins.txt");
  if (existsSync(file)) return loadProfile(root, name);

  const profile: Profile = {
    name,
    mods: [],
    plugins: basePlugins.map((plugin) => ({ name: plugin, active: true })),
  };
  saveProfile(root, profile);
  return profile;
}

export function createProfile(root: string, name: string, from: Profile): Profile {
  const clean = cleanName(name);
  if (!clean) throw new Error("Give the profile a name.");
  if (listProfiles(root).some((entry) => entry.toLowerCase() === clean.toLowerCase())) {
    throw new Error(`There is already a profile called "${clean}".`);
  }
  const profile: Profile = {
    name: clean,
    mods: from.mods.map((mod) => ({ ...mod })),
    plugins: from.plugins.map((plugin) => ({ ...plugin })),
  };
  saveProfile(root, profile);
  return profile;
}

export function deleteProfile(root: string, name: string): void {
  const names = listProfiles(root);
  if (names.length <= 1) throw new Error("You need at least one profile.");
  if (!names.includes(name)) throw new Error(`There is no profile called "${name}".`);
  rmSync(profileDir(root, name), { recursive: true, force: true });
  const next = listProfiles(root)[0];
  if (next) setActiveProfile(root, next);
}

export function profilePath(root: string, name: string): string {
  return profileDir(root, name);
}

export function profileExists(root: string, name: string): boolean {
  const dir = profileDir(root, name);
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}
