// Bundle the Electron main process and the preload script with Bun.
// Run: bun scripts/build-main.mjs
import { mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = resolve(import.meta.dir, "..");
const OUT = join(ROOT, "build");

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

function build(entry, external) {
  const args = [
    "build",
    entry,
    "--target=node",
    "--format=cjs",
    "--outdir",
    OUT,
    ...external.flatMap((name) => ["--external", name]),
  ];
  const result = spawnSync("bun", args, { stdio: "inherit", cwd: ROOT });
  if (result.status !== 0) {
    console.error(`Failed to build ${entry}`);
    process.exit(result.status ?? 1);
  }
}

build(join("src", "main.ts"), ["electron", "electron-updater"]);
build(join("src", "preload.ts"), ["electron"]);

console.log("Electron main and preload are built in build/");
