import { createInterface } from "node:readline";
import { manager } from "./manager.mjs";
import { mcpAccess } from "../src/mcpAccess.ts";
import { MCP_TOOLS, availableMcpTools, initializeMcpResult, validMcpArgs } from "../src/mcpTools.ts";

// Legacy stdio server. The desktop app now hosts the local server in Settings > Assistant.
const root = process.argv[2];
function permissions() {
  const mode = mcpAccess(root);
  const managed = process.argv[3] === "--settings";
  const trusted = (managed || process.argv[3] === "--trusted") && ["trusted", "priority"].includes(mode);
  return {
    enabled: mode !== "off",
    trusted,
    priority: trusted && mode === "priority" && (managed || process.argv[4] === "--accept-priority"),
  };
}
const initial = permissions();
const run = initial.enabled ? manager(root, initial.trusted, initial.priority) : null;
function available() {
  const now = permissions();
  if (!run || !now.enabled) return [];
  return initial.trusted && now.trusted && (!initial.priority || now.priority) ? MCP_TOOLS : availableMcpTools("read");
}

async function handle(method, params) {
  if (method === "initialize") return initializeMcpResult("0.28.0", params.protocolVersion);
  if (method === "ping") return {};
  if (method === "tools/list") return { tools: available() };
  if (method !== "tools/call") throw { code: -32601, message: "Unknown method" };
  const schema = available().find((t) => t.name === params.name)?.inputSchema;
  const args = params.arguments ?? {};
  if (!schema || !validMcpArgs(schema, args)) throw { code: -32602, message: "Unknown tool or invalid arguments" };
  try {
    const result = await run(params.name, args, () => available().some(t => t.name === params.name));
    return { isError: result.applied === false, content: [{ type: "text", text: JSON.stringify(result) }] };
  } catch (error) {
    return { isError: true, content: [{ type: "text", text: error.message }] };
  }
}

for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  let id = null, parsed = false;
  try {
    const req = JSON.parse(line);
    parsed = true;
    if (req?.jsonrpc !== "2.0" || typeof req.method !== "string") throw Error("Invalid request");
    if (req.id === undefined) continue;
    id = req.id;
    const result = await handle(req.method, req.params ?? {});
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
  } catch (e) {
    const error = { code: e.code ?? (parsed ? -32600 : -32700), message: parsed ? e.message : "Parse error" };
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, error }) + "\n");
  }
}
