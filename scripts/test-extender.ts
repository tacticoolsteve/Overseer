// Run with bun test ./scripts/test-extender.ts. No live Nexus or game required.
import { mock, test, expect } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { ensureFolders, type Settings } from "../src/instance";
import { modInfo } from "../src/mods";

test("install first, stage on next launch, preserve existing game files", async () => {
  const root = mkdtempSync(join(tmpdir(), "Overseer F4SE "));
  try {
    const dirs = ensureFolders(root);
    const gameDir = join(root, "game");
    const source = join(root, "source");
    mkdirSync(gameDir);
    mkdirSync(join(source, "Data", "Scripts"), { recursive: true });
    writeFileSync(join(source, "Data", "Scripts", "test.pex"), "script");
    writeFileSync(join(source, "f4se_loader.exe"), "loader");
    writeFileSync(join(source, "f4se_1_2_3.dll"), "dll");
    const archive = join(root, "fixture.7z");
    execFileSync(resolve("build-resources/bin/7z.exe"), ["a", archive, "*"], { cwd: source });
    mock.module("electron", () => ({
      net: {
        async fetch(url: string) {
          if (url.endsWith("/files.json")) return Response.json({ files: [
            { file_id: 1, name: "Script Extender", file_name: "test.7z", mod_version: "test" },
          ] });
          if (url.endsWith("/download_link.json")) return Response.json([{ URI: "fixture" }]);
          if (url === "fixture") return new Response(readFileSync(archive));
          throw Error("Unexpected request");
        },
      },
    }));
    const { ensureScriptExtender, clearLoader, placeRootFiles } = await import("../src/f4se");
    const options = { root, settings: { gameId: "fallout4", gameDir } as Settings, apiKey: "fixture" };
    const loader = join(gameDir, "f4se_loader.exe");
    const first = await ensureScriptExtender({ ...options, mods: [] });
    expect(first.installed).toBeTruthy();
    expect(first.added).toEqual([]);
    expect(existsSync(loader)).toBe(false);
    const mod = modInfo(join(dirs.mods, first.installed));
    expect(mod.files).toEqual(["Scripts/test.pex"]);
    await expect(ensureScriptExtender({ ...options, mods: [mod], enabledMods: [] })).rejects.toThrow("Enable");
    const dll = join(gameDir, "f4se_1_2_3.dll");
    writeFileSync(dll, "dll");
    const next = await ensureScriptExtender({ ...options, mods: [mod], enabledMods: [mod] });
    expect(next.added).toEqual([loader]);
    expect(existsSync(loader)).toBe(true);
    clearLoader(next.added);
    expect(existsSync(loader)).toBe(false);
    expect(readFileSync(dll, "utf8")).toBe("dll");
    const low = join(root, "low"), high = join(root, "high");
    for (const folder of [low, high]) {
      mkdirSync(join(folder, ".root"), { recursive: true });
      writeFileSync(join(folder, ".root", "winner.txt"), folder);
      writeFileSync(join(folder, ".root", "manual.txt"), "manual");
    }
    const manual = join(gameDir, "manual.txt");
    writeFileSync(manual, "manual");
    const added = placeRootFiles([modInfo(low), modInfo(high)], gameDir);
    expect(readFileSync(join(gameDir, "winner.txt"), "utf8")).toBe(high);
    clearLoader(added);
    expect(existsSync(join(gameDir, "winner.txt"))).toBe(false);
    expect(readFileSync(manual, "utf8")).toBe("manual");
  } finally {
    mock.restore();
    rmSync(root, { recursive: true, force: true });
  }
});
