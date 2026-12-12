/**
 * Measures the folder work that every screen refresh does.
 * Run: bun run bench
 * It builds a throwaway tree in the temp folder and removes it at the end.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { conflicts, folderStats, invalidateModScan, scanMods, type ModInfo } from "../src/mods";
import { scanDataDir } from "../src/plugins";

const MODS = 150;
const FILES = 80;
const PLUGINS = 300;

function pluginBytes(masters: string[]): Buffer {
  const parts: Buffer[] = [];
  for (const master of masters) {
    const text = Buffer.from(`${master}\0`, "utf8");
    const head = Buffer.alloc(6);
    head.writeUInt32LE(0x5453414d, 0); // "MAST"
    head.writeUInt16LE(text.length, 4);
    parts.push(head, text);
  }
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(24);
  head.writeUInt32LE(0x34534554, 0); // "TES4"
  head.writeUInt32LE(body.length, 4);
  head.writeUInt32LE(0x1, 8);
  return Buffer.concat([head, body]);
}

function buildTree(root: string): void {
  for (let mod = 0; mod < MODS; mod += 1) {
    const dir = join(root, "mods", `Mod ${String(mod).padStart(3, "0")}`);
    mkdirSync(join(dir, "textures"), { recursive: true });
    mkdirSync(join(dir, "meshes"), { recursive: true });
    writeFileSync(join(dir, "main.esp"), pluginBytes(["Fallout4.esm"]));
    for (let file = 0; file < FILES; file += 1) {
      const part = file % 2 ? "textures" : "meshes";
      writeFileSync(join(dir, part, `asset ${file}.ba2`), "x".repeat(64));
    }
  }

  const data = join(root, "data");
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, "Fallout4.esm"), pluginBytes([]));
  for (let plugin = 0; plugin < PLUGINS; plugin += 1) {
    const name = plugin % 3 === 0 ? `Plugin ${plugin}.esl` : `Plugin ${plugin}.esp`;
    writeFileSync(join(data, name), pluginBytes(["Fallout4.esm"]));
  }
  mkdirSync(join(root, "overwrite"), { recursive: true });
}

function time(label: string, fn: () => unknown): number {
  const start = performance.now();
  fn();
  const ms = performance.now() - start;
  console.log(`${label}: ${ms.toFixed(1)} ms`);
  return ms;
}

const root = join(tmpdir(), `vault-bench-${Date.now()}`);
buildTree(root);
try {
  const modsDir = join(root, "mods");
  const dataDir = join(root, "data");

  console.log(`tree: ${MODS} mods x ${FILES} files, ${PLUGINS} Data plugins`);

  // Read the Data folder once first: a file that the disk has never touched is
  // slow on Windows for reasons outside this app.
  scanDataDir(dataDir);

  let mods: ModInfo[] = [];
  const modsMs = time("read every mod folder", () => {
    mods = scanMods(modsDir, true);
  });
  const dataMs = time("read the Data folder", () => scanDataDir(dataDir));
  time("find file conflicts", () => conflicts(mods));
  time("count the overwrite folder", () => folderStats(join(root, "overwrite")));

  const warmMs = time("second refresh, nothing changed (mod list + Data folder)", () => {
    scanMods(modsDir);
    scanDataDir(dataDir);
  });

  const cold = modsMs + dataMs;
  console.log(`one refresh with a change: ${cold.toFixed(1)} ms of folder work`);
  console.log(`one refresh with no change: ${warmMs.toFixed(1)} ms`);

  // A change must show up on the next read after the list is marked as old.
  mkdirSync(join(modsDir, "Fresh Mod"), { recursive: true });
  writeFileSync(join(modsDir, "Fresh Mod", "fresh.esp"), pluginBytes(["Fallout4.esm"]));
  const cached = scanMods(modsDir).some((mod) => mod.name === "Fresh Mod");
  invalidateModScan();
  const afterMark = scanMods(modsDir).some((mod) => mod.name === "Fresh Mod");
  const onRefresh = scanMods(modsDir, true).some((mod) => mod.name === "Fresh Mod");
  console.log(
    `new folder: cached read ${cached}, after the list is marked old ${afterMark}, on refresh ${onRefresh}`,
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
