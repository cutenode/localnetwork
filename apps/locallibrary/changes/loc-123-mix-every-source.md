### Changed

- **`mix` looks on every mounted drive.** Without `--drive`, a recording is matched against
  every mounted rekordbox drive at once, each export's lead clone standing for its other clones.
  The tracklist's header says how many tracks came from each drive, and why one gave none (none
  of its tracks' audio is there). `mix Home` points at `--drive Home`, and with nothing mounted
  it names the vault's drives to plug in. In `--json` and `mix.identify`, each of `sources` has
  the drive's `export`, `tracks` and `indexed`. The TUI matches a set against the open drive and
  every other mounted export.
