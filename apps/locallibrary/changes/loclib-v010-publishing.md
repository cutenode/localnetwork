### Added

- The profile gains a Players section: the models `players set` remembered, published on
  `computer.localnetwork.dj.profile` as `players`.
- `sets publish` suggests the event a set was played at, from the shows on Local Network that
  start that day or the day before, yours or announced for your project by another of its
  managers, past ones included; `sets edit --event` links it.

### Changed

- A set keeps up to 10 links: each destination's link replaces the one it gave before, the ones
  you added stay, and an 11th is refused. `sets edit --link` repeats and replaces the list.
- Published tracks are shaped as teal.fm's: `trackName` (was `title`), `trackDiscriminant` (the
  mix name, left out when it's longer than teal's 128 bytes), `duration`, and MusicBrainz IDs
  written as `mbid:<uuid>`.
- The profile record no longer has the headline and tags, nor the sections only this computer
  shows (tempo, set shape, mixing, keys, labels, signature tracks, prep, player style): a
  published profile holds Sets, Energy, Genres, Artists, Era, Library and Players alone.
- The profile's Collection section is Library, and its `basis` value `collection` is `library`,
  in the record, the report and the player.
