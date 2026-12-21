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
