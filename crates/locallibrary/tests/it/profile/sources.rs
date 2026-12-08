//! Where a profile is read from: the drives named (each holding an export), else the mounted
//! drives the vault's registry says are the DJ's, and the vault's exports named. With neither
//! a drive nor a vault there's nothing to read.

use crate::common::{self, path};

use locallibrary::Error;
use locallibrary::api::{self, ProfileRequest};
use locallibrary::error::Reason;
use locallibrary::progress::Ctx;
use locallibrary::vault::Vault;

/// Without rekordbox's collection on this computer, which a test's profile would read otherwise.
fn profile(vault: Option<&Vault>, req: &ProfileRequest) -> locallibrary::Result<api::ProfileView> {
    api::profile(vault, &ProfileRequest { no_analysis: true, no_collection: true, ..req.clone() }, &Ctx::silent())
}

/// The names of the drives a profile read.
fn drives_read(view: &api::ProfileView) -> Vec<String> {
    view.report.sources.iter().filter(|s| s.kind == "drive").map(|s| s.name.clone()).collect()
}

/// Mounted drives count only when the registry has them, once it has any; with no drive and no
/// vault, the profile is refused.
#[test]
fn the_djs_drives_are_the_ones_the_registry_knows() {
    let dir = tempfile::tempdir().unwrap();
    let volumes = dir.path().join("volumes");
    std::fs::create_dir(&volumes).unwrap();
    locallibrary::testing::volumes_on_this_thread(Some(vec![volumes.clone()]));
    let err = profile(None, &ProfileRequest::default()).expect_err("nothing to read");
    assert_eq!(err.reason(), Some(Reason::NoVault), "{err}");

    let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
    let main = common::demo_drive(&volumes, "Main");
    common::demo_drive(&volumes, "Borrowed");
    let mut everything = drives_read(&profile(Some(&vault), &ProfileRequest::default()).unwrap());
    everything.sort();
    assert_eq!(everything, ["Borrowed", "Main"], "an empty registry takes every mounted drive");
    common::adopt(Some(&vault), &main, "Main");
    assert_eq!(drives_read(&profile(Some(&vault), &ProfileRequest::default()).unwrap()), ["Main"]);
}

/// A drive named must hold an export, and an export named must be in the vault.
#[test]
fn named_sources_must_be_there() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
    let blank = dir.path().join("Blank");
    std::fs::create_dir(&blank).unwrap();
    let err = profile(None, &ProfileRequest { drives: vec![path(&blank)], ..Default::default() }).err().unwrap();
    assert!(err.to_string().contains("has no rekordbox export"), "{err}");

    let main = common::demo_drive(dir.path(), "Main");
    let named = |exports: Vec<String>| ProfileRequest { drives: vec![path(&main)], exports, ..Default::default() };
    let err = profile(Some(&vault), &named(vec!["Nope".into()])).err().unwrap();
    assert!(matches!(&err, Error::NotFound(m) if m.contains("Nope")), "{err}");
    let pull = api::PullRequest { drive: path(&main), ..Default::default() };
    api::pull(&vault, &pull, &Ctx::silent()).unwrap();
    let twice = ProfileRequest { drives: vec![path(&main), path(&main)], ..Default::default() };
    assert_eq!(drives_read(&profile(Some(&vault), &twice).unwrap()), ["Main"], "read once");
    assert!(profile(Some(&vault), &named(vec!["Main".into()])).is_ok());
}
