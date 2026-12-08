//! `playlist`, `track`, `smart` and `edits`: each edit's plan as it's shown, what applying it
//! says, and the command lines that don't say enough.

use crate::support::{Env, PDB, path};

/// The playlists on the drive and how many entries each holds, from `playlist ls`.
fn tree(env: &Env, drive: &str) -> String {
    env.ok(&["playlist", "ls", drive])
}

/// The commands an edit says undo it and make it again are given as a shell reads them back,
/// however the drive is named.
#[test]
fn an_edit_s_undo_and_replay_are_quoted_for_a_shell() {
    use locallibrary::command_line::locallibrary;
    let env = Env::new();
    let drive = env.drive("DJ's $USB");
    let d = path(&drive);
    let out = env.ok(&["--yes", "playlist", "new", d, "Friday", "--track", "1"]);
    let (undo, replay) = (locallibrary(&["undo", d]), locallibrary(&["edits", "replay", d]));
    assert!(out.contains(&format!("Undo with `{undo}`.")) && out.contains(&format!("`{replay}` makes them")), "{out}");
}

#[test]
fn playlists_are_made_filled_reordered_moved_and_deleted() {
    let env = Env::ascii();
    let club = env.club("Club");
    let d = path(&club);
    let yes = |args: &[&str]| env.ok(&[&["--yes", "playlist"], args].concat());

    let out = yes(&["new", d, "Sets/Friday", "--track", "1", "--track", "2", "--track", "3"]);
    assert!(out.starts_with("Club: export.pdb\n  - create playlist Sets/Friday\n  - add 3 track(s) to Sets/Friday"));
    assert!(out.contains("    + Sets/\n    + Sets/Friday\n"), "{out}");
    assert!(out.contains("2 change(s) written to export.pdb"), "{out}");
    assert!(out.contains(&format!("Undo with `{}`", locallibrary::command_line::locallibrary(&["undo", d]))), "{out}");

    let out = yes(&["add", d, "Friday", "--track", "4", "--position", "1"]);
    assert!(out.contains("    ~ Sets/Friday +1, 3 -> 4 entries"), "{out}");
    let out = yes(&["reorder", d, "Friday", "--at", "3", "--to", "1"]);
    assert!(out.contains("    ~ Sets/Friday reordered, 4 -> 4 entries"), "{out}");
    let out = yes(&["remove", d, "Friday", "--at", "1"]);
    assert!(out.contains("    ~ Sets/Friday -1, 4 -> 3 entries"), "{out}");
    let out = yes(&["reorder", d, "Friday", "--at", "1", "--to", "3"]);
    assert!(out.contains("  - move 1 entr(ies) in Sets/Friday to position 3"), "{out}");
    let out = yes(&["sort", d, "Friday", "--sort", "-bpm"]);
    assert!(out.contains("  - sort Sets/Friday by -bpm"), "{out}");
    // A repeat neither adds a track nor removes one: the entries change.
    let out = yes(&["add", d, "Friday", "--track", "1", "--allow-repeats"]);
    assert!(out.contains("    ~ Sets/Friday entries changed, 3 -> 4 entries"), "{out}");
    let out = yes(&["dedupe", d, "Friday"]);
    assert!(out.contains("  - drop 1 repeat(s) from Sets/Friday"), "{out}");
    let out = yes(&["dedupe", d, "Friday", "--recordings"]);
    assert!(out.contains("nothing to change"), "{out}");

    let out = yes(&["order", d, "Friday", "--start", "1", "--into", "Sets/Ordered"]);
    assert!(out.contains("  - order Sets/Friday for mixing into Sets/Ordered"), "{out}");
    let out = yes(&["fill", d, "Peak", "--filter", "bpm:>=125", "--sort", "-bpm", "--limit", "3"]);
    assert!(out.contains("  - fill Peak with 3 track(s)"), "{out}");
    yes(&["unfiled", d]);
    assert_eq!(tree(&env, d), "aab (12)\nSets/\n  Friday (3)\n  Ordered (3)\nPeak (3)\nUnfiled (0)\n");

    // Renamed, moved into a folder, among its contents, and back to the top level.
    let out = yes(&["rename", d, "Peak", "Peak time"]);
    assert!(out.contains("    + Peak time\n    - Peak\n"), "{out}");
    yes(&["move", d, "Peak time", "--into", "Sets", "--position", "1"]);
    assert!(tree(&env, d).contains("Sets/\n  Peak time (3)\n  Friday (3)\n"), "{}", tree(&env, d));
    let out = yes(&["move", d, "Sets/Peak time", "--position", "2"]);
    assert!(out.contains("  - move Sets/Peak time into Sets at position 2"), "{out}");
    let out = yes(&["move", d, "Sets/Peak time", "--top"]);
    assert!(out.contains("  - move Sets/Peak time into the top level"), "{out}");
    let out = yes(&["delete", d, "Sets"]);
    assert!(out.contains("    - Sets/\n    - Sets/Friday\n    - Sets/Ordered\n"), "{out}");
    // With no subcommand, or no drive, the tree of every drive there is (here, the one).
    assert_eq!(env.ok(&["playlist", d]), tree(&env, d));
    assert_eq!(env.ok(&["playlist"]), tree(&env, d));
}

#[test]
fn playlist_command_lines_that_dont_say_enough_are_refused() {
    let env = Env::ascii();
    let club = env.club("Club");
    let d = path(&club);
    let err = env.fails(1, &["playlist", "new", d, "Archive", "--folder", "--track", "1"]);
    assert!(err.contains("a folder holds playlists, not tracks"), "{err}");
    let err = env.fails(2, &["playlist", "add", d, "aab"]);
    assert!(err.contains("say which tracks: --track, --query"), "{err}");
    let err = env.fails(2, &["playlist", "remove", d, "aab"]);
    assert!(err.contains("or which positions (--at 3,4)"), "{err}");
    let err = env.fails(1, &["playlist", "move", d, "nope"]);
    assert!(err.contains("no playlist \"nope\""), "{err}");
    let err = env.fails(2, &["playlist", "lss"]);
    assert!(err.contains("did you mean `locallibrary playlist ls`"), "{err}");
    let err = env.fails(2, &["playlist", "import", d, "list.txt", "--into", "I", "--choose", "0"]);
    assert!(err.contains("--choose takes PARAM=VALUE, not \"0\""), "{err}");
}

/// The tracklist plugin's `import`, where locallibrary's own was: an entry that could be one of
/// several tracks is asked about first (without a terminal, refused saying how to answer), then
/// the plan says what it found and the entries the drive doesn't have, asked about like any edit.
#[test]
fn a_tracklist_is_imported_as_a_playlist() {
    let env = Env::ascii();
    let club = env.club("Club");
    let d = path(&club);
    let list = env.outside("list.txt");
    // Found, two tracks called "In Charge", and one the drive doesn't have.
    std::fs::write(&list, "[a]pendics.shuffle - Deluxe Cynic\nIn Charge\nNobody - Nothing\n").unwrap();
    let import = ["playlist", "import", d, path(&list), "--into", "Imported"];
    let asked = env.fails(2, &[&["--yes"], &import[..]].concat());
    assert!(asked.contains("2. In Charge: answer with --choose 2=VALUE, VALUE one of:"), "{asked}");
    assert!(asked.contains("#2 [a]pendics.shuffle - A2 - In Charge"), "{asked}");
    assert!(asked.contains("  null  leave it out"), "{asked}");
    let out = env.ok(&[&["--yes"], &import[..], &["--choose", "2=null"]].concat());
    assert!(out.contains("list.txt: 3 entr(ies) as Text: 1 found, 1 ambiguous, 1 missing"), "{out}");
    assert!(out.contains("! 2. In Charge: left out\n"), "{out}");
    assert!(out.contains("! 3. Nobody - Nothing isn't on the drive\n"), "{out}");
    assert!(out.contains("    + Imported\n"), "{out}");
    let out = env.ok(&[&["--yes"], &import[..], &["--choose", "2=2", "--append"]].concat());
    assert!(out.contains("list.txt: 3 entr(ies) as Text: 2 found, 0 ambiguous, 1 missing"), "{out}");
    assert!(out.contains("    ~ Imported +1, 1 -> 3 entries"), "{out}");

    // Not made without a terminal or --yes.
    let err = env.fails(3, &[&import[..], &["--choose", "2=2"]].concat());
    assert!(err.contains("not confirmed"), "{err}");

    // Nothing on the drive: nothing to make.
    std::fs::write(&list, "Nobody - Nothing\n").unwrap();
    let out = env.ok(&[&["--yes"], &import[..]].concat());
    assert!(out.contains("none of the list's tracks are on the drive"), "{out}");
    let v = env.json(&import);
    assert_eq!((&v["applied"], &v["outcome"]), (&false.into(), &"nothing_to_do".into()), "{v}");
}

#[test]
fn tracks_are_shown_matched_changed_replaced_and_deleted() {
    let env = Env::ascii();
    let club = env.club("Club");
    let d = path(&club);
    let out = env.ok(&["track", d, "--track", "2"]);
    assert!(out.starts_with("#2  [a]pendics.shuffle - A2 - In Charge\n"), "{out}");
    assert!(out.contains("  playlists   aab"), "{out}");
    assert_eq!(env.ok(&["track", "show", d, "--track", "2"]), out);
    let out = env.ok(&["track", "matches", d, "2", "-n", "2"]);
    let lines: Vec<&str> = out.lines().collect();
    assert_eq!(lines.len(), 2, "{out}");
    assert!(lines[0].starts_with("   #12  [A]pendics.Shuffle - On Yo Back") && lines[0].ends_with("same key, 0.8%"));

    let fields = ["--rating", "5", "--colour", "red", "--genre", "Deep", "--title", "T", "--artist", "A"];
    let more = ["--album-name", "Al", "--label", "La", "--key", "8A", "--remixer", "R", "--comment", "C"];
    let rest = ["--mix", "Extended Mix", "--year", "2020", "--play-count", "3"];
    let newer = ["--album-artist", "AA", "--bpm", "126.5", "--isrc", "GBDUW0000059", "--release-date", "2020-01-02"];
    let out = env.ok(&[&["--yes", "track", "set", d, "--track", "1"][..], &fields, &more, &rest, &newer].concat());
    assert!(out.contains(r#"  - set title "T", artist "A", album "Al", genre "Deep", label "La", key "8A""#), "{out}");
    assert!(out.contains("    ~ 1 track(s) changed"), "{out}");
    let v = &env.json(&["tracks", d, "--filter", "genre:Deep"])["tracks"][0];
    assert_eq!((&v["title"], &v["rating"], &v["year"]), (&"T".into(), &5.into(), &2020.into()), "{v}");
    let newer = (&v["album_artist"], &v["bpm"], &v["isrc"], &v["release_date"]);
    assert_eq!(newer, (&"AA".into(), &126.5.into(), &"GBDUW0000059".into(), &"2020-01-02".into()), "{v}");

    let out = env.ok(&["--yes", "track", "replace", d, "11", "9", "--keep-duplicate"]);
    assert!(out.contains("  - replace [A]pendics.Shuffle - Your Moves (Losoul's High Tide Remix) with"), "{out}");
    let out = env.ok(&["--yes", "track", "rm", d, "--track", "12", "--keep-files"]);
    assert!(out.contains("    - 1 track(s) removed\n        [A]pendics.Shuffle - On Yo Back\n"), "{out}");
    let out = env.ok(&["track", "rm", d, "--filter", "bpm:>0", "--keep-files", "--dry-run"]);
    assert!(out.contains("    - 11 track(s) removed\n") && out.ends_with("        and 1 more\n"), "{out}");
    let out = env.ok(&["--yes", "track", "dedupe", d]);
    assert!(out.contains("no copies by file, audio or Sync Manager's naming"), "{out}");
    assert!(out.contains("nothing to change"), "{out}");
}

#[test]
fn deleting_a_track_says_what_its_files_free() {
    let env = Env::ascii();
    let demo = env.demo("Demo");
    let d = path(&demo);
    let out = env.ok(&["--yes", "track", "rm", d, "--track", "2"]);
    // The audio and its three analysis files.
    assert!(out.contains("    - 1 track(s) removed, 4 file(s), "), "{out}");
    assert!(out.contains("; 4 file(s) deleted, "), "{out}");
    assert_eq!(env.json(&["tracks", d])["tracks"].as_array().unwrap().len(), 1);
}

#[test]
fn track_command_lines_that_dont_say_enough_are_refused() {
    let env = Env::ascii();
    let club = env.club("Club");
    let d = path(&club);
    let err = env.fails(2, &["track"]);
    assert!(err.contains("say which tracks"), "{err}");
    let err = env.fails(2, &["track", "set", d, "--rating", "4"]);
    assert!(err.contains("say which tracks"), "{err}");
    let err = env.fails(2, &["track", "sett"]);
    assert!(err.contains("did you mean `locallibrary track set`"), "{err}");
}

#[test]
fn an_edit_given_no_drive_takes_the_only_one_and_asks_between_two() {
    let env = Env::ascii();
    let club = env.club("Club");
    let out = env.ok(&["--yes", "playlist", "new", "Friday"]);
    assert!(out.starts_with("Club: export.pdb\n  - create playlist Friday"), "{out}");
    let out = env.ok(&["--yes", "track", "set", "--track", "2", "--rating", "4"]);
    assert!(out.starts_with("Club: export.pdb") && out.contains(" change(s) written"), "{out}");
    assert!(tree(&env, path(&club)).contains("Friday"));

    env.club("Other");
    for args in [&["playlist", "new", "Saturday"][..], &["track", "set", "--track", "2", "--rating", "5"]] {
        let err = env.fails(2, &[&["--yes"], args].concat());
        assert!(err.contains("say which drive to edit") && err.contains("Other"), "{args:?}: {err}");
    }
}

#[test]
fn smart_playlists_are_kept_in_the_store_and_written_to_drives() {
    let env = Env::ascii();
    let club = env.club("Club");
    let d = path(&club);
    let out = env.ok(&["smart"]);
    assert!(out.contains("no smart playlists (add one with"), "{out}");
    let add = ["--yes", "smart", "add", "Smart/Peak", "--filter", "bpm:>=125", "--sort", "-bpm", "--limit", "5"];
    let out = env.ok(&[&add[..], &["--drive", d]].concat());
    assert!(out.contains(r#"add a rule for "Smart/Peak": "bpm:>=125""#), "{out}");
    assert!(out.contains("Smart/Peak  bpm:>=125  sorted by -bpm, at most 5, some libraries only"), "{out}");
    assert!(out.contains("Run `locallibrary smart apply`"), "{out}");
    let out = env.ok(&["--yes", "smart", "add", "Smart/Peak", "--filter", "bpm:>=126"]);
    assert!(out.contains(r#"replace the rule for "Smart/Peak" (bpm:>=125) with "bpm:>=126""#), "{out}");
    let err = env.fails(1, &["smart", "add", "Bad", "--filter", "bpm:<<<"]);
    assert!(err.contains("not a tempo or range"), "{err}");

    let out = env.ok(&["--yes", "smart", "apply", d]);
    assert!(out.contains("  - fill Smart/Peak with 4 track(s)\n    + Smart/\n    + Smart/Peak\n"), "{out}");
    // With no drives named, every mounted drive.
    let out = env.ok(&["--yes", "smart", "apply"]);
    assert!(out.contains(&format!("{d}: nothing to change")), "{out}");

    let out = env.ok(&["--yes", "smart", "rm", "Smart/Peak"]);
    assert!(out.contains("remove the rule for \"Smart/Peak\" (drives keep their playlists)"), "{out}");
    assert!(out.contains("no smart playlists"), "{out}");
    let err = env.fails(1, &["smart", "rm", "Smart/Peak"]);
    assert!(err.contains("smart playlist \"Smart/Peak\""), "{err}");
}

#[test]
fn recorded_edits_are_listed_replayed_after_an_export_and_forgotten() {
    let env = Env::ascii();
    let club = env.club("Club");
    let d = path(&club);
    let exported = std::fs::read(club.join(PDB)).unwrap();
    let out = env.ok(&["edits", d]);
    assert!(out.contains("no edits recorded on this drive"), "{out}");
    env.ok(&["--yes", "playlist", "new", d, "Friday", "--track", "1"]);
    let out = env.ok(&["edits", "list", d]);
    assert!(out.contains("  - create playlist Friday\n  - add 1 track(s) to Friday\n"), "{out}");
    assert_eq!(env.ok(&["edits"]), out);

    // rekordbox exports again, without the playlist; replaying the edits puts it back.
    std::fs::write(club.join(PDB), &exported).unwrap();
    assert!(!tree(&env, d).contains("Friday"));
    let out = env.ok(&["--yes", "edits", "replay", d]);
    assert!(out.contains("  - create playlist Friday"), "{out}");
    assert!(tree(&env, d).contains("Friday (1)"), "{}", tree(&env, d));

    let out = env.ok(&["edits", "clear", d, "--dry-run"]);
    assert!(out.contains("forget 1 recorded edit(s) on Club"), "{out}");
    let out = env.ok(&["--yes", "edits", "clear", d]);
    assert!(out.contains("forgot 1 recorded edit(s)"), "{out}");
    let out = env.ok(&["--yes", "edits", "clear", d]);
    assert!(out.contains("no edits recorded on this drive"), "{out}");
    let err = env.fails(2, &["edits", "lst"]);
    assert!(err.contains("did you mean `locallibrary edits list`"), "{err}");
}

#[test]
fn a_pack_is_shown_and_not_made_unconfirmed() {
    let env = Env::ascii();
    let club = env.club("Club");
    let stick = env.blank("Stick");
    let r = env.run(&["pack", path(&club), path(&stick), "--playlist", "aab"]);
    assert_eq!(r.code, 3, "{}{}", r.out, r.err);
    assert!(r.out.starts_with("Club -> Stick: aab (12 track(s), "), "{}", r.out);
    assert!(r.out.contains("! 12 track(s) have no audio file on Club; players won't load them"), "{}", r.out);
    assert!(r.err.contains("not confirmed") && !stick.join(PDB).exists(), "{}", r.err);
}

/// The demo drive's two tracks are one recording (as WAVs): `--by-sound` finds them, says why it
/// keeps the one it does, and dedupe replaces the other.
#[test]
fn duplicates_are_found_by_sound_and_replaced() {
    let env = Env::ascii();
    let (drive, _) = super::mix::drive_and_recording(&env);
    let d = path(&drive);
    let out = env.exits(4, &["doctor", d, "--only", "duplicates", "--by-sound"]);
    assert!(out.contains("(same recording, by sound)"), "{out}");
    let keep = out.lines().find(|l| l.contains("keep")).unwrap();
    assert!(keep.contains("#1  320 kbps, 0 cue(s)") && keep.ends_with("(no other difference: the lowest id)"), "{out}");
    let report: serde_json::Value =
        serde_json::from_str(&env.exits(4, &["--json", "doctor", d, "--only", "duplicates", "--by-sound"])).unwrap();
    assert_eq!(report["duplicates"][0]["reasons"], serde_json::json!(["same_recording"]), "{report}");

    let out = env.ok(&["track", "dedupe", d, "--by-sound", "--dry-run"]);
    assert!(out.contains("    - 1 track(s) removed"), "{out}");
    let out = env.ok(&["track", "dedupe", d, "--dry-run"]);
    assert!(out.contains("nothing to change"), "without --by-sound the two aren't copies: {out}");
}

/// A file moved on the drive is pointed at; a file found twice in a folder is listed, not picked.
#[test]
fn relocate_points_at_moved_files_and_lists_the_ones_it_cant_tell_apart() {
    let env = Env::ascii();
    let demo = env.demo("Demo");
    let d = path(&demo);
    let dir = demo.join("Contents/Loopmasters/UnknownAlbum");
    std::fs::create_dir_all(demo.join("Contents/Moved")).unwrap();
    std::fs::rename(dir.join("Demo Track 1.mp3"), demo.join("Contents/Moved/Demo Track 1.mp3")).unwrap();
    let music = env.outside("Music");
    for sub in ["a", "b"] {
        std::fs::create_dir_all(music.join(sub)).unwrap();
        std::fs::copy(dir.join("Demo Track 2.mp3"), music.join(sub).join("Demo Track 2.mp3")).unwrap();
    }
    std::fs::remove_file(dir.join("Demo Track 2.mp3")).unwrap();

    let out = env.ok(&["track", "relocate", d, "--look-in", path(&music), "--dry-run"]);
    assert!(out.contains("~ Loopmasters - Demo Track 1  now Contents/Moved/Demo Track 1.mp3"), "{out}");
    assert!(out.contains("? Loopmasters - Demo Track 2  more than one file fits"), "{out}");
    assert!(out.contains(&format!("{}  ", music.join("a").join("Demo Track 2.mp3").display())), "{out}");
    let out = env.ok(&["--yes", "track", "relocate", d, "--look-in", path(&music)]);
    assert!(out.contains("relocated 1 track(s)"), "{out}");
    let v = env.json(&["track", "relocate", d, "--look-in", path(&music)]);
    assert_eq!(
        (&v["outcome"], v["plan"]["ambiguous"].as_array().map(Vec::len)),
        (&"nothing_to_do".into(), Some(1)),
        "{v}"
    );

    // With one copy left in the folder, that one is copied back.
    std::fs::remove_dir_all(music.join("b")).unwrap();
    let out = env.ok(&["--yes", "track", "relocate", d, "--look-in", path(&music)]);
    let copied =
        format!("+ Loopmasters - Demo Track 2  copied from {}", music.join("a").join("Demo Track 2.mp3").display());
    assert!(out.contains(&copied) && out.contains("relocated 1 track(s)"), "{out}");
    std::fs::remove_file(demo.join("Contents/Moved/Demo Track 1.mp3")).unwrap();
    let out = env.ok(&["track", "relocate", d]);
    assert!(out.contains("- 1 track(s) with no file of their name, e.g. Loopmasters - Demo Track 1"), "{out}");
    assert!(out.contains("no track can be relocated"), "{out}");
}
