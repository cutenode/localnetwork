//! Which drive a request means: a name, a path (or a folder inside a drive), a name that's also a
//! folder here, and the drive a command takes when it's given none: for a job, a drive group, a
//! mix or an undo. Refusals name the drives to choose from.

use crate::common::{self, path};

use std::path::{Path, PathBuf};

use locallibrary::api::{self, DriveRef};
use locallibrary::device::{Device, dunce_canonicalize};
use locallibrary::edit::Edit;
use locallibrary::error::Reason;
use locallibrary::progress::Ctx;
use locallibrary::vault::Vault;
use locallibrary::{Error, fleet};

/// A folder of drives, the only one drives are looked for in on this thread.
fn volumes() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    locallibrary::testing::volumes_on_this_thread(Some(vec![dir.path().to_path_buf()]));
    dir
}

/// A demo drive in `dir`, adopted as `name`.
fn adopted(dir: &Path, name: &str) -> PathBuf {
    let root = common::demo_drive(dir, name);
    common::adopt(None, &root, name);
    root
}

fn vault_in(dir: &Path) -> Vault {
    Vault::open_or_init(dir.join("vault")).unwrap()
}

fn pull(vault: &Vault, root: &Path, library: &str) {
    let req =
        api::PullRequest { drive: path(root), export: Some(library.into()), new_export: true, ..Default::default() };
    api::pull(vault, &req, &Ctx::silent()).unwrap();
}

/// A folder inside a drive's export means the drive; a name that's also a folder where the
/// command runs is refused rather than guessed.
#[test]
fn a_drive_is_named_by_its_folders_and_a_name_that_is_also_a_folder_here_is_refused() {
    let dir = volumes();
    let main = adopted(dir.path(), "Main");
    let inside = api::drive_info(&DriveRef { drive: path(&main.join("Contents")) }).unwrap();
    assert_eq!(inside.root, dunce_canonicalize(&main));
    assert_eq!(inside.name.as_deref(), Some("Main"));

    // Tests run in the crate's folder, which has a `tests` folder.
    adopted(dir.path(), "tests");
    let err = api::resolve_drive("tests").unwrap_err().to_string();
    assert!(err.contains("both a folder here and the drive at"), "{err}");
    assert_eq!(api::resolve_drive("./tests").unwrap().root(), dunce_canonicalize(Path::new("tests")));
}

/// Listing drives leaves out folders without an export unless all are asked for, and a drive's
/// undo copies are listed and put back by name.
#[test]
fn drives_are_listed_and_their_undo_copies_put_back() {
    let dir = volumes();
    let main = adopted(dir.path(), "Main");
    std::fs::create_dir(dir.path().join("Blank")).unwrap();
    let names = |all| -> Vec<String> {
        api::list_drives(&api::ListDrives { all }).into_iter().map(|d| d.volume_name).collect()
    };
    assert_eq!(names(false), ["Main"]);
    assert_eq!(names(true).len(), 2);

    let main_ref = api::UndoListRequest { drive: Some("Main".into()) };
    assert!(api::undo_list(None, &main_ref).unwrap().changes.is_empty());
    common::apply(&main, &[Edit::CreatePlaylist { path: "Friday".into(), folder: false }]);
    let changes = api::undo_list(None, &main_ref).unwrap().changes;
    assert_eq!(changes.len(), 1);
    let id = changes[0].id().to_string();
    let req = api::UndoRequest { drive: Some("Main".into()), undo_copy: Some(id.clone()), force: false };
    assert_eq!(api::undo_apply(&req, &Ctx::silent()).unwrap().undo_copy.id, id);
    let playlists = Device::open(&main).unwrap().library().unwrap().playlists;
    assert!(playlists.iter().all(|p| p.name != "Friday"), "the playlist went with the undo copy");
}

/// A write that names no drive goes to every mounted rekordbox drive but archive ones, and says
/// which it left out.
#[test]
fn unnamed_writes_leave_archive_drives_out() {
    let dir = volumes();
    let vault = vault_in(dir.path());
    let (main, cold) = (adopted(dir.path(), "Main"), adopted(dir.path(), "Cold"));
    for root in [&main, &cold] {
        locallibrary::sync::register_drive(&vault, &Device::open(root).unwrap(), None).unwrap();
    }
    fleet::set_role(&vault, Device::open(&cold).unwrap().id().unwrap(), Some(fleet::Role::Archive)).unwrap();

    let (targets, left) = api::unnamed_targets(Some(&vault));
    assert_eq!(targets.iter().map(Device::name).collect::<Vec<_>>(), ["Main"]);
    assert_eq!(left, ["Cold"]);
    assert_eq!(
        api::left_out(&left).as_deref(),
        Some("left out Cold: archive and retired drives aren't taken unless named")
    );
    assert_eq!(api::left_out(&[]), None);
}

/// With several drives and nothing to choose by, the drive a command means is refused, listing
/// them; so is a drive group of drives that belong to no export, or to several.
#[test]
fn the_default_drive_and_group_are_refused_when_ambiguous() {
    let dir = volumes();
    let vault = vault_in(dir.path());
    let lonely = adopted(dir.path(), "Lonely");
    let group = api::drive_group(Some(&vault), None).unwrap();
    assert_eq!((group.export, group.drives), (None, vec![dunce_canonicalize(&lonely)]), "a group of its own");
    let err = api::drive_group(None, Some("Home")).unwrap_err();
    assert!(err.to_string().contains("there's no vault yet"), "{err}");
    assert!(matches!(api::drive_group(Some(&vault), Some("Home")), Err(Error::NotFound(_))));

    let other = adopted(dir.path(), "Other");
    let err = api::default_drive(None, "check").unwrap_err();
    assert_eq!(err.reason(), Some(Reason::ChooseDrive), "{err}");
    let listing = err.to_string();
    assert!(listing.contains("say which drive to check") && listing.contains("(no export)"), "{listing}");
    let err = api::drive_group(Some(&vault), None).unwrap_err().to_string();
    assert!(err.contains("none belongs to an export"), "{err}");

    pull(&vault, &lonely, "Home");
    pull(&vault, &other, "Away");
    let err = api::drive_group(Some(&vault), None).unwrap_err().to_string();
    assert!(err.contains("drives of 2 exports are mounted"), "{err}");
    let home = api::drive_group(Some(&vault), Some("Home")).unwrap();
    assert_eq!(home.specs(), [path(&dunce_canonicalize(&lonely))]);
    std::fs::remove_dir_all(&other).unwrap();
    let err = api::drive_group(Some(&vault), Some("Away")).unwrap_err();
    assert!(matches!(&err, Error::NotFound(m) if m.contains("a mounted drive of export \"Away\"")), "{err}");
}

/// A mix is matched against the only mounted rekordbox drive, or the one named.
#[test]
fn the_drive_a_mix_is_matched_against() {
    let dir = volumes();
    assert!(matches!(api::mix_drive(None), Err(Error::NotFound(_))));
    let main = adopted(dir.path(), "Main");
    assert_eq!(api::mix_drive(None).unwrap().root(), dunce_canonicalize(&main));
    adopted(dir.path(), "Other");
    let err = api::mix_drive(None).unwrap_err();
    assert_eq!(err.reason(), Some(Reason::ChooseDrive), "{err}");
    assert_eq!(api::mix_drive(Some("Other")).unwrap().name(), "Other");
}

/// A mix's tracks are looked for on every mounted export and every rekordbox drive linked to
/// none, or only on the one named. With none plugged in, the drives to plug in are named.
#[test]
fn the_drives_a_mix_is_looked_for_on() {
    let dir = volumes();
    let home = tempfile::tempdir().unwrap();
    let vault = vault_in(home.path());
    locallibrary::testing::vault_root_on_this_thread(Some(vault.root().to_path_buf()));
    let names = |found: Vec<(Device, Option<String>)>| -> Vec<(String, Option<String>)> {
        found.into_iter().map(|(d, export)| (d.name(), export)).collect()
    };
    let err = api::mix_sources(None).unwrap_err().to_string();
    assert_eq!(err, "not found: a mounted rekordbox drive (plug one in, or give its mount path)");
    // Adopted into the vault, so it knows them by name once they're gone.
    let adopted = |name| {
        let root = common::demo_drive(dir.path(), name);
        common::adopt(Some(&vault), &root, name);
        root
    };
    let (main, other) = (adopted("Main"), adopted("Other"));
    let unlinked = [("Main".to_string(), None), ("Other".to_string(), None)];
    assert_eq!(names(api::mix_sources(None).unwrap()), unlinked);
    pull(&vault, &main, "Home");
    let both = [("Main".to_string(), Some("Home".to_string())), ("Other".to_string(), None)];
    assert_eq!(names(api::mix_sources(None).unwrap()), both, "an export, then the drive linked to none");
    pull(&vault, &other, "Away");
    assert_eq!(names(api::mix_sources(Some("Away")).unwrap()), [("Other".to_string(), Some("Away".to_string()))]);
    // Archives aren't looked in unless named.
    let id = |root: &Path| Device::open(root).unwrap().id().unwrap();
    for root in [&main, &other] {
        fleet::set_role(&vault, id(root), Some(fleet::Role::Archive)).unwrap();
    }
    let err = api::mix_sources(None).unwrap_err().to_string();
    assert!(err.contains("but archive and retired ones"), "{err}");
    assert_eq!(names(api::mix_sources(Some("Main")).unwrap()), [("Main".to_string(), Some("Home".to_string()))]);

    std::fs::remove_dir_all(&main).unwrap();
    std::fs::remove_dir_all(&other).unwrap();
    let err = api::mix_sources(None).unwrap_err().to_string();
    assert_eq!(
        err,
        "not found: a mounted rekordbox drive (plug in one of Home's drives (Main) or Away's drives (Other), or give \
         a drive's mount path)"
    );
    let err = api::mix_sources(Some("Away")).unwrap_err().to_string();
    assert!(err.ends_with("a mounted drive of export \"Away\" (plug in Other)"), "{err}");
    // Once it forgets Away's drive, there's none to name.
    fleet::forget(&vault, "Other").unwrap();
    let err = api::mix_sources(Some("Away")).unwrap_err().to_string();
    assert!(err.ends_with("a mounted drive of export \"Away\""), "{err}");
    locallibrary::testing::vault_root_on_this_thread(None);
}

/// A change two copies of a drive hold is refused without one named, offering each; named, it's
/// taken back there alone.
#[test]
fn a_change_two_copies_hold_needs_its_drive_named() {
    let dir = volumes();
    let main = dunce_canonicalize(&adopted(dir.path(), "Main"));
    common::apply(&main, &[Edit::CreatePlaylist { path: "Friday".into(), folder: false }]);
    let copy = dir.path().join("Copy");
    common::copy_dir(&main, &copy);
    let copy = dunce_canonicalize(&copy);
    let id =
        api::undo_list(None, &api::UndoListRequest { drive: Some(path(&main)) }).unwrap().changes[0].id().to_string();

    let req = api::UndoRequest { drive: None, undo_copy: Some(id.clone()), force: false };
    let err = api::undo_plan(&req).unwrap_err();
    assert_eq!(err.reason(), Some(Reason::ChooseDrive), "{err}");
    assert!(err.to_string().contains(&format!("2 drives hold change {id} (")), "{err}");
    let mut offered: Vec<serde_json::Value> =
        err.detail().actions.into_iter().map(|a| a.params["drive"].clone()).collect();
    offered.sort_by_key(|d| d.to_string());
    assert_eq!(offered, [path(&copy), path(&main)]);

    api::undo_apply(&api::UndoRequest { drive: Some(path(&copy)), ..req }, &Ctx::silent()).unwrap();
    let has = |root: &Path| common::library(root).find_playlist("Friday").is_some();
    assert_eq!((has(&main), has(&copy)), (true, false));
}

/// An undo that names no drive takes the only mounted drive with something to undo, and with
/// two asks which, offering the list of what can be undone.
#[test]
fn the_drive_an_undo_means() {
    let dir = volumes();
    let undo = || api::undo_plan(&api::UndoRequest::default());
    assert!(matches!(undo(), Err(Error::NotFound(_))));
    let edit = [Edit::CreatePlaylist { path: "Friday".into(), folder: false }];
    let main = adopted(dir.path(), "Main");
    common::apply(&main, &edit);
    assert_eq!(undo().unwrap().drive, "Main");
    common::apply(&adopted(dir.path(), "Other"), &edit);
    let err = undo().unwrap_err();
    assert_eq!(err.reason(), Some(Reason::ChooseDrive), "{err}");
    let offered: Vec<Option<String>> = err.detail().actions.into_iter().map(|a| a.method).collect();
    assert_eq!(offered, [Some("undo.list".to_string())]);
    // A change no mounted drive holds isn't found, saying how to list the ones there are.
    let gone = api::undo_plan(&api::UndoRequest { undo_copy: Some("nope".into()), ..Default::default() }).unwrap_err();
    let said = "change nope on a mounted drive (`undo --list` lists them)";
    assert!(matches!(&gone, Error::NotFound(m) if m == said), "{gone}");
}

/// A drive is renamed only to a name that prints, fits, and no other drive the vault knows has
/// (in any case): that would leave every command naming either refused as ambiguous. Regression:
/// `drive rename` took escape sequences, 3,000 characters, and another drive's name.
#[test]
fn a_drive_is_renamed_only_to_a_printable_name_of_its_own() {
    let dir = volumes();
    let vault = vault_in(dir.path());
    let [_main, sd] = ["Main", "SD"].map(|n| adopted(dir.path(), n));
    for d in ["Main", "SD"] {
        locallibrary::sync::register_drive(&vault, &Device::open(dir.path().join(d)).unwrap(), None).unwrap();
    }
    let rename = |name: &str| {
        let mut d = Device::open(&sd).unwrap();
        fleet::rename(Some(&vault), &mut d, name, false).map(|r| r.name).map_err(|e| e.to_string())
    };
    assert_eq!(rename("main"), Err("\"Main\" is the name of another drive; pick another".into()));
    let control = "a drive name can't hold control characters (a line break, tab or escape)";
    assert_eq!(rename("SD\u{1b}[31mRED\nNEW"), Err(control.into()));
    let long = "x".repeat(fleet::MAX_NAME + 1);
    assert_eq!(rename(&long), Err(format!("a drive name is at most 64 characters, and this one is {}", long.len())));
    assert_eq!(rename(" sd "), Ok("sd".into()), "its own name, in another case");
    let plan = api::drive_rename_plan(&api::RenameDrive { drive: path(&sd), name: "x\ty".into(), label: false });
    assert_eq!(plan.map(drop).unwrap_err().to_string(), control, "refused before the plan is shown");
}
