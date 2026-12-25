### Added

- `collection restore [ID] [--dry-run]` takes a write of rekordbox's collection back whole: `master.db`
  and the analysis files the write replaced, as its backups hold them. It's for a write that went
  wrong, as rekordbox's changes since go too and the plan says so. It runs only while rekordbox and
  its agent are closed, takes a backup of its own first, and prints the command that puts that
  back. `ID` takes a unique prefix of a backup's id, and defaults to the latest.

### Changed

- A write that stopped with its analysis files half in, or that rekordbox started during, names
  `collection restore ID` to take it back, in place of the backup folders to restore by hand.
