// Build the update file: a zip of the app, plus latest.json for the update check.
// Run after `bun run dist`:
//   bun run manifest
//   bun run manifest -- --url="https://.../Overseer-<version>.zip"
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = resolve(import.meta.dir, "..");
const PACK = join(ROOT, "dist", "win-unpacked");
const OUT = join(ROOT, "dist", "update");
const TAR = "C:\\Windows\\System32\\tar.exe";
const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const version = String(pkg.version);
// The app file is the one .exe in the pack that is not a helper.
const helpers = ["VaultUpdater.exe", "VaultVfsHost.exe", "VaultVfsHost32.exe"];
const exe =
  existsSync(PACK)
    ? (readdirSync(PACK).find((one) => one.toLowerCase().endsWith(".exe") && !helpers.includes(one)) ?? "")
    : "";

if (!exe || !existsSync(join(PACK, exe))) {
  console.error(`No app build for ${version}. Run "bun run dist" first.`);
  process.exit(1);
}
if (!existsSync(TAR)) {
  console.error(`tar is missing: ${TAR}`);
  process.exit(1);
}

// User data never goes into the update file. Each game keeps its own folder too.
const gameFolders = [
  "Fallout 4",
  "Fallout 3",
  "Fallout New Vegas",
  "Skyrim Special Edition",
  "Oblivion",
  "Oblivion Remastered",
  "Starfield",
];
for (const name of [
  "mods",
  "downloads",
  "profiles",
  "data",
  "logs",
  "overwrite",
  "backups",
  "updates",
  ...gameFolders,
]) {
  rmSync(join(PACK, name), { recursive: true, force: true });
}

mkdirSync(OUT, { recursive: true });
// No spaces: a release keeps this name as it is.
const fileName = `Overseer-${version}.zip`;
const zip = join(OUT, fileName);
rmSync(zip, { force: true });

// Windows tar makes a standard zip file.
const pack = spawnSync(TAR, ["-caf", zip, "-C", PACK, "."], {
  stdio: "inherit",
});
if (pack.status !== 0) {
  console.error("The update zip did not build.");
  process.exit(pack.status ?? 1);
}

const hash = createHash("sha256");
hash.update(readFileSync(zip));
// The app removes the "updates" folder at startup, so the notes live at the root.
const notesFile = join(ROOT, "release-notes.md");
const notes = existsSync(notesFile) ? readFileSync(notesFile, "utf8").trim() : "";
const arg = process.argv.find((one) => one.startsWith("--url="));
const url = arg
  ? arg.slice("--url=".length).trim()
  : `https://github.com/tacticoolsteve/Overseer/releases/download/v${version}/${fileName}`;

const manifest = {
  version,
  url,
  sha256: hash.digest("hex"),
  sizeBytes: statSync(zip).size,
  notes,
};
writeFileSync(join(OUT, "latest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

console.log(`update zip: ${zip}`);
console.log(`size: ${(manifest.sizeBytes / 1048576).toFixed(1)} MB`);
console.log(`manifest: ${join(OUT, "latest.json")}`);
