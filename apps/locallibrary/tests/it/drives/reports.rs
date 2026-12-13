//! The reports that read drives, as a DJ reads them: doctor, diff, check and export for other
//! DJ software. Their `--json` shapes are tested in `reports` (the module beside this one).

use rekordbox_pdb::PdbEditor;

use crate::support::{Env, PDB, line, path, shell_words};

const TRACK_1: &str = "Contents/Loopmasters/UnknownAlbum/Demo Track 1.mp3";
const TRACK_2: &str = "Contents/Loopmasters/UnknownAlbum/Demo Track 2.mp3";

#[test]
fn doctor_reports_each_problem_with_what_fixes_it() {
    let env = Env::new();
    let main = env.drive("Main");
    let old = main.join("Contents/Old");
    std::fs::create_dir_all(&old).unwrap();
    for i in 1..=16 {
        std::fs::write(old.join(format!("forgotten {i:02}.mp3")), "old").unwrap();
    }
    // The second track's audio is a copy of the first's, and then it goes missing.
    std::fs::copy(main.join(TRACK_1), main.join(TRACK_2)).unwrap();
    let out = env.exits(4, &["doctor", path(&main), "--hash-audio"]);
    assert!(out.starts_with(&format!("Main {}\n  2 tracks", main.display())), "{out}");
    assert!(line(&out, "Duplicates (1 group(s))").starts_with("Duplicates"), "{out}");
    assert!(line(&out, "(same audio)").contains("Demo Track"), "{out}");
    assert!(line(&out, "keep").contains("1 playlist(s)"), "{out}");
    let root = locallibrary::command_line::word(path(&main));
    assert!(out.contains(&format!("`locallibrary track dedupe {root}` replaces each")), "{out}");
    assert!(line(&out, "Orphaned files (16, 48 B)").starts_with("Orphaned"), "{out}");
    assert!(out.contains("forgotten 15.mp3") && !out.contains("forgotten 16.mp3"), "{out}");
    assert!(
        out.contains("... and 1 more") && out.contains(&format!("locallibrary doctor {root} --fix-orphans")),
        "{out}"
    );
    assert!(out.contains("every track is in a playlist"), "{out}");

    std::fs::remove_file(main.join(TRACK_2)).unwrap();
    std::fs::remove_dir_all(main.join("PIONEER/USBANLZ/P053")).unwrap();
    env.ok(&["--yes", "playlist", "delete", path(&main), "Set"]);
    let out = env.exits(4, &["doctor", path(&main), "--only", "missing,unfiled,duplicates,large-files"]);
    assert!(line(&out, "no audio file").contains("Demo Track 2"), "{out}");
    assert!(line(&out, "no analysis").contains("PIONEER/USBANLZ/P053"), "{out}");
    assert!(out.contains("no duplicates") && out.contains("no files of 4 GB or more"), "{out}");
    assert!(line(&out, "In no playlist (2)").starts_with("In no playlist"), "{out}");
    assert!(out.contains(&format!("`locallibrary playlist unfiled {root}` collects them")), "{out}");
    assert!(!out.contains("Orphaned"), "only the sections asked for: {out}");

    // Placeholder audio doesn't decode.
    let out = env.exits(4, &["doctor", path(&main), "--only", "audio"]);
    assert!(line(&out, "Audio files with problems (1 of 1)").starts_with("Audio"), "{out}");

    // FAT32 holds files up to 4 GB (a sparse file: it takes no room).
    locallibrary::testing::sparse(&main.join("Contents/whole night.wav"), 4 << 30).unwrap();
    let out = env.exits(4, &["doctor", path(&main), "--only", "large-files"]);
    assert!(out.contains("Files FAT32 can't hold (1)\n    Contents/whole night.wav  4.3 GB"), "{out}");
}

#[test]
fn doctor_says_when_export_pdb_and_onelibrary_drift_apart() {
    let env = Env::new();
    let main = env.drive("Main");
    env.ok(&["--yes", "convert", path(&main), "--to", "onelibrary"]);
    assert!(env.ok(&["doctor", path(&main), "--only", "drift"]).contains("export.pdb and OneLibrary agree"));
    // A playlist only export.pdb has, as an older rekordbox would write it.
    let mut ed = PdbEditor::from_file(main.join(PDB)).unwrap();
    ed.create_playlist("Only here", 0, false).unwrap();
    ed.save(main.join(PDB)).unwrap();
    let out = env.exits(4, &["doctor", path(&main), "--only", "drift"]);
    assert!(
        out.contains("export.pdb and OneLibrary differ") && line(&out, "1 playlist(s)").contains("0 track(s) only"),
        "{out}"
    );
    let root = locallibrary::command_line::word(path(&main));
    assert!(
        out.contains(&format!(
            "`locallibrary convert --to onelibrary --replace {root}` rebuilds OneLibrary from export.pdb"
        )),
        "{out}"
    );
    std::fs::write(main.join("PIONEER/rekordbox/exportLibrary.db"), vec![0x5a; 8192]).unwrap();
    let out = env.exits(4, &["doctor", path(&main), "--only", "drift"]);
    assert!(line(&out, "OneLibrary can't be read: ").starts_with("! "), "{out}");
}

/// Moves `t`'s analysis files on the drive at `root` out of rekordbox's folder for its file, and
/// points export.pdb at them there, as an older version left a moved track's. Returns the new
/// stem, a device path.
fn put_analysis_elsewhere(root: &std::path::Path, t: &locallibrary::Track) -> &'static str {
    let (stem, _) = t.analyze_path.rsplit_once('.').unwrap();
    let elsewhere = "/PIONEER/USBANLZ/P000/00000001/ANLZ0000";
    for ext in ["DAT", "EXT", "2EX"] {
        let from = root.join(format!("{}.{ext}", &stem[1..]));
        if from.is_file() {
            let to = root.join(format!("{}.{ext}", &elsewhere[1..]));
            std::fs::create_dir_all(to.parent().unwrap()).unwrap();
            std::fs::rename(from, to).unwrap();
        }
    }
    let mut ed = PdbEditor::from_file(root.join(PDB)).unwrap();
    ed.set_track_strings(t.id, &[("analyze_path", &format!("{elsewhere}.DAT"))]).unwrap();
    ed.save(root.join(PDB)).unwrap();
    elsewhere
}

/// Every command `check` and `doctor` name for a drive with what they find (its databases differ,
/// a track's analysis is elsewhere, a track's audio is gone, a file no track uses, tracks in no
/// playlist) is one the
/// command line reads and that finds the drive, given as a shell gives it back however it's named;
/// and the one that rebuilds OneLibrary from export.pdb makes them agree.
#[test]
fn the_commands_check_and_doctor_name_run_as_written() {
    let env = Env::new();
    let drive = env.drive("DJ's $USB");
    let tracks = locallibrary::pdb::read_library(&drive.join(PDB)).unwrap().tracks;
    put_analysis_elsewhere(&drive, &tracks[0]);
    std::fs::remove_file(drive.join(&tracks[1].file_path[1..])).unwrap();
    std::fs::write(drive.join("Contents/stray.mp3"), "stray").unwrap();
    env.ok(&["--yes", "playlist", "delete", path(&drive), "Set"]);
    env.ok(&["--yes", "convert", path(&drive), "--to", "onelibrary"]);
    let mut ed = PdbEditor::from_file(drive.join(PDB)).unwrap();
    ed.create_playlist("Only here", 0, false).unwrap();
    ed.save(drive.join(PDB)).unwrap();
    let said = [env.run(&["check", path(&drive)]).out, env.exits(4, &["doctor", path(&drive)])].concat();
    let commands: Vec<&str> = said.split('`').skip(1).step_by(2).filter(|c| c.starts_with("locallibrary ")).collect();
    let root = locallibrary::command_line::word(path(&drive));
    for to in ["onelibrary", "device-library"] {
        let rebuild = format!("locallibrary convert --to {to} --replace {root}");
        assert_eq!(commands.iter().filter(|c| **c == rebuild).count(), 2, "check and doctor: {rebuild}\n{said}");
    }
    for name in ["--fix-analysis", "track relocate", "--fix-orphans", "playlist unfiled"] {
        assert!(commands.iter().any(|c| c.contains(name)), "no {name} command named:\n{said}");
    }
    for command in &commands {
        // A placeholder stands for a value of its kind.
        let command = command.replace("<MODEL>...", "CDJ-3000");
        let words = shell_words(&command);
        // As a real shell reads it: nothing in a drive's name expands.
        #[cfg(unix)]
        {
            let printed = std::process::Command::new("sh")
                .arg("-c")
                .arg(format!("printf '%s\\n' {}", &command["locallibrary ".len()..]))
                .output()
                .unwrap();
            let read: Vec<String> = String::from_utf8(printed.stdout).unwrap().lines().map(String::from).collect();
            assert_eq!(read, words[1..], "a shell reads {command} otherwise");
        }
        let args: Vec<&str> = words[1..].iter().map(String::as_str).collect();
        let r = env.run(&[&["--yes"], &args[..]].concat());
        assert!(r.code != 2 && !r.err.contains("Usage: locallibrary"), "{command}: exit {}\n{}", r.code, r.err);
        assert!(!r.err.contains("no mounted drive") && !r.err.contains("matches"), "{command}: {}", r.err);
    }
    env.ok(&["--yes", "convert", "--to", "onelibrary", "--replace", path(&drive)]);
    assert!(env.ok(&["doctor", path(&drive), "--only", "drift"]).contains("export.pdb and OneLibrary agree"));
}

/// With two drives of one name, one a copy of the other: each drive has a heading of its own, and
/// the commands under it name that drive, by where it's mounted, and run as printed. (A sync
/// naming both mount paths is `check::drive_states`'.)
#[test]
fn check_names_the_right_drive_of_two_with_one_name() {
    use locallibrary::command_line::locallibrary;
    let env = Env::new();
    let main = env.drive("USB");
    std::fs::write(env.outside("cover.jpg"), crate::support::jpeg(64)).unwrap();
    env.ok(&["--yes", "art", "set", path(&main), path(&env.outside("cover.jpg")), "--track", "1"]);
    let copy = env.blank("Copy");
    env.ok(&["--yes", "sync", "--from", path(&main), path(&copy)]);
    // Named USB on another computer, as `drive adopt` here refuses a name another drive has.
    locallibrary::device::Device::open(&copy).unwrap().adopt(Some("USB")).unwrap();
    for root in [&main, &copy] {
        std::fs::remove_dir_all(root.join("PIONEER/Artwork")).unwrap();
    }

    let said = env.run(&["check", path(&main), path(&copy)]).out;
    // Each drive's part of the report, from its heading to the next.
    let parts: Vec<&str> = said.split("\nUSB\n").collect();
    assert!(said.starts_with("USB\n") && parts.len() == 2, "a heading each:\n{said}");
    let (m, c) = (path(&main), path(&copy));
    for (part, root, other) in [(parts[0], m, c), (parts[1], c, m)] {
        for command in [&["pull", root][..], &["art", "auto", root], &["art", "fetch", root]].map(locallibrary) {
            assert!(part.contains(&format!("`{command}`")), "{command} isn't under its drive:\n{said}");
        }
        assert!(!part.contains(&locallibrary(&["pull", other])), "the other drive's pull:\n{said}");
    }
    for command in said.split('`').skip(1).step_by(2).filter(|c| c.starts_with("locallibrary ")) {
        // Fetching covers goes online, and a placeholder names no drive.
        if command.contains("art fetch") || command.contains('<') {
            continue;
        }
        let words = shell_words(command);
        let args: Vec<&str> = words[1..].iter().map(String::as_str).collect();
        let r = env.run(&[&["--yes"], &args[..]].concat());
        assert!(r.code != 2 && !r.err.contains("matches"), "{command}: exit {}\n{}", r.code, r.err);
    }
}

/// For a drive with both databases, as written or with a playlist only export.pdb has, or with
/// OneLibrary garbled either of two ways: `doctor --only drift` says they agree,
/// that they differ (exiting with problems), or that OneLibrary can't be read; and cleaning up
/// orphaned files is refused only when it can't be read, since which files are orphaned can't
/// be known then.
#[hegel::test(test_cases = 6)]
fn prop_doctor_says_how_the_two_databases_stand(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let env = Env::new();
    let main = env.drive("Main");
    env.ok(&["--yes", "convert", path(&main), "--to", "onelibrary"]);
    let state = tc.draw(gs::sampled_from(vec!["agree", "differ", "unreadable"]));
    match state {
        "differ" => {
            let mut ed = PdbEditor::from_file(main.join(PDB)).unwrap();
            ed.create_playlist(tc.draw(gs::sampled_from(vec!["Only here", "Late"])), 0, false).unwrap();
            ed.save(main.join(PDB)).unwrap();
        }
        "unreadable" => {
            let garbage = tc.draw(gs::sampled_from(vec![vec![0x5a; 8192], b"not a database".to_vec()]));
            std::fs::write(main.join("PIONEER/rekordbox/exportLibrary.db"), garbage).unwrap();
        }
        _ => {}
    }
    let r = env.run(&["doctor", path(&main), "--only", "drift"]);
    let said = format!("{state}: exit {}\n{}{}", r.code, r.out, r.err);
    let (code, says) = match state {
        "agree" => (0, "export.pdb and OneLibrary agree"),
        "differ" => (4, "export.pdb and OneLibrary differ"),
        _ => (4, "OneLibrary can't be read: "),
    };
    assert!(r.code == code && r.out.contains(says), "{said}");
    let fix = env.run(&["doctor", path(&main), "--fix-orphans", "--dry-run"]);
    let refused = "without it, which files are orphaned can't be known";
    assert_eq!(fix.err.contains(refused), state == "unreadable", "{state}: {}{}", fix.out, fix.err);
    assert_eq!(fix.code == 0, state != "unreadable", "{state}: {}{}", fix.out, fix.err);
}

#[test]
fn doctor_of_every_mounted_drive_reports_each() {
    let env = Env::new();
    // Given no drive, a write goes to every mounted one: none is an error.
    assert!(env.fails(1, &["art", "auto"]).contains("no rekordbox drives mounted"));
    let main = env.drive("Main");
    let other = env.drive("Other");
    for (file, what) in [
        ("Contents/stray.mp3", "stray"),
        ("PIONEER/USBANLZ/P999/00000000/ANLZ0000.DAT", "analysis"),
        ("PIONEER/Artwork/00099/a99.jpg", "artwork"),
    ] {
        std::fs::create_dir_all(other.join(file).parent().unwrap()).unwrap();
        std::fs::write(other.join(file), what).unwrap();
    }
    let out = env.exits(4, &["doctor", "--only", "orphans"]);
    assert!(line(&out, "Main ").ends_with(path(&main)) && line(&out, "Other ").ends_with(path(&other)), "{out}");
    assert!(out.contains("no orphaned files") && line(&out, "Contents/stray.mp3").contains("audio"), "{out}");
    assert!(line(&out, "ANLZ0000.DAT").contains("analysis ") && line(&out, "a99.jpg").contains("artwork "), "{out}");
    // Nothing to do on any of them: nothing asked, nothing written.
    let out = env.ok(&["art", "auto"]);
    assert!(out.contains("2 still missing"), "{out}");
}

#[test]
fn doctor_deletes_orphans_only_once_shown_and_confirmed() {
    let env = Env::new();
    let main = env.drive("Main");
    assert!(env.ok(&["doctor", path(&main), "--fix-orphans"]).contains("no orphaned files"));
    let old = main.join("Contents/Old");
    std::fs::create_dir_all(&old).unwrap();
    for i in 1..=21 {
        std::fs::write(old.join(format!("{i:02}.mp3")), "old").unwrap();
    }
    let out = env.ok(&["doctor", path(&main), "--fix-orphans", "--dry-run"]);
    assert!(out.starts_with("Main: delete 21 file(s) no track uses, 63 B"), "{out}");
    assert!(line(&out, "Contents/Old/01.mp3").contains("- audio"), "{out}");
    assert!(out.contains("... and 1 more") && out.contains("`locallibrary undo` brings them back"), "{out}");
    let out = env.ok(&["--yes", "doctor", path(&main), "--fix-orphans"]);
    assert!(out.contains("deleted 21 file(s), 63 B") && out.contains("undo with: locallibrary undo"), "{out}");
    assert!(!old.join("01.mp3").exists());
    // The backup holds them, audio that may be the only copy.
    assert!(
        line(&env.ok(&["undo", "--list", path(&main)]), "before removing orphaned files")
            .contains(" file(s), 21 audio")
    );
}

#[test]
fn diff_lists_what_changed_in_each_playlist() {
    let env = Env::new();
    let main = env.drive("Main");
    let backup = env.blank("Backup");
    env.ok(&["--yes", "sync", path(&main), path(&backup)]);
    let out = env.ok(&["diff", path(&main), path(&backup)]);
    assert!(out.contains("Main → Backup") && out.contains("no differences (1 playlist(s) the same)"), "{out}");

    env.ok(&["--yes", "playlist", "new", path(&backup), "Extra"]);
    env.ok(&["--yes", "playlist", "reorder", path(&backup), "Set", "--at", "2", "--to", "1"]);
    let out = env.ok(&["diff", path(&main), path(&backup)]);
    assert!(out.contains("  + playlists (1):\n    Extra"), "{out}");
    assert!(line(&out, "~ Set").contains("+0 -0 moved"), "{out}");
    assert!(line(&out, "↕").ends_with("1 → 2. Loopmasters - Demo Track 1"), "{out}");

    // An entry added on one side is removed on the other.
    env.ok(&["--yes", "playlist", "add", path(&backup), "Set", "--query", "Demo Track 1", "--allow-repeats"]);
    let out = env.ok(&["diff", path(&main), path(&backup)]);
    assert!(line(&out, "~ Set").contains("+1 -0"), "{out}");
    assert!(line(&out, "+    3. ").ends_with("Loopmasters - Demo Track 1"), "{out}");
    let out = env.ok(&["diff", path(&backup), path(&main)]);
    assert!(line(&out, "-    3. ").ends_with("Loopmasters - Demo Track 1"), "{out}");
    assert!(out.contains("  - playlists (1):\n    Extra"), "{out}");

    // Another library altogether: the first ten of each list, then how many more.
    let club = env.club("Club");
    let out = env.ok(&["diff", path(&main), path(&club)]);
    assert!(out.contains("  + tracks (12):") && out.contains("    ... and 2 more"), "{out}");

    let out = env.ok(&["diff", path(&main), path(&backup), "--summary"]);
    assert!(out.contains("Backup"), "{out}");
    assert_eq!(env.ok(&["diff", path(&main), path(&backup), "--summary"]), out);
    let r = env.run(&["diff", path(&main), path(&backup), "--playlist", "Set", "--summary"]);
    assert_eq!(r.code, 2, "{}", r.out);
    assert!(r.err.contains("'--playlist <PLAYLIST>' cannot be used with '--summary'"), "{}", r.err);
}

#[test]
fn check_says_whether_drives_are_ready_for_the_players() {
    let env = Env::new();
    env.pulled("Main");
    env.ok(&["--yes", "players", "set", "CDJ-2000NXS2"]);
    let out = env.exits(4, &["check", "Main", "--audio"]);
    assert!(out.starts_with("Main\n  players: CDJ-2000NXS2 (remembered)"), "{out}");
    assert!(out.contains("--verbose lists the tracks."), "{out}");
    assert!(line(&out, "problem(s)").contains("warning(s)"), "{out}");
    let out = env.exits(4, &["check", "Main", "--audio", "--verbose"]);
    assert!(line(&out, "Demo Track 1  can't be opened").ends_with(&format!("/{TRACK_1}")), "{out}");

    env.ok(&["--yes", "players", "set", "XDJ-AZ", "--library", "Main"]);
    let out = env.exits(4, &["check", "Main"]);
    assert!(out.starts_with("Main\n  players: XDJ-AZ (remembered for Main)"), "{out}");

    // Remembered for a library the store no longer has a record of: said without its name.
    std::fs::write(env.store.join("libraries.json"), "[]").unwrap();
    let out = env.exits(4, &["check", "Main"]);
    assert!(out.starts_with("Main\n  players: XDJ-AZ (remembered for its library)"), "{out}");
}

#[test]
fn export_writes_playlists_as_lists() {
    let env = Env::new();
    let main = env.drive("Main");
    for (format, file) in [("m3u8", "set.m3u8"), ("csv", "set.csv"), ("txt", "set.txt")] {
        let to = env.outside(file);
        let out = env.ok(&["playlist", "export", path(&main), "Set", "--format", format, "-o", path(&to)]);
        assert!(line(&out, "wrote").ends_with(&format!("{file} (Set, 2 tracks)")), "{out}");
        assert!(std::fs::read_to_string(&to).unwrap().contains("Demo Track 2"), "{format}");
    }
    // A folder with no playlists in it.
    env.ok(&["--yes", "playlist", "new", path(&main), "Empty", "--folder"]);
    let out = env.ok(&["playlist", "export", path(&main), "Empty", "--split", "-o", path(&env.outside("Empty"))]);
    assert!(out.contains("no playlists there; nothing written"), "{out}");
}

/// Several playlists go out together in a plugin's format (rekordbox XML, as `xml --only` did),
/// each chosen one and no other. A list format writes one playlist or folder to a file, so it
/// takes one.
#[test]
fn several_playlists_go_out_together_in_a_plugins_format() {
    let env = Env::new();
    let main = env.drive("Main");
    for name in ["Warmup", "Closing"] {
        env.ok(&["--yes", "playlist", "new", path(&main), name]);
    }
    let to = env.outside("sets.xml");
    env.ok(&["playlist", "export", path(&main), "Set", "Warmup", "--format", "rekordbox", "-o", path(&to)]);
    let xml = std::fs::read_to_string(&to).unwrap();
    for (name, chosen) in [("Set", true), ("Warmup", true), ("Closing", false)] {
        assert_eq!(xml.contains(&format!("<NODE Name=\"{name}\" Type=\"1\"")), chosen, "{name}:\n{xml}");
    }
    let list = env.fails(1, &["playlist", "export", path(&main), "Set", "Warmup", "-o", path(&env.outside("x.m3u8"))]);
    assert!(list.contains("one playlist or folder"), "{list}");
    // One playlist alone is still a playlist of the only drive plugged in, not a drive.
    let one = env.ok(&["playlist", "export", "Set", "-o", path(&env.outside("set.m3u8"))]);
    assert!(line(&one, "wrote").ends_with("set.m3u8 (Set, 2 tracks)"), "{one}");
}

/// Other DJ software's formats (the interop plugin's) show their plan first: what goes in, each
/// file and what it holds, what the format can't hold. Copies of the audio for Serato's tags are
/// listed with their sizes; nothing asks before they're written.
#[test]
fn export_for_other_dj_software_shows_its_plan_first() {
    let env = Env::new();
    let main = env.drive("Main");
    let to = env.outside("For Traktor");
    let out = env.ok(&["library", "export", path(&main), "--format", "traktor", "-o", path(&to), "--dry-run"]);
    assert!(out.starts_with("• write 1 file(s) (") && out.contains("\n• 2 tracks, 1 playlists, 0 folders, "), "{out}");
    assert!(
        line(&out, "collection.nml").contains("  Traktor collection: tracks, beat grids, cues and playlists, "),
        "{out}"
    );
    assert!(out.contains("Import another Collection") && !to.exists(), "{out}");
    let out = env.ok(&["library", "export", path(&main), "--format", "traktor", "-o", path(&to)]);
    assert!(out.contains("wrote 1 file(s) to"), "{out}");

    let to = env.outside("For Serato");
    let tags = ["--format", "serato", "-o", path(&to), "--option", "write_tags=true"];
    let out = env.ok(&[&["library", "export", path(&main)], &tags[..], &["--dry-run"]].concat());
    assert!(line(&out, "Demo Track 1.mp3").contains("  copy of the audio, "), "{out}");

    for (args, code, error) in [
        (&["--format", "serato", "--history", "HISTORY 001"][..], 2, "unexpected argument '--history'"),
        (&["--format", "m3u8", "--dry-run"][..], 1, "--dry-run is for plugins' formats"),
        (&["--format", "m3u8", "--no-analysis"][..], 2, "unexpected argument '--no-analysis'"),
    ] {
        let r = env.run(&[&["library", "export", path(&main), "-o", path(&to)], args].concat());
        assert_eq!(r.code, code, "{args:?}");
        assert!(r.err.contains(error), "{args:?}: {}", r.err);
    }
}

/// A track whose analysis is outside rekordbox's folder for its file, as an older version left a
/// moved track's: `check` and `doctor` name it, and `doctor --fix-analysis` moves it there in both
/// databases, recording the file's path, on the drive alone: the history players wrote stays; undo
/// takes the copies away again. A track exported without analysis is named too, as rekordbox's to
/// analyse, with the command that collects such tracks in a playlist.
#[test]
fn analysis_outside_rekordboxs_folder_is_named_and_moved() {
    use locallibrary::{anlz, onelibrary, paths};
    let env = Env::new();
    let usb = env.drive("USB");
    let mut tracks = locallibrary::pdb::read_library(&usb.join(PDB)).unwrap().tracks;
    let (t, bare) = (tracks.remove(0), tracks.remove(0));
    let elsewhere = put_analysis_elsewhere(&usb, &t);
    let mut ed = PdbEditor::from_file(usb.join(PDB)).unwrap();
    ed.set_track_strings(bare.id, &[("analyze_path", "")]).unwrap();
    ed.save(usb.join(PDB)).unwrap();
    env.ok(&["--yes", "convert", path(&usb), "--to", "onelibrary"]);
    let history = locallibrary::pdb::read_library(&usb.join(PDB)).unwrap().history;
    assert!(!history.is_empty());

    let fix = format!("`locallibrary doctor {} --fix-analysis`", locallibrary::command_line::word(path(&usb)));
    let checked = env.run(&["check", "USB"]).out;
    let said = line(&checked, "outside rekordbox's folder for their file");
    assert!(said.contains(&t.title) && said.contains(&format!("{fix} moves it")), "{checked}");
    let unanalysed = line(&checked, "were exported without analysis");
    assert!(unanalysed.contains(&bare.title) && unanalysed.contains("rekordbox analyses them"), "{checked}");
    let doctor = env.exits(4, &["doctor", "USB", "--only", "missing"]);
    assert!(line(&doctor, "analysis elsewhere").contains(&t.title), "{doctor}");
    assert!(doctor.contains(&format!("{fix} moves analysis where rekordbox puts it")), "{doctor}");
    assert!(line(&doctor, "not analysed").contains(&bare.title), "{doctor}");
    assert!(doctor.contains("until rekordbox analyses them and they're exported again"), "{doctor}");
    let root = locallibrary::command_line::word(path(&usb));
    let collect =
        format!("`locallibrary playlist fill {root} \"Not analysed\" \"--filter=-has:analysis\"` collects them");
    assert!(doctor.contains(&collect), "{doctor}");
    env.ok(&["--yes", "playlist", "fill", path(&usb), "Not analysed", "--filter=-has:analysis"]);
    let lib = locallibrary::pdb::read_library(&usb.join(PDB)).unwrap();
    let filled = lib.playlists.iter().find(|p| p.name == "Not analysed").unwrap();
    assert_eq!(filled.track_ids, [bare.id], "only the track never analysed");

    // The never-analysed track's own files are orphans already, as its row names none.
    let orphans = env.run(&["doctor", "USB", "--only", "orphans"]).out;
    env.ok(&["--yes", "doctor", "USB", "--fix-analysis"]);
    let at = format!("/{}/ANLZ0000.DAT", anlz::AnalysisFolder::of(&t.file_path));
    let pdb = locallibrary::pdb::read_library(&usb.join(PDB)).unwrap();
    assert_eq!(pdb.track(t.id).unwrap().analyze_path, at);
    let plus = onelibrary::open_root(&usb).unwrap().library().unwrap();
    assert_eq!(plus.tracks.iter().find(|p| p.file_path == t.file_path).unwrap().analyze_path, at);
    let dat = std::fs::read(paths::to_fs(&usb, &paths::key(&at))).unwrap();
    assert_eq!(anlz::read_path(&dat).unwrap().as_deref(), Some(t.file_path.as_str()));
    assert!(!usb.join(&elsewhere[1..]).with_extension("DAT").exists(), "the old place's files are left");
    assert_eq!(pdb.history, history, "the history players wrote stays");
    assert!(!env.run(&["check", "USB"]).out.contains("outside rekordbox's folder"));

    // Undo puts the old place's files and rows back, and takes away the copies the fix wrote, so
    // it leaves no new orphan.
    env.ok(&["--yes", "undo", "USB"]);
    assert!(!paths::to_fs(&usb, &paths::key(&at)).exists(), "undo leaves the moved copy");
    assert!(usb.join(&elsewhere[1..]).with_extension("DAT").is_file(), "undo puts the old place's files back");
    let undone = locallibrary::pdb::read_library(&usb.join(PDB)).unwrap();
    assert_eq!(undone.track(t.id).unwrap().analyze_path, format!("{elsewhere}.DAT"));
    assert_eq!(env.run(&["doctor", "USB", "--only", "orphans"]).out, orphans);
}
