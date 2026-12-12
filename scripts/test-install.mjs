// Checks the install pipeline: .zip and .7z archives into their own mod folders.
// Run: bun scripts/test-install.mjs
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { installArchive, scanMods } from "../src/mods";

const work = join(process.env.TEMP ?? ".", "vault-install-test");
rmSync(work, { recursive: true, force: true });

const source = join(work, "source", "MyMod", "Data");
mkdirSync(join(source, "textures"), { recursive: true });
writeFileSync(join(source, "MyMod.esp"), "not a real plugin");
writeFileSync(join(source, "textures", "note.txt"), "texture stub", "utf8");

const zipPath = join(work, "MyMod.zip");
const pack = spawnSync("powershell.exe", [
  "-NoProfile",
  "-Command",
  `Compress-Archive -Path '${join(work, "source", "MyMod", "*")}' -DestinationPath '${zipPath}' -Force`,
], { windowsHide: true, encoding: "utf8" });
if (pack.status !== 0) {
  console.error("could not make the test zip:", pack.stderr);
  process.exit(1);
}

const sevenZip = "build-resources/bin/7zr.exe";
const sevenPath = join(work, "MyMod.7z");
const seven = spawnSync(sevenZip, ["a", sevenPath, join(work, "source", "MyMod", "*"), "-r"], {
  windowsHide: true,
  encoding: "utf8",
});
if (seven.status !== 0) {
  console.error("could not make the test 7z:", seven.stderr);
  process.exit(1);
}

const modsDir = join(work, "mods");
mkdirSync(modsDir, { recursive: true });

const zipResult = installArchive(zipPath, modsDir);
const sevenResult = installArchive(sevenPath, modsDir);
const mods = scanMods(modsDir);

console.log("zip:", JSON.stringify(zipResult));
console.log("7z :", JSON.stringify(sevenResult));
console.log("mods on disk:", mods.map((mod) => `${mod.name} (${mod.files.length} files, ${mod.plugins.length} plugin)`).join(" | "));

// A Data folder in the archive is unpacked into the mod root, so files sit at the top.
const ok =
  mods.length === 2 &&
  mods.every((mod) => mod.files.length === 2 && mod.plugins.length === 1 && !mod.usesDataFolder);
console.log(ok ? "INSTALL TEST PASS" : "INSTALL TEST FAIL");
process.exit(ok ? 0 : 1);
