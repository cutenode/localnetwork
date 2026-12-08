### Changed

- With `vault copy-on-write on` (off unless you turn it on), `pull` makes a track rekordbox's
  collection already holds on the vault's volume (APFS, Btrfs or XFS) a copy-on-write copy of its
  file instead of storing it again. The object takes no space until one side changes, and it's no
  longer a separate physical copy: keep a `vault copy` on another disk as a backup. The pull's
  summary says how many files came from the collection, and `settings export` carries the setting.
