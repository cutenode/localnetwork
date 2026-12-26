### Added

- **`mix` without the drive.** With none of an export's drives plugged in (or only archive
  or retired ones), a recording is matched against the export as the vault's latest snapshot of
  it left it, its audio the vault's copy. The tracklist says so
  (`3 tracks from Home in the vault`), `--drive Home` looks there when no drive of Home is
  mounted, and its source in `sources` is `{"kind": "kept"}`.
