# 0.15.6

- The mod list is read again only when a mod folder may have changed. A toggle, a move or a plugin change reuses the last list.
- The refresh button (F5) always reads every mod folder again.
- The game Data folder is read once per screen build, not twice.
- Plugin headers and download metadata are kept in memory until the file changes.
- The unused mod size is no longer read from disk.
