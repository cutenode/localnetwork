# Patches

This crate is [`rekordbox-pdb` 0.1.0](https://crates.io/crates/rekordbox-pdb) (MIT, see `LICENSE`)
with the changes below, and with its README and rustdoc rewritten. Most are small, stand alone
and could be offered upstream. The last two (the loclib-model dependency and the package name)
are locallibrary's own. A new patch takes the next number, and the numbers never change: tests
and later entries refer to them.

1. Artwork rows. `PdbEditor::add_artwork(path)` appends a row to the Artwork table and returns its
   id. Upstream had `NewTrack::artwork_id` and `set_track_field(.., "artwork_id", ..)` but no way
   to create the row they point at.
2. No dump binary. The `rekordbox-pdb` binary is removed, since a library dependency doesn't need
   it.
3. Bounded page walks. `table_row_offsets` and `mark_table_touched` follow a page chain for at
   most as many pages as the file has, so a corrupt chain that loops can't hang the process.
4. Removing rows. `PdbEditor::remove_tracks(ids)` removes tracks with their playlist and history
   entries and renumbers the playlists it touched. `PdbEditor::remove_rows(table, ids)` removes
   rows from the lookup tables keyed by id. Rows go the way rekordbox removes them: the presence
   flag is cleared and the page's count of present rows updated, and the heap bytes stay. Adds
   `PdbError::RowNotFound` and `PdbError::UnsupportedTable`.
5. History playlists. `PdbEditor::create_history_playlist(name)` and
   `PdbEditor::add_to_history(history_id, track_id)` do for the HistoryPlaylists table (id and
   name) and the HistoryEntries table (track id, playlist id, entry index) what `create_playlist`
   and `add_to_playlist` do for playlists.
6. More tables for `remove_rows`. It also takes `PlaylistTree` (by node id) and `HistoryPlaylists`
   (by playlist id). Their entries are left to the caller.
7. An index of rows. `PdbEditor` parses the file once into an index of where every row is, and
   keeps it current. Rows never move: an append goes to the end of a heap and a removal clears a
   presence bit. Upstream parsed the whole database again for every row added or field set, which
   made bulk edits quadratic. 3,000 playlist entries now take milliseconds.
8. Playlist editing.
   - `rename_playlist` rewrites the row with the same id.
   - `move_playlist` and `set_sort_order` patch the row in place. A folder can't move into itself.
   - `remove_playlists` removes playlists with their entries.
   - `set_playlist_entries` replaces a playlist's contents, reusing its entry rows.
   - `repoint_track` moves playlist and history entries from one track to another.
   - `remove_history_playlists` removes history playlists with their entries.
   - `create_playlist` checks that the parent is a folder, and `add_to_playlist` that the track
     exists.
9. Track editing.
   - `set_track_strings` rewrites a track's row with new strings (title, comment, mix name and
     the rest) and the same id and fixed fields.
   - `set_track_field` also takes `composer_id`.
   - `artist_id_for`, `album_id_for`, `genre_id_for`, `label_id_for` and `key_id_for`, upstream's
     private find-or-add helpers, are public.
   - Albums are matched by name and artist, so two artists' "Greatest Hits" no longer share a row.
10. History renumbering. `remove_tracks` renumbers history entries as well as playlist entries.
11. Full slot directories. `append_row` moves to a new page when a page's slot directory is full.
    Upstream wrote the row and then failed with `TooManySlots`.
12. Raw rows. `append_raw_row` and `delete_raw_row` work on tables the editor doesn't model. The
    `exportExt.pdb` editor is built on them.
13. `exportExt.pdb` (My Tags), checked against Deep Symmetry's crate-digger spec and rekordcrate.
    - The reader takes tag tracks from table type 4, where upstream took type 8. It reads
      `is_category` as the u32 at 0x18, and the two-byte name offset of subtype 0x0684 rows.
    - It parses tag track rows: `ExtDatabase::tag_tracks`, with `categories`, `tags_in`,
      `has_table` and `row_locations`.
    - `ExtEditor` adds, renames and removes categories and tags, and links and unlinks tracks,
      using `append_raw_row` and `delete_raw_row`.
    - Like rekordbox, it writes every tag row again when any of them changes: each category
      followed by its tags, positions from 0, and the unknown bytes of existing rows kept.
      Rewriting rekordcrate's `empty` export gives, byte for byte, the data page rekordbox wrote
      in `demo_tracks`.
    - Index pages aren't updated. rekordbox's own exports can have empty ones.
    - Adds `PdbError::TagNotFound` and `PdbError::IdInUse`.
    - `add_category`, `add_tag` and `rename` refuse a name whose row can't fit on a page
      (`RowTooLarge`), and `to_bytes` checks every row's size before it deletes the old rows.
14. `add_track` writes all of a track or none of it. It checks that the artist, album, genre, key
    and label rows fit on a page before writing any of them. A name too long to store used to
    fail the call after the lookup rows before it were written. locallibrary's model-based
    property tests (`props_pdb.rs`) found it.
15. Checking an edit before making it. `Database::check_playlist_name`, `check_lookup_name` and
    `check_track_strings` fail as the edits would (`RowTooLarge`, `StringTooLong`) when the row
    can't fit on a page. The edits are `create_playlist` and `rename_playlist`, the `*_id_for`
    lookups, and `set_track_strings`. `ExtEditor::check_name` is public. A caller can now refuse
    an edit before making any of it. Both editors share one row-size rule, `check_alloc`.
16. More checks. `Database::check_new_track` checks `add_track`, with the lookup rows it may add,
    and `check_history_name` checks `create_history_playlist`. `add_track` runs the same check
    itself.
17. Damaged headers. `Database::from_bytes` and `ExtDatabase::from_bytes` check that the file
    holds a header and that the table directory fits the first page (`read_header`). They fail
    with the new `PdbError::Malformed`. Upstream panicked on a short file and reserved memory for
    four billion tables. `PdbEditor::from_bytes` no longer panics on a short buffer either: its
    first edit fails when it parses the buffer. Patch 3's bounded walk gets a test here,
    `a_cyclic_page_chain_ends`.
18. ISRCs. rekordbox stores a track's ISRC (string 0) as a `0x90` string whose body is `0x03`,
    the code in ASCII and a NUL. It isn't UTF-16LE, and rekordcrate reads it the same way. Track
    rows read and write string 0 in that form (`decode_isrc`, `encode_isrc`). Before, every ISRC
    rekordbox wrote read as CJK characters.
19. Long names start on a 4-byte boundary. `artist_id_for` and `album_id_for` start a name held
    in a long string (UTF-16, or ASCII past 126 characters) at 0x0c and 0x18, as rekordbox does.
    Upstream started it at 0x0a and 0x16. Short ASCII names stay where they were. Track and My
    Tag rows place their strings by the same rule (`name_at`).
20. Free pages are checked. `allocate_page` refuses a table's next free page when the table's
    last page doesn't lead to it, or when it lies more than 64 pages past the end of the file
    (`PdbError::Malformed`). Upstream grew the file to wherever a corrupt header field pointed.
21. `rust-version` is the workspace's (1.97), where upstream's was 1.73. Cargo's resolver picks
    dependency versions for the lowest `rust-version` in the workspace, so 1.73 held the
    workspace's dependencies back.
22. Track format codes. `set_track_field` takes `file_type` (the u16 at 0x5a), so a track pointed
    at a file of another format, such as a lossless copy of an MP3, gets that format's code.
    `file_type_code` is public: rekordbox's one table of codes by extension. `.flac` gets FLAC's
    code (5) where `add_track` gave it MP3's (1), `.mp4` and `.aac` get 4, and an extension
    rekordbox doesn't list gets 0, where it used to get MP3's code.
23. Removing an album hands on its name. When `remove_rows` removes an album that `album_id_for`
    found by its name and artist, another album of that name by that artist takes its place in
    the lookup, as already happened for artist, genre, label and key rows. Before, `album_id_for`
    added a third album when a second was there.
24. `add_track` on a buffer that doesn't parse fails as `Malformed`, like every other edit. It
    used to fail with `RowTooLarge` against a page size of 0.
25. Damaged rows and strings. The readers check every read against the file (`bytes_at`,
    `read_u8`, `read_u16`, `read_u32`) and fail as `Malformed` where upstream panicked. That
    covers `Database::from_bytes` and `ExtDatabase::from_bytes`, and so `ExtEditor` and
    `PdbEditor`'s first parse. What they catch:
    - a long string whose length is under its 4-byte header or runs past the end of the file
      (`decode_string`, `decode_isrc`);
    - a row whose fields or strings run past the end;
    - a table that links to a page past the end;
    - a page whose row directory doesn't fit below its header.

    A string of an unknown kind is refused as `UnknownString` before its length is read. Two
    properties, `prop_long_string_lengths_are_checked` and
    `prop_damaged_files_never_panic_the_readers`, feed the readers arbitrary, truncated and
    overwritten files.
26. New ids without scanning. The editor's index keeps the largest track, album, artist, genre,
    label, key and artwork id at hand, and works one out again only after the row holding it is
    removed. `add_track` and the lookup helpers used to go through every id for each row they
    added, which made adding a library's tracks quadratic. New rows get the same ids as before.
    `PdbEditor::next_artwork_id` says which id `add_artwork` gives next, so a caller can name the
    image file without parsing the whole database again.
27. `file_type_code` (patch 22) moved to loclib-model's `audio` module, which keeps rekordbox's
    one table of format codes for OneLibrary too. The editor takes it from there.
28. The package is `loclib-rekordbox-pdb` (0.1.0), so it can go to crates.io, where
    `rekordbox-pdb` is upstream's. Its name sits beside loclib-rekordbox-db, which handles
    rekordbox's SQLite files. The library keeps upstream's name, `rekordbox_pdb`.
