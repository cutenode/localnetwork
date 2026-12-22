### Added

- **Analysis can give a track its cover.** An analyzer's field may now be a cover, and the
  coverart plugin's new `cover` analyzer works one out: the audio file's own, else the Cover Art
  Archive's front cover of the one release group MusicBrainz has the track on
  (`locallibrary analyze --plugin coverart`). The player shows it for a collection track with no
  cover saved and none in its file. Writing it into the collection is still to come.
