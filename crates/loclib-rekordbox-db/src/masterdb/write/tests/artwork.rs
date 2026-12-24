//! A cover saved for a track with none: its files in the share folder, its `contentFile` row and
//! `ImagePath` as rekordbox makes them, and nothing at all for a track with a cover.

use super::*;
use crate::masterdb::write::artwork::rekordbox_path;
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
    assert_eq!(local, format!("{}{PATH}", share.display().to_string().replace('\\', "/")));
}

/// A folder on this computer goes into the collection with `/` between its names, as rekordbox
/// spells a path, whatever this computer separates them with.
#[test]
fn a_folder_is_spelled_with_forward_slashes() {
    for (dir, spelled) in [
        (r"C:\Users\dj\AppData\Roaming\Pioneer\rekordbox\share", "C:/Users/dj/AppData/Roaming/Pioneer/rekordbox/share"),
        (r"D:\DJ\share/PIONEER", "D:/DJ/share/PIONEER"),
        ("/Users/dj/Library/Pioneer/rekordbox/share", "/Users/dj/Library/Pioneer/rekordbox/share"),
    ] {
        assert_eq!(rekordbox_path(Path::new(dir)), spelled);
    }
}

/// A canonical Windows folder (`\\?\C:\...`, as `canonicalize` gives it) loses that prefix.
#[cfg(windows)]
#[test]
fn a_canonical_windows_folder_is_spelled_without_its_prefix() {
    assert_eq!(rekordbox_path(Path::new(r"\\?\C:\Users\dj\share")), "C:/Users/dj/share");
}

/// A track's `ImagePath`, or the root the row's path starts from, kept as other than text refuses
/// the write: master.db as it was and no cover folder left.
#[test]
fn values_kept_as_other_than_text() {
    for (column, sql) in [
        ("ImagePath", "UPDATE djmdContent SET ImagePath = x'00' WHERE ID = '205356547'"),
        ("str_1", "UPDATE agentRegistry SET str_1 = x'00' WHERE registry_id = 'SyncAnalysisDataRootPath'"),
    ] {
        let f = coverless();
        f.exec(sql);
        let lib = Lib::new(&f, false);
        let before = lib.bytes();
        let e = write(&lib.target, |e| e.add_artwork(EMPTY, &files())).unwrap_err();
        assert!(matches!(&e, Error::Parse { message, .. } if message.contains(column)), "{column}: {e}");
        assert_eq!(lib.bytes(), before, "{column}");
        assert!(!folder(&lib).exists(), "{column}");
    }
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

/// What's in a cover's folder: each file's name and bytes.
fn listed(dir: &Path) -> Vec<(String, Vec<u8>)> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut files: Vec<_> =
        entries.map(|e| e.unwrap().path()).map(|p| (p.display().to_string(), std::fs::read(&p).unwrap())).collect();
    files.sort();
    files
}

/// Whether a folder can be looked in: on Unix, a locked one can't (on Windows nothing's locked).
fn lock(path: &Path, locked: bool) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = if locked { 0o000 } else { 0o755 };
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode)).unwrap();
    }
    #[cfg(not(unix))]
    let _ = (path, locked);
}

/// rekordbox found running as the write starts, or only once the cover's files are written.
static STARTS_AFTER: AtomicUsize = AtomicUsize::new(usize::MAX);

fn rekordbox_starts() -> Option<Running> {
    let calls = STARTS_AFTER.fetch_sub(1, Ordering::SeqCst);
    Some(Running { rekordbox: calls == 0, agent: false })
}

/// Any cover, for a track with or without one, in any collection, over any share folder, with
/// rekordbox starting at any point: saved whole as rekordbox saves one, or refused with
/// `master.db` and the folder just as they were.
#[hegel::test(test_cases = 20)]
fn prop_a_cover_is_saved_whole_or_leaves_everything_as_it_was(tc: TestCase) {
    let bytes = || tc.draw(gs::binary().min_size(1).max_size(32));
    let files = ArtworkFiles { full: bytes(), medium: bytes(), small: bytes() };
    let track = tc.draw(gs::sampled_from(vec![EMPTY, TRACK]));
    let collection = tc.draw(gs::sampled_from(vec![
        "rekordbox's",
        "UUID",
        "contentFile table",
        "already lists",
        "no root",
        "ImagePath",
        "str_1",
    ]));
    let f = match collection {
        "contentFile table" => writable(),
        _ => coverless(),
    };
    match collection {
        "UUID" => f.exec("UPDATE djmdContent SET UUID = '../x' WHERE ID = '205356547'"),
        "already lists" => f.exec(&format!(
            "INSERT INTO contentFile (ID, ContentID, Path) VALUES ('uuid-205356547_{}', '1', 'x')",
            PATH.replace('/', "%2F")
        )),
        "no root" => f.exec("DELETE FROM agentRegistry WHERE registry_id = 'SyncAnalysisDataRootPath'"),
        "ImagePath" => f.exec("UPDATE djmdContent SET ImagePath = x'00' WHERE ID = '205356547'"),
        "str_1" => f.exec("UPDATE agentRegistry SET str_1 = x'00' WHERE registry_id = 'SyncAnalysisDataRootPath'"),
        _ => {}
    }
    let mut lib = Lib::new(&f, tc.draw(gs::booleans()));
    let dir = folder(&lib);

    // The folder as a write that stopped left it: some of the files, one perhaps someone else's,
    // or a folder that can't be looked in.
    let folders = if cfg!(unix) {
        vec!["none", "some", "another's", "locked", "locked inside"]
    } else {
        vec!["none", "some", "another's"]
    };
    let state = tc.draw(gs::sampled_from(folders));
    if state != "none" {
        std::fs::create_dir_all(&dir).unwrap();
        let named = [("artwork.jpg", &files.full), ("artwork_m.jpg", &files.medium), ("artwork_s.jpg", &files.small)];
        for (name, bytes) in tc.draw(gs::subsequences(named.to_vec())) {
            std::fs::write(dir.join(name), bytes).unwrap();
        }
        if state == "another's" {
            let name = tc.draw(gs::sampled_from(vec!["artwork.jpg", "artwork_m.jpg", "artwork_s.jpg"]));
            std::fs::write(dir.join(name), b"").unwrap();
        }
    }
    let locked = match state {
        "locked" => Some(dir.parent().unwrap().to_path_buf()),
        "locked inside" => Some(dir.clone()),
        _ => None,
    };
    let before = (lib.bytes(), listed(&dir));

    // How many looks rekordbox stays closed for: every one, none, or the first.
    let starts = tc.draw(gs::sampled_from(vec![usize::MAX, 0, 1]));
    STARTS_AFTER.store(starts, Ordering::SeqCst);
    lib.target.running = rekordbox_starts;
    locked.iter().for_each(|l| lock(l, true));
    let written = write(&lib.target, |e| e.add_artwork(track, &files));
    locked.iter().for_each(|l| lock(l, false));

    let refused = |e: &Error| match e {
        Error::Refused(Refusal::RekordboxRunning) => starts != usize::MAX,
        Error::Refused(Refusal::Odd(why)) => {
            ["UUID", "contentFile table", "already lists"].iter().any(|w| collection == *w && why.contains(w))
                || state == "another's" && why.contains("holding another cover")
        }
        Error::Io { source, .. } => locked.is_some() && source.kind() == std::io::ErrorKind::PermissionDenied,
        Error::Parse { message, .. } => ["ImagePath", "str_1"].contains(&collection) && message.contains(collection),
        _ => false,
    };
    match written {
        Err(e) => {
            assert!(refused(&e), "{collection}, {state}, rekordbox after {starts}: {e}");
            assert_eq!((lib.bytes(), listed(&dir)), before);
        }
        Ok(w) if track == TRACK => {
            assert_eq!((w.value, w.backup), (None, None));
            assert_eq!((lib.bytes(), listed(&dir)), before);
        }
        Ok(w) => {
            assert!(["rekordbox's", "no root"].contains(&collection) && starts == usize::MAX && locked.is_none());
            assert_eq!(w.value.as_deref(), Some(PATH));
            let read = |name: &str| std::fs::read(dir.join(name)).unwrap();
            assert_eq!(
                ArtworkFiles { full: read("artwork.jpg"), medium: read("artwork_m.jpg"), small: read("artwork_s.jpg") },
                files
            );
            let root = match collection {
                "no root" => {
                    lib.target.master_db.parent().unwrap().join("share").display().to_string().replace('\\', "/")
                }
                _ => "/Users/dj/Library/Pioneer/rekordbox/share".into(),
            };
            let row: (String, String, i64) = {
                let (_dir, conn) = lib.sql();
                conn.query_row("SELECT rb_local_path, Hash, Size FROM contentFile", [], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?))
                })
                .unwrap()
            };
            assert_eq!(row, (format!("{root}{PATH}"), share::md5_hex(&files.full), files.full.len() as i64));
        }
    }
}
