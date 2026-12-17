import { gameById, isOfficialFor, officialRankFor, type GameDef } from "./games";

/** The game's own files, in the order the game loads them. */
export function isOfficial(name: string, game: GameDef = gameById("fallout4")): boolean {
  return isOfficialFor(game, name);
}

/** 0.. for the main files, 10 for other official files, 30 for mods. */
export function officialRank(name: string, game: GameDef = gameById("fallout4")): number {
  return officialRankFor(game, name);
}

/** Put the game's own files first, in the order the game expects them. */
export function sortOfficial(
  names: string[],
  game: GameDef = gameById("fallout4"),
): string[] {
  return [...names].sort((a, b) => {
    const rank = officialRank(a, game) - officialRank(b, game);
    if (rank !== 0) return rank;
    return a.localeCompare(b);
  });
}

/** Official files always load before mod files, and always in base order. */
export function orderPlugins(
  names: string[],
  game: GameDef = gameById("fallout4"),
): string[] {
  const official = sortOfficial(names.filter((name) => isOfficial(name, game)), game);
  const rest = names.filter((name) => !isOfficial(name, game));
  return [...official, ...rest];
}
