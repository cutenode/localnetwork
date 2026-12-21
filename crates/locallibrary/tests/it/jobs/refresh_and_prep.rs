//! The jobs past their usual path: a refresh that also copies the drive onto the other drives
//! of its export (or doesn't, when one of them is newer), and getting drives ready for a set
//! when they can't be put in order or ejected.

use crate::common::{self, path};

use std::path::{Path, PathBuf};

use locallibrary::Error;
use locallibrary::api::{self, StepKind};
use locallibrary::device::Device;
use locallibrary::progress::Ctx;
use locallibrary::vault::Vault;

fn titles(root: &Path) -> Vec<String> {
    Device::open(root).unwrap().library().unwrap().tracks.into_iter().map(|t| t.title).collect()
}

/// The reason a step of `plan` doesn't run, if it doesn't.
fn reason(plan: &api::JobPlan, kind: StepKind) -> Option<String> {
    plan.steps.iter().find(|s| s.step == kind).and_then(|s| s.reason.clone())
}

/// A vault named for this thread, drives looked for in `dir`, and Main with Backup synced from
/// it, both saved in the export Home.
fn two_drives(dir: &Path) -> (Vault, PathBuf, PathBuf) {
    let vault = Vault::open_or_init(dir.join("vault")).unwrap();
    locallibrary::testing::vault_root_on_this_thread(Some(vault.root().to_path_buf()));
    locallibrary::testing::volumes_on_this_thread(Some(vec![dir.to_path_buf()]));
    let ctx = Ctx::silent();
    let main = common::demo_drive(dir, "Main");
    common::adopt(Some(&vault), &main, "Main");
    let pull =
        api::PullRequest { drive: path(&main), export: Some("Home".into()), new_export: true, ..Default::default() };
    api::pull(&vault, &pull, &ctx).unwrap();
    let backup = common::blank(dir, "Backup");
    api::sync_apply(Some(&vault), &common::sync_pair(&main, &backup), &ctx).unwrap();
    common::adopt(Some(&vault), &backup, "Backup");
    (vault, main, backup)
}

/// Refreshing with `sync` saves the new export and copies it onto the export's other mounted
/// drive; when that drive is newer, it isn't copied over, and the plan says why.
#[test]
fn a_refresh_copies_the_drive_onto_the_other_drives_of_its_library() {
    let dir = tempfile::tempdir().unwrap();
    let (vault, main, backup) = two_drives(dir.path());
    let ctx = Ctx::silent();
    common::export_new_track(&main, "Artist", "Fresh");
    let refresh =
        |skip: Vec<StepKind>| api::RefreshRequest { drive: Some(path(&main)), skip, sync: true, ..Default::default() };

    let skipped = api::refresh_plan(&vault, &refresh(vec![StepKind::Pull, StepKind::Sync]), &ctx).unwrap();
    assert_eq!(reason(&skipped, StepKind::Pull).as_deref(), Some("skipped"));
    assert_eq!(reason(&skipped, StepKind::Sync).as_deref(), Some("skipped"));

    let plan = api::refresh_plan(&vault, &refresh(Vec::new()), &ctx).unwrap();
    let running: Vec<StepKind> = plan.running().map(|s| s.step).collect();
    assert_eq!(running, [StepKind::Pull, StepKind::Sync]);
    let report = api::refresh_apply(&vault, &refresh(Vec::new()), &ctx).unwrap();
    assert!(report.stopped.is_none(), "{:?}", report.stopped);
    assert!(titles(&backup).contains(&"Fresh".to_string()));

    common::export_new_track(&backup, "Artist", "Later");
    let plan = api::refresh_plan(&vault, &refresh(Vec::new()), &ctx).unwrap();
    let sync = plan.steps.iter().find(|s| s.step == StepKind::Sync).unwrap();
    assert_eq!(sync.reason.as_deref(), Some("Backup is newer than Main"));
    assert!(sync.warnings[0].contains("it isn't copied over"), "{:?}", sync.warnings);
}

/// Records the target of each item copied, as progress reports it.
#[derive(Default)]
struct Targets(std::sync::Mutex<Vec<String>>);

impl locallibrary::progress::Progress for Targets {
    fn on_event(&self, _: &locallibrary::progress::Event) {}
    fn on_scoped_event(&self, scope: &locallibrary::progress::Scope, event: &locallibrary::progress::Event) {
        if let (Some(t), locallibrary::progress::Event::Item { .. }) = (&scope.target, event) {
            self.0.lock().unwrap().push(t.clone());
        }
    }
}

/// Before a set, the newest drive is copied onto the others at once, as `sync --many` copies, each
/// target's progress its own; the sync step does it in one go, with a report for each target.
#[test]
fn a_set_job_copies_onto_the_other_drives_at_once() {
    let dir = tempfile::tempdir().unwrap();
    let (vault, main, backup) = two_drives(dir.path());
    let ctx = Ctx::silent();
    let spare = common::blank(dir.path(), "Spare");
    api::sync_apply(Some(&vault), &common::sync_pair(&main, &spare), &ctx).unwrap();
    common::adopt(Some(&vault), &spare, "Spare");
    common::export_new_track(&main, "Artist", "Fresh");
    let req = api::SetJobRequest {
        drives: vec![path(&main), path(&backup), path(&spare)],
        eject: false,
        ..Default::default()
    };
    let plan = api::set_job_plan(&vault, &req, &ctx).unwrap();
    let sync = plan.steps.iter().find(|s| s.step == StepKind::Sync).unwrap();
    assert!(sync.runs && sync.summary[0] == "Main holds the newest export", "{:?}", sync.summary);
    let seen = Targets::default();
    let report = plan.apply(Some(&vault), &Ctx::new(&seen, locallibrary::progress::CancelToken::new())).unwrap();
    assert!(report.stopped.is_none(), "{:?}", report.stopped);
    let synced = report.steps.iter().find(|s| s.step == StepKind::Sync).unwrap();
    assert_eq!(synced.reports.len(), 1, "one sync onto both");
    let targets: Vec<&str> =
        synced.reports[0].as_array().unwrap().iter().map(|r| r["name"].as_str().unwrap()).collect();
    assert_eq!(targets, ["Backup", "Spare"]);
    for d in [&backup, &spare] {
        assert!(titles(d).contains(&"Fresh".to_string()), "{}", d.display());
    }
    let seen = seen.0.into_inner().unwrap();
    for d in [&backup, &spare] {
        let root = Device::open(d).unwrap().root().display().to_string();
        assert!(seen.contains(&root), "{root} in {seen:?}");
    }
}

/// Only a drive holding an export can be refreshed or taken to a set, and each only once.
#[test]
fn drives_for_a_job_hold_an_export_and_are_named_once() {
    let dir = tempfile::tempdir().unwrap();
    let (vault, main, _) = two_drives(dir.path());
    let blank = dir.path().join("Blank");
    std::fs::create_dir(&blank).unwrap();
    let ctx = Ctx::silent();

    let refresh = api::RefreshRequest { drive: Some(path(&blank)), ..Default::default() };
    assert!(matches!(api::refresh_plan(&vault, &refresh, &ctx), Err(Error::NotAnExport(_))));
    let set = |drives: &[&Path]| api::SetJobRequest {
        drives: drives.iter().map(|d| path(d)).collect(),
        eject: false,
        ..Default::default()
    };
    let err = api::set_job_plan(&vault, &set(&[&main, &main]), &ctx).err().expect("refused");
    assert!(err.to_string().contains("listed twice"), "{err}");
    assert!(matches!(api::set_job_plan(&vault, &set(&[&main, &blank]), &ctx), Err(Error::NotAnExport(_))));
}

/// Drives that both changed since they matched aren't synced before a set: the plan says it
/// can't tell which is newest, and the rest of the job still runs.
#[test]
fn drives_that_both_changed_arent_synced_before_a_set() {
    let dir = tempfile::tempdir().unwrap();
    let (vault, main, backup) = two_drives(dir.path());
    let ctx = Ctx::silent();
    common::export_new_track(&main, "Artist", "Here");
    common::export_new_track(&backup, "Artist", "There");
    let req = api::SetJobRequest { drives: vec![path(&main), path(&backup)], eject: false, ..Default::default() };

    let plan = api::set_job_plan(&vault, &req, &ctx).unwrap();
    let sync = plan.steps.iter().find(|s| s.step == StepKind::Sync).unwrap();
    assert_eq!(sync.reason.as_deref(), Some("no drive is newer than all the others"));
    assert!(sync.warnings[0].starts_with("can't tell which drive holds the newest export: "), "{:?}", sync.warnings);
    let report = api::set_job_apply(&vault, &req, &ctx).unwrap();
    assert!(report.stopped.is_none(), "{:?}", report.stopped);
    let done: Vec<StepKind> = report.steps.iter().map(|s| s.step).collect();
    assert_eq!(done, [StepKind::Pull, StepKind::Check]);
    assert!(report.check.is_some());
    assert!(titles(&main).contains(&"Here".to_string()) && !titles(&main).contains(&"There".to_string()));
}

/// A drive that isn't a volume of its own can't be ejected after the check: the job says it
/// stopped there.
#[test]
fn a_set_job_stops_at_an_eject_that_cant_be_done() {
    let dir = tempfile::tempdir().unwrap();
    let (vault, main, _) = two_drives(dir.path());
    let req = api::SetJobRequest { drives: vec![path(&main)], ..Default::default() };
    let plan = api::set_job_plan(&vault, &req, &Ctx::silent()).unwrap();
    assert_eq!(plan.steps.last().unwrap().summary, ["eject Main once the check passes"]);
    let report = plan.apply(Some(&vault), &Ctx::silent()).unwrap();
    let stopped = report.stopped.expect("not ejected");
    assert_eq!(stopped.step, "eject");
    assert!(stopped.message.contains("nothing to eject"), "{}", stopped.message);
}

/// A request that doesn't say ejects the drives once the check passes, and packs nothing and
/// checks no other drive; one that packs takes the pack's options as `pack.plan` does.
#[test]
fn a_set_job_ejects_unless_told_not_to() {
    let req: api::SetJobRequest = serde_json::from_value(serde_json::json!({})).unwrap();
    assert!(req.eject);
    assert!(req.drives.is_empty() && !req.audio && req.check_only.is_empty() && req.pack.is_none());
    let req: api::SetJobRequest =
        serde_json::from_value(serde_json::json!({"pack": {"target": "Club", "playlists": ["Set"]}})).unwrap();
    let pack = req.pack.expect("a pack");
    assert_eq!((pack.target.as_str(), pack.options.playlists.as_slice()), ("Club", ["Set".to_string()].as_slice()));
}

/// From a step on, the steps above it say "skipped" and leave the summary, but for a save with
/// work to do. A step the plan doesn't have skips nothing.
#[test]
fn a_set_job_runs_from_a_step() {
    let dir = tempfile::tempdir().unwrap();
    let (vault, main, backup) = two_drives(dir.path());
    let ctx = Ctx::silent();
    let req = api::SetJobRequest { drives: vec![path(&main), path(&backup)], ..Default::default() };
    let plan = api::set_job_plan(&vault, &req, &ctx).unwrap().from_step(StepKind::Check);
    assert_eq!(reason(&plan, StepKind::Pull).as_deref(), Some("skipped"));
    assert_eq!(reason(&plan, StepKind::Sync).as_deref(), Some("skipped"));
    let running: Vec<StepKind> = plan.running().map(|s| s.step).collect();
    assert_eq!(running, [StepKind::Check, StepKind::Eject]);
    assert!(plan.summary.iter().all(|l| l.starts_with("Check") || l.starts_with("Eject")), "{:?}", plan.summary);

    common::export_new_track(&main, "Artist", "Fresh");
    let plan = api::set_job_plan(&vault, &req, &ctx).unwrap();
    let unchanged = plan.summary.clone();
    let plan = plan.from_step(StepKind::Pack);
    assert_eq!(plan.summary, unchanged, "no pack step: nothing skipped");
    let plan = plan.from_step(StepKind::Eject);
    let running: Vec<StepKind> = plan.running().map(|s| s.step).collect();
    assert_eq!(running, [StepKind::Pull, StepKind::Eject], "the save's history kept");
    assert_eq!(reason(&plan, StepKind::Check).as_deref(), Some("skipped"));
}

/// The set drive in the one plan: Main is newest, so it's copied onto Backup, then the set is
/// packed from it onto Club, which the check and the eject take too. Archive, only checked, is
/// never saved or synced.
#[test]
fn a_set_job_packs_the_set_drive_after_the_sync() {
    let dir = tempfile::tempdir().unwrap();
    let (vault, main, backup) = two_drives(dir.path());
    let ctx = Ctx::silent();
    let archive = common::blank(dir.path(), "Archive");
    api::sync_apply(Some(&vault), &common::sync_pair(&main, &archive), &ctx).unwrap();
    common::export_new_track(&main, "Artist", "Fresh");
    let fresh = Device::open(&main).unwrap().library().unwrap().tracks.into_iter().find(|t| t.title == "Fresh");
    let set = locallibrary::edit::Edit::SetTracks {
        playlist: "Set".into(),
        tracks: locallibrary::query::TrackSelector::paths([fresh.unwrap().file_path]),
        sort: None,
        limit: None,
        create: true,
    };
    common::apply(&main, &[set]);
    let club = common::blank(dir.path(), "Club");
    let pack = |target: &Path| api::SetPack {
        target: path(target),
        options: locallibrary::pack::PackOptions { playlists: vec!["Set".into()], ..Default::default() },
    };
    let req = api::SetJobRequest {
        drives: vec![path(&backup), path(&main)],
        check_only: vec![path(&archive)],
        pack: Some(pack(&club)),
        ..Default::default()
    };

    let plan = api::set_job_plan(&vault, &req, &ctx).unwrap();
    let running: Vec<StepKind> = plan.running().map(|s| s.step).collect();
    assert_eq!(running, [StepKind::Pull, StepKind::Sync, StepKind::Pack, StepKind::Check, StepKind::Eject]);
    let packs = plan.steps.iter().find(|s| s.step == StepKind::Pack).unwrap();
    assert_eq!(packs.title, "Pack the set from Main");
    assert!(!packs.summary.is_empty() && packs.plans.len() == 1, "{:?}", packs.summary);
    assert!(plan.steps[0].summary.iter().all(|l| !l.contains("Archive")), "{:?}", plan.steps[0].summary);
    let names: Vec<&str> = plan.targets.iter().map(|t| t.name.as_str()).collect();
    assert_eq!(names, ["Backup", "Main", "Archive", "Club"]);
    assert_eq!(plan.steps.last().unwrap().summary, ["eject Backup, Main, Archive, Club once the check passes"]);

    let report = plan.apply(Some(&vault), &ctx).unwrap();
    let done: Vec<StepKind> = report.steps.iter().map(|s| s.step).collect();
    assert_eq!(&done[..3], [StepKind::Pull, StepKind::Sync, StepKind::Pack], "{:?}", report.stopped);
    assert_eq!(titles(&club), ["Fresh"], "the set, from Main as it was synced");
    assert!(titles(&backup).contains(&"Fresh".to_string()));
    assert!(!titles(&archive).contains(&"Fresh".to_string()), "only checked");
    let checked = &report.check.as_ref().expect("checked").drives;
    assert_eq!(checked.len(), 4, "{checked:?}");
}

/// A pack can't go onto a drive the job syncs, and a drive is named once across both lists.
/// When the sync can't tell which drive is newest, nothing is packed and nothing is ejected.
#[test]
fn a_set_job_packs_and_ejects_only_from_a_drive_it_can_tell_is_newest() {
    let dir = tempfile::tempdir().unwrap();
    let (vault, main, backup) = two_drives(dir.path());
    let ctx = Ctx::silent();
    let club = common::blank(dir.path(), "Club");
    let pack = |target: &Path| {
        Some(api::SetPack { target: path(target), options: locallibrary::pack::PackOptions::default() })
    };
    let drives = vec![path(&main), path(&backup)];
    let onto_backup = api::SetJobRequest { drives: drives.clone(), pack: pack(&backup), ..Default::default() };
    let err = api::set_job_plan(&vault, &onto_backup, &ctx).err().expect("refused");
    assert!(matches!(&err, Error::Invalid(m) if m == "can't pack onto Backup: the job syncs it"), "{err}");
    let twice = api::SetJobRequest { drives: drives.clone(), check_only: vec![path(&main)], ..Default::default() };
    let err = api::set_job_plan(&vault, &twice, &ctx).err().expect("refused");
    assert!(err.to_string().contains("listed twice"), "{err}");

    common::export_new_track(&main, "Artist", "Here");
    common::export_new_track(&backup, "Artist", "There");
    let req = api::SetJobRequest { drives, pack: pack(&club), ..Default::default() };
    let plan = api::set_job_plan(&vault, &req, &ctx).unwrap();
    assert_eq!(reason(&plan, StepKind::Pack).as_deref(), Some("can't tell which drive to pack from"));
    let kept = "kept mounted: the sync can't tell which drive holds the newest export";
    assert_eq!(reason(&plan, StepKind::Eject).as_deref(), Some(kept));
}
