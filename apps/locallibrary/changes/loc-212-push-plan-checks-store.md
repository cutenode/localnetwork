### Fixed

- `export push` checks that the vault still holds every file it would copy before touching the
  drive. A vault missing one now fails at the plan, naming the tracks it belongs to, instead of
  stopping part way through the copy with the drive marked as being written.
