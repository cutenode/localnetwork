//! Vault copies (`vault copy`) that find files changed or missing on either side, or nowhere to
//! go.

use crate::common;

use std::fs;
use std::path::Path;

use locallibrary::device::Device;
use locallibrary::offsite::{self, CopyOptions, CopyReport};
use locallibrary::progress::Ctx;
use locallibrary::sync::{self, PullOptions};
use locallibrary::vault::Vault;
use locallibrary::{Error, Hash, paths};

/// A vault holding one pull of the demo drive, and the snapshot's export.pdb.
fn pulled(dir: &Path) -> (Vault, Hash) {
    let vault = Vault::open_or_init(dir.join("vault")).unwrap();
    let mut d = Device::open(common::demo_drive(dir, "A")).unwrap();
    let id = sync::pull(&vault, &mut d, &PullOptions::default(), &Ctx::silent()).unwrap().snapshot.unwrap().id;
    let pdb = vault.load_snapshot(&id).unwrap().files.into_iter().find(|f| f.path == paths::EXPORT_PDB).unwrap();
    (vault, pdb.hash.unwrap())
}

fn copy(vault: &Vault, dest: &Path, opts: &CopyOptions) -> locallibrary::Result<CopyReport> {
    offsite::copy(vault, dest, opts, &Ctx::silent())
}

#[test]
fn a_new_copy_needs_the_folder_it_goes_in() {
    let dir = tempfile::tempdir().unwrap();
    let (vault, _) = pulled(dir.path());
    let unmounted = dir.path().join("Volumes/NAS");
    let err = copy(&vault, &unmounted.join("locallibrary"), &CopyOptions::default()).unwrap_err();
    // The vault names the folder as the computer resolves it (/private/var for /var on macOS).
    let want = "NAS, the folder to make the copy in (is its disk or share mounted?)";
    assert!(matches!(&err, Error::NotFound(what) if what.ends_with(want)), "{err}");
    assert!(!unmounted.exists());
}

#[test]
fn verifying_a_copy_copies_again_a_file_that_changed_there() {
    let dir = tempfile::tempdir().unwrap();
    let (vault, pdb) = pulled(dir.path());
    let dest = dir.path().join("copy");
    copy(&vault, &dest, &CopyOptions::default()).unwrap();
    let copied = Vault::open(&dest).unwrap();
    let good = fs::read(copied.object_path(&pdb)).unwrap();
    let mut bad = good.clone();
    bad[100] ^= 0xFF;
    fs::write(copied.object_path(&pdb), &bad).unwrap();

    let r = copy(&vault, &dest, &CopyOptions::default()).unwrap();
    assert_eq!(r.objects_repaired, 0, "without verifying, the size alone vouches for it");
    let r = copy(&vault, &dest, &CopyOptions { verify: true, ..Default::default() }).unwrap();
    assert_eq!((r.objects_repaired, r.objects_copied), (1, 1));
    assert!(r.complete);
    assert_eq!(fs::read(copied.object_path(&pdb)).unwrap(), good);
}

#[test]
fn a_file_missing_from_the_vault_leaves_its_snapshot_out() {
    let dir = tempfile::tempdir().unwrap();
    let (vault, pdb) = pulled(dir.path());
    fs::remove_file(vault.object_path(&pdb)).unwrap();
    let dest = dir.path().join("copy");

    let r = copy(&vault, &dest, &CopyOptions::default()).unwrap();
    assert!(!r.complete);
    assert_eq!(r.problems.len(), 1, "{:?}", r.problems);
    assert!(r.problems[0].contains(&format!("{} is missing from the vault", paths::EXPORT_PDB)), "{:?}", r.problems);
    assert!(Vault::open(&dest).unwrap().snapshot_ids().unwrap().is_empty());
}
