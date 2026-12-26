//! Between drives: `compare` says which is newer, `sync` copies the newer over the older, and
//! `merge` adds one's tracks and playlists to another; on one drive, `convert` writes one database
//! from the other and `clean` takes out rekordbox's demo samples. Each shows its plan first.

use crate::support::{Env, PDB, club_export, line, path};

/// `compare` says which drive is newer and why, what differs, and what to run.
#[test]
fn comparisons_say_which_drive_is_newer_and_what_to_do() {
    let env = Env::new();
    let (a, b) = (env.demo("A"), env.blank("B"));
    env.ok(&["--yes", "sync", "--from", path(&a), path(&b)]);
    assert!(env.ok(&["diff", "A", "B", "--summary"]).starts_with("A and B are identical"));

    env.ok(&["--yes", "track", "set", "A", "--track", "1", "--rating", "2"]);
    env.ok(&["--yes", "playlist", "new", "A", "Warmup", "--track", "1"]);
    let newer = env.ok(&["diff", "A", "B", "--summary"]);
    assert!(newer.starts_with("A is newer than B [high confidence]"), "{newer}");
    assert!(line(&newer, "  A ").contains("2 tracks, 1 playlists, exported "), "{newer}");
    assert!(newer.contains("Evidence\n  • A previously held B's current state (favors A)"), "{newer}");
    assert!(newer.contains("~ tracks (1):\n    Loopmasters - Demo Track 1 (rating)"), "{newer}");
    assert!(newer.contains("+ playlists (1):\n    Warmup"), "{newer}");
    assert!(newer.ends_with("run `locallibrary sync` with the same two drives to update the older one\n"));
    assert!(env.ok(&["diff", "B", "A", "--summary"]).starts_with("A is newer than B"), "either way round");

    env.ok(&["--yes", "track", "set", "B", "--track", "2", "--rating", "1"]);
    let diverged = env.ok(&["diff", "A", "B", "--summary"]);
    assert!(diverged.starts_with("A and B have both changed since they were last in sync"), "{diverged}");
    assert!(diverged.contains("pick a winner, or `locallibrary merge` to combine"), "{diverged}");

    // Another library: long lists are cut short.
    env.club("Other");
    let unrelated = env.ok(&["diff", "A", "Other", "--summary"]);
    assert!(unrelated.starts_with("A and Other hold different exports (0% overlap)"), "{unrelated}");
    assert!(unrelated.contains("+ tracks (12):") && unrelated.contains("    ... and 2 more"), "{unrelated}");
    assert!(unrelated.ends_with("use `locallibrary merge <source> <target>` to combine them\n"), "{unrelated}");
}

/// A drive whose audio was cut short or deleted is damaged, not newer: `diff` names the files and
/// `status` how to put them back.
#[test]
fn a_drive_with_audio_lost_is_damaged_not_newer() {
    let env = Env::new();
    let b = env.blank("B");
    env.demo("A");
    env.ok(&["--yes", "drive", "adopt", "A", "--name", "Main"]);
    env.ok(&["pull", "Main"]);
    env.ok(&["--yes", "sync", "--from", "Main", path(&b)]);
    let mut audio: Vec<_> = walkdir::WalkDir::new(b.join("Contents"))
        .into_iter()
        .flatten()
        .filter(|e| e.file_type().is_file())
        .map(|e| e.into_path())
        .collect();
    audio.sort();
    let [short, gone] = &audio[..] else { panic!("{audio:?}") };
    let file = std::fs::File::options().write(true).open(short).unwrap();
    file.set_len(file.metadata().unwrap().len() / 2).unwrap();
    std::fs::remove_file(gone).unwrap();

    let said = env.ok(&["diff", "Main", "B", "--summary"]);
    assert!(
        said.starts_with("B has 2 damaged or missing audio files that Main has intact [high confidence]"),
        "{said}"
    );
    let key = |p: &std::path::Path| p.strip_prefix(&b).unwrap().to_string_lossy().replace('\\', "/");
    let lists = format!("Damaged on B\n  missing (1):\n    {}\n  cut short (1):\n    {}\n", key(gone), key(short));
    assert!(said.contains(&lists), "{said}");
    assert!(line(&env.ok(&["status"]), "B ").contains("damaged (locallibrary drive verify B --repair)"));

    // The command status names puts the files back.
    let repaired = env.ok(&["--yes", "drive", "verify", "B", "--repair"]);
    let status = env.ok(&["status"]);
    assert!(line(&status, "B ").contains("up to date"), "{repaired}\n{status}");
}

/// A drive's volume name and paths are anyone's to write: what `diff` and `status` say of a
/// damaged one prints no control character from either, and the repair hint names it by its id.
/// Unix only: Windows file names, and so these test drives' names, can't hold them.
#[cfg(unix)]
#[test]
fn a_damaged_drive_named_with_escapes_prints_none_of_them() {
    let env = Env::new();
    let b = env.blank("B\x1b]0;owned\x07\x1b[2J");
    let a = env.demo("A");
    std::fs::write(a.join("Contents/Loopmasters/UnknownAlbum/x\x1b[2Jy.mp3"), vec![7; 4096]).unwrap();
    env.ok(&["--yes", "drive", "adopt", "A", "--name", "Main"]);
    env.ok(&["pull", "Main"]);
    env.ok(&["--yes", "sync", "--from", "Main", path(&b)]);
    let id = line(&env.ok(&["drive", "info", path(&b)]), "  id ").split_whitespace().last().unwrap().to_string();
    std::fs::remove_file(b.join("Contents/Loopmasters/UnknownAlbum/x\x1b[2Jy.mp3")).unwrap();

    let said = env.ok(&["diff", "Main", path(&b), "--summary"]);
    let status = env.ok(&["status"]);
    for out in [&said, &status] {
        assert!(!out.chars().any(|c| c.is_control() && c != '\n'), "{out:?}");
    }
    assert!(said.contains("Damaged on B\n  missing (1):\n    Contents/Loopmasters/UnknownAlbum/xy.mp3\n"), "{said}");
    assert!(status.contains(&format!("damaged (locallibrary drive verify {id} --repair)")), "{status}");
}

/// A plan says what it would copy, and applying it what it did; several drives are each planned.
#[test]
fn syncing_shows_the_plan_then_what_it_copied() {
    let env = Env::new();
    let (a, b) = (env.demo("A"), env.blank("B"));
    let plan = env.ok(&["sync", "--from", "A", path(&b), "--dry-run"]);
    assert!(plan.starts_with("A is newer than B"), "{plan}");
    assert!(line(&plan, "A → B").ends_with(path(&b)), "{plan}");
    assert!(plan.contains("  copy   10 files (10 new, 0 changed), "), "{plan}");
    assert!(plan.contains("[2 audio, 6 analysis, 0 artwork, 2 database]"), "{plan}");
    assert!(plan.contains("  keep   0 unchanged files\n  space  "), "{plan}");
    assert!(!plan.contains("copied"), "a dry run copies nothing");
    let done = env.ok(&["--yes", "sync", "--from", "A", path(&b)]);
    assert!(done.contains("✓ copied 10 files ("), "{done}");
    let again = env.ok(&["sync", "--from", "A", path(&b)]);
    assert!(again.starts_with("A and B are identical") && again.ends_with("✓ nothing to copy\n"), "{again}");

    // Onto several drives: each one's plan, then each one's result.
    env.ok(&["--yes", "track", "set", "A", "--track", "1", "--rating", "5"]);
    let c = env.blank("C");
    let plan = env.ok(&["sync", path(&a), path(&b), path(&c), "--dry-run"]);
    assert!(plan.starts_with("A is the newest\n"), "{plan}");
    assert!(plan.contains("A → B") && plan.contains("A → C"), "{plan}");
    let done = env.ok(&["--yes", "sync", path(&a), path(&b), path(&c)]);
    assert!(line(&done, "B: ").contains("copied") && line(&done, "C: ").contains("copied"), "{done}");
    let again = env.ok(&["sync", path(&a), path(&b), path(&c)]);
    assert!(again.contains("✓ B already matches") && again.contains("✓ C already matches"), "{again}");
}

/// A sync, push or provision that makes a drive a drive of another export asks for the drive's
/// name typed, as formatting does: `--yes` alone copies nothing, and once it's typed (`--erase`),
/// a note says the export it left has no drive. `undo` puts the drive back in it, leaving the
/// drives of the export it had joined as they are.
#[test]
fn a_write_from_another_export_asks_for_the_drive_name_typed() {
    let env = Env::new();
    env.pulled("Main");
    let away = env.club("Away");
    env.ok(&["--yes", "drive", "adopt", path(&away), "--name", "Away"]);
    env.ok(&["pull", "Away"]);
    let writes: [&[&str]; 3] = [
        &["sync", "--from", "Main", "Away"],
        &["export", "push", "Away", "-e", "Main", "--force"],
        &["provision", "Away", "--like", "Main"],
    ];
    for write in writes {
        let before = Env::files_in(&away);
        let r = env.run(&[&["--yes"], write].concat());
        assert_eq!(r.code, 3, "{write:?}\n{}\n{}", r.out, r.err);
        assert!(r.out.contains("Away holds Away, its only drive. It will lose "), "{write:?}\n{}", r.out);
        assert!(r.err.contains("not confirmed: type the name in a terminal, or pass --erase \"Away\""), "{}", r.err);
        assert_eq!(Env::files_in(&away), before, "{write:?}");

        let r = env.run(&[&["--yes"], write, &["--erase", "Away"]].concat());
        assert_eq!(r.code, 0, "{write:?}\n{}\n{}", r.out, r.err);
        assert!(r.out.contains("! Away now has no drive."), "{write:?}\n{}", r.out);
        // Forced: the club drive holds no audio, which undo otherwise takes for a library replaced since.
        let undone = env.ok(&["--yes", "undo", "Away", "--force"]);
        assert!(undone.contains("  Away goes back to Away\n"), "{write:?}\n{undone}");
        assert!(undone.contains("  Main isn't touched\n"), "{write:?}\n{undone}");
    }
}

/// A sync of several drives asks for the name typed of one it makes a drive of another export,
/// as a sync of two does: here one moved to its own export since Main was copied onto it. The
/// name comes from the drive, so its warning prints it without the escape sequence it holds.
/// Regression: `output::warn` printed the drive's name raw, clearing the screen.
#[test]
fn a_sync_of_several_drives_from_another_export_asks_for_the_drive_name_typed() {
    let env = Env::new();
    env.pulled("Main");
    let (b, away) = (env.blank("B"), env.blank("Away"));
    for target in [&b, &away] {
        env.ok(&["--yes", "sync", "--from", "Main", path(target)]);
    }
    let name = "Aw\u{1b}[2Jay";
    locallibrary::device::Device::open(&away).unwrap().adopt(Some(name)).unwrap();
    env.ok(&["pull", path(&away), "--export", "Away", "--new-export"]);
    env.ok(&["--yes", "playlist", "new", "Main", "Warmup", "--track", "1"]);
    let sync = ["--yes", "sync", "Main", path(&b), path(&away)];
    let before = Env::files_in(&away);
    let r = env.run(&sync);
    assert_eq!(r.code, 3, "{}\n{}", r.out, r.err);
    assert!(r.out.contains("Away holds Away, its only drive. It will become a copy of Main."), "{:?}", r.out);
    assert!(!r.out.contains('\u{1b}') && !r.err.contains('\u{1b}'), "{:?}\n{:?}", r.out, r.err);
    assert!(r.err.contains("not confirmed: type the name in a terminal, or pass --erase"), "{}", r.err);
    assert_eq!(Env::files_in(&away), before);

    let r = env.run(&[&sync[..], &["--erase", name]].concat());
    assert_eq!(r.code, 0, "{}\n{}", r.out, r.err);
    assert!(r.out.contains("! Away now has no drive."), "{}", r.out);
}

/// Away, moved to an export of its own since Main was copied onto it and B, named with an escape
/// sequence or not, written from Main by a sync of the three, a sync of the two, a push of Main
/// and `provision --like Main`. Each says what Away takes, writes nothing with `--yes` alone or a
/// name typed that isn't Away's, and goes ahead with Away's, saying Away has no drive now. `undo`
/// then puts Away back in its export. Nothing prints the escape sequence.
#[hegel::test(test_cases = 3)]
fn prop_a_write_from_another_export_goes_ahead_only_with_the_drive_name_typed(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let env = Env::new();
    env.pulled("Main");
    let (b, away) = (env.blank("B"), env.blank("Away"));
    for target in [&b, &away] {
        env.ok(&["--yes", "sync", "--from", "Main", path(target)]);
    }
    let name = tc.draw(gs::sampled_from(vec!["Away", "Aw\u{1b}[2Jay"]));
    locallibrary::device::Device::open(&away).unwrap().adopt(Some(name)).unwrap();
    env.ok(&["pull", path(&away), "--export", "Away", "--new-export"]);
    env.ok(&["--yes", "playlist", "new", "Main", "Warmup", "--track", "1"]);
    // In Main's snapshot too, so pushing it writes Away (it held what Main held before).
    env.ok(&["pull", "Main"]);
    let export = || locallibrary::device::Device::open(&away).unwrap().state().and_then(|s| s.export_id);
    let moved = export();
    let writes: [&[&str]; 4] = [
        &["sync", "Main", path(&b), path(&away)],
        &["sync", "--from", "Main", path(&away)],
        &["export", "push", path(&away), "-e", "Main", "--force"],
        &["provision", path(&away), "--like", "Main"],
    ];
    let shown = |r: &crate::support::Run| {
        assert!(!r.out.contains('\u{1b}') && !r.err.contains('\u{1b}'), "{:?}\n{:?}", r.out, r.err);
        assert!(r.out.contains("Away holds Away, its only drive. It will become a copy of Main."), "{}", r.out);
    };
    for write in writes {
        let before = Env::files_in(&away);
        let refused = match tc.draw(gs::sampled_from(vec![None, Some("Main")])) {
            Some(other) => env.run(&[&["--yes"], write, &["--erase", other]].concat()),
            None => env.run(&[&["--yes"], write].concat()),
        };
        shown(&refused);
        assert_eq!(refused.code, 3, "{write:?}\n{}\n{}", refused.out, refused.err);
        assert_eq!(Env::files_in(&away), before, "{write:?}");

        let r = env.run(&[&["--yes"], write, &["--erase", name]].concat());
        shown(&r);
        assert_eq!(r.code, 0, "{write:?}\n{}\n{}", r.out, r.err);
        assert!(r.out.contains("! Away now has no drive."), "{write:?}\n{}", r.out);
        assert_ne!(export(), moved, "{write:?}");
        let undone = env.run(&["--yes", "undo", path(&away), "--force"]);
        assert!(!undone.out.contains('\u{1b}'), "{write:?}\n{:?}", undone.out);
        assert!(undone.out.contains("  Away goes back to Away\n"), "{write:?}\n{}", undone.out);
        assert_eq!((undone.code, export()), (0, moved), "{write:?}\n{}", undone.err);
    }
}

/// Merging another drive in, converting between the databases and cleaning out demo samples:
/// each shows its plan, does it, and says how to undo it.
/// For any My Tags on the demo drive's tracks (each tag on any of its two tracks): merging it
/// into another export plans My Tags for the tracks that have one and creating each tag in
/// exportExt.pdb, and nothing about My Tags when none is set.
#[hegel::test(test_cases = 5)]
fn prop_a_merge_plans_the_my_tags_its_source_has(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let env = Env::new();
    env.demo("A");
    let tags: Vec<&str> = tc.draw(gs::subsequences(vec!["Genre/Deep", "Situation/Warmup", "Genre/Peak"]));
    let mut tagged = std::collections::BTreeSet::new();
    for tag in &tags {
        let tracks: Vec<&str> = tc.draw(gs::subsequences(vec!["1", "2"]).min_size(1));
        let mut args = vec!["--yes", "tags", "add", "A", tag];
        for t in &tracks {
            args.extend(["--track", t]);
        }
        env.ok(&args);
        tagged.extend(tracks);
    }
    let other = env.demo("Other");
    std::fs::copy(club_export(), other.join(PDB)).unwrap();
    let plan = env.ok(&["merge", "A", "Other", "--dry-run"]);
    let said = format!("{tags:?} on {tagged:?}: {plan}");
    assert_eq!(plan.contains(&format!("  My Tags for {} track(s)\n", tagged.len())), !tagged.is_empty(), "{said}");
    for tag in &tags {
        assert!(plan.contains(&format!("  create My Tag {tag} in exportExt.pdb\n")), "{said}");
    }
    assert_eq!(plan.matches("  create My Tag ").count(), tags.len(), "{said}");
}

#[test]
fn merge_convert_and_clean_show_their_plan_and_how_to_undo() {
    let env = Env::new();
    env.demo("A");
    env.ok(&["--yes", "playlist", "new", "A", "Sets/Friday", "--track", "1", "--track", "2"]);
    env.ok(&["--yes", "tags", "add", "A", "Genre/Deep", "--track", "2"]);
    // Another library, on a drive with the demo's audio files.
    let other = env.demo("Other");
    std::fs::copy(club_export(), other.join(PDB)).unwrap();

    let plan = env.ok(&["merge", "A", "Other", "--dry-run"]);
    assert!(plan.contains("  2 new track(s), 0 already present, "), "{plan}");
    // The other drive has files at the same paths: the new ones are copied beside them.
    let renamed = line(&plan, "+ Loopmasters - Demo Track 1");
    assert!(renamed.ends_with("(as Contents/Loopmasters/UnknownAlbum/Demo Track 1 (2).mp3)"), "{plan}");
    assert!(plan.contains("  create playlist A/Sets/Friday (+2 tracks)"), "{plan}");
    assert!(plan.contains("  My Tags for 1 track(s)\n  create My Tag Genre/Deep in exportExt.pdb"), "{plan}");
    let done = env.ok(&["--yes", "merge", "A", "Other"]);
    assert!(done.contains("✓ added 2 track(s), 3 playlist(s), 2 playlist entries"), "{done}");
    assert!(done.contains("  and My Tags on 1 track(s)\nundo with: locallibrary undo Other (undo copy "), "{done}");
    let again = env.ok(&["merge", "A", "Other", "--playlists", "none"]);
    assert!(again.contains("nothing to merge: the target already has everything"), "{again}");

    let plan = env.ok(&["convert", "A", "--to", "onelibrary", "--dry-run"]);
    assert!(plan.starts_with("A: create OneLibrary (exportLibrary.db) from export.pdb\n"), "{plan}");
    assert!(plan.contains("  2 track(s), 1 playlist(s) in 1 folder(s), 0 history playlist(s), 0 artwork image(s)"));
    assert!(plan.contains("  My Tags on 1 track(s)"), "{plan}");
    let done = env.ok(&["--yes", "convert", "A", "--to", "onelibrary"]);
    assert!(done.contains("✓ converted 2 track(s), 1 playlist(s)"), "{done}");
    assert!(done.contains("undo with: locallibrary undo A (undo copy "), "{done}");
    let rebuild = env.ok(&["convert", "A", "--to", "device-library", "--replace", "--dry-run"]);
    assert!(rebuild.starts_with("A: rebuild export.pdb from OneLibrary (exportLibrary.db)"), "{rebuild}");
    assert!(env.ok(&["drive", "info", "A"]).contains("databases   export.pdb and OneLibrary agree"));

    // rekordbox's demo samples, the same one exported twice, in a playlist.
    let none = env.ok(&["clean", "A"]);
    assert!(
        none.contains("no demo tracks from rekordbox on the drive") && none.contains("✓ nothing to change"),
        "{none}"
    );
    let a = env.volumes.join("A");
    let mut ed = rekordbox_pdb::PdbEditor::from_file(a.join(PDB)).unwrap();
    let samples = ed.create_playlist("Samples", 0, false).unwrap();
    for file in ["House1.wav", "House1 (2).wav"] {
        let file = format!("/Contents/rekordbox/GROOVE CIRCUIT FACTORY SAMPLES/{file}");
        let sample = rekordbox_pdb::NewTrack {
            artist: Some("rekordbox".into()),
            ..rekordbox_pdb::NewTrack::new("House 1", &file)
        };
        let id = ed.add_track(&sample).unwrap();
        ed.add_to_playlist(samples, id, None).unwrap();
        let audio = a.join(file.trim_start_matches('/'));
        std::fs::create_dir_all(audio.parent().unwrap()).unwrap();
        std::fs::write(&audio, "demo sample").unwrap();
    }
    ed.save(a.join(PDB)).unwrap();
    let plan = env.ok(&["clean", "A", "--dry-run"]);
    assert!(plan.contains("remove 2 of rekordbox's demo track(s) and their files"), "{plan}");
    assert!(plan.contains("  - delete 2 track(s)"), "{plan}");
    assert!(plan.contains("    - 2 track(s) removed, 2 file(s), "), "{plan}");
    assert!(plan.contains("~ Samples -2, 2 -> 0 entries"), "{plan}");
    let done = env.ok(&["--yes", "clean", "A"]);
    assert!(done.contains("; 2 file(s) deleted, "), "{done}");
    assert!(done.contains("Undo with `locallibrary undo A`"), "{done}");
}
