import { existsSync } from "node:fs";
import { join } from "node:path";

function electronApp(): { isPackaged: boolean; getAppPath: () => string } | null {
  try {
    // Loaded lazily so plain Node/Bun scripts can use this module too.
    const electron = require("electron") as { app?: { isPackaged: boolean; getAppPath: () => string } };
    return electron?.app ?? null;
  } catch {
    return null;
  }
}

export function resourcePath(...parts: string[]): string {
  const app = electronApp();
  if (app?.isPackaged) return join(process.resourcesPath, ...parts);
  if (app) return join(app.getAppPath(), "build-resources", ...parts);
  return join(process.cwd(), "build-resources", ...parts);
}

export function toolPath(name: string): string {
  return resourcePath("bin", name);
}

export function usvfsDll(): string {
  return resourcePath("runtime", "usvfs", "usvfs_x64.dll");
}

export function lootExe(): string {
  return resourcePath("loot", "LOOT.exe");
}

export function hasTool(path: string): boolean {
  return existsSync(path);
}
