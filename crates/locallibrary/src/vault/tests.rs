use super::*;
use crate::paths::FileClass;

/// An object imported from a file on the vault's own volume (a clone, where the volume has them)
/// stays as it was when that file is edited in place, as a tag editor does.
#[test]
fn an_object_keeps_its_bytes_when_the_file_it_came_from_is_edited() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
    let src = dir.path().join("a.mp3");
    fs::write(&src, b"the audio").unwrap();
    let (hash, new) = vault.import_file(&src, None, &Ctx::silent()).unwrap();
    assert!(new);
    assert_eq!(hash, Hash::of(b"the audio"));
    let mut opened = fs::File::options().write(true).open(&src).unwrap();
    std::io::Write::write_all(&mut opened, b"TAG").unwrap();
    drop(opened);
    assert_eq!(fs::read(vault.object_path(&hash)).unwrap(), b"the audio");
}

#[test]
fn init_import_snapshot_history_gc() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("s")).unwrap();
    let _lock = vault.lock().unwrap();
    assert!(matches!(vault.lock(), Err(Error::Locked(_))));

    let src = dir.path().join("a.bin");
    fs::write(&src, b"abc").unwrap();
    let (h, new) = vault.import_file(&src, None, &Ctx::silent()).unwrap();
    assert!(new);
    assert_eq!(vault.import_file(&src, Some(h), &Ctx::silent()).unwrap(), (h, false));
    let orphan = vault.import_bytes(b"orphan").unwrap();

    let lib = vault.create_export("Main").unwrap();
    assert!(vault.create_export("main").is_err());
    let entry = FileEntry { path: "Contents/a.mp3".into(), size: 3, mtime: 0, class: FileClass::Audio, hash: Some(h) };
    let mk = |parents: Vec<Hash>, msg: &str| Snapshot {
        id: Hash::of(b""),
        export_id: lib.id,
        parents,
        created: loclib_model::timestamp::now(),
        message: Some(msg.into()),
        source: None,
        fingerprint: Hash::of(msg.as_bytes()),
        summary: LibrarySummary::default(),
        lineage: vec![],
        files: vec![entry.clone()],
        min_reader: crate::vault::MANIFEST_READER,
    };
    let s1 = vault.save_snapshot(mk(vec![], "one")).unwrap();
    let s2 = vault.save_snapshot(mk(vec![s1.id], "two")).unwrap();
    vault.set_head(lib.id, s2.id).unwrap();
    let lib = vault.find_export("MAIN").unwrap().unwrap();
    let hist = vault.history(&lib, None).unwrap();
    assert_eq!(hist.iter().map(|s| s.message.clone().unwrap()).collect::<Vec<_>>(), ["two", "one"]);
    assert!(vault.is_ancestor(&s1.id, &s2.id).unwrap());
    assert!(!vault.is_ancestor(&s2.id, &s1.id).unwrap());
    assert_eq!(vault.resolve_snapshot(&s1.id.short()).unwrap(), s1.id);

    let gc = vault.gc(false).unwrap();
    assert_eq!(gc.removed_objects, 1);
    assert!(!vault.has_object(&orphan));
    assert!(vault.has_object(&h));
    assert!(vault.verify(&Ctx::silent()).unwrap().corrupt.is_empty());
}

#[test]
fn a_label_keeps_a_snapshot_of_no_library() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("s")).unwrap();
    let lib = vault.create_export("Main").unwrap();
    let h = vault.import_bytes(b"db").unwrap();
    let entry =
        FileEntry { path: "PIONEER/x.pdb".into(), size: 2, mtime: 0, class: FileClass::Database, hash: Some(h) };
    let snapshot = |export_id: Uuid, fp: &[u8]| Snapshot {
        id: Hash::of(b""),
        export_id,
        parents: vec![],
        created: loclib_model::timestamp::now(),
        message: None,
        source: None,
        fingerprint: Hash::of(fp),
        summary: LibrarySummary::default(),
        lineage: vec![],
        files: vec![entry.clone()],
        min_reader: crate::vault::MANIFEST_READER,
    };
    // Beside the export's latest (it has none), as a drive back from a set is saved: it
    // stays, whatever the labels.
    let beside = vault.save_snapshot(snapshot(lib.id, b"beside")).unwrap();
    let lone = vault.save_snapshot(snapshot(Uuid::new_v4(), b"fp")).unwrap();
    vault.add_label(&lone.id, "keep me").unwrap();
    assert_eq!(vault.gc(false).unwrap().removed_snapshots, 0);
    assert!(vault.has_object(&h));
    assert_eq!(vault.resolve_snapshot("KEEP ME").unwrap(), lone.id);
    vault.remove_label("keep me").unwrap();
    let gc = vault.gc(false).unwrap();
    assert_eq!((gc.removed_snapshots, gc.removed_objects), (1, 0), "the beside snapshot uses the file too");
    assert!(vault.add_label(&lone.id, "too late").is_err());
    assert!(vault.load_snapshot(&beside.id).is_ok());
}

/// An export's snapshots, oldest first, each on the last, the newest its head.
fn chain(vault: &Vault, lib: &ExportRecord, n: u8) -> Vec<Snapshot> {
    let mut out: Vec<Snapshot> = Vec::new();
    for i in 0..n {
        let h = vault.import_bytes(&[i]).unwrap();
        let entry =
            FileEntry { path: format!("Contents/{i}.mp3"), size: 1, mtime: 0, class: FileClass::Audio, hash: Some(h) };
        let s = vault
            .save_snapshot(Snapshot {
                id: Hash::of(b""),
                export_id: lib.id,
                parents: out.last().map(|s| s.id).into_iter().collect(),
                created: loclib_model::timestamp::now(),
                message: None,
                source: None,
                fingerprint: Hash::of(&[i]),
                summary: LibrarySummary::default(),
                lineage: vec![],
                files: vec![entry],
                min_reader: crate::vault::MANIFEST_READER,
            })
            .unwrap();
        vault.set_head(lib.id, s.id).unwrap();
        out.push(s);
    }
    out
}

/// Regression: a head whose manifest was missing kept nothing alive, so gc deleted the
/// export's history and its files.
#[test]
fn gc_keeps_a_library_whose_latest_is_missing() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("s")).unwrap();
    let lib = vault.create_export("Main").unwrap();
    let snaps = chain(&vault, &lib, 3);
    fs::remove_file(vault.snapshot_path(&snaps[2].id)).unwrap();
    let gc = vault.gc(false).unwrap();
    assert_eq!((gc.removed_snapshots, gc.removed_objects), (0, 1), "only the missing snapshot's own file");
    for s in &snaps[..2] {
        assert!(vault.load_snapshot(&s.id).is_ok());
        assert!(vault.has_object(&s.files[0].hash.unwrap()));
    }
}

/// Regression: an object a crash cut short (renamed into place before it was flushed) was
/// trusted by every later import, as long as a file had its name.
#[test]
fn imports_replace_an_object_cut_short() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("s")).unwrap();
    let src = dir.path().join("a.bin");
    fs::write(&src, b"the whole file").unwrap();
    let (h, _) = vault.import_file(&src, None, &Ctx::silent()).unwrap();
    let cut = |vault: &Vault| {
        fs::remove_file(vault.object_path(&h)).unwrap();
        fs::write(vault.object_path(&h), b"the wh").unwrap();
    };
    let whole = |vault: &Vault| fs::read(vault.object_path(&h)).unwrap() == b"the whole file";

    cut(&vault);
    assert_eq!(vault.import_file(&src, Some(h), &Ctx::silent()).unwrap(), (h, true), "a cached hash");
    assert!(whole(&vault));
    cut(&vault);
    assert_eq!(vault.import_file(&src, None, &Ctx::silent()).unwrap(), (h, true), "hashed again");
    assert!(whole(&vault));
    cut(&vault);
    assert_eq!(vault.import_bytes(b"the whole file").unwrap(), h);
    assert!(whole(&vault));
    assert_eq!(vault.import_file(&src, Some(h), &Ctx::silent()).unwrap(), (h, false), "whole: not read");
}

/// Regression: the registry was read and written back with no lock, so two writers at once
/// dropped each other's changes.
#[test]
fn registry_writers_at_once_keep_every_change() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("s")).unwrap();
    let id = Uuid::new_v4();
    vault
        .update_drives(|d| {
            d.insert(id, DriveRecord::new(id, "Main", dir.path().to_path_buf()));
            Ok(())
        })
        .unwrap();
    std::thread::scope(|scope| {
        for _ in 0..8 {
            scope.spawn(|| {
                for _ in 0..25 {
                    crate::fleet::update(&vault, id, |r| r.log.writes += 1).unwrap();
                }
            });
        }
    });
    assert_eq!(vault.drives().unwrap()[&id].log.writes, 200);
}

/// History walks read manifests without their file lists: one listing a kind of file this
/// version doesn't know (written by a newer one) still walks.
#[test]
fn history_reads_manifests_without_their_files() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("s")).unwrap();
    let lib = vault.create_export("Main").unwrap();
    let snaps = chain(&vault, &lib, 2);
    let path = vault.snapshot_path(&snaps[0].id);
    let text = fs::read_to_string(&path).unwrap().replace("\"audio\"", "\"stems\"");
    fs::write(&path, text).unwrap();
    assert!(vault.load_snapshot(&snaps[0].id).is_err());
    let lib = vault.find_export("Main").unwrap().unwrap();
    let hist = vault.history(&lib, None).unwrap();
    assert_eq!(
        hist.iter().map(|s| (s.id, s.files, s.bytes)).collect::<Vec<_>>(),
        [(snaps[1].id, 1, 1), (snaps[0].id, 1, 1)]
    );
    assert_eq!(vault.find_by_fingerprint(&lib, &snaps[0].fingerprint).unwrap().map(|s| s.id), Some(snaps[0].id));
}

/// A pull cut off by a crash leaves what it was writing behind: `gc` counts it with the files
/// nothing uses, and removes it.
#[test]
fn gc_removes_what_cut_off_imports_left() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("s")).unwrap();
    let _lock = vault.lock().unwrap();
    let stray = vault.import_bytes(b"abc").unwrap();
    let shard = vault.object_path(&stray).parent().unwrap().to_path_buf();
    let left = [
        vault.root().join("objects/tmp/import-x1y2"),
        shard.join(".locallibrary-tmp-ab"),
        vault.root().join("snapshots/.locallibrary-tmp-cd"),
    ];
    for p in &left {
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, b"half").unwrap();
    }
    // The stray object and the three leftovers.
    let plan = vault.gc(true).unwrap();
    assert_eq!((plan.removed_objects, plan.freed_bytes), (4, 15));
    vault.gc(false).unwrap();
    assert!(left.iter().all(|p| !p.exists()));
    assert_eq!(vault.gc(true).unwrap().removed_objects, 0);
}

/// Caches no version reads any more go too, counted as files nothing uses: core's own analyses,
/// and fields kept by their plugin's version. Fingerprints and fields kept by their analyzer's
/// version stay.
#[test]
fn gc_removes_caches_nothing_reads() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("s")).unwrap();
    let cache = vault.root().join("cache");
    let file = |path: &str, bytes: &[u8]| {
        let p = cache.join(path);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, bytes).unwrap();
        p
    };
    let unread = [
        file("analysis/ab/abcdef.json", b"{}"),
        file("analysis/cd/cdef01.err", b"0.1\nno"),
        file("fields/sound/0.1.0/tempo-key-loudness/ab/abcdef.json", b"{\"bpm\":1}"),
    ];
    let kept = [
        file("fields/sound/tempo-key-loudness/3/ab/abcdef.json", b"{\"bpm\":1}"),
        file("fields/echo/size/1/ab/abcdef.json", b"{}"),
        file("fingerprints/ab/abcdef.fp", b"print"),
    ];
    let plan = vault.gc(true).unwrap();
    assert_eq!((plan.removed_objects, plan.freed_bytes), (3, 17));
    assert!(unread.iter().all(|p| p.exists()), "a plan removes nothing");
    let _lock = vault.lock().unwrap();
    assert_eq!(vault.gc(false).unwrap().removed_objects, 3);
    assert!(!cache.join("analysis").exists() && !cache.join("fields/sound/0.1.0").exists());
    assert!(kept.iter().all(|p| p.exists()));
    assert_eq!(vault.gc(true).unwrap().removed_objects, 0);
}

/// A vault whose folders went read-only says so of the vault, whichever file or folder in it was
/// being made (a new object's fan-out folder, a snapshot's temp file); a drive's file that can't
/// be read is still said of that file.
#[cfg(unix)]
#[test]
fn a_vault_that_cant_be_written_says_so_of_the_vault() {
    use std::os::unix::fs::PermissionsExt;
    let set_mode = |p: &Path, mode| fs::set_permissions(p, fs::Permissions::from_mode(mode)).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("s")).unwrap();
    let src = dir.path().join("a.bin");
    fs::write(&src, b"abc").unwrap();
    let (h, _) = vault.import_file(&src, None, &Ctx::silent()).unwrap();
    let lib = vault.create_export("Main").unwrap();
    let fresh = (0u8..).map(|i| vec![i]).find(|b| !vault.object_path(&Hash::of(b)).parent().unwrap().exists()).unwrap();
    let folders = ["objects", "snapshots"].map(|f| vault.root().join(f));
    folders.iter().for_each(|f| set_mode(f, 0o555));
    // Root writes anyway.
    if fs::write(vault.root().join("objects/probe"), "").is_ok() {
        return;
    }
    // Not the temp file it tried either, whose name is new each time.
    let said = |e: Error| match e {
        Error::Io { path, source } if !source.to_string().contains("at path") => (path, source.kind()),
        e => panic!("{e}"),
    };
    let denied = (vault.root().to_path_buf(), std::io::ErrorKind::PermissionDenied);
    assert_eq!(said(vault.import_bytes(&fresh).unwrap_err()), denied);
    fs::write(&src, &fresh).unwrap();
    assert_eq!(said(vault.import_file(&src, None, &Ctx::silent()).unwrap_err()), denied);
    let entry = FileEntry { path: "Contents/a.mp3".into(), size: 3, mtime: 0, class: FileClass::Audio, hash: Some(h) };
    let snapshot = Snapshot {
        id: Hash::of(b""),
        export_id: lib.id,
        parents: vec![],
        created: loclib_model::timestamp::now(),
        message: None,
        source: None,
        fingerprint: Hash::of(b"one"),
        summary: LibrarySummary::default(),
        lineage: vec![],
        files: vec![entry],
        min_reader: crate::vault::MANIFEST_READER,
    };
    assert_eq!(said(vault.save_snapshot(snapshot).unwrap_err()), denied);
    set_mode(&src, 0o000);
    let unreadable = said(vault.import_file(&src, None, &Ctx::silent()).unwrap_err());
    set_mode(&src, 0o644);
    folders.iter().for_each(|f| set_mode(f, 0o755));
    assert_eq!(unreadable, (src, std::io::ErrorKind::PermissionDenied));
}

#[test]
fn refuses_to_init_over_unrelated_directory() {
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join("something.txt"), "hi").unwrap();
    assert!(Vault::open_or_init(dir.path()).is_err());
}

/// What older versions wrote into the vault's folder before making the vault doesn't stop it
/// being made there.
#[test]
fn inits_over_what_locallibrary_left_there() {
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir_all(dir.path().join("cache/fingerprints/3a")).unwrap();
    fs::create_dir_all(dir.path().join("reports")).unwrap();
    fs::write(dir.path().join("profile-document.json"), "{}").unwrap();
    Vault::open_or_init(dir.path()).unwrap();
    assert!(dir.path().join("vault.json").is_file());
}

/// A vault whose making was cut off (by a crash, after its folders and before `vault.json`) is
/// made when it's next opened: nothing but locallibrary wrote what's there.
#[test]
fn a_vault_whose_making_was_cut_off_is_made_next_time() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("s");
    for d in ["objects", "snapshots"] {
        fs::create_dir_all(root.join(d)).unwrap();
    }
    fs::write(root.join("lock"), "").unwrap();
    Vault::open_or_init(&root).unwrap();
    assert!(root.join("vault.json").is_file());
}

/// Whatever a cut-off make left (its folders, its lock, the temp file `vault.json` was being
/// written through, in any mix), the vault is made there next time, and a temp file left beside
/// it doesn't stop it opening again. Anything locallibrary didn't write, beside them or in its
/// folders, keeps the folder refused, under the lock too.
#[hegel::test(test_cases = 100)]
fn prop_a_cut_off_make_is_finished_unless_something_else_is_there(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("s");
    fs::create_dir(&root).unwrap();
    for d in ["objects", "snapshots"] {
        if tc.draw(gs::booleans()) {
            fs::create_dir(root.join(d)).unwrap();
        }
    }
    if tc.draw(gs::booleans()) {
        fs::write(root.join("lock"), "").unwrap();
    }
    if tc.draw(gs::booleans()) {
        fs::write(root.join(format!("{}vault.json", crate::paths::TEMP_PREFIX)), "{\"form").unwrap();
    }
    let foreign = tc.draw(gs::sampled_from(vec![
        None,
        Some("notes.txt"),
        Some("objects/notes.txt"),
        Some("snapshots/notes.txt"),
    ]));
    if let Some(f) = foreign {
        let path = root.join(f);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, "mine").unwrap();
    }
    let made = Vault::open_or_init(&root).and_then(|s| s.id());
    match foreign {
        Some(f) => {
            assert!(matches!(made, Err(Error::Invalid(_))), "{made:?}");
            assert!(!root.join("vault.json").exists());
            assert_eq!(fs::read_to_string(root.join(f)).unwrap(), "mine");
        }
        None => {
            let id = made.unwrap();
            assert!(root.join("vault.json").is_file());
            assert_eq!(Vault::open_or_init(&root).unwrap().id().unwrap(), id);
        }
    }
}

/// An export from another vault keeps its id and head, unless this vault has an export of that
/// id or of that name (in any case), or can't read its own: then it's refused, and the exports
/// stay as they were.
#[hegel::test(test_cases = 30)]
fn prop_a_library_from_another_vault_keeps_its_id_unless_taken(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("s")).unwrap();
    let ours = vault.create_export("Main").unwrap();
    let id_taken = tc.draw(gs::booleans());
    let name = tc.draw(gs::sampled_from(vec!["Main", "MAIN", "Club"]));
    let id = if id_taken { ours.id } else { Uuid::new_v4() };
    let head = tc.draw(gs::booleans()).then(|| Hash::of(b"head"));
    if tc.draw(gs::booleans()) {
        // Exports this vault can't read: none is added.
        fs::write(vault.root().join("exports.json"), b"{").unwrap();
        assert!(matches!(vault.add_export(id, name, head), Err(Error::Parse { .. })));
        return;
    }
    let json = |vault: &Vault| serde_json::to_value(vault.exports().unwrap()).unwrap();
    let before = json(&vault);
    let added = vault.add_export(id, name, head);
    let taken = id_taken || name.eq_ignore_ascii_case("Main");
    match added {
        Ok(()) => {
            assert!(!taken, "{name} {id_taken}");
            let lib = vault.export_by_id(id).unwrap().unwrap();
            assert_eq!((lib.name.as_str(), lib.head), (name, head));
            assert_eq!(vault.exports().unwrap().len(), 2);
        }
        Err(e) => {
            assert!(taken, "{e}");
            assert_eq!(e.code(), "conflict", "{e}");
            assert_eq!(json(&vault), before);
        }
    }
}

/// `$LOCALLIBRARY_VAULT` names the vault's folder when it's set.
#[hegel::test(test_cases = 10)]
fn prop_the_default_vault_is_where_the_environment_says(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join(tc.draw(gs::sampled_from(vec!["vault", "Ünï", "a b"])));
    // SAFETY: nextest gives each test a process of its own, and no other thread of it reads the
    // environment while the test runs.
    unsafe { std::env::set_var("LOCALLIBRARY_VAULT", &root) };
    let set = Vault::default_root();
    unsafe { std::env::remove_var("LOCALLIBRARY_VAULT") };
    assert_eq!(set, root);
    assert_ne!(Vault::default_root(), root);
}

#[test]
fn verify_finds_a_snapshot_that_changed() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("s")).unwrap();
    let lib = vault.create_export("Main").unwrap();
    let h = vault.import_bytes(b"db").unwrap();
    let entry =
        FileEntry { path: "PIONEER/x.pdb".into(), size: 2, mtime: 0, class: FileClass::Database, hash: Some(h) };
    let snapshot = |fp: &[u8]| Snapshot {
        id: Hash::of(b""),
        export_id: lib.id,
        parents: vec![],
        created: loclib_model::timestamp::now(),
        message: None,
        source: None,
        fingerprint: Hash::of(fp),
        summary: Default::default(),
        lineage: vec![],
        files: vec![entry.clone()],
        min_reader: crate::vault::MANIFEST_READER,
    };
    let edited = vault.save_snapshot(snapshot(b"one")).unwrap();
    let intact = vault.save_snapshot(snapshot(b"two")).unwrap();
    assert!(vault.verify(&Ctx::silent()).unwrap().damaged_snapshots.is_empty());

    let path = vault.snapshot_path(&edited.id);
    let text = std::fs::read_to_string(&path).unwrap();
    std::fs::write(&path, text.replace("PIONEER/x.pdb", "PIONEER/y.pdb")).unwrap();

    let found = vault.verify(&Ctx::silent()).unwrap().damaged_snapshots;
    assert_eq!(found, [edited.id]);
    assert!(!found.contains(&intact.id));
}

/// A snapshot made of fixed values, for tests that pin what its manifest and id look like.
fn fixed_snapshot(vault: &Vault) -> Snapshot {
    use chrono::TimeZone;
    let h = vault.import_bytes(b"abc").unwrap();
    Snapshot {
        id: Hash::of(b""),
        export_id: Uuid::from_u128(1),
        parents: vec![],
        created: Utc.timestamp_opt(1_700_000_000, 0).unwrap(),
        message: Some("first".into()),
        source: None,
        fingerprint: Hash::of(b"fingerprint"),
        summary: LibrarySummary::default(),
        lineage: vec![],
        files: vec![FileEntry {
            path: "Contents/a.mp3".into(),
            size: 3,
            mtime: 1_700_000_000,
            class: FileClass::Audio,
            hash: Some(h),
        }],
        min_reader: MANIFEST_READER,
    }
}

/// A snapshot's id stays what it was: a change to what a manifest holds (a new `FileEntry` field
/// written for every file, say) would give every snapshot saved before it another id, and
/// `vault verify` would call them all damaged. See "Changing what the vault keeps" in
/// apps/locallibrary/CONTRIBUTING.md.
#[test]
fn a_snapshot_keeps_its_id() {
    let temporary = Vault::temporary().unwrap();
    let saved = temporary.vault.save_snapshot(fixed_snapshot(&temporary.vault)).unwrap();
    assert_eq!(saved.id.to_hex(), "6af65cca59d44080f47310b8efaea6a73b5729360e2f36f98b7dac71ba7638cb");
}

/// A manifest that needs a newer reader is refused with a message to update, whether it's read
/// whole, for its details or fetched from another vault, and whether or not it has keys this
/// version doesn't know. One this version reads that has such a key is refused naming it.
#[test]
fn a_manifest_for_a_newer_reader_is_refused() {
    let temporary = Vault::temporary().unwrap();
    let vault = &temporary.vault;
    let saved = vault.save_snapshot(fixed_snapshot(vault)).unwrap();
    let path = vault.snapshot_path(&saved.id);
    let mut manifest: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    manifest["min_reader"] = (MANIFEST_READER + 1).into();
    for unknown in [false, true] {
        if unknown {
            manifest["tempo_map"] = serde_json::json!([]);
        }
        let bytes = serde_json::to_vec(&manifest).unwrap();
        fs::write(&path, &bytes).unwrap();
        let fresh = Vault::open(vault.root()).unwrap();
        let refused = [
            fresh.load_snapshot(&saved.id).unwrap_err().to_string(),
            fresh.load_info(&saved.id).unwrap_err().to_string(),
            crate::catalog::checked(&saved.id, &bytes).unwrap_err(),
        ];
        for why in refused {
            assert!(why.ends_with("newer than this version of locallibrary reads (1): update locallibrary"), "{why}");
        }
    }
    manifest["min_reader"] = MANIFEST_READER.into();
    fs::write(&path, serde_json::to_vec(&manifest).unwrap()).unwrap();
    let why = Vault::open(vault.root()).unwrap().load_snapshot(&saved.id).unwrap_err().to_string();
    assert!(why.contains("tempo_map"), "{why}");
}

/// A snapshot saved again over its manifest (the same content, so the same id, from another drive)
/// reads with its new details, in the vault that saved it and in one that read the old ones first.
/// What `snapshots.idx` kept of the old manifest isn't used.
#[test]
fn a_snapshot_saved_again_reads_its_new_details() {
    let temporary = Vault::temporary().unwrap();
    let vault = &temporary.vault;
    let from = |drive: &str| Snapshot {
        source: Some(SnapshotSource { drive_id: None, drive_name: drive.into() }),
        ..fixed_snapshot(vault)
    };
    let id = vault.save_snapshot(from("A")).unwrap().id;
    let elsewhere = Vault::open(vault.root()).unwrap();
    assert_eq!(elsewhere.load_info(&id).unwrap().source.unwrap().drive_name, "A");
    assert_eq!(vault.save_snapshot(from("B")).unwrap().id, id);
    for v in [vault, &elsewhere, &Vault::open(vault.root()).unwrap()] {
        assert_eq!(v.load_info(&id).unwrap().source.unwrap().drive_name, "B");
    }
}

/// A manifest written again within one tick of the file system's clock (about 15 ms on NTFS) keeps
/// its size and modified time, so `snapshots.idx` can't tell the writes apart: details read that
/// soon after a write don't answer, and the new ones are read. Details read well after the
/// manifest was written answer without reading it again.
#[test]
fn a_manifest_written_again_in_the_same_tick_reads_its_new_details() {
    use filetime::{FileTime, set_file_mtime};
    let temporary = Vault::temporary().unwrap();
    let vault = &temporary.vault;
    let from_a =
        Snapshot { source: Some(SnapshotSource { drive_id: None, drive_name: "A".into() }), ..fixed_snapshot(vault) };
    let id = vault.save_snapshot(from_a).unwrap().id;
    let path = vault.snapshot_path(&id);
    let drive = || Vault::open(vault.root()).unwrap().load_info(&id).unwrap().source.unwrap().drive_name;
    let write_again = |drive: &str, modified: FileTime| {
        let text = fs::read_to_string(&path).unwrap();
        let (before, after) = text.split_once("\"drive_name\": \"").unwrap();
        fs::write(&path, format!("{before}\"drive_name\": \"{drive}{}", &after[1..])).unwrap();
        set_file_mtime(&path, modified).unwrap();
    };
    let written = FileTime::from_last_modification_time(&fs::metadata(&path).unwrap());
    assert_eq!(drive(), "A");
    write_again("B", written);
    assert_eq!(drive(), "B");

    let long_ago = FileTime::from_unix_time(1_700_000_000, 0);
    set_file_mtime(&path, long_ago).unwrap();
    assert_eq!(drive(), "B");
    write_again("C", long_ago);
    assert_eq!(drive(), "B", "read from snapshots.idx");
}
