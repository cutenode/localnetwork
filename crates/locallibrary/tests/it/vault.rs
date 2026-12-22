mod api;
mod copy;
mod copy_repairs;
mod details;
mod pull_plans;
mod records;
mod upkeep;

use crate::common;

use locallibrary::compare::{self, Relation, Side};
use locallibrary::device::Device;
use locallibrary::progress::Ctx;
use locallibrary::sync::{self, PullOptions, PushOptions};
use locallibrary::vault::Vault;
use locallibrary::{Error, paths};

#[test]
fn pull_push_history_and_rollback() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
    let mut a = Device::open_export(common::demo_drive(dir.path(), "A")).unwrap();

    // First pull creates an export named after the drive.
    let r = sync::pull(
        &vault,
        &mut a,
        &PullOptions { message: Some("first".into()), ..Default::default() },
        &Ctx::silent(),
    )
    .unwrap();
    assert_eq!(r.export, "A");
    assert!(!r.up_to_date && r.imported_files > 0);
    let first = r.snapshot.unwrap();
    assert_eq!(a.state().unwrap().export_id, Some(r.export_id));

    // Pulling again is a no-op.
    let again = sync::pull(&vault, &mut a, &PullOptions::default(), &Ctx::silent()).unwrap();
    assert!(again.up_to_date);

    // Push to a blank drive: byte-identical library, linked to the same export.
    std::fs::create_dir(dir.path().join("C")).unwrap();
    let mut c = Device::open(dir.path().join("C")).unwrap();
    let snap = sync::resolve_push_snapshot(&vault, &a, &PushOptions::default()).unwrap();
    sync::push(&vault, &snap, &mut c, &PushOptions::default(), &Ctx::silent()).unwrap();
    assert_eq!(common::library_files(a.root()), common::library_files(c.root()));
    assert_eq!(c.state().unwrap().export_id, Some(r.export_id));

    // A gets a new export; pulling makes a child snapshot. Audio dedupes against the vault.
    common::export_new_track(a.root(), "New", "Track");
    let r2 = sync::pull(
        &vault,
        &mut a,
        &PullOptions { message: Some("second".into()), ..Default::default() },
        &Ctx::silent(),
    )
    .unwrap();
    let second = r2.snapshot.unwrap();
    assert_eq!(second.parents, vec![first.id]);
    assert!(r2.reused_files > 0);
    let lib = vault.find_export("A").unwrap().unwrap();
    let hist = vault.history(&lib, None).unwrap();
    assert_eq!(hist.len(), 2);
    assert_eq!(hist[0].message.as_deref(), Some("second"));

    // C is now behind the vault, by lineage.
    let head = vault.load_snapshot(&lib.head.unwrap()).unwrap();
    let cmp = compare::compare(
        &Side::from_snapshot(&vault, &head, "vault").unwrap(),
        &Side::from_device(&c, &Ctx::silent()).unwrap(),
    );
    assert_eq!(cmp.relation, Relation::LeftNewer);

    // Push the head to C, then roll C back to the first snapshot.
    sync::push(&vault, &head, &mut c, &PushOptions::default(), &Ctx::silent()).unwrap();
    assert_eq!(c.library().unwrap().tracks.len(), 3);
    let old = vault.load_snapshot(&first.id).unwrap();
    sync::push(&vault, &old, &mut c, &PushOptions::default(), &Ctx::silent()).unwrap();
    assert_eq!(c.library().unwrap().tracks.len(), 2);
    let on_c: Vec<String> = common::library_files(c.root()).into_iter().map(|(k, _)| k).collect();
    let in_snap: Vec<String> = vault.load_snapshot(&first.id).unwrap().files.into_iter().map(|f| f.path).collect();
    assert_eq!(on_c, in_snap);

    // Pulling an older state on top of the head is refused.
    let err = sync::pull(&vault, &mut c, &PullOptions::default(), &Ctx::silent()).unwrap_err();
    assert!(matches!(err.inner(), Error::Conflict(_)), "{err}");

    // GC keeps everything reachable.
    let gc = vault.gc(false).unwrap();
    assert_eq!(gc.removed_objects, 0);
    assert!(vault.verify(&Ctx::silent()).unwrap().corrupt.is_empty());
}

#[test]
fn push_refuses_to_clobber_unsaved_changes() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
    let mut a = Device::open_export(common::demo_drive(dir.path(), "A")).unwrap();
    sync::pull(&vault, &mut a, &PullOptions::default(), &Ctx::silent()).unwrap();
    let snap = sync::resolve_push_snapshot(&vault, &a, &PushOptions::default()).unwrap();

    // B holds some other export the vault has never seen.
    let mut b = Device::open_export(common::bigger_drive(dir.path(), "B")).unwrap();
    let err = sync::push(&vault, &snap, &mut b, &PushOptions::default(), &Ctx::silent()).unwrap_err();
    assert!(matches!(err.inner(), Error::Conflict(_)));
    assert_eq!(b.library().unwrap().tracks.len(), 12, "nothing was written");

    let forced = PushOptions { force: true, ..Default::default() };
    sync::push(&vault, &snap, &mut b, &forced, &Ctx::silent()).unwrap();
    assert_eq!(b.library().unwrap().tracks.len(), 2);
}

#[test]
fn pull_of_diverged_drive_needs_force() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
    let mut a = Device::open_export(common::demo_drive(dir.path(), "A")).unwrap();
    sync::pull(&vault, &mut a, &PullOptions { export: Some("Main".into()), ..Default::default() }, &Ctx::silent())
        .unwrap();

    // An unrelated drive pulled into the same export.
    let mut b = Device::open_export(common::bigger_drive(dir.path(), "B")).unwrap();
    let opts = PullOptions { export: Some("Main".into()), ..Default::default() };
    assert!(sync::pull(&vault, &mut b, &opts, &Ctx::silent()).is_err_and(|e| matches!(e.inner(), Error::Conflict(_))));
    let forced = PullOptions { force: true, ..opts };
    let r = sync::pull(&vault, &mut b, &forced, &Ctx::silent()).unwrap();
    assert_eq!(r.snapshot.unwrap().summary.tracks, 12);
    // The database files really are in the vault.
    let lib = vault.find_export("main").unwrap().unwrap();
    let head = vault.load_snapshot(&lib.head.unwrap()).unwrap();
    assert!(head.files.iter().any(|f| f.path == paths::EXPORT_PDB && vault.has_object(&f.hash.unwrap())));
}
