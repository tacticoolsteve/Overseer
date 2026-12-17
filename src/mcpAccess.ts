import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type McpMode = "off" | "read" | "trusted" | "priority";
const MODES: McpMode[] = ["off", "read", "trusted", "priority"];

/** Read the access mode. With a change, save it first. Off means the server stays down. */
export function mcpAccess(root: string, change?: string): string {
  const file = join(root, "data", "mcp-access.json");
  if (change !== undefined) {
    if (!MODES.includes(change as McpMode)) throw Error("Invalid MCP access mode");
    mkdirSync(join(root, "data"), { recursive: true });
    writeFileSync(file + ".tmp", JSON.stringify({ mode: change }), "utf8");
    renameSync(file + ".tmp", file);
    return change;
  }
  if (!existsSync(file)) return "off";
  try {
    const { mode } = JSON.parse(readFileSync(file, "utf8")) as { mode?: string };
    return MODES.includes(mode as McpMode) ? (mode as McpMode) : "off";
  } catch {
    return "off";
  }
}
