import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isOfficial, sortOfficial } from "./gamefiles";
import { gameById, type GameDef } from "./games";
import { pluginType, type OrderEntry } from "./plugins";

/**
 * Sort a load order with LOOT's Fallout 4 masterlist.
 * The masterlist file holds the groups and the rules for each plugin, so the
 * app does not need LOOT itself.
 */

const MASTERLIST_BASE = "https://raw.githubusercontent.com/loot";

export type GroupDef = { name: string; after: string[] };

export type Rule = {
  name: string;
  regex: RegExp | null;
  group: string;
  after: string[];
  req: string[];
};

export type Masterlist = { groups: GroupDef[]; rules: Rule[] };

function stripComment(value: string): string {
  const cut = value.search(/\s#/);
  return (cut >= 0 ? value.slice(0, cut) : value).trim();
}

/** Read one YAML value: drop quotes, keep the text. */
function scalar(raw: string): string {
  let value = stripComment(raw);
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === "'" && last === "'") || (first === '"' && last === '"')) {
      value = value.slice(1, -1);
      value = first === "'" ? value.replace(/''/g, "'") : value.replace(/\\"/g, '"');
    }
  }
  return value.trim();
}

function inlineList(raw: string): string[] {
  const text = stripComment(raw);
  if (!text.startsWith("[") || !text.endsWith("]")) return [];
  return text
    .slice(1, -1)
    .split(",")
    .map((one) => scalar(one))
    .filter(Boolean);
}

/** A group name may be an anchor (`*dlcGroup`) or plain text. */
function groupName(raw: string, anchors: Map<string, string>): string {
  const value = scalar(raw);
  if (value.startsWith("*")) return anchors.get(value.slice(1).trim()) ?? "";
  return value;
}

export function parseMasterlist(text: string): Masterlist {
  const anchors = new Map<string, string>();
  const groups: GroupDef[] = [];
  const rules: Rule[] = [];
  const lines = text.split(/\r?\n/);

  let section = "";
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();

    // The file has other top level sections; only these two matter.
    if (/^[A-Za-z_]+:/.test(line)) {
      section = line.slice(0, line.indexOf(":")).trim();
      index += 1;
      continue;
    }

    if (section === "groups" && /^\s*-\s+name:/.test(line)) {
      const rest = line.replace(/^\s*-\s+name:/, "");
      const anchor = rest.match(/^\s*&([A-Za-z0-9_]+)\s*(.*)$/);
      const name = anchor ? scalar(anchor[2]) : scalar(rest);
      if (anchor) anchors.set(anchor[1], name);

      const group: GroupDef = { name, after: [] };
      index += 1;
      // `after: [ *one, *two ]` or a block list under it.
      while (index < lines.length && /^\s{4,}\S/.test(lines[index]) && !/^\s*-\s+name:/.test(lines[index])) {
        const field = lines[index];
        const after = field.match(/^\s+after:\s*(.*)$/);
        if (after) {
          group.after = inlineList(after[1]).map((one) => groupName(one, anchors)).filter(Boolean);
          index += 1;
          while (index < lines.length && /^\s{6,}-\s+/.test(lines[index])) {
            const item = groupName(lines[index].replace(/^\s*-\s+/, ""), anchors);
            if (item) group.after.push(item);
            index += 1;
          }
          continue;
        }
        index += 1;
      }
      groups.push(group);
      continue;
    }

    if (section === "plugins" && /^\s{2}-\s+name:/.test(line)) {
      const rule: Rule = { name: scalar(line.replace(/^\s*-\s+name:/, "")), regex: null, group: "", after: [], req: [] };
      try {
        rule.regex = new RegExp(`^(?:${rule.name})$`, "i");
      } catch {
        rule.regex = null;
      }

      index += 1;
      while (index < lines.length) {
        const field = lines[index];
        if (/^\s{2}-\s+name:/.test(field) || /^[A-Za-z_]+:/.test(field)) break;
        const group = field.match(/^\s+group:\s*(.*)$/);
        if (group) {
          rule.group = groupName(group[1], anchors);
          index += 1;
          continue;
        }
        const list = field.match(/^\s+(after|req):\s*(.*)$/);
        if (list) {
          const names = inlineList(list[2]).map((one) => scalar(one)).filter(Boolean);
          index += 1;
          while (index < lines.length && /^\s{6,}-\s+/.test(lines[index])) {
            const item = scalar(lines[index].replace(/^\s*-\s+/, ""));
            if (item) names.push(item);
            index += 1;
          }
          if (list[1] === "after") rule.after.push(...names);
          else rule.req.push(...names);
          continue;
        }
        const more = field.match(/^\s+(after|req):\s*$/);
        if (more) {
          index += 1;
          continue;
        }
        index += 1;
      }
      rules.push(rule);
      continue;
    }

    index += 1;
  }

  return { groups, rules };
}

/** Rank each group so that a group comes after the groups it lists. */
export function groupRanks(groups: GroupDef[]): Map<string, number> {
  const defs = new Map(groups.map((group) => [group.name.toLowerCase(), group]));
  const ranks = new Map<string, number>();

  const rankOf = (name: string, seen: Set<string>): number => {
    const key = name.toLowerCase();
    const known = ranks.get(key);
    if (known !== undefined) return known;
    const def = defs.get(key);
    if (!def || seen.has(key)) return 0;
    seen.add(key);
    let rank = 0;
    for (const before of def.after) rank = Math.max(rank, rankOf(before, seen) + 1);
    seen.delete(key);
    ranks.set(key, rank);
    return rank;
  };

  for (const group of groups) rankOf(group.name, new Set());
  return ranks;
}

/** The rule that fits a plugin best: an exact name first, then the last pattern. */
export function ruleFor(name: string, rules: Rule[]): Rule | null {
  let best: Rule | null = null;
  let bestScore = 0;
  const lower = name.toLowerCase();
  for (const rule of rules) {
    if (!rule.regex || !rule.regex.test(name)) continue;
    const score = rule.name.toLowerCase() === lower ? 2 : 1;
    if (score >= bestScore) {
      best = rule;
      bestScore = score;
    }
  }
  return best;
}

function resolvesTo(raw: string, names: string[]): string[] {
  const lower = raw.toLowerCase();
  const exact = names.filter((one) => one.toLowerCase() === lower);
  if (exact.length) return exact;
  let test: RegExp | null = null;
  try {
    test = new RegExp(`^(?:${raw})$`, "i");
  } catch {
    return [];
  }
  return names.filter((one) => test?.test(one));
}

/** 0 for a master file (ESM, ESL), 1 for a plugin file (ESP). */
export function kindRank(name: string): number {
  return pluginType(name) === "esp" ? 1 : 0;
}

/**
 * Put the plugins in masterlist order.
 * Groups come first, then the `after` and `req` rules, then the old order.
 */
export function sortWithMasterlist(
  plugins: OrderEntry[],
  master: Masterlist,
  game: GameDef = gameById("fallout4"),
): OrderEntry[] {
  if (plugins.length < 2) return plugins;

  // Every official file comes first, in the order the game loads them. Then the
  // mod masters, then the mod plugins that are not masters.
  const official = plugins.filter((entry) => isOfficial(entry.name, game));
  const byName = new Map(official.map((entry) => [entry.name, entry]));
  const gameFiles = sortOfficial(official.map((entry) => entry.name), game)
    .map((name) => byName.get(name))
    .filter((entry): entry is OrderEntry => Boolean(entry));
  const modPlugins = plugins.filter((entry) => !byName.has(entry.name));

  const ranks = groupRanks(master.groups);
  const defaultRank = ranks.get("default") ?? 0;

  /** Order one list: groups first, then the `after` and `req` rules, then the old order. */
  const schedule = (list: OrderEntry[]): OrderEntry[] => {
    if (!list.length) return [];
    const names = list.map((entry) => entry.name);
    const nodes = list.map((entry, position) => {
      const rule = ruleFor(entry.name, master.rules);
      const rank = rule?.group ? ranks.get(rule.group.toLowerCase()) ?? defaultRank : defaultRank;
      return {
        entry,
        key: entry.name.toLowerCase(),
        rank,
        position,
        after: rule?.after ?? [],
        req: rule?.req ?? [],
      };
    });

    const byKey = new Map(nodes.map((node) => [node.key, node]));
    const needs = new Map<string, Set<string>>();
    for (const node of nodes) {
      const set = new Set<string>();
      for (const raw of [...node.req, ...node.after]) {
        for (const name of resolvesTo(raw, names)) {
          const key = name.toLowerCase();
          if (key !== node.key && byKey.has(key)) set.add(key);
        }
      }
      needs.set(node.key, set);
    }

    // Preserve the same rank and tie breaks, including when breaking cycles.
    const ranked = [...byKey.values()].sort((a, b) => a.rank - b.rank || a.position - b.position);
    const remaining = new Set(ranked);
    const dependents = new Map<string, Set<string>[]>();
    for (const set of needs.values()) {
      for (const key of set) {
        if (!dependents.has(key)) dependents.set(key, []);
        dependents.get(key)!.push(set);
      }
    }
    const out: OrderEntry[] = [];
    while (remaining.size) {
      let next = remaining.values().next().value!;
      for (const node of remaining) {
        if (!needs.get(node.key)!.size) {
          next = node;
          break;
        }
      }
      remaining.delete(next);
      for (const set of dependents.get(next.key) ?? []) set.delete(next.key);
      out.push(next.entry);
    }
    return out;
  };

  // Every mod master file (ESM, ESL) goes above every mod plugin file (ESP).
  // The masterlist orders each half.
  const masters = modPlugins.filter((entry) => kindRank(entry.name) === 0);
  const others = modPlugins.filter((entry) => kindRank(entry.name) > 0);

  return [...gameFiles, ...schedule(masters), ...schedule(others)];
}

export function masterlistFile(root: string, game: GameDef = gameById("fallout4")): string {
  const name = game.id === "fallout4" ? "masterlist.yaml" : `masterlist-${game.id}.yaml`;
  return join(root, "data", "loot", name);
}

async function download(url: string): Promise<string> {
  const reply = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(20000) });
  if (!reply.ok) throw new Error(`The masterlist download failed (${reply.status}).`);
  const text = await reply.text();
  if (!text.includes("plugins:")) throw new Error("The masterlist file looks wrong.");
  return text;
}

/** Reuse a recent download across consecutive sorts. Older copies support offline sorting. */
export async function loadMasterlist(
  root: string,
  game: GameDef = gameById("fallout4"),
): Promise<{ text: string; fresh: boolean }> {
  const file = masterlistFile(root, game);
  const saved = existsSync(file);
  if (saved && Date.now() - statSync(file).mtimeMs < 15 * 60_000) {
    const text = readFileSync(file, "utf8");
    if (text.includes("plugins:")) return { text, fresh: false };
  }

  try {
    const text = await download(`${MASTERLIST_BASE}/${game.loot}/${game.lootBranch}/masterlist.yaml`);
    mkdirSync(join(root, "data", "loot"), { recursive: true });
    writeFileSync(file, text, "utf8");
    return { text, fresh: true };
  } catch (error) {
    if (saved) return { text: readFileSync(file, "utf8"), fresh: false };
    throw error;
  }
}

/** Sort the load order with the masterlist. Throws when there is no masterlist at all. */
export async function sortWithRules(
  root: string,
  plugins: OrderEntry[],
  game: GameDef = gameById("fallout4"),
): Promise<{ order: OrderEntry[]; note: string }> {
  const { text } = await loadMasterlist(root, game);
  const master = parseMasterlist(text);
  if (!master.rules.length) throw new Error("The masterlist file is empty.");
  const order = sortWithMasterlist(plugins, master, game);
  return { order, note: `Sorted ${order.length} Plugins.` };
}
