### Fixed

- **`u` takes a hot cue off the deck on rekordbox's collection.** Undoing a hot cue set on the
  collection took it out of `master.db`, but the deck kept showing the pad until the track was
  played again. The playing track now takes its hot cues from each new read of the collection,
  after `u` and after rekordbox saves.
