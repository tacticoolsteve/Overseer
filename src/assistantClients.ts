import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export type AssistantClient = "freebuff" | "codex";

export type ClientPaths = { freebuff: string; codex: string };
export type ClientState = { linked: boolean; error: string };

const CLIENT_HEADER = "X-Overseer-Client";
const SECTION = "mcp_servers.overseer";

/** The Freebuff and Codex config files. CODEX_HOME moves the Codex folder when it is set. */
export function clientPaths(home: string = homedir()): ClientPaths {
  const codexHome = process.env.CODEX_HOME?.trim() || join(home, ".codex");
  return {
    freebuff: join(home, ".agents", "mcp.json"),
    codex: join(codexHome, "config.toml"),
  };
}

// Keep the first copy we saw, so the user's own config can always be restored.
function backupFile(file: string): void {
  const copy = file + ".overseer.bak";
  if (existsSync(file) && !existsSync(copy)) writeFileSync(copy, readFileSync(file));
}

function writeFileSafe(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file + ".tmp", text, "utf8");
  renameSync(file + ".tmp", file);
}

function readFreebuff(file: string): any {
  if (!existsSync(file)) return { mcpServers: {} };
  let data: any;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw Error("Cannot read the Freebuff config file.");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw Error("Cannot read the Freebuff config file.");
  if (!data.mcpServers || typeof data.mcpServers !== "object" || Array.isArray(data.mcpServers)) {
    data.mcpServers = {};
  }
  return data;
}

function freebuffLinked(data: any, url: string): boolean {
  const entry = data?.mcpServers?.overseer;
  return Boolean(entry && entry.type === "http" && entry.url === url);
}

/** Remove [mcp_servers.overseer] and any of its sub-tables, keeping every other table. */
function withoutCodexSection(text: string): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const out: string[] = [];
  let skipping = false;
  for (const line of lines) {
    const header = /^\s*\[([^\]]+)\]\s*(?:#.*)?$/.exec(line);
    if (header) {
      const name = header[1].trim();
      skipping = name === SECTION || name.startsWith(SECTION + ".");
    }
    if (!skipping) out.push(line);
  }
  return out.join(eol);
}

function codexSection(url: string, eol = "\n"): string {
  return [`[${SECTION}]`, `url = ${JSON.stringify(url)}`, `http_headers = { "${CLIENT_HEADER}" = "codex" }`, ""].join(eol);
}

function codexUrl(text: string): string {
  const lines = text.split(/\r?\n/);
  let inside = false;
  for (const line of lines) {
    const header = /^\s*\[([^\]]+)\]\s*(?:#.*)?$/.exec(line);
    if (header) {
      inside = header[1].trim() === SECTION;
      continue;
    }
    if (!inside) continue;
    const found = /^\s*url\s*=\s*(["'])(.*?)\1/.exec(line);
    if (found) return found[2];
  }
  return "";
}

export function clientState(client: AssistantClient, url: string, home: string = homedir()): ClientState {
  const paths = clientPaths(home);
  try {
    if (client === "freebuff") {
      const file = paths.freebuff;
      if (!existsSync(file)) return { linked: false, error: "" };
      const data = JSON.parse(readFileSync(file, "utf8"));
      return { linked: freebuffLinked(data, url), error: "" };
    }
    const file = paths.codex;
    if (!existsSync(file)) return { linked: false, error: "" };
    return { linked: codexUrl(readFileSync(file, "utf8")) === url, error: "" };
  } catch {
    return { linked: false, error: client === "freebuff" ? "Cannot Read The Freebuff Config." : "Cannot Read The Codex Config." };
  }
}

/** Add or replace the Overseer entry in the client config. A backup stays next to the file. */
export function connectClient(client: AssistantClient, url: string, home: string = homedir()): ClientState {
  const paths = clientPaths(home);
  if (client === "freebuff") {
    const file = paths.freebuff;
    const data = readFreebuff(file);
    backupFile(file);
    data.mcpServers.overseer = { type: "http", url, headers: { [CLIENT_HEADER]: "freebuff" } };
    writeFileSafe(file, JSON.stringify(data, null, 2) + "\n");
    return { linked: true, error: "" };
  }
  const file = paths.codex;
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  backupFile(file);
  const base = withoutCodexSection(text).replace(/(?:\r?\n)+$/, "");
  writeFileSafe(file, (base ? base + eol + eol : "") + codexSection(url, eol));
  return { linked: true, error: "" };
}

/** Remove the Overseer entry from the client config. A backup stays next to the file. */
export function disconnectClient(client: AssistantClient, home: string = homedir()): ClientState {
  const paths = clientPaths(home);
  if (client === "freebuff") {
    const file = paths.freebuff;
    if (!existsSync(file)) return { linked: false, error: "" };
    const data = readFreebuff(file);
    if (!data.mcpServers.overseer) return { linked: false, error: "" };
    backupFile(file);
    delete data.mcpServers.overseer;
    writeFileSafe(file, JSON.stringify(data, null, 2) + "\n");
    return { linked: false, error: "" };
  }
  const file = paths.codex;
  if (!existsSync(file)) return { linked: false, error: "" };
  const text = readFileSync(file, "utf8");
  const next = withoutCodexSection(text);
  if (next === text) return { linked: false, error: "" };
  backupFile(file);
  writeFileSafe(file, next);
  return { linked: false, error: "" };
}
