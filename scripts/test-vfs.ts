// Windows integration check. Run after bun run build:native.
import { strict as assert } from "node:assert";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { modInfo } from "../src/mods";
import { buildVfsConfig } from "../src/vfs";
import { folders, type Settings } from "../src/instance";
import { vfsHost } from "../src/resources";

const root = mkdtempSync(join(tmpdir(), "Overseer test "));
try {
  const gameDir = join(root, "game");
  const dataDir = join(gameDir, "Data");
  const settings = { gameDir, dataDir, gameId: "fallout4" } as Settings;
  const low = join(root, "low");
  const high = join(root, "high", "Data");
  const overwrite = folders(root).overwrite;
  for (const dir of [dataDir, low, high, overwrite]) mkdirSync(join(dir, "textures"), { recursive: true });
  mkdirSync(join(low, ".root"));
  writeFileSync(join(low, ".root", "private.txt"), "private");
  writeFileSync(join(low, "textures", "low.txt"), "low");
  for (const [dir, value] of [[dataDir, "base"], [low, "low"], [high, "high"]]) {
    writeFileSync(join(dir, "shared.txt"), value);
  }
  writeFileSync(join(high, "other.txt"), "high");
  writeFileSync(join(overwrite, "other.txt"), "overwrite");
  const source = join(root, "Probe.cs");
  writeFileSync(source, String.raw`
using System.IO;
class Probe {
  static void Main() {
    File.WriteAllText("report.txt", string.Join(",", new string[] {
      File.ReadAllText(@"Data\shared.txt"), File.ReadAllText(@"Data\other.txt"),
      File.ReadAllText(@"Data\textures\low.txt"), File.Exists(@"Data\.root\private.txt").ToString()
    }));
    File.WriteAllText(@"Data\textures\created.txt", "new");
  }
}`);
  for (const arch of ["x64", "x86"] as const) {
    const executable = join(gameDir, "Probe.exe");
    const compiler = join(process.env.WINDIR!, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
    const compile = spawnSync(compiler, ["/nologo", "/platform:" + arch, "/out:" + executable, source], { encoding: "utf8" });
    assert.equal(compile.status, 0, compile.stdout);
    const log = join(root, arch + ".log");
    const config = buildVfsConfig({ root, settings, executable, log, plugins: [],
      enabledMods: [modInfo(low), modInfo(join(root, "high"))] });
    const run = () => spawnSync(vfsHost(arch), [config], { cwd: root, windowsHide: true, timeout: 20000 });
    const report = join(gameDir, "report.txt");
    const created = join(overwrite, "textures", "created.txt");
    const result = run();
    const details = readFileSync(log, "utf8");
    assert.equal(result.status, 0, details);
    assert.ok(existsSync(report), details);
    assert.equal(readFileSync(report, "utf8"), "high,overwrite,low,False");
    assert.equal(readFileSync(created, "utf8"), "new");
    assert.ok(!existsSync(join(dataDir, "textures", "created.txt")));
    assert.equal(readFileSync(join(dataDir, "shared.txt"), "utf8"), "base");
    rmSync(report);
    rmSync(created);
    writeFileSync(config, "map=" + join(root, "missing") + "|" + dataDir + "|0\r\n", { flag: "a" });
    assert.equal(run().status, 9);
    assert.ok(!existsSync(report));
    console.log(arch, "priority, nested reads, root isolation, overwrite and failed mapping passed");
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
