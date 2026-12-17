/** The games Overseer handles, with the files and folders each one uses. */

export type GameId =
  | "fallout4"
  | "fallout3"
  | "falloutnv"
  | "skyrimse"
  | "oblivion"
  | "oblivionremastered"
  | "starfield";

export type GameTheme = "vault-tec" | "nordic" | "imperial" | "constellation";

export type GameDef = {
  id: GameId;
  name: string;
  /** The folder of this game inside the Overseer install folder. */
  folder: string;
  theme: GameTheme;
  /** Nexus Mods game name for links and the API. */
  nexus: string;
  steamIds: number[];
  /** Steam library folder names for this game. */
  folders: string[];
  /** The game program in the install folder. */
  exe: string;
  /** A second program path, when the game runs from a sub folder. */
  altExe?: string;
  /** Data folder path inside the install folder; empty means "Data". */
  dataSubdir: string;
  mainPlugin: string;
  /** Official plugins in load order. */
  official: string[];
  /** Other official file names. */
  officialExtra?: RegExp;
  /** The %LOCALAPPDATA% folder for plugins.txt. */
  localFolder: string;
  /** The Documents\My Games folder for the game settings. */
  homeFolder: string;
  /** True when plugins.txt sits in the Data folder itself. */
  pluginsInData: boolean;
  /** plugins.txt style: star marks active plugins, plain lists active ones alone. */
  pluginFormat: "star" | "plain";
  /** Plugin order comes from the list or from plugin file times. */
  pluginOrder: "list" | "time";
  /** Script extender loader file name. */
  loader: string;
  /** Start of the script extender file names. */
  loaderStem: string;
  /** LOOT masterlist repository name. */
  loot: string;
  lootBranch: string;
  hasLight: boolean;
  fullLimit: number;
  lightLimit: number;
};

const OBLIVION_OFFICIAL = [
  "Oblivion.esm",
  "DLCShiveringIsles.esp",
  "DLCHorseArmor.esp",
  "DLCOrrery.esp",
  "DLCVileLair.esp",
  "DLCMehrunesRazor.esp",
  "DLCSpellTomes.esp",
  "DLCThievesDen.esp",
  "DLCBattlehornCastle.esp",
  "DLCFrostcrag.esp",
  "Knights.esp",
];

export const GAMES: GameDef[] = [
  {
    id: "fallout4",
    name: "Fallout 4",
    folder: "Fallout 4",
    theme: "vault-tec",
    nexus: "fallout4",
    steamIds: [377160],
    folders: ["Fallout 4", "Fallout 4 GOTY"],
    exe: "Fallout4.exe",
    dataSubdir: "",
    mainPlugin: "Fallout4.esm",
    official: [
      "Fallout4.esm",
      "DLCRobot.esm",
      "DLCworkshop01.esm",
      "DLCCoast.esm",
      "DLCworkshop02.esm",
      "DLCworkshop03.esm",
      "DLCNukaWorld.esm",
    ],
    officialExtra: /^(dlc[a-z0-9_]*|cc[a-z0-9_-]*)\.es[mlp]$/i,
    localFolder: "Fallout4",
    homeFolder: "Fallout4",
    pluginsInData: false,
    pluginFormat: "star",
    pluginOrder: "list",
    loader: "f4se_loader.exe",
    loaderStem: "f4se",
    loot: "fallout4",
    lootBranch: "v0.26",
    hasLight: true,
    fullLimit: 254,
    lightLimit: 4096,
  },
  {
    id: "fallout3",
    name: "Fallout 3",
    folder: "Fallout 3",
    theme: "vault-tec",
    nexus: "fallout3",
    steamIds: [22300, 22370],
    folders: ["Fallout 3", "Fallout 3 goty", "Fallout 3 GOTY"],
    exe: "Fallout3.exe",
    dataSubdir: "",
    mainPlugin: "Fallout3.esm",
    official: [
      "Fallout3.esm",
      "Anchorage.esm",
      "ThePitt.esm",
      "BrokenSteel.esm",
      "PointLookout.esm",
      "Zeta.esm",
    ],
    officialExtra: /^(dlc[a-z0-9_]*|anchorage|thepitt|brokensteel|pointlookout|zeta)[a-z0-9_]*\.es[mlp]$/i,
    localFolder: "Fallout3",
    homeFolder: "Fallout3",
    pluginsInData: false,
    pluginFormat: "plain",
    pluginOrder: "time",
    loader: "fose_loader.exe",
    loaderStem: "fose",
    loot: "fallout3",
    lootBranch: "v0.26",
    hasLight: false,
    fullLimit: 254,
    lightLimit: 0,
  },
  {
    id: "falloutnv",
    name: "Fallout: New Vegas",
    folder: "Fallout New Vegas",
    theme: "vault-tec",
    nexus: "newvegas",
    steamIds: [22380, 22490],
    folders: ["Fallout New Vegas", "Fallout New Vegas enplczru"],
    exe: "FalloutNV.exe",
    dataSubdir: "",
    mainPlugin: "FalloutNV.esm",
    official: [
      "FalloutNV.esm",
      "HonestHearts.esm",
      "OldWorldBlues.esm",
      "LonesomeRoad.esm",
      "GunRunnersArsenal.esm",
      "CaravanPack.esm",
      "ClassicPack.esm",
      "MercenaryPack.esm",
      "TribalPack.esm",
    ],
    officialExtra: /^(dlc[a-z0-9_]*|deadmoney|honesthearts|oldworldblues|lonesomeroad|gunrunnersarsenal|caravanpack|classicpack|mercenarypack|tribalpack)[a-z0-9_]*\.es[mlp]$/i,
    localFolder: "FalloutNV",
    homeFolder: "FalloutNV",
    pluginsInData: false,
    pluginFormat: "plain",
    pluginOrder: "time",
    loader: "nvse_loader.exe",
    loaderStem: "nvse",
    loot: "falloutnv",
    lootBranch: "v0.26",
    hasLight: false,
    fullLimit: 254,
    lightLimit: 0,
  },
  {
    id: "skyrimse",
    name: "Skyrim Special Edition",
    folder: "Skyrim Special Edition",
    theme: "nordic",
    nexus: "skyrimspecialedition",
    steamIds: [489830],
    folders: ["Skyrim Special Edition"],
    exe: "SkyrimSE.exe",
    dataSubdir: "",
    mainPlugin: "Skyrim.esm",
    official: [
      "Skyrim.esm",
      "Update.esm",
      "Dawnguard.esm",
      "HearthFires.esm",
      "Dragonborn.esm",
      "_ResourcePack.esl",
    ],
    officialExtra: /^(cc[a-z0-9_-]*\.es[mlp]|_resourcepack\.esl)$/i,
    localFolder: "Skyrim Special Edition",
    homeFolder: "Skyrim Special Edition",
    pluginsInData: false,
    pluginFormat: "star",
    pluginOrder: "list",
    loader: "skse64_loader.exe",
    loaderStem: "skse64",
    loot: "skyrimse",
    lootBranch: "v0.26",
    hasLight: true,
    fullLimit: 254,
    lightLimit: 4096,
  },
  {
    id: "oblivion",
    name: "Oblivion",
    folder: "Oblivion",
    theme: "imperial",
    nexus: "oblivion",
    steamIds: [22330, 9000],
    folders: ["Oblivion", "Oblivion GOTY"],
    exe: "Oblivion.exe",
    dataSubdir: "",
    mainPlugin: "Oblivion.esm",
    official: OBLIVION_OFFICIAL,
    officialExtra: /^dlc[a-z0-9_]*\.es[mlp]$/i,
    localFolder: "Oblivion",
    homeFolder: "Oblivion",
    pluginsInData: false,
    pluginFormat: "plain",
    pluginOrder: "time",
    loader: "obse_loader.exe",
    loaderStem: "obse",
    loot: "oblivion",
    lootBranch: "v0.26",
    hasLight: false,
    fullLimit: 254,
    lightLimit: 0,
  },
  {
    id: "oblivionremastered",
    name: "Oblivion Remastered",
    folder: "Oblivion Remastered",
    theme: "imperial",
    nexus: "oblivionremastered",
    steamIds: [2623190],
    folders: ["Oblivion Remastered"],
    exe: "OblivionRemastered.exe",
    altExe: "OblivionRemastered\\Binaries\\Win64\\OblivionRemastered-Win64-Shipping.exe",
    dataSubdir: "OblivionRemastered\\Content\\Dev\\ObvData\\Data",
    mainPlugin: "Oblivion.esm",
    official: [
      ...OBLIVION_OFFICIAL,
      "AltarESPMain.esp",
      "AltarDeluxe.esp",
      "AltarESPLocal.esp",
      "AltarGymNavigation.esp",
      "TamrielLeveledRegion.esp",
    ],
    officialExtra: /^dlc[a-z0-9_]*\.es[mlp]$/i,
    localFolder: "",
    homeFolder: "Oblivion Remastered",
    pluginsInData: true,
    pluginFormat: "plain",
    pluginOrder: "list",
    loader: "obse64_loader.exe",
    loaderStem: "obse64",
    loot: "oblivion-remastered",
    lootBranch: "v0.26",
    hasLight: false,
    fullLimit: 254,
    lightLimit: 0,
  },
  {
    id: "starfield",
    name: "Starfield",
    folder: "Starfield",
    theme: "constellation",
    nexus: "starfield",
    steamIds: [1716740],
    folders: ["Starfield"],
    exe: "Starfield.exe",
    dataSubdir: "",
    mainPlugin: "Starfield.esm",
    official: [
      "Starfield.esm",
      "OldMars.esm",
      "Constellation.esm",
      "BlueprintShips-Starfield.esm",
      "SFBGS003.esm",
      "SFBGS004.esm",
      "SFBGS006.esm",
      "SFBGS007.esm",
      "SFBGS008.esm",
      "ShatteredSpace.esm",
    ],
    officialExtra: /^(sfbgs\d+|blueprintships-starfield)[a-z0-9_-]*\.es[mlp]$/i,
    localFolder: "Starfield",
    homeFolder: "Starfield",
    pluginsInData: false,
    pluginFormat: "star",
    pluginOrder: "list",
    loader: "sfse_loader.exe",
    loaderStem: "sfse",
    loot: "starfield",
    lootBranch: "v0.26",
    hasLight: true,
    fullLimit: 254,
    lightLimit: 4096,
  },
];

export const GAME_IDS = GAMES.map((one) => one.id);

export function isGameId(value: unknown): value is GameId {
  return GAME_IDS.includes(String(value ?? "").trim().toLowerCase() as GameId);
}

export function gameById(value: unknown): GameDef {
  const id = String(value ?? "").trim().toLowerCase();
  return GAMES.find((one) => one.id === id) ?? GAMES[0];
}

export function themeForGame(value: unknown): GameTheme {
  return gameById(value).theme;
}

/** The program to start for a game. */
export function gameExeFor(game: GameDef, gameDir: string, exists: (path: string) => boolean): string {
  if (game.altExe && exists(`${gameDir}\\${game.altExe}`)) return `${gameDir}\\${game.altExe}`;
  return `${gameDir}\\${game.exe}`;
}

/** True when a plugin is one of the game's own files. */
export function isOfficialFor(game: GameDef, name: string): boolean {
  const lower = name.toLowerCase();
  if (game.official.some((one) => one.toLowerCase() === lower)) return true;
  return Boolean(game.officialExtra && game.officialExtra.test(lower));
}

/** 0.. for the official list order, 10 for other official files, 30 for mods. */
export function officialRankFor(game: GameDef, name: string): number {
  const lower = name.toLowerCase();
  const index = game.official.findIndex((one) => one.toLowerCase() === lower);
  if (index >= 0) return index;
  if (game.officialExtra && game.officialExtra.test(lower)) return 10;
  return 30;
}
