//! A cover saved for a track with none: its files in the share folder, its `contentFile` row and
//! `ImagePath` as rekordbox makes them, and nothing at all for a track with a cover.

use super::*;
use crate::test_util::coverless;

fn files() -> ArtworkFiles {
    ArtworkFiles { full: b"full cover".to_vec(), medium: b"medium cover".to_vec(), small: b"small cover".to_vec() }
}

/// Where [`coverless`]'s track [`EMPTY`] (`UUID` `uuid-205356547`) has its cover.
const PATH: &str = "/PIONEER/Artwork/uui/d-205356547/artwork.jpg";

fn folder(lib: &Lib) -> PathBuf {
    lib.target.master_db.parent().unwrap().join("share/PIONEER/Artwork/uui/d-205356547")
}

/// The three files, the row rekordbox keeps for the cover, and `ImagePath` set and stamped: the
/// reader gives the track its cover.
#[test]
fn a_cover_is_saved_as_rekordbox_saves_one() {
    let lib = Lib::new(&coverless(), false);
    let written = write(&lib.target, |e| e.add_artwork(EMPTY, &files())).unwrap();
    assert_eq!(written.value.as_deref(), Some(PATH));
    assert!(written.backup.is_some_and(|b| b.is_file()));
    let dir = folder(&lib);
    let read = |name: &str| std::fs::read(dir.join(name)).unwrap();
    assert_eq!(
        (read("artwork.jpg"), read("artwork_m.jpg"), read("artwork_s.jpg")),
        (files().full, files().medium, files().small)
    );

    let (_dir, conn) = lib.sql();
    let row: Vec<(String, Value)> = {
        let mut stmt = conn.prepare("SELECT * FROM contentFile").unwrap();
        let names: Vec<String> = stmt.column_names().map(String::from).collect();
        let rows: Vec<Vec<Value>> =
            stmt.query_map([], |r| (0..names.len()).map(|i| r.get(i)).collect()).unwrap().map(Result::unwrap).collect();
        assert_eq!(rows.len(), 1, "one row, for artwork.jpg");
        names.into_iter().zip(rows[0].clone()).collect()
    };
    let (count, stamp): (i64, i64) = conn
        .query_row(
            "SELECT (SELECT int_1 FROM agentRegistry WHERE registry_id = 'localUpdateCount'), rb_local_usn \
             FROM djmdContent WHERE ID = ?1",
            [EMPTY],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    let text = |s: &str| Value::Text(s.into());
    let uuid = row.iter().find(|(n, _)| n == "UUID").map(|(_, v)| crate::masterdb::text(v)).unwrap();
    let at = row.iter().find(|(n, _)| n == "created_at").map(|(_, v)| v.clone()).unwrap();
    let expected: Vec<(String, Value)> = [
        ("ID", text(&format!("uuid-205356547_{}", PATH.replace('/', "%2F")))),
        ("ContentID", text(EMPTY)),
        ("Path", text(PATH)),
        ("Hash", text(&share::md5_hex(b"full cover"))),
        ("Size", Value::Integer(10)),
        ("rb_local_path", text(&format!("/Users/dj/Library/Pioneer/rekordbox/share{PATH}"))),
        ("rb_insync_hash", Value::Null),
        ("rb_insync_local_usn", Value::Null),
        ("rb_file_hash_dirty", Value::Integer(0)),
        ("rb_local_file_status", Value::Integer(0)),
        ("rb_in_progress", Value::Integer(0)),
        ("rb_process_type", Value::Integer(0)),
        ("rb_temp_path", Value::Null),
        ("rb_priority", Value::Integer(50)),
        ("rb_file_size_dirty", Value::Integer(0)),
        ("UUID", text(&uuid)),
        ("rb_data_status", Value::Integer(0)),
        ("rb_local_data_status", Value::Integer(0)),
        ("rb_local_deleted", Value::Integer(0)),
        ("rb_local_synced", Value::Integer(0)),
        ("usn", Value::Null),
        ("rb_local_usn", Value::Integer(stamp - 1)),
        ("created_at", at.clone()),
        ("updated_at", at.clone()),
    ]
    .into_iter()
    .map(|(n, v)| (n.to_string(), v))
    .collect();
    assert_eq!(row, expected);
    assert!(uuid.len() == 36 && uuid.as_bytes()[14] == b'4', "a new v4 UUID: {uuid}");
    // The track is stamped last, and the count ends at its stamp.
    assert_eq!((count, stamp), (written.count.1, UPDATE_COUNT + 2));
    let updated: Value =
        conn.query_row("SELECT updated_at FROM djmdContent WHERE ID = ?1", [EMPTY], |r| r.get(0)).unwrap();
    assert_eq!(updated, at);

    let track = open(&lib.target.master_db, DEFAULT_KEY).unwrap().library_from_root(&Default::default());
    let track = track.tracks.into_iter().find(|t| t.id == 205356547).unwrap();
    assert!(track.artwork_path.is_some_and(|p| p.replace('\\', "/").ends_with(PATH)));
}

/// A track with a cover keeps it: nothing is written, not even a backup or a file.
#[test]
fn a_track_with_a_cover_is_never_touched() {
    let lib = Lib::new(&coverless(), false);
    let before = lib.bytes();
    let written = write(&lib.target, |e| e.add_artwork(TRACK, &files())).unwrap();
    assert_eq!((written.value, written.backup), (None, None));
    assert_eq!(lib.bytes(), before);
    assert!(!lib.target.master_db.parent().unwrap().join("share").exists());
}

/// Refused while rekordbox runs, before anything is written; and should rekordbox start once the
/// files are, they go with the rest of the write.
#[test]
fn a_refused_cover_leaves_nothing() {
    fn rekordbox() -> Option<Running> {
        Some(Running { rekordbox: true, agent: false })
    }
    fn starts_later() -> Option<Running> {
        Some(Running { rekordbox: COVER_CALLS.fetch_add(1, Ordering::SeqCst) > 0, agent: false })
    }
    static COVER_CALLS: AtomicUsize = AtomicUsize::new(0);
    for (running, files_written) in [(rekordbox as fn() -> _, false), (starts_later, true)] {
        let mut lib = Lib::new(&coverless(), false);
        lib.target.running = running;
        let before = lib.bytes();
        let e = write(&lib.target, |e| e.add_artwork(EMPTY, &files())).unwrap_err();
        assert!(matches!(e, Error::Refused(Refusal::RekordboxRunning)), "{e}");
        assert_eq!(lib.bytes(), before);
        assert!(!folder(&lib).exists());
        assert_eq!(folder(&lib).parent().unwrap().exists(), files_written);
    }
}

/// A folder a write that stopped left: files holding just what they'd be are taken as they are,
/// missing ones are written, and one holding anything else refuses the write, left as it is.
#[test]
fn cover_files_there_already() {
    let lib = Lib::new(&coverless(), false);
    let dir = folder(&lib);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("artwork.jpg"), files().full).unwrap();
    std::fs::write(dir.join("artwork_s.jpg"), b"someone else's").unwrap();
    let before = lib.bytes();
    let e = write(&lib.target, |e| e.add_artwork(EMPTY, &files())).unwrap_err();
    assert!(matches!(e, Error::Refused(Refusal::Odd(_))) && e.to_string().contains("artwork_s.jpg"), "{e}");
    assert_eq!(lib.bytes(), before);
    assert!(!dir.join("artwork_m.jpg").exists(), "the file it wrote is gone again");
    assert_eq!(std::fs::read(dir.join("artwork_s.jpg")).unwrap(), b"someone else's");

    std::fs::write(dir.join("artwork_s.jpg"), files().small).unwrap();
    write(&lib.target, |e| e.add_artwork(EMPTY, &files())).unwrap();
    assert_eq!(std::fs::read(dir.join("artwork_m.jpg")).unwrap(), files().medium);
}

/// What a cover isn't saved into: a track whose `UUID` can't name a folder, a `contentFile` laid
/// out otherwise (or missing), and one listing the cover already.
#[test]
fn collections_a_cover_isnt_saved_into() {
    let cases: &[(&str, Fixture)] = &[
        ("'s UUID", {
            let f = coverless();
            f.exec("UPDATE djmdContent SET UUID = '../x' WHERE ID = '205356547'");
            f
        }),
        ("contentFile table", writable()),
        ("already lists", {
            let f = coverless();
            f.exec(&format!(
                "INSERT INTO contentFile (ID, ContentID, Path) VALUES ('uuid-205356547_{}', '1', 'x')",
                PATH.replace('/', "%2F")
            ));
            f
        }),
    ];
    for (why, f) in cases {
        let lib = Lib::new(f, false);
        let before = lib.bytes();
        let e = write(&lib.target, |e| e.add_artwork(EMPTY, &files())).unwrap_err();
        assert!(matches!(e, Error::Refused(Refusal::Odd(_))) && e.to_string().contains(why), "{why}: {e}");
        assert_eq!(lib.bytes(), before, "{why}");
        assert!(!lib.target.master_db.parent().unwrap().join("share").exists(), "{why}");
    }
}

/// With no `SyncAnalysisDataRootPath`, the row says where the file is by the share folder.
#[test]
fn the_rows_path_on_this_computer_falls_back_to_the_share_folder() {
    let f = coverless();
    f.exec("DELETE FROM agentRegistry WHERE registry_id = 'SyncAnalysisDataRootPath'");
    let lib = Lib::new(&f, false);
    write(&lib.target, |e| e.add_artwork(EMPTY, &files())).unwrap();
    let local: String = lib.query("SELECT rb_local_path FROM contentFile");
    let share = lib.target.master_db.parent().unwrap().join("share");
    assert_eq!(local, format!("{}{PATH}", share.display()));
}

/// A share folder the cover can't go in (or be looked for in) refuses the write, master.db as it was.
#[cfg(unix)]
#[test]
fn a_share_folder_it_cant_write_into() {
    use std::os::unix::fs::PermissionsExt;
    let mode = |path: &Path, mode| std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode)).unwrap();
    let lib = Lib::new(&coverless(), false);
    let dir = folder(&lib);
    let before = lib.bytes();
    for locked in [dir.parent().unwrap(), &dir] {
        std::fs::create_dir_all(locked).unwrap();
        mode(locked, 0o000);
        let e = write(&lib.target, |e| e.add_artwork(EMPTY, &files())).unwrap_err();
        mode(locked, 0o755);
        assert!(matches!(&e, Error::Io { source, .. } if source.kind() == std::io::ErrorKind::PermissionDenied), "{e}");
        assert_eq!(lib.bytes(), before);
    }
}
