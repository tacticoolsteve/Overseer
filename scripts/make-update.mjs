// Write updates/latest.json for the in-app update check.
// Run after `bun run dist`:
//   bun run manifest
//   bun run manifest -- --url="https://github.com/.../Vault Manager Setup 0.6.0.exe"
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const OUT = join(ROOT, "updates");
const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const version = String(pkg.version);
const setup = join(ROOT, "dist", `Vault Manager Setup ${version}.exe`);

if (!existsSync(setup)) {
  console.error(`No Setup file for ${version}. Run "bun run dist" first.`);
  process.exit(1);
}

const arg = process.argv.find((one) => one.startsWith("--url="));
const url = arg ? arg.slice("--url=".length).trim() : `Vault Manager Setup ${version}.exe`;
const notesFile = join(OUT, "notes.md");
const notes = existsSync(notesFile) ? readFileSync(notesFile, "utf8").trim() : "";

const hash = createHash("sha256");
hash.update(readFileSync(setup));

mkdirSync(OUT, { recursive: true });
const manifest = {
  version,
  url,
  sha256: hash.digest("hex"),
  sizeBytes: statSync(setup).size,
  notes,
};
writeFileSync(join(OUT, "latest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

console.log(`updates/latest.json -> ${version}`);
console.log(`download link: ${url}`);
console.log(`size: ${(manifest.sizeBytes / 1048576).toFixed(1)} MB`);
