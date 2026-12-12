import type { OrderEntry, PluginFile } from "./plugins";

/**
 * Put every plugin after its master files.
 * The list keeps its own order where no master link says otherwise.
 */
export function sortByMasters(
  plugins: OrderEntry[],
  files: Map<string, PluginFile>,
): OrderEntry[] {
  const byKey = new Map(plugins.map((entry) => [entry.name.toLowerCase(), entry]));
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

  for (const entry of plugins) visit(entry.name.toLowerCase(), 0);
  return out;
}
