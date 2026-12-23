//! Taking a write of the collection back whole (`collection_write::restore`).

use super::*;
use crate::error::Reason;

/// A write taken back: the plan says what it takes back and warns first, a plan alone changes
/// nothing, and once applied `master.db` is byte for byte as before the write, the write is no
/// longer undo's, and the backup taken first puts it back again.
#[test]
fn a_write_is_taken_back_whole_and_can_be_put_back() {
    let lib = Lib::new(&writable());
    let (before, cues) = (std::fs::read(&lib.db).unwrap(), lib.cues());
    lib.set(2, 3000);
    let after = std::fs::read(&lib.db).unwrap();

    let plan = api::collection_restore_plan(&lib.vault, &lib.reference(), None).unwrap();
    assert_eq!(plan.writes, ["set hot cue C on 1 track(s)"]);
    assert!(plan.warnings[0].contains("its change counter goes back"), "{:?}", plan.warnings);
    assert_eq!(std::fs::read(&lib.db).unwrap(), after, "a plan changes nothing");

    let report = plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap();
    assert_eq!(std::fs::read(&lib.db).unwrap(), before);
    assert_eq!(lib.cues(), cues);
    assert!(api::collection_undo_plan(&lib.vault, &lib.reference()).unwrap().noop, "nothing left to undo");

    let redo = api::collection_restore_plan(&lib.vault, &lib.reference(), Some(&report.redo)).unwrap();
    assert!(redo.writes.is_empty(), "{:?}", redo.writes);
    redo.apply(Some(&lib.vault), &Ctx::silent()).unwrap();
    assert_eq!(std::fs::read(&lib.db).unwrap(), after);
}

/// A drawn run of writes (cues set, beat grids moved), then any one taken back whole by its
/// backup's id (the latest's with none given): the plan takes back that write and each made after
/// it, and once applied `master.db` and the track's analysis files are byte for byte as before that
/// write, only the writes before it are left to undo, and the backup taken first puts the
/// collection back as it was.
#[hegel::test(test_cases = 6)]
fn prop_any_write_taken_back_whole_leaves_the_collection_as_before_it(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let a = super::analysis::Analysed::new("");
    let lib = &a.lib;
    let state = || {
        let file = |ext: &str| std::fs::read(a.share.join(format!("ANLZ0000.{ext}"))).unwrap();
        (std::fs::read(&lib.db).unwrap(), file("DAT"), file("EXT"))
    };
    let mut before = Vec::new();
    for i in 0..tc.draw(gs::integers::<u32>().min_value(1).max_value(3)) {
        before.push(state());
        if tc.draw(gs::booleans()) {
            let ms = tc.draw(gs::integers::<i32>().min_value(1).max_value(40));
            a.plan(crate::anlz::shifted_grid(&a.grid(), ms)).apply(Some(&lib.vault), &Ctx::silent()).unwrap();
        } else {
            // Each cue at a time of its own, so none is a no-op, inside the track's 5:20.
            let ms = 100_000 * i + tc.draw(gs::integers::<u32>().min_value(1).max_value(99_999));
            lib.set(tc.draw(gs::integers::<u8>().max_value(7)), ms);
        }
    }
    let now = state();
    let oldest_first: Vec<String> = crate::collection_write::restore::backups(&lib.vault, &canonical(&lib.db))
        .into_iter()
        .rev()
        .map(|b| b.0)
        .collect();
    assert_eq!(oldest_first.len(), before.len(), "a backup a write");
    let k = tc.draw(gs::integers::<usize>().max_value(before.len() - 1));
    let id = oldest_first[k].as_str();
    let given = (k + 1 < before.len() || tc.draw(gs::booleans())).then_some(id);
    // An id no backup has is refused, and so is a prefix of more than one.
    let none = api::collection_restore_plan(&lib.vault, &lib.reference(), Some("x")).unwrap_err();
    assert!(matches!(none, crate::Error::NotFound(_)), "{none}");
    let shared = api::collection_restore_plan(&lib.vault, &lib.reference(), Some(&id[..1]));
    match before.len() {
        1 => assert_eq!(shared.unwrap().plan.id, id),
        n => assert!(shared.unwrap_err().to_string().contains(&format!("{n} backups start with")), "{n}"),
    }
    assert_eq!(state(), now, "a refused plan changes nothing");

    let plan = api::collection_restore_plan(&lib.vault, &lib.reference(), given).unwrap();
    assert_eq!((plan.plan.id.as_str(), plan.writes.len()), (id, before.len() - k), "{given:?}");
    let report = plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap();
    assert_eq!(state(), before[k], "as before write {k}");
    assert_eq!(api::collection_undo_plan(&lib.vault, &lib.reference()).unwrap().noop, k == 0, "taking back {k}");

    let redo = api::collection_restore_plan(&lib.vault, &lib.reference(), Some(&report.redo)).unwrap();
    assert!(redo.writes.is_empty(), "{:?}", redo.writes);
    redo.apply(Some(&lib.vault), &Ctx::silent()).unwrap();
    assert_eq!(state(), now, "as before the restore");
}

/// While rekordbox runs nothing is put back.
#[test]
fn it_is_refused_while_rekordbox_runs() {
    let lib = Lib::new(&writable());
    lib.set(2, 3000);
    let now = std::fs::read(&lib.db).unwrap();
    let plan = api::collection_restore_plan(&lib.vault, &lib.reference(), None).unwrap();
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    let e = plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap_err();
    assert!(e.to_string().contains("rekordbox is open"), "{e}");
    assert_eq!(std::fs::read(&lib.db).unwrap(), now);
}

/// A backup goes by a unique prefix of its id; one two share is refused, naming both, and one no
/// backup has isn't found.
#[test]
fn a_backup_goes_by_a_unique_prefix_of_its_id() {
    let lib = Lib::new(&writable());
    lib.set(2, 3000);
    lib.set(3, 4000);
    let r = lib.reference();
    let all = crate::collection_write::restore::backups(&lib.vault, &canonical(&lib.db));
    let ids = [all[0].0.clone(), all[1].0.clone()];
    let n = ids[0].chars().zip(ids[1].chars()).take_while(|(a, b)| a == b).count();
    let e = api::collection_restore_plan(&lib.vault, &r, Some(&ids[0][..n])).unwrap_err();
    assert_eq!(e.reason(), Some(Reason::ChooseChange), "{e}");
    assert!(e.to_string().contains(&ids[0]) && e.to_string().contains(&ids[1]), "{e}");
    let older = api::collection_restore_plan(&lib.vault, &r, Some(&ids[1][..=n])).unwrap();
    assert_eq!((older.plan.id.as_str(), older.writes.len()), (ids[1].as_str(), 2));
    let e = api::collection_restore_plan(&lib.vault, &r, Some("1999")).unwrap_err();
    assert!(e.to_string().contains("backup 1999 of rekordbox's collection"), "{e}");
}

/// A write that went wrong names the command that takes it back, not the backup folders.
#[test]
fn a_write_that_went_wrong_names_the_command() {
    use loclib_rekordbox_db::Error as E;
    let backup = PathBuf::from("/vault/collection/backups/x/master.2026-12-16T133109.772Z.db");
    let command = "locallibrary collection restore 2026-12-16T133109.772Z";
    let partly = E::PartlyWritten {
        backup: backup.clone(),
        share_backup: PathBuf::from("/elsewhere"),
        pending: vec![PathBuf::from("/a")],
        count: (1, 2),
        source: std::io::Error::other("busy"),
    };
    for e in [partly, E::OpenedDuringSwap(backup)] {
        let said = Error::from(e).to_string();
        assert!(said.contains(command) && !said.contains("/elsewhere"), "{said}");
    }
}
