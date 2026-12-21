//! Requests about what the vault keeps: exports by name, the history lists it archived for a
//! drive's export, copies of the vault elsewhere and its garbage, comparing against a library,
//! and the player models remembered for the check.

use crate::common::{self, path};

use std::path::Path;

use locallibrary::Error;
use locallibrary::api::{self, DriveRef};
use locallibrary::error::Reason;
use locallibrary::progress::Ctx;
use locallibrary::vault::Vault;

/// A vault with Main saved in the export Home, after a player recorded a history list on it.
fn saved(dir: &Path) -> (Vault, std::path::PathBuf) {
    let vault = Vault::open_or_init(dir.join("vault")).unwrap();
    let main = common::demo_drive(dir, "Main");
    common::add_history(&main, "HISTORY 001", &[1]);
    let pull =
        api::PullRequest { drive: path(&main), export: Some("Home".into()), new_export: true, ..Default::default() };
    api::pull(&vault, &pull, &Ctx::silent()).unwrap();
    (vault, main)
}

/// A library that isn't there is refused naming the ones that are, or saying there are none.
#[test]
fn an_unknown_library_names_the_ones_there_are() {
    let dir = tempfile::tempdir().unwrap();
    let empty = Vault::open_or_init(dir.path().join("empty")).unwrap();
    let rename = |vault: &Vault| {
        api::export_rename(vault, &api::RenameExport { export: "Club".into(), name: "Clubs".into() }).unwrap_err()
    };
    assert!(rename(&empty).to_string().contains("it has no exports yet"), "{}", rename(&empty));
    let (vault, _) = saved(dir.path());
    assert!(rename(&vault).to_string().contains("it has \"Home\""), "{}", rename(&vault));
    let renamed = api::export_rename(&vault, &api::RenameExport { export: "home".into(), name: "House".into() });
    assert_eq!(renamed.unwrap().name, "House");
}

/// The history lists on a drive, and those the vault archived for the drive's export.
#[test]
fn history_lists_on_the_drive_and_in_the_vault() {
    let dir = tempfile::tempdir().unwrap();
    let (vault, main) = saved(dir.path());
    let on_drive = api::drive_history(&DriveRef { drive: path(&main) }).unwrap();
    assert_eq!(on_drive.lists.iter().map(|l| l.name.as_str()).collect::<Vec<_>>(), ["HISTORY 001"]);
    let by_drive = api::HistoryArchiveRequest { export: None, drive: Some(path(&main)) };
    let archive = api::history_archive(&vault, &by_drive, &Ctx::silent()).unwrap();
    assert_eq!(archive.lists.iter().map(|a| a.list.name.as_str()).collect::<Vec<_>>(), ["HISTORY 001"]);
    let unknown = api::HistoryArchiveRequest { export: Some("Club".into()), drive: None };
    assert!(matches!(api::history_archive(&vault, &unknown, &Ctx::silent()), Err(Error::NotFound(_))));
}

/// A copy of the vault is made and listed as up to date; collecting garbage is planned first,
/// needs the vault to apply, and leaves nothing to collect.
#[test]
fn the_vault_is_copied_and_its_garbage_collected() {
    let dir = tempfile::tempdir().unwrap();
    let (vault, _) = saved(dir.path());
    let copy = dir.path().join("copy");
    let req = api::VaultCopyRequest { path: copy.clone(), options: Default::default() };
    let report = api::vault_copy(&vault, &req, &Ctx::silent()).unwrap();
    assert_eq!(report.snapshots, 1);
    let copies = api::vault_copies(&vault).unwrap();
    assert_eq!(copies.len(), 1);
    assert!(copies[0].available && copies[0].up_to_date == Some(true));

    let plan = api::vault_gc_plan(&vault).unwrap();
    assert!(plan.dry_run);
    let err = plan.apply(None, &Ctx::silent()).unwrap_err();
    assert!(err.to_string().contains("needs the vault"), "{err}");
    plan.apply(Some(&vault), &Ctx::silent()).unwrap();
    assert!(api::vault_gc_plan(&vault).unwrap().noop);
}

/// A drive is compared against a library by its name, which must have a snapshot; a snapshot
/// needs the vault.
#[test]
fn a_drive_is_compared_against_a_library_by_name() {
    let dir = tempfile::tempdir().unwrap();
    locallibrary::testing::volumes_on_this_thread(Some(vec![dir.path().join("volumes")]));
    let (vault, main) = saved(dir.path());
    let diff = |vault: Option<&Vault>, left: &str| {
        api::diff(vault, &api::DiffRequest { left: left.into(), right: path(&main), playlist: None })
    };
    assert!(diff(Some(&vault), "Home").unwrap().is_empty());
    let err = diff(None, "snapshot:abcd").unwrap_err();
    assert!(err.to_string().contains("there is no vault"), "{err}");
    let err = diff(Some(&vault), "Nowhere").unwrap_err();
    assert!(matches!(err, Error::NotFound(_)), "{err}");
}

/// The check needs a drive, each named once; player models are remembered for a library that's
/// in the vault, and at least one is given.
#[test]
fn the_check_and_its_player_models() {
    let dir = tempfile::tempdir().unwrap();
    let (vault, main) = saved(dir.path());
    let check = |drives: Vec<String>| {
        api::check(Some(&vault), &api::CheckRequest { drives, options: Default::default() }, &Ctx::silent())
    };
    assert!(check(Vec::new()).is_err());
    assert!(check(vec![path(&main), path(&main)]).unwrap_err().to_string().contains("listed twice"));

    let set = |models: &[&str], library: Option<&str>| api::SetPlayers {
        models: models.iter().map(|m| m.to_string()).collect(),
        export: library.map(Into::into),
    };
    let err = api::players_set_plan(Some(&vault), &set(&["CDJ-3000"], Some("Club"))).unwrap_err();
    assert_eq!(err.reason(), Some(Reason::UnknownExport), "{err}");
    assert!(
        api::players_set_plan(Some(&vault), &set(&[], None)).unwrap_err().to_string().contains("at least one model")
    );
    api::players_set(&vault, &set(&["cdj-3000"], Some("Home"))).unwrap();
    let shown = api::players_show(&vault).unwrap();
    assert_eq!(shown.exports[0].models, ["CDJ-3000"]);
    assert_eq!(shown.exports[0].name.as_deref(), Some("Home"));
}
