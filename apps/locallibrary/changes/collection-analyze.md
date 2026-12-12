### Added

- **Analyse rekordbox's collection.** `analyze collection` runs plugins' analyzers on rekordbox's
  collection on this computer, from each track's audio file wherever it is, and the player's
  palette does the same with the collection open, filling in the analyzers' columns. What they
  work out is kept by audio file, so a drive holding the same file shows it too. `--apply` doesn't
  write to the collection yet.

### Fixed

- With rekordbox's collection open in the player, running an analyzer from the palette no longer
  fails with "/ is not a rekordbox export". Writing an analyzer's keys and BPMs is shown as not
  available there yet.
