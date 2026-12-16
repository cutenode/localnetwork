//! Snapshots' details come from `snapshots.idx` when it has them, which changes no answer.

use crate::common::{self, path};

use std::fs;

use locallibrary::api::{self, DiffRequest, HistoryRequest, PullRequest};
use locallibrary::progress::Ctx;
use locallibrary::vault::Vault;

/// Deleting `snapshots.idx` changes nothing a command answers: an export's log, a pull with nothing
/// new, a diff of the export against the drive, and a check of the vault.
#[test]
fn deleting_the_index_changes_no_answer() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("vault");
    let ctx = Ctx::silent();
    let main = common::demo_drive(dir.path(), "Main");
    let pull = |vault: &Vault| api::pull(vault, &PullRequest { drive: path(&main), ..Default::default() }, &ctx);
    let vault = Vault::open_or_init(&root).unwrap();
    let first = PullRequest { drive: path(&main), export: Some("Home".into()), new_export: true, ..Default::default() };
    api::pull(&vault, &first, &ctx).unwrap();
    common::add_history(&main, "HISTORY 001", &[1]);
    pull(&vault).unwrap();

    let answers = || {
        let vault = Vault::open(&root).unwrap();
        let diff = DiffRequest { left: "Home".into(), right: path(&main), playlist: None };
        serde_json::json!({
            "log": api::history(&vault, &HistoryRequest { export: "Home".into(), limit: None }).unwrap(),
            "pull": pull(&vault).unwrap(),
            "diff": api::diff(Some(&vault), &diff).unwrap(),
            "verify": vault.verify(&ctx).unwrap(),
        })
    };
    let index = root.join("snapshots.idx");
    assert!(index.is_file());
    let indexed = answers();
    assert_eq!(indexed["log"].as_array().unwrap().len(), 2, "{indexed}");
    fs::remove_file(&index).unwrap();
    assert_eq!(answers(), indexed);
    assert!(index.is_file(), "rebuilt as snapshots are read");
}
