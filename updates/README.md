# Updates

The app updates itself. It reads one small `latest.json`, downloads a zip of the
new app, then a hidden helper (`VaultUpdater.exe`) writes the files after the app
closes and starts the app again. No installer window and no console window.

The user folders (`mods`, `downloads`, `profiles`, `data`, `logs`, `overwrite`)
are not in the zip, so they stay as they are.

Default update source:

```
https://raw.githubusercontent.com/tacticoolsteve/vault-manager/main/updates/latest.json
```

## Make a new version

1. Set the new version in `package.json`.
2. Run `bun run dist`.
3. Run `bun run manifest`. This writes `dist/update/Vault Manager <version>.zip`
   and `dist/update/latest.json`.
4. Put the zip and `latest.json` in the update folder, or on a release.
5. If the files are online, run `bun run manifest -- --url="<zip link>"` so the
   manifest points at the link.

## Change the update source

Add `updateFeed` to `data/settings.json` next to `Vault Manager.exe`:

```json
{ "updateFeed": "D:/VaultUpdates" }
```

A web link or a folder path works. A folder must hold `latest.json` and the zip.

## The Setup file

`Vault Manager Setup <version>.exe` is for the first install only. It has its own
wizard, like any Windows installer. After that, updates never open it.
