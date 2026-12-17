// Build the native helpers with the C# compiler that ships with Windows.
// Run: bun scripts/build-native.mjs
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = resolve(import.meta.dir, "..");
const BIN = join(ROOT, "build-resources", "bin");
const CSC = "C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe";
const FRAMEWORK = "C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319";

if (!existsSync(CSC)) {
  console.error(`The C# compiler is missing: ${CSC}`);
  process.exit(1);
}

mkdirSync(BIN, { recursive: true });

function compile(name, source, target, extra, platform = "x64") {
  const out = join(BIN, name);
  if (existsSync(out)) rmSync(out, { force: true });
  const result = spawnSync(
    CSC,
    ["/nologo", `/target:${target}`, `/platform:${platform}`, "/optimize+", `/out:${out}`, ...extra, join(ROOT, "native", source)],
    { stdio: "inherit", cwd: ROOT },
  );
  if (result.status !== 0) {
    console.error(`${name} did not build.`);
    process.exit(result.status ?? 1);
  }
  console.log(`${name} built: ${out}`);
}

compile("VaultVfsHost.exe", "VaultVfsHost.cs", "exe", []);
compile("VaultVfsHost32.exe", "VaultVfsHost.cs", "exe", ["/define:X86"], "x86");
compile("VaultUpdater.exe", "VaultUpdater.cs", "winexe", [
  `/r:${join(FRAMEWORK, "System.IO.Compression.dll")}`,
  `/r:${join(FRAMEWORK, "System.IO.Compression.FileSystem.dll")}`,
]);
