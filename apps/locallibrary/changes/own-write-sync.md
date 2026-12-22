### Changed

- While rekordbox is open, a cue edit that would wait for it to quit is refused when rekordbox's
  unsaved changes are more than 10 minutes newer than its agent's log.

### Fixed

- Taking back a hot cue just set on a collection track (`u`), or any second write to rekordbox's
  collection, isn't refused for not being able to tell whether Cloud Library Sync is off. The
  first write made `master.db` newer than rekordbox's agent's log, which counted as rekordbox
  having saved since its agent last ran. A write here, or a restore, no longer counts as rekordbox
  saving.
