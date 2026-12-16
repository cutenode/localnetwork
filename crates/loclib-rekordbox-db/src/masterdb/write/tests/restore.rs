//! Putting a write's backups back: `master.db` and the analysis files as they were, over a backup
//! of their own, and refused while rekordbox runs.

use super::*;

/// A write of cues and an analysis file, then its backups put back: the collection and the file
/// are byte for byte as before, and the restore's own backup puts the write back again.
#[test]
fn a_write_is_put_back_byte_for_byte() {
    let (lib, dir) = analysed_lib();
    let (before, files, cues) = (lib.bytes(), files_in(&dir), lib.cues(84935471));
    let written = write(&lib.target, |e| {
        e.set_cues(TRACK, &[hot(0, 1)])?;
        e.replace_analysis_file(TRACK, "EXT", b"new ext")
    })
    .unwrap();
    let (after, files_after) = (lib.bytes(), files_in(&dir));
    let backup = written.backup.unwrap();

    let restored = restore(&lib.target, &backup).unwrap();
    assert_eq!((lib.bytes(), files_in(&dir)), (before, files), "as before the write");
    assert_eq!(restored.files, [dir.join("ANLZ0000.EXT")]);
    assert_eq!(lib.cues(84935471), cues);

    restore(&lib.target, &restored.backup).unwrap();
    assert_eq!((lib.bytes(), files_in(&dir)), (after, files_after), "the write again");
}

/// While rekordbox runs, or Cloud Library Sync might be on, nothing is put back and no backup is
/// taken.
#[test]
fn it_is_refused_while_rekordbox_runs_or_sync_may_be_on() {
    fn running() -> Option<Running> {
        Some(Running { rekordbox: true, agent: false })
    }
    let (mut lib, dir) = analysed_lib();
    let backup = write(&lib.target, |e| e.replace_analysis_file(TRACK, "EXT", b"new ext")).unwrap().backup.unwrap();
    let (now, files) = (lib.bytes(), files_in(&dir));
    let backups = std::fs::read_dir(&lib.target.backups).unwrap().count();
    lib.target.running = running;
    let e = restore(&lib.target, &backup).unwrap_err();
    assert!(matches!(e, Error::Refused(Refusal::RekordboxRunning)), "{e}");
    lib.target.running = closed;
    lib.target.agent_log = None;
    let e = restore(&lib.target, &backup).unwrap_err();
    assert!(matches!(e, Error::Refused(Refusal::CloudSync(_))), "{e}");
    assert_eq!((lib.bytes(), files_in(&dir)), (now, files));
    assert_eq!(std::fs::read_dir(&lib.target.backups).unwrap().count(), backups);
}

/// A write whose analysis files couldn't all be put in, taken back: what it left beside them and
/// the list of them go, as the collection put back doesn't list them.
#[test]
fn a_partly_written_write_is_taken_back_whole() {
    let (lib, dir) = analysed_lib();
    let (before, files) = (lib.bytes(), files_in(&dir));
    share::FAIL_RENAMES.set(true);
    let e = write(&lib.target, |e| e.replace_analysis_file(TRACK, "EXT", b"new ext")).unwrap_err();
    share::FAIL_RENAMES.set(false);
    let Error::PartlyWritten { backup, .. } = e else { panic!("{e}") };
    assert!(beside(&lib.target.master_db, "locallibrary-pending").is_file());

    restore(&lib.target, &backup).unwrap();
    assert_eq!((lib.bytes(), files_in(&dir)), (before, files));
    assert!(!beside(&lib.target.master_db, "locallibrary-pending").exists());
}

/// An analysis file the write replaced and that's gone since comes back too.
#[test]
fn a_file_gone_since_comes_back() {
    let (lib, dir) = analysed_lib();
    let files = files_in(&dir);
    let backup = write(&lib.target, |e| e.replace_analysis_file(TRACK, "EXT", b"new ext")).unwrap().backup.unwrap();
    std::fs::remove_file(dir.join("ANLZ0000.EXT")).unwrap();
    restore(&lib.target, &backup).unwrap();
    assert_eq!(files_in(&dir), files);
}

/// rekordbox starting as the backup goes in: it's put back, and the restore says rekordbox may have
/// the collection open, naming the backup taken first.
#[test]
fn rekordbox_starting_during_a_restore_is_told() {
    static SEEN: AtomicUsize = AtomicUsize::new(0);
    fn starts_after_two_looks() -> Option<Running> {
        Some(Running { rekordbox: SEEN.fetch_add(1, Ordering::SeqCst) > 1, agent: false })
    }
    let (mut lib, _dir) = analysed_lib();
    let before = lib.bytes();
    let backup = write(&lib.target, |e| e.replace_analysis_file(TRACK, "EXT", b"new ext")).unwrap().backup.unwrap();
    lib.target.running = starts_after_two_looks;
    let e = restore(&lib.target, &backup).unwrap_err();
    let Error::OpenedDuringSwap(taken) = &e else { panic!("{e}") };
    assert!(taken.is_file() && *taken != backup, "{e}");
    assert_eq!(lib.bytes(), before);
}
