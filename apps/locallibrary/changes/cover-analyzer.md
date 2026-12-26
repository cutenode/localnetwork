### Added

- **Analysis can give a track its cover.** An analyzer's field may now be a cover, and the
  coverart plugin's new `cover` analyzer works one out: the Cover Art Archive's front cover of the
  one release group MusicBrainz has the track on, for a track whose file has no cover of its own
  (`locallibrary analyze collection --plugin coverart`). The player shows it for a collection
  track with no cover saved and none in its file. Writing it into the collection is still to come.
