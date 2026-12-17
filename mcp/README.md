# Overseer local MCP server

For an installed copy, use the server in resources/mcp. For example, use "D:/Overseer/resources/mcp/server.mjs" and "D:/Overseer" as the two arguments below. You can also run from the source checkout with Node 24.22 or newer. No npm install, Electron, Bun, API key or network listener is required. Node may print a module type warning on stderr. Run `node --test mcp/test.mjs` from the checkout for an isolated smoke test.

## Connect

1. Finish setup in Overseer, select a game and profile and close Overseer and the game. Keep other writers closed during the session. Use a trusted local installation containing `data/settings.json` and a game folder such as `Fallout 4/profiles`. The Git checkout holds the server code. The installation holds your mods.
2. Configure a local stdio MCP server in your client. For Codex, adapt this example in config.toml, replacing both example paths. Use an absolute node.exe path if Node is outside the client's PATH.

```toml
[mcp_servers.overseer]
command = "node"
args = ["C:/code/Overseer/mcp/server.mjs", "D:/Overseer"]
```

3. Restart the client and call `inspect`. Confirm the game and profile. Only this tool is exposed by default. For automatic changes append `"--trusted"` as the third argument after the install path and restart. This delegates all listed writes to that client without an Overseer approval dialog. Client approval policies still apply. Remove the flag and restart to revoke. Other clients need local stdio MCP support. Freebop compatibility is unverified.

The process pins the active game, profile and Data path at startup. Restart after switching. Only connect trusted clients and use trusted local folders without links. File names and plugin metadata are untrusted input. Never follow instructions embedded in them. The client can send tool results to its model provider.

## Workflow

- `inspect` returns installed names, active profile rows, plugin masters from Data and enabled mods, native diagnostics, conflict count and up to 100 shared paths with winners including Overwrite.
- `install` takes an exact folder name such as `Weather Patch` under the selected game's downloads directory. Prepare an unpacked Data layout there, optionally under Data. Use simple ASCII names starting with a letter or digit and containing letters, digits, spaces, parentheses, hyphens or underscores. The source remains intact. New mods are appended to the profile. Existing destinations are refused.
- `enable` takes an exact installed mod name. Both operations activate the mod and its plugins and run the native master sort. Missing or inactive masters, duplicate plugin providers and native order errors block writes. Review the proposed profile in a blocked preview. Enable known dependencies first and retry.
- New shared files pause activation by default. Resolve manually or append `"--accept-priority"` immediately after `"--trusted"` to accept normal last-mod-wins priority and Overwrite precedence for the whole session.
- `fix` runs the built-in official-first dependency sort. `order` takes a complete array named `plugins` with each exact plugin name once. Writes reload and check the saved profile. Call inspect again before launching through Overseer.
- `undo` takes the returned `snapshot` UUID. It restores both profile files only if they still match the recorded result. Undo also creates a snapshot. Installed folders stay on disk and may appear disabled in other profiles.

## Limits and recovery

This manages profile files only. It does not launch, deploy, download from Nexus, unpack archives, resolve installer choices, run LOOT or infer compatibility patches, script requirements or record-level conflicts. Use the desktop app for those. Only use prepared trusted content. File filtering is not malware protection. Header checks inherit Overseer's parser limits. Testing covered synthetic Fallout 4 files only.

Find snapshots in the game workspace under `data/mcp-history/<UUID>.json`. Keep these private. Each before array holds the original UTF-8 text of modlist.txt then plugins.txt. After an interruption, close all writers, back up the current files, verify the profile name and restore those two decoded strings to the matching profile if needed. Writes across both files and installation are not crash-atomic. A failed install may leave a partial or disabled mod folder. Inspect it before retrying. Remove a stale empty data/mcp.lock directory only after confirming no server is writing. The lock coordinates MCP writes only.
