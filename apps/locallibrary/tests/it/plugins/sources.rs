//! Library sources on the command line (`collection export --from PLUGIN:SOURCE --folder FOLDER`)
//! and in the sidecar (`plugins.source.plan` / `.apply`), with the test plugin reading the files
//! in the folders it's given.

use std::path::Path;

use super::*;
use crate::support::Run;

/// The echo manifest asking for `fs:read`, with the library source `folder` (its `per_page` option).
fn sourcing() -> String {
    let asking = crate::manifests::asking_also(&echo_plugin(), &["fs:read"]);
    let options = serde_json::json!({ "type": "object", "properties": { "per_page": { "type": "integer" } } });
    let source = serde_json::json!({ "name": "folder", "title": "Audio files", "options": options });
    crate::manifests::adding(&asking, "/contributes/sources", source)
}

/// An [`Env`] with [`sourcing`]'s plugin and a folder of music: two WAV files (one titled, in a
/// playlist) and a text file.
fn music() -> (Env, std::path::PathBuf) {
    let mut env = Env::new();
    env.plugins(&[&sourcing()]);
    let music = env.outside("music");
    std::fs::create_dir_all(&music).unwrap();
    for name in ["a.wav", "b.wav"] {
        std::fs::write(music.join(name), recording(1, 1.0, 44_100, 16, 0)).unwrap();
    }
    std::fs::write(music.join("a.wav.json"), json!({ "title": "A", "artist": "Art" }).to_string()).unwrap();
    std::fs::write(music.join("notes.txt"), "not audio").unwrap();
    std::fs::write(music.join("playlists.json"), json!({ "Sets/Friday": ["a.wav"] }).to_string()).unwrap();
    (env, music)
}

/// What a plan says the source read in `music`: the folder with its links resolved, as the host
/// gives it to the plugin (without Windows' `\\?\` prefix).
fn read_from(music: &std::path::Path) -> String {
    let real = locallibrary::device::without_verbatim_prefix(music.canonicalize().unwrap());
    format!("read the files Audio files finds in {}", real.display())
}

#[test]
fn a_drive_is_built_from_a_plugins_library_source() {
    let (env, music) = music();
    let stick = env.outside("stick");
    let build = |more: &[&str]| {
        let mut args = vec!["collection", "export", path(&stick), "--from", "echo:folder", "--folder", path(&music)];
        args.extend(more);
        env.run(&args)
    };
    let dry = build(&["--dry-run", "--option", "per_page=1"]);
    assert_eq!(dry.code, 0, "{}{}", dry.out, dry.err);
    let said = format!("{}{}", dry.out, dry.err);
    assert!(said.contains("the library source echo:folder -> "), "{said}");
    assert!(said.contains("2 track(s), 1 playlist(s)"), "{said}");
    assert!(said.contains("1 track(s) left out, e.g. ") && said.contains("notes.txt"), "{said}");
    assert!(said.contains(&read_from(&music)), "{said}");
    assert!(!stick.join("PIONEER").exists(), "a dry run writes nothing");

    let done = build(&["--yes"]);
    assert_eq!(done.code, 0, "{}{}", done.out, done.err);
    assert!(done.out.contains("exported 2 track(s)"), "{}", done.out);
    let tracks = env.json(&["tracks", path(&stick)]);
    let mut titles: Vec<&str> =
        tracks["tracks"].as_array().unwrap().iter().map(|t| t["title"].as_str().unwrap()).collect();
    titles.sort();
    assert_eq!(titles, ["A", "b"]);

    let refused = |args: &[&str]| {
        let r = env.run(args);
        assert_ne!(r.code, 0, "{args:?}");
        r.err
    };
    let to = path(&stick);
    let err = refused(&["collection", "export", to, "--from", "echo", "--folder", path(&music)]);
    assert!(err.contains("--from takes PLUGIN:SOURCE, not \"echo\""), "{err}");
    let err = refused(&["collection", "export", to, "--from", "echo:nope", "--folder", path(&music)]);
    assert!(err.contains("the echo plugin has no library source \"nope\""), "{err}");
    let err = refused(&["collection", "--db", "x.db", "export", to, "--from", "echo:folder", "--folder", path(&music)]);
    assert!(err.contains("--db and --key are for rekordbox's collection"), "{err}");
    let err =
        refused(&["collection", "export", to, "--from", "echo:folder", "--folder", path(&music), "--option", "x=1"]);
    assert!(err.contains("this source has no option \"x\": its options are per_page"), "{err}");
    let err = refused(&["collection", "export", to, "--folder", path(&music)]);
    assert!(err.contains("--from"), "--folder needs --from: {err}");
    let info = env.ok(&["plugin", "info", "echo"]);
    assert!(info.contains("echo:folder") && info.contains("Library sources ("), "{info}");
}

/// An [`Env`] with [`sourcing`]'s plugin and its analyzer `heard` (answering what `<file>.heard`
/// says, failing without one), and a folder of two WAV files.
fn heard_music() -> (Env, std::path::PathBuf) {
    let mut env = Env::new();
    let fields = json!({ "grid": "beats", "wave": "waveform", "key": "string", "tempo": "number" });
    let heard = json!({ "name": "heard", "title": "Heard", "version": "1", "fields": fields, "roles": { "key": "key", "bpm": "tempo" } });
    env.plugins(&[&crate::manifests::adding(&sourcing(), "/contributes/analyzers", heard)]);
    let music = env.outside("music");
    std::fs::create_dir_all(&music).unwrap();
    for name in ["a.wav", "b.wav"] {
        std::fs::write(music.join(name), recording(1, 1.0, 44_100, 16, 0)).unwrap();
    }
    (env, music)
}

/// Builds `drive` from the files in `music`, analyzing them, with the arguments `more`.
fn build_analyzing(env: &Env, drive: &Path, music: &Path, more: &[&str]) -> Run {
    let mut args = vec!["collection", "export", path(drive), "--from", "echo:folder", "--folder", path(music)];
    args.extend(["--analyze"].iter().chain(more));
    env.run(&args)
}

/// `--analyze` with `--dry-run` says how many files it would analyze and changes nothing, the vault
/// included; confirmed, the analyzers chosen run, and a file one fails on is built without it, saying
/// so; built again, what was given before is said once.
#[test]
fn collection_export_from_a_source_analyses_only_once_confirmed() {
    let (env, music) = heard_music();
    // `heard` answers a key and a tempo for a.wav; with nothing beside b.wav, it fails on it.
    std::fs::write(music.join("a.wav.heard"), json!({ "key": "11B", "tempo": 126.0 }).to_string()).unwrap();
    let drive = env.outside("drive");
    let build = |more: &[&str]| build_analyzing(&env, &drive, &music, more);

    let dry = build(&["--dry-run"]);
    let said = format!("{}{}", dry.out, dry.err);
    assert_eq!(dry.code, 0, "{said}");
    assert!(said.contains("analyze 2 track(s) with ") && said.contains(" once confirmed"), "{said}");
    assert!(!env.vault.exists(), "a dry run makes no store: {said}");
    assert!(!drive.join("PIONEER").exists(), "a dry run writes nothing");

    for role in ["key", "bpm", "grid", "waveform"] {
        env.ok(&["--yes", "plugin", "roles", role, "echo.heard"]);
    }
    let done = build(&["--yes"]);
    let said = format!("{}{}", done.out, done.err);
    assert_eq!(done.code, 0, "{said}");
    assert!(said.contains("analyzed 1 track(s) with echo.heard"), "{said}");
    assert!(said.contains("give the tracks 1 key(s), 1 BPM(s) the source didn't have"), "{said}");
    assert!(said.contains("echo.heard couldn't analyze 1 track(s)"), "{said}");
    let tracks = env.json(&["tracks", path(&drive)]);
    let mut keyed: Vec<(&str, &str)> = tracks["tracks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| (t["title"].as_str().unwrap(), t["key"].as_str().unwrap()))
        .collect();
    keyed.sort();
    assert_eq!(keyed, [("a", "A"), ("b", "")]);

    // In JSON, the plan answered is the one applied: b.wav is tried again, and fails again.
    let again = env.run(&[
        "--json",
        "--yes",
        "collection",
        "export",
        path(&drive),
        "--from",
        "echo:folder",
        "--folder",
        path(&music),
        "--analyze",
    ]);
    let out: Value = serde_json::from_str(&again.out).unwrap_or_else(|e| panic!("{e}: {}{}", again.out, again.err));
    let lines = |key: &str| -> Vec<String> {
        out["plan"][key].as_array().unwrap().iter().map(|l| l.as_str().unwrap().to_string()).collect()
    };
    assert_eq!(out["applied"], json!(true), "{out}");
    assert!(lines("warnings").iter().any(|w| w.starts_with("echo.heard couldn't analyze 1 track(s)")), "{out}");
    assert!(!lines("summary").iter().any(|s| s.ends_with("once confirmed")), "{out}");

    // What the vault already gives is shown before asking, and not again after analyzing.
    let again = build(&["--yes"]);
    let said = format!("{}{}", again.out, again.err);
    assert_eq!(again.code, 0, "{said}");
    assert_eq!(said.matches("give the tracks 1 key(s), 1 BPM(s)").count(), 1, "{said}");
}

/// A confirmed `--analyze` build writes nothing when the drive changed as it analyzed, its library
/// or the files the plan would remove: the plan shown no longer holds. When it can't be planned
/// again, a folder made for it goes again.
#[test]
fn an_analyzed_build_is_refused_when_what_was_shown_changed_meanwhile() {
    let (env, music) = heard_music();
    for role in ["key", "bpm", "grid", "waveform"] {
        env.ok(&["--yes", "plugin", "roles", role, "echo.heard"]);
    }
    let (one, two) = (env.outside("one"), env.outside("two"));
    for drive in [&one, &two] {
        env.ok(&["--yes", "collection", "export", path(drive), "--from", "echo:folder", "--folder", path(&music)]);
    }
    let refused = |drive: &Path, music: &Path| {
        let r = build_analyzing(&env, drive, music, &["--yes"]);
        assert_ne!(r.code, 0, "{}{}", r.out, r.err);
        r.err
    };
    let heard = |file: &str, then: Value| std::fs::write(music.join(file), then.to_string()).unwrap();

    // The drive's library goes as a.wav is analyzed.
    let pdb = one.join("PIONEER/rekordbox/export.pdb");
    heard("a.wav.heard", json!({ "key": "11B", "remove": [pdb] }));
    let err = refused(&one, &music);
    assert!(err.contains("changed since the plan was made; plan again"), "{err}");
    assert!(!pdb.exists(), "nothing written to the drive");

    // A stray file the plan would remove goes from the drive as b.wav is analyzed (a.wav was,
    // above): its library is as it was, but the files to remove aren't.
    let stray = two.join("Contents/stray.wav");
    std::fs::create_dir_all(stray.parent().unwrap()).unwrap();
    std::fs::write(&stray, recording(1, 1.0, 44_100, 16, 0)).unwrap();
    heard("b.wav.heard", json!({ "key": "8A", "remove": [stray] }));
    let err = refused(&two, &music);
    assert!(
        err.contains("two or echo:folder changed since the plan was made: other files would go; plan again"),
        "{err}"
    );

    // The source's folder goes as its file is analyzed, so it can't be planned again.
    let gone = env.outside("gone");
    std::fs::create_dir_all(&gone).unwrap();
    std::fs::write(gone.join("c.wav"), recording(1, 1.0, 44_100, 16, 0)).unwrap();
    std::fs::write(gone.join("c.wav.heard"), json!({ "remove": [gone] }).to_string()).unwrap();
    let three = env.outside("three");
    refused(&three, &gone);
    assert!(!three.exists(), "the folder made for it goes again");
}

/// A file that lands on the drive while a confirmed `--analyze` build analyzes isn't removed: the
/// plan shown didn't name it, so the build is refused and the file stays.
#[test]
fn an_analyzed_build_never_removes_a_file_the_plan_shown_didnt_name() {
    let (env, music) = heard_music();
    let drive = env.outside("drive");
    env.ok(&["--yes", "collection", "export", path(&drive), "--from", "echo:folder", "--folder", path(&music)]);
    for role in ["key", "bpm", "grid", "waveform"] {
        env.ok(&["--yes", "plugin", "roles", role, "echo.heard"]);
    }
    let (theirs, landed) = (env.outside("theirs.wav"), drive.join("Contents/landed.wav"));
    std::fs::write(&theirs, recording(2, 1.0, 44_100, 16, 0)).unwrap();
    let copy = json!({ "key": "5A", "copy": [[theirs, landed]] });
    std::fs::write(music.join("a.wav.heard"), copy.to_string()).unwrap();

    let r = build_analyzing(&env, &drive, &music, &["--yes"]);
    assert!(landed.exists(), "a file the plan shown didn't name stays: {}{}", r.out, r.err);
    assert_ne!(r.code, 0, "{}{}", r.out, r.err);
    assert!(r.err.contains("changed since the plan was made"), "{}", r.err);
}

#[test]
fn the_sidecar_builds_a_drive_from_a_library_source() {
    let (env, music) = music();
    let stick = env.outside("stick");
    let mut s = Rpc::start(env.command());
    let req = json!({ "plugin": "echo", "source": "folder", "folders": [music], "drive": path(&stick) });
    let planned = s.call(1, "plugins.source.plan", req);
    let planned = planned.get("result").cloned().unwrap_or_else(|| panic!("{planned}"));
    assert_eq!((planned["operation"].as_str(), planned["tracks"].as_u64()), (Some("echo.source.folder"), Some(2)));
    assert_eq!(planned["source"], "echo:folder");
    let wrong = s.call(2, "plugins.op.apply", json!({ "plan_id": planned["plan_id"] }));
    assert_eq!(wrong["error"]["data"]["kind"], "invalid_params", "{wrong}");
    let applied = s.call(3, "plugins.source.apply", json!({ "plan_id": planned["plan_id"] }));
    assert_eq!(applied["result"]["tracks"], 2, "{applied}");
    let listed = s.call(4, "plugins.list", json!({}));
    let echo = listed["result"].as_array().unwrap().iter().find(|p| p["id"] == "echo").cloned().unwrap();
    assert_eq!(echo["sources"], json!(["folder"]));
    assert!(echo["capabilities"].as_array().unwrap().iter().any(|c| c["capability"] == "fs:read"), "{echo}");
    // An option the source doesn't declare is refused, as the command line refuses it.
    let req = json!({ "plugin": "echo", "source": "folder", "folders": [music], "drive": path(&stick), "options": { "x": 1 } });
    let refused = s.call(5, "plugins.source.plan", req);
    assert_eq!(refused["error"]["data"]["kind"], "invalid", "{refused}");
    assert_eq!(refused["error"]["data"]["fields"]["path"], "/x", "{refused}");
    assert_eq!(refused["error"]["message"], "this source has no option \"x\": its options are per_page", "{refused}");
}

/// The titles of the tracks on the drive at `root`, sorted (none when there's no library).
fn titles(env: &Env, root: &std::path::Path) -> Vec<String> {
    let r = env.run(&["--json", "tracks", path(root)]);
    let tracks: Value = serde_json::from_str(&r.out).unwrap_or_default();
    let mut titles: Vec<String> = tracks["tracks"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|t| t["title"].as_str())
        .map(String::from)
        .collect();
    titles.sort();
    titles
}

/// For any `collection export --from` drawn (with at most one of these wrong: the source's name,
/// `--db` beside it, an option it doesn't have, no folder given or one that isn't there; to a
/// new folder or a drive holding an export, replaced or not; a dry run, `--yes` or neither; in
/// text or `--json`; analysing or not): what's wrong, or a library not replaced, is refused, saying
/// why, leaving the drive as it was.
/// Otherwise a dry run or a run not confirmed writes nothing, the store included (the plan says what
/// the source read, and how many files it would analyse), and `--yes` builds the drive from the
/// audio files in the folders given, analysing them first.
#[hegel::test(test_cases = 16)]
fn prop_collection_export_from_a_source_is_checked_then_written(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let (env, music) = music();
    // At most one thing wrong, so most runs get as far as the plan.
    let wrong =
        tc.draw(gs::sampled_from(vec!["", "", "", "", "db", "echo", "echo:nope", "x=1", "no folder", "nowhere"]));
    let from = if wrong.starts_with("echo") { wrong } else { "echo:folder" };
    let db = wrong == "db";
    let option = if wrong == "x=1" { Some("x=1") } else { tc.draw(gs::sampled_from(vec![None, Some("per_page=1")])) };
    let folder = match wrong {
        "no folder" => None,
        "nowhere" => Some("nowhere"),
        _ => Some("music"),
    };
    let on_demo = tc.draw(gs::booleans());
    let replace = tc.draw(gs::booleans());
    let mode = tc.draw(gs::sampled_from(vec!["--dry-run", "--yes", ""]));
    let as_json = tc.draw(gs::integers::<u8>().max_value(2)) == 0;
    let analyze = tc.draw(gs::booleans());
    let stick = if on_demo { env.demo("DEMO") } else { env.outside("stick") };
    let before = titles(&env, &stick);
    let had_vault = env.vault.exists();
    let mut args: Vec<String> = Vec::new();
    args.extend(as_json.then(|| "--json".to_string()));
    args.push("collection".into());
    if db {
        args.extend(["--db".into(), "x.db".into()]);
    }
    args.extend(["export".into(), path(&stick).into(), "--from".into(), from.into()]);
    match folder {
        Some("music") => args.extend(["--folder".into(), path(&music).into()]),
        // Relative, as typed: made absolute against where it's run, where there's no such folder.
        Some(other) => args.extend(["--folder".into(), other.into()]),
        None => {}
    }
    if let Some(o) = option {
        args.extend(["--option".into(), o.into()]);
    }
    args.extend(replace.then(|| "--replace".to_string()));
    args.extend(analyze.then(|| "--analyze".to_string()));
    args.extend((!mode.is_empty()).then(|| mode.to_string()));
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let r = env.run(&args);
    let refused = match () {
        _ if db => Some("--db and --key are for rekordbox's collection"),
        _ if from == "echo" => Some("--from takes PLUGIN:SOURCE"),
        _ if from == "echo:nope" => Some("the echo plugin has no library source"),
        _ if option == Some("x=1") => Some("this source has no option"),
        _ if folder.is_none() => Some("give the plugin a folder to read its library's files in"),
        _ if folder == Some("nowhere") => Some("nowhere"),
        _ if on_demo && !replace => Some("wasn't built from echo:folder; replace it"),
        _ => None,
    };
    if let Some(said) = refused {
        // In `--json` mode the error is printed as JSON, on stdout.
        let printed = if as_json { &r.out } else { &r.err };
        assert!(r.code != 0 && printed.contains(said), "{args:?} {said:?}: {}{}", r.out, r.err);
        assert_eq!(titles(&env, &stick), before, "nothing written");
        return;
    }
    let wanted = match mode {
        "--yes" => (0, vec!["A".to_string(), "b".to_string()]),
        "--dry-run" => (0, before),
        _ => (3, before),
    };
    assert_eq!((r.code, titles(&env, &stick)), wanted, "{args:?}: {}{}", r.out, r.err);
    if mode != "--yes" {
        assert_eq!(env.vault.exists(), had_vault, "{args:?}: nothing written, the store included");
    }
    if as_json {
        let out: Value = serde_json::from_str(&r.out).unwrap_or_else(|e| panic!("{e}: {}", r.out));
        assert_eq!(
            (out["plan"]["tracks"].as_u64(), out["applied"].as_bool()),
            (Some(2), Some(mode == "--yes")),
            "{out}"
        );
        return;
    }
    let said = format!("{}{}", r.out, r.err);
    assert!(said.contains("the library source echo:folder -> "), "{said}");
    assert!(said.contains(&read_from(&music)), "{said}");
    let analysing = match mode {
        "--yes" => "analyzed 2 track(s) with ",
        _ => "analyze 2 track(s) with ",
    };
    assert_eq!(said.contains(analysing), analyze, "{said}");
}

/// For any `plugins.source.plan` drawn in the sidecar (at most one thing wrong: the plugin, the
/// source, no folder given or one that isn't there; any page size; to a new folder
/// or a drive holding an export, replaced or not; analysing or not): what's wrong, or a library not
/// replaced, is an error and the drive stays as it was. Otherwise the plan says what the source read
/// (and, analysing, what the analyzers worked out, kept in a store made for it), and
/// `plugins.source.apply` (when it's applied) builds the drive from the audio files in the folders given.
#[hegel::test(test_cases = 12)]
fn prop_the_sidecar_plans_and_builds_any_source_drawn(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let (env, music) = music();
    let wrong = tc.draw(gs::sampled_from(vec!["", "", "", "plugin", "source", "no folder", "nowhere"]));
    let on_demo = tc.draw(gs::booleans());
    let replace = tc.draw(gs::booleans());
    let apply = tc.draw(gs::booleans());
    let analyze = tc.draw(gs::booleans());
    let stick = if on_demo { env.demo("DEMO") } else { env.outside("stick") };
    let before = titles(&env, &stick);
    let had_vault = env.vault.exists();
    let folders = match wrong {
        "no folder" => json!([]),
        "nowhere" => json!([env.outside("nowhere")]),
        _ => json!([music]),
    };
    let options = tc.draw(gs::sampled_from(vec![json!({}), json!({ "per_page": 1 })]));
    let req = json!({
        "plugin": if wrong == "plugin" { "nope" } else { "echo" },
        "source": if wrong == "source" { "nope" } else { "folder" },
        "options": options,
        "folders": folders,
        "drive": path(&stick),
        "replace": replace,
        "analyze": analyze,
    });
    let mut s = Rpc::start(env.command());
    let planned = s.call(1, "plugins.source.plan", req.clone());
    let refused = match wrong {
        "plugin" => Some("nope"),
        "source" => Some("the echo plugin's library source \"nope\""),
        "no folder" => Some("give the plugin a folder"),
        "nowhere" => Some("nowhere"),
        _ if on_demo && !replace => Some("wasn't built from echo:folder; replace it"),
        _ => None,
    };
    if let Some(said) = refused {
        let message = planned["error"]["message"].as_str().unwrap_or_else(|| panic!("{req}: {planned}"));
        assert!(message.contains(said), "{req}: {said:?} isn't in {message}");
        assert_eq!(titles(&env, &stick), before, "nothing written");
        return;
    }
    let plan = planned.get("result").unwrap_or_else(|| panic!("{req}: {planned}"));
    assert_eq!((plan["operation"].as_str(), plan["tracks"].as_u64()), (Some("echo.source.folder"), Some(2)), "{plan}");
    assert_eq!(plan["source"], "echo:folder");
    let summary: Vec<&str> = plan["summary"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
    let analysed = summary.iter().any(|l| l.starts_with("analyzed 2 track(s) with "));
    assert_eq!(analysed, analyze, "{summary:?} {}", plan["warnings"]);
    assert_eq!(env.vault.exists(), had_vault || analyze, "a store is made only to analyse");
    if !apply {
        assert_eq!(titles(&env, &stick), before, "a plan writes nothing");
        return;
    }
    let applied = s.call(2, "plugins.source.apply", json!({ "plan_id": plan["plan_id"] }));
    assert_eq!(applied["result"]["tracks"], 2, "{applied}");
    assert_eq!(titles(&env, &stick), ["A", "b"]);
}
