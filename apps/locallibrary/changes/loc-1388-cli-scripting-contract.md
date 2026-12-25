### Changed

- **`--json` is schema 2, and its shape depends only on the command line.** A read given no drive
  prints a `{drive, root, result, error}` for each library or drive mounted, even when only one is,
  so plugging in a second drive no longer changes what a script reads. Every document has `schema`:
  a list comes as `{"schema": 2, "result": [...]}`. Each drive's error has the same `reason`,
  `fields` and `actions` as a top-level one, and each of `doctor`'s reports keeps its `outcome`.
- **A clean check says `nothing_to_do`.** `doctor`, `check`, `drive verify`, `vault verify` and
  `plugin check` with nothing found no longer report `applied`.
- **`--version` names the commit** a build came from (`locallibrary 0.1.0 (680570e7f)`), and with
  `--json` prints `{schema, version, commit, protocol}`.

### Fixed

- `sets publish`, `profile publish`, `settings publish` and `playlist publish` show the record
  they'd publish (with `--dry-run` too) while publishing isn't available yet, without asking
  Local Network or your data server. Only publishing it is refused.
- Every usage mistake exits 2 and names the flags: a filter or sort order that can't be read, a
  malformed `--dev-plugin`, `vault prune` or `export prune` without a `--keep-*` flag, and `cues`,
  `tags add`, `tags remove` and `art set` without the tracks to work on.
- `library export`, `drive verify` and `pull` given no drive, when several could be meant, keep the
  error's `reason` (`choose_drive` or `choose_library`), `fields` and `actions` under `--json`.
- With `LOCALLIBRARY_VAULT` set, usage errors no longer show `--vault <DIR>` as if it were required.
