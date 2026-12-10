### Changed

- **Pack picks playlists.** With no playlists marked, Pack starts with "pick playlists…", where
  `space` marks any of the drive's playlists and folders, then asks for the drive.
- **Pack offers last time's playlists.** A drive packed before offers what it was packed with, as
  its `pack.json` says, and packs it straight onto that drive.
- **Pack follows tonight's lanes.** It copies from the drive sync copied from, so a drive that was
  behind isn't packed from, and never packs onto a clone sync takes tonight. The drive packed goes
  tonight, so check and eject take it.

### Fixed

- Pack from Prepare with nothing marked offered only "what the drive was packed with last time",
  which a drive never packed doesn't have.
