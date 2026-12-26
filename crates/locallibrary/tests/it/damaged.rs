//! A drive whose audio was cut short or deleted is damaged, not newer: a sync copies onto it from
//! a drive holding the audio intact, and nothing saves the damage in the vault or copies it on.

use std::path::{Path, PathBuf};

use locallibrary::api::{self, StepKind};
use locallibrary::compare::Relation;
use locallibrary::edit::{Edit, EditOptions};
use locallibrary::progress::Ctx;

use crate::clones::home;
use crate::common::{self, path};

/// Damage `root`'s audio as a drive's was: the first file cut short, the second deleted. Their
/// paths, as the drive's files are listed.
fn damage(root: &Path) -> (String, String) {
    let audio = audio(root);
    let [(short, _), (gone, _)] = &audio[..] else { panic!("{:?}", audio.iter().map(|a| &a.0).collect::<Vec<_>>()) };
    let file = std::fs::File::options().write(true).open(root.join(short)).unwrap();
    file.set_len(file.metadata().unwrap().len() / 2).unwrap();
    drop(file);
    std::fs::remove_file(root.join(gone)).unwrap();
    (short.clone(), gone.clone())
}

/// The audio files below `root`, each with its bytes, by path.
fn audio(root: &Path) -> Vec<(String, Vec<u8>)> {
    let mut out: Vec<(String, Vec<u8>)> = walkdir::WalkDir::new(root.join("Contents"))
        .into_iter()
        .map(Result::unwrap)
        .filter(|e| e.file_type().is_file())
        .map(|e| {
            let key = e.path().strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
            (key, std::fs::read(e.path()).unwrap())
        })
        .collect();
    out.sort();
    out
}

#[test]
fn a_sync_copies_onto_a_damaged_drive_from_the_intact_one() {
    let h = home();
    let ctx = Ctx::silent();
    let intact = audio(&h.backup);
    let (short, gone) = damage(&h.main);
    let c = api::compare(&api::ComparePair { left: path(&h.main), right: path(&h.backup) }, &ctx).unwrap();
    assert_eq!(c.relation, Relation::Damaged, "{:?}", c.evidence);
    let d = c.damage.as_ref().unwrap();
    assert_eq!((d.left, &d.missing, &d.cut_short), (true, &vec![gone.clone()], &vec![short.clone()]));

    // Told to copy Main over Backup, the plan says what that spreads.
    let mut from_main = common::sync_pair(&h.main, &h.backup);
    from_main.direction = api::Direction::LeftToRight;
    let plan = api::sync_plan(&from_main, &ctx).unwrap();
    let spreads = format!(
        "Main is missing 1 audio file and has 1 cut short, which Backup holds intact: this copies the damage onto it ({gone}, {short})"
    );
    assert_eq!(plan.warnings.first(), Some(&spreads), "{:?}", plan.warnings);

    // Left to choose, it copies from Backup, which it leaves as it was.
    let plan = api::sync_plan(&common::sync_pair(&h.main, &h.backup), &ctx).unwrap();
    assert_eq!(plan.source.as_deref(), Some(h.backup.as_path()));
    let instead = "Main is missing 1 audio file and has 1 cut short; sync copies from Backup instead";
    assert_eq!(plan.warnings.first().map(String::as_str), Some(instead), "{:?}", plan.warnings);
    plan.apply(Some(&h.vault), &ctx).unwrap();
    assert_eq!(audio(&h.backup), intact);
    assert_eq!(audio(&h.main), intact);
}

#[test]
fn a_write_copies_onto_a_damaged_clone_and_not_from_a_damaged_lead() {
    let h = home();
    let ctx = Ctx::silent();
    let intact = audio(&h.backup);
    let new_playlist = |drive: &Path, name: &str| api::EditRequest {
        drive: path(drive),
        edits: vec![Edit::CreatePlaylist { path: name.into(), folder: false }],
        options: EditOptions::default(),
    };

    // A damaged clone of the drive written gets the change, and its audio back.
    damage(&h.sd);
    let plan = api::edit_plan(&new_playlist(&h.main, "Friday"), &ctx).unwrap();
    assert_eq!(plan.copied_onto().as_deref(), Some("then copied onto Backup and SD"), "{:?}", plan.clones);
    plan.apply(Some(&h.vault), &ctx).unwrap();
    assert_eq!(audio(&h.sd), intact);

    // Written to directly, a damaged drive isn't copied over the clones holding its audio intact,
    // and the plan says it's the damage, not that they're newer.
    damage(&h.main);
    let plan = api::edit_plan(&new_playlist(&h.main, "Saturday"), &ctx).unwrap();
    let why = "Main is missing 1 audio file and has 1 cut short: it isn't copied over";
    let left_alone: Vec<_> = plan.clones.iter().map(|c| (c.name.as_str(), c.left_alone.as_deref())).collect();
    assert_eq!(left_alone, [("Backup", Some(why)), ("SD", Some(why))]);
    assert!(plan.warnings.iter().any(|w| w == why), "{:?}", plan.warnings);
    assert!(plan.copied_onto().is_none());
}

#[test]
fn a_damaged_drive_is_never_the_newest_nor_saved() {
    let h = home();
    let ctx = Ctx::silent();
    let (short, gone) = damage(&h.main);
    let status = api::status(Some(&h.vault), &ctx).unwrap();
    let main = status.iter().find(|s| s.drive.root == h.main).unwrap();
    assert_eq!(main.relation, Some(Relation::Damaged));

    // Copied onto, not from, among several drives, whichever comes first.
    for drives in [[&h.main, &h.backup, &h.sd], [&h.backup, &h.main, &h.sd]] {
        let drives = drives.map(|d| path(d)).to_vec();
        let many = api::sync_many_plan(&api::SyncManyRequest { drives, ..Default::default() }, &ctx).unwrap();
        assert_ne!(PathBuf::from(&many.source), h.main);
    }

    // Getting ready for a set: Main isn't saved, and Backup is copied onto it.
    let req = api::SetJobRequest { drives: vec![path(&h.main), path(&h.backup)], eject: false, ..Default::default() };
    let plan = api::set_job_plan(&h.vault, &req, &ctx).unwrap();
    let step = |kind| plan.steps.iter().find(|s| s.step == kind).unwrap();
    let held = "Main won't be saved: Main is missing 1 audio file and has 1 cut short that the vault holds intact: \
                `locallibrary drive verify Main --repair` puts them back";
    assert!(step(StepKind::Pull).warnings.iter().any(|w| w == held), "{:?}", step(StepKind::Pull).warnings);
    assert_eq!(step(StepKind::Sync).summary.first().map(String::as_str), Some("Backup holds the newest export"));

    // A pull says it would save the damage.
    let pull = api::PullRequest { drive: path(&h.main), ..Default::default() };
    let plan = api::pull_plan(h.vault.root(), &pull, &ctx).unwrap();
    assert!(plan.warnings.iter().any(|w| w.contains("pulling saves the damage")), "{:?}", plan.warnings);

    // Verifying it finds both files by the snapshot it held, the second time too, once the first
    // has read the short file.
    let verify = api::VerifyRequest { drive: path(&h.main), snapshot: None, against: Vec::new() };
    let paths = |p: &[locallibrary::scrub::FileProblem]| p.iter().map(|p| p.path.clone()).collect::<Vec<_>>();
    for _ in 0..2 {
        let report = api::drive_verify(Some(&h.vault), &verify, &ctx).unwrap();
        let found = (paths(&report.damaged), paths(&report.missing));
        assert_eq!(found, (vec![short.clone()], vec![gone.clone()]), "{}", report.summary());
    }

    // Writing the vault's snapshot onto it puts the files back.
    let push = api::PushRequest {
        drive: path(&h.main),
        export: None,
        snapshot: None,
        force: false,
        verify: false,
        keep_extra: false,
        delete_first: false,
    };
    let plan = api::push_plan(&h.vault, &push, &ctx).unwrap();
    assert_eq!(plan.plan.plan.copies.len(), 2, "{:?}", plan.plan.plan.copies);
    plan.apply(Some(&h.vault), &ctx).unwrap();
    assert_eq!(audio(&h.main), audio(&h.backup));
}
