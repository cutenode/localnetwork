### Fixed

- **Copying another export over a drive can be undone, and the undo stays on that drive.** A
  `sync --from`, `export push` or `provision` that makes a drive a drive of another export keeps an
  undo copy first, says which playlists the drive loses and how to get them back, and asks for the
  drive's name typed, as `drive format` does (`--erase NAME` for scripts). Afterwards it says when
  the export it left has no drive. Undoing it puts the drive back in its old export and no longer
  copies the old library onto the drives of the export it had joined.
