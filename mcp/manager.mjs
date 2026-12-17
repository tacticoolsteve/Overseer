// The manager lives in src/mcpManager.ts so the desktop app and the stdio server share one copy.
import "./native.mjs";

export const { manager, linkDownloadArchive } = await import("../src/mcpManager.ts");
