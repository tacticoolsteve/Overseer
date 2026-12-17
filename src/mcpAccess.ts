import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const modes = ["off", "read", "trusted", "priority"];
export function mcpAccess(root: string, change?: string): string {
  const file = join(root, "data", "mcp-access.json");
  if (change !== undefined) {
    if (!modes.includes(change)) throw Error("Invalid MCP access mode");
    writeFileSync(file + ".tmp", JSON.stringify({mode: change}), {flag:"wx"});
    renameSync(file + ".tmp", file);
  }
  if (!existsSync(file)) return "off";
  const {mode} = JSON.parse(readFileSync(file, "utf8"));
  return modes.includes(mode) ? mode : "off";
}
