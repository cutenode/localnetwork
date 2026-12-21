//! What `undo` says beyond the change itself: which kept changes need `--force` and why, how to
//! redo an undo, a change named by part of its id, and the later embed in an art undo's way.

use rekordbox_pdb::PdbEditor;
use serde_json::json;

use crate::commands::art::silent_wav;
use crate::support::{Env, PDB, line, path};

/// The id of the newest change on `drive`.
fn newest(env: &Env, drive: &str) -> String {
    env.json(&["undo", "--list", drive])["changes"][0]["id"].as_str().unwrap().to_string()
}

/// How many leading characters `a` and `b` share.
fn shared(a: &str, b: &str) -> usize {
    a.chars().zip(b.chars()).take_while(|(x, y)| x == y).count()
}

/// The ids of two changes on Main: before making playlist First, and before making Second.
fn two_changes(env: &Env, main: &str) -> (String, String) {
    env.ok(&["--yes", "playlist", "new", main, "First"]);
    let first = newest(env, main);
    env.ok(&["--yes", "playlist", "new", main, "Second"]);
    (first, newest(env, main))
}

/// `undo --list` marks the changes `undo ID` refuses without `--force`, and says why.
#[test]
fn the_list_marks_what_needs_force() {
    let env = Env::new();
    let main = env.drive("Main");
    let (first, second) = two_changes(&env, path(&main));
    env.ok(&["--yes", "playlist", "new", path(&main), "Third"]);
    let third = newest(&env, path(&main));
    assert!(!env.ok(&["undo", "--list"]).contains("needs --force"));

    // An undo copy in between gone: going back past it needs forcing, the newest doesn't.
    let undo_copies = main.join(".locallibrary/undo-copies");
    let kept = env.outside("kept");
    std::fs::rename(undo_copies.join(&second), &kept).unwrap();
    let out = env.ok(&["undo", "--list"]);
    assert!(line(&out, &first).ends_with("(needs --force: changes made since are gone)"), "{out}");
    assert!(!line(&out, &third).contains("needs --force"), "{out}");
    std::fs::rename(&kept, undo_copies.join(&second)).unwrap();

    // The drive changed another way since: every change needs forcing, and `undo ID` refuses.
    let mut ed = PdbEditor::from_file(main.join(PDB)).unwrap();
    ed.create_history_playlist("HISTORY 002").unwrap();
    ed.save(main.join(PDB)).unwrap();
    let out = env.ok(&["undo", "--list"]);
    for id in [&first, &second, &third] {
        assert!(line(&out, id).ends_with("(needs --force: the drive changed since)"), "{out}");
    }
    let v = env.json(&["undo", "--list"]);
    assert!(v["changes"].as_array().unwrap().iter().all(|c| c["force"] == "the drive changed since"), "{v}");
    assert!(env.fails(1, &["undo", &first, "--dry-run"]).contains("changed since undo copy"));
    env.ok(&["undo", &first, "--dry-run", "--force"]);
}

/// An undo says how to take it back, and doing that leaves the drive as the change did.
#[test]
fn an_undo_says_how_to_redo_it() {
    let env = Env::new();
    let main = env.drive("Main");
    env.ok(&["--yes", "playlist", "new", path(&main), "Extra"]);
    let changed = std::fs::read(main.join(PDB)).unwrap();
    let undone = newest(&env, path(&main));

    let out = env.ok(&["--yes", "undo", path(&main)]);
    let said = line(&out, "redoes this");
    let redo = said.trim().strip_prefix("locallibrary undo ").unwrap().split(' ').next().unwrap();
    let main_is = format!("locallibrary undo {redo} --drive {} redoes this", path(&main));
    assert_eq!(said.trim(), main_is, "{out}");
    assert!(!env.ok(&["playlist", "ls", path(&main)]).contains("Extra"));
    let list = env.ok(&["undo", "--list"]);
    assert!(line(&list, redo).ends_with(&format!("<- redoes the undo of {undone}")), "{list}");

    let v = env.json(&["--yes", "undo", redo]);
    assert_eq!(std::fs::read(main.join(PDB)).unwrap(), changed, "the drive as the change left it");
    assert!(env.ok(&["playlist", "ls", path(&main)]).contains("Extra"));
    // The redo's own copy takes it back again.
    let again = v["report"]["redo"].as_str().unwrap();
    assert_eq!(v["report"]["id"], redo, "{v}");
    env.ok(&["--yes", "undo", again]);
    assert!(!env.ok(&["playlist", "ls", path(&main)]).contains("Extra"));
}

/// A change is named by as much of its id as no other shares: `undo` and `drive restore --from`
/// take it. A part two share changes nothing and lists both.
#[test]
fn a_change_goes_by_a_unique_prefix_of_its_id() {
    let env = Env::new();
    let main = env.drive("Main");
    let d = path(&main);
    let (first, second) = two_changes(&env, d);
    let n = shared(&first, &second);
    let db = std::fs::read(main.join(PDB)).unwrap();

    let both = &first[..n];
    for args in [&["undo", both, "--dry-run"][..], &["drive", "restore", d, "--playlist", "First", "--from", both]] {
        let err = env.fails(2, args);
        assert!(err.contains(&format!("2 changes start with {both}: ")), "{args:?}: {err}");
        assert!(err.contains(&format!("{second} (before editing, ")) && err.contains(&first), "{err}");
    }
    assert_eq!(std::fs::read(main.join(PDB)).unwrap(), db, "nothing changed");

    let out = env.ok(&["drive", "restore", d, "--playlist", "First", "--from", &second[..=n], "--dry-run"]);
    assert!(line(&out, "Restoring First from undo copy").contains(&second), "{out}");
    let v = env.json(&["undo", &first[..=n], "--dry-run"]);
    assert_eq!(v["plan"]["undo_copy"]["id"], first.as_str(), "{v}");
    env.ok(&["--yes", "undo", &first[..=n]]);
    let playlists = env.ok(&["playlist", "ls", d]);
    assert!(!playlists.contains("First") && !playlists.contains("Second"), "{playlists}");
}

/// Art embedded twice into one file: taking the first back skips the file, naming the second
/// embed to take back first; embeds go by a unique prefix of their ids too.
#[test]
fn an_art_undo_names_the_later_embed_in_its_way() {
    let env = Env::new();
    let song = env.outside("song.wav");
    std::fs::write(&song, silent_wav()).unwrap();
    let mut ids = Vec::new();
    for (i, colour) in [[30, 30, 200], [200, 30, 30]].into_iter().enumerate() {
        let image = env.outside(&format!("art{i}.png"));
        image::RgbImage::from_pixel(300, 300, image::Rgb(colour)).save(&image).unwrap();
        env.ok(&["--yes", "art", "embed", path(&image), path(&song)]);
        ids.push(env.json(&["undo", "--list"])["changes"][0]["id"].as_str().unwrap().to_string());
    }
    let (first, second) = (&ids[0], &ids[1]);
    let n = shared(first, second);
    let err = env.fails(2, &["undo", &first[..n], "--dry-run"]);
    assert!(err.contains("2 changes start with ") && err.contains(&format!("{second} (art embedded, ")), "{err}");

    let first_only = &first[..=n];
    let v = env.json(&["art", "unembed", "--from", first_only, "--dry-run"]);
    assert_eq!((&v["plan"]["undo_copy"]["id"], &v["plan"]["later"]), (&json!(first), &json!([second])), "{v}");
    let why = format!("changed since, by the art embedded as {second}: undo that first");
    assert_eq!(v["plan"]["skipped"][0][1], why.as_str(), "{v}");
    let out = env.ok(&["undo", first_only, "--dry-run"]);
    assert!(out.contains(&format!("{}: {why}", song.display())), "{out}");

    // Taken back newest first, the file comes back as it was.
    env.ok(&["--yes", "art", "unembed", "--from", &second[..=n]]);
    env.ok(&["--yes", "undo", first_only]);
    assert_eq!(std::fs::read(&song).unwrap(), silent_wav());
}
