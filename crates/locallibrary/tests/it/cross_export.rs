//! A write that makes a drive of one export a drive of another (a sync from another export's
//! drive, a push of another export, `provision` over the drive's library) takes an undo copy
//! first and says what the drive loses. Undoing it puts back that drive alone, in its old export.

use std::path::{Path, PathBuf};

use crate::clones::{Home, home};
use crate::common::{self, path};

use locallibrary::api;
use locallibrary::device::{Device, dunce_canonicalize};
use locallibrary::edit::Edit;
use locallibrary::progress::Ctx;
use uuid::Uuid;

/// Other, beside Home's drives: the only drive of export Away, with a playlist of its own made
/// since Away's snapshot.
fn away(h: &Home) -> PathBuf {
    let other = common::demo_drive(h.main.parent().unwrap(), "Other");
    common::adopt(Some(&h.vault), &other, "Other");
    let pull =
        api::PullRequest { drive: path(&other), export: Some("Away".into()), new_export: true, ..Default::default() };
    api::pull(&h.vault, &pull, &Ctx::silent()).unwrap();
    common::apply(&other, &[Edit::CreatePlaylist { path: "Afterhours".into(), folder: false }]);
    dunce_canonicalize(&other)
}

fn lists(root: &Path) -> Vec<String> {
    Device::open(root).unwrap().library().unwrap().list_paths()
}

fn export_of(root: &Path) -> Option<Uuid> {
    Device::open(root).unwrap().state().and_then(|s| s.export_id)
}

fn undo_plan(root: &Path, id: Option<&str>) -> locallibrary::op::Planned<api::UndoPlan, bool> {
    let req = api::UndoRequest { drive: Some(path(root)), undo_copy: id.map(str::to_string), force: true };
    api::undo_plan(&req).unwrap()
}

/// What Away's latest snapshot is, by short id.
fn away_snapshot(h: &Home) -> String {
    h.vault.find_export("Away").unwrap().unwrap().head.unwrap().short()
}

/// The undo after a sync from another export's drive put back an older library and copied it
/// onto every drive of the export the drive had joined (club-dj-cli-2b, LOC-1753).
#[test]
fn undoing_a_sync_from_another_export_puts_back_that_drive_alone() {
    let h = home();
    let ctx = Ctx::silent();
    let other = away(&h);
    let (away_id, home_id) = (export_of(&other), export_of(&h.main));
    let mut req = common::sync_pair(&h.main, &other);
    req.direction = api::Direction::LeftToRight;
    let plan = api::sync_plan(&req, &ctx).unwrap();
    let replaces = plan.replaces.clone().expect("Other leaves Away");
    assert_eq!(replaces.loses, ["Afterhours"]);
    let undo = locallibrary::command_line::locallibrary(&["undo", "Other"]);
    let said = format!(
        "Other holds Away, its only drive. It will lose Afterhours and become a copy of Home. `{undo}` takes it \
         back, and the vault keeps Away (snapshot {}).",
        away_snapshot(&h)
    );
    assert_eq!(replaces.warning(), said);
    assert!(plan.warnings.contains(&said), "{:?}", plan.warnings);
    assert!(plan.destructive);
    let report = plan.apply(Some(&h.vault), &ctx).unwrap().report.unwrap();
    assert_eq!(export_of(&other), home_id);
    assert_eq!(replaces.left_without().as_deref(), Some("Away now has no drive."));

    // The sync took an undo copy first, and putting it back leaves Home's drives as they are.
    let plan = undo_plan(&other, None);
    assert_eq!(Some(&plan.undo_copy.id), report.undo_copy.as_ref());
    assert_eq!(plan.undo_copy.reason, "before copying Main onto it");
    assert_eq!(plan.rejoins.as_deref(), Some("Away"));
    assert!(plan.copied_onto().is_none(), "{:?}", plan.summary);
    assert!(plan.clones.is_empty());
    assert_eq!(plan.untouched_line().as_deref(), Some("Backup, Main and SD aren't touched"));
    let back = plan.summary.iter().find(|l| l.starts_with("Other goes back to Away"));
    assert!(back.is_some_and(|l| l.contains("Afterhours")), "{:?}", plan.summary);
    plan.apply(None, &ctx).unwrap();
    assert!(lists(&other).contains(&"Afterhours".to_string()));
    assert_eq!(export_of(&other), away_id);
    let id = Device::open(&other).unwrap().id().unwrap();
    assert_eq!(h.vault.drives().unwrap()[&id].export_id, away_id, "the vault's record follows");
    for root in [&h.main, &h.backup, &h.sd] {
        assert!(!lists(root).contains(&"Afterhours".to_string()), "{}", root.display());
        assert_eq!(export_of(root), home_id);
    }
}

/// Going back to before an edit made while the drive was Away's, across the sync since: the drive
/// rejoins Away, and Home's drives aren't written.
#[test]
fn going_back_past_a_sync_from_another_export_rejoins_the_old_one() {
    let h = home();
    let ctx = Ctx::silent();
    let other = away(&h);
    let away_id = export_of(&other);
    let edit = locallibrary::undo_copy::list(&Device::open(&other).unwrap()).unwrap().remove(0);
    let mut req = common::sync_pair(&h.main, &other);
    req.direction = api::Direction::LeftToRight;
    api::sync_apply(Some(&h.vault), &req, &ctx).unwrap();
    let plan = undo_plan(&other, Some(&edit.id));
    assert_eq!(plan.later.len(), 1, "the sync's undo copy");
    assert_eq!(plan.rejoins.as_deref(), Some("Away"));
    assert!(plan.copied_onto().is_none(), "{:?}", plan.summary);
    plan.apply(None, &ctx).unwrap();
    assert!(!lists(&other).contains(&"Afterhours".to_string()));
    assert_eq!(export_of(&other), away_id);
    assert!(lists(&h.backup).iter().all(|l| lists(&h.main).contains(l)));
}

/// Pushing another export's snapshot and provisioning like another export's drive say the same,
/// and take an undo copy too. One of the same export only says the library is replaced.
#[test]
fn pushing_or_provisioning_another_export_says_what_the_drive_loses() {
    let h = home();
    let ctx = Ctx::silent();
    let other = away(&h);
    let push = serde_json::json!({ "drive": path(&other), "export": "Home", "force": true });
    let push = api::push_plan(&h.vault, &serde_json::from_value(push).unwrap(), &ctx).unwrap();
    let replaces = push.replaces.clone().expect("Other leaves Away");
    assert_eq!((replaces.becomes.as_str(), replaces.loses.as_slice()), ("Home", ["Afterhours".to_string()].as_slice()));
    assert!(push.warnings.contains(&replaces.warning()), "{:?}", push.warnings);

    let provision = |from: serde_json::Value| {
        let mut req = serde_json::json!({ "target": path(&other), "verify": false });
        req.as_object_mut().unwrap().extend(from.as_object().unwrap().clone());
        api::provision_plan(&h.vault, &serde_json::from_value(req).unwrap(), &ctx).unwrap()
    };
    let like_main = || provision(serde_json::json!({ "like": path(&h.main) }));
    let plan = like_main();
    assert_eq!(plan.replaces.as_ref(), Some(&replaces));
    assert!(plan.warnings.contains(&replaces.warning()), "{:?}", plan.warnings);
    assert!(plan.destructive);
    // From Home's latest snapshot, as from Main.
    assert_eq!(provision(serde_json::json!({ "export": "Home" })).replaces.as_ref(), Some(&replaces));

    push.apply(Some(&h.vault), &ctx).unwrap();
    let taken = locallibrary::undo_copy::list(&Device::open(&other).unwrap()).unwrap().remove(0);
    assert_eq!(taken.reason, format!("before copying {} onto it", push.plan.plan.source));
    // Other is Home's now: provisioning it like Main replaces a library of its own export.
    let plan = like_main();
    assert!(plan.replaces.is_none());
    assert!(plan.warnings.contains(&"Other already holds a rekordbox library; it will be replaced".to_string()));
}

/// A sync of several drives copies onto a drive moved to another export since it was last in
/// sync, as its lineage says it's behind: that target's plan says what the drive loses, and the
/// whole plan is destructive, as a pair sync's is.
#[test]
fn a_sync_of_several_drives_onto_another_exports_drive_says_what_it_loses() {
    let h = home();
    let ctx = Ctx::silent();
    let pull =
        api::PullRequest { drive: path(&h.sd), export: Some("Away".into()), new_export: true, ..Default::default() };
    api::pull(&h.vault, &pull, &ctx).unwrap();
    assert_ne!(export_of(&h.sd), export_of(&h.main));
    common::apply(&h.main, &[Edit::CreatePlaylist { path: "Tonight".into(), folder: false }]);
    let req = api::SyncManyRequest { drives: vec![path(&h.main), path(&h.backup), path(&h.sd)], ..Default::default() };
    let plan = api::sync_many_plan(&req, &ctx).unwrap();
    assert_eq!(plan.source_name, "Main");
    let sd = plan.targets.iter().find(|t| t.target.as_deref() == Some(h.sd.as_path())).unwrap();
    let replaces = sd.replaces.clone().expect("SD leaves Away");
    assert_eq!((replaces.becomes.as_str(), replaces.others.as_slice()), ("Home", &[][..]));
    assert!(plan.warnings.contains(&replaces.warning()), "{:?}", plan.warnings);
    assert!(plan.destructive);
}

/// A library the vault has no export of, copied over a drive of one: the drive becomes a copy of
/// another library.
#[test]
fn a_sync_from_a_drive_of_no_export_says_the_drive_becomes_another_library() {
    let h = home();
    let other = away(&h);
    let loose = common::demo_drive(h.main.parent().unwrap(), "Loose");
    let mut req = common::sync_pair(&loose, &other);
    req.direction = api::Direction::LeftToRight;
    let plan = api::sync_plan(&req, &Ctx::silent()).unwrap();
    let replaces = plan.replaces.clone().expect("Other leaves Away");
    assert_eq!(replaces.becomes, "another library");
    let said = replaces.warning();
    assert!(said.contains(" It will lose Afterhours and become a copy of another library. "), "{said}");
}

/// A drive of an export with other drives says so, and no note follows.
#[test]
fn an_export_with_other_drives_isnt_left_without_one() {
    let h = home();
    let ctx = Ctx::silent();
    let mut req = common::sync_pair(&away(&h), &h.sd);
    req.direction = api::Direction::LeftToRight;
    let plan = api::sync_plan(&req, &ctx).unwrap();
    let replaces = plan.replaces.clone().unwrap();
    assert_eq!(replaces.others, ["Main", "Backup", "Archive"]);
    assert!(replaces.warning().starts_with("SD holds Home, also on Main, Backup and Archive. It will become"));
    assert_eq!(replaces.left_without(), None);
    // An export with no snapshot yet: only the undo gets it back.
    let undo = locallibrary::command_line::locallibrary(&["undo", "SD"]);
    let unsaved = api::Replaced { snapshot: None, ..replaces };
    assert!(unsaved.warning().ends_with(&format!("`{undo}` takes it back.")), "{}", unsaved.warning());
}

/// A sync from another export that can't mark the drive as being written changes nothing, and
/// leaves no undo copy for `undo` to pick over the drive's last change.
#[test]
fn a_sync_from_another_export_that_cant_start_leaves_no_undo_copy() {
    let h = home();
    let ctx = Ctx::silent();
    let other = away(&h);
    let mut req = common::sync_pair(&h.main, &other);
    req.direction = api::Direction::LeftToRight;
    let plan = api::sync_plan(&req, &ctx).unwrap();
    locallibrary::testing::fail_write_marker(true);
    let failed = plan.apply(Some(&h.vault), &ctx);
    locallibrary::testing::fail_write_marker(false);
    assert!(failed.unwrap_err().to_string().contains("failed to mark (test)"));
    assert!(lists(&other).contains(&"Afterhours".to_string()));
    assert_eq!(undo_plan(&other, None).undo_copy.reason, "before editing");
}
