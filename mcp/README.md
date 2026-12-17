# Overseer Assistant

Settings > Assistant holds the local MCP server for AI clients. Freebuff and Codex connect to it over loopback HTTP.

## Connect

1. Open Settings > Assistant. Turn on Enable MCP Server. It starts in Read Only and the status shows Running and `http://127.0.0.1:27451/mcp`.
2. Pick Client Access and press Apply Access. Read Only is the default. Automatic Changes lets a client install prepared folders, enable mods, sort plugins and undo profile changes. Automatic Changes + File Priority also accepts shared file conflicts while that mode is on. Access is off by default, including after updating from 0.27.1.
3. Press Connect on Freebuff or Codex. This adds an `overseer` entry to `~/.agents/mcp.json` for Freebuff, or `[mcp_servers.overseer]` to `~/.codex/config.toml` for Codex. A backup is saved next to the file as `mcp.json.overseer.bak` or `config.toml.overseer.bak`. Restart the client and approve Overseer if the client asks. The status shows `1 Client Connected` in green when a client connects.
4. Press Disconnect to remove the entry. The backup stays next to the file.

The server listens on `127.0.0.1` only. Requests with a browser Origin, a non-loopback Host or a body that is not JSON are refused. Login to Windows is the trust boundary, so only connect trusted clients. Clients can send tool results to their model provider. Each tool call uses the active game, profile and Data path at that moment.

## Workflow

- Start with `tool_status` for a compact view of the active game, profile, downloads and utility directories. This is available in Read Only and skips file conflict scans.
- Use `prepare_tool` with a simple name like BodySlide to create `tools/<game id>/BodySlide` under the installation. It preserves existing contents. Folder names do not prove a utility is installed. Check edition compatibility and use a trusted installer separately. Keep generated outputs separate from the utility and the game Data directory.
- Use `sort` for desktop masterlist ordering. Consecutive sorts reuse a recent list for 15 minutes. Check sortLog and blockers. The dependency fallback works offline. Undo restores profile files and leaves utility directories intact.


- `inspect` returns installed names, active profile rows, plugin masters from Data and enabled mods, native diagnostics, conflict count and up to 100 shared paths with winners including Overwrite.
- `install` takes an exact folder name such as `Weather Patch` under the selected game's downloads directory. Prepare an unpacked Data layout there, optionally under Data. Use simple ASCII names starting with a letter or digit and containing letters, digits, spaces, parentheses, hyphens or underscores. The source remains intact. New mods are appended to the profile. Existing destinations are refused.
- `enable` takes an exact installed mod name. Both operations activate the mod and its plugins and run the native master sort. Missing or inactive masters, duplicate plugin providers and native order errors block writes. Review the proposed profile in a blocked preview. Enable known dependencies first and retry.
- New shared files pause activation by default. Resolve manually or select Automatic Changes + File Priority to accept normal last-mod-wins priority and Overwrite precedence while that access mode is on.
- `fix` runs the built-in official-first dependency sort. `order` takes a complete array named `plugins` with each exact plugin name once. Writes reload and check the saved profile. Call inspect again before launching through Overseer.
- `undo` takes the returned `snapshot` UUID. It restores both profile files only if they still match the recorded result. Undo also creates a snapshot. Installed folders stay on disk and may appear disabled in other profiles.

## Limits and Recovery

This manages profile files only. It does not launch, deploy, download from Nexus, unpack archives, resolve installer choices, run LOOT or infer compatibility patches, script requirements or record-level conflicts. Use the desktop app for those. Only use prepared trusted content. File filtering is not malware protection. Header checks inherit Overseer's parser limits. Testing covered synthetic Fallout 4 files only.

Close Overseer and the game before automatic changes. Find snapshots in the game workspace under `data/mcp-history/<UUID>.json`. Keep these private. Each before array holds the original UTF-8 text of modlist.txt then plugins.txt. After an interruption, close all writers, back up the current files, verify the profile name and restore those two decoded strings to the matching profile if needed. Writes across both files and installation are not crash-atomic. A failed install may leave a partial or disabled mod folder. Inspect it before retrying. Remove a stale empty `data/mcp.lock` directory only after confirming no server is writing. The lock coordinates MCP writes only.

Old stdio configs from 0.27.0 and 0.27.1 still work with `mcp/server.mjs <Overseer folder> --settings` when Node 24.22 or newer is on PATH. Connect again in Assistant to move a client to the local server. Run `node --test mcp/test.mjs` from the source checkout for the isolated stdio test.
