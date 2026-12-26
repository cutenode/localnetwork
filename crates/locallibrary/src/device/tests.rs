use super::*;

/// Regression: on Linux, `/media/<user>`, where udisks mounts drives, was a blank volume in
/// `/media`.
#[test]
fn mount_folders_are_not_volumes() {
    let dir = tempfile::tempdir().unwrap();
    let (media, user) = (dir.path().join("media"), dir.path().join("media/sam"));
    for v in [user.join("STICK"), media.join("usb0")] {
        std::fs::create_dir_all(v).unwrap();
    }
    let mut found = in_mount_folders(&[user.clone(), media.clone()]);
    found.sort();
    assert_eq!(found, [user.join("STICK"), media.join("usb0")]);
}

fn entry(fp: u8) -> LineageEntry {
    LineageEntry {
        fingerprint: Hash::of(&[fp]),
        at: loclib_model::timestamp::now(),
        op: LineageOp::Observed,
        snapshot: None,
        source: None,
        tracks: 0,
    }
}

#[test]
fn lineage_dedupes_head_and_caps() {
    let mut s = DeviceState::new("x");
    s.record(entry(1));
    s.record(entry(1));
    assert_eq!(s.lineage.len(), 1);
    for i in 0..=255u8 {
        s.record(entry(i));
    }
    // 1 + 256 entries recorded; the oldest one is dropped.
    assert_eq!(s.lineage.len(), MAX_LINEAGE);
    assert_eq!(s.lineage[0].fingerprint, Hash::of(&[0]));
    assert_eq!(s.head().unwrap().fingerprint, Hash::of(&[255]));
}

#[test]
fn parses_rekordbox_playlist_sync() {
    let xml = "<?xml version=\"1.0\"?>\r\n<Sync DBID=\"-1940252023\" AutomaticSync=\"1\" AllPlaylists=\"0\">\
                   <Playlists><NODE Id=\"0\" ParentId=\"0\"/><NODE Id=\"B181727E\" ParentId=\"0\"/></Playlists></Sync>";
    let s = RekordboxSync::parse("onelibrary", xml).unwrap();
    assert_eq!(
        s,
        RekordboxSync { library: "onelibrary", automatic: true, collection: Some(2_354_715_273), playlists: 2 }
    );
    assert!(RekordboxSync::parse("onelibrary", "<Other/>").is_none());
}

/// What a run that didn't finish says, and what finishes it.
#[test]
fn an_unfinished_run_says_what_it_was_and_what_to_do() {
    let pending = |op, description: &str, undo_copy: Option<&str>| PendingOp {
        op,
        started: loclib_model::timestamp::now(),
        description: description.into(),
        undo_copy: undo_copy.map(String::from),
        player: None,
    };
    let pack = pending(LineageOp::Pack, "pack from Main", None);
    assert!(pack.describe().starts_with("a `locallibrary pack` (pack from Main) didn't finish (started "));
    assert_eq!(pack.remedy(), "pack it again to finish it");
    let repair = pending(LineageOp::Repair, "", Some("20261005-213000"));
    assert!(repair.describe().starts_with("a `locallibrary drive verify --repair` didn't finish"));
    assert_eq!(repair.remedy(), "`locallibrary undo` puts back the undo copy it made");
    let edit = pending(LineageOp::Edit, "", None);
    assert!(edit.describe().starts_with("a locallibrary operation didn't finish"));
    assert_eq!(edit.remedy(), "run it again, or make any other change to the drive, to finish it");
    assert_eq!(pending(LineageOp::Push, "", None).remedy(), "sync onto it again to finish it");
    // On a drive, the undo copy has to be there for undo to put it back.
    let dir = tempfile::tempdir().unwrap();
    let gone = "its undo copy is gone: `sync`, `export push` or `pack` onto it replaces its library";
    assert_eq!(repair.remedy_at(dir.path()), gone);
    std::fs::create_dir_all(crate::undo_copy::dir_at(dir.path(), "20261005-213000")).unwrap();
    assert_eq!(repair.remedy_at(dir.path()), repair.remedy());
    assert_eq!(pack.remedy_at(dir.path()), pack.remedy());
    for op in [
        LineageOp::Sync,
        LineageOp::Pull,
        LineageOp::Merge,
        LineageOp::Clean,
        LineageOp::Convert,
        LineageOp::Artwork,
        LineageOp::Restore,
    ] {
        assert!(pending(op, "", None).describe().starts_with("a `locallibrary "), "{op:?}");
    }
}

/// A drive that copied another's whole library takes over its history, capped like any other.
#[test]
fn inheriting_a_lineage_ends_with_the_new_state() {
    let source: Vec<LineageEntry> = (0..=255u8).map(entry).collect();
    let mut s = DeviceState::new("Backup");
    s.inherit_with(&source, LineageEntry { op: LineageOp::Sync, ..entry(255) });
    assert_eq!(s.lineage.len(), MAX_LINEAGE);
    assert_eq!(s.head().unwrap().op, LineageOp::Sync, "the source's head is replaced");
    s.inherit_with(&source, entry(7));
    assert_eq!((s.lineage.len(), s.lineage[0].fingerprint), (MAX_LINEAGE, Hash::of(&[1])));
    assert_eq!(s.head().unwrap().fingerprint, Hash::of(&[7]));
}

/// A formatted drive gets its identity back, but none of the states it held before.
#[test]
fn a_formatted_drive_gets_its_identity_back() {
    let dir = tempfile::tempdir().unwrap();
    let mut d = Device::open(dir.path()).unwrap();
    assert!(matches!(Device::open_export(dir.path()), Err(Error::NotAnExport(_))));
    d.save_state().unwrap();
    assert!(!dir.path().join(paths::STATE_DIR).join("state.json").exists(), "nothing to save");
    let mut old = DeviceState::new("Main");
    old.record(entry(1));
    d.reset_identity(&old).unwrap();
    let d = Device::open(dir.path()).unwrap();
    assert_eq!((d.id(), d.name()), (Some(old.id), "Main".to_string()));
    assert!(d.state().unwrap().lineage.is_empty());
    assert!(format!("{d:?}").contains(&old.id.to_string()));
}

#[test]
fn adopt_persists_identity() {
    let dir = tempfile::tempdir().unwrap();
    let mut d = Device::open(dir.path()).unwrap();
    assert!(!d.is_adopted());
    let id = d.adopt(Some("Backup A")).unwrap().id;
    let d2 = Device::open(dir.path()).unwrap();
    assert_eq!(d2.id(), Some(id));
    assert_eq!(d2.name(), "Backup A");
}

/// A drive whose folder went away (unplugged) is never made again, and never gets a new identity:
/// each write says it was unplugged.
#[test]
fn a_drive_that_went_away_is_never_made_again() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("KEYCHAIN");
    std::fs::create_dir(&root).unwrap();
    let mut d = Device::open(&root).unwrap();
    d.adopt(None).unwrap();
    let id = d.id();
    std::fs::rename(&root, dir.path().join("away")).unwrap();
    let gone = |e: Error| {
        assert_eq!(e.reason(), Some(Reason::DriveGone), "{e}");
        assert_eq!(
            e.to_string(),
            "KEYCHAIN was unplugged; nothing more was changed. Plug it back in and run the same command"
        );
        assert!(e.detail().fields["cause"].as_str().is_some_and(|c| c.contains("KEYCHAIN")), "{:?}", e.detail());
    };
    gone(d.lock().map(drop).unwrap_err());
    gone(d.save_state().unwrap_err());
    gone(d.begin(LineageOp::Edit, "an edit", None).unwrap_err());
    gone(d.finish(None, &Ctx::silent()).unwrap_err());
    assert!(!root.exists(), "nothing made at the mount path");
    assert_eq!(d.id(), id, "no new identity");
}

/// A `state.json` a newer locallibrary wrote is refused when the drive opens and when it's read
/// again, and the file is left as it was, fields this version doesn't know included. One at this
/// version or an older one opens.
#[hegel::test(test_cases = 50)]
fn prop_a_newer_drive_state_is_refused_and_left_alone(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let dir = tempfile::tempdir().unwrap();
    let mut d = Device::open(dir.path()).unwrap();
    d.adopt(Some("Next")).unwrap();
    let path = d.state_dir().join("state.json");
    let format = tc.draw(gs::integers::<u32>().max_value(STATE_FORMAT + 3));
    let mut json: serde_json::Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    json["format"] = format.into();
    json["from_the_future"] = "kept".into();
    let written = serde_json::to_vec_pretty(&json).unwrap();
    std::fs::write(&path, &written).unwrap();

    let opened = Device::open(dir.path());
    let reloaded = d.reload_state();
    if format > STATE_FORMAT {
        for err in [opened.map(drop).unwrap_err(), reloaded.unwrap_err()] {
            let message = err.to_string();
            assert!(message.contains(&format!("is format {format}, newer than")), "{message}");
            assert!(message.ends_with("update locallibrary"), "{message}");
        }
    } else {
        assert_eq!(opened.unwrap().name(), "Next");
        reloaded.unwrap();
    }
    assert_eq!(std::fs::read(&path).unwrap(), written);
}

/// The lineage keeps each state once in a row and the newest `MAX_LINEAGE`, whether states are
/// recorded one by one or taken over from a drive copied onto this one.
#[hegel::test(test_cases = 100)]
fn prop_the_lineage_keeps_the_newest_states_once_in_a_row(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let mut s = DeviceState::new("x");
    let mut model: Vec<u8> = Vec::new();
    let fps = |l: &[LineageEntry]| l.iter().map(|e| e.fingerprint).collect::<Vec<_>>();
    let keep = |m: &mut Vec<u8>| {
        if m.len() > MAX_LINEAGE {
            m.drain(..m.len() - MAX_LINEAGE);
        }
    };
    for _ in 0..tc.draw(gs::integers::<usize>().max_value(4)) {
        match tc.draw(gs::booleans()) {
            true => {
                // Many states, some the same as the one before.
                for _ in 0..tc.draw(gs::integers::<usize>().max_value(300)) {
                    let fp = tc.draw(gs::integers::<u8>().max_value(3));
                    s.record(entry(fp));
                    if model.last() != Some(&fp) {
                        model.push(fp);
                    }
                    keep(&mut model);
                }
            }
            false => {
                let source: Vec<u8> = tc.draw(gs::vecs(gs::integers::<u8>()).max_size(300));
                let head = tc.draw(gs::integers::<u8>());
                s.inherit_with(&source.iter().map(|f| entry(*f)).collect::<Vec<_>>(), entry(head));
                model = source;
                if model.last() == Some(&head) {
                    model.pop();
                }
                model.push(head);
                keep(&mut model);
            }
        }
        assert_eq!(fps(&s.lineage), model.iter().map(|f| Hash::of(&[*f])).collect::<Vec<_>>());
    }
}

/// An operation cut off leaves its mark: a copy of a whole library (sync, push, pack, export) or
/// putting an undo copy back takes it over, and so does anything after a write that made no undo copy
/// and copied nothing; anything else is refused, saying what was cut off and what finishes it.
#[hegel::test(test_cases = 200)]
fn prop_an_operation_cut_off_is_finished_before_anything_else(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let ops = vec![
        LineageOp::Sync,
        LineageOp::Push,
        LineageOp::Pull,
        LineageOp::Pack,
        LineageOp::Export,
        LineageOp::Merge,
        LineageOp::Clean,
        LineageOp::Convert,
        LineageOp::Artwork,
        LineageOp::Restore,
        LineageOp::Repair,
        LineageOp::Edit,
    ];
    let first = tc.draw(gs::sampled_from(ops.clone()));
    let next = tc.draw(gs::sampled_from(ops));
    let undo_copy = tc.draw(gs::booleans()).then(|| "20261011T120000Z".to_string());
    let dir = tempfile::tempdir().unwrap();
    // The undo copy may be gone since (pruned, deleted by hand).
    let kept = tc.draw(gs::booleans());
    if let (Some(id), true) = (&undo_copy, kept) {
        std::fs::create_dir_all(crate::undo_copy::dir_at(dir.path(), id)).unwrap();
    }
    let mut d = Device::open(dir.path()).unwrap();
    // The root as Debug shows a path (on Windows its backslashes are escaped).
    let root = format!("{:?}", dunce_canonicalize(dir.path()));
    assert!(format!("{d:?}").contains(root.trim_matches('"')), "{d:?}");
    d.begin(first, "the first", undo_copy.clone()).unwrap();
    let copies = |op| matches!(op, LineageOp::Sync | LineageOp::Push | LineageOp::Pack | LineageOp::Export);
    let allowed = copies(next) || next == LineageOp::Restore || (undo_copy.is_none() && !copies(first));
    match d.begin(next, "the next", None) {
        Ok(()) => {
            assert!(allowed, "{next:?} after {first:?}");
            assert_eq!(d.state().unwrap().pending.as_ref().map(|p| p.op), Some(next));
        }
        Err(e) => {
            assert!(!allowed, "{e}");
            assert_eq!(e.reason(), Some(Reason::Interrupted));
            let text = e.to_string();
            assert!(text.contains("(the first) didn't finish"), "{text}");
            let remedy = match (first, &undo_copy) {
                (LineageOp::Sync | LineageOp::Push, _) => "sync onto it again",
                (LineageOp::Pack, _) => "pack it again",
                (LineageOp::Export, _) => "export the collection to it again",
                (_, Some(_)) if kept => "`locallibrary undo`",
                (_, Some(_)) => "`sync`, `export push` or `pack` onto it",
                _ => "run it again",
            };
            assert!(text.contains(remedy), "{text}");
        }
    }
    // One write at a time: the lock is held until it's let go, and a read waits for it too.
    let held = d.lock().unwrap();
    assert!(matches!(d.lock(), Err(Error::Locked(_))));
    assert!(matches!(d.read_lock(), Err(Error::Locked(_))));
    drop(held);
    assert!(d.read_lock().unwrap().is_some());
    let fresh = tempfile::tempdir().unwrap();
    assert!(Device::open(fresh.path()).unwrap().read_lock().unwrap().is_none(), "a drive never written has no lock");
}

/// A drive that takes over another's history holds the source's newest states then the new
/// one (which stands in for the source's head when it's the same state), never more than
/// `MAX_LINEAGE`, however long the source's history was.
#[hegel::test(test_cases = 40)]
#[hegel::explicit_test_case(len = MAX_LINEAGE + 40, same_head = true)]
#[hegel::explicit_test_case(len = MAX_LINEAGE, same_head = false)]
#[hegel::explicit_test_case(len = 0usize, same_head = false)]
fn prop_a_drive_taken_over_keeps_the_newest_states(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let len = tc.draw(gs::integers::<usize>().max_value(2 * MAX_LINEAGE));
    let same_head = tc.draw(gs::booleans());
    let source: Vec<LineageEntry> = (0..len).map(|i| entry((i % 251) as u8)).collect();
    let head = match (same_head, source.last()) {
        (true, Some(last)) => LineageEntry { op: LineageOp::Sync, ..last.clone() },
        _ => entry(252),
    };
    let mut s = DeviceState::new("x");
    s.record(entry(253));
    s.inherit_with(&source, head.clone());
    let mut want: Vec<Hash> = source.iter().map(|e| e.fingerprint).collect();
    if same_head && !source.is_empty() {
        want.pop();
    }
    want.push(head.fingerprint);
    let keep = want.len().min(MAX_LINEAGE);
    assert_eq!(s.lineage.iter().map(|e| e.fingerprint).collect::<Vec<_>>(), want[want.len() - keep..]);
    assert_eq!(s.head().map(|h| h.op), Some(head.op));
}

/// Only a folder opens as a drive, and only one holding an export opens as an export; an identity
/// file that can't be read is an error, not a blank drive. A drive formatted and given its
/// identity back keeps its id, name and library but none of its states, nor an operation it was
/// in the middle of; with no identity, saving writes nothing.
#[hegel::test(test_cases = 20)]
#[hegel::explicit_test_case(states = 3u8, pending = true, export = false)]
#[hegel::explicit_test_case(states = 0u8, pending = false, export = true)]
fn prop_a_formatted_drive_keeps_only_its_identity(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let states = tc.draw(gs::integers::<u8>().max_value(5));
    let pending = tc.draw(gs::booleans());
    let export = tc.draw(gs::booleans());
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("USB");
    std::fs::create_dir(&root).unwrap();
    if export {
        std::fs::create_dir_all(root.join("PIONEER/rekordbox")).unwrap();
        std::fs::write(root.join(paths::EXPORT_PDB), b"pdb").unwrap();
    }
    let mut d = Device::open(&root).unwrap();
    assert_eq!(Device::open_export(&root).is_ok(), export);
    if !export {
        assert!(matches!(Device::open_export(&root), Err(Error::NotAnExport(r)) if r == d.root()));
    }
    let file = dir.path().join("file");
    std::fs::write(&file, b"").unwrap();
    assert!(matches!(Device::open(&file), Err(Error::NotFound(_))));

    d.save_state().unwrap();
    assert!(!d.state_dir().exists(), "no identity, nothing saved");
    let mut old = DeviceState::new("Main");
    old.export_id = Some(Uuid::new_v4());
    for i in 0..states {
        old.record(entry(i));
    }
    if pending {
        old.pending = Some(PendingOp {
            op: LineageOp::Sync,
            started: loclib_model::timestamp::now(),
            description: "sync".into(),
            undo_copy: None,
            player: None,
        });
    }
    d.reset_identity(&old).unwrap();
    let again = Device::open(&root).unwrap();
    let s = again.state().unwrap();
    assert_eq!((s.id, s.name.as_str(), s.export_id), (old.id, "Main", old.export_id));
    assert!(s.lineage.is_empty() && s.pending.is_none() && s.alias.is_none());
    assert!(again.finished().is_ok());

    std::fs::write(again.state_dir().join("state.json"), b"{\"id\":").unwrap();
    assert!(matches!(Device::open(&root), Err(Error::Parse { .. })));
}

/// Under the test switch the machine's disks are hidden, and the drives are the folders in the
/// folders it names, each once however it's named; without it the disks are shown. Linux's mount
/// folders hold volumes, but aren't volumes themselves, even when one holds another.
#[hegel::test(test_cases = 30)]
#[hegel::explicit_test_case(names = vec!["STICK", "usb0"], user = true, twice = true)]
fn prop_the_test_switch_shows_only_its_own_folders(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let names: Vec<&str> =
        tc.draw(gs::vecs(gs::sampled_from(vec!["STICK", "usb0", "Main", "B"])).max_size(3).unique(true));
    let user = tc.draw(gs::booleans());
    let twice = tc.draw(gs::booleans());
    let dir = tempfile::tempdir().unwrap();
    let media = dunce_canonicalize(dir.path()).join("media");
    let sam = media.join("sam");
    std::fs::create_dir_all(&media).unwrap();
    if user {
        std::fs::create_dir_all(&sam).unwrap();
    }
    let mut want = Vec::new();
    for (i, n) in names.iter().enumerate() {
        let v = if user && i % 2 == 0 { sam.join(n) } else { media.join(n) };
        std::fs::create_dir_all(&v).unwrap();
        std::fs::write(media.join(format!("{n}.txt")), b"not a volume").unwrap();
        want.push(v);
    }
    let mut folders = vec![media.clone()];
    if user {
        folders.insert(0, sam.clone());
    }
    let mut found = in_mount_folders(&folders);
    found.sort();
    let mut mounted = want.clone();
    mounted.sort();
    assert_eq!(found, mounted);

    assert!(disks_shown().is_ok());
    let mut switch = vec![media.clone()];
    if twice {
        switch.push(dir.path().join("media"));
    }
    crate::testing::volumes_on_this_thread(Some(switch));
    let hidden = disks_shown();
    let volumes = mounted_volumes();
    crate::testing::volumes_on_this_thread(None);
    assert!(matches!(hidden, Err(Error::Invalid(m)) if m.starts_with("LOCALLIBRARY_VOLUMES is set")));
    let mut subfolders: Vec<PathBuf> =
        names.iter().enumerate().filter(|(i, _)| !(user && i % 2 == 0)).map(|(_, n)| media.join(n)).collect();
    if user {
        subfolders.push(sam.clone());
    }
    subfolders.sort();
    assert_eq!(volumes, subfolders);
}

/// A lock file this user may not open is an error naming it, not a drive no one is writing.
#[cfg(unix)]
#[hegel::test(test_cases = 6)]
fn prop_a_lock_that_cant_be_opened_is_an_error(tc: hegel::TestCase) {
    use hegel::generators as gs;
    use std::os::unix::fs::PermissionsExt;
    let mode = tc.draw(gs::sampled_from(vec![0o000u32, 0o200]));
    let dir = tempfile::tempdir().unwrap();
    let d = Device::open(dir.path()).unwrap();
    drop(d.lock().unwrap());
    let lock = d.state_dir().join("lock");
    std::fs::set_permissions(&lock, std::fs::Permissions::from_mode(mode)).unwrap();
    // Root opens anything.
    let denied = std::fs::File::open(&lock).is_err();
    let read = d.read_lock();
    std::fs::set_permissions(&lock, std::fs::Permissions::from_mode(0o644)).unwrap();
    match read {
        Err(Error::Io { path, source }) => {
            assert!(denied);
            assert_eq!((path, source.kind()), (lock, std::io::ErrorKind::PermissionDenied));
        }
        Ok(Some(_)) => assert!(!denied),
        Ok(None) => panic!("the lock file is there"),
        Err(e) => panic!("{e}"),
    }
    assert!(d.read_lock().unwrap().is_some());
}

/// A key from a database is a path on the drive only when it stays there: one that climbs out
/// is refused, and so is one that leads out through a symlink on the drive; any other, there or
/// not yet, is the drive's path for it.
#[cfg(unix)]
#[hegel::test(test_cases = 30)]
#[hegel::explicit_test_case(key = "Contents/Out/a.mp3")]
#[hegel::explicit_test_case(key = "Contents/../../etc/passwd")]
fn prop_a_key_from_a_database_stays_on_the_drive(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let key = tc.draw(gs::sampled_from(vec![
        "Contents/a.mp3",
        "Contents/New/b.mp3",
        "Contents/Out/a.mp3",
        "Contents/Out",
        "Contents/../../etc/passwd",
        "/etc/passwd",
    ]));
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("USB");
    let outside = dir.path().join("Elsewhere");
    std::fs::create_dir_all(root.join("Contents")).unwrap();
    std::fs::create_dir_all(&outside).unwrap();
    std::fs::write(outside.join("a.mp3"), b"not the drive's").unwrap();
    std::os::unix::fs::symlink(&outside, root.join("Contents/Out")).unwrap();
    let d = Device::open(&root).unwrap();
    let escapes = key.contains("..") || key.starts_with('/');
    let through_link = key.starts_with("Contents/Out");
    match d.checked_path(key) {
        Ok(p) => {
            assert!(!escapes && !through_link, "{key}");
            assert_eq!(p, d.path(key));
            assert!(p.starts_with(d.root()));
        }
        Err(Error::Invalid(m)) => {
            assert!(escapes || through_link, "{key}: {m}");
            assert!(m.contains(if escapes { "unsafe" } else { "resolves outside" }), "{m}");
        }
        Err(e) => panic!("{e}"),
    }
}

/// From the computer's own root `/`, where the player opens rekordbox's collection, a full path
/// keyed (as the collection names its files) is that path, on whichever drive it's on, there or
/// not yet. A drive's root keeps the same key on the drive.
#[hegel::test(test_cases = 20)]
fn prop_from_the_computers_root_a_full_path_is_itself(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let names =
        tc.draw(gs::vecs(gs::sampled_from(vec!["Music", "Only Here.mp3", "Daft Punk", "été"])).min_size(1).max_size(4));
    let dir = tempfile::tempdir().unwrap();
    let file = names.iter().fold(dir.path().to_path_buf(), |p, n| p.join(n));
    if tc.draw(gs::booleans()) {
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, b"mp3").unwrap();
    }
    let key = paths::key(&file.display().to_string());
    let computer = Device::open("/").unwrap();
    assert_eq!(computer.root(), Path::new("/"));
    assert_eq!(computer.checked_path(&key).unwrap(), file);
    assert_eq!(computer.path(&key), file);
    let drive = Device::open(dir.path()).unwrap();
    let from_drive = drive.checked_path(&key);
    match cfg!(windows) {
        true => assert!(from_drive.is_err(), "{key} names another drive"),
        false => assert!(from_drive.is_ok_and(|p| p.starts_with(drive.root())), "{key}"),
    }
}

/// A scan for one library, with another's tracks added, is the scan for both: audio either
/// keeps outside `Contents/`, once, in order.
#[test]
fn a_scan_takes_more_tracks() {
    let dir = tempfile::tempdir().unwrap();
    for key in ["Contents/A/x.mp3", "Music/one.mp3", "Music/two.mp3", "PIONEER/rekordbox/export.pdb"] {
        let p = dir.path().join(key);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, key).unwrap();
    }
    let d = Device::open(dir.path()).unwrap();
    let lib = |paths: &[&str]| Library {
        tracks: paths.iter().zip(1..).map(|(p, id)| loclib_model::test_util::track(id, "A", "T", p)).collect(),
        ..Default::default()
    };
    let (one, both) = (lib(&["/Music/two.mp3"]), lib(&["/Music/two.mp3", "/Contents/A/x.mp3", "/Music/one.mp3"]));
    let mut tree = d.scan(Some(&one), &Ctx::silent()).unwrap();
    d.scan_more(&mut tree, &both).unwrap();
    let keys = |t: &FileTree| t.entries.keys().cloned().collect::<Vec<_>>();
    assert_eq!(keys(&tree), keys(&d.scan(Some(&both), &Ctx::silent()).unwrap()));
    assert_eq!(tree.resolve("music/ONE.mp3").map(|e| e.size), Some(13));
}

/// A scan that finds no file changed leaves the hash cache as it was; one after a database
/// changes rewrites it.
#[test]
fn a_scan_rewrites_the_hash_cache_only_when_a_file_changed() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let write = |key: &str, bytes: &[u8]| {
        let p = root.join(key);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, bytes).unwrap();
        crate::fsutil::set_mtime(&p, 1_600_000_000).unwrap();
    };
    write(paths::EXPORT_PDB, b"pdb");
    write("PIONEER/USBANLZ/P000/00000001/ANLZ0000.DAT", b"anlz");
    let mut d = Device::open(root).unwrap();
    d.adopt(Some("T")).unwrap();
    let index = d.state_dir().join("index.json");
    let written = || {
        let modified = std::fs::metadata(&index).unwrap().modified().unwrap();
        (modified, std::fs::read(&index).unwrap())
    };
    let first = d.scan_fingerprinted(None, &Ctx::silent()).unwrap().fingerprint;
    let before = written();
    std::thread::sleep(std::time::Duration::from_millis(20));
    assert_eq!(d.scan_fingerprinted(None, &Ctx::silent()).unwrap().fingerprint, first);
    assert!(written() == before, "rewrote the cache with nothing changed");
    write(paths::EXPORT_PDB, b"pdb, edited");
    assert_ne!(d.scan_fingerprinted(None, &Ctx::silent()).unwrap().fingerprint, first);
    assert!(written().1 != before.1, "kept the cache of the old database");
}

/// One thread looks at a drive's databases (whether it has an export, when it was exported) while
/// another writes `export.pdb` over and over: every write lands. Regression: on Windows the look's
/// handle failed a rename over the file ("Access is denied"), as the player's poll of the open
/// drive failed an edit.
#[test]
fn a_drive_looked_at_while_its_written_takes_every_write() {
    use std::sync::atomic::{AtomicBool, Ordering};
    let dir = tempfile::tempdir().unwrap();
    let pdb = paths::to_fs(dir.path(), paths::EXPORT_PDB);
    std::fs::create_dir_all(pdb.parent().unwrap()).unwrap();
    fsutil::write_atomic(&pdb, b"0").unwrap();
    let d = Device::open(dir.path()).unwrap();
    let writing = AtomicBool::new(true);
    // The first write that fails ends the writes, and the looks with them.
    let failed = std::thread::scope(|s| {
        s.spawn(|| {
            while writing.load(Ordering::SeqCst) {
                assert!(d.has_export() && paths::is_export_root(d.root()) && d.exported_at().is_some());
            }
        });
        let failed = (1..=200).find_map(|n| fsutil::write_atomic(&pdb, n.to_string().as_bytes()).err());
        writing.store(false, Ordering::SeqCst);
        failed
    });
    assert!(failed.is_none(), "a write failed: {failed:?}");
    assert_eq!(std::fs::read(&pdb).unwrap(), b"200");
}

/// A sync file is read for its `<Sync>` tag alone: none, or one cut off before its `>`, is no
/// sync; in one, automatic sync is on exactly when `AutomaticSync` is `"1"` (cut off before its
/// closing quote, it says nothing), the collection is the `DBID` as an unsigned 32-bit number,
/// and every `<NODE` after it is a playlist.
#[hegel::test(test_cases = 300)]
fn prop_sync_files_say_what_their_sync_tag_says(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let dbid: Option<i64> = tc
        .draw(gs::booleans())
        .then(|| tc.draw(gs::integers::<i64>().min_value(i32::MIN.into()).max_value(u32::MAX.into())));
    let automatic =
        tc.draw(gs::sampled_from(vec!["", " AutomaticSync=\"1\"", " AutomaticSync=\"0\"", " AutomaticSync=\"1"]));
    let (sync, closed) = (tc.draw(gs::weighted_booleans(0.9)), tc.draw(gs::weighted_booleans(0.9)));
    let nodes = tc.draw(gs::integers::<usize>().max_value(5));
    let mut xml = String::from("<?xml version=\"1.0\"?>");
    if sync {
        xml.push_str("<Sync ");
        if let Some(id) = dbid {
            xml.push_str(&format!(" DBID=\"{id}\""));
        }
        xml.push_str(automatic);
        if closed {
            xml.push_str("><Playlists>");
            xml.push_str(&"<NODE Type=\"1\"/>".repeat(nodes));
            xml.push_str("</Playlists></Sync>");
        }
    }
    let parsed = RekordboxSync::parse("device_library", &xml);
    if !(sync && closed) {
        assert_eq!(parsed, None, "{xml}");
        return;
    }
    let want = RekordboxSync {
        library: "device_library",
        automatic: automatic == " AutomaticSync=\"1\"",
        collection: dbid.map(|v| v as u32),
        playlists: nodes,
    };
    assert_eq!(parsed, Some(want), "{xml}");
}

/// A drive whose identity folder can't be written refuses to take or change an identity, to
/// begin or finish a run and to be locked, with an I/O error, and keeps the identity it had. One
/// whose identity file was garbled since it was opened refuses to begin a run, saying which file
/// it can't read. A folder that isn't there isn't a drive with an export.
#[cfg(unix)]
#[hegel::test(test_cases = 20)]
fn prop_a_drive_whose_identity_cant_be_kept_refuses_to_change(tc: hegel::TestCase) {
    use hegel::generators as gs;
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    assert!(matches!(Device::open_export(dir.path().join("gone")), Err(Error::NotFound(_))));
    let mut d = Device::open(dir.path()).unwrap();
    let adopted = tc.draw(gs::booleans());
    if adopted {
        d.adopt(Some("DNA")).unwrap();
    }
    let state = d.state_dir().join("state.json");
    if tc.draw(gs::booleans()) {
        std::fs::create_dir_all(d.state_dir()).unwrap();
        std::fs::write(&state, b"{ not json").unwrap();
        let begun = d.begin(LineageOp::Sync, "sync", None);
        assert!(matches!(&begun, Err(Error::Parse { path, .. }) if *path == state), "{begun:?}");
        return;
    }
    std::fs::create_dir_all(d.state_dir()).unwrap();
    std::fs::set_permissions(d.state_dir(), std::fs::Permissions::from_mode(0o555)).unwrap();
    let writable = std::fs::write(d.state_dir().join("probe"), b"").is_ok();
    let old = serde_json::to_value(d.state()).unwrap();
    let attempts = [
        d.finish(None, &Ctx::silent()),
        d.begin(LineageOp::Sync, "sync", None),
        d.adopt(Some("Other")).map(drop),
        d.reset_identity(&DeviceState::new("Again")),
        d.lock().map(drop),
    ];
    std::fs::set_permissions(d.state_dir(), std::fs::Permissions::from_mode(0o755)).unwrap();
    tc.assume(!writable);
    for a in attempts {
        assert!(matches!(a, Err(Error::Io { .. })), "{a:?}");
    }
    assert_eq!(serde_json::to_value(Device::open(dir.path()).unwrap().state()).unwrap(), old, "nothing recorded");
}
