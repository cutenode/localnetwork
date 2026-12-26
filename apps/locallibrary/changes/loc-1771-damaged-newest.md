### Fixed

- **A drive with audio missing or cut short is never taken for the newest.** When that's all that
  differs, `diff` calls it damaged and names the files, and `sync`, `sync` across several drives,
  `prep` and `watch --sync-group` copy onto it from a drive holding the audio intact instead of
  copying the damage over the good one. A change made to it isn't copied onto its other drives. `sync --from` the damaged drive lists the files first and asks, no by
  default. `status` and the player's Drives view say `damaged` with `drive verify --repair` to put
  the files back, `pull` warns that it would save the damage, and `export push` writes the vault's
  snapshot back without asking you to pull first.
- **`drive verify` finds audio cut short since the last pull**, even after an earlier verify, so
  `--repair` puts it back from the vault.
