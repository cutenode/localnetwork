//! Taking changes back: `undo` puts an undo copy back, saying what it changes first; `drive restore
//! --playlist` brings back one playlist or folder from a snapshot or an undo copy.

use rekordbox_pdb::PdbEditor;

use crate::support::{Env, PDB, copy_dir, dj_drive, line, path};

const TRACK_2: &str = "Contents/Loopmasters/UnknownAlbum/Demo Track 2.mp3";

/// `undo` with nothing named takes back the last change of the drive plugged in.
#[test]
fn undo_alone_takes_back_the_last_change_of_the_drive_plugged_in() {
    let env = Env::new();
    let a = env.demo("A");
    env.ok(&["--yes", "playlist", "new", "A", "Fresh"]);
    let last = env.json(&["undo", "--list", path(&a)])["changes"][0]["id"].clone();
    let v = env.json(&["undo", "--dry-run"]);
    assert_eq!((&v["outcome"], &v["plan"]["undo_copy"]["id"]), (&serde_json::json!("dry_run"), &last), "{v}");
}

#[test]
fn undo_says_what_putting_the_undo_copy_back_changes_and_loses() {
    let env = Env::new();
    let main = env.drive("Main");
    assert!(env.ok(&["undo", "--list"]).contains("Nothing to undo on the mounted drives."));
    let out = env.ok(&["undo", "--list", path(&main)]);
    assert_eq!(out, "Nothing to undo on the mounted drives.\n");
    env.ok(&["--yes", "playlist", "new", path(&main), "Extra"]);
    let out = env.ok(&["undo", "--list"]);
    assert!(line(&out, "before editing").ends_with("Main: 2 file(s), 1 recorded edit(s) <- undo"), "{out}");
    // Since the undo copy: a player recorded a history list, and an audio file went.
    let mut ed = PdbEditor::from_file(main.join(PDB)).unwrap();
    ed.create_history_playlist("HISTORY 002").unwrap();
    ed.save(main.join(PDB)).unwrap();
    std::fs::remove_file(main.join(TRACK_2)).unwrap();

    // The drive changed since: only with --force.
    assert!(env.fails(1, &["undo", path(&main), "--dry-run"]).contains("Main changed since undo copy"));
    let out = env.ok(&["undo", path(&main), "--dry-run", "--force"]);
    assert!(out.starts_with("Main: undo copy ") && out.contains("(before editing, "), "{out}");
    assert!(line(&out, "PIONEER/rekordbox/export.pdb").trim_start().starts_with("replaced"), "{out}");
    assert!(out.contains("- playlists (1):\n    Extra"), "{out}");
    assert!(line(&out, "Recorded edits taken off").ends_with(":"), "{out}");
    assert!(line(&out, "  - create playlist Extra").starts_with("  - "), "{out}");
    assert!(out.contains("history lists players recorded since are dropped: HISTORY 002"), "{out}");
    assert!(line(&out, "no audio on the drive for").contains("Demo Track 2"), "{out}");

    assert!(env.ok(&["--yes", "undo", path(&main), "--force"]).contains("put back undo copy"));
    assert!(!env.ok(&["playlist", "ls", path(&main)]).contains("Extra"));
}

/// `undo ID` goes back to before that change, wherever it is, and its plan names the later
/// changes it takes back too: a dry run writes nothing.
#[test]
fn undo_by_id_goes_back_to_before_that_change_and_the_ones_since() {
    let env = Env::new();
    let main = env.drive("Main");
    env.ok(&["--yes", "playlist", "new", path(&main), "First"]);
    let first = env.ok(&["undo", "--list"]).split_whitespace().next().unwrap().to_string();
    env.ok(&["--yes", "playlist", "new", path(&main), "Second"]);
    let db = std::fs::read(main.join(PDB)).unwrap();

    let v = env.json(&["undo", &first, "--dry-run"]);
    assert_eq!(v["outcome"], "dry_run", "{v}");
    assert_eq!(v["plan"]["undo_copy"]["id"], first.as_str(), "{v}");
    let later = v["plan"]["later"].as_array().unwrap();
    assert_eq!(later.len(), 1, "{v}");
    let said = format!("also takes back 1 later change(s): before editing ({})", later[0]["id"].as_str().unwrap());
    assert!(v["plan"]["summary"].as_array().unwrap().iter().any(|l| l == said.as_str()), "{v}");
    let out = env.ok(&["undo", &first, "--dry-run"]);
    assert!(out.contains("Later changes this takes back too:\n"), "{out}");
    assert!(line(&out, later[0]["id"].as_str().unwrap()).contains("before editing"), "{out}");
    assert_eq!(std::fs::read(main.join(PDB)).unwrap(), db, "a dry run wrote");

    env.ok(&["--yes", "undo", &first]);
    let playlists = env.ok(&["playlist", "ls", path(&main)]);
    assert!(!playlists.contains("First") && !playlists.contains("Second"), "{playlists}");
    // An id no change has is neither a change nor a drive.
    assert!(env.fails(1, &["undo", "20000101T000000.000Z", "--dry-run"]).contains("20000101T000000.000Z"));
}

/// The id of the newest change on `drive`.
fn newest(env: &Env, drive: &str) -> String {
    env.json(&["undo", "--list", drive])["changes"][0]["id"].as_str().unwrap().to_string()
}

fn has_playlist(env: &Env, drive: &str, name: &str) -> bool {
    env.ok(&["playlist", "ls", drive]).contains(name)
}

/// A drive where locallibrary doesn't look is one `--drive` names: its changes aren't found by
/// their ids alone.
#[test]
fn undo_by_id_on_a_drive_at_a_path_of_its_own() {
    let env = Env::new();
    let elsewhere = dj_drive(&env.outside(""), "Elsewhere");
    let d = path(&elsewhere);
    env.ok(&["--yes", "playlist", "new", d, "First"]);
    let first = newest(&env, d);
    env.ok(&["--yes", "playlist", "new", d, "Second"]);

    env.fails(1, &["undo", &first, "--dry-run"]);
    let v = env.json(&["undo", &first, "--drive", d, "--dry-run"]);
    assert_eq!((&v["plan"]["undo_copy"]["id"], &v["plan"]["root"]), (&first.as_str().into(), &d.into()), "{v}");
    env.ok(&["--yes", "undo", &first, "--drive", d]);
    assert!(!has_playlist(&env, d, "First") && !has_playlist(&env, d, "Second"));

    // It's about an id.
    for alone in [&["undo", "--drive", d][..], &["undo", &first, "--drive", d, "--list"]] {
        env.fails(2, alone);
    }
}

/// Two copies of a drive hold the same change: its id alone is refused, saying what to add for
/// each, and `--drive` takes it back on the one named.
#[test]
fn undo_by_id_asks_which_of_two_copies() {
    let env = Env::new();
    let main = env.drive("Main");
    env.ok(&["--yes", "playlist", "new", path(&main), "First"]);
    let first = newest(&env, path(&main));
    let copy = env.volumes.join("Copy");
    copy_dir(&main, &copy);

    let err = env.fails(2, &["undo", &first, "--dry-run"]);
    assert!(err.contains(&format!("2 drives hold change {first} (")), "{err}");
    for d in [&main, &copy] {
        // The path itself is quoted as the platform's shells need.
        let hint = format!("The one at {}: add --drive ", d.display());
        assert!(err.contains(&hint), "{hint:?}:\n{err}");
    }
    env.ok(&["--yes", "undo", &first, "--drive", path(&copy)]);
    assert!(!has_playlist(&env, path(&copy), "First"));
    assert!(has_playlist(&env, path(&main), "First"));
}

/// An undo copy gone from in between is refused; forced, the plan says so before anything is put back.
#[test]
fn undo_by_id_says_what_an_undo_copy_gone_since_leaves() {
    let env = Env::new();
    let main = env.drive("Main");
    let ids: Vec<String> = ["First", "Second", "Third"]
        .iter()
        .map(|name| {
            env.ok(&["--yes", "playlist", "new", path(&main), name]);
            newest(&env, path(&main))
        })
        .collect();
    std::fs::remove_dir_all(main.join(".locallibrary/undo-copies").join(&ids[1])).unwrap();
    let said = format!("1 undo copy(s) made since {} are gone", ids[0]);
    assert!(env.fails(1, &["undo", &ids[0], "--dry-run"]).contains(&said));
    let out = env.ok(&["undo", &ids[0], "--dry-run", "--force"]);
    assert!(out.contains(&format!("! {said}")), "{out}");
}

/// A damaged embed or a vault that can't be read is in no drive's way: what's left out is said,
/// and a drive's changes are listed and taken back, by id or by drive. One drive's list needs no
/// vault.
#[test]
fn a_damaged_embed_or_vault_is_in_no_drives_way() {
    let env = Env::new();
    let main = env.pulled("Main");
    let d = path(&main);
    let embed = env.vault.join("embed-undo-copies/20300101T000000.000Z");
    std::fs::create_dir_all(&embed).unwrap();
    std::fs::write(embed.join("undo-copy.json"), "{ not json").unwrap();
    let embed_out = "the art embedded as 20300101T000000.000Z can't be read, so it's left out";
    let vault_out = "the vault can't be read, so art embedded on this computer is left out";
    for (damaged, said) in [(false, embed_out), (true, vault_out)] {
        if damaged {
            std::fs::write(env.vault.join("vault.json"), "{ not json").unwrap();
        }
        env.ok(&["--yes", "playlist", "new", d, "First"]);
        let first = newest(&env, d);
        let all = env.ok(&["undo", "--list"]);
        assert!(all.contains(said) && all.contains(&first), "{all}");
        let one = env.ok(&["undo", "--list", d]);
        assert!(!one.contains("left out") && one.contains(&first), "{one}");

        let by_id = env.ok(&["--yes", "undo", &first]);
        assert!(!by_id.contains("left out"), "it's a drive's: {by_id}");
        assert!(!has_playlist(&env, d, "First"));
        env.ok(&["--yes", "playlist", "new", d, "First"]);
        let by_drive = env.ok(&["--yes", "undo", d]);
        assert!(by_drive.contains(said), "{by_drive}");
        assert!(!has_playlist(&env, d, "First"));
    }
}

#[test]
fn an_undo_copy_that_matches_the_drive_has_nothing_to_put_back() {
    let env = Env::new();
    let main = env.drive("Main");
    env.ok(&["--yes", "drive", "contact", path(&main), "sam@example.com"]);
    std::fs::remove_file(main.join("IF FOUND.txt")).unwrap();
    let out = env.ok(&["undo", path(&main)]);
    assert!(out.contains("no file differs from the undo copy"), "{out}");
}

/// A merge unplugged before it changed a file leaves its record and an undo copy that matches the
/// drive: `undo` says it clears the record, and does.
#[test]
fn undo_clears_the_record_of_a_merge_that_changed_nothing() {
    let env = Env::new();
    let main = env.drive("Main");
    env.ok(&["--yes", "drive", "contact", path(&main), "sam@example.com"]);
    std::fs::remove_file(main.join("IF FOUND.txt")).unwrap();
    let state = main.join(".locallibrary/state.json");
    let mut s: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&state).unwrap()).unwrap();
    s["pending"] = serde_json::json!({
        "op": "merge",
        "started": s["created"],
        "description": "merge from Guest",
        "undo_copy": newest(&env, path(&main)),
    });
    std::fs::write(&state, serde_json::to_vec(&s).unwrap()).unwrap();

    let out = env.ok(&["undo", path(&main), "--dry-run"]);
    assert!(out.contains("no file differs from the undo copy; this clears the unfinished merge's record"), "{out}");
    let out = env.ok(&["--yes", "undo", path(&main)]);
    assert!(out.contains("Main is back to how it was before the merge"), "{out}");
    assert!(!std::fs::read_to_string(&state).unwrap().contains("\"pending\""));
}

#[test]
fn a_playlist_comes_back_from_a_snapshot_without_the_tracks_that_left() {
    let env = Env::new();
    let main = env.pulled("Main");
    env.ok(&["--yes", "playlist", "new", "Main", "Gigs/Friday", "--playlist", "Set"]);
    env.ok(&["pull", "Main"]);
    env.ok(&["--yes", "playlist", "delete", "Main", "Set"]);
    env.ok(&["--yes", "track", "rm", "Main", "--query", "Demo Track 2"]);
    env.ok(&["--yes", "playlist", "new", "Main", "Gigs/Saturday"]);
    assert!(!main.join(TRACK_2).exists());

    let out = env.ok(&["drive", "restore", "Main", "--playlist", "Set", "--dry-run"]);
    assert!(out.starts_with("Restoring Set from snapshot ") && line(&out, "Restoring").contains(" of Main ("), "{out}");
    assert!(out.contains("1 entr(ies) left out: their tracks aren't on the drive any more"), "{out}");
    assert!(line(&out, "Set #2: ").contains("Demo Track 2"), "{out}");
    let out = env.ok(&["--yes", "drive", "restore", "Main", "--playlist", "Set"]);
    assert!(
        out.contains("  - fill Set with 1 entr(ies)\n") && out.contains("2 change(s) written to export.pdb"),
        "{out}"
    );
    assert!(line(&env.ok(&["playlist", "ls", "Main"]), "Set").contains("(1)"));
    let out = env.ok(&["drive", "restore", "Main", "--playlist", "Set"]);
    assert!(out.contains("Set on Main is already as it was"), "{out}");

    // A folder: what's in the snapshot comes back, what isn't is left as it is.
    let out = env.ok(&["drive", "restore", "Main", "--playlist", "Gigs", "--dry-run"]);
    assert!(line(&out, "Restoring folder Gigs (1 playlists)").contains("from snapshot"), "{out}");
    assert!(out.contains("Left as they are (not in the snapshot): Gigs/Saturday"), "{out}");
}

#[test]
fn a_playlist_comes_back_from_an_undo_copy() {
    let env = Env::new();
    let main = env.drive("Main");
    env.ok(&["--yes", "playlist", "new", path(&main), "Gigs/Friday", "--playlist", "Set"]);
    env.ok(&["--yes", "playlist", "delete", path(&main), "Set"]);
    let undo_copy = env.ok(&["undo", "--list", path(&main)]).split_whitespace().next().unwrap().to_string();
    env.ok(&["--yes", "playlist", "new", path(&main), "Gigs/Saturday"]);
    let out = env.ok(&["drive", "restore", path(&main), "--playlist", "Gigs", "--from", &undo_copy, "--dry-run"]);
    assert!(out.contains("Left as they are (not in the undo copy): Gigs/Saturday"), "{out}");

    let out = env.ok(&["drive", "restore", path(&main), "--playlist", "Set", "--from", &undo_copy, "--dry-run"]);
    assert!(line(&out, "Restoring Set from undo copy").contains(&format!("{undo_copy} (before editing, ")), "{out}");
    env.ok(&["--yes", "drive", "restore", path(&main), "--playlist", "Set", "--from", &undo_copy]);
    assert!(line(&env.ok(&["playlist", "ls", path(&main)]), "Set").contains("(2)"));
}
