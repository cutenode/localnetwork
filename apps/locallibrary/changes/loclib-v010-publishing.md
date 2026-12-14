### Added

- `playlist publish DRIVE PLAYLIST` shares a playlist on your Atmosphere account
  (`computer.localnetwork.dj.playlist`), and `--picks` publishes its tracks as your Picks
  (`computer.localnetwork.dj.picks`). Tracks your profile hides go out unidentified. A shared
  playlist's record key is random, kept for its path in `shared-playlists.json` in the store
  folder, so it says nothing about the folders the playlist is in.
- `playlist unpublish DRIVE PLAYLIST` takes a shared playlist down, or `playlist unpublish AT_URI`
  one renamed or deleted since or shared from another computer, and `playlist unpublish --picks`
  your Picks. Each shows what's published and asks first; `--dry-run` stops there. It works with
  publishing off too.
- The profile gains a Players section: the models `players set` remembered, published on
  `computer.localnetwork.dj.profile` as `players`.
- `sets publish` suggests the event a set was played at, from the shows on Local Network that
  start that day or the day before, yours or announced for your project by another of its
  managers, past ones included; `sets edit --event` links it.
- One key per track across libraries and teal.fm plays (`loclib_model::identity::track_key`): the
  recording's MusicBrainz ID, else its ISRC, else its artists and title normalized as teal.fm does.
  Each named track in a published set, Picks or playlist carries it as `trackKey`.
- Publishing's permission also covers locks of your libraries' snapshots
  (`computer.localnetwork.locallibrary.lock`, keyed by the lock's label), so publishing one later
  doesn't ask you to approve again.
- Publishing's permission also lets locallibrary delete your My Settings, profile and player keys,
  so taking them down later doesn't ask you to approve again.
- teal.fm plays: with plays turned on (`account.teal.set`), a track you listen to while preparing
  goes to your account as an `fm.teal.feed.play` once you've heard half of it, if it has an ISRC
  or a recording MusicBrainz ID and your profile doesn't hide it. Each listen is written once.
- The Lexicons of the records locallibrary writes that other authorities publish (the address, the
  bug report and the record reference) are fetched where each is published, through its
  `_lexicon` DNS record and the authority's data server, and kept in this computer's cache folder
  for a week. Offline, the copy kept is used. When one isn't the version this release was tested
  with (`lexicons/network.json` pins each), a publish plan says so, and it's still used.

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

### Fixed

- `sets delete` takes a set's records off your account when Local Network's directory hasn't read
  them yet. Before, they stayed public with the set gone.
