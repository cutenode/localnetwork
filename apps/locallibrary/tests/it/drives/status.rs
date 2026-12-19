//! What `drive ls`, `drive info` and `status` say of each drive: what it holds, where it stands
//! against the store, and whether its two databases agree.

use crate::support::{Env, PDB, line, path, play};

#[test]
fn drives_are_described_in_words() {
    let env = Env::new();
    let a = env.demo("A");
    let listed = env.ok(&["drive", "ls"]);
    assert!(line(&listed, path(&a)).starts_with("  A  ") && listed.contains("2 tracks, 0 playlists"), "{listed}");

    let info = env.ok(&["drive", "info", "A"]);
    for fact in [
        "id          not adopted (locallibrary drive adopt)",
        "library     2 tracks, 0 playlists in 0 folders, 1 artists",
        "playtime    5m 00s",
        "artwork     2 track(s) without artwork",
        "settings    MYSETTING.DAT",
    ] {
        assert!(info.contains(fact), "{fact:?} in:\n{info}");
    }
    assert!(line(&env.ok(&["status"]), "A ").contains("not in the store (locallibrary pull)"));

    // Saved, then changed.
    env.ok(&["--yes", "drive", "adopt", "A", "--name", "Main"]);
    env.ok(&["pull", "Main"]);
    assert!(line(&env.ok(&["status"]), "  Main ").ends_with("up to date"));
    let info = env.ok(&["drive", "info", "Main"]);
    assert!(!info.contains("not adopted") && info.contains("last seen   Pull at "), "{info}");
    env.ok(&["--yes", "track", "set", "Main", "--track", "1", "--rating", "2"]);
    assert!(line(&env.ok(&["status"]), "  Main ").contains("has changes not in the store"));

    // With --all, folders without a library are listed too.
    env.blank("Empty");
    let unreadable = env.blank("Unreadable").join(PDB);
    std::fs::create_dir_all(unreadable.parent().unwrap()).unwrap();
    std::fs::write(&unreadable, "not a database").unwrap();
    let all = env.ok(&["drive", "ls", "--all"]);
    assert!(
        line(&all, "Empty").contains("  no export  ") && line(&all, "Unreadable").contains("  unreadable export  ")
    );
    assert!(!env.ok(&["drive", "ls"]).contains("Empty"));
    assert!(env.ok(&["drive", "info", "Empty"]).contains("\n  library     none\n"));
    // One drive that can't be read doesn't keep the others from being listed; the run says so.
    let r = env.run(&["tracks"]);
    assert_eq!(r.code, 5, "some of several failed");
    assert!(r.err.contains("! Unreadable left out: ") && r.out.contains("2 track(s), 5m 00s"), "{}", r.err);

    // Nothing mounted.
    let none = Env::new();
    assert!(none.ok(&["drive", "ls"]).starts_with("No rekordbox drives mounted."));
    assert_eq!(none.ok(&["status"]).trim(), "No rekordbox drives mounted.");
}

/// `status` says where each drive stands against the store's snapshots of its library.
#[test]
fn status_says_where_each_drive_stands() {
    let env = Env::new();
    let b = env.blank("B");
    let a = env.demo("A");
    env.ok(&["--yes", "drive", "adopt", "A", "--name", "Main"]);
    env.ok(&["pull", "Main"]);
    env.ok(&["--yes", "sync", "--from", "Main", path(&b)]);
    assert!(line(&env.ok(&["status"]), "B ").ends_with("up to date"));
    // The store moves on without B (unplugged, or the edit would reach it too).
    let unplugged = |drive: &std::path::Path, run: &dyn Fn()| {
        std::fs::rename(drive, env.outside("away")).unwrap();
        run();
        std::fs::rename(env.outside("away"), drive).unwrap();
    };
    unplugged(&b, &|| {
        env.ok(&["--yes", "track", "set", "Main", "--track", "1", "--rating", "3"]);
    });
    env.ok(&["pull", "Main"]);
    assert!(line(&env.ok(&["status"]), "B ").contains("behind the store (locallibrary export push)"));
    unplugged(&a, &|| {
        env.ok(&["--yes", "track", "set", "B", "--track", "2", "--rating", "1"]);
    });
    assert!(line(&env.ok(&["status"]), "B ").contains("diverged from the store"));

    // Syncing the group needs a decision now, and the error says how to make each one.
    let r = env.run(&["sync"]);
    assert_eq!(r.code, 1, "{}", r.err);
    assert!(r.err.contains("error: Main and B both have changes the other lacks"), "{}", r.err);
    assert!(line(&r.err, "  hint: Copy Main over B: ").contains(": locallibrary sync --from "), "{}", r.err);
    assert!(line(&r.err, "  hint: Merge B into Main: ").contains(": locallibrary merge "), "{}", r.err);
}

/// A library whose record has no latest snapshot: `status` says so of its drive, and the list of
/// libraries says it has none.
#[test]
fn a_library_without_snapshots_says_so() {
    let env = Env::new();
    env.pulled("Main");
    let libraries = env.store.join("libraries.json");
    let mut v: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&libraries).unwrap()).unwrap();
    v[0]["head"] = serde_json::Value::Null;
    std::fs::write(&libraries, v.to_string()).unwrap();
    assert!(line(&env.ok(&["status"]), "  Main ").ends_with("library has no snapshots"));
    assert!(line(&env.ok(&["export", "ls"]), "Main  ").ends_with("0 snapshot(s), no snapshots"));
}

/// For a drive synced from the library's drive, then the store moving on without it or not and
/// the drive edited on its own or not: `status` says it's up to date, behind the store, has
/// changes the store hasn't or has diverged from it; and `compare` says the two are the same,
/// that one is newer (saying to sync them) or that both changed (saying to pick one or merge).
#[hegel::test(test_cases = 6)]
fn prop_status_and_compare_say_which_side_moved(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let env = Env::new();
    let b = env.blank("B");
    let a = env.demo("A");
    env.ok(&["--yes", "drive", "adopt", "A", "--name", "Main"]);
    env.ok(&["pull", "Main"]);
    env.ok(&["--yes", "sync", "--from", "Main", path(&b)]);
    let (store_moved, drive_edited) = (tc.draw(gs::booleans()), tc.draw(gs::booleans()));
    let unplugged = |drive: &std::path::Path, run: &dyn Fn()| {
        std::fs::rename(drive, env.outside("away")).unwrap();
        run();
        std::fs::rename(env.outside("away"), drive).unwrap();
    };
    if store_moved {
        let rating = tc.draw(gs::integers::<u8>().min_value(2).max_value(5)).to_string();
        unplugged(&b, &|| {
            env.ok(&["--yes", "track", "set", "Main", "--track", "1", "--rating", &rating]);
        });
        env.ok(&["pull", "Main"]);
    }
    if drive_edited {
        let track = tc.draw(gs::sampled_from(vec!["1", "2"]));
        unplugged(&a, &|| {
            env.ok(&["--yes", "track", "set", "B", "--track", track, "--rating", "1"]);
        });
    }
    let said = format!("store moved {store_moved}, drive edited {drive_edited}");
    let state = line(&env.ok(&["status"]), "B ").to_string();
    let expected = match (store_moved, drive_edited) {
        (false, false) => "up to date",
        (true, false) => "behind the store (locallibrary export push)",
        (false, true) => "has changes not in the store (locallibrary pull)",
        (true, true) => "diverged from the store",
    };
    assert!(state.contains(expected), "{said}: {state}");
    let compared = env.ok(&["diff", "Main", "B", "--summary"]);
    let ending = match (store_moved, drive_edited) {
        (false, false) => None,
        (true, true) => Some("pick a winner, or `locallibrary merge` to combine\n"),
        _ => Some("run `locallibrary sync` with the same two drives to update the older one\n"),
    };
    match ending {
        None => {
            assert!(compared.starts_with("Main and B are identical"), "{said}: {compared}");
            // Nothing to copy, syncing them again does nothing.
            let v = env.json(&["sync", "--from", "Main", path(&b)]);
            assert_eq!(v["outcome"], "nothing_to_do", "{v}");
        }
        Some(e) => assert!(compared.ends_with(e), "{said}: {compared}"),
    }
}

/// A drive with both databases says whether they agree, and what's in one but not the other.
#[test]
fn a_drive_says_when_its_two_databases_differ() {
    let env = Env::new();
    let a = env.demo("A");
    env.ok(&["--yes", "convert", "A", "--to", "onelibrary"]);
    let info = env.ok(&["drive", "info", "A"]);
    assert!(info.contains("  also        OneLibrary (exportLibrary.db), for CDJ-3000X"), "{info}");
    assert!(info.contains("  databases   export.pdb and OneLibrary agree"), "{info}");

    // export.pdb gets a track and a playlist the OneLibrary database doesn't, loses one it has,
    // and another's title changes.
    let pdb = a.join(PDB);
    let mut ed = rekordbox_pdb::PdbEditor::from_file(&pdb).unwrap();
    ed.add_track(&rekordbox_pdb::NewTrack::new("Only Here", "/Contents/only.mp3")).unwrap();
    ed.create_playlist("Older Players", 0, false).unwrap();
    ed.remove_tracks(&[2]).unwrap();
    ed.set_track_strings(1, &[("title", "Renamed")]).unwrap();
    ed.save(&pdb).unwrap();
    std::fs::write(a.join("Contents/only.mp3"), "audio").unwrap();
    let info = env.ok(&["drive", "info", "A"]);
    assert!(info.contains("! export.pdb and OneLibrary differ, so players don't all show the same library:"));
    assert!(
        info.contains("    1 track(s) only in export.pdb, hidden from CDJ-3000X/OPUS-QUAD/XDJ-AZ: Only Here"),
        "{info}"
    );
    assert!(info.contains("    1 track(s) only in OneLibrary, hidden from older players: Loopmasters - Demo Track 2"));
    assert!(info.contains("    1 track(s) with different details"), "{info}");
    assert!(info.contains("    1 playlist(s) differ: Older Players"), "{info}");
    let hint = line(&info, "give each what the other has: locallibrary convert ");
    let convert = locallibrary::command_line::locallibrary(&["convert", path(&a), "--to", "onelibrary"]);
    assert!(hint.ends_with(&format!("{convert}, then --to device-library")), "{hint}");
    assert!(line(&env.ok(&["status"]), "A ").ends_with("export.pdb and OneLibrary differ (locallibrary drive info)"));

    // Following it leaves only the changed title: each database gains the other's track and
    // playlist, and keeps its own.
    env.ok(&["--yes", "convert", "A", "--to", "onelibrary"]);
    env.ok(&["--yes", "convert", "A", "--to", "device-library"]);
    let info = env.ok(&["drive", "info", "A"]);
    assert!(!info.contains("only in"), "{info}");
    assert!(!info.contains("playlist(s) differ"), "{info}");
    assert!(info.contains("    1 track(s) with different details"), "{info}");
    let again = env.ok(&["convert", "A", "--to", "onelibrary"]);
    assert!(again.contains("nothing to add"), "{again}");

    std::fs::remove_file(&pdb).unwrap();
    let info = env.ok(&["drive", "info", "A"]);
    assert!(info.contains("  format      OneLibrary only (exportLibrary.db): CDJ-3000X"), "{info}");
}

#[test]
fn status_offers_to_save_drives_as_they_are_plugged_in() {
    let env = Env::new();
    env.demo("A");
    env.ok(&["--yes", "drive", "adopt", "A", "--name", "Main"]);
    env.ok(&["pull", "Main"]);
    // A home of its own, so what's installed for whoever runs the tests doesn't count.
    let home = env.store.with_file_name("home");
    let run = |args: &[&str]| {
        let out = env.command().env("HOME", &home).env_remove("XDG_CONFIG_HOME").args(args).output().unwrap();
        assert!(out.status.success(), "{args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8(out.stdout).unwrap()
    };
    let hint = "`locallibrary watch --install` saves drives into the store as they're plugged in";
    assert!(!run(&["status"]).contains(hint), "nothing to save yet");
    env.ok(&["--yes", "track", "set", "Main", "--track", "1", "--rating", "2"]);
    let supported = cfg!(any(target_os = "macos", target_os = "linux"));
    assert_eq!(run(&["status"]).contains(hint), supported);

    let out: serde_json::Value = serde_json::from_str(&run(&["--json", "watch", "--uninstall"])).unwrap();
    assert_eq!(out["report"].get("uninstalled"), Some(&serde_json::Value::Null), "{out}");
    assert!(run(&["watch", "--uninstall"]).contains("wasn't set to run at log in"));
    assert!(env.fails(2, &["watch", "--install", "--once"]).contains("cannot be used with"));
}

/// `status` shows each library with its clones under it: how many are plugged in, whether they
/// hold the same, where each stands (one back from a set, one not plugged in); drives of no
/// library come last. `drive ls` groups the mounted drives the same way.
#[test]
fn status_shows_each_library_with_its_clones() {
    let env = Env::new();
    let main = env.drive("REKORDBOX");
    env.ok(&["--yes", "drive", "adopt", path(&main), "--name", "REKORDBOX"]);
    env.ok(&["pull", "REKORDBOX", "--library", "Home", "--new-library"]);
    env.ok(&["--yes", "drive", "role", "REKORDBOX", "primary"]);
    for (name, role) in [("BACKUP", "backup"), ("SD", "set"), ("Spare", "backup")] {
        let blank = env.blank(name);
        env.ok(&["--yes", "provision", path(&blank), "--name", name, "--role", role, "--no-verify"]);
    }
    let out = env.ok(&["status"]);
    assert!(line(&out, "Home").starts_with("Home  4 of 4 clones plugged in · identical · saved ("), "{out}");

    // SD comes back from a set, Spare is unplugged, and a drive of no library is plugged in.
    play(&env.volumes.join("SD"), "HISTORY 001", &[1]);
    play(&env.volumes.join("SD"), "HISTORY 002", &[1]);
    std::fs::rename(env.volumes.join("Spare"), env.outside("Spare")).unwrap();
    env.demo("LOOSE");
    let out = env.ok(&["status"]);
    let expected = "\
Home  3 of 4 clones plugged in · not identical · changes not saved
  REKORDBOX  primary  up to date
  BACKUP     backup   up to date
  SD         set      back from a set: 2 new sessions (pull saves them)
  Spare      backup   not plugged in · up to date
No library
  LOOSE               not in the store (locallibrary pull)
";
    assert!(out.starts_with(expected), "{out}");

    let v = env.json(&["status"]);
    let home = &v["libraries"][0];
    assert_eq!(
        (&home["name"], &home["identical"], &home["offline"][0]["name"]),
        (&"Home".into(), &false.into(), &"Spare".into()),
        "{v}"
    );
    let sd = v["mounted"].as_array().unwrap().iter().find(|d| d["drive"]["name"] == "SD").unwrap();
    assert_eq!(sd["back_from_set"], 2, "{v}");

    let ls = env.ok(&["drive", "ls"]);
    assert!(ls.starts_with("Home\n  "), "{ls}");
    let (home, loose) = (ls.find("  SD  ").unwrap(), ls.find("No library\n  LOOSE  ").unwrap());
    assert!(home < loose, "{ls}");

    // A library with none of its clones plugged in shows with --all.
    let club = env.pulled("Club");
    std::fs::rename(&club, env.outside("Club")).unwrap();
    assert!(!env.ok(&["status"]).contains("Club"));
    let all = env.ok(&["status", "--all"]);
    assert!(line(&all, "Club").starts_with("Club  0 of 1 clone plugged in · saved ("), "{all}");
    assert!(line(&all, "  Club ").ends_with("not plugged in · up to date"), "{all}");
}
