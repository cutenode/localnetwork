//! A write that makes a drive of one export a drive of another (a sync from another export's
//! drive, a push of another export, `provision` over the drive's library) takes an undo copy
//! first and says what the drive loses. Undoing it puts back that drive alone, in its old export.

use std::path::{Path, PathBuf};

use crate::clones::{Home, home};
use crate::common::{self, path};

use hegel::TestCase;
use hegel::generators as gs;
use locallibrary::api;
use locallibrary::device::{Device, dunce_canonicalize};
use locallibrary::edit::Edit;
use locallibrary::op::{Operation, Planned};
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
/// another library, a drive of no export, in the vault's record too.
#[test]
fn a_sync_from_a_drive_of_no_export_says_the_drive_becomes_another_library() {
    let h = home();
    let ctx = Ctx::silent();
    let other = away(&h);
    let loose = common::demo_drive(h.main.parent().unwrap(), "Loose");
    let mut req = common::sync_pair(&loose, &other);
    req.direction = api::Direction::LeftToRight;
    let plan = api::sync_plan(&req, &ctx).unwrap();
    let replaces = plan.replaces.clone().expect("Other leaves Away");
    assert_eq!(replaces.becomes, "another library");
    let said = replaces.warning();
    assert!(said.contains(" It will lose Afterhours and become a copy of another library. "), "{said}");
    plan.apply(Some(&h.vault), &ctx).unwrap();
    assert_eq!(export_of(&other), None);
    let id = Device::open(&other).unwrap().id().unwrap();
    assert_eq!(h.vault.drives().unwrap()[&id].export_id, None, "the vault's record follows");
    assert_eq!(replaces.left_without().as_deref(), Some("Away now has no drive."));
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

/// Playlists of Other's own beside Afterhours: with all of them, a write over it loses more than
/// its warning names.
const OWN: [&str; 4] = ["Sunrise", "Closing", "B2B", "Warmup Two"];

/// What a write of the library on `keeps` over `target`, which makes it a drive of `becomes`,
/// takes from it: the playlists `keeps` lacks, from the export it's a drive of now, whose other
/// drives are `others`.
fn expected(h: &Home, target: &Path, keeps: &Path, becomes: &str, others: &[&str]) -> api::Replaced {
    let drive = Device::open(target).unwrap();
    let export = h.vault.export_by_id(export_of(target).unwrap()).unwrap().unwrap();
    let kept = lists(keeps);
    api::Replaced {
        drive: drive.name(),
        export: export.name,
        becomes: becomes.into(),
        loses: lists(target).into_iter().filter(|l| !kept.contains(l)).collect(),
        others: others.iter().map(|o| o.to_string()).collect(),
        snapshot: export.head.map(|s| s.short()),
    }
}

/// Apply `plan`, a write that its plan says replaces `want` on `target`, on a drive that can't be
/// marked as being written (`fail`) or can. One that can't changes nothing and takes no undo copy.
/// One that can takes one first, and undoing it puts `target` back as it was, in its export, and
/// in the vault's record too, writing none of `drives` and leaving the clones of the export
/// it joined `untouched`.
fn write_and_undo<P: Operation>(
    h: &Home,
    plan: &Planned<P, P::Request>,
    want: &api::Replaced,
    (target, drives): (&Path, &[&Path]),
    fail: bool,
    untouched: Option<&str>,
) {
    let ctx = Ctx::silent();
    assert!(plan.warnings.contains(&want.warning()), "{:?}", plan.warnings);
    assert!(plan.destructive);
    let (before, export) = (lists(target), export_of(target));
    let others: Vec<Vec<String>> = drives.iter().map(|d| lists(d)).collect();
    let latest =
        || locallibrary::undo_copy::list(&Device::open(target).unwrap()).unwrap().first().map(|c| c.id.clone());
    let last = latest();
    locallibrary::testing::fail_write_marker(fail);
    let applied = plan.apply(Some(&h.vault), &ctx).map(|_| ());
    locallibrary::testing::fail_write_marker(false);
    if fail {
        assert!(applied.unwrap_err().to_string().contains("failed to mark (test)"));
        assert_eq!((lists(target), latest()), (before, last));
        return;
    }
    applied.unwrap();
    let joined = export_of(target);
    let undo = undo_plan(target, None);
    assert!(undo.undo_copy.reason.starts_with("before copying "), "{}", undo.undo_copy.reason);
    assert_eq!(undo.rejoins.as_deref(), (joined != export).then_some(want.export.as_str()));
    assert!(undo.copied_onto().is_none(), "{:?}", undo.summary);
    assert_eq!(undo.untouched_line().as_deref(), untouched);
    undo.apply(None, &ctx).unwrap();
    assert_eq!((lists(target), export_of(target)), (before, export));
    let id = Device::open(target).unwrap().id().unwrap();
    assert_eq!(h.vault.drives().unwrap()[&id].export_id, export, "the vault's record follows");
    assert_eq!(drives.iter().map(|d| lists(d)).collect::<Vec<_>>(), others);
}

/// Other, Away's only drive, with up to five playlists of its own: provisioned like Main or from
/// Home's latest snapshot, synced from Main, pushed Home, or synced from a drive of no export;
/// and SD, one of Home's drives, synced from Other. Each plan says what the drive loses and how
/// to get it back, and the write, made or failed, is undone onto that drive alone (see
/// `write_and_undo`).
#[hegel::test(test_cases = 6)]
fn prop_a_write_from_another_export_says_what_it_takes_and_undo_puts_it_back(tc: TestCase) {
    let h = home();
    let ctx = Ctx::silent();
    let other = away(&h);
    let own = tc.draw(gs::integers::<usize>().max_value(OWN.len()));
    let edits: Vec<Edit> =
        OWN[..own].iter().map(|p| Edit::CreatePlaylist { path: (*p).into(), folder: false }).collect();
    if !edits.is_empty() {
        common::apply(&other, &edits);
    }
    let loose = common::demo_drive(h.main.parent().unwrap(), "Loose");
    let drives: [&Path; 4] = [&h.main, &h.backup, &h.sd, &other];
    let but = |target: &Path| drives.iter().copied().filter(|d| *d != target).collect::<Vec<_>>();
    let onto = |from: &Path, target: &Path| {
        let req = api::SyncRequest { direction: api::Direction::LeftToRight, ..common::sync_pair(from, target) };
        api::sync_plan(&req, &ctx).unwrap()
    };
    let fails = || tc.draw(gs::weighted_booleans(0.25));

    let from_home = expected(&h, &other, &h.main, "Home", &[]);
    assert_eq!(from_home.loses.len(), own + 1, "{:?}", from_home.loses);
    for from in [serde_json::json!({ "like": path(&h.main) }), serde_json::json!({ "export": "Home" })] {
        let mut req = serde_json::json!({ "target": path(&other), "verify": false });
        req.as_object_mut().unwrap().extend(from.as_object().unwrap().clone());
        let plan = api::provision_plan(&h.vault, &serde_json::from_value(req).unwrap(), &ctx).unwrap();
        assert_eq!(plan.replaces.as_ref(), Some(&from_home));
        assert!(plan.warnings.contains(&from_home.warning()) && plan.destructive, "{:?}", plan.warnings);
    }
    let home_left = Some("Backup, Main and SD aren't touched");
    let sync = onto(&h.main, &other);
    assert_eq!(sync.replaces.as_ref(), Some(&from_home));
    write_and_undo(&h, &sync, &from_home, (&other, &but(&other)), fails(), home_left);
    let push = serde_json::json!({ "drive": path(&other), "export": "Home", "force": true });
    let push = api::push_plan(&h.vault, &serde_json::from_value(push).unwrap(), &ctx).unwrap();
    assert_eq!(push.replaces.as_ref(), Some(&from_home));
    write_and_undo(&h, &push, &from_home, (&other, &but(&other)), fails(), home_left);
    let sync = onto(&loose, &other);
    let want = expected(&h, &other, &loose, "another library", &[]);
    assert_eq!(sync.replaces.as_ref(), Some(&want));
    write_and_undo(&h, &sync, &want, (&other, &but(&other)), fails(), None);
    let sync = onto(&other, &h.sd);
    let want = expected(&h, &h.sd, &other, "Away", &["Main", "Backup", "Archive"]);
    assert_eq!(sync.replaces.as_ref(), Some(&want));
    write_and_undo(&h, &sync, &want, (&h.sd, &but(&h.sd)), fails(), Some("Other isn't touched"));
}
