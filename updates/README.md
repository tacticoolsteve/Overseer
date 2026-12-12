# Updates

The app reads `latest.json` to check for a new version. The file is small, so it
can live in this repository. The Setup file is 145 MB, so it must go on a GitHub
release, not in the code.

Default update source in the app:

```
https://raw.githubusercontent.com/tacticoolsteve/vault-manager/main/updates/latest.json
```

## Make a new version

1. Set the new version in `package.json`.
2. Run `bun run dist`.
3. Make a release on GitHub and add `dist/Vault Manager Setup <version>.exe`.
4. Copy the release asset link.
5. Run `bun run manifest -- --url="<release asset link>"`.
6. Commit and push `updates/latest.json`.

## Change the update source

Add `updateFeed` to `data/settings.json` next to `Vault Manager.exe`:

```json
{ "updateFeed": "https://raw.githubusercontent.com/<you>/<repo>/main/updates/latest.json" }
```

A folder path also works, for example `D:\\updates`. The app then reads
`<folder>/latest.json` and takes the Setup file from the same folder.

## Tests

The app downloads again only when the file is missing or damaged. A file that
matches `sha256` and `sizeBytes` is reused.
