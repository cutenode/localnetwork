//! Hegel properties for writes of master.db: a track's columns and cues set, and their lists
//! repaired, each put back by what it answered, and whether Cloud Library Sync is on.

use super::*;

/// The live tracks of [`writable`]: one with cues, one without, one more.
const TRACKS: [&str; 3] = [TRACK, EMPTY, "4"];

/// Up to four cues a write takes: hot cues of different letters, memory cues, loops.
#[hegel::test_helper]
fn draw_cues(tc: &TestCase) -> Vec<CueEntry> {
    let mut letters: Vec<u8> = (0..=LAST).collect();
    let mut cues = Vec::new();
    for _ in 0..tc.draw(gs::integers::<usize>().max_value(4)) {
        let start_ms = tc.draw(gs::integers::<u32>().max_value(600_000));
        let hot_cue = tc
            .draw(gs::booleans())
            .then(|| letters.remove(tc.draw(gs::integers::<usize>().max_value(letters.len() - 1))));
        let end_ms =
            tc.draw(gs::booleans()).then(|| start_ms + tc.draw(gs::integers::<u32>().min_value(1).max_value(9999)));
        let color = hot_cue.and_then(|_| tc.draw(gs::optional(gs::integers::<u8>().min_value(1).max_value(62))));
        let comment = tc.draw(gs::sampled_from(vec!["", "drop", "ü \"q\""])).to_string();
        let active_loop = end_ms.is_some() && tc.draw(gs::booleans());
        cues.push(CueEntry { hot_cue, start_ms, end_ms, comment, color, active_loop });
    }
    cues
}

/// `cues` in an order that doesn't depend on how they were given or stored, less whether each
/// loop is active, which isn't read from master.db yet.
fn sorted(cues: &[CueEntry]) -> Vec<String> {
    let mut out: Vec<String> =
        cues.iter().map(|c| format!("{:?}", CueEntry { active_loop: false, ..c.clone() })).collect();
    out.sort();
    out
}

/// A drawn run of edits to tracks' BPM and key, some refused (a negative BPM, a key there isn't,
/// a column that can't be set, one given twice, a track there isn't). A refused one leaves
/// master.db as it was, byte for byte; a made one reads back with one stamp more. Putting back
/// what each replaced, newest first, leaves every track as it started.
#[hegel::test(test_cases = 10)]
fn prop_track_edits_put_back_newest_first_leave_the_tracks_as_they_were(tc: TestCase) {
    let f = writable();
    f.exec("INSERT INTO djmdKey (ID, ScaleName) VALUES ('2', 'Bm'), ('3', 'C')");
    let lib = Lib::new(&f, tc.draw(gs::booleans()));
    let row = |t: &str| {
        lib.query::<String>(&format!(
            "SELECT IFNULL(BPM, '-') || ' ' || IFNULL(KeyID, '-') FROM djmdContent WHERE ID = '{t}'"
        ))
    };
    let start: Vec<String> = TRACKS.iter().map(|t| row(t)).collect();
    let mut made = Vec::new();
    for _ in 0..tc.draw(gs::integers::<usize>().min_value(1).max_value(4)) {
        let track = tc.draw(gs::sampled_from(vec![TRACK, EMPTY, "4", "999"]));
        let bpm = tc.draw(gs::optional(gs::integers::<i64>().min_value(-3).max_value(30_000)));
        let key = tc.draw(gs::optional(gs::sampled_from(vec!["1", "2", "3", "9"])));
        let other = tc.draw(gs::optional(gs::sampled_from(vec!["bpm", "Title", "ID", "rb_local_usn"])));
        let mut values = Vec::new();
        values.extend(bpm.map(|b| ("BPM", Value::Integer(b))));
        values.extend(key.map(|k| ("KeyID", Value::Text(k.into()))));
        values.extend(other.map(|o| (o, Value::Integer(1))));
        let refused = track == "999"
            || bpm.is_some_and(|b| b < 0)
            || key == Some("9")
            || other.is_some_and(|o| o != "bpm" || bpm.is_some());
        let before = lib.bytes();
        let written = write(&lib.target, |e| e.update_track(track, &values));
        if refused {
            let e = written.unwrap_err();
            assert!(matches!(e, Error::Invalid(_) | Error::NotFound(_)), "{values:?} on {track}: {e}");
            assert_eq!(lib.bytes(), before, "{values:?} on {track}");
            continue;
        }
        let written = written.unwrap();
        assert_eq!(written.count.1, written.count.0 + 1);
        let (bpm, key) = (bpm.or(other.map(|_| 1)), key);
        let now = row(track);
        let (now_bpm, now_key) = now.split_once(' ').unwrap();
        if let Some(b) = bpm {
            assert_eq!(now_bpm, b.to_string(), "{values:?}");
        }
        if let Some(k) = key {
            assert_eq!(now_key, k, "{values:?}");
        }
        made.push(written.value);
    }
    for before in made.iter().rev() {
        write(&lib.target, |e| e.restore_track(before)).unwrap();
    }
    assert_eq!(TRACKS.iter().map(|t| row(t)).collect::<Vec<_>>(), start);
}

/// A drawn run of cue lists set on tracks, some refused (a hot cue past P or given twice, a loop
/// that ends where it starts, a colour that isn't a palette code, a memory cue with one): a
/// refused one changes nothing, a made one reads back inside the write as it was given, and as
/// many rows. Putting back what each replaced, newest first, leaves every track's cues as they
/// were, with lists that agree with them.
#[hegel::test(test_cases = 20)]
fn prop_cue_writes_put_back_newest_first_leave_the_cues_as_they_were(tc: TestCase) {
    let lib = Lib::new(&writable(), tc.draw(gs::booleans()));
    let start: Vec<Vec<Cue>> = TRACKS.iter().map(|t| lib.cues(t.parse().unwrap())).collect();
    let mut made = Vec::new();
    for _ in 0..tc.draw(gs::integers::<usize>().min_value(1).max_value(3)) {
        let track = tc.draw(gs::sampled_from(TRACKS.to_vec()));
        let mut cues = draw_cues(&tc);
        let wrong = tc.draw(gs::integers::<u8>().max_value(5));
        let at = CueEntry { start_ms: 7, ..Default::default() };
        match wrong {
            1 => cues.push(CueEntry { hot_cue: Some(LAST + 1), ..at }),
            2 => cues.extend([CueEntry { hot_cue: Some(LAST), ..at.clone() }, CueEntry { hot_cue: Some(LAST), ..at }]),
            3 => cues.push(CueEntry { end_ms: Some(7), ..at }),
            4 => cues.push(CueEntry { hot_cue: Some(LAST), color: Some(tc.draw(gs::sampled_from(vec![0, 63]))), ..at }),
            5 => cues.push(CueEntry { color: Some(1), ..at }),
            _ => {}
        }
        let before = lib.bytes();
        let written = write(&lib.target, |e| {
            let replaced = e.set_cues(track, &cues)?;
            assert_eq!(sorted(&e.cue_entries(track)?), sorted(&cues));
            Ok(replaced)
        });
        if wrong > 0 {
            let e = written.unwrap_err();
            assert!(matches!(e, Error::Invalid(_)), "{cues:?}: {e}");
            assert_eq!(lib.bytes(), before, "{cues:?}");
            continue;
        }
        made.push(written.unwrap().value);
        let [now] = &cue_rows_at(&lib.target.master_db, DEFAULT_KEY, &[track]).unwrap()[..] else { panic!() };
        assert_eq!(now.rows.len(), cues.len());
    }
    for before in made.iter().rev() {
        write(&lib.target, |e| e.restore_cues(before)).unwrap();
    }
    let cues: Vec<Vec<Cue>> = TRACKS.iter().map(|t| lib.cues(t.parse().unwrap())).collect();
    assert_eq!(cues, start);
    assert_eq!(cue_list_mismatches(&lib.target.master_db, DEFAULT_KEY, false).unwrap(), Vec::<String>::new());
}

/// Tracks' lists broken in drawn ways (another list, another count, no list at all) are the ones
/// found to disagree, and a repair makes every list the one its rows make. Putting back what the
/// repair replaced breaks the same lists again, as they were.
#[hegel::test(test_cases = 10)]
fn prop_repaired_lists_agree_and_put_back_disagree_as_they_did(tc: TestCase) {
    let lib = Lib::new(&writable(), tc.draw(gs::booleans()));
    let cues: Vec<Vec<CueEntry>> = TRACKS.iter().map(|_| draw_cues(&tc)).collect();
    write(&lib.target, |e| TRACKS.iter().zip(&cues).try_for_each(|(t, c)| e.set_cues(t, c).map(drop))).unwrap();
    let breaks: Vec<u8> = TRACKS.iter().map(|_| tc.draw(gs::integers::<u8>().max_value(3))).collect();
    let mut broken: Vec<&str> = TRACKS
        .iter()
        .zip(&breaks)
        .zip(&cues)
        .filter(|((_, b), c)| matches!(b, 1 | 2) || (**b == 3 && !c.is_empty()))
        .map(|((t, _), _)| *t)
        .collect();
    broken.sort();
    let repaired = write(&lib.target, |e| {
        for (t, b) in TRACKS.iter().zip(&breaks) {
            let set = match b {
                1 => "UPDATE contentCue SET Cues = '[{\"ID\":\"x\"}]'",
                2 => "UPDATE contentCue SET rb_cue_count = rb_cue_count + 1",
                3 => "DELETE FROM contentCue",
                _ => continue,
            };
            e.conn().execute(&format!("{set} WHERE ContentID = ?1"), [t]).unwrap();
        }
        let mut found = e.cue_list_mismatches(true)?;
        found.sort();
        assert_eq!(found, broken);
        let replaced = e.repair_cue_lists(true)?;
        assert_eq!(e.cue_list_mismatches(true)?, Vec::<String>::new());
        for t in TRACKS {
            let sql = "SELECT Cues FROM contentCue WHERE ContentID = ?1";
            let list: Option<String> = e.conn().query_row(sql, [t], |r| r.get(0)).optional().unwrap();
            if let Some(list) = list {
                assert_eq!(list, e.cue_list_of(t)?);
            }
        }
        Ok(replaced)
    })
    .unwrap();
    assert_eq!(repaired.value.len(), broken.len());
    write(&lib.target, |e| repaired.value.iter().try_for_each(|b| e.restore_cue_list(b).map(drop))).unwrap();
    let mut again = cue_list_mismatches(&lib.target.master_db, DEFAULT_KEY, true).unwrap();
    again.sort();
    assert_eq!(again, broken);
}

/// Whatever in the collection hints at Cloud Library Sync, and whatever the agent's log says (or
/// doesn't, or can't), a write is let through only when nothing in the collection does and the
/// agent's last run, logged since the collection was saved, says it's standalone. A refusal says
/// whether sync is on or that it can't tell, and the end of a long log is read before the whole.
#[hegel::test(test_cases = 100)]
fn prop_sync_is_off_only_when_everything_says_so(tc: TestCase) {
    // Each with whether it's a sign of sync: what rekordbox writes without sync too isn't.
    let marks = [
        ("", false),
        ("UPDATE djmdCue SET usn = 5 WHERE ID = 'c1'", true),
        ("UPDATE djmdPlaylist SET rb_local_synced = 1 WHERE ID = '10'", true),
        ("INSERT INTO cloudAgentRegistry (ID, text_1) VALUES ('djmdPlaylist', '[]')", true),
        ("INSERT INTO agentRegistry (registry_id, int_1) VALUES ('lastUpdateCount', 7)", true),
        ("INSERT INTO agentRegistry (registry_id, str_1) VALUES ('lastSyncTime', '2026-11-01')", true),
        ("INSERT INTO agentRegistry (registry_id) VALUES ('lastSyncTime')", false),
        ("INSERT INTO cloudAgentRegistry (ID, text_1) VALUES ('djmdSongTagList', '[]')", false),
    ];
    // Half the collections hint at nothing, so the log decides often enough.
    let mark = if tc.draw(gs::booleans()) { 0 } else { tc.draw(gs::integers::<usize>().max_value(marks.len() - 1)) };
    let (sql, marked) = marks[mark];
    let f = writable();
    f.exec(sql);
    let lib = Lib::new(&f, tc.draw(gs::booleans()));
    let run =
        |mode: &str| format!("[261126T012213.000-0600] I/main\n  rekordboxAgent/3.1.4\nI/sync mode: null => {mode}\n");
    let earlier = tc.draw(gs::sampled_from(vec!["", "standalone", "cloud"]));
    let last = tc.draw(gs::sampled_from(vec!["standalone", "cloud", "none", "no run"]));
    let mut log = if earlier.is_empty() { String::new() } else { run(earlier) };
    log += &match last {
        "none" => "  rekordboxAgent/3.1.5\nI/started\n".to_string(),
        "no run" => String::new(),
        mode => run(mode),
    };
    let long = tc.draw(gs::integers::<u8>().max_value(2)) == 0;
    if long {
        log += &"\n".repeat(4 << 20);
    }
    let stale = tc.draw(gs::integers::<u8>().max_value(2)) == 0;
    let at = tc.draw(gs::sampled_from(vec!["here", "here", "here", "missing", "gone"]));
    let (missing, gone) = (at == "missing", at == "gone");
    let path = lib.dir.path().join("log.log");
    std::fs::write(&path, &log).unwrap();
    if stale {
        let then = std::time::SystemTime::now() - std::time::Duration::from_secs(3600);
        File::options().write(true).open(&path).unwrap().set_modified(then).unwrap();
    }
    let given = if missing {
        None
    } else if gone {
        Some(lib.dir.path().join("elsewhere.log"))
    } else {
        Some(path)
    };
    let said = match last {
        "no run" if earlier.is_empty() => None,
        "no run" => Some(earlier),
        "none" => None,
        mode => Some(mode),
    };
    let off = !marked && !missing && !gone && !stale && said == Some("standalone");
    let why = sync_on_at(&lib.target.master_db, DEFAULT_KEY, given.as_deref()).unwrap();
    assert_eq!(why.is_none(), off, "{why:?}");
    let on = marked || (!missing && !gone && !stale && said.is_some_and(|m| m != "standalone"));
    if let Some(why) = why {
        let says_on = why.starts_with("Cloud Library Sync is on");
        assert_eq!(says_on, on, "{why}");
        assert_eq!(why.starts_with("can't tell whether Cloud Library Sync is off"), !on, "{why}");
    }
}

/// What refuses a write of drawn cues: something about the collection before it's read (rekordbox
/// or its agent running, or no telling which, a version not checked, unsaved changes beside it,
/// another name for it, another write under way), its tables laid out otherwise, or something the
/// edit itself did that rekordbox wouldn't (a trigger, a row pointing nowhere, a stamp past the
/// count, a track gone, cues pointing at another track, a list that disagrees with its rows). Each
/// leaves master.db as it was, byte for byte, and nothing of the write behind; a write made keeps
/// a backup of master.db as it was. Each case tries every way, so every run reaches each.
#[hegel::test(test_cases = 4)]
fn prop_a_refused_write_leaves_master_db_as_it_was(tc: TestCase) {
    for kind in 0..=19 {
        refused_write(&tc, kind);
    }
}

/// One case of [`prop_a_refused_write_leaves_master_db_as_it_was`]: a write refused in way `kind`,
/// or made (16).
#[hegel::test_helper]
fn refused_write(tc: &TestCase, kind: u8) {
    let f = writable();
    match kind {
        6 => f.exec("ALTER TABLE djmdCue ADD COLUMN Extra TEXT"),
        7 => f.exec("ALTER TABLE djmdContent DROP COLUMN CueUpdated"),
        8 => f.exec("CREATE VIEW tracks AS SELECT ID FROM djmdContent"),
        _ => {}
    }
    let mut lib = Lib::new(&f, tc.draw(gs::booleans()));
    let master = lib.target.master_db.clone();
    let mine = master.with_file_name("other name.db");
    let mut lock = None;
    match kind {
        0 => lib.target.version = || None,
        1 => lib.target.version = || Some("7.3.0".into()),
        2..=4 => wal(&lib, ["-wal", "-shm", "-journal"][usize::from(kind - 2)], b"x"),
        5 => {
            let file = File::create(beside(&master, "locallibrary-lock")).unwrap();
            file.try_lock().unwrap();
            lock = Some(file);
        }
        // Another name, where a filesystem has them.
        9 if cfg!(unix) => std::fs::hard_link(&master, &mine).unwrap(),
        17 => lib.target.running = || Some(Running { rekordbox: true, agent: true }),
        18 => lib.target.running = || Some(Running { rekordbox: false, agent: true }),
        19 => lib.target.running = || None,
        _ => {}
    }
    let track = tc.draw(gs::sampled_from(TRACKS.to_vec()));
    let cues = draw_cues(tc);
    let before = lib.bytes();
    let e = write(&lib.target, |e| {
        e.set_cues(track, &cues)?;
        let made = match kind {
            10 => "CREATE TRIGGER t AFTER INSERT ON djmdKey BEGIN SELECT 1; END;".into(),
            11 => "CREATE TABLE djmdSongHotCueBanklist (ID TEXT, CueID TEXT); \
                   INSERT INTO djmdSongHotCueBanklist VALUES ('b', 'no such cue');"
                .into(),
            12 => "UPDATE djmdPlaylist SET rb_local_usn = 99999999 WHERE ID = '10';".into(),
            13 => format!("DELETE FROM djmdContent WHERE ID = '{track}';"),
            14 => format!("UPDATE contentCue SET ID = 'elsewhere' WHERE ContentID = '{track}';"),
            15 => format!("UPDATE contentCue SET Cues = '[]x' WHERE ContentID = '{track}';"),
            _ => String::new(),
        };
        e.conn().execute_batch(&made).unwrap();
        Ok(())
    });
    drop(lock);
    let written = kind == 16 || (kind == 9 && !cfg!(unix));
    if written {
        let backup = e.unwrap().backup.unwrap();
        assert_eq!(std::fs::read(backup).unwrap(), before);
        return;
    }
    let e = e.unwrap_err();
    let refused = match kind {
        2..=4 => matches!(&e, Error::Refused(Refusal::Unsaved(_))),
        5 => matches!(&e, Error::Refused(Refusal::Busy)),
        17 => matches!(&e, Error::Refused(Refusal::RekordboxRunning)),
        18 => matches!(&e, Error::Refused(Refusal::AgentRunning)),
        10..=15 => matches!(&e, Error::Refused(Refusal::Odd(why)) if why.starts_with("the edited copy ")),
        _ => matches!(&e, Error::Refused(Refusal::Odd(_))),
    };
    assert!(refused, "{kind}: {e}");
    assert_eq!(lib.bytes(), before, "{kind}");
    let left: Vec<String> =
        lib.leftovers(false).into_iter().filter(|p| !p.contains("master.db-") && !p.contains("other name")).collect();
    assert_eq!(left, Vec::<String>::new(), "{kind}");
}
