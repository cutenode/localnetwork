### Fixed

- Taking back a hot cue just set on a collection track (`u`), or any second write to rekordbox's
  collection, isn't refused for not being able to tell whether Cloud Library Sync is off. The
  first write made `master.db` newer than rekordbox's agent's log, which counted as rekordbox
  having saved since its agent last ran. A write here no longer counts as rekordbox saving.
