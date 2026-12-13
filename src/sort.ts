import { pluginType, type OrderEntry, type PluginFile } from "./plugins";

/** 0 for a master file (ESM, ESL), 1 for a plugin file (ESP). */
function kindRank(name: string): number {
  return pluginType(name) === "esp" ? 1 : 0;
}

/**
 * Put every plugin after its master files, with the master files first.
 * The list keeps its own order where nothing else says otherwise.
 */
export function sortByMasters(
  plugins: OrderEntry[],
  files: Map<string, PluginFile>,
): OrderEntry[] {
  // Master files go above plugin files. Inside one kind the list keeps its order.
  const ordered = plugins
    .map((entry, position) => ({ entry, position }))
    .sort(
      (left, right) =>
        kindRank(left.entry.name) - kindRank(right.entry.name) || left.position - right.position,
    )
    .map((one) => one.entry);

  const byKey = new Map(ordered.map((entry) => [entry.name.toLowerCase(), entry]));
  const done = new Set<string>();
  const out: OrderEntry[] = [];

  const visit = (key: string, depth: number) => {
    if (done.has(key) || !byKey.has(key)) return;
    // The mark stops a loop between two plugins.
    done.add(key);
    const entry = byKey.get(key) as OrderEntry;
    for (const master of files.get(key)?.masters ?? []) {
      const masterKey = master.toLowerCase();
      if (masterKey === key || !byKey.has(masterKey)) continue;
      if (depth < 200) visit(masterKey, depth + 1);
    }
    out.push(entry);
  };

  for (const entry of ordered) visit(entry.name.toLowerCase(), 0);
  return out;
}
