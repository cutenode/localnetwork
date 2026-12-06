//! Plugins locallibrary doesn't ship: given for a run (`--dev-plugin`, `LOCALLIBRARY_DEV_PLUGINS`)
//! and tried with `plugin check`. Their program is the binary itself, which run with no arguments
//! serves the test plugin with the manifest `LOCALLIBRARY_TEST_SERVE` names.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};

use super::*;
use crate::support::Run;

/// The program a plugin is given with: the binary cargo built for the tests.
fn program() -> PathBuf {
    assert_cmd::cargo::cargo_bin("locallibrary")
}

/// `manifest`, written beside the drives as `name`.
fn written(env: &Env, name: &str, manifest: &str) -> PathBuf {
    let file = env.outside(name);
    std::fs::write(&file, manifest).unwrap();
    file
}

/// The plugin `manifest` describes, run as [`program`], as `--dev-plugin` and
/// `LOCALLIBRARY_DEV_PLUGINS` take it.
fn given(manifest: &Path) -> OsString {
    std::env::join_paths([manifest, &program()]).unwrap()
}

/// `args` run in `env`, the program serving the manifest in `served`.
fn run(env: &Env, served: &Path, args: &[&OsStr]) -> Run {
    let out = env.command().env("LOCALLIBRARY_TEST_SERVE", served).args(args).output().unwrap();
    Run {
        out: String::from_utf8(out.stdout).unwrap(),
        err: String::from_utf8(out.stderr).unwrap(),
        code: out.status.code().unwrap(),
    }
}

/// `args` run with the plugin `manifest` given for the run.
fn run_given(env: &Env, manifest: &Path, args: &[&str]) -> Run {
    let given = given(manifest);
    let all: Vec<&OsStr> =
        [OsStr::new("--dev-plugin"), given.as_os_str()].into_iter().chain(args.iter().map(OsStr::new)).collect();
    run(env, manifest, &all)
}

/// The ids `plugins` (a listing) has.
fn ids(listed: &Value) -> Vec<&str> {
    listed.as_array().unwrap().iter().map(|p| p["id"].as_str().unwrap()).collect()
}

/// A plugin given for the run is listed after those locallibrary ships, and its commands run, on
/// the command line and in the sidecar, from the flag or the environment; each run warns it's
/// there, with its capabilities. Without it, it's gone.
#[test]
fn a_plugin_given_for_the_run_answers_its_commands() {
    let env = Env::new();
    env.demo("USB");
    let manifest = written(&env, "plugin.json", &echo_plugin());
    let r = run_given(&env, &manifest, &["--json", "echo", "echo", "--params", r#"{"n": 1}"#]);
    assert_eq!(r.code, 0, "{}", r.err);
    assert_eq!(serde_json::from_str::<Value>(&r.out).unwrap()["n"], 1, "{}", r.out);
    let warning = "the echo plugin isn't one locallibrary ships: it runs as you, with these capabilities:";
    assert!(r.err.contains(warning), "{}", r.err);
    // Each with the reason its manifest gives.
    assert!(r.err.contains("  library:read (It reads a drive's tracks for its commands.)"), "{}", r.err);
    // Its accounts and net limits too.
    let asking = crate::manifests::edited(&echo_plugin(), |m| {
        let capabilities = m["capabilities"].as_array_mut().unwrap();
        capabilities.push(json!({ "capability": "net:www.googleapis.com", "reason": "It uploads." }));
        m["accounts"] = json!([{ "type": "google", "scopes": ["youtube-upload"], "reason": "It uploads sets." }]);
        m["net"] = json!([{ "host": "www.googleapis.com", "per_second": 2, "reason": "Google's limit." }]);
    });
    let asking = written(&env, "asking.json", &asking);
    let r = run_given(&env, &asking, &["status"]);
    assert!(r.err.contains("  google accounts: youtube-upload (It uploads sets.)"), "{}", r.err);
    assert!(r.err.contains("  at most 2 requests a second to www.googleapis.com (Google's limit.)"), "{}", r.err);

    let r = run_given(&env, &manifest, &["--json", "plugin", "list"]);
    assert_eq!(ids(&serde_json::from_str(&r.out).unwrap()), [&SHIPPED[..], &["echo"]].concat(), "{}", r.err);
    let mut sidecar = env.command();
    sidecar.env("LOCALLIBRARY_DEV_PLUGINS", given(&manifest)).env("LOCALLIBRARY_TEST_SERVE", &manifest);
    let mut rpc = Rpc::start(sidecar);
    assert_eq!(ids(&rpc.call(1, "plugins.list", Value::Null)["result"]), [&SHIPPED[..], &["echo"]].concat());
    let answer = rpc.call(2, "plugins.run", json!({ "plugin": "echo", "command": "echo", "params": { "n": 2 } }));
    assert_eq!(answer["result"], json!({ "n": 2 }), "{answer}");
    drop(rpc);

    assert!(env.fails(2, &["echo", "echo"]).contains("unrecognized subcommand 'echo'"));
}

/// A plugin given for the run is held to the rules of a plugin locallibrary ships: its command
/// may have a place of its own on the command line, and it may ask for deleting without an undo
/// copy (agreed to apart, so asking alone changes nothing, as the warning says).
#[test]
fn a_plugin_given_for_the_run_follows_the_same_rules() {
    let env = Env::new();
    let placed = crate::manifests::edited(&echo_plugin(), |m| {
        m["contributes"]["commands"][0]["cli"] = json!("say");
        let capabilities = m["capabilities"].as_array_mut().unwrap();
        capabilities.push(json!({ "capability": "library:delete-without-undo-copy", "reason": "Tests." }));
    });
    let file = written(&env, "placed.json", &placed);
    let r = run_given(&env, &file, &["--json", "say", "--params", r#"{"n": 3}"#]);
    assert_eq!(r.code, 0, "{}", r.err);
    assert_eq!(serde_json::from_str::<Value>(&r.out).unwrap()["n"], 3, "{}", r.out);
    let apart = "library:delete-without-undo-copy (Tests.), off until you agree to it on its own";
    assert!(r.err.contains(apart), "{}", r.err);
}

/// A plugin given for the run is held to a third party's rules, and can't have the id of one
/// locallibrary ships or clash with locallibrary: one that breaks any fails every command, saying
/// why, and so does a flag without a program or a manifest that can't be read.
#[test]
fn a_plugin_given_for_the_run_that_cant_run_fails_the_run() {
    let env = Env::new();
    let fails = |name: &str, manifest: &str| {
        let file = written(&env, name, manifest);
        let r = run_given(&env, &file, &["status"]);
        assert_eq!((r.code, r.out.as_str()), (1, ""), "{}", r.err);
        (file, r.err)
    };
    let unknown_flag = crate::manifests::edited(&echo_plugin(), |m| m["flag"] = json!("noSuchFlag"));
    let (_, err) = fails("flagged.json", &unknown_flag);
    assert!(err.contains("flag: \"noSuchFlag\" isn't a flag locallibrary knows"), "{err}");
    let (file, err) = fails("locallibrary-plugin.toml", "id = \"echo\"\n");
    let json = file.with_file_name("locallibrary-plugin.json");
    assert!(err.contains("is JSON") && err.contains(&json.display().to_string()), "{err}");
    let (file, err) = fails("sound.json", &echo_plugin().replace("\"id\": \"echo\"", "\"id\": \"sound\""));
    let why = "the sound plugin is one locallibrary ships: another can't take its id, or its settings and access to your accounts";
    assert!(err.contains(&format!("the plugin in {} can't run: {why}", file.display())), "{err}");
    let (_, err) = fails("events.json", &echo_plugin().replace("\"id\": \"echo\"", "\"id\": \"events\""));
    assert!(err.contains("the events plugin's id is the sidecar's events.* methods' too"), "{err}");

    let file = written(&env, "plugin.json", &echo_plugin());
    let r = run(&env, &file, &["--json".as_ref(), "--dev-plugin".as_ref(), file.as_os_str(), "status".as_ref()]);
    let error: Value = serde_json::from_str(&r.out).unwrap();
    assert_eq!((r.code, &error["error"]["kind"]), (1, &json!("invalid")), "{error}");
    let separator = if cfg!(windows) { ';' } else { ':' };
    let why = format!("give each plugin's manifest and the program to run it with, as MANIFEST{separator}PROGRAM");
    assert!(error["error"]["message"].as_str().unwrap().ends_with(&why), "{error}");
    let missing = env.outside("missing.json");
    let r = run_given(&env, &missing, &["status"]);
    assert_eq!(r.code, 1, "{}", r.err);
    assert!(r.err.contains(&missing.display().to_string()), "{}", r.err);
}

/// `plugin check` passes a plugin that would run, listing the features it and locallibrary both
/// have, and lists what's wrong with one that wouldn't, with exit status 4: a manifest breaking a
/// third party's rules, the id of a plugin locallibrary ships, a program describing itself otherwise
/// than its manifest, or one that can't be started.
#[test]
fn plugin_check_says_whether_a_plugin_would_run() {
    let env = Env::new();
    let manifest = written(&env, "plugin.json", &echo_plugin());
    let check = |manifest: &Path, served: &Path, json: bool| {
        let mut args: Vec<&OsStr> = vec!["plugin".as_ref(), "check".as_ref(), manifest.as_os_str()];
        let program = program();
        args.extend(["--".as_ref(), program.as_os_str()]);
        if json {
            args.insert(0, "--json".as_ref());
        }
        run(&env, served, &args)
    };
    let r = check(&manifest, &manifest, false);
    assert_eq!(r.code, 0, "{}", r.err);
    assert!(r.out.contains("the echo plugin 0.1.0 would run"), "{}", r.out);
    assert!(r.out.contains("It plans a playlist, which you confirm."), "{}", r.out);
    let r = check(&manifest, &manifest, true);
    let checked: Value = serde_json::from_str(&r.out).unwrap();
    assert_eq!((r.code, &checked["problems"], &checked["outcome"]), (0, &json!([]), &json!("applied")), "{checked}");
    assert!(checked["features"].as_array().unwrap().contains(&json!("commands")), "{checked}");
    // Each capability with what it lets the plugin do and the reason its manifest gives.
    let first = json!({
        "capability": "library:read",
        "means": "read your libraries' tracks and playlists",
        "reason": "It reads a drive's tracks for its commands.",
        "agreed_apart": false,
    });
    assert_eq!(checked["capabilities"][0], first, "{checked}");

    let problems = |manifest: &Path, served: &Path| {
        let r = check(manifest, served, true);
        let checked: Value = serde_json::from_str(&r.out).unwrap();
        assert_eq!((r.code, &checked["outcome"]), (4, &json!("problems")), "{checked}");
        checked["problems"].clone()
    };
    let retitled = written(&env, "retitled.json", &echo_plugin().replace("Answer the params", "Say it back"));
    let otherwise = "the Echo plugin failed: it describes itself otherwise than the manifest locallibrary has for it";
    assert_eq!(problems(&manifest, &retitled), json!([otherwise]));
    let blank = crate::manifests::edited(&echo_plugin(), |m| m["capabilities"][0]["reason"] = json!(" "));
    let blank = written(&env, "blank.json", &blank);
    assert_eq!(problems(&blank, &blank), json!(["the echo plugin's manifest: capabilities[0].reason: is empty"]));
    let sound = written(&env, "sound.json", &echo_plugin().replace("\"id\": \"echo\"", "\"id\": \"sound\""));
    let why = "the sound plugin is one locallibrary ships: another can't take its id, or its settings and access to your accounts";
    assert_eq!(problems(&sound, &sound), json!([why]));

    let r = env.run(&["plugin", "check", path(&manifest), "--", path(&env.outside("no-such-program"))]);
    assert_eq!(r.code, 4, "{}", r.err);
    assert!(r.out.contains("the Echo plugin failed: it couldn't be started: "), "{}", r.out);
}

/// `plugin check` tries the program whatever Local Network's flags say: a plugin naming a `flag`
/// that's off, as every flag is with no store to ask with, still passes.
#[test]
fn plugin_check_runs_a_plugin_whatever_its_flags_say() {
    let env = Env::new();
    let flagged = crate::manifests::edited(&echo_plugin(), |m| m["flag"] = json!("youtubeDestination"));
    let manifest = written(&env, "flagged.json", &flagged);
    let program = program();
    let args: [&OsStr; 5] =
        ["plugin".as_ref(), "check".as_ref(), manifest.as_os_str(), "--".as_ref(), program.as_os_str()];
    let r = run(&env, &manifest, &args);
    assert_eq!(r.code, 0, "{}{}", r.out, r.err);
    assert!(r.out.contains("the echo plugin 0.1.0 would run"), "{}", r.out);
}

/// `plugin check` lists the accounts a plugin asks for and the limits it keeps to each server,
/// each with the reason its manifest gives, as it lists its capabilities.
#[test]
fn plugin_check_says_why_it_asks_for_accounts_and_limits() {
    let env = Env::new();
    let asking = crate::manifests::edited(&echo_plugin(), |m| {
        let capabilities = m["capabilities"].as_array_mut().unwrap();
        capabilities.push(json!({ "capability": "net:api.example.com", "reason": "It talks to Example." }));
        capabilities.push(json!({ "capability": "net:www.googleapis.com", "reason": "It uploads there." }));
        m["accounts"] = json!([{ "type": "google", "scopes": ["youtube-upload"], "reason": "It uploads." }]);
        m["net"] = json!([
            { "host": "api.example.com", "per_second": 0.5, "reason": "Example's rule." },
            { "host": "www.googleapis.com", "per_second": 1.0 / 3600.0, "reason": "Google's rule." },
        ]);
    });
    let manifest = written(&env, "asking.json", &asking);
    let program = program();
    let args: [&OsStr; 5] =
        ["plugin".as_ref(), "check".as_ref(), manifest.as_os_str(), "--".as_ref(), program.as_os_str()];
    let r = run(&env, &manifest, &args);
    assert_eq!(r.code, 0, "{}{}", r.out, r.err);
    assert!(r.out.contains("asks for google accounts (youtube-upload)  It uploads."), "{}", r.out);
    assert!(r.out.contains("limits itself to 30 requests a minute to api.example.com  Example's rule."), "{}", r.out);
    assert!(r.out.contains("limits itself to 1 request an hour to www.googleapis.com  Google's rule."), "{}", r.out);
}

/// `plugin check` warns of the keys a manifest has that locallibrary doesn't know, in its text and
/// its JSON: they're left out and the plugin still runs (a newer locallibrary's may be among
/// them), but a typo shows.
#[test]
fn plugin_check_warns_of_keys_it_doesnt_know() {
    let env = Env::new();
    let typos = crate::manifests::edited(&echo_plugin(), |m| {
        m["capability"] = json!([]);
        m["contributes"]["commands"][0]["longrunning"] = json!(true);
    });
    let manifest = written(&env, "typos.json", &typos);
    let program = program();
    let mut args: Vec<&OsStr> =
        vec!["plugin".as_ref(), "check".as_ref(), manifest.as_os_str(), "--".as_ref(), program.as_os_str()];
    let r = run(&env, &manifest, &args);
    assert_eq!(r.code, 0, "{}{}", r.out, r.err);
    assert!(r.out.contains("the echo plugin 0.1.0 would run"), "{}", r.out);
    for key in ["capability", "contributes.commands[0].longrunning"] {
        assert!(r.out.contains(&format!("{key} isn't a key locallibrary knows, so it's left out")), "{}", r.out);
    }
    args.insert(0, "--json".as_ref());
    let r = run(&env, &manifest, &args);
    let checked: Value = serde_json::from_str(&r.out).unwrap();
    assert_eq!((r.code, &checked["problems"], &checked["outcome"]), (0, &json!([]), &json!("applied")), "{checked}");
    let mut unknown: Vec<&str> =
        checked["unknown_keys"].as_array().unwrap().iter().map(|k| k.as_str().unwrap()).collect();
    unknown.sort();
    assert_eq!(unknown, ["capability", "contributes.commands[0].longrunning"], "{checked}");
}

/// A plugin that reaches the network may upload any file in a folder chosen in its `directory`
/// settings: `plugin list` says so in its text and its JSON, and so does
/// choosing the folder. A plugin that can't reach the network says nothing of it.
#[test]
fn a_folder_a_plugin_may_upload_from_is_said_where_its_chosen() {
    let env = Env::new();
    let with = |net: bool| {
        crate::manifests::edited(&echo_plugin(), |m| {
            if net {
                let capabilities = m["capabilities"].as_array_mut().unwrap();
                capabilities.push(json!({ "capability": "net:api.example.com", "reason": "It talks to Example." }));
            }
            let settings = m["contributes"]["settings"].as_array_mut().unwrap();
            settings.push(json!({ "key": "folder", "title": "Where to keep it", "type": "directory" }));
        })
    };
    let said = "may upload any file in the folder you choose for folder";
    let uploads = written(&env, "uploads.json", &with(true));
    let r = run_given(&env, &uploads, &["plugin", "list"]);
    assert!(r.out.contains(said), "{}", r.out);
    let r = run_given(&env, &uploads, &["--json", "plugin", "list"]);
    let listed: Value = serde_json::from_str(&r.out).unwrap();
    let echo = listed.as_array().unwrap().iter().find(|p| p["id"] == "echo").unwrap();
    assert_eq!(echo["uploads_from"], json!(["folder"]), "{echo}");
    let folder = env.outside("kept");
    std::fs::create_dir_all(&folder).unwrap();
    let folder = folder.display().to_string();
    let r = run_given(&env, &uploads, &["plugin", "settings", "echo", "folder", &folder]);
    assert!(format!("{}{}", r.out, r.err).contains("it may upload any file in that folder"), "{}{}", r.out, r.err);

    let offline = written(&env, "offline.json", &with(false));
    let r = run_given(&env, &offline, &["plugin", "list"]);
    assert!(!r.out.contains("may upload"), "{}", r.out);
    let r = run_given(&env, &offline, &["plugin", "settings", "echo", "folder", &folder]);
    assert!(!format!("{}{}", r.out, r.err).contains("may upload"), "{}{}", r.out, r.err);
}
