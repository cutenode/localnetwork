### Changed

- Exports and imports go under what they're of, as the other commands do. The whole library is
  `library export [LIBRARY] -o FILE` and a playlist or folder `playlist export [LIBRARY] PLAYLIST
  -o FILE`, with the same flags as before (`--format`, `--split`, `--paths`, `--replace`,
  `--dry-run`, `--option`). In a plugin's format `playlist export` takes several playlists
  after the library or drive, as `xml --only` did. rekordbox XML is `--format rekordbox` on
  either, and what `xml`'s `--location-root` and `--no-analysis` did is `--option
  location_root=DIR` and `--option skip_analysis=true`. A history list is written with `plays
  export [DRIVE] LIST -o FILE` alone: `plays lists` prints a session's tracks and no longer
  takes `-o`, `--paths` or `--replace`.
  Reading another program's file is `library import FILE [LIBRARY]`, and `art get` is `art
  export`. `locallibrary help export` lists every export and import there is.
- The libraries kept in the store are `export` on the command line: `export [LIBRARY]`, `export
  ls`, `export rename`, `export log`, `export push` and `export prune`, where they were under
  `library`. `library` is now only `library export` and `library import`.
- A mix's data is written with `mix export RECORDING... -o PATH` (with `--format`, `--option`
  and `--replace`, and `--dry-run` for a plugin's format); `mix` keeps `--html` and `--open`.
  `profile document` is `profile export`. `plays export` takes a plugin's `--format` for a
  history list (by its name, path or id), as `library export` does.
- `plays stats` and `provision` go by the drive every other command takes when given none: the
  only mounted rekordbox drive, or the newest drive of the one library plugged in. `plays stats`
  no longer needs one named, and `provision` writes the library plugged in before the store's
  only one.
- The sidecar's `export` is `library.export`, with the same params.
- A plugin's `cli` place can't start with `export` or `import`: give it a noun first, like
  `playlist import`. A plugin whose id is `export` or `import` is left out, since its commands
  would be top-level verbs.

### Removed

- The top-level `import` and `xml` commands, and `export` as a writer of files, with no aliases.
- `mix --export` and `profile document` (and its alias `doc`), with no aliases.
- The sidecar's `drive.restore.plan` and `drive.restore.apply`: `undo.plan` and `undo.apply` do
  the same.
