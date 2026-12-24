### Added

- **A schema for `--json`.** [docs/cli.schema.json](../docs/cli.schema.json) is the JSON Schema of
  what each command prints with `--json`, by its words (`drive info`), and of the error and
  `--json --version`, made from the types the commands print.

### Changed

- **One timestamp format.** Every instant in `--json` output, the sidecar's answers and locallibrary's
  own files is RFC 3339 in UTC to the millisecond (`2026-12-16T12:34:56.789Z`), where it had 0, 3,
  6 or 9 digits of a second, or `+00:00` for UTC. Anything RFC 3339 still reads. A file's
  modification time stays whole unix seconds.
