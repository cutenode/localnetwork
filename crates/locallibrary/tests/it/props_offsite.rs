//! A vault's history pruned and copied elsewhere, from drawn sequences of pulls (new exports and
//! history lists between them), labels and damage. Pruning keeps exactly what its plan says and
//! every history list the vault has seen; a copy holds the vault's snapshots and files
//! byte for byte, is brought up to date incrementally, leaves out what's damaged rather than
//! copying it broken, and refuses to go over a copy written to since.

use crate::common;

use std::collections::BTreeSet;
use std::fs;

use hegel::TestCase;
use hegel::generators as gs;
use locallibrary::device::Device;
use locallibrary::offsite::{self, CopyOptions};
use locallibrary::progress::Ctx;
use locallibrary::retention::{self, KeepReason, PruneOptions};
use locallibrary::sync::{self, PullOptions};
use locallibrary::vault::Vault;
use locallibrary::{Error, Hash, plays};

fn ids(vault: &Vault) -> BTreeSet<Hash> {
    vault.snapshot_ids().unwrap().into_iter().collect()
}

/// Every history list in any of the vault's snapshots, by identity.
fn lists(vault: &Vault) -> BTreeSet<String> {
    let archive = plays::archive(vault, None, &Ctx::silent()).unwrap();
    archive.lists.iter().map(|a| a.list.fingerprint()).collect()
}

fn manifest(vault: &Vault, id: &Hash) -> Vec<u8> {
    fs::read(vault.root().join("snapshots").join(format!("{}.json", id.to_hex()))).unwrap()
}

/// The stored files, by hash and size, as found on disk.
fn objects(vault: &Vault) -> BTreeSet<(Hash, u64)> {
    walkdir::WalkDir::new(vault.root().join("objects"))
        .into_iter()
        .map(Result::unwrap)
        .filter(|e| e.file_type().is_file())
        .filter_map(|e| {
            let shard = e.path().parent()?.file_name()?.to_string_lossy().into_owned();
            let hash: Hash = format!("{shard}{}", e.file_name().to_string_lossy()).parse().ok()?;
            Some((hash, e.metadata().unwrap().len()))
        })
        .collect()
}

/// A vault holding a drive's export as pulled `pulls` times, the drive changing in between.
#[hegel::test_helper]
fn pulled(tc: &TestCase, dir: &std::path::Path) -> Vault {
    let vault = Vault::open_or_init(dir.join("vault")).unwrap();
    let root = common::bigger_drive(dir, "Main");
    let mut d = Device::open_export(&root).unwrap();
    d.adopt(Some("Main")).unwrap();
    for n in 0..tc.draw(gs::integers::<usize>().min_value(1).max_value(5)) {
        match tc.draw(gs::integers::<u8>().max_value(2)) {
            0 => {
                common::export_new_track(&root, "New", &format!("Export {n}"));
            }
            1 => common::add_history(&root, &format!("HISTORY {n:03}"), &[1 + n as u32]),
            _ => {}
        }
        let mut d = Device::open_export(&root).unwrap();
        sync::pull(&vault, &mut d, &PullOptions::default(), &Ctx::silent()).unwrap();
    }
    vault
}

#[hegel::test(test_cases = 8)]
fn prop_pruning_removes_exactly_its_plan_and_keeps_every_history_list(tc: TestCase) {
    let dir = tempfile::tempdir().unwrap();
    let vault = pulled(&tc, dir.path());
    let all: Vec<Hash> = ids(&vault).into_iter().collect();
    for id in all.iter().filter(|_| tc.draw(gs::weighted_booleans(0.2))) {
        vault.add_label(id, &format!("keep {}", id.short())).unwrap();
    }
    let heard = lists(&vault);
    let opts = PruneOptions { keep_last: Some(tc.draw(gs::integers::<usize>().max_value(2))), ..Default::default() };
    let plan = retention::plan(&vault, &opts, &Ctx::silent()).unwrap();
    assert!(plan.dry_run);
    assert_eq!(ids(&vault).len(), all.len(), "planning changes nothing");
    let lib = &plan.exports[0];
    let kept: BTreeSet<Hash> = lib.kept.iter().map(|k| k.snapshot.id).collect();
    let removed: BTreeSet<Hash> = lib.removed.iter().map(|s| s.id).collect();
    assert!(kept.is_disjoint(&removed));
    assert_eq!(kept.union(&removed).copied().collect::<BTreeSet<_>>(), ids(&vault));
    assert!(lib.kept.iter().all(|k| !k.reasons.is_empty()));
    let head = vault.exports().unwrap()[0].head.unwrap();
    assert!(lib.kept.iter().any(|k| k.snapshot.id == head && k.reasons.contains(&KeepReason::Latest)));
    for k in &lib.kept {
        assert_eq!(
            k.reasons.contains(&KeepReason::Label),
            !vault.labels_by_snapshot().unwrap().get(&k.snapshot.id).is_none_or(Vec::is_empty)
        );
    }
    assert_eq!(plan.removed_snapshots, removed.len());

    let done = retention::apply(&vault, &plan).unwrap();
    assert_eq!(ids(&vault), kept);
    assert_eq!(done.removed_objects, plan.removed_objects, "the plan said what would be freed");
    assert_eq!(lists(&vault), heard, "every history list is still in some snapshot");
    let verified = vault.verify(&Ctx::silent()).unwrap();
    assert!(verified.corrupt.is_empty() && verified.missing.is_empty(), "{verified:?}");
    // Pruned again with the same policy, nothing more goes.
    let again = retention::plan(&vault, &opts, &Ctx::silent()).unwrap();
    assert_eq!(again.removed_snapshots, 0);
}

#[hegel::test(test_cases = 4)]
fn prop_a_copy_holds_the_vault_and_catches_up_incrementally(tc: TestCase) {
    let dir = tempfile::tempdir().unwrap();
    let vault = pulled(&tc, dir.path());
    let dest = dir.path().join("NAS");
    let first = offsite::copy(&vault, &dest, &CopyOptions::default(), &Ctx::silent()).unwrap();
    assert!(first.complete && first.problems.is_empty());
    let copy = Vault::open(&dest).unwrap();
    assert_eq!(copy.id().unwrap(), vault.id().unwrap());
    assert_eq!(ids(&copy), ids(&vault));
    for id in ids(&vault) {
        assert_eq!(manifest(&copy, &id), manifest(&vault, &id));
    }
    let stored = objects(&vault);
    assert_eq!(objects(&copy), stored);
    assert_eq!(first.objects_copied, stored.len());
    let status = offsite::copies(&vault).unwrap();
    assert_eq!((status.len(), status[0].available, status[0].up_to_date), (1, true, Some(true)));
    assert_eq!(offsite::marker(&dest).unwrap().unwrap().vault, vault.id().unwrap());

    // Once up to date, copying again copies nothing.
    let again = offsite::copy(
        &vault,
        &dest,
        &CopyOptions { verify: tc.draw(gs::booleans()), ..Default::default() },
        &Ctx::silent(),
    )
    .unwrap();
    assert_eq!((again.objects_copied, again.snapshots_copied, again.objects_repaired), (0, 0, 0));

    // The vault moves on; a dry run says what the copy then does.
    let root = dir.path().join("Main");
    common::export_new_track(&root, "Later", "Export");
    sync::pull(&vault, &mut Device::open_export(&root).unwrap(), &PullOptions::default(), &Ctx::silent()).unwrap();
    let prune = tc.draw(gs::booleans());
    if prune {
        let plan = retention::plan(&vault, &PruneOptions { keep_last: Some(1), ..Default::default() }, &Ctx::silent())
            .unwrap();
        retention::apply(&vault, &plan).unwrap();
    }
    let mirror = tc.draw(gs::booleans());
    let opts = CopyOptions { mirror, ..Default::default() };
    let dry = offsite::copy(&vault, &dest, &CopyOptions { dry_run: true, ..opts.clone() }, &Ctx::silent()).unwrap();
    let real = offsite::copy(&vault, &dest, &opts, &Ctx::silent()).unwrap();
    assert_eq!(
        (dry.objects_copied, dry.bytes_copied, dry.snapshots_copied),
        (real.objects_copied, real.bytes_copied, real.snapshots_copied)
    );
    assert_eq!((dry.removed_snapshots, dry.removed_objects), (real.removed_snapshots, real.removed_objects));
    assert!(real.snapshots_copied >= 1);
    match mirror {
        true => assert_eq!(ids(&copy), ids(&vault)),
        false => assert!(ids(&copy).is_superset(&ids(&vault))),
    }
    assert_eq!(copy.exports().unwrap()[0].head, vault.exports().unwrap()[0].head);

    // Written to since (a label, as `--vault` would add), it's only copied over when forced.
    let any = *ids(&copy).iter().next().unwrap();
    copy.add_label(&any, "on the NAS").unwrap();
    let refused = offsite::copy(&vault, &dest, &CopyOptions::default(), &Ctx::silent()).unwrap_err();
    assert!(matches!(refused.inner(), Error::Conflict(_)), "{refused}");
    offsite::copy(&vault, &dest, &CopyOptions { force: true, ..Default::default() }, &Ctx::silent()).unwrap();

    // A file damaged in the vault isn't copied: its snapshots are left out, the rest go.
    let (h, _) = *objects(&vault).iter().next().unwrap();
    let fresh = dir.path().join("Disk");
    fs::remove_file(vault.object_path(&h)).unwrap();
    fs::write(vault.object_path(&h), b"rotten").unwrap();
    let r = offsite::copy(&vault, &fresh, &CopyOptions::default(), &Ctx::silent()).unwrap();
    assert!(!r.complete && !r.problems.is_empty());
    let left_out: BTreeSet<Hash> = ids(&vault)
        .into_iter()
        .filter(|s| vault.load_snapshot(s).unwrap().files.iter().any(|f| f.hash == Some(h)))
        .collect();
    let fresh_copy = Vault::open(&fresh).unwrap();
    assert!(ids(&fresh_copy).is_disjoint(&left_out));
    assert_eq!(ids(&fresh_copy).len() + left_out.len(), ids(&vault).len());
    assert!(!fresh_copy.has_object(&h));
}

/// A copy goes only where it can: not inside the vault or around it, not over another vault or a
/// folder of other things, not under a folder that isn't there (an unmounted share). Over a copy
/// of it, a stored file that rotted there is put right when verifying.
#[hegel::test(test_cases = 4)]
fn prop_a_copy_goes_only_where_it_can_and_puts_rot_right(tc: TestCase) {
    let dir = tempfile::tempdir().unwrap();
    let vault = pulled(&tc, dir.path());
    let silent = Ctx::silent();
    let opts = CopyOptions { verify: true, ..Default::default() };
    let refused = |dest: &std::path::Path| offsite::copy(&vault, dest, &opts, &silent).unwrap_err().to_string();
    assert!(refused(&vault.root().join("inside")).contains("can't be inside one another"));
    assert!(refused(dir.path()).contains("can't be inside one another"));
    let other = Vault::open_or_init(dir.path().join("other")).unwrap();
    assert!(refused(other.root()).contains("holds a different vault"));
    let notes = dir.path().join("notes");
    fs::create_dir_all(&notes).unwrap();
    fs::write(notes.join("todo.txt"), b"x").unwrap();
    assert!(refused(&notes).contains("isn't empty and isn't a copy of this vault"));
    assert!(refused(&dir.path().join("unmounted/share/copy")).contains("is its disk or share mounted?"));
    // A copy cut off after its folders and before `vault.json` is finished, unless something
    // else got into them.
    let cut_off = dir.path().join("cut-off");
    for d in ["objects", "snapshots"] {
        fs::create_dir_all(cut_off.join(d)).unwrap();
    }
    fs::write(cut_off.join(format!("{}vault.json", locallibrary::paths::TEMP_PREFIX)), b"{\"form").unwrap();
    let filled = dir.path().join("filled");
    fs::create_dir_all(filled.join("objects")).unwrap();
    fs::write(filled.join("objects/todo.txt"), b"x").unwrap();
    assert!(refused(&filled).contains("isn't empty and isn't a copy of this vault"));
    offsite::copy(&vault, &cut_off, &opts, &silent).unwrap();
    assert_eq!(Vault::open(&cut_off).unwrap().id().unwrap(), vault.id().unwrap());

    let dest = dir.path().join("copy");
    offsite::copy(&vault, &dest, &opts, &silent).unwrap();
    let rotted: Vec<Hash> =
        tc.draw(gs::subsequences(objects(&vault).into_iter().map(|(h, _)| h).collect::<Vec<_>>()).max_size(2));
    let copy = Vault::open(&dest).unwrap();
    for h in &rotted {
        common::rot(&copy.object_path(h));
    }
    let again = offsite::copy(&vault, &dest, &opts, &silent).unwrap();
    assert_eq!(again.objects_repaired, rotted.len(), "{again:?}");
    for h in &rotted {
        assert_eq!(fs::read(copy.object_path(h)).unwrap(), fs::read(vault.object_path(h)).unwrap(), "put right");
    }
}
