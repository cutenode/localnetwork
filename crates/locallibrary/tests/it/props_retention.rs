//! Pruning a vault's snapshots when it can't go ahead: an export named that the vault doesn't
//! have, a cancel while it reads what snapshots hold, vault records it can't read, and another
//! write holding the vault. Each stops with nothing removed; the library is found by its name
//! in any case, with spaces around it.

use crate::common;

use std::fs;
use std::path::Path;

use hegel::TestCase;
use hegel::generators as gs;
use locallibrary::device::Device;
use locallibrary::progress::Ctx;
use locallibrary::retention::{self, PruneOptions};
use locallibrary::sync::{self, PullOptions};
use locallibrary::vault::Vault;
use locallibrary::{CancelToken, Error};

/// The vault records a draw damages: files by name, a snapshot's record, or only the list of
/// files in it.
const RECORDS: &[&str] = &["exports.json", "labels.json", "drives.json", "snapshot", "snapshot files"];

fn pull(vault: &Vault, root: &Path) {
    sync::pull(vault, &mut Device::open_export(root).unwrap(), &PullOptions::default(), &Ctx::silent()).unwrap();
}

/// Pruning named a library the vault lacks, cancelled, refused the vault's lock or unable to read
/// a vault record stops, and the vault keeps every snapshot.
#[hegel::test(test_cases = 3)]
#[hegel::explicit_test_case(pad = " ", record = "exports.json", by_name = false)]
#[hegel::explicit_test_case(pad = " ", record = "labels.json", by_name = true)]
#[hegel::explicit_test_case(pad = " ", record = "drives.json", by_name = false)]
#[hegel::explicit_test_case(pad = " ", record = "snapshot", by_name = true)]
#[hegel::explicit_test_case(pad = " ", record = "snapshot files", by_name = false)]
fn prop_pruning_that_cant_go_ahead_removes_nothing(tc: TestCase) {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
    let root = common::bigger_drive(dir.path(), "A");
    // Adopted, so the vault remembers the state the drive was last seen in.
    Device::open_export(&root).unwrap().adopt(Some("A")).unwrap();
    pull(&vault, &root);
    common::export_new_track(&root, "Later", "Second");
    pull(&vault, &root);
    let name = vault.exports().unwrap()[0].name.clone();
    let ids = || {
        let mut ids = vault.snapshot_ids().unwrap();
        ids.sort_by_key(|h| h.to_hex());
        ids
    };
    let all = ids();
    let pad = tc.draw(gs::sampled_from(vec!["", " ", "  \t"]));
    let named = |library: &str| PruneOptions {
        keep_last: Some(1),
        export: Some(format!("{pad}{library}{pad}")),
        ..Default::default()
    };

    let unknown = retention::plan(&vault, &named("Nowhere"), &Ctx::silent()).unwrap_err();
    assert!(matches!(&unknown, Error::NotFound(m) if m.contains("\"Nowhere\"")), "{unknown}");
    // Cancelled once it reads the snapshot it would remove, to see what history lists it holds.
    let cancel = CancelToken::new();
    cancel.cancel();
    let stopped = retention::plan(&vault, &named(&name), &Ctx { cancel, ..Ctx::silent() });
    assert!(matches!(stopped, Err(Error::Cancelled)), "{stopped:?}");
    let plan = retention::plan(&vault, &named(&name), &Ctx::silent()).unwrap();
    assert_eq!(plan.removed_snapshots, 1);
    {
        let _other_write = vault.lock().unwrap();
        let held = retention::apply(&vault, &plan);
        assert!(matches!(held, Err(Error::Locked(_))), "{held:?}");
    }
    assert_eq!(ids(), all, "nothing removed");

    // A vault record that can't be read stops the plan.
    let record = tc.draw(gs::sampled_from(RECORDS.to_vec()));
    let removed = &plan.exports[0].removed[0];
    let manifest = vault.root().join("snapshots").join(format!("{}.json", removed.id.to_hex()));
    match record {
        "snapshot" => fs::write(&manifest, b"{ not json").unwrap(),
        "snapshot files" => {
            let mut json: serde_json::Value = serde_json::from_slice(&fs::read(&manifest).unwrap()).unwrap();
            json["files"] = serde_json::json!("not a list");
            fs::write(&manifest, serde_json::to_vec(&json).unwrap()).unwrap();
        }
        file => fs::write(vault.root().join(file), b"{ not json").unwrap(),
    }
    let by_name = tc.draw(gs::booleans());
    let opts = match by_name {
        true => named(&name),
        false => PruneOptions { keep_last: Some(1), ..Default::default() },
    };
    let e = retention::plan(&vault, &opts, &Ctx::silent()).unwrap_err();
    assert!(matches!(e, Error::Parse { .. }), "{record}: {e}");
    assert_eq!(ids(), all);
}
