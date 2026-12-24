### Fixed

- `watch --install` gives each vault a login agent of its own, named by a short hash of its
  folder, so installing one for a second vault no longer replaces the first one's. An agent
  installed under the old shared name is replaced when it watches the same vault, and left alone
  when it watches another.
- While `LOCALLIBRARY_VOLUMES` is set, `watch --install`, `setup --watch` and turning a plugin's
  schedule on refuse, and `setup` doesn't offer the login agent: the scheduler would have run
  them on the machine's own drives.
