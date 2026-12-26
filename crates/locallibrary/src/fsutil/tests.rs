use super::*;

#[test]
fn paths_are_made_absolute_lexically() {
    #[cfg(unix)]
    assert_eq!(absolute(Path::new("/a/b/../c/./d")), PathBuf::from("/a/c/d"));
    assert!(absolute(Path::new("x")).is_absolute());
}

/// Regression: a lock was released by closing its file, so it stayed held while a child
/// process another thread was starting still shared the file (until it ran its program), and
/// taking it again right away failed.
#[test]
fn a_lock_is_released_while_a_child_still_shares_its_file() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("lock");
    let lock = FileLock::try_take(&path).unwrap().unwrap();
    assert!(FileLock::try_take(&path).unwrap().is_none(), "held");
    // What a child being started holds: the same open file.
    let shared = lock.0.try_clone().unwrap();
    drop(lock);
    assert!(FileLock::try_take(&path).unwrap().is_some());
    drop(shared);
}

#[test]
fn files_already_there_are_replaced_only_when_asked() {
    let dir = tempfile::tempdir().unwrap();
    let (a, b, c) = (dir.path().join("a.xml"), dir.path().join("b.xml"), dir.path().join("c.xml"));
    for p in [&a, &b] {
        fs::write(p, b"<old/>").unwrap();
    }
    let err = refuse_to_replace(&[&c, &a, &b], false).unwrap_err();
    assert_eq!(err.reason(), Some(Reason::Exists));
    assert!(err.to_string().ends_with("is already there (and 1 more); choose another place, or replace them"), "{err}");
    assert!(refuse_to_replace(&[&a, &b], true).is_ok());
    assert!(write_output(&a, b"<new/>", false).is_err());
    write_output(&c, b"<new/>", false).unwrap();
    assert_eq!(fs::read(&c).unwrap(), b"<new/>");
}

/// A staged copy whose bytes aren't the expected ones is refused, and the file it was to
/// replace stays.
#[test]
fn a_copy_that_doesnt_match_its_hash_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let (src, dst) = (dir.path().join("a.mp3"), dir.path().join("Contents/a.mp3"));
    fs::write(&src, b"audio").unwrap();
    let err = stage_copy(&src, &dst, None, Some(Hash::of(b"other audio")), &Ctx::silent()).unwrap_err();
    assert!(matches!(err, Error::Corrupt { .. }), "{err}");
    assert!(!dst.exists());
    let (tmp, hash) = stage_copy(&src, &dst, Some(1_600_000_000), Some(Hash::of(b"audio")), &Ctx::silent()).unwrap();
    assert_eq!(hash, Hash::of(b"audio"));
    tmp.persist(&dst).unwrap();
    assert_eq!(mtime_secs(&fs::metadata(&dst).unwrap()), 1_600_000_000);
}

/// Regression: setting a time opened the file for writing, so a read-only one, like a vault object,
/// couldn't be dated.
#[cfg(unix)]
#[test]
fn a_read_only_file_can_be_dated() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("object");
    fs::write(&path, b"audio").unwrap();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o444)).unwrap();
    set_mtime(&path, 1_600_000_000).unwrap();
    assert_eq!(mtime_secs(&fs::metadata(&path).unwrap()), 1_600_000_000);
}

#[test]
fn missing_files_read_as_nothing_and_remove_as_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("state.json");
    assert_eq!(read_json_opt::<u32>(&path).unwrap(), None);
    assert!(!file_exists(&path));
    fs::write(&path, b"{").unwrap();
    assert!(file_exists(&path));
    assert!(matches!(read_json_opt::<u32>(&path), Err(Error::Parse { .. })));
    assert!(matches!(read_json_opt::<u32>(dir.path()), Err(Error::Io { .. })), "a folder");
    assert!(remove_if_exists(&path).unwrap());
    assert!(!remove_if_exists(&path).unwrap());
    #[cfg(unix)]
    assert_eq!(absolute(Path::new("/a/./b")), PathBuf::from("/a/b"));
}

/// Flushing a copied file works on every platform (on Windows it once failed with "Access is
/// denied"), leaves its contents and modification time alone, and skips files that are gone.
#[test]
fn flush_then_stamp() {
    let dir = tempfile::tempdir().unwrap();
    let (src, dst) = (dir.path().join("a.mp3"), dir.path().join("Contents/b.mp3"));
    fs::write(&src, b"audio").unwrap();
    copy_file(&src, &dst, None, None, false, &Ctx::silent()).unwrap();
    flush(&[dst.clone(), dir.path().join("gone.mp3")]).unwrap();
    set_mtime(&dst, 1_600_000_000).unwrap();
    flush(std::slice::from_ref(&dst)).unwrap();
    assert_eq!(fs::read(&dst).unwrap(), b"audio");
    assert_eq!(mtime_secs(&fs::metadata(&dst).unwrap()), 1_600_000_000);
}

/// Regression: files written through a temp file got tempfile's 0600, so an export (or a file
/// it replaced) was readable by its owner only.
#[cfg(unix)]
#[test]
fn written_files_get_the_usual_permissions() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let mode = |p: &Path| fs::metadata(p).unwrap().permissions().mode() & 0o777;
    // What a new file gets here (the umask is the process's).
    let plain = dir.path().join("plain.txt");
    fs::write(&plain, b"x").unwrap();
    let (new, copied) = (dir.path().join("new.m3u8"), dir.path().join("Contents/a.mp3"));
    write_atomic(&new, b"#EXTM3U").unwrap();
    copy_file(&plain, &copied, None, None, true, &Ctx::silent()).unwrap();
    assert_eq!((mode(&new), mode(&copied)), (mode(&plain), mode(&plain)));
    fs::set_permissions(&new, fs::Permissions::from_mode(0o640)).unwrap();
    write_atomic(&new, b"#EXTM3U again").unwrap();
    assert_eq!(mode(&new), 0o640, "a file replaced keeps its permissions");
}

/// A copy on `src`'s volume (a clone where the volume has them) is its own file: a tag written
/// into it stays out of `src`, in place or by rewriting it.
#[test]
fn a_copy_beside_its_source_is_written_apart_from_it() {
    let dir = tempfile::tempdir().unwrap();
    let (src, dst) = (dir.path().join("a.mp3"), dir.path().join("Contents/a.mp3"));
    let audio = vec![7u8; 300_000];
    fs::write(&src, &audio).unwrap();
    let copied = copy_file(&src, &dst, Some(1_600_000_000), None, false, &Ctx::silent()).unwrap();
    assert_eq!(copied, Hash::of(&audio), "the hash of what was written");
    assert_eq!(fs::read(&dst).unwrap(), audio);
    assert_eq!(mtime_secs(&fs::metadata(&dst).unwrap()), 1_600_000_000);

    let mut opened = File::options().write(true).open(&dst).unwrap();
    opened.write_all(b"ID3 tag").unwrap();
    drop(opened);
    assert_eq!(fs::read(&src).unwrap(), audio, "a write to the copy reached its source");

    let tmp = temp_for(dir.path(), &dst, "").unwrap();
    let tagged = reflink_or_copy(&src, tmp).unwrap();
    assert_eq!(fs::read(tagged.path()).unwrap(), audio);
    assert_eq!(tagged.as_file().metadata().unwrap().len(), audio.len() as u64, "its open file is the copy");
}

/// A run cut off between making a clone and putting it in place leaves it where scans pass over
/// it: a copy on its source's volume is never made under a name of its own.
#[test]
fn a_drive_copy_beside_its_source_is_made_under_a_name_scans_pass_over() {
    let dir = tempfile::tempdir().unwrap();
    let (src, dst) = (dir.path().join("a.mp3"), dir.path().join("Contents/b.mp3"));
    fs::write(&src, vec![7; 300_000]).unwrap();
    let saw = std::sync::Mutex::new(Vec::new());
    let contents = dir.path().join("Contents");
    let look = |_: &crate::progress::Event| {
        let names = fs::read_dir(&contents).into_iter().flatten().flatten();
        saw.lock().unwrap().extend(names.map(|e| e.file_name().to_string_lossy().into_owned()));
    };
    copy_for_drive(&src, &dst, None, &Ctx::new(&look, Default::default())).unwrap();
    let saw = saw.into_inner().unwrap();
    assert!(!saw.is_empty());
    assert!(saw.iter().all(|n| paths::is_ignored_name(n)), "{saw:?}");
}

/// [`copy_file`] onto another volume, where nothing can be cloned, copies bytes. Linux's
/// `/dev/shm` is such a volume; elsewhere the test has none to use.
#[test]
fn a_copy_to_another_volume_is_made_of_bytes() {
    let Ok(other) = tempfile::tempdir_in("/dev/shm") else { return };
    let dir = tempfile::tempdir().unwrap();
    assert!(!same_volume(dir.path(), other.path()));
    let (src, dst) = (dir.path().join("a.mp3"), other.path().join("a.mp3"));
    fs::write(&src, b"the audio").unwrap();
    let copied = copy_file(&src, &dst, None, None, false, &Ctx::silent()).unwrap();
    assert_eq!((copied, fs::read(&dst).unwrap()), (Hash::of(b"the audio"), b"the audio".to_vec()));
    assert_eq!(
        reflink_or_copy(&src, temp_for(other.path(), &dst, "").unwrap()).map(|t| fs::read(t.path()).unwrap()).unwrap(),
        b"the audio"
    );
}

/// What a write for a drive replaces is there until the new file is whole: a copy that fails
/// leaves it as it was, and a file that's new is removed again.
#[test]
fn a_drive_copy_that_fails_keeps_what_was_there_and_leaves_nothing_new() {
    let dir = tempfile::tempdir().unwrap();
    let (src, there, new) = (dir.path().join("a.mp3"), dir.path().join("there.mp3"), dir.path().join("sub/new.mp3"));
    fs::write(&src, b"the audio").unwrap();
    fs::write(&there, b"the old audio").unwrap();
    let wrong = Some(Hash::of(b"something else"));
    assert!(matches!(copy_for_drive(&src, &there, wrong, &Ctx::silent()), Err(Error::Corrupt { .. })));
    assert_eq!(fs::read(&there).unwrap(), b"the old audio");
    assert!(matches!(copy_for_drive(&src, &new, wrong, &Ctx::silent()), Err(Error::Corrupt { .. })));
    assert!(!new.exists());
    assert_eq!(temp_files(dir.path()), Vec::<String>::new());

    assert_eq!(copy_for_drive(&src, &there, None, &Ctx::silent()).unwrap(), Hash::of(b"the audio"));
    assert_eq!(fs::read(&there).unwrap(), b"the audio");
    write_for_drive(&there, b"newer").unwrap();
    assert_eq!(fs::read(&there).unwrap(), b"newer");
    assert_eq!(temp_files(dir.path()), Vec::<String>::new());
}

/// A partial new file is visible only on platforms where its recovery note can be made durable.
/// Windows uses an ignored temp name, as every platform does when replacing an existing file.
#[hegel::test(test_cases = 4)]
#[hegel::explicit_test_case(existing = false)]
#[hegel::explicit_test_case(existing = true)]
fn prop_a_drive_write_uses_a_recoverable_name(tc: hegel::TestCase) {
    let existing = tc.draw(hegel::generators::booleans());
    let dir = tempfile::tempdir().unwrap();
    let dst = dir.path().join("a.mp3");
    if existing {
        fs::write(&dst, b"old").unwrap();
    }
    let (direct, mut file) = fresh_or_temp(&dst).unwrap();
    file.write_all(b"partial").unwrap();
    assert_eq!(direct, !cfg!(windows) && !existing);
    if direct {
        assert_eq!(file.path(), dst);
    } else {
        assert!(paths::is_ignored_name(file.path().file_name().unwrap().to_str().unwrap()));
        assert_eq!(fs::read(&dst).ok(), existing.then(|| b"old".to_vec()));
    }
    drop(file);
    assert_eq!(fs::read(&dst).ok(), existing.then(|| b"old".to_vec()));
    assert!(temp_files(dir.path()).is_empty());
}

/// Files in `dir` that a writer's temp files left.
fn temp_files(dir: &Path) -> Vec<String> {
    fs::read_dir(dir)
        .map(|rd| {
            rd.flatten()
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .filter(|n| n.starts_with(paths::TEMP_PREFIX))
                .collect()
        })
        .unwrap_or_default()
}

/// Every way of writing a file: where it can write, the file ends up holding exactly the bytes
/// (a staged one only once persisted, a copy stamped with its time and checked against its hash);
/// where it can't (the place is a folder, its folder is a file, it has no folder, the source is
/// gone, the copy isn't what was expected), it fails, and what was there stays as it was with no
/// temp file left behind.
#[hegel::test(test_cases = 50)]
#[hegel::explicit_test_case(writer = 0u8, obstacle = 0u8, durable = false, mtime = None::<i64>)]
#[hegel::explicit_test_case(writer = 5u8, obstacle = 4u8, durable = true, mtime = Some(1_600_000_000i64))]
#[hegel::explicit_test_case(writer = 6u8, obstacle = 1u8, durable = false, mtime = Some(1_600_000_000i64))]
#[hegel::explicit_test_case(writer = 7u8, obstacle = 2u8, durable = false, mtime = None::<i64>)]
#[hegel::explicit_test_case(writer = 1u8, obstacle = 3u8, durable = false, mtime = None::<i64>)]
// Each writer once where its folder is missing, or a folder stands where it would persist.
#[hegel::explicit_test_case(writer = 2u8, obstacle = 3u8, durable = false, mtime = None::<i64>)]
#[hegel::explicit_test_case(writer = 4u8, obstacle = 3u8, durable = false, mtime = None::<i64>)]
#[hegel::explicit_test_case(writer = 5u8, obstacle = 3u8, durable = false, mtime = None::<i64>)]
#[hegel::explicit_test_case(writer = 6u8, obstacle = 3u8, durable = false, mtime = None::<i64>)]
#[hegel::explicit_test_case(writer = 0u8, obstacle = 1u8, durable = false, mtime = None::<i64>)]
#[hegel::explicit_test_case(writer = 1u8, obstacle = 1u8, durable = false, mtime = None::<i64>)]
#[hegel::explicit_test_case(writer = 2u8, obstacle = 1u8, durable = false, mtime = None::<i64>)]
#[hegel::explicit_test_case(writer = 5u8, obstacle = 1u8, durable = true, mtime = None::<i64>)]
#[hegel::explicit_test_case(writer = 6u8, obstacle = 5u8, durable = false, mtime = None::<i64>)]
#[hegel::explicit_test_case(writer = 6u8, obstacle = 0u8, durable = false, mtime = None::<i64>)]
fn prop_a_write_lands_whole_or_not_at_all(tc: hegel::TestCase) {
    use hegel::generators as gs;
    // write_atomic, write_private, write_deferred, write_output, stage_bytes, copy_file,
    // stage_copy, write_json_atomic, copy_for_drive, write_for_drive.
    let writer = tc.draw(gs::integers::<u8>().max_value(9));
    // None, the place is a folder, its folder is a file, no folder at all, the source is gone
    // (copies), the copy isn't the expected one (copies).
    let obstacle = tc.draw(gs::integers::<u8>().max_value(5));
    let durable = tc.draw(gs::booleans());
    let mtime = tc.draw(gs::optional(gs::integers::<i64>().min_value(1_000_000_000).max_value(1_900_000_000)));
    let copies = matches!(writer, 5 | 6 | 8);
    let bytes: &[u8] = if writer == 7 { b"[\n  1,\n  2\n]\n" } else { b"the new bytes" };
    let dir = tempfile::tempdir().unwrap();
    let src = dir.path().join("src.bin");
    fs::write(&src, bytes).unwrap();
    let folder = dir.path().join("out");
    fs::create_dir(&folder).unwrap();
    let mut dst = folder.join("file.bin");
    match obstacle {
        1 => fs::create_dir(&dst).unwrap(),
        2 => {
            fs::write(folder.join("plain"), b"a file").unwrap();
            dst = folder.join("plain/file.bin");
        }
        3 => dst = PathBuf::from("/"),
        4 if copies => fs::remove_file(&src).unwrap(),
        _ => {}
    }
    let wrong = obstacle == 5 && copies;
    let expected = match (copies, wrong) {
        (true, true) => Some(Hash::of(b"other bytes")),
        (true, false) => Some(Hash::of(bytes)),
        _ => None,
    };
    let ctx = Ctx::silent();
    let result: Result<Option<tempfile::NamedTempFile>> = match writer {
        0 => write_atomic(&dst, bytes).map(|()| None),
        1 => write_private(&dst, bytes).map(|()| None),
        2 => write_deferred(&dst, bytes).map(|()| None),
        3 => write_output(&dst, bytes, true).map(|()| None),
        4 => stage_bytes(&dst, bytes).map(Some),
        5 => copy_file(&src, &dst, mtime, expected, durable, &ctx).map(|h| {
            assert_eq!(h, Hash::of(bytes));
            None
        }),
        6 => stage_copy(&src, &dst, mtime, expected, &ctx).map(|(t, h)| {
            assert_eq!(h, Hash::of(bytes));
            Some(t)
        }),
        7 => write_json_atomic(&dst, &[1, 2]).map(|()| None),
        8 => copy_for_drive(&src, &dst, expected, &ctx).map(|h| {
            assert_eq!(h, Hash::of(bytes));
            None
        }),
        _ => write_for_drive(&dst, bytes).map(|()| None),
    };
    // Staging writes only next to the place: a folder there stops the persisting instead.
    let staged_only = matches!(writer, 4 | 6);
    let fails = matches!(obstacle, 2 | 3) || (obstacle == 1 && !staged_only) || (copies && obstacle >= 4);
    match result {
        Ok(staged) => {
            assert!(!fails, "writer {writer}, obstacle {obstacle}");
            if let Some(tmp) = staged {
                assert!(!dst.is_file(), "not until persisted");
                if obstacle == 1 {
                    assert!(tmp.persist(&dst).is_err());
                    assert!(dst.is_dir() && temp_files(&folder).is_empty());
                    return;
                }
                tmp.persist(&dst).unwrap();
            }
            assert_eq!(fs::read(&dst).unwrap(), bytes);
            if let (true, Some(secs)) = (matches!(writer, 5 | 6), mtime) {
                assert_eq!(mtime_secs(&fs::metadata(&dst).unwrap()), secs);
            }
        }
        Err(e) => {
            assert!(fails, "writer {writer}, obstacle {obstacle}: {e}");
            match obstacle {
                1 => assert!(dst.is_dir() && fs::read_dir(&dst).unwrap().next().is_none()),
                2 => assert_eq!(fs::read(folder.join("plain")).unwrap(), b"a file"),
                3 => assert!(matches!(e, Error::Invalid(ref m) if m.ends_with("has no parent")), "{e}"),
                _ => assert!(!dst.exists()),
            }
            if wrong {
                assert!(matches!(e, Error::Corrupt { .. }), "{e}");
            }
        }
    }
    assert!(temp_files(&folder).is_empty(), "{:?}", temp_files(&folder));
}

/// JSON written is read back as it was; a value JSON can't hold isn't written; a missing file
/// reads as nothing only where that's allowed; and something that isn't a JSON file is an error
/// naming it.
#[hegel::test(test_cases = 40)]
#[hegel::explicit_test_case(entries = vec![(3i64, "x".to_string())], keyed = true)]
#[hegel::explicit_test_case(entries = Vec::<(i64, String)>::new(), keyed = false)]
fn prop_json_reads_back_what_was_written(tc: hegel::TestCase) {
    use hegel::generators as gs;
    use indexmap::IndexMap;
    let entries: Vec<(i64, String)> =
        tc.draw(gs::vecs(gs::tuples!(gs::integers::<i64>(), gs::text().max_size(6))).max_size(4));
    // Keyed by a pair, which JSON objects can't be.
    let keyed = tc.draw(gs::booleans());
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("state.json");
    let by_name: IndexMap<String, i64> = entries.iter().map(|(n, s)| (s.clone(), *n)).collect();
    write_json_atomic(&path, &by_name).unwrap();
    assert_eq!(read_json::<IndexMap<String, i64>>(&path).unwrap(), by_name);
    assert_eq!(read_json_opt::<IndexMap<String, i64>>(&path).unwrap(), Some(by_name.clone()));
    if keyed {
        let by_pair: IndexMap<(i64, i64), i64> = entries.iter().map(|(n, _)| ((*n, *n), *n)).collect();
        let result = write_json_atomic(&dir.path().join("pairs.json"), &by_pair);
        // An empty map is `{}`, whatever its keys.
        assert_eq!(result.is_err(), !by_pair.is_empty());
        assert!(matches!(result, Ok(()) | Err(Error::Invalid(_))));
    }
    let missing = dir.path().join("missing.json");
    assert_eq!(read_json_opt::<IndexMap<String, i64>>(&missing).unwrap(), None);
    assert!(matches!(read_json::<IndexMap<String, i64>>(&missing), Err(Error::Io { path, .. }) if path == missing));
    assert!(
        matches!(read_json_opt::<IndexMap<String, i64>>(dir.path()), Err(Error::Io { path, .. }) if path == dir.path())
    );
    fs::write(&path, b"{\"a\":").unwrap();
    assert!(matches!(read_json::<IndexMap<String, i64>>(&path), Err(Error::Parse { .. })));
}

/// Flushing makes every file that's there durable and skips the ones that are gone, but a file it
/// may not open stops it, naming the file; a file exists for reading exactly when it opens.
#[cfg(unix)]
#[hegel::test(test_cases = 30)]
#[hegel::explicit_test_case(kinds = vec![0u8, 1, 2])]
#[hegel::explicit_test_case(kinds = vec![1u8, 0])]
fn prop_flushing_skips_the_gone_and_stops_at_the_unreadable(tc: hegel::TestCase) {
    use hegel::generators as gs;
    use std::os::unix::fs::PermissionsExt;
    // There, gone, unreadable.
    let kinds: Vec<u8> = tc.draw(gs::vecs(gs::integers::<u8>().max_value(2)).max_size(5));
    let dir = tempfile::tempdir().unwrap();
    let files: Vec<PathBuf> = kinds.iter().enumerate().map(|(n, _)| dir.path().join(format!("{n}.mp3"))).collect();
    let mut denied = Vec::new();
    for (p, kind) in files.iter().zip(&kinds) {
        if *kind != 1 {
            fs::write(p, b"audio").unwrap();
        }
        if *kind == 2 {
            fs::set_permissions(p, fs::Permissions::from_mode(0o000)).unwrap();
            // Root opens anything.
            denied.push(File::open(p).is_err());
        } else {
            denied.push(false);
        }
    }
    let result = flush(&files);
    let opens: Vec<bool> = files.iter().map(|p| file_exists(p)).collect();
    for (p, kind) in files.iter().zip(&kinds) {
        if *kind == 2 {
            fs::set_permissions(p, fs::Permissions::from_mode(0o644)).unwrap();
        }
    }
    let first_denied = denied.iter().position(|d| *d);
    match result {
        Ok(()) => assert!(first_denied.is_none()),
        Err(Error::Io { path, .. }) => assert_eq!(Some(path), first_denied.map(|i| files[i].clone())),
        Err(e) => panic!("{e}"),
    }
    for ((o, kind), d) in opens.iter().zip(&kinds).zip(&denied) {
        assert_eq!(*o, *kind != 1 && !d);
    }
    // Making the renames into a folder durable asks nothing of one that isn't there.
    sync_dir(dir.path());
    sync_dir(&dir.path().join("gone"));
    for (p, kind) in files.iter().zip(&kinds) {
        assert_eq!(p.exists(), *kind != 1);
    }
}

/// Ahead of a rewrite, a missing or damaged file reads as empty and what's kept reads as it is. A
/// file that can't be read says so: its folder here, on every platform.
#[hegel::test(test_cases = 20)]
fn prop_only_a_damaged_file_is_written_anew(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("kept.json");
    let kept = tc.draw(gs::integers::<u32>().min_value(1));
    let read = || unless_damaged(read_json_opt::<u32>(&path));
    match tc.draw(gs::integers::<u8>().max_value(3)) {
        0 => assert_eq!(read().unwrap(), None),
        1 => {
            fs::write(&path, kept.to_string()).unwrap();
            assert_eq!(read().unwrap(), Some(kept));
        }
        2 => {
            fs::write(&path, format!("[{kept}")).unwrap();
            assert_eq!(read().unwrap(), None);
        }
        _ => {
            fs::create_dir(&path).unwrap();
            assert!(matches!(read(), Err(Error::Io { path: p, .. }) if p == path));
        }
    }
}

/// A drive's lock: one holder at a time (whether it waited for it or tried), a reader never makes
/// the file, and a lock in a folder that isn't there can't be had.
#[hegel::test(test_cases = 40)]
#[hegel::explicit_test_case(steps = vec![0u8, 1, 2, 3, 1, 4])]
fn prop_a_lock_has_one_holder_at_a_time(tc: hegel::TestCase) {
    use hegel::generators as gs;
    // Wait, try, try as a reader, release, check the file.
    let steps: Vec<u8> = tc.draw(gs::vecs(gs::integers::<u8>().max_value(4)).max_size(8));
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("lock");
    let mut held: Option<FileLock> = None;
    let mut made = false;
    for step in steps {
        match step {
            0 if held.is_none() => {
                held = Some(FileLock::wait(&path).unwrap());
                made = true;
            }
            0 | 1 => {
                let got = FileLock::try_take(&path).unwrap();
                made = true;
                assert_eq!(got.is_some(), held.is_none());
                if held.is_none() {
                    held = got;
                }
            }
            2 => match FileLock::try_take_existing(&path) {
                Ok(got) => {
                    assert!(made);
                    assert_eq!(got.is_some(), held.is_none());
                }
                Err(e) => assert!(!made && e.kind() == std::io::ErrorKind::NotFound, "{e}"),
            },
            3 => held = None,
            _ => assert_eq!(path.exists(), made),
        }
    }
    let nowhere = dir.path().join("gone/lock");
    assert!(matches!(FileLock::wait(&nowhere), Err(Error::Io { path, .. }) if path == nowhere));
    assert!(matches!(FileLock::try_take(&nowhere), Err(Error::Io { path, .. }) if path == nowhere));
    assert!(!dir.path().join("gone").exists());
}

/// A rename waits for a look [`unreplaced`] is taking (on Windows the look's handles would fail
/// it), and is made once the look is done.
#[test]
fn a_rename_waits_for_a_look_to_finish() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("export.pdb");
    fs::write(&path, b"old").unwrap();
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::scope(|s| {
        unreplaced(|| {
            s.spawn(|| tx.send(write_atomic(&path, b"new")).unwrap());
            assert!(rx.recv_timeout(std::time::Duration::from_millis(100)).is_err(), "renamed during the look");
            assert_eq!(fs::read(&path).unwrap(), b"old");
        });
        rx.recv().unwrap().unwrap();
    });
    assert_eq!(fs::read(&path).unwrap(), b"new");
}

/// A file someone else has open is replaced all the same, and their handle goes on reading what
/// it opened. Regression: on Windows the rename failed ("Access is denied") while another process
/// had the file open, so a `drive verify` beside the sidecar, whose watcher opens the vault's
/// `drives.json` every second, failed now and then.
#[test]
fn a_file_open_elsewhere_is_replaced() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("drives.json");
    fs::write(&path, b"old").unwrap();
    // Opened as another process opens it: not a look `unreplaced` takes.
    let mut open = File::open(&path).unwrap();
    write_atomic(&path, b"new").unwrap();
    assert_eq!(fs::read(&path).unwrap(), b"new");
    let mut held = Vec::new();
    std::io::Read::read_to_end(&mut open, &mut held).unwrap();
    assert_eq!(held, b"old");
}

/// One thread reads a JSON file while another writes it over and over: every read finds the file
/// whole, and every write lands. Regression: on Windows a rename over the file while a read held
/// it open failed ("Access is denied"), as a plugin's settings changed while its service ran.
#[test]
fn a_file_read_while_its_rewritten_is_read_whole() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("settings.json");
    write_json_atomic(&path, &0u32).unwrap();
    let writing = std::sync::atomic::AtomicBool::new(true);
    std::thread::scope(|s| {
        s.spawn(|| {
            let mut last = 0;
            while writing.load(std::sync::atomic::Ordering::SeqCst) {
                let read: u32 = read_json(&path).unwrap();
                assert!(read >= last, "read {read} after {last}");
                last = read;
            }
        });
        for n in 1..=50u32 {
            write_json_atomic(&path, &n).unwrap();
        }
        writing.store(false, std::sync::atomic::Ordering::SeqCst);
    });
    assert_eq!(read_json::<u32>(&path).unwrap(), 50);
}

/// A file's size and mtime recorded at `at` count as settled exactly when no rewrite after `at`
/// can show an mtime [`mtime_eq`] takes for the recorded one: a rewrite at second `t` (at or after
/// `at`) shows `t` where mtimes are kept to the second, and `t` rounded down to an even second on
/// FAT32. Unsettled, a FAT32 file (even mtime) has such a rewrite: one at `at` itself. Regression:
/// the hash cache and scrub each had a window of their own, neither allowing for that drift.
#[hegel::test(test_cases = 300)]
fn prop_settled_means_no_rewrite_since_can_look_unchanged(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let mtime: i64 = tc.draw(gs::integers::<i64>().min_value(1_000_000_000).max_value(2_000_000_000));
    let at = mtime + tc.draw(gs::integers::<i64>().min_value(0).max_value(12));
    let later = tc.draw(gs::integers::<i64>().min_value(0).max_value(10));
    let rewrite = at + later;
    let shown = [rewrite, rewrite - rewrite.rem_euclid(2)];
    if settled(mtime, at) {
        assert!(shown.iter().all(|s| !mtime_eq(mtime, *s)), "mtime {mtime}, recorded {at}, rewritten {rewrite}");
    }
    let fat = mtime - mtime.rem_euclid(2);
    if !settled(fat, at.max(fat)) {
        let at = at.max(fat);
        assert!(
            mtime_eq(fat, at - at.rem_euclid(2)),
            "FAT mtime {fat}, recorded {at}: a rewrite at {at} looks unchanged"
        );
    }
}

/// Waiting longer than `after` (an online-only file downloading), the wait is said once, naming
/// what it's for; finishing in time, nothing is said. Each closure waits on the other side's
/// signal, not on a clock, so neither case depends on timing.
#[test]
fn a_slow_wait_is_said_once() {
    use std::sync::mpsc;
    use std::time::Duration;
    let (said, heard) = mpsc::channel::<String>();
    let said = std::sync::Mutex::new(said);
    let tell = move |e: &crate::progress::Event| {
        if let crate::progress::Event::Warning { message } = e {
            let _ = said.lock().unwrap().send(message.clone());
        }
    };
    let ctx = Ctx::new(&tell, crate::progress::CancelToken::new());
    let waited = warn_if_slow(&ctx, Duration::from_millis(1), "waiting for a.mp3".into(), || {
        heard.recv_timeout(Duration::from_secs(60)).expect("the warning comes while it waits")
    });
    assert_eq!(waited, "waiting for a.mp3");
    let quick = warn_if_slow(&ctx, Duration::from_secs(3600), "waiting for b.mp3".into(), || 7);
    assert_eq!(quick, 7);
    assert!(heard.try_recv().is_err(), "nothing said for a quick one");
}

/// A temp file that can't be made in a folder (it isn't there, or it's a file) is an error about
/// that folder, saying why, without the random name tempfile tried.
#[hegel::test(test_cases = 20)]
fn prop_temp_file_errors_name_the_folder(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let dir = tempfile::tempdir().unwrap();
    let name: String = tc.draw(gs::text().alphabet("abc").min_size(1).max_size(8));
    let folder = dir.path().join(&name);
    let a_file = tc.draw(gs::booleans());
    if a_file {
        fs::write(&folder, b"").unwrap();
    }
    match temp_for(&folder, &folder.join("out.json"), ".json") {
        Err(Error::Io { path, source }) => {
            assert_eq!(path, folder);
            let message = source.to_string();
            assert!(!message.contains(" at path ") && !message.contains(paths::TEMP_PREFIX), "{message}");
            if !a_file {
                assert_eq!(source.kind(), std::io::ErrorKind::NotFound);
            }
        }
        other => panic!("{other:?}"),
    }
}

/// Paths are on the same volume when the nearest folder of each that's there is: folders an
/// export would make below one temp folder are, and none of them is on the volume of `/dev`.
#[cfg(unix)]
#[hegel::test(test_cases = 50)]
fn prop_paths_are_on_a_volume_by_their_nearest_folder(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let dir = tempfile::tempdir().unwrap();
    let below = |tc: &hegel::TestCase| {
        let parts: Vec<String> = tc.draw(gs::vecs(gs::sampled_from(vec!["a".to_string(), "b".into()])).max_size(3));
        let p = parts.iter().fold(dir.path().to_path_buf(), |p, c| p.join(c));
        if tc.draw(gs::booleans()) {
            fs::create_dir_all(&p).unwrap();
        }
        p
    };
    let (a, b) = (below(&tc), below(&tc));
    assert!(same_volume(&a, &b), "{} {}", a.display(), b.display());
    let dev = Path::new("/dev/locallibrary-not-there");
    assert!(!same_volume(&a, dev) && !same_volume(dev, &b));
}

/// Work that takes longer than its time (an online-only file downloading) is said once, in the
/// words given, and its result comes back either way; work done in time says nothing. Each side
/// waits on the other's signal, not on a clock.
#[hegel::test(test_cases = 20)]
fn prop_slow_work_is_said_once(tc: hegel::TestCase) {
    use hegel::generators as gs;
    use std::sync::mpsc;
    use std::time::Duration;
    let waiting: String = tc.draw(gs::text().min_size(1).max_size(20));
    let value = tc.draw(gs::integers::<u32>());
    let slow = tc.draw(gs::booleans());
    let (said, heard) = mpsc::channel::<String>();
    let said = std::sync::Mutex::new(said);
    let tell = move |e: &crate::progress::Event| {
        if let crate::progress::Event::Warning { message } = e {
            let _ = said.lock().unwrap().send(message.clone());
        }
    };
    let ctx = Ctx::new(&tell, crate::progress::CancelToken::new());
    let after = Duration::from_millis(if slow { 1 } else { 3_600_000 });
    let got = warn_if_slow(&ctx, after, waiting.clone(), || {
        if slow {
            assert_eq!(heard.recv_timeout(Duration::from_secs(60)).expect("said while it waits"), waiting);
        }
        value
    });
    assert_eq!(got, value);
    assert!(heard.try_recv().is_err(), "said once at most");
}

/// Pruning from a folder removes it and each parent left empty, up to the first that isn't (or
/// the stop, which stays); a folder outside the stop is left alone.
#[hegel::test(test_cases = 50)]
fn prop_empty_folders_are_pruned_up_to_the_stop(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let dir = tempfile::tempdir().unwrap();
    let stop = dir.path().join("stop");
    let depth = tc.draw(gs::integers::<usize>().min_value(1).max_value(4));
    let chain: Vec<PathBuf> = (1..=depth).map(|n| (0..n).fold(stop.clone(), |p, i| p.join(format!("d{i}")))).collect();
    fs::create_dir_all(&chain[depth - 1]).unwrap();
    // A file in one of them (or none) keeps it and its parents.
    let kept = tc.draw(gs::integers::<usize>().max_value(depth));
    if kept < depth {
        fs::write(chain[kept].join("keep"), b"").unwrap();
    }
    let outside = tc.draw(gs::booleans());
    let from = if outside { dir.path().join("elsewhere") } else { chain[depth - 1].clone() };
    fs::create_dir_all(&from).unwrap();
    prune_empty_dirs(&from, &stop);
    assert_eq!(from.exists(), outside || kept == depth - 1, "{kept} of {depth}");
    for (i, d) in chain.iter().enumerate() {
        assert_eq!(d.exists(), outside || i <= kept.min(depth - 1) && kept < depth, "{i}: {kept} of {depth}");
    }
    assert!(stop.exists());
}

/// A path made absolute against the current folder keeps the folder's own components, then
/// those of the path with `.` dropped and `..` taking off the one before.
#[hegel::test(test_cases = 200)]
fn prop_paths_are_made_absolute_lexically(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let parts: Vec<&str> = tc.draw(gs::vecs(gs::sampled_from(vec!["a", "b", ".", ".."])).min_size(1).max_size(6));
    let rel: PathBuf = parts.iter().collect();
    let cwd = std::env::current_dir().unwrap();
    let mut want: Vec<std::ffi::OsString> = cwd.components().map(|c| c.as_os_str().to_owned()).collect();
    // What `..` stops at: `/`, or on Windows the drive and its `\`.
    let root = cwd.components().filter(|c| !matches!(c, std::path::Component::Normal(_))).count();
    for p in &parts {
        match *p {
            "." => {}
            ".." => {
                if want.len() > root {
                    want.pop();
                }
            }
            p => want.push(p.into()),
        }
    }
    let got = absolute(&rel);
    assert!(got.is_absolute(), "{}", got.display());
    assert_eq!(got, want.iter().collect::<PathBuf>(), "{}", rel.display());
}
