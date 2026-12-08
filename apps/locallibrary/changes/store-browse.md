### Added

- `vault browse` opens a past version of a drive as a folder of read-only links into the vault, with nothing copied, and removes it on Ctrl-C. `--to` chooses the folder, `--keep` leaves it open, `vault views` lists what's open and `vault unbrowse` removes it. Not on Windows.

### Changed

- Files in the vault are read-only from now on, so a write to one fails instead of leaving it under the wrong hash. Older ones change when a view shows them.
