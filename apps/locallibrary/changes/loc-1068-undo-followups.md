### Added

- `undo --list` marks each drive change that `undo ID` refuses without `--force`, with why: "the
  drive changed since" or "changes made since are gone" (`--json`: `force`). Undo's own copies are
  marked as what redoes that undo.
- After an undo, `undo` prints the command that redoes it (`--json`: `redo`, the id `undo` takes).
- Taking back an art embed that skips a file a later embed rewrote names that embed and says to
  undo it first (`--json`: the plan's `later`).

### Changed

- A change's id goes by any unique prefix of it, as a snapshot's does, in `undo ID`, `drive
  restore --from` and `art unembed --from`: `undo 2026100416` is enough. A prefix several changes
  share changes nothing and lists them, with their dates and what each was (exit status 2).
