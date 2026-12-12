// Build a small fake game folder, a mods folder and a downloads folder,
// so the app can be tried without Fallout 4.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = resolve(import.meta.dir, "..");
const GAME = join(ROOT, "fixtures", "game");
const DATA = join(GAME, "Data");
const MY_GAMES = join(GAME, "MyGames", "Fallout4");
const LOCAL = join(GAME, "LocalAppData", "Fallout4");
const MODS = join(ROOT, "fixtures", "mods");
const DOWNLOADS = join(ROOT, "fixtures", "downloads");

function zstring(text) {
  return Buffer.from(text + "\0", "utf8");
}

function subrecord(tag, data) {
  const head = Buffer.alloc(6);
  head.write(tag, 0, "ascii");
  head.writeUInt16LE(data.length, 4);
  return Buffer.concat([head, data]);
}

function plugin({ masters = [], master = false, light = false }) {
  const hedr = Buffer.alloc(12);
  hedr.writeFloatLE(light ? 1.0 : 0.95, 0);
  hedr.writeUInt32LE(100, 4);
  hedr.writeUInt32LE(0x800, 8);

  const parts = [subrecord("HEDR", hedr), subrecord("CNAM", zstring("Vault Manager fixture"))];
  for (const name of masters) {
    parts.push(subrecord("MAST", zstring(name)));
    parts.push(subrecord("DATA", Buffer.alloc(8)));
  }
  const body = Buffer.concat(parts);

  const head = Buffer.alloc(24);
  head.write("TES4", 0, "ascii");
  head.writeUInt32LE(body.length, 4);
  head.writeUInt32LE((master ? 0x1 : 0) | (light ? 0x200 : 0), 8);
  head.writeUInt32LE(0, 12);
  head.writeUInt32LE(0, 16);
  head.writeUInt16LE(131, 20);
  head.writeUInt16LE(0, 22);

  return Buffer.concat([head, body]);
}

function writeMod(folder, files) {
  for (const [name, content] of Object.entries(files)) {
    const path = join(MODS, folder, name);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, content);
  }
}

rmSync(GAME, { recursive: true, force: true });
rmSync(MODS, { recursive: true, force: true });
rmSync(DOWNLOADS, { recursive: true, force: true });
mkdirSync(DATA, { recursive: true });
mkdirSync(MY_GAMES, { recursive: true });
mkdirSync(LOCAL, { recursive: true });
mkdirSync(MODS, { recursive: true });
mkdirSync(DOWNLOADS, { recursive: true });

const gameFiles = {
  "Fallout4.esm": { master: true },
  "DLCworkshop03.esm": { master: true, masters: ["Fallout4.esm"] },
  "ccBGSFO4001-PipBoy.esl": { master: true, light: true, masters: ["Fallout4.esm"] },
  "HUDFramework.esm": { master: true, masters: ["Fallout4.esm"] },
  "Unofficial Fallout 4 Patch.esp": { masters: ["Fallout4.esm", "DLCworkshop03.esm"] },
  "ScrapEverything.esp": { masters: ["Fallout4.esm"] },
  "ArmorKeywords.esm": { master: true, masters: ["Fallout4.esm"] },
  "PipBoyCustom.esp": { masters: ["Fallout4.esm", "HUDFramework.esm"] },
};

for (const [name, options] of Object.entries(gameFiles)) {
  writeFileSync(join(DATA, name), plugin(options));
}

for (const archive of ["ScrapEverything - Main.ba2", "DLCworkshop03 - Main.ba2"]) {
  writeFileSync(join(DATA, archive), Buffer.from("fixture archive"));
}

// Two mods, packed the way MO2 users pack them: one with a Data folder, one without.
writeMod("Armor Keywords", {
  "Data/ArmorKeywords.esm": plugin({ master: true, masters: ["Fallout4.esm"] }),
  "Data/Meshes/armor.nif": "fake mesh",
  "Data/Materials/armor.bgsm": "fake material",
});

writeMod("Scrap Loose", {
  "Meshes/scrap.nif": "fake mesh",
  "Textures/scrap.dds": "fake texture",
});

// A third mod that only exists as a .zip in the downloads folder.
const staging = join(DOWNLOADS, ".staging", "Simple Patch");
mkdirSync(join(staging, "Textures"), { recursive: true });
writeFileSync(join(staging, "SimplePatch.esp"), plugin({ masters: ["Fallout4.esm"] }));
writeFileSync(join(staging, "Textures", "simple.dds"), "fake texture");
spawnSync("powershell.exe", [
  "-NoProfile",
  "-Command",
  `Compress-Archive -Path '${join(staging, "*")}' -DestinationPath '${join(DOWNLOADS, "Simple Patch.zip")}' -Force`,
]);
rmSync(join(DOWNLOADS, ".staging"), { recursive: true, force: true });

// PipBoyCustom sits above HUDFramework on purpose: that is a problem for the checker.
const pluginsTxt = [
  "# Fixture load order. Written by the game.",
  "*Fallout4.esm",
  "*DLCworkshop03.esm",
  "*ccBGSFO4001-PipBoy.esl",
  "*Unofficial Fallout 4 Patch.esp",
  "*PipBoyCustom.esp",
  "*HUDFramework.esm",
  "*ScrapEverything.esp",
  "*ArmorKeywords.esm",
].join("\r\n");

writeFileSync(join(LOCAL, "plugins.txt"), pluginsTxt + "\r\n");
writeFileSync(
  join(MY_GAMES, "Fallout4Custom.ini"),
  "[Archive]\r\nbInvalidateOlderFiles=1\r\nsResourceDataDirsFinal=\r\n",
);

console.log(`Fixture ready in ${join(ROOT, "fixtures")}`);
