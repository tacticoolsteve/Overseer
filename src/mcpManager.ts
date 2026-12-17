import * as fs from "node:fs";
import { join, isAbsolute } from "node:path";
import { randomUUID } from "node:crypto";
import * as instance from "./instance";
import * as profiles from "./profiles";
import * as mods from "./mods";
import * as plugins from "./plugins";
import { isGameId, gameById } from "./games";
import { isOfficial } from "./gamefiles";
import { sortWithRules } from "./loot";
import { sortByMasters } from "./sort";
import { readMeta } from "./downloadmeta";

type Args = Record<string, any>;
type Target = {
  id: string;
  name: string;
  workspace: string;
  dirs: any;
  paths: string[];
  data: string;
};

const key = (s: string) => s.toLowerCase();
const read = (path: string) => fs.readFileSync(path, "utf8");
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error(message);
}

function plain(path: string): string {
  const stat = fs.lstatSync(path);
  check(
    !stat.isSymbolicLink() && (stat.isDirectory() || (stat.isFile() && stat.nlink === 1)),
    "Unsupported link or special file: " + path,
  );
  return path;
}

function validateSource(dir: string): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    check(
      !/^(fomod|root|_root|__root__)$|\.(exe|dll|cmd|bat|ps1|lnk|com|msi|vbs|zip|rar|7z)$/i.test(entry.name),
      "Requires manual installation: " + entry.name,
    );
    const path = plain(join(dir, entry.name));
    if (entry.isDirectory()) validateSource(path);
  }
}

type ArchiveMap = Record<string, string>;

function readMap(file: string): ArchiveMap {
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

function writeMap(file: string, value: ArchiveMap): void {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

const normName = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['\u2019`]/g, "")
    .replace(/[^a-z0-9]+/g, "");

const wordList = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['\u2019`]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

const wordStem = (word: string) => (word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word);

/** True when the shorter word list matches the start of the longer one. */
function wordPrefix(shorter: string[], longer: string[]): boolean {
  if (!shorter.length || shorter.length > longer.length) return false;
  return shorter.every((word, index) => wordStem(word) === wordStem(longer[index]));
}

/**
 * Match an archive name to a mod or tool name. Exact names win. A name that is
 * the start of the other name matches when extra words follow, such as SE, 2k,
 * AIO, PDB support or JSON fix. A plural s on the last shared word is ignored.
 */
function nameScore(texts: string[], target: string): number {
  const targetNorm = normName(target);
  const targetWords = wordList(target);
  if (!targetNorm || !targetWords.length) return 0;
  let best = 0;
  for (const text of texts) {
    if (!text) continue;
    if (normName(text) === targetNorm) return 1000;
    const words = wordList(text);
    if (!words.length) continue;
    if (targetNorm.length >= 3 && wordPrefix(targetWords, words)) {
      const extra = words.length - targetWords.length;
      best = Math.max(best, 500 + targetWords.length * 10 - extra);
    }
    if (normName(text).length >= 3 && wordPrefix(words, targetWords)) {
      const extra = targetWords.length - words.length;
      best = Math.max(best, 400 + words.length * 10 - extra);
    }
  }
  return best;
}

/** Link installed mods and tools to their archives, so Downloads shows Installed. */
export function linkDownloadArchive(
  downloadsDir: string,
  dataDir: string,
  mods: string[],
  tools: string[] = [],
): void {
  try {
    const installsFile = join(dataDir, "installs.json");
    const uninstalledFile = join(dataDir, "uninstalled.json");
    const installs = readMap(installsFile);
    const uninstalled = readMap(uninstalledFile);
    const targets = [
      ...mods.map((name) => ({ name, tool: false })),
      ...tools.map((name) => ({ name, tool: true })),
    ];
    const archives = fs
      .readdirSync(downloadsDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.(zip|7z|rar)$/i.test(entry.name))
      .map((entry) => ({
        name: entry.name,
        stem: entry.name.replace(/\.[a-z0-9]+$/i, ""),
        at: fs.statSync(join(downloadsDir, entry.name)).mtimeMs,
        meta: readMeta(downloadsDir, entry.name),
      }))
      .sort((a, b) => b.at - a.at);
    let changed = false;
    let cleaned = false;
    for (const archive of archives) {
      if (installs[archive.name]) continue;
      const blocked = uninstalled[archive.name] ?? "";
      let match = "";
      let best = 0;
      for (const target of targets) {
        if (blocked && key(blocked) !== key(target.name)) continue;
        const score = nameScore([archive.meta.title, archive.stem], target.name);
        if (score > best) {
          best = score;
          match = target.name;
        }
      }
      if (!match) continue;
      installs[archive.name] = match;
      if (uninstalled[archive.name]) {
        delete uninstalled[archive.name];
        cleaned = true;
      }
      changed = true;
    }
    if (changed) {
      fs.mkdirSync(dataDir, { recursive: true });
      writeMap(installsFile, installs);
    }
    if (cleaned) writeMap(uninstalledFile, uninstalled);
  } catch {
    /* The Downloads tag is nice to have. Never fail an install over it. */
  }
}

function target(root: string): Target {
  const settingsFile = plain(join(plain(join(root, "data")), "settings.json"));
  let raw: any;
  try {
    raw = JSON.parse(read(settingsFile));
  } catch {
    throw Error("Cannot read Overseer settings");
  }
  const settings = instance.loadSettings(root);
  const id = settings.gameId;
  check(
    id && id === raw.activeGame && settings.setupDone && isAbsolute(settings.dataDir ?? ""),
    "Complete setup and explicitly select a game in Overseer.",
  );
  const workspace = plain(instance.gameWorkspace(id, root));
  const dirs = instance.folders(workspace);
  for (const path of [dirs.mods, dirs.profiles, dirs.data]) plain(path);
  const name = read(plain(profiles.activeProfileFile(workspace))).trim();
  check(name && profiles.listProfiles(workspace).includes(name), "Select a valid active profile.");
  const dir = plain(join(dirs.profiles, name));
  const paths = ["modlist.txt", "plugins.txt"].map((f) => plain(join(dir, f)));
  return { id, name, workspace, dirs, paths, data: plain(settings.dataDir ?? "") };
}

function inspect(t: Target, profile: any, installed: any[], sort: boolean): any {
  const game = gameById(t.id);
  const scan = plugins.scanDataDir(t.data);
  check(scan.exists && !scan.error, "Cannot scan game Data.");
  const files = new Map<string, any>(scan.plugins.map((p: any) => [key(p.name), p]));
  const blockers: string[] = [];
  const byName = new Map(installed.map(m => [m.name, m]));
  const enabled: any[] = [];
  for (const row of profile.mods) {
    if (row.separator || !row.enabled) continue;
    const mod = byName.get(row.name);
    if (!mod) {
      blockers.push("Missing mod: " + row.name);
      continue;
    }
    enabled.push(mod);
    for (const p of plugins.scanDataDir(mods.contentRoot(mod.path).root).plugins) {
      if (files.has(key(p.name))) blockers.push("Multiple providers: " + p.name);
      files.set(key(p.name), p);
    }
  }
  if (fs.existsSync(t.dirs.overwrite)) {
    const extra = mods.folderFiles(plain(t.dirs.overwrite));
    if (extra.length) enabled.push({ name: "[Overwrite]", files: extra });
    for (const f of extra)
      if (/^[^/\\]+\.(esp|esm|esl)$/i.test(f)) blockers.push("Inspect Overwrite plugin: " + f);
  }
  if (sort) {
    const official = (p: any) => isOfficial(p.name, game);
    const order = profile.plugins;
    profile.plugins = [order.filter(official), order.filter((p: any) => !official(p))].flatMap((group: any[]) =>
      sortByMasters(group, files),
    );
  }
  for (const p of profile.plugins) {
    const file = files.get(key(p.name));
    if (!file || (p.active && file.headerError)) blockers.push("Missing or unreadable: " + p.name);
    if (p.active && file?.masters.some((m: string) => key(m) === key(p.name)))
      blockers.push("Self dependency: " + p.name);
  }
  const report = plugins.analyzeOrder(profile.plugins, files, scan.archives, { virtual: true, game });
  for (const problem of report.problems)
    if (problem.level === "error") blockers.push(problem.message);
  const conflicts = mods.conflicts(enabled).list;
  return {
    game: t.id,
    profile,
    installed: installed.map(({ name, plugins: modPlugins }: any) => ({ name, plugins: modPlugins })),
    requirements: [...files.values()].map(({ name, masters }: any) => ({ name, masters })),
    blockers,
    report,
    conflictingMods: [...new Set<string>(conflicts.flatMap((c: any) => c.mods))],
    conflictCount: conflicts.length,
    conflicts: conflicts.slice(0, 100),
  };
}

function toolStatus(root: string, t: Target, create?: string) {
  const base = join(root, "tools");
  const dir = join(base, t.id);
  const folder = (path: string) => {
    if (create !== undefined && !fs.existsSync(path)) fs.mkdirSync(path);
    if (fs.existsSync(path)) check(fs.statSync(plain(path)).isDirectory(), "Expected tool directory");
  };
  if (create !== undefined) {
    check(typeof create === "string" && /^[a-z0-9][a-z0-9 _()-]{0,79}$/i.test(create)
      && create === create.trim() && !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(create), "Invalid utility name");
  }
  folder(base);
  folder(dir);
  const path = create === undefined ? undefined : join(dir, create);
  if (path) folder(path);
  const guidance = t.id === "skyrimse"
    ? "Check runtime and renderer support. Build required BodySlide meshes and PGPatcher output before LOD. For a compatible setup use terrain xLODGen, TexGen, then DynDOLOD."
    : "Check the exact game edition and utility support before generating meshes or LOD. Use only presets for this game.";
  return { game: t.id, profile: t.name, downloads: t.dirs.downloads, tools: dir,
    shared: instance.listTools(root).filter(name => !isGameId(name)),
    utilities: fs.existsSync(dir)
      ? fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name) : [],
    guidance, output: "Keep each generated output in a separate prepared Data folder under downloads. Inspect conflicts and sort after enabling.",
    ...(path ? { path, applied: true } : {}) };
}

export function manager(root: string, trusted: boolean, acceptPriority = false) {
  check(root && isAbsolute(root), "Supply an absolute Overseer installation root.");
  const t = target(root);
  const current = () => check(same(target(root), t), "Active target changed. Restart MCP.");
  const load = () => profiles.loadProfile(t.workspace, t.name);
  const bytes = () => t.paths.map(read);
  const restore = (data: any[]) => t.paths.forEach((path, i) => fs.writeFileSync(plain(path), data[i]));
  const journal = join(t.dirs.data, "mcp-history");
  const lock = join(t.dirs.data, "mcp.lock");
  const apply = (action: string, args: Args, sorted?: any[]): any => {
    current();
    const scan = () => mods.scanMods(t.dirs.mods, true);
    if (action === "inspect") return inspect(t, load(), scan(), false);
    if (action === "tool_status") return toolStatus(root, t);
    check(trusted, "Read-only session");
    if (action === "prepare_tool") {
      check(typeof args.name === "string", "Specify a utility");
      return toolStatus(root, t, args.name);
    }
    fs.mkdirSync(lock);
    let stage: string | undefined;
    let backup: string | undefined;
    let writing = false;
    try {
      const before = bytes();
      const profile: any = load();
      const installed: any[] = scan();
      let undo: any;
      let pending: string | undefined;
      let newlyEnabled: string | undefined;
      if (action === "undo") {
        check(/^[a-f0-9-]{36}$/.test(String(args.snapshot ?? "")), "Invalid snapshot");
        plain(journal);
        undo = JSON.parse(read(plain(join(journal, String(args.snapshot) + ".json"))));
        check(undo.profile === t.name && same(before, undo.after), "Profile changed since snapshot");
      } else {
        if (action === "install") {
          const name = args.name;
          check(
            typeof name === "string" &&
              /^[a-z0-9][a-z0-9 _()-]{0,79}$/i.test(name) &&
              name === name.trim() &&
              !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name),
            "Invalid mod folder name",
          );
          const source = plain(join(plain(t.dirs.downloads), name));
          check(
            !fs.existsSync(join(t.dirs.mods, name)) &&
              !profile.mods.some((m: any) => key(m.name) === key(name)),
            "Mod already exists or name is ambiguous",
          );
          validateSource(source);
          const info = mods.modInfo(source);
          check(
            info.files.length &&
              !info.rootFiles.length &&
              !info.files.some((f: string) => /\/.*\.(esp|esl|esm)$/i.test(f)),
            "Expected a prepared Data layout",
          );
          installed.push(info);
          pending = source;
        }
        if (action === "install" || action === "enable") {
          const mod = installed.find((m) => m.name === args.name);
          check(mod, "Use an exact installed mod name");
          const row = profile.mods.find((m: any) => key(m.name) === key(mod.name));
          check(!row || (!row.separator && row.name === mod.name), "Ambiguous profile entry");
          if (!row?.enabled) newlyEnabled = mod.name;
          if (row) row.enabled = true;
          else profile.mods.push({ name: mod.name, enabled: true });
          for (const name of mod.plugins) {
            const p = profile.plugins.find((one: any) => key(one.name) === key(name));
            if (p) p.active = true;
            else profile.plugins.push({ name, active: true });
          }
        } else if (action === "order") {
          const order = args.plugins;
          check(
            Array.isArray(order) &&
              order.length === profile.plugins.length &&
              new Set(order).size === order.length,
            "Supply every plugin exactly once",
          );
          profile.plugins = order.map((name: string) => {
            const p = profile.plugins.find((one: any) => one.name === name);
            check(p, "Unknown plugin");
            return p;
          });
        } else if (sorted) profile.plugins = sorted;
        else check(action === "fix", "Unknown tool");
        const plan = inspect(t, profile, installed, !sorted && action !== "order");
        if (newlyEnabled && !acceptPriority && plan.conflictingMods.includes(newlyEnabled))
          plan.blockers.push("Shared files need a winner. Resolve manually or start with --accept-priority.");
        if (plan.blockers.length) return { ...plan, applied: false, preview: true };
      }
      current();
      check(same(before, bytes()), "Profile changed during scan");
      fs.mkdirSync(journal, { recursive: true });
      plain(journal);
      const snapshot = randomUUID();
      backup = join(journal, snapshot + ".json");
      const record = { profile: t.name, before };
      fs.writeFileSync(backup, JSON.stringify(record), { flag: "wx" });
      if (pending) {
        stage = fs.mkdtempSync(join(t.dirs.mods, ".mcp-"));
        fs.cpSync(pending, stage, { recursive: true });
        const result = mods.adoptFolder(t.dirs.mods, stage, args.name);
        check(result.mod === args.name, "Install destination changed");
      }
      current();
      check(same(before, bytes()), "Profile changed during install");
      writing = true;
      if (undo) restore(undo.before);
      else profiles.saveProfile(t.workspace, profile);
      current();
      const saved = load();
      check(undo ? same(bytes(), undo.before) : same(profile, saved), "Profile verification failed");
      const result = inspect(t, saved, scan(), false);
      check(undo || !result.blockers.length, "Post-write verification failed");
      fs.writeFileSync(backup + ".tmp", JSON.stringify({ ...record, after: bytes() }), { flag: "wx" });
      fs.renameSync(backup + ".tmp", backup);
      if (action === "install") linkDownloadArchive(t.dirs.downloads, t.dirs.data, [args.name]);
      return { ...result, applied: true, snapshot };
    } catch (error) {
      if (writing) {
        current();
        restore(JSON.parse(read(backup as string)).before);
      }
      throw error;
    } finally {
      fs.rmdirSync(lock);
      if (stage) fs.rmSync(stage, { recursive: true, force: true });
    }
  };

  async function sort(authorized: () => boolean) {
    current();
    const before = bytes();
    const entries = load().plugins;
    let order;
    let sortLog;
    try {
      const result = await sortWithRules(t.workspace, entries, gameById(t.id));
      order = result.order;
      sortLog = result.note;
    } catch {
      sortLog = "Masterlist unavailable. Used dependency sort.";
    }
    check(authorized(), "Session permissions changed");
    current();
    check(same(before, bytes()), "Profile changed during sort");
    return { ...apply("fix", {}, order), sortLog };
  }
  return (action: string, args: Args = {}, authorized = () => true): any => {
    if (action !== "sort") return apply(action, args);
    check(trusted, "Read-only session");
    return sort(authorized);
  };
}
