### Changed

- `export log`, pruning, fetches and a pull with nothing new read each snapshot's details from
  `snapshots.idx` in the vault instead of its whole manifest, which lists every file. Deleting
  the file is safe: it's rebuilt as snapshots are read.

### Fixed

- A snapshot a newer locallibrary wrote for newer readers is refused with a message to update,
  read from the vault or fetched from another one, instead of failing on a key this version doesn't
  know.
