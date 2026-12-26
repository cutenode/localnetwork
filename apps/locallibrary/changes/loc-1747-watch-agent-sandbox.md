### Fixed

- `watch --install` gives each vault a login agent of its own, named by a short hash of its
  folder, so installing one for a second vault no longer replaces the first one's.
  `watch --uninstall` stops only the given vault's agent, and the stop command `watch --install`
  prints names that vault.
