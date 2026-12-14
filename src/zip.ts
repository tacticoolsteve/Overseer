import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { inflateRawSync } from "node:zlib";

/**
 * Unpack a .zip archive. Handles the common zip format that mod archives use.
 * Zip64 (huge archives) is not supported.
 */
export function unzipTo(zipPath: string, destDir: string): { files: string[]; skipped: string[] } {
  const buffer = readFileSync(zipPath);

  let end = -1;
  const lowest = Math.max(0, buffer.length - 66_000);
  for (let index = buffer.length - 22; index >= lowest; index--) {
    if (buffer.readUInt32LE(index) === 0x06054b50) {
      end = index;
      break;
    }
  }
  if (end < 0) throw new Error("This is not a .zip file, or the file is broken.");

  const count = buffer.readUInt16LE(end + 10);
  let offset = buffer.readUInt32LE(end + 16);
  const files: string[] = [];
  const skipped: string[] = [];

  for (let index = 0; index < count; index++) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) break;

    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const rawName = buffer.toString("utf8", offset + 46, offset + 46 + nameLength);
    offset += 46 + nameLength + extraLength + commentLength;

    const name = rawName.replace(/\\/g, "/");

    // A folder with no file in it still goes in: some mods need it there.
    if (name.endsWith("/")) {
      const dir = name.replace(/\/+$/, "");
      if (dir && !dir.includes("..") && !dir.startsWith("/") && !/^[a-z]:/i.test(dir)) {
        try {
          mkdirSync(join(destDir, dir), { recursive: true });
        } catch {
          /* a folder the archive names twice */
        }
      }
      continue;
    }

    if (name.includes("..") || name.startsWith("/") || /^[a-z]:/i.test(name)) {
      skipped.push(rawName);
      continue;
    }

    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const raw = buffer.subarray(dataStart, dataStart + compressedSize);

    let data: Buffer;
    if (method === 0) data = raw;
    else if (method === 8) data = inflateRawSync(raw);
    else {
      skipped.push(`${rawName} (unsupported compression)`);
      continue;
    }

    const target = join(destDir, name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, data);
    files.push(name);
  }

  return { files, skipped };
}
