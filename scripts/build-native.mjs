// Build the native VFS host with the C# compiler that ships with Windows.
// Run: bun scripts/build-native.mjs
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = resolve(import.meta.dir, "..");
const OUT = join(ROOT, "build-resources", "bin", "VaultVfsHost.exe");
const CSC = "C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe";

if (!existsSync(CSC)) {
  console.error(`The C# compiler is missing: ${CSC}`);
  process.exit(1);
}

mkdirSync(join(ROOT, "build-resources", "bin"), { recursive: true });
if (existsSync(OUT)) rmSync(OUT, { force: true });

const result = spawnSync(
  CSC,
  [
    "/nologo",
    "/target:exe",
    "/platform:x64",
    "/optimize+",
    `/out:${OUT}`,
    join(ROOT, "native", "VaultVfsHost.cs"),
  ],
  { stdio: "inherit", cwd: ROOT },
);

if (result.status !== 0) {
  console.error("The VFS host did not build.");
  process.exit(result.status ?? 1);
}

console.log(`VFS host built: ${OUT}`);
