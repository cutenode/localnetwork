### Fixed

- `watch --install` gives each vault a login agent of its own, named by a short hash of its
  folder, so installing one for a second vault no longer replaces the first one's.
  `watch --uninstall` stops the given vault's, and the command `watch --install` prints for it
  names that vault.
