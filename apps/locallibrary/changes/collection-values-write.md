### Added

- **Write an analyzer's keys and BPMs to rekordbox's collection.** `analyze collection --apply
  key,bpm` (or "write keys and BPMs to the tracks" in the player's palette, with the collection
  open) writes them into `master.db` over a fresh backup, with rekordbox and its agent closed and
  Cloud Library Sync off; `collection undo` takes them back as a new change. A track rekordbox
  changed since the plan is held back, and a key the collection has no row for is left out. Beat
  grids, phrases and waveforms aren't written to the collection yet.
