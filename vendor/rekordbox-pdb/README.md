# loclib-rekordbox-pdb

Reads and edits `export.pdb` and `exportExt.pdb`, the DeviceSQL databases rekordbox writes to a
USB drive for CDJ and XDJ players. rekordbox's SQLite files (`master.db` and OneLibrary's
`exportLibrary.db`) belong to
[loclib-rekordbox-db](https://crates.io/crates/loclib-rekordbox-db).

It's a loclib crate, used by
[locallibrary](https://github.com/cutenode/localnetwork/tree/main/apps/locallibrary), which keeps
rekordbox USB drives in sync and edits their libraries in place. It's a fork of fragmede's
[rekordbox-pdb](https://github.com/fragmede/rekordbox-pdb-rs) 0.1.0 with locallibrary's patches,
each listed in
[PATCHES.md](https://github.com/cutenode/localnetwork/blob/main/vendor/rekordbox-pdb/PATCHES.md).
What they change for someone choosing between the two:

- A short or damaged file is refused with an error. Upstream panics on one.
- My Tag links are read from the table rekordbox writes them to, and `exportExt.pdb` rows are
  written the way rekordbox writes them.
- ISRCs are read and written. Upstream reads them as CJK characters.
- Bulk edits are fast: the editor indexes the file once, so adding a library's tracks or 3,000
  playlist entries no longer rescans it for every row.
- Artwork rows and history playlists can be written.

locallibrary's tests check what it writes against
[rekordcrate](https://github.com/Holzhaus/rekordcrate), an independent parser of the same files.

```sh
cargo add loclib-rekordbox-pdb
```

The package is `loclib-rekordbox-pdb` and its library is `rekordbox_pdb`, the same as upstream's,
so code written for upstream keeps its `use` lines. `cargo add rekordbox-pdb` installs upstream,
without the patches.

Both files are in `PIONEER/rekordbox/` on the drive:

- `export.pdb` holds the tracks, artists, albums, genres, labels, keys, colors, playlists and
  folders, artwork and history playlists.
- `exportExt.pdb` holds My Tags: the categories, the tags in them, and which tracks carry each
  tag.

Newer players (the CDJ-3000X, OPUS-QUAD and XDJ-AZ among them) read only `exportLibrary.db`, so
a change to a drive that has one has to be made there too, with loclib-rekordbox-db.

## Reading

`Database` and `ExtDatabase` parse a whole file into plain structs.

```rust,no_run
use rekordbox_pdb::{Database, ExtDatabase};

# fn main() -> Result<(), rekordbox_pdb::PdbError> {
let db = Database::from_file("PIONEER/rekordbox/export.pdb")?;
for track in &db.tracks {
    // `tempo` is the BPM times 100.
    println!("{} {:.2} {}", track.title(), track.tempo as f64 / 100.0, track.file_path());
}

let ext = ExtDatabase::from_file("PIONEER/rekordbox/exportExt.pdb")?;
for category in ext.categories() {
    for tag in ext.tags_in(category.id) {
        println!("{}: {}", category.name, tag.name);
    }
}
# Ok(())
# }
```

A track keeps the ids of its artist, album, genre, label and key, which are rows in
`db.artists`, `db.albums` and so on. The readers refuse a damaged file with an error
(`PdbError::Malformed` or `UnknownString`) and never panic on one.

## Editing export.pdb

`PdbEditor` changes a file the way rekordbox does: it patches fields in place and appends rows,
and leaves the rest of the file as it was.

```rust,no_run
use rekordbox_pdb::{NewTrack, PdbEditor};

# fn main() -> Result<(), rekordbox_pdb::PdbError> {
let mut editor = PdbEditor::from_file("PIONEER/rekordbox/export.pdb")?;

// Change a number on an existing track.
editor.set_track_field(1, "rating", 5)?;

// Add a track. Its artist, album, genre and key rows are found by name, or added.
let track = editor.add_track(&NewTrack {
    artist: Some("Artist".into()),
    album: Some("Album".into()),
    genre: Some("House".into()),
    key: Some("Am".into()),
    tempo: 12800,
    duration: 200,
    bitrate: 320,
    sample_rate: 44100,
    ..NewTrack::new("My Track", "/Contents/Artist/Album/My Track.mp3")
})?;

// Make a playlist at the top level and put the track in it.
let playlist = editor.create_playlist("Warm-up set", 0, false)?;
editor.add_to_playlist(playlist, track, None)?;

editor.save("PIONEER/rekordbox/export.pdb")?;
# Ok(())
# }
```

It also renames, moves and removes playlists and folders, replaces a playlist's entries, edits a
track's strings, removes tracks, adds artwork rows and writes history playlists. To learn whether
an edit would fit before making any of it, ask a parsed `Database`: `check_new_track`,
`check_playlist_name` and the other `check_*` methods fail the way the edit would.

## Editing My Tags

`ExtEditor` does the same for `exportExt.pdb`. Track ids are the ones in `export.pdb`.

```rust,no_run
use rekordbox_pdb::ExtEditor;

# fn main() -> Result<(), rekordbox_pdb::PdbError> {
let mut editor = ExtEditor::from_file("PIONEER/rekordbox/exportExt.pdb")?;
// rekordbox's four categories have the ids 1 to 4. A tag's id is yours to choose.
editor.add_tag(1, 0x5eed_0001, "Peak time")?;
editor.link(0x5eed_0001, 1)?;
editor.save("PIONEER/rekordbox/exportExt.pdb")?;
# Ok(())
# }
```

## What it leaves to you

- The audio files. A track's row only names a file, which has to be at `file_path` on the
  drive for a player to play it.
- The ANLZ analysis files players expect beside each track (waveforms, beat grids, cues).
  [loclib-anlz](https://crates.io/crates/loclib-anlz) reads and writes those.
- Backups. Copy a drive's `PIONEER` folder before editing it.

## The format

DeviceSQL is a store of fixed-size pages. The file starts with a header and a table directory,
and each table is a chain of pages. On a page, rows grow up from the page header and a directory
of row offsets grows down from the page's end.

Upstream is a port of fragmede's Python [rekordbox-pdb](https://github.com/fragmede/rekordbox-pdb),
whose [FORMAT.md](https://github.com/fragmede/rekordbox-pdb/blob/main/FORMAT.md) documents every
byte. The two wrote identical bytes for the same edits. This
fork no longer does: its patches change what several edits write, such as albums matched by name
and artist, rows that move to a new page when a page's slots run out, and `exportExt.pdb` rows
written the way rekordbox writes them.

Its one dependency is [loclib-model](https://crates.io/crates/loclib-model), for rekordbox's table
of file format codes.

## Tests

```sh
cargo nextest run -p loclib-rekordbox-pdb
```

The tests read the rekordbox exports in `tests/data/` and assert the same hand-verified values as
upstream's Python library, plus tests of the patches. Hegel properties run random edits against a
model of the library and feed the readers damaged files.

## Disclaimer

This project isn't affiliated with or endorsed by AlphaTheta or Pioneer DJ. "rekordbox", "CDJ" and
"XDJ" are trademarks of their owners. Use it on your own media, and keep backups.

## License

MIT. See [LICENSE](https://github.com/cutenode/localnetwork/blob/main/vendor/rekordbox-pdb/LICENSE).
