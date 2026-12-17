import { existsSync, openSync, readSync, closeSync } from "node:fs";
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

export type VfsArch = "x64" | "x86";

export function usvfsDll(arch: VfsArch = "x64"): string {
  return resourcePath("runtime", "usvfs", `usvfs_${arch}.dll`);
}

export function vfsHost(arch: VfsArch = "x64"): string {
  return toolPath(arch === "x86" ? "VaultVfsHost32.exe" : "VaultVfsHost.exe");
}

/** True for a 32-bit program file. Other files count as 64-bit. */
export function exeArch(path: string): VfsArch {
  let fd = -1;
  try {
    fd = openSync(path, "r");
    const head = Buffer.alloc(4096);
    readSync(fd, head, 0, head.length, 0);
    if (head.toString("ascii", 0, 2) !== "MZ") return "x64";
    const pe = head.readUInt32LE(0x3c);
    if (pe + 6 > head.length) return "x64";
    return head.readUInt16LE(pe + 4) === 0x14c ? "x86" : "x64";
  } catch {
    return "x64";
  } finally {
    if (fd >= 0) {
      try {
        closeSync(fd);
      } catch {
        /* ignore */
      }
    }
  }
}

export function hasTool(path: string): boolean {
  return existsSync(path);
}
