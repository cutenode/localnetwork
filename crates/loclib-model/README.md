# loclib-model

The plain data model of a DJ library: tracks, playlists and folders, the differences between two
exports, Camelot keys and mix costs, and a track's analysis (beat grid, cues, waveforms,
phrases). It was split out of [locallibrary](https://github.com/cutenode/localnetwork/tree/main/apps/locallibrary), which
reads and writes these from rekordbox USB exports, so the fields follow what rekordbox keeps.

- `model`: `Library`, `Track`, `Playlist` and `TrackColor` (by name or rekordbox's number),
  `TrackFields` (the new details an edit gives tracks) and `AudioFile`. With them: finding
  playlists by path, searching tracks, dates as sortable numbers (`date_value`), the part of a
  library an export of some playlists writes, and numbering tracks only OneLibrary has for files
  (`ONELIBRARY_ONLY`). `LibraryDiff` is the difference between two exports of one library, and
  `untangle` makes a playlist tree read from a damaged file safe to walk. `artist_credits` gives
  the artists a credit names, one by one (as a published set lists them). `collab_parts`,
  `artist_credits_with` and `CollabRule` split a collaboration (`A & B`) into its acts where one
  of them is known alone. `remixers` gives who a track's Remixer or title says remixed it, and
  `isrc` reads a tag as an ISRC.
- `diff`: `PlaylistDiff`, how the playlists of two libraries differ entry by entry (added,
  removed and moved), for the whole tree or one playlist or folder.
- `harmony`: keys on the Camelot wheel in any notation rekordbox shows, their relative and
  parallel keys, which keys mix, mix costs (going easier on keys an analyzer isn't sure of),
  harmonic suggestions and set ordering (cancelable through a loclib-progress `Ctx`).
- `identity`: `track_key`, the one key a track is known by across libraries, published records
  and teal.fm plays (its recording's MusicBrainz ID, else its ISRC, else its artists and title
  normalized as teal.fm does), and `bare_mbid`, a MusicBrainz ID read bare or as `mbid:<uuid>`.
- `analysis`: `TrackAnalysis` and its parts, and rekordbox's hot cue palette.
- `audio`: the audio format a file's extension names (`audio::Format`), which extensions DJ
  players list, and the code rekordbox's databases give each (`file_type_code`).
- `finding`: `Finding`, one thing a check found about a library (its `Level`, the tracks,
  playlist and files it's about), as locallibrary's checks and plugins' report them.
- `paths`: the normalized path keys tracks are matched by, finding them below a folder, names
  made safe for FAT32 and exFAT, and `PathStyle` (how an export writes paths).
- `theme`: `Theme`, every color DJ data and a player's chrome are drawn in, the shared ones
  (`tokens`, from the repository's packages/tokens) by default, and the names a theme sets them
  by (`theme::TOKENS`: `cues.hot`, `ui.accent`, `waveform.spectrum`...).
- `timestamp`: how locallibrary writes an instant, RFC 3339 in UTC to the millisecond
  (`#[serde(with = "Timestamp")]`, which sets the field's schema too), and `UnixSeconds`, the
  one exception, a file's modification time.
- `labelled_tuple!`: a struct that serializes as a JSON array but names its elements in its
  schema.

```rust
use loclib_model::harmony::{Camelot, Relation};
use loclib_model::model::LibraryDiff;
use loclib_model::{Library, Playlist, Track};

let track = |id, artist: &str, title: &str, key: &str| Track {
    id,
    artist: artist.into(),
    title: title.into(),
    key: key.into(),
    bpm: 124.0,
    file_path: format!("/Contents/{artist}/{title}.mp3"),
    ..Default::default()
};
let warmup = Playlist {
    id: 1,
    parent_id: None,
    name: "Warmup".into(),
    is_folder: false,
    sort_order: 0,
    track_ids: vec![1, 2],
};
let old = Library {
    tracks: vec![track(1, "Bicep", "Glue", "Am"), track(2, "Floating Points", "Ratio", "9A")],
    playlists: vec![warmup],
    ..Default::default()
};
assert_eq!(old.find_playlist("warmup").unwrap().track_ids, [1, 2]);

let glue = Camelot::parse(&old.tracks[0].key).unwrap();
assert_eq!(glue.code(), "8A");
assert_eq!(glue.relation(Camelot::parse("9A").unwrap()), Some(Relation::Adjacent));

// Another export of the same library: row ids change, file paths don't.
let mut new = old.clone();
new.tracks[0].id = 7;
new.tracks[0].rating = 5;
new.playlists[0].track_ids = vec![7, 2];
let diff = LibraryDiff::between(&old, &new);
assert_eq!(diff.changed_tracks[0].fields[0].field, "rating");
assert!(diff.changed_playlists.is_empty());
```

## Features

- `schemars`: JSON Schema (`schemars::JsonSchema`) for the serializable types.
- `test-util`: `test_util::track`, a ready-made track for tests, and Hegel generators of tracks
  (`tracks_like`), libraries (`libraries`) and Camelot keys (`keys`). Not a stable API, and left
  out of the docs. It stays here rather than in loclib-testkit because this crate's own tests use
  it, and those would get a second copy of `Track` from a crate built on this one.

## What it doesn't do

- Read or write a library's files. ANLZ files are loclib-anlz's; parsing `export.pdb`, OneLibrary
  or rekordbox XML, and writing them back, is locallibrary's job. The one thing here that touches
  the disk is `reflink`, which clones a file copy-on-write where the filesystem can.
- Analyze audio. `analysis` holds what rekordbox worked out; nothing here decodes or measures
  anything.
- Keep a library consistent. The fields are public: nothing allocates ids or checks that a
  playlist's tracks exist, and a library built by hand can hold a folder loop (walks stop at
  `model::MAX_DEPTH`).

## License

MIT.
