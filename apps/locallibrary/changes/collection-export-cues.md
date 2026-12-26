### Fixed

- Exporting from rekordbox's collection keeps the cues. `collection export`, and the player adding
  the queue to a drive, left every hot cue, memory cue and loop behind: rekordbox keeps cues in
  `master.db` and its own analysis files hold none until it exports. Now the collection's cues are
  written into each track's `.DAT` and `.EXT` on the drive, so players and both databases have them.
  Run `collection export` again to bring the cues to tracks already on a drive. Adding the queue
  again only brings them for tracks the drive doesn't have yet, since it keeps the drive's own
  analysis files for the rest.
