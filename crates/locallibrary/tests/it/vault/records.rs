//! The vault's own records: opening one, its exports, forgotten snapshots and its size.

use crate::common;

use indexmap::IndexMap;
use std::fs;

use locallibrary::device::Device;
use locallibrary::error::Reason;
use locallibrary::progress::Ctx;
use locallibrary::sync::{self, PullOptions};
use locallibrary::vault::Vault;
use locallibrary::{Error, Hash};

#[test]
fn only_a_vault_this_version_can_read_is_opened() {
    let dir = tempfile::tempdir().unwrap();
    let err = Vault::open(dir.path()).unwrap_err();
    assert!(matches!(&err, Error::NotFound(what) if what.starts_with("no locallibrary vault at ")), "{err}");
    assert!(Vault::open_existing(dir.path()).unwrap().is_none());

    let root = dir.path().join("vault");
    Vault::open_or_init(&root).unwrap();
    let meta = root.join("vault.json");
    let mut json: serde_json::Value = serde_json::from_slice(&fs::read(&meta).unwrap()).unwrap();
    json["format"] = 999.into();
    fs::write(&meta, json.to_string()).unwrap();
    let err = Vault::open(&root).unwrap_err();
    assert!(
        err.to_string().starts_with("vault format 999 is newer than this version of locallibrary supports"),
        "{err}"
    );
    assert!(Vault::open_existing(&root).is_err(), "there, but too new to read");
}

#[test]
fn a_library_keeps_a_name() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
    let lib = vault.create_export("Main").unwrap();
    assert!(matches!(vault.rename_export(lib.id, "  "), Err(Error::Invalid(_))));
    assert_eq!(vault.exports().unwrap()[0].name, "Main");
}

#[test]
fn the_latest_snapshot_stays_and_history_passes_over_forgotten_ones() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
    let mut d = Device::open(common::demo_drive(dir.path(), "Main")).unwrap();
    let mut ids: Vec<Hash> = Vec::new();
    for title in ["", "Second", "Third"] {
        if !title.is_empty() {
            common::export_new_track(d.root(), "New", title);
        }
        let r = sync::pull(&vault, &mut d, &PullOptions::default(), &Ctx::silent()).unwrap();
        ids.push(r.snapshot.unwrap().id);
    }
    let err = vault.forget_snapshots(&[ids[2]]).unwrap_err();
    assert_eq!(err.reason(), Some(Reason::SnapshotKept), "{err}");

    vault.forget_snapshots(&[ids[1]]).unwrap();
    let lib = vault.exports().unwrap().remove(0);
    let history: Vec<Hash> = vault.history(&lib, None).unwrap().into_iter().map(|s| s.id).collect();
    assert_eq!(history, [ids[2], ids[0]]);
    assert_eq!(vault.history(&lib, Some(1)).unwrap().len(), 1);
}

#[test]
fn stats_count_each_stored_file_once() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
    let mut d = Device::open(common::demo_drive(dir.path(), "Main")).unwrap();
    let r = sync::pull(&vault, &mut d, &PullOptions::default(), &Ctx::silent()).unwrap();
    let snap = vault.load_snapshot(&r.snapshot.unwrap().id).unwrap();
    let objects: IndexMap<Hash, u64> = snap.files.iter().map(|f| (f.hash.unwrap(), f.size)).collect();

    let stats = vault.stats().unwrap();
    assert_eq!((stats.exports, stats.snapshots, stats.drives), (1, 1, 1));
    assert_eq!((stats.objects, stats.object_bytes), (objects.len(), objects.values().sum()));
}
