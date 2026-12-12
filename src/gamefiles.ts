/** The Fallout 4 base game files, in the order the game loads them. */
const BASE_ORDER = [
  "fallout4.esm",
  "dlcrobot.esm",
  "dlcworkshop01.esm",
  "dlccoast.esm",
  "dlcworkshop02.esm",
  "dlcworkshop03.esm",
  "dlcnukaworld.esm",
];

export function isOfficial(name: string): boolean {
  const lower = name.toLowerCase();
  if (BASE_ORDER.includes(lower)) return true;
  if (/^dlc[a-z0-9_]*\.es[ml]$/.test(lower)) return true;
  // Creation Club content.
  if (/^cc[a-z0-9_-]*\.es[mlp]$/.test(lower)) return true;
  return false;
}

/** 0..6 for the main files, 10 for DLC-like names, 20 for Creation Club files. */
export function officialRank(name: string): number {
  const index = BASE_ORDER.indexOf(name.toLowerCase());
  if (index >= 0) return index;
  if (/^dlc/i.test(name)) return 10;
  if (/^cc/i.test(name)) return 20;
  return 30;
}

/** Put the game's own files first, in the order the game expects them. */
export function sortOfficial(names: string[]): string[] {
  return [...names].sort((a, b) => {
    const rank = officialRank(a) - officialRank(b);
    if (rank !== 0) return rank;
    return a.localeCompare(b);
  });
}

/** Official files always load before mod files, and always in base order. */
export function orderPlugins(names: string[]): string[] {
  const official = sortOfficial(names.filter((name) => isOfficial(name)));
  const rest = names.filter((name) => !isOfficial(name));
  return [...official, ...rest];
}
