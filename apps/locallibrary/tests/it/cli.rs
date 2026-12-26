use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde_json::Value;

use crate::support::{PDB, club_export, copy_dir, demo_drive, fixtures, path};

struct Env {
    _dir: tempfile::TempDir,
    root: PathBuf,
}

impl Env {
    fn new() -> Env {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_path_buf();
        Env { _dir: dir, root }
    }

    /// Its drives are the folders in `root`, and only those: never the machine's.
    fn locallibrary(&self) -> Command {
        crate::locallibrary(&self.root.join("vault"), &[&self.root])
    }

    fn json(&self, args: &[&str]) -> Value {
        let out = self.locallibrary().arg("--json").args(args).output().unwrap();
        let text = String::from_utf8(out.stdout).unwrap();
        serde_json::from_str(&text)
            .unwrap_or_else(|e| panic!("{args:?}: {e}\n{text}\n{}", String::from_utf8_lossy(&out.stderr)))
    }
}

/// A drive's speed: not measured at first, with the command that measures it, measured on asking,
/// kept, and in both outputs.
#[test]
fn drive_speed_measures_when_asked_and_remembers() {
    let env = Env::new();
    let root = demo_drive(&env.root, "SPEEDY");
    let drive = path(&root);
    let first = env.json(&["drive", "speed", drive]);
    assert!(first["speed"].is_null(), "{first}");
    let unmeasured = env.locallibrary().args(["drive", "speed", drive]).output().unwrap();
    let said = String::from_utf8_lossy(&unmeasured.stdout);
    let measure = locallibrary::command_line::locallibrary(&["drive", "speed", "SPEEDY", "--measure"]);
    assert!(said.contains(&format!("hasn't been measured: `{measure}`")), "{said}");

    let measured = env.json(&["drive", "speed", drive, "--measure"]);
    assert!(measured["speed"]["bytes_per_sec"].as_u64().unwrap() > 0, "{measured}");
    let again = env.json(&["drive", "speed", drive]);
    assert_eq!(again["speed"], measured["speed"]);

    let human = env.locallibrary().args(["drive", "speed", drive]).output().unwrap();
    let said = String::from_utf8_lossy(&human.stdout);
    assert!(said.contains("MB/s") && said.contains("a timed write"), "{said}");
}

/// A dry run, or a plan nobody will be asked about, writes nothing to the drive and says what it
/// knows. One that goes ahead times the drive first, and says so.
#[test]
fn only_a_write_going_ahead_times_the_drive() {
    let env = Env::new();
    let a = demo_drive(&env.root, "A");
    let b = env.root.join("B");
    std::fs::create_dir(&b).unwrap();
    let audio = std::fs::read_dir(a.join("Contents")).unwrap().next().unwrap().unwrap().path();
    let track = walkdir::WalkDir::new(audio).into_iter().flatten().find(|e| e.file_type().is_file()).unwrap();
    std::fs::File::options().write(true).open(track.path()).unwrap().set_len(70 << 20).unwrap();
    let says =
        |v: &Value, what: &str| v["summary"].as_array().unwrap().iter().any(|l| l.as_str().unwrap().contains(what));

    for args in [vec!["--yes", "sync", path(&a), path(&b), "--dry-run"], vec!["sync", path(&a), path(&b)]] {
        let v = env.json(&args);
        assert!(says(&v["plan"], "hasn't been measured"), "{args:?}: {v}");
        assert_eq!(std::fs::read_dir(&b).unwrap().count(), 0, "{args:?} wrote to the drive");
    }

    let v = env.json(&["--yes", "sync", path(&a), path(&b)]);
    assert_eq!(v["applied"], true);
    assert_eq!(v["plan"]["estimate"]["ran_test"], true, "{v}");
    assert!(says(&v["plan"], "ran a short test"), "{v}");
    assert!(b.join(".locallibrary/speed.json").is_file());
}

#[test]
fn json_sync_requires_yes_and_then_applies() {
    let env = Env::new();
    let a = demo_drive(&env.root, "A");
    let b = env.root.join("B");
    std::fs::create_dir(&b).unwrap();

    // Without --yes, JSON mode reports the plan and writes nothing.
    let v = env.json(&["sync", path(&a), path(&b)]);
    assert_eq!(v["applied"], false);
    assert_eq!(v["plan"]["comparison"]["relation"], "left_newer");
    assert!(v["plan"]["plan"]["copies"].as_array().unwrap().len() >= 4);
    assert!(!b.join("PIONEER").exists());

    let v = env.json(&["--yes", "sync", path(&a), path(&b)]);
    assert_eq!(v["applied"], true);
    assert!(b.join("PIONEER/rekordbox/export.pdb").is_file());

    let v = env.json(&["diff", path(&a), path(&b), "--summary"]);
    assert_eq!(v["relation"], "identical");
    let v = env.json(&["--yes", "sync", path(&a), path(&b)]);
    assert_eq!(v["applied"], false); // already in sync
}

#[test]
fn exit_statuses_say_what_happened() {
    let env = Env::new();
    let a = demo_drive(&env.root, "A");
    let b = env.root.join("B");
    std::fs::create_dir(&b).unwrap();
    let run = |args: &[&str]| {
        let out = env.locallibrary().arg("--json").args(args).output().unwrap();
        let v: Value = serde_json::from_slice(&out.stdout).unwrap_or(Value::Null);
        (out.status.code(), v)
    };
    // A plan nobody confirmed: 3. A dry run: 0.
    let (code, v) = run(&["sync", path(&a), path(&b)]);
    assert_eq!((code, &v["outcome"]), (Some(3), &Value::from("not_confirmed")), "{v}");
    let (code, v) = run(&["sync", path(&a), path(&b), "--dry-run"]);
    assert_eq!((code, &v["outcome"]), (Some(0), &Value::from("dry_run")), "{v}");
    let (code, v) = run(&["--yes", "sync", path(&a), path(&b)]);
    assert_eq!((code, &v["outcome"]), (Some(0), &Value::from("applied")), "{v}");
    // Problems found: 4.
    let orphan = a.join("Contents/Old/forgotten.mp3");
    std::fs::create_dir_all(orphan.parent().unwrap()).unwrap();
    std::fs::write(&orphan, "old").unwrap();
    let (code, v) = run(&["doctor", path(&a)]);
    assert_eq!((code, &v["outcome"]), (Some(4), &Value::from("problems")), "{v}");
    // An error: 1; usage: 2.
    let (code, v) = run(&["drive", "info", "/definitely/not/here"]);
    assert_eq!((code, &v["outcome"]), (Some(1), &Value::from("error")), "{v}");
    let (code, _) = run(&["sync", "--no-such-flag"]);
    assert_eq!(code, Some(2));
}

#[test]
fn commands_come_with_the_features_built_in() {
    let env = Env::new();
    // Every flag on, so help lists all a feature builds in.
    let vault = env.root.join("vault");
    locallibrary::Vault::open_or_init(&vault).unwrap();
    locallibrary::testing::flags_answered(&vault, locallibrary::flags::keys::ALL);
    let help = |args: &[&str]| {
        let out = env.locallibrary().args(args).output().unwrap();
        (out.status.code(), String::from_utf8_lossy(&out.stdout).into_owned())
    };
    let (_, top) = help(&["help"]);
    let (_, settings) = help(&["settings", "--help"]);
    let (_, profile) = help(&["profile", "--help"]);
    let (_, accounts) = help(&["account", "--help"]);
    let (_, plugins) = help(&["plugin", "--help"]);
    let account = cfg!(feature = "account");
    // Every build has `account`, for the accounts plugins use. The feature adds the DJ account's.
    assert!(top.contains("\n  account "), "{top}");
    assert_eq!(accounts.contains("\n  login "), account, "{accounts}");
    assert_eq!(settings.contains("\n  publish "), account, "{settings}");
    assert_eq!(profile.contains("\n  publish "), account, "{profile}");
    assert_eq!(plugins.contains("\n  install "), account, "{plugins}");
    assert_eq!(top.contains("\n  tui "), cfg!(feature = "tui"), "{top}");
    // Without the DJ account, `status` is read as an account to show, and it names none: a usage error.
    let (code, _) = help(&["account", "status"]);
    assert_eq!(code == Some(2), !account);
}

#[test]
fn errors_are_reported_with_codes() {
    let env = Env::new();
    let out = env.locallibrary().args(["--json", "drive", "info", "/definitely/not/here"]).output().unwrap();
    assert!(!out.status.success());
    let v: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(v["error"]["kind"], "not_found");

    let a = demo_drive(&env.root, "A");
    let other = env.root.join("unrelated");
    copy_dir(&fixtures().join("rekordcrate/demo_tracks"), &other);
    std::fs::copy(club_export(), other.join(PDB)).unwrap();
    let out = env.locallibrary().args(["--json", "--yes", "sync", path(&a), path(&other)]).output().unwrap();
    let v: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(v["error"]["kind"], "conflict", "different exports must not be synced automatically");
}

#[test]
fn vault_settings_and_names() {
    let env = Env::new();
    let a = demo_drive(&env.root, "A");
    // Every write asks first: JSON mode without --yes only shows the plan.
    let v = env.json(&["drive", "adopt", path(&a), "--name", "Main"]);
    assert_eq!((&v["applied"], &v["outcome"]), (&Value::Bool(false), &Value::from("not_confirmed")), "{v}");
    assert!(!a.join(".locallibrary/state.json").exists());
    let v = env.json(&["--yes", "drive", "adopt", path(&a), "--name", "Main"]);
    assert_eq!(v["report"]["name"], "Main", "{v}");
    // Adopted drives resolve by name.
    let v = env.json(&["pull", "Main", "-m", "first"]);
    assert_eq!(v["report"]["up_to_date"], false);
    let v = env.json(&["export", "log"]);
    assert_eq!(v["exports"]["Main"].as_array().unwrap().len(), 1);
    let v = env.json(&["status"]);
    let main = v["mounted"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["drive"]["name"] == "Main")
        .expect("registered drive listed");
    assert_eq!(main["relation"], "identical");
    assert_eq!(main["export"], "Main");

    env.json(&["--yes", "settings", "set", "quantize=off", "jog_mode=cdj"]);
    let v = env.json(&["settings", "show", "Main"]);
    assert_eq!(v["drift"].as_array().unwrap().len(), 2);
    let v = env.json(&["settings", "apply", "Main"]);
    assert_eq!(v["applied"], false, "{v}");
    assert_eq!(v["plan"]["targets"][0]["changes"]["changes"].as_array().unwrap().len(), 2, "{v}");
    let v = env.json(&["settings", "show", "Main"]);
    assert_eq!(v["drift"].as_array().unwrap().len(), 2);
    env.json(&["--yes", "settings", "apply", "Main"]);
    let v = env.json(&["settings", "show", "Main"]);
    assert!(v["drift"].as_array().unwrap().is_empty());
    assert_eq!(v["current"]["values"]["quantize"], "off");

    let v = env.json(&["library", "export", "Main", "--format", "rekordbox", "-o", path(&env.root.join("out.xml"))]);
    assert_eq!(
        (&v["outcome"], &v["plan"]["counts"]["tracks"]),
        (&serde_json::json!("applied"), &serde_json::json!(2)),
        "{v}"
    );
    assert!(std::fs::read_to_string(env.root.join("out.xml")).unwrap().contains("DJ_PLAYLISTS"));
    // `playlist export` names the export's playlists.
    let v = env.json(&[
        "playlist",
        "export",
        "Main",
        "Nope",
        "--format",
        "rekordbox",
        "-o",
        path(&env.root.join("nope.xml")),
    ]);
    assert_eq!(v["error"]["message"], "not found: playlist \"Nope\" (the Other DJ software plugin)", "{v}");
}

#[test]
fn rpc_round_trip() {
    let env = Env::new();
    let a = demo_drive(&env.root, "A");
    let mut child = env.locallibrary().arg("rpc").stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    {
        let stdin = child.stdin.as_mut().unwrap();
        for (id, method, params) in [
            (1, "version", serde_json::json!({})),
            (2, "drive.contents", serde_json::json!({ "drive": path(&a) })),
            (3, "settings.schema", serde_json::json!({})),
            (4, "no.such.method", serde_json::json!({})),
        ] {
            writeln!(
                stdin,
                "{}",
                serde_json::json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params })
            )
            .unwrap();
        }
    }
    drop(child.stdin.take());
    let out = child.wait_with_output().unwrap();
    let mut by_id = rustc_hash::FxHashMap::default();
    for line in String::from_utf8(out.stdout).unwrap().lines() {
        let v: Value = serde_json::from_str(line).unwrap();
        if let Some(id) = v["id"].as_i64() {
            by_id.insert(id, v);
        }
    }
    assert!(by_id[&1]["result"]["methods"].as_array().unwrap().len() > 10);
    assert_eq!(by_id[&2]["result"]["summary"]["tracks"], 2);
    assert!(by_id[&3]["result"].as_array().unwrap().len() > 40);
    assert_eq!(by_id[&4]["error"]["code"], -32601);
}

/// A player recorded a history list on the drive.
fn add_history(root: &Path, name: &str) {
    let pdb = root.join("PIONEER/rekordbox/export.pdb");
    let first = rekordbox_pdb::Database::from_file(&pdb).unwrap().tracks[0].id;
    let mut ed = rekordbox_pdb::PdbEditor::from_file(&pdb).unwrap();
    let list = ed.create_history_playlist(name).unwrap();
    ed.add_to_history(list, first).unwrap();
    ed.save(&pdb).unwrap();
}

#[test]
fn watch_pulls_drives_with_new_history_and_leaves_the_rest_alone() {
    let env = Env::new();
    let volumes = env.root.join("volumes");
    let (main, old) = (demo_drive(&volumes, "Main"), demo_drive(&volumes, "Old"));
    env.json(&["pull", path(&main), "--export", "Main", "--new-export"]);
    env.json(&["pull", path(&old), "--export", "Main"]);
    env.json(&["--yes", "drive", "retire", path(&old)]);
    for root in [&main, &old] {
        add_history(root, "HISTORY 001");
    }
    demo_drive(&volumes, "Friend"); // never pulled: not one of the vault's exports

    let watch = |args: &[&str]| -> Vec<Value> {
        let out = env.locallibrary().env("LOCALLIBRARY_VOLUMES", &volumes).args(args).output().unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8(out.stdout).unwrap().lines().map(|l| serde_json::from_str(l).unwrap()).collect()
    };
    let said = |events: &[Value]| -> Vec<(String, String)> {
        events.iter().map(|e| (e["name"].as_str().unwrap().into(), e["event"].as_str().unwrap().into())).collect()
    };
    // Without --pull: only said.
    let events = watch(&["--json", "watch", "--once"]);
    assert!(events.iter().all(|e| e["schema"] == 2), "{events:?}");
    let pending = events.iter().find(|e| e["event"] == "watch.pending").expect("Main has news");
    assert_eq!(pending["history_lists"], serde_json::json!(["HISTORY 001"]));

    let events = watch(&["--json", "watch", "--once", "--pull"]);
    let mut seen = said(&events);
    seen.sort();
    assert_eq!(
        seen,
        [("Friend", "watch.skipped"), ("Main", "watch.pulled"), ("Old", "watch.skipped")]
            .map(|(n, e)| (n.into(), e.into()))
    );
    let pulled = events.iter().find(|e| e["event"] == "watch.pulled").unwrap();
    assert_eq!((&pulled["export"], &pulled["history_lists"][0]), (&"Main".into(), &"HISTORY 001".into()));
    assert!(events.iter().any(|e| e["name"] == "Old" && e["reason"] == "retired"), "{events:?}");
    assert_eq!(env.json(&["export", "ls"])["result"].as_array().unwrap().len(), 1, "no library started for Friend");

    // Human output, and nothing left to do.
    let out = env.locallibrary().env("LOCALLIBRARY_VOLUMES", &volumes).args(["watch", "--once", "--pull"]).output();
    let text = String::from_utf8(out.unwrap().stdout).unwrap();
    assert!(text.contains("Main: the vault holds it (Main)"), "{text}");
    assert!(text.contains("Old: left alone: retired"), "{text}");
}

#[test]
fn sync_many_updates_every_older_drive() {
    let env = Env::new();
    let a = demo_drive(&env.root, "A");
    let b = env.root.join("B");
    std::fs::create_dir(&b).unwrap();
    let c = env.root.join("C");
    copy_dir(&a, &c);
    env.json(&["--yes", "sync", path(&a), path(&c)]); // C now shares A's lineage
    // A gets a newer export.
    let mut ed = rekordbox_pdb::PdbEditor::from_file(a.join("PIONEER/rekordbox/export.pdb")).unwrap();
    ed.add_track(&rekordbox_pdb::NewTrack::new("New", "/Contents/New/new.mp3")).unwrap();
    ed.save(a.join("PIONEER/rekordbox/export.pdb")).unwrap();
    std::fs::create_dir_all(a.join("Contents/New")).unwrap();
    std::fs::write(a.join("Contents/New/new.mp3"), "new audio").unwrap();

    // Order doesn't matter: the newest drive is found and copied to the rest.
    let v = env.json(&["--yes", "sync", path(&c), path(&b), path(&a)]);
    assert_eq!(v["applied"], true, "{v}");
    assert_eq!(v["report"].as_array().unwrap().len(), 2);
    for other in [&b, &c] {
        assert_eq!(env.json(&["diff", path(&a), path(other), "--summary"])["relation"], "identical");
    }
}

/// rekordbox exports its demo sample to the drive at `root`, with `audio`'s size: returns its file.
fn export_demo_sample(root: &Path, audio: u64) -> PathBuf {
    let file = "/Contents/rekordbox/GROOVE CIRCUIT FACTORY SAMPLES/House1.wav";
    let mut ed = rekordbox_pdb::PdbEditor::from_file(root.join("PIONEER/rekordbox/export.pdb")).unwrap();
    ed.add_track(&rekordbox_pdb::NewTrack {
        artist: Some("rekordbox".into()),
        ..rekordbox_pdb::NewTrack::new("House 1", file)
    })
    .unwrap();
    ed.save(root.join("PIONEER/rekordbox/export.pdb")).unwrap();
    let sample = root.join(file.trim_start_matches('/'));
    std::fs::create_dir_all(sample.parent().unwrap()).unwrap();
    std::fs::File::create(&sample).unwrap().set_len(audio).unwrap();
    sample
}

/// A size the drive at `root` has no room to copy (a sparse file takes none of it).
#[cfg(unix)]
fn too_big_to_copy(root: &Path) -> u64 {
    2 * locallibrary::fsutil::available_space(root).unwrap() + (1 << 30)
}

/// `--json` output of `args`, unable to write a file past about 100 MB: a copy of a sparse sample
/// fails there instead of filling the disk the tests run on.
#[cfg(unix)]
fn json_with_writes_capped(env: &Env, args: &[&str]) -> Value {
    let inner = env.locallibrary();
    let mut capped = Command::new("sh");
    capped.args(["-c", "ulimit -f 200000 && exec \"$@\"", "sh"]).arg(inner.get_program()).arg("--json").args(args);
    for (key, value) in inner.get_envs() {
        match value {
            Some(value) => capped.env(key, value),
            None => capped.env_remove(key),
        };
    }
    let out = capped.output().unwrap();
    serde_json::from_slice(&out.stdout).unwrap_or_else(|e| panic!("{args:?}: {e}: {out:?}"))
}

/// [`Env::new`], the user having agreed to the demos plugin removing tracks without an undo copy
/// of their files (`library:delete-without-undo-copy`). Until then its undo copy keeps them.
fn demos_agreed() -> Env {
    let env = Env::new();
    let key = "capabilities.library:delete-without-undo-copy";
    let agreed = env.json(&["--yes", "plugin", "settings", "demos", key, "true"]);
    assert_eq!(agreed["report"]["settings"][key], true, "{agreed}");
    env
}

/// Each refresh after an export removes the demo sample, and however many there have been, no
/// undo copy on the drive holds its audio.
#[test]
fn a_refresh_leaves_no_demo_audio_in_an_undo_copy() {
    let env = demos_agreed();
    let a = demo_drive(&env.root, "A");
    for _ in 0..2 {
        let audio = export_demo_sample(&a, 11);
        let v = env.json(&["--yes", "refresh", path(&a), "--skip", "pull"]);
        assert_eq!(v["applied"], true, "{v}");
        assert!(!audio.exists());
    }
    let undo_copies = env.json(&["undo", "--list", path(&a)])["changes"].clone();
    let undo_copies = undo_copies.as_array().unwrap();
    assert!(undo_copies.len() >= 2, "{undo_copies:?}");
    assert!(undo_copies.iter().all(|b| b["audio"] == 0), "{undo_copies:?}");
    let wavs = crate::support::Env::files_in(&a).into_iter().filter(|(p, _)| p.extension().is_some_and(|e| e == "wav"));
    assert_eq!(wavs.count(), 0);
}

/// A sample the drive has no room to copy stops neither `clean` nor `refresh`, nor does a clean
/// an earlier version recorded (which backed files up), left on the journal to replay.
#[cfg(unix)]
#[test]
fn clean_and_refresh_run_on_a_drive_too_full_to_copy_the_demo_samples() {
    let env = demos_agreed();
    let a = demo_drive(&env.root, "A");
    let audio = export_demo_sample(&a, too_big_to_copy(&a));
    let v = json_with_writes_capped(&env, &["--yes", "clean", path(&a)]);
    assert_eq!(v["applied"], true, "{v}");
    assert!(!audio.exists());

    let journal = a.join(".locallibrary/edits.json");
    let recorded = std::fs::read_to_string(&journal).unwrap();
    std::fs::write(&journal, recorded.replace("delete_without_undo_copy", "delete_tracks")).unwrap();
    let audio = export_demo_sample(&a, too_big_to_copy(&a));
    let v = json_with_writes_capped(&env, &["--yes", "refresh", path(&a), "--skip", "pull"]);
    assert_eq!(v["applied"], true, "{v}");
    assert!(!audio.exists());
}

/// `clean` says up front what undoing it can't do, `undo --list` says it of
/// the undo copy, and `undo` says which tracks come back without their audio. It's still undone.
#[test]
fn undoing_a_clean_says_what_it_cant_restore() {
    let env = demos_agreed();
    let a = demo_drive(&env.root, "A");
    let audio = export_demo_sample(&a, 11);
    // What it prints, on either stream.
    let says = |args: &[&str]| {
        let out = env.locallibrary().args(args).output().unwrap();
        assert!(out.status.success(), "{args:?}: {out:?}");
        String::from_utf8_lossy(&[out.stdout, out.stderr].concat()).into_owned()
    };
    let plan = says(&["clean", path(&a), "--dry-run"]);
    assert!(plan.contains("delete 1 track(s) (rekordbox's next export brings their files back, undo can't)"), "{plan}");
    says(&["--yes", "clean", path(&a)]);

    let listed = says(&["undo", "--list", path(&a)]);
    assert!(listed.contains("file(s), 1 deleted not kept"), "{listed}");
    let undoing = says(&["undo", path(&a), "--dry-run"]);
    let said = "1 track(s) come back without their audio until rekordbox's next export (e.g. rekordbox - House 1)";
    assert!(undoing.contains(said), "{undoing}");
    says(&["--yes", "undo", path(&a)]);
    assert_eq!(env.json(&["drive", "info", path(&a)])["summary"]["tracks"], 3);
    assert!(!audio.exists());
}

#[test]
fn clean_shows_a_plan_then_removes_demo_samples() {
    let env = Env::new();
    let a = demo_drive(&env.root, "A");
    let audio = export_demo_sample(&a, 11);

    // The demos plugin's operation.
    let v = env.json(&["clean", path(&a)]);
    assert_eq!((v["applied"].as_bool(), v["plan"]["operation"].as_str()), (Some(false), Some("demos.clean")), "{v}");
    assert_eq!(v["plan"]["tracks_removed"][0]["name"], "rekordbox - House 1");
    assert!(audio.is_file());

    let v = env.json(&["--yes", "clean", path(&a)]);
    assert_eq!(v["applied"], true, "{v}");
    assert_eq!(v["report"]["files_deleted"], 1);
    assert!(!audio.exists());
    assert_eq!(env.json(&["drive", "info", path(&a)])["summary"]["tracks"], 2);

    let v = env.json(&["clean", path(&a)]);
    assert_eq!(v["applied"], false);
    assert!(v["plan"]["tracks_removed"].as_array().unwrap().is_empty());
}

#[test]
fn format_refuses_a_folder_and_never_applies_without_yes() {
    let env = Env::new();
    let a = demo_drive(&env.root, "A");
    // A folder is not a volume: refused before any tool runs.
    let v = env.json(&["drive", "format", path(&a)]);
    let code = v["error"]["kind"].as_str().unwrap_or_default();
    assert!(matches!(code, "invalid" | "not_found"), "{v}");
    assert!(a.join("PIONEER/rekordbox/export.pdb").is_file());
}

#[test]
fn disks_lists_external_disks_as_json() {
    // The test switch hides the machine's disks with its drives.
    let env = Env::new();
    let v = env.json(&["drive", "disks"]);
    assert_eq!(v["error"]["kind"], "invalid", "{v}");
    assert!(v["error"]["message"].as_str().unwrap().contains("LOCALLIBRARY_VOLUMES"), "{v}");
    // On CI, which has no one's drives, the platform's listing (diskutil, lsblk or PowerShell)
    // runs for real.
    if std::env::var_os("CI").is_some() {
        let out =
            env.locallibrary().env_remove("LOCALLIBRARY_VOLUMES").args(["--json", "drive", "disks"]).output().unwrap();
        let v: Value = serde_json::from_slice(&out.stdout).unwrap();
        assert!(v["result"].is_array(), "{v}");
    }
}

/// `LOCALLIBRARY_VOLUMES` is a test switch, and says so: drives are looked for only in the folders
/// it names, each volume once (a folder named twice, the boot volume's symlink to `/`), and never
/// where the vault last saw them outside those folders.
#[test]
fn the_volumes_switch_shows_only_its_folders() {
    let env = Env::new();
    let vols = env.root.join("vols");
    demo_drive(&vols, "FAKE");
    let elsewhere = demo_drive(&env.root, "Elsewhere");
    env.json(&["--yes", "drive", "adopt", path(&elsewhere), "--name", "Probedrive"]);
    #[cfg(unix)]
    std::os::unix::fs::symlink("/", vols.join("Boot")).unwrap();
    let twice = std::env::join_paths([&vols, &vols]).unwrap();
    let run = |args: &[&str]| {
        let out = env.locallibrary().env("LOCALLIBRARY_VOLUMES", &twice).args(args).output().unwrap();
        (serde_json::from_slice::<Value>(&out.stdout).unwrap(), String::from_utf8(out.stderr).unwrap())
    };
    let (drives, err) = run(&["--json", "drive", "ls", "--all"]);
    let names: Vec<&str> =
        drives["result"].as_array().unwrap().iter().map(|d| d["volume_name"].as_str().unwrap()).collect();
    assert_eq!(names, ["FAKE"], "{drives}");
    assert!(err.contains("LOCALLIBRARY_VOLUMES is set (a test switch)"), "{err}");
    assert_eq!(run(&["--json", "drive", "info", "FAKE"]).0["volume_name"], "FAKE");
    assert_eq!(run(&["--json", "drive", "info", "Probedrive"]).0["error"]["kind"], "not_found");
}

/// Under sudo the default vault is root's on most systems: a format asks for `--vault` rather
/// than protect and read the wrong one, and `provision` never makes one root would own.
#[cfg(unix)]
#[test]
fn under_sudo_a_format_asks_which_vault() {
    use std::os::unix::fs::MetadataExt;
    let env = Env::new();
    let uid = std::fs::metadata(&env.root).unwrap().uid();
    let sudo = |uid: u32, args: &[&str]| {
        let mut c = env.locallibrary();
        c.env_remove("LOCALLIBRARY_VAULT").env("HOME", &env.root).env("SUDO_UID", uid.to_string());
        let out = c.arg("--json").args(args).output().unwrap();
        serde_json::from_slice::<Value>(&out.stdout).unwrap()
    };
    let v = sudo(uid + 1, &["drive", "format", "disk99", "--dry-run"]);
    assert!(v["error"]["message"].as_str().unwrap().contains("pass --vault"), "{v}");
    let missing = env.root.join("no vault");
    let v = sudo(uid, &["--vault", path(&missing), "provision", "disk99", "--dry-run"]);
    assert!(v["error"]["message"].as_str().unwrap().contains("opening vault"), "{v}");
    assert!(!missing.exists(), "no vault made as root");
}

/// A group run without a subcommand answers as its default one does.
#[test]
fn groups_answer_like_their_default_subcommand() {
    let env = Env::new();
    let a = demo_drive(&env.root, "A");
    env.json(&["--yes", "drive", "adopt", path(&a), "--name", "Main"]);
    env.json(&["pull", "Main", "-m", "first"]);
    // A plan's id and time differ from one run to the next, and free space as other tests write.
    fn steady(v: &mut Value) {
        match v {
            Value::Object(m) => {
                m.remove("plan_id");
                m.remove("planned_at");
                m.remove("free_space");
                m.values_mut().for_each(steady);
            }
            Value::Array(a) => a.iter_mut().for_each(steady),
            _ => {}
        }
    }
    let same = |long: &[&str], short: &[&str]| {
        let (mut l, mut s) = (env.json(long), env.json(short));
        steady(&mut l);
        steady(&mut s);
        assert_eq!(l, s, "{long:?} and {short:?} differ");
        s
    };
    same(&["drive", "info", "Main"], &["drive", "Main"]);
    let log = same(&["export", "log", "Main", "-n", "1"], &["export", "Main"]);
    assert_eq!(log["exports"]["Main"].as_array().unwrap().len(), 1, "{log}");
    same(&["plays", "lists", "Main"], &["plays", "Main"]);
    same(&["playlist", "ls", "Main"], &["playlist", "Main"]);
    same(&["settings", "base"], &["settings"]);
    same(&["settings", "show", "Main"], &["settings", "Main"]);
    same(&["art", "missing", "Main"], &["art", "Main"]);
    same(&["edits", "list", "Main"], &["edits", "Main"]);
    same(&["smart", "list"], &["smart"]);
    let out = env.locallibrary().args(["sync", "--from", path(&a)]).output().unwrap();
    assert_eq!(out.status.code(), Some(2), "{}", String::from_utf8_lossy(&out.stderr));
}

/// The names development builds took before the first release are gone: each is a usage error,
/// and `gig` is no role.
#[test]
fn old_names_are_refused() {
    let env = Env::new();
    let a = demo_drive(&env.root, "A");
    env.json(&["--yes", "drive", "adopt", path(&a), "--name", "Main"]);
    env.json(&["pull", "Main", "-m", "first"]);
    env.json(&["--yes", "playlist", "new", "Main", "Friday", "--track", "1", "--track", "2"]);
    for old in [
        &["log"][..],
        &["push", "Main", "--dry-run"],
        &["history", "Main"],
        &["stats", "Main"],
        &["playlists", "Main"],
        &["mirror", "Main", "Main", "--dry-run"],
        &["compare", "Main", "Main"],
        &["info", "Main"],
        &["drives"],
        &["backups", "Main"],
        &["verify", "--help"],
        &["playlist", "rm", "Main", "Friday", "--dry-run"],
        &["playlist", "mv", "Main", "Friday", "--top", "--dry-run"],
        &["playlist", "plan", "Main", "Friday", "--dry-run"],
        &["playlist", "sort", "Main", "Friday", "--by", "-title", "--dry-run"],
        &["playlist", "move", "Main", "Friday", "--at", "2", "--to", "1", "--dry-run"],
        &["tags", "remove", "Main", "Genre/Deep", "--track", "1", "--dry-run"],
        &["watch", "--sync-set", "--once"],
    ] {
        let out = env.locallibrary().args(old).output().unwrap();
        assert_eq!(out.status.code(), Some(2), "{old:?}: {}", String::from_utf8_lossy(&out.stderr));
    }
    // The one undo list's predecessors, the verb-first import and the night-before job's old
    // `set DRIVE` (`set` is `sets` now) are clap's unknowns, each named.
    for (old, unknown) in [
        (&["import", "rekordbox.xml"][..], "unrecognized subcommand 'import'"),
        (&["set", "Main"], "unrecognized subcommand 'Main'"),
        (&["sets", "--no-eject"], "unexpected argument '--no-eject'"),
        (&["drive", "restore", "Main", "--playlist", "Friday", "--backup", "1"], "unexpected argument '--backup'"),
        (&["drive", "restore", "Main", "--playlist", "Friday", "--snapshot", "1"], "unexpected argument '--snapshot'"),
        (&["art", "unembed", "--backup", "1"], "unexpected argument '--backup'"),
        (&["art", "unembed", "--list"], "unexpected argument '--list'"),
    ] {
        let out = env.locallibrary().args(old).output().unwrap();
        let err = String::from_utf8_lossy(&out.stderr);
        assert_eq!(out.status.code(), Some(2), "{old:?}: {err}");
        assert!(err.contains(unknown), "{old:?}: {err}");
    }
    // A group that takes a drive in place of a subcommand looks for one by the old name.
    for old in [["drive", "list"], ["drive", "sets"], ["drive", "backups"], ["settings", "profile"]] {
        let out = env.locallibrary().args(old).output().unwrap();
        let err = String::from_utf8_lossy(&out.stderr);
        assert_eq!(out.status.code(), Some(1), "{old:?}: {err}");
        assert!(err.contains(&format!("no mounted drive matches \"{}\"", old[1])), "{old:?}: {err}");
    }
    let gig = env.locallibrary().args(["--json", "--yes", "drive", "role", "Main", "gig"]).output().unwrap();
    let v: Value = serde_json::from_slice(&gig.stdout).unwrap();
    assert_eq!(v["error"]["kind"], "invalid", "{v}");
    assert!(v["error"]["message"].as_str().unwrap().contains("unknown role \"gig\""), "{v}");
    assert!(env.json(&["drive", "log", "Main"])["role"].is_null(), "no role was set");
}

/// A group's mistyped subcommand is a usage error naming the one meant, whether the group takes
/// a drive (`drive lst`) or a library (`export lgo`) in its place.
#[test]
fn a_mistyped_subcommand_is_a_usage_error() {
    let env = Env::new();
    for (args, meant) in [(["drive", "lst"], "drive ls"), (["export", "lgo"], "export log")] {
        let out = env.locallibrary().args(args).output().unwrap();
        let err = String::from_utf8_lossy(&out.stderr);
        assert_eq!(out.status.code(), Some(2), "{args:?}: {err}");
        assert!(err.contains(&format!("did you mean `locallibrary {meant}`?")), "{err}");
    }
}

/// `tracks` goes through the same query as RPC `tracks.query`; `--search` is free text in it.
#[test]
fn tracks_search_is_free_text_in_the_filter() {
    let env = Env::new();
    let a = demo_drive(&env.root, "A");
    let v = env.json(&["tracks", path(&a), "--search", "demo track - 2"]);
    assert_eq!(v["total"], 1, "{v}");
    assert_eq!(v["tracks"][0]["title"], "Demo Track 2", "{v}");
    let v = env.json(&["tracks", path(&a), "-s", "loopmasters", "--sort", "-title", "-n", "1"]);
    assert_eq!((&v["total"], v["tracks"].as_array().unwrap().len()), (&2.into(), 1), "{v}");
    assert_eq!(v["tracks"][0]["title"], "Demo Track 2", "{v}");
}

/// Output meant for reading, piped: TSV and CSV keep every value whole, report lines go to stdout,
/// `--ascii` swaps the symbols, and `--quiet` keeps what an export says of its format.
#[test]
fn output_you_can_pipe() {
    let env = Env::new();
    let a = demo_drive(&env.root, "A");
    let text = |args: &[&str]| {
        let out = env.locallibrary().args(args).output().unwrap();
        (String::from_utf8(out.stdout).unwrap(), String::from_utf8(out.stderr).unwrap())
    };
    let (tsv, _) = text(&["tracks", path(&a), "--format", "tsv", "--columns", "id,title,bpm"]);
    let lines: Vec<&str> = tsv.lines().collect();
    assert_eq!(lines[0], "id\ttitle\tbpm", "{tsv}");
    assert!(lines[1].starts_with("1\tDemo Track 1\t"), "{tsv}");
    assert_eq!(lines.len(), 3, "a header and the tracks, no count: {tsv}");
    let (csv, _) = text(&["tracks", path(&a), "--format", "csv", "--columns", "name"]);
    assert_eq!(csv.lines().next(), Some("name"), "{csv}");

    let (table, _) = text(&["tracks", path(&a)]);
    assert!(table.starts_with("id  name"), "a header row: {table}");

    let (report, err) = text(&["--ascii", "doctor", path(&a), "--only", "duplicates,drift"]);
    assert!(report.contains("v no duplicates") && !report.contains('✓'), "{report}");
    assert!(!err.contains("no duplicates"), "{err}");

    let xml = env.root.join("out.xml");
    let (loud, _) = text(&["library", "export", path(&a), "--format", "rekordbox", "-o", path(&xml)]);
    assert!(loud.contains("In rekordbox, pick the file"), "{loud}");
    let (quiet, _) =
        text(&["--quiet", "library", "export", path(&a), "--format", "rekordbox", "-o", path(&xml), "--replace"]);
    assert!(quiet.contains("wrote") && quiet.contains("In rekordbox, pick the file"), "{quiet}");
}

/// Every command that writes prints one JSON envelope, `{schema, plan, report, applied, outcome}`;
/// checks print their report with `outcome`, errors `{schema, error: {kind, message}, outcome}`.
#[test]
fn json_shapes() {
    let env = Env::new();
    let a = demo_drive(&env.root, "A");
    let b = env.root.join("B");
    std::fs::create_dir(&b).unwrap();
    let keys = |v: &Value| {
        let mut k: Vec<String> =
            v.as_object().unwrap_or_else(|| panic!("not an object: {v}")).keys().cloned().collect();
        k.sort();
        k
    };
    let envelope = ["applied", "outcome", "plan", "report", "schema"];

    // Planned: not applied, then applied.
    let v = env.json(&["sync", path(&a), path(&b)]);
    assert_eq!(keys(&v), envelope, "{v}");
    assert_eq!((&v["schema"], &v["applied"], &v["report"]), (&2.into(), &false.into(), &Value::Null), "{v}");
    let v = env.json(&["--yes", "sync", path(&a), path(&b)]);
    assert_eq!(keys(&v), envelope, "{v}");
    assert!(v["report"]["report"]["copied"].as_u64().unwrap() > 0, "{v}");
    let c = env.root.join("C");
    std::fs::create_dir(&c).unwrap();
    let v = env.json(&["--yes", "sync", path(&a), path(&b), path(&c)]);
    assert_eq!(keys(&v), envelope, "{v}");
    assert!(v["report"].is_array() && v["plan"]["targets"].is_array(), "{v}");

    // Made in one step: a plan of one line, asked about like every write.
    env.json(&["--yes", "drive", "adopt", path(&a), "--name", "Main"]);
    env.json(&["pull", "Main"]);
    let v = env.json(&["drive", "role", "Main", "backup"]);
    assert_eq!(keys(&v), envelope, "{v}");
    assert_eq!((&v["report"], &v["outcome"]), (&Value::Null, &"not_confirmed".into()), "{v}");
    assert_eq!(env.json(&["drive", "log", "Main"])["role"], Value::Null, "not set without --yes");
    let v = env.json(&["--yes", "drive", "role", "Main", "backup"]);
    let id = env.json(&["drive", "log", "Main"])["id"].as_str().unwrap().to_string();
    assert_eq!(v["plan"]["summary"], serde_json::json!([format!("make Main ({id}) a backup drive")]), "{v}");
    assert_eq!((&v["report"]["role"], &v["outcome"]), (&"backup".into(), &"applied".into()));

    // Several drives, one document.
    env.json(&["--yes", "smart", "add", "Smart/All", "--filter", "bpm:>=0"]);
    let out = env.locallibrary().args(["--json", "--yes", "smart", "apply", path(&a), path(&b)]).output().unwrap();
    let v: Value = serde_json::from_slice(&out.stdout).expect("one JSON document");
    assert_eq!(keys(&v), envelope, "{v}");
    assert_eq!((v["plan"].as_array().unwrap().len(), v["report"].as_array().unwrap().len()), (2, 2), "{v}");

    // A check: its report and the outcome.
    let v = env.json(&["drive", "verify", path(&a)]);
    assert!(v.get("plan").is_none() && v["outcome"].is_string() && v["schema"] == 2, "{v}");

    // Reads: an object always, with the schema.
    let v = env.json(&["status"]);
    assert_eq!(keys(&v), ["duplicates", "exports", "mounted", "offline", "schema"], "{v}");

    // Errors.
    let v = env.json(&["drive", "info", "/definitely/not/here"]);
    assert_eq!(keys(&v), ["error", "outcome", "schema"], "{v}");
    assert_eq!((&v["error"]["kind"], &v["outcome"]), (&"not_found".into(), &"error".into()), "{v}");
}

/// The shell asks locallibrary what to complete: mounted drives, their playlists, My Tags and
/// history lists; `completions` prints the script and `man` the pages.
#[test]
fn completions_and_man_pages() {
    let env = Env::new();
    let volumes = env.root.join("volumes");
    let a = demo_drive(&volumes, "A");
    let complete = |words: &[&str]| {
        let out = env
            .locallibrary()
            .env("COMPLETE", "fish")
            .env("LOCALLIBRARY_VOLUMES", &volumes)
            .arg("--")
            .args(words)
            .output()
            .unwrap();
        String::from_utf8(out.stdout).unwrap()
    };
    let drives = complete(&["locallibrary", "sync", ""]);
    assert!(drives.lines().any(|l| l.starts_with("A\t")), "{drives}");
    env.json(&["--yes", "playlist", "new", path(&a), "Sets/Friday", "--track", "1"]);
    let playlists = complete(&["locallibrary", "playlist", "add", "A", ""]);
    assert!(playlists.lines().any(|l| l.starts_with("Sets/Friday\t")), "{playlists}");
    let commands = complete(&["locallibrary", "dri"]);
    let names: Vec<&str> = commands.lines().filter_map(|l| l.split('\t').next()).collect();
    assert!(names.contains(&"drive") && !names.contains(&"drives"), "old names stay hidden: {commands}");

    let out = env.locallibrary().args(["completions", "zsh"]).output().unwrap();
    assert!(String::from_utf8_lossy(&out.stdout).contains("#compdef locallibrary"));
    let out = env.locallibrary().args(["completions", "zsh", "--static"]).output().unwrap();
    assert!(String::from_utf8_lossy(&out.stdout).contains("_locallibrary"));
    let out = env.locallibrary().arg("man").output().unwrap();
    assert!(String::from_utf8_lossy(&out.stdout).contains(".TH locallibrary 1"));
    // Under --json, as every command: JSON, with the script or the page in it.
    let script = env.json(&["completions", "zsh"]);
    assert_eq!((&script["shell"], &script["static"]), (&Value::from("zsh"), &Value::from(false)));
    assert!(script["script"].as_str().unwrap().contains("#compdef locallibrary"), "{script}");
    assert!(env.json(&["man"])["page"].as_str().unwrap().contains(".TH locallibrary 1"));
    let dir = env.root.join("man");
    let out = env.locallibrary().args(["man", "-o", path(&dir)]).output().unwrap();
    assert!(out.status.success() && dir.join("locallibrary-drive-ls.1").is_file());
    assert_eq!(env.json(&["man", "-o", path(&dir)])["report"]["written"], path(&dir));
    assert!(!dir.join("locallibrary-help.1").exists() && !dir.join("locallibrary-drives.1").exists());
}

/// Regression: changes made in one step (rules, roles, settings, the registry) were made under
/// `--json` without `--yes`, which their help says they need; and `drive forget` didn't take a
/// mount path.
#[test]
fn one_step_changes_ask_first() {
    let env = Env::new();
    let a = demo_drive(&env.root, "A");
    let run = |args: &[&str]| {
        let out = env.locallibrary().arg("--json").args(args).output().unwrap();
        (out.status.code(), serde_json::from_slice::<Value>(&out.stdout).unwrap_or(Value::Null))
    };
    env.json(&["pull", path(&a), "--export", "Main", "--new-export"]);
    env.json(&["--yes", "smart", "add", "Smart/Slow", "--filter", "bpm:<100"]);
    for args in [
        &["smart", "add", "Smart/Fast", "--filter", "bpm:>=0"][..],
        &["smart", "add", "Smart/Slow", "--filter", "bpm:<90"],
        &["smart", "rm", "Smart/Slow"],
        &["settings", "set", "quantize=off"],
        &["drive", "role", path(&a), "archive"],
        &["drive", "retire", path(&a)],
        &["drive", "forget", path(&a)],
        &["drive", "rename", path(&a), "Club"],
        &["export", "rename", "Main", "Home"],
    ] {
        let (code, v) = run(args);
        assert_eq!((code, &v["outcome"]), (Some(3), &"not_confirmed".into()), "{args:?}: {v}");
        assert!(v["plan"]["summary"][0].is_string(), "{args:?}: {v}");
    }
    let rules = env.json(&["smart", "list"]);
    assert_eq!(rules["playlists"].as_array().map(Vec::len), Some(1), "{rules}");
    assert_eq!(rules["playlists"][0]["filter"], "bpm:<100");
    assert_eq!(env.json(&["drive", "log", path(&a)])["role"], Value::Null);
    assert!(env.json(&["export", "ls"]).to_string().contains("\"Main\""));
    let (code, v) = run(&["--yes", "drive", "forget", path(&a)]);
    assert_eq!((code, &v["report"]["name"]), (Some(0), &"A".into()), "{v}");
}

/// Reads with no vault make none, and nor do plans that aren't applied: a read answers as if the
/// vault were empty (mounted drives are still there), or that there's no vault when it's about
/// the vault itself. Writes still make one.
#[test]
fn commands_that_only_read_make_no_vault() {
    let env = Env::new();
    let (a, b) = (demo_drive(&env.root, "A"), demo_drive(&env.root, "B"));
    let vault = env.root.join("vault");
    env.json(&["--yes", "playlist", "new", path(&a), "Friday", "--track", "1"]);
    let _ = std::fs::remove_dir_all(&vault);
    let mut made = Vec::new();
    let mut run = |args: &[&str]| {
        let out = env.locallibrary().arg("--json").args(args).output().unwrap();
        if vault.exists() {
            made.push(args.join(" "));
            std::fs::remove_dir_all(&vault).unwrap();
        }
        (out.status.code(), serde_json::from_slice::<Value>(&out.stdout).unwrap_or(Value::Null))
    };
    let empty = serde_json::json!({ "schema": 2, "result": [] });
    for (args, want) in [
        (&["status"][..], None),
        (&["vault", "copies"], Some(&empty)),
        (&["settings", "show", path(&a)], None),
        (&["drive", "ls", "--known"], Some(&empty)),
        (&["drive", "groups"], Some(&empty)),
        (&["drive", "recognise", path(&a)], None),
        (&["drive", "space", path(&a)], None),
        (&["export", "ls"], Some(&empty)),
        (&["export"], Some(&empty)),
        (&["sets", "suggest"], None),
    ] {
        let (code, v) = run(args);
        assert_eq!(code, Some(0), "{args:?}: {v}");
        if let Some(want) = want {
            assert_eq!(&v, want, "{args:?}");
        }
    }
    let (code, v) = run(&["status"]);
    assert_eq!((code, &v["mounted"][0]["export"]), (Some(0), &Value::Null), "{v}");
    let (code, v) = run(&["settings"]);
    assert_eq!((code, &v["base"]), (Some(0), &serde_json::json!({})), "{v}");
    let (code, v) = run(&["smart"]);
    assert_eq!((code, &v["playlists"]), (Some(0), &serde_json::json!([])), "{v}");
    for args in [
        &["vault"][..],
        &["vault", "info"],
        &["vault", "verify"],
        &["export", "log"],
        &["drive", "log", path(&a)],
        &["sets", "show", "Friday"],
        &["sets", "export", "Friday"],
    ] {
        let (code, v) = run(args);
        assert_ne!(code, Some(0), "{args:?}: {v}");
        assert_eq!(v["error"]["kind"], "not_found", "{args:?}: {v}");
    }
    // Not applied without --yes, so nothing to make one for.
    for args in [
        &["drive", "rename", path(&a), "Club"][..],
        &["drive", "adopt", path(&a), "--name", "Main"],
        &["pack", path(&a), path(&b), "--playlist", "Friday"],
        &["export", "Main"],
        &["drive", "reidentify", path(&a), "--dry-run"],
        &["settings", "set", "quantize=off"],
        &["settings", "unset", "quantize"],
        &["export", "rename", "Main", "Home"],
        &["smart", "add", "Smart/Slow", "--filter", "bpm:<100"],
    ] {
        run(args);
    }
    assert!(made.is_empty(), "these made a vault: {made:#?}");
    env.json(&["--yes", "settings", "set", "quantize=off"]);
    let meta = vault.join("vault.json");
    assert!(meta.is_file(), "a write makes the vault");

    // A vault that's there but can't be read is an error, never taken for none.
    let mut json: Value = serde_json::from_slice(&std::fs::read(&meta).unwrap()).unwrap();
    json["format"] = 999.into();
    std::fs::write(&meta, json.to_string()).unwrap();
    for args in [&["status"][..], &["export", "ls"], &["settings"], &["drive", "space", path(&a)]] {
        let out = env.locallibrary().arg("--json").args(args).output().unwrap();
        let v: Value = serde_json::from_slice(&out.stdout).unwrap();
        assert!(!out.status.success(), "{args:?}: {v}");
        assert!(v["error"]["message"].as_str().is_some_and(|m| m.contains("newer")), "{args:?}: {v}");
    }
}

/// Regression: `drive reidentify` gave any drive a new identity at once, with no plan, no
/// question and nothing to show it was a copy, and its role was dropped without a word.
#[test]
fn reidentify_is_planned_and_needs_a_copy() {
    let env = Env::new();
    let volumes = env.root.join("volumes");
    let a = demo_drive(&volumes, "A");
    let run = |args: &[&str]| {
        let out = env.locallibrary().env("LOCALLIBRARY_VOLUMES", &volumes).arg("--json").args(args).output().unwrap();
        (out.status.code(), serde_json::from_slice::<Value>(&out.stdout).unwrap_or(Value::Null))
    };
    run(&["--yes", "drive", "adopt", path(&a), "--name", "Main"]);
    run(&["pull", path(&a), "--export", "Main", "--new-export"]);
    run(&["--yes", "drive", "role", path(&a), "backup"]);
    let (code, v) = run(&["--yes", "drive", "reidentify", path(&a)]);
    assert_eq!((code, &v["error"]["kind"]), (Some(1), &"conflict".into()), "not a copy: {v}");

    let copy = volumes.join("Copy");
    copy_dir(&a, &copy);
    let (code, v) = run(&["drive", "reidentify", path(&copy)]);
    assert_eq!((code, &v["outcome"]), (Some(3), &"not_confirmed".into()), "{v}");
    assert!(v["plan"]["warnings"][0].as_str().is_some_and(|w| w.contains("backup")), "{v}");
    let (code, v) = run(&["--yes", "drive", "reidentify", path(&copy)]);
    assert_eq!((code, &v["report"]["name"]), (Some(0), &"Main (copy)".into()), "{v}");
    assert_ne!(v["report"]["id"], run(&["drive", "info", path(&a)]).1["id"]);

    // The copy of an archive drive is written to with --overwrite-archive only.
    run(&["--yes", "drive", "role", path(&a), "archive"]);
    let another = volumes.join("Another");
    copy_dir(&a, &another);
    let (_, v) = run(&["--yes", "drive", "reidentify", path(&another)]);
    assert_eq!(v["error"]["reason"], "archive", "{v}");
    let (code, _) = run(&["--yes", "--overwrite-archive", "drive", "reidentify", path(&another)]);
    assert_eq!(code, Some(0));
}

/// Regression: `smart apply` and `settings apply` with no drives took every mounted drive, so one
/// archive drive among them made the whole command fail.
#[test]
fn unnamed_applies_leave_archive_drives_out() {
    let env = Env::new();
    let volumes = env.root.join("volumes");
    let (a, b) = (demo_drive(&volumes, "A"), demo_drive(&volumes, "B"));
    let run = |args: &[&str]| {
        let out = env.locallibrary().env("LOCALLIBRARY_VOLUMES", &volumes).arg("--json").args(args).output().unwrap();
        let v = serde_json::from_slice::<Value>(&out.stdout).unwrap_or(Value::Null);
        (out.status.code(), v, String::from_utf8_lossy(&out.stderr).into_owned())
    };
    run(&["pull", path(&a), "--export", "Main", "--new-export"]);
    run(&["pull", path(&b), "--export", "Main"]);
    run(&["--yes", "drive", "role", path(&b), "archive"]);
    run(&["--yes", "smart", "add", "Smart/All", "--filter", "bpm:>=0"]);
    let (code, v, err) = run(&["smart", "apply", "--dry-run"]);
    assert_eq!(code, Some(0), "{v} {err}");
    let drives: Vec<&str> = v["plan"].as_array().unwrap().iter().filter_map(|p| p["drive"].as_str()).collect();
    assert_eq!(drives, ["A"], "{v}");
    assert!(err.contains("left out B"), "{err}");
    run(&["--yes", "settings", "set", "quantize=off"]);
    let (code, v, _) = run(&["settings", "apply", "--dry-run"]);
    assert_eq!(code, Some(0), "{v}");
    assert!(v["plan"]["warnings"][0].as_str().is_some_and(|w| w.starts_with("left out B")), "{v}");
}

/// Regression: clap's usage errors bypassed `--json`, and incomplete command lines exited 1
/// (`invalid`) rather than 2 (`usage`); replaying an empty journal and a dedupe with nothing to
/// replace failed rather than having nothing to do.
#[test]
fn incomplete_command_lines_are_usage_errors() {
    let env = Env::new();
    let a = demo_drive(&env.root, "A");
    let run = |args: &[&str]| {
        let out = env.locallibrary().arg("--json").args(args).output().unwrap();
        (out.status.code(), serde_json::from_slice::<Value>(&out.stdout).unwrap_or(Value::Null))
    };
    for args in [
        &["tracks", "--bogus"][..],
        &["track", "rm", path(&a)],
        &["track", "set", path(&a), "--rating", "5"],
        &["playlist", "remove", path(&a), "Set"],
        &["sync", path(&a)],
        &["sync", "--from", path(&a), path(&a), path(&a)],
        &["drive", "inf"],
    ] {
        let (code, v) = run(args);
        assert_eq!(
            (code, &v["error"]["kind"], &v["outcome"]),
            (Some(2), &"usage".into(), &"error".into()),
            "{args:?}: {v}"
        );
    }
    for args in [&["edits", "replay", path(&a)][..], &["track", "dedupe", path(&a), "--metadata"]] {
        let (code, v) = run(args);
        assert_eq!((code, &v["outcome"]), (Some(0), &"nothing_to_do".into()), "{args:?}: {v}");
    }
}

/// Regression: a drive given by name lost to a folder of that name in the working directory, so
/// `sync Main Backup`, run where a `Backup/` folder was, wrote the export there. A folder here is
/// given by its path: an export's name never meant the folder of that name (`drive info Home`
/// described ./home).
#[test]
fn a_drive_name_is_never_taken_for_a_folder_here() {
    let env = Env::new();
    let volumes = env.root.join("volumes");
    demo_drive(&volumes, "Backup");
    let here = env.root.join("here");
    for f in ["Backup", "Loose"] {
        std::fs::create_dir_all(here.join(f)).unwrap();
    }
    let run = |args: &[&str]| {
        let mut c = env.locallibrary();
        let out = c.env("LOCALLIBRARY_VOLUMES", &volumes).current_dir(&here).arg("--json").args(args).output().unwrap();
        (out.status.code(), serde_json::from_slice::<Value>(&out.stdout).unwrap_or(Value::Null))
    };
    let (code, v) = run(&["drive", "info", "Backup"]);
    assert_eq!((code, &v["error"]["kind"]), (Some(1), &"invalid".into()), "{v}");
    assert!(v["error"]["message"].as_str().is_some_and(|m| m.contains("./Backup")), "{v}");
    let root = |v: &Value| PathBuf::from(v["root"].as_str().unwrap_or_default()).canonicalize().ok();
    let (code, v) = run(&["drive", "info", "./Backup"]);
    assert_eq!((code, root(&v)), (Some(0), here.join("Backup").canonicalize().ok()), "{v}");
    let (code, v) = run(&["drive", "info", "Loose"]);
    assert_eq!((code, &v["error"]["kind"]), (Some(1), &"invalid".into()), "a folder no drive is named after: {v}");
    assert!(v["error"]["message"].as_str().is_some_and(|m| m.contains("give its path: ./Loose")), "{v}");
    let (code, v) = run(&["drive", "info", "./Loose"]);
    assert_eq!((code, root(&v)), (Some(0), here.join("Loose").canonicalize().ok()), "{v}");
}

/// Regression: `export log --json` keyed its object by export name, so an export named
/// `schema` was overwritten by the schema; `profile export` printed an object without it.
#[test]
fn every_json_object_keeps_its_schema() {
    let env = Env::new();
    let a = demo_drive(&env.root, "A");
    env.json(&["pull", path(&a), "--export", "schema", "--new-export"]);
    let v = env.json(&["export", "log", "schema"]);
    assert_eq!((v["schema"].as_u64(), v["exports"]["schema"].as_array().map(Vec::len)), (Some(2), Some(1)), "{v}");
    let v = env.json(&["profile", "export", path(&a)]);
    assert_eq!(v["schema"], 2, "{v}");
}

/// Regression: `diff --playlist` with a name neither side has reported no differences, and the
/// hidden `compare` lacked `diff --summary`'s `--all`.
#[test]
fn diff_refuses_a_playlist_neither_side_has() {
    let env = Env::new();
    let (a, b) = (demo_drive(&env.root, "A"), demo_drive(&env.root, "B"));
    let run = |args: &[&str]| {
        let out = env.locallibrary().arg("--json").args(args).output().unwrap();
        (out.status.code(), serde_json::from_slice::<Value>(&out.stdout).unwrap_or(Value::Null))
    };
    let (code, v) = run(&["diff", path(&a), path(&b), "--playlist", "nope/none"]);
    assert_eq!((code, &v["error"]["kind"]), (Some(1), &"not_found".into()), "{v}");
    let (code, v) = run(&["diff", path(&a), path(&b), "--all", "--summary"]);
    assert_eq!((code, &v["relation"]), (Some(0), &"identical".into()), "{v}");
}

/// Regression: SIGTERM (a GUI stopping the process) ended a command at once, wherever it was;
/// it stops at the next safe point, as Ctrl-C does.
#[cfg(unix)]
#[test]
fn sigterm_stops_at_a_safe_point() {
    use std::io::BufRead;
    let env = Env::new();
    let volumes = env.root.join("volumes");
    std::fs::create_dir_all(&volumes).unwrap();
    let mut child = env
        .locallibrary()
        .env("LOCALLIBRARY_VOLUMES", &volumes)
        .args(["watch", "--settle", "0"])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut line = String::new();
    std::io::BufReader::new(child.stdout.take().unwrap()).read_line(&mut line).unwrap();
    assert!(line.contains("Watching"), "{line}");
    let kill = Command::new("kill").args(["-TERM", &child.id().to_string()]).status().unwrap();
    assert!(kill.success());
    let status = child.wait().unwrap();
    assert_eq!(status.code(), Some(0), "stopped by the signal itself: {status:?}");
}

/// Regression: `pack` said which snapshot it saved the drive's state in, and which undo copy `undo`
/// puts back, only with `--json`.
#[test]
fn pack_says_what_it_saved_and_how_to_undo_it() {
    let env = Env::new();
    let (main, club) = (demo_drive(&env.root, "Main"), demo_drive(&env.root, "Club"));
    env.json(&["--yes", "playlist", "new", path(&main), "Friday", "--track", "1"]);
    env.json(&["pull", path(&club), "--export", "Club", "--new-export"]);
    add_history(&club, "HISTORY 001");
    let out =
        env.locallibrary().args(["--yes", "pack", path(&main), path(&club), "--playlist", "Friday"]).output().unwrap();
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    assert!(out.status.success(), "{text}");
    assert!(text.contains("saved snapshot "), "{text}");
    assert!(text.contains("undo with: locallibrary undo") && text.contains("(undo copy "), "{text}");
}

/// `drive verify` and `drive recordings` take the one mounted drive when given none, as `export`
/// does, and ask which with several.
#[test]
fn verify_and_recordings_default_to_the_mounted_drive() {
    let env = Env::new();
    demo_drive(&env.root, "A");
    assert_eq!(env.json(&["drive", "verify"])["drive"], "A");
    assert_eq!(env.json(&["drive", "recordings"])["result"], serde_json::json!([]));
    demo_drive(&env.root, "B");
    for (args, purpose) in [(["drive", "verify"], "verify"), (["drive", "recordings"], "take recordings from")] {
        let v = env.json(&args);
        let message = v["error"]["message"].as_str().unwrap();
        assert!(message.starts_with(&format!("say which drive to {purpose}")), "{v}");
    }
}
