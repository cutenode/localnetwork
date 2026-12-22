//! Putting a write's backups back: `master.db` and the analysis files as they were, over a backup
//! of their own, and refused while rekordbox runs.

use super::*;

/// A restore is a write here, not rekordbox saving: with the agent's log as new as rekordbox last
/// left the collection, a write after a restore goes through, and so does putting the restore's
/// own backup back.
#[test]
fn a_restore_doesnt_make_the_log_old() {
    let lib = Lib::new(&writable(), false);
    let ago = |mins: u64| std::time::SystemTime::now() - std::time::Duration::from_secs(mins * 60);
    let touch = |path: &Path, at| File::options().write(true).open(path).unwrap().set_modified(at).unwrap();
    touch(lib.target.agent_log.as_ref().unwrap(), ago(60));
    touch(&lib.target.master_db, ago(61));
    let written = write(&lib.target, |e| e.set_cues(TRACK, &[hot(0, 1)])).unwrap();
    let restored = restore(&lib.target, &written.backup.unwrap()).unwrap();
    write(&lib.target, |e| e.set_cues(TRACK, &[hot(0, 2)])).unwrap();
    restore(&lib.target, &restored.backup).unwrap();
}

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

/// A drawn run of writes (cues set, analysis files replaced), then any one write's backup put back,
/// maybe with a file it or a later write replaced gone since: master.db and every analysis file are
/// as they were before that write, and the restore's own backup puts them back as they were before
/// the restore.
#[hegel::test(test_cases = 8)]
fn prop_any_writes_backup_puts_the_collection_back_as_before_it(tc: TestCase) {
    let (lib, dir) = analysed_lib();
    let state = || (lib.bytes(), files_in(&dir));
    let mut writes = Vec::new();
    for i in 0..tc.draw(gs::integers::<u8>().min_value(1).max_value(3)) {
        let before = state();
        let ext = tc.draw(gs::sampled_from(vec!["DAT", "EXT"]));
        // Bytes of each write's own, so none leaves the file as it was.
        let bytes = [vec![b'w', i], tc.draw(gs::binary().max_size(16))].concat();
        let cue = tc.draw(gs::optional(gs::integers::<u32>().max_value(300_000)));
        let written = write(&lib.target, |e| {
            if let Some(ms) = cue {
                e.set_cues(TRACK, &[hot(0, ms)])?;
            }
            e.replace_analysis_file(TRACK, ext, &bytes)
        })
        .unwrap();
        writes.push((before, dir.join(format!("ANLZ0000.{ext}")), written.backup.unwrap()));
    }
    let k = tc.draw(gs::integers::<usize>().max_value(writes.len() - 1));
    let mut replaced: Vec<PathBuf> = writes[k..].iter().map(|(_, file, _)| file.clone()).collect();
    replaced.sort();
    replaced.dedup();
    let gone = tc.draw(gs::optional(gs::sampled_from(replaced.clone())));
    if let Some(file) = &gone {
        std::fs::remove_file(file).unwrap();
    }
    let now = state();

    let restored = restore(&lib.target, &writes[k].2).unwrap();
    assert_eq!(state(), writes[k].0, "as before write {k}");
    assert_eq!(restored.files, replaced);
    restore(&lib.target, &restored.backup).unwrap();
    match gone {
        // A file that wasn't there has no copy to put back, so the one restored stays.
        Some(_) => assert_eq!(lib.bytes(), now.0, "master.db as before the restore"),
        None => assert_eq!(state(), now, "as before the restore"),
    }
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
