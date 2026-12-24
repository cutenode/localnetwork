### Fixed

- `analyze collection --plugin musicbrainz` no longer fails every track with "no drive for the
  track". An analyzer handed rekordbox's collection's tracks is told its drive is `collection`, and
  reads the tracks it was handed there with `tracks.get`, as it reads a drive's, so the
  MusicBrainz IDs plugin finds each track's ISRC. It reads nothing else of the collection.
