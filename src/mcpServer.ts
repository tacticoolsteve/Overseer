import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { mcpAccess, type McpMode } from "./mcpAccess";
import { manager } from "./mcpManager";
import { availableMcpTools, initializeMcpResult, validMcpArgs } from "./mcpTools";
import {
  clientPaths,
  clientState,
  type AssistantClient,
  type ClientPaths,
  type ClientState,
} from "./assistantClients";

/** The local MCP server. It listens on loopback only, so Freebuff and Codex share one live status. */
const MCP_PORT = 27451;
const MCP_PATH = "/mcp";
export const MCP_URL = `http://127.0.0.1:${MCP_PORT}${MCP_PATH}`;

// A client that never opens an SSE stream stays connected while it keeps calling tools.
const SESSION_IDLE_MS = 30 * 60 * 1000;
const BODY_LIMIT = 1024 * 1024;

type ClientSlot = AssistantClient | "other";
type Session = {
  id: string;
  client: ClientSlot;
  lastSeen: number;
  stream: ServerResponse | null;
  beat: ReturnType<typeof setInterval> | null;
};

let server: Server | null = null;
let starting: Promise<void> | null = null;
let listening = false;
let startError = "";
let rootPath = "";
let appVersion = "0.0.0";
let notifyChanged: (() => void) | null = null;
const sessions = new Map<string, Session>();

function clientFrom(name: string, header: string): ClientSlot {
  const slot = header.trim().toLowerCase();
  if (slot === "freebuff" || slot === "codex") return slot;
  const text = name.toLowerCase();
  if (text.includes("freebuff") || text.includes("codebuff")) return "freebuff";
  if (text.includes("codex")) return "codex";
  return "other";
}

function isActive(session: Session, now = Date.now()): boolean {
  return Boolean(session.stream && !session.stream.destroyed && !session.stream.writableEnded) ||
    now - session.lastSeen < SESSION_IDLE_MS;
}

function endSession(session: Session): void {
  if (session.beat) clearInterval(session.beat);
  session.beat = null;
  if (session.stream) {
    const stream = session.stream;
    session.stream = null;
    try {
      stream.end();
    } catch {
      // The client is already gone.
    }
  }
  sessions.delete(session.id);
}

function pruneSessions(now = Date.now()): void {
  for (const session of [...sessions.values()]) {
    if (!isActive(session, now)) endSession(session);
  }
}

function createSession(name: string, header: string): Session {
  const client = clientFrom(name, header);
  // A reconnecting client replaces its old session, so one open client never counts twice.
  if (client !== "other") {
    for (const old of [...sessions.values()]) {
      if (old.client === client) endSession(old);
    }
  }
  const session: Session = {
    id: randomUUID(),
    client,
    lastSeen: Date.now(),
    stream: null,
    beat: null,
  };
  sessions.set(session.id, session);
  return session;
}

function rpcError(id: unknown, code: number, message: string): Record<string, unknown> {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

function send(res: ServerResponse, status: number, body?: unknown, extra: Record<string, string> = {}): void {
  const headers: Record<string, string> = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extra,
  };
  if (body === undefined) {
    res.writeHead(status, headers);
    res.end();
    return;
  }
  const text = JSON.stringify(body);
  headers["Content-Type"] = "application/json; charset=utf-8";
  headers["Content-Length"] = String(Buffer.byteLength(text));
  res.writeHead(status, headers);
  res.end(text);
}

function readBody(req: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        reject(Error("Request too large"));
        req.destroy();
        return;
      }
      parts.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
    req.on("error", reject);
  });
}

async function handleRpc(msg: any, session: Session): Promise<Record<string, unknown>> {
  const mode = mcpAccess(rootPath) as McpMode;
  const authorized = () => sessions.get(session.id) === session && mcpAccess(rootPath) === mode;
  if (!authorized()) return rpcError(msg.id, -32002, "Session expired");
  const id = msg.id;
  const params = msg.params && typeof msg.params === "object" && !Array.isArray(msg.params) ? msg.params : {};
  session.lastSeen = Date.now();
  if (msg.method === "ping") return { jsonrpc: "2.0", id, result: {} };
  if (msg.method === "tools/list") return { jsonrpc: "2.0", id, result: { tools: availableMcpTools(mode) } };
  if (msg.method === "tools/call") {
    const schema = availableMcpTools(mode).find((one) => one.name === params.name)?.inputSchema;
    const args = params.arguments ?? {};
    if (!schema || !validMcpArgs(schema, args)) return rpcError(id, -32602, "Unknown tool or invalid arguments");
    try {
      const run = manager(rootPath, mode === "trusted" || mode === "priority", mode === "priority");
      const result = await run(params.name, args, authorized);
      if (result && result.applied) {
        try {
          notifyChanged?.();
        } catch {
          /* A refresh failure never changes the tool result. */
        }
      }
      return {
        jsonrpc: "2.0",
        id,
        result: {
          isError: result.applied === false,
          content: [{ type: "text", text: JSON.stringify(result) }],
        },
      };
    } catch (error) {
      return {
        jsonrpc: "2.0",
        id,
        result: { isError: true, content: [{ type: "text", text: (error as Error).message }] },
      };
    }
  }
  return rpcError(id, -32601, "Unknown method");
}

async function handlePost(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const contentType = String(req.headers["content-type"] || "").toLowerCase();
  if (!contentType.startsWith("application/json")) {
    send(res, 415, rpcError(null, -32600, "Send JSON"));
    return;
  }
  let raw: string;
  try {
    raw = await readBody(req, BODY_LIMIT);
  } catch {
    if (!res.headersSent) send(res, 413, rpcError(null, -32600, "Request too large"));
    return;
  }
  let parsed: any;
  try {
    parsed = JSON.parse(raw);
  } catch {
    send(res, 400, rpcError(null, -32700, "Parse error"));
    return;
  }
  const batch = Array.isArray(parsed);
  const messages: any[] = batch ? parsed : [parsed];
  if (!messages.length) {
    send(res, 400, rpcError(null, -32600, "Invalid request"));
    return;
  }
  const headerSession = String(req.headers["mcp-session-id"] || "");
  const hasInitialize = messages.some((msg) => msg && typeof msg === "object" && msg.method === "initialize");
  let session: Session | undefined;
  if (!hasInitialize) {
    session = headerSession ? sessions.get(headerSession) : undefined;
    if (session && !isActive(session)) {
      endSession(session);
      session = undefined;
    }
    if (!session) {
      send(res, 404, rpcError(null, -32001, "Session not found"));
      return;
    }
    session.lastSeen = Date.now();
  }
  const clientHeader = String(req.headers["x-overseer-client"] || "");
  const replies: Record<string, unknown>[] = [];
  for (const msg of messages) {
    if (!msg || typeof msg !== "object" || Array.isArray(msg) || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
      replies.push(rpcError(msg && typeof msg === "object" ? msg.id : null, -32600, "Invalid request"));
      continue;
    }
    if (msg.method === "initialize") {
      const name = String(msg.params?.clientInfo?.name ?? "");
      session = createSession(name, clientHeader);
      if (msg.id !== undefined) {
        replies.push({
          jsonrpc: "2.0",
          id: msg.id,
          result: initializeMcpResult(appVersion, msg.params?.protocolVersion),
        });
      }
      continue;
    }
    // Notifications such as notifications/initialized need no reply.
    if (msg.id === undefined) continue;
    if (!session) {
      replies.push(rpcError(msg.id, -32002, "Not initialized"));
      continue;
    }
    replies.push(await handleRpc(msg, session));
  }
  const headers: Record<string, string> = session ? { "Mcp-Session-Id": session.id } : {};
  if (!replies.length) {
    send(res, 202, undefined, headers);
    return;
  }
  send(res, 200, batch ? replies : replies[0], headers);
}

function handleStream(req: IncomingMessage, res: ServerResponse): void {
  const id = String(req.headers["mcp-session-id"] || "");
  const session = id ? sessions.get(id) : undefined;
  if (!session || !isActive(session)) {
    send(res, 400, rpcError(null, -32001, "Session not found"));
    return;
  }
  const accept = String(req.headers.accept || "");
  if (!accept.includes("text/event-stream")) {
    send(res, 406, rpcError(null, -32600, "Accept text/event-stream"));
    return;
  }
  session.lastSeen = Date.now();
  if (session.stream) {
    const old = session.stream;
    session.stream = null;
    try {
      old.end();
    } catch {
      // The old stream is already gone.
    }
  }
  session.stream = res;
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "Mcp-Session-Id": session.id,
    "X-Content-Type-Options": "nosniff",
  });
  res.write(": connected\n\n");
  const beat = setInterval(() => {
    if (!res.writableEnded) res.write(": ping\n\n");
  }, 25000);
  session.beat = beat;
  const closed = () => {
    clearInterval(beat);
    if (session.stream === res) {
      session.stream = null;
      session.beat = null;
      // A closed stream means the client is gone. A later call starts a fresh session.
      session.lastSeen = 0;
    }
  };
  res.on("close", closed);
  res.on("error", closed);
}

function handleDelete(req: IncomingMessage, res: ServerResponse): void {
  const id = String(req.headers["mcp-session-id"] || "");
  const session = id ? sessions.get(id) : undefined;
  if (session) endSession(session);
  send(res, 204);
}

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    // Only loopback names are accepted, and a browser page never carries a valid Host.
    const host = String(req.headers.host || "").toLowerCase();
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) {
      send(res, 403, { error: "Local clients only" });
      return;
    }
    if (req.headers.origin) {
      send(res, 403, { error: "Local clients only" });
      return;
    }
    const url = new URL(req.url || "/", `http://127.0.0.1:${MCP_PORT}`);
    if (url.pathname !== MCP_PATH) {
      send(res, 404, { error: "Not found" });
      return;
    }
    const mode = mcpAccess(rootPath) as McpMode;
    if (!server || !listening || mode === "off") {
      send(res, 503, { error: "MCP server is off" });
      return;
    }
    if (req.method === "GET") {
      handleStream(req, res);
      return;
    }
    if (req.method === "DELETE") {
      handleDelete(req, res);
      return;
    }
    if (req.method !== "POST") {
      send(res, 405, { error: "Method not allowed" }, { Allow: "GET, POST, DELETE" });
      return;
    }
    await handlePost(req, res);
  } catch {
    if (!res.headersSent) send(res, 500, { error: "Server error" });
    else if (!res.writableEnded) res.end();
  }
}

/** Start the local MCP server. An error is saved for the status line. */
export async function startMcpServer(
  root: string,
  version: string,
  onChanged?: () => void,
): Promise<void> {
  if (server) return;
  if (starting) return starting;
  rootPath = root;
  appVersion = version;
  notifyChanged = onChanged ?? null;
  startError = "";
  const next = createServer((req, res) => {
    void handleRequest(req, res);
  });
  next.on("clientError", (_error, socket) => {
    try {
      socket.destroy();
    } catch {
      // The socket is already closed.
    }
  });
  starting = new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      starting = null;
      resolve();
    };
    next.on("error", (error: Error & { code?: string }) => {
      startError =
        error?.code === "EADDRINUSE"
          ? `Port ${MCP_PORT} Is In Use`
          : error?.message || "The MCP Server Did Not Start";
      if (server === next) {
        server = null;
        listening = false;
      }
      try {
        next.close();
      } catch {
        // The server never started.
      }
      finish();
    });
    next.listen(MCP_PORT, "127.0.0.1", () => {
      server = next;
      listening = true;
      startError = "";
      finish();
    });
  });
  await starting;
}

/** Stop the local MCP server and drop every live session. */
export function stopMcpServer(): void {
  const current = server;
  server = null;
  listening = false;
  startError = "";
  for (const session of [...sessions.values()]) endSession(session);
  sessions.clear();
  if (current) {
    try {
      (current as any).closeAllConnections?.();
      current.close();
    } catch {
      // The server was already closed.
    }
  }
}

/** Drop the sessions of one client, so the status line updates at once. */
export function dropMcpClientSessions(client: AssistantClient): void {
  for (const session of [...sessions.values()]) {
    if (session.client === client) endSession(session);
  }
}

function runtime(): { running: boolean; error: string; count: number; clients: Record<ClientSlot, number> } {
  pruneSessions();
  const clients: Record<ClientSlot, number> = { freebuff: 0, codex: 0, other: 0 };
  for (const session of sessions.values()) {
    if (isActive(session)) clients[session.client] += 1;
  }
  return {
    running: Boolean(server && listening),
    error: startError,
    count: clients.freebuff + clients.codex + clients.other,
    clients,
  };
}

export type AssistantStatus = {
  mode: McpMode;
  running: boolean;
  error: string;
  url: string;
  count: number;
  clients: Record<ClientSlot, number>;
  config: Record<AssistantClient, ClientState>;
  paths: ClientPaths;
};

/** Everything the Assistant pane paints: server state, connected clients and client configs. */
export function assistantStatus(root: string, home?: string): AssistantStatus {
  const state = runtime();
  return {
    mode: mcpAccess(root) as McpMode,
    running: state.running,
    error: state.error,
    url: MCP_URL,
    count: state.count,
    clients: state.clients,
    config: {
      freebuff: clientState("freebuff", MCP_URL, home),
      codex: clientState("codex", MCP_URL, home),
    },
    paths: clientPaths(home),
  };
}
