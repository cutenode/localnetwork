### Fixed

- **A drive unplugged part way.** A write stops at its next step once its drive is unplugged,
  saying "<drive> was unplugged; nothing more was changed. Plug it back in and run the same
  command" (`drive_gone` with `--json` and in the sidecar, with the error that noticed in
  `fields.cause`), and never makes the drive's folder again where it was mounted, so it comes back
  as itself and isn't locked. `recordings collect --delete` keeps the copies and says each
  recording was "not deleted (drive unplugged)". Back in, `undo` clears a cut-off merge's record
  even when no file differs from its undo copy, and a drive whose undo copy is gone says `sync`,
  `export push` or `pack` onto it replaces its library.
