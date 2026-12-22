use std::path::PathBuf;
use std::time::SystemTime;

use super::*;

/// The mode the agent's last run names counts: what earlier runs said doesn't, and a log with no
/// run's start in it says nothing.
#[test]
fn the_mode_the_last_run_names_counts() {
    let log = b"[261125T022235.047-0600] I/main\n  rekordboxAgent/3.1.4 (darwin_arm64; 27.0.0)\n\
        [261125T022235.047-0600] I/sync mode: null => standalone\n\
        [261126T012209.793-0600] I/main\n  rekordboxAgent/3.1.4 (darwin_arm64; 27.0.0)\n\
        [261126T012213.828-0600] I/sync mode: standalone => cloud\n[261126T012213.900-0600] I/done\n";
    assert_eq!(last_run(log), Some(Some("cloud".into())));
    assert_eq!(last_run(b"  rekordboxAgent/3\nI/sync mode: standalone\n"), Some(Some("standalone".into())));
    let silent = [&log[..], b"[261127T000000.000-0600] I/main\n  rekordboxAgent/3.1.5\nI/done\n"].concat();
    assert_eq!(last_run(&silent), Some(None));
    assert_eq!(last_run(b"I/sync mode: null => standalone\n"), None);
}

/// A log that can't be read counts as sync being on.
#[test]
fn a_log_that_cant_be_read_counts_as_sync() {
    let dir = tempfile::tempdir().unwrap();
    let conn = Connection::open_in_memory().unwrap();
    let why = sync_on(&conn, Some(dir.path()), dir.path()).unwrap().unwrap();
    assert!(why.contains("can't be read"), "{why}");
}

/// A log whose end holds no run's start is read whole: the mode its last run says, further back,
/// counts.
#[test]
fn a_long_log_is_read_whole_when_its_end_says_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let master = dir.path().join("master.db");
    std::fs::write(&master, b"").unwrap();
    let path = dir.path().join("log.log");
    let mut log = b"  rekordboxAgent/3.1.4\n[261125T022235.047-0600] I/sync mode: null => standalone\n".to_vec();
    log.resize(log.len() + LOG_TAIL as usize + 1, b'\n');
    std::fs::write(&path, &log).unwrap();
    let conn = Connection::open_in_memory().unwrap();
    assert_eq!(sync_on(&conn, Some(&path), &master).unwrap(), None);
    std::fs::write(&path, vec![b'\n'; LOG_TAIL as usize + 1]).unwrap();
    let why = sync_on(&conn, Some(&path), &master).unwrap().unwrap();
    assert!(why.contains("doesn't say"), "{why}");
}

/// A log saying sync is off, but last written well before `master.db` (rekordbox ran since, its
/// agent not), can't tell: the refusal says so, and what makes the agent say, not that sync is on.
#[test]
fn a_log_older_than_the_collection_says_what_to_do() {
    let dir = tempfile::tempdir().unwrap();
    let master = dir.path().join("master.db");
    std::fs::write(&master, b"").unwrap();
    let path = dir.path().join("log.log");
    std::fs::write(&path, b"  rekordboxAgent/3.1.4\n[261125T022235.047-0600] I/sync mode: standalone => standalone\n")
        .unwrap();
    let conn = Connection::open_in_memory().unwrap();
    assert_eq!(sync_on(&conn, Some(&path), &master).unwrap(), None);
    let earlier = std::time::SystemTime::now() - LOG_LAG - Duration::from_secs(60);
    std::fs::File::options().write(true).open(&path).unwrap().set_modified(earlier).unwrap();
    let why = sync_on(&conn, Some(&path), &master).unwrap().unwrap();
    assert!(why.starts_with("can't tell whether Cloud Library Sync is off"), "{why}");
    assert!(why.contains("hasn't run since rekordbox last saved") && why.contains("Open rekordbox"), "{why}");
    assert!(!why.contains("log.log"), "no file paths: {why}");
}

/// A collection a write here left (with its note), an agent log `log_mins` old, and rekordbox's
/// last save before the write `saved_mins` ago.
fn written_here(log_mins: u64, saved_mins: u64) -> (tempfile::TempDir, PathBuf, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let master = dir.path().join("master.db");
    let log = dir.path().join("log.log");
    let ago = |mins: u64| SystemTime::now() - Duration::from_secs(mins * 60);
    let touch = |p: &Path, at| std::fs::File::options().write(true).open(p).unwrap().set_modified(at).unwrap();
    std::fs::write(&log, b"  rekordboxAgent/3.3.0\n[261125T022235.047-0600] I/sync mode: standalone => standalone\n")
        .unwrap();
    touch(&log, ago(log_mins));
    std::fs::write(&master, b"before").unwrap();
    touch(&master, ago(saved_mins));
    let before = Fingerprint::of(&master).unwrap();
    std::fs::write(&master, b"after").unwrap();
    own_write(&master, &before);
    (dir, master, log)
}

fn verdict(master: &Path, log: &Path) -> Option<String> {
    sync_on(&Connection::open_in_memory().unwrap(), Some(log), master).unwrap()
}

/// The note speaks only while master.db is what the write left: a note that can't be read, or
/// rekordbox rewriting the same bytes (its time moves), leaves master.db's own time counting.
#[test]
fn the_note_speaks_only_for_the_file_it_noted() {
    let (_dir, master, log) = written_here(60, 61);
    assert_eq!(verdict(&master, &log), None);
    let note = OwnWrite::path(&master);
    let kept = std::fs::read(&note).unwrap();
    for garbage in [&b""[..], b"12 nope", b"1 2 3 4\n"] {
        std::fs::write(&note, garbage).unwrap();
        assert!(verdict(&master, &log).is_some_and(|w| w.contains("hasn't run since")), "{garbage:?}");
    }
    std::fs::write(&note, kept).unwrap();
    assert_eq!(verdict(&master, &log), None);
    std::fs::write(&master, b"after").unwrap();
    // Set, since a coarse clock (NTFS) can leave a rewrite this quick at the noted time.
    let later = SystemTime::now() - Duration::from_secs(60);
    std::fs::File::options().write(true).open(&master).unwrap().set_modified(later).unwrap();
    assert!(verdict(&master, &log).is_some_and(|w| w.contains("hasn't run since")));
}

/// A write after which rekordbox's last save can't be told (here, no modified time before it)
/// leaves no note, and takes away the one an earlier write left: master.db's own time counts.
#[test]
fn a_write_that_cant_be_noted_takes_the_old_note_away() {
    let (_dir, master, log) = written_here(60, 61);
    assert_eq!(verdict(&master, &log), None);
    own_write(&master, &Fingerprint { modified: None, ..Fingerprint::of(&master).unwrap() });
    assert!(verdict(&master, &log).is_some_and(|w| w.contains("hasn't run since")));
}

/// A WAL holding rekordbox's changes is a save, though master.db hasn't changed since the note.
#[test]
fn a_wal_newer_than_the_log_is_a_save() {
    let (_dir, master, log) = written_here(60, 61);
    let wal = PathBuf::from(format!("{}-wal", master.display()));
    std::fs::write(&wal, b"").unwrap();
    assert_eq!(verdict(&master, &log), None, "an empty WAL is a clean close");
    std::fs::write(&wal, b"pages").unwrap();
    assert!(verdict(&master, &log).is_some_and(|w| w.contains("hasn't run since")));
}

/// A write before which the log was already old stays refused: the note carries rekordbox's time,
/// not the write's.
#[test]
fn the_note_carries_rekordboxs_time_not_the_writes() {
    let (_dir, master, log) = written_here(60, 30);
    assert!(verdict(&master, &log).is_some_and(|w| w.contains("hasn't run since")));
}
