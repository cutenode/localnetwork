//! Plugins locallibrary doesn't ship: given for a run (`--dev-plugin`, `LOCALLIBRARY_DEV_PLUGINS`)
//! and tried with `plugin try`. Their program is the binary itself, which run with no arguments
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
    run_in(env, served, &std::env::current_dir().unwrap(), args)
}

/// [`run`], in the folder `dir`.
fn run_in(env: &Env, served: &Path, dir: &Path, args: &[&OsStr]) -> Run {
    let out = env.command().current_dir(dir).env("LOCALLIBRARY_TEST_SERVE", served).args(args).output().unwrap();
    Run {
        out: String::from_utf8(out.stdout).unwrap(),
        err: String::from_utf8(out.stderr).unwrap(),
        code: out.status.code().unwrap(),
    }
}

/// The manifest in `dir`, from the repository's root: its `locallibrary-plugin` file.
fn manifest_in(dir: &str) -> PathBuf {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..").join(dir);
    let found = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().path());
    found.into_iter().find(|p| p.file_stem().is_some_and(|s| s == "locallibrary-plugin")).expect("a manifest")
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
    assert_eq!(
        ids(&serde_json::from_str::<Value>(&r.out).unwrap()["result"]),
        [&SHIPPED[..], &["echo"]].concat(),
        "{}",
        r.err
    );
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
/// why, and so does a flag without a program for a plugin that runs one, or a manifest that can't
/// be read.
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
    assert_eq!((r.code, &error["error"]["kind"]), (2, &json!("usage")), "{error}");
    let separator = if cfg!(windows) { ';' } else { ':' };
    let why = format!(
        "the echo plugin in {} runs a program: give it after the manifest, as MANIFEST{separator}PROGRAM",
        file.display()
    );
    assert_eq!(error["error"]["message"], json!(why), "{error}");
    let missing = env.outside("missing.json");
    let r = run_given(&env, &missing, &["status"]);
    assert_eq!(r.code, 1, "{}", r.err);
    assert!(r.err.contains(&missing.display().to_string()), "{}", r.err);
}

/// `plugin try` passes a plugin that would run, listing the features it and locallibrary both
/// have, and lists what's wrong with one that wouldn't, with exit status 4: a manifest breaking a
/// third party's rules, the id of a plugin locallibrary ships, a program describing itself otherwise
/// than its manifest, or one that can't be started.
#[test]
fn plugin_check_says_whether_a_plugin_would_run() {
    let env = Env::new();
    let manifest = written(&env, "plugin.json", &echo_plugin());
    let check = |manifest: &Path, served: &Path, json: bool| {
        let mut args: Vec<&OsStr> = vec!["plugin".as_ref(), "try".as_ref(), manifest.as_os_str()];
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
    assert_eq!(
        (r.code, &checked["problems"], &checked["outcome"]),
        (0, &json!([]), &json!("nothing_to_do")),
        "{checked}"
    );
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
    let otherwise = "the Echo plugin failed: it describes itself otherwise than its manifest at \
                     contributes.commands[0].title (\"Say it back\" in the program, \"Answer the params\" in the \
                     manifest): rebuild it after editing the manifest";
    assert_eq!(problems(&manifest, &retitled), json!([otherwise]));
    let blank = crate::manifests::edited(&echo_plugin(), |m| m["capabilities"][0]["reason"] = json!(" "));
    let blank = written(&env, "blank.json", &blank);
    assert_eq!(problems(&blank, &blank), json!(["the echo plugin's manifest: capabilities[0].reason: is empty"]));
    let sound = written(&env, "sound.json", &echo_plugin().replace("\"id\": \"echo\"", "\"id\": \"sound\""));
    let why = "the sound plugin is one locallibrary ships: another can't take its id, or its settings and access to your accounts";
    assert_eq!(problems(&sound, &sound), json!([why]));

    let nowhere = env.outside("no-such-program");
    let r = env.run(&["plugin", "try", path(&manifest), "--", path(&nowhere)]);
    assert_eq!(r.code, 4, "{}", r.err);
    let why = format!("the Echo plugin failed: it couldn't be started: {}: ", nowhere.display());
    assert!(r.out.contains(&why), "{}", r.out);
    // A name alone is looked up on PATH.
    let r = env.run(&["plugin", "try", path(&manifest), "no-such-program"]);
    assert!(r.out.contains("it couldn't be started: no-such-program: "), "{}", r.out);
}

/// A program given by a relative path runs from the folder locallibrary was run in, though a
/// plugin runs in its own work folder, given with --dev-plugin, or to `plugin try` the same way
/// or after `--`. Regression: the docs' own `MANIFEST:target/debug/my-plugin` never started.
#[test]
fn a_relative_program_is_found_from_where_locallibrary_runs() {
    let env = Env::new();
    env.demo("USB");
    let manifest = written(&env, "plugin", &echo_plugin());
    let program = program();
    let (dir, relative) = (program.parent().unwrap(), Path::new(".").join(program.file_name().unwrap()));
    let given = std::env::join_paths([manifest.as_path(), &relative]).unwrap();
    let args: [&OsStr; 7] = [
        "--json".as_ref(),
        "--dev-plugin".as_ref(),
        &given,
        "echo".as_ref(),
        "echo".as_ref(),
        "--params".as_ref(),
        r#"{"n": 1}"#.as_ref(),
    ];
    let r = run_in(&env, &manifest, dir, &args);
    assert_eq!(r.code, 0, "{}", r.err);
    assert_eq!(serde_json::from_str::<Value>(&r.out).unwrap()["n"], 1, "{}", r.out);
    for args in [
        &["plugin", "try", path(&manifest), path(&relative)][..],
        &["plugin", "try", path(&manifest), "--", path(&relative)],
    ] {
        let args: Vec<&OsStr> = args.iter().map(OsStr::new).collect();
        let r = run_in(&env, &manifest, dir, &args);
        assert_eq!(r.code, 0, "{args:?}\n{}{}", r.out, r.err);
        assert!(r.out.contains("the echo plugin 0.1.0 would run"), "{}", r.out);
    }
}

/// The SDK's echo example, as it's written, would run: a format locallibrary adds can't take one
/// of its names unnoticed again. Regression: `export --format`'s m3u alias took its "m3u".
#[test]
fn the_sdks_echo_example_would_run() {
    let env = Env::new();
    let example = manifest_in("crates/loclib-plugin/examples/echo");
    let program = program();
    let r = run(&env, &example, &["plugin".as_ref(), "try".as_ref(), example.as_os_str(), program.as_os_str()]);
    assert_eq!(r.code, 0, "{}{}", r.out, r.err);
    assert!(r.out.contains("the echo plugin 0.1.0 would run"), "{}", r.out);
}

/// An account plugin is its manifest alone: tried, or given for the run, with no program. One that
/// runs a program can't be tried without it, a usage mistake.
#[test]
fn an_account_plugin_needs_no_program() {
    let env = Env::new();
    let account = std::fs::read_to_string(manifest_in("plugins/accounts/archive-account")).unwrap();
    let account = account.replace("\"archive-account\"", "\"my-account\"").replace("\"archive\"", "\"mine\"");
    let account = written(&env, "account", &account);
    let r = env.run(&["plugin", "try", path(&account)]);
    assert_eq!(r.code, 0, "{}{}", r.out, r.err);
    assert!(r.out.contains("the my-account plugin 0.1.0 would run"), "{}", r.out);
    // Alone, and followed by the next plugin's manifest and program.
    let echo = written(&env, "plugin", &echo_plugin());
    let both = std::env::join_paths([account.as_path(), &echo, &program()]).unwrap();
    for (given, listed) in [(account.as_os_str(), &["my-account"][..]), (&both, &["my-account", "echo"])] {
        let r =
            run(&env, &echo, &["--json".as_ref(), "--dev-plugin".as_ref(), given, "plugin".as_ref(), "list".as_ref()]);
        assert_eq!(r.code, 0, "{}", r.err);
        let ids = ids(&serde_json::from_str::<Value>(&r.out).unwrap()["result"])
            .into_iter()
            .map(String::from)
            .collect::<Vec<_>>();
        assert!(listed.iter().all(|id| ids.iter().any(|i| i == id)), "{}", r.out);
    }

    let err = env.fails(2, &["plugin", "try", path(&echo)]);
    let why = format!(
        "the echo plugin runs a program: give it after the manifest (locallibrary plugin try {} ./my-plugin)",
        echo.display()
    );
    assert!(err.contains(&why), "{err}");
}

/// `plugin try` lists every rule a manifest breaks in one run, then whether its id is one
/// locallibrary's plugins have, with exit status 4; a manifest that can't be parsed (its syntax,
/// or a capability there isn't) is a problem too (4), and one that can't be read an error (1).
#[test]
fn plugin_try_lists_every_problem() {
    let env = Env::new();
    let tried = |manifest: &Path| {
        let r = env.run(&["--json", "plugin", "try", path(manifest), "--", "cat"]);
        let checked: Value = serde_json::from_str(&r.out).unwrap();
        assert_eq!((r.code, &checked["outcome"]), (4, &json!("problems")), "{checked}");
        checked
    };
    // Its id, version and protocol, each the first of its value.
    let broken = echo_plugin()
        .replacen("\"echo\"", "\"soundcloud\"", 1)
        .replacen("\"0.1.0\"", "\"one\"", 1)
        .replacen("\"^0.3\"", "\"^9\"", 1);
    let checked = tried(&written(&env, "broken", &broken));
    let problems: Vec<&str> = checked["problems"].as_array().unwrap().iter().map(|p| p.as_str().unwrap()).collect();
    assert_eq!(problems.len(), 3, "{problems:?}");
    assert!(problems[0].starts_with("the soundcloud plugin's manifest: version: "), "{problems:?}");
    assert!(problems[1].starts_with("the soundcloud plugin's manifest: protocol: "), "{problems:?}");
    assert!(problems[2].starts_with("the soundcloud plugin is one locallibrary ships"), "{problems:?}");

    for (name, manifest) in [("unparsable", "{"), ("typo", &echo_plugin().replace("library:read", "library:nope"))] {
        let file = written(&env, name, manifest);
        let checked = tried(&file);
        assert_eq!(checked["id"], Value::Null, "{checked}");
        let problem = checked["problems"][0].as_str().unwrap();
        assert!(problem.starts_with(&format!("could not parse {}", file.display())), "{problem}");
    }
    let r = env.run(&["--json", "plugin", "try", path(&env.outside("missing")), "--", "cat"]);
    assert_eq!(r.code, 1, "{}", r.out);
}

/// What `plugin try` says of a program that isn't a plugin: one that sends the host's own
/// requests back, and one that stops, with how it stopped. `plugin check` is the same command.
#[cfg(unix)]
#[test]
fn plugin_try_says_what_a_program_did_wrong() {
    let env = Env::new();
    let manifest = written(&env, "plugin", &echo_plugin());
    let tried = |program: &[&str]| {
        let args = [&["--json", "plugin", "check", path(&manifest), "--"][..], program].concat();
        let r = env.run(&args);
        let checked: Value = serde_json::from_str(&r.out).unwrap();
        assert_eq!(r.code, 4, "{checked}");
        checked["problems"][0].as_str().unwrap().to_string()
    };
    let echoed = "the Echo plugin failed: it sent a hello request instead of answering one: it doesn't speak the plugin protocol";
    assert_eq!(tried(&["cat"]), echoed);
    assert_eq!(tried(&["sh", "-c", "exit 7"]), "the Echo plugin failed: it stopped unexpectedly (exit status 7)");
    let killed = tried(&["sh", "-c", "kill -9 $$"]);
    assert!(killed.starts_with("the Echo plugin failed: it stopped unexpectedly (signal: 9"), "{killed}");
    let help = env.run(&["plugin", "--help"]).out;
    // Listed as try alone: check is a hidden alias ("[alias: check]" otherwise).
    let listed = |name: &str| help.lines().any(|l| l.starts_with(&format!("  {name} ")));
    assert!(listed("try") && !listed("check") && !help.contains("alias: check"), "{help}");
}

/// `plugin check` warns of each key in a manifest that locallibrary doesn't know, a misspelt key
/// or a whole misspelt section, and lists them under `unknown` with `--json`. They're dropped, and
/// it still passes the plugin (exit 0): a newer locallibrary's keys may be among them.
#[test]
fn plugin_check_lists_keys_the_manifest_has_that_locallibrary_doesnt_know() {
    let env = Env::new();
    let typos = crate::manifests::edited(&echo_plugin(), |m| {
        m["contributes"]["commands"][0]["titel"] = json!("Say it back");
        m["contributes"]["comands"] = json!([{ "name": "x", "title": "X" }]);
    });
    let manifest = written(&env, "typos.json", &typos);
    let program = program();
    let args = ["plugin".as_ref(), "check".as_ref(), manifest.as_os_str(), "--".as_ref(), program.as_os_str()];
    let r = run(&env, &manifest, &args);
    assert_eq!(r.code, 0, "{}\n{}", r.out, r.err);
    assert!(r.out.contains("the echo plugin 0.1.0 would run"), "{}", r.out);
    for key in ["contributes.commands[0].titel", "contributes.comands"] {
        let warning = format!("! {key} isn't a key this locallibrary knows (a newer one's, or a typo)");
        assert!(r.out.contains(&warning), "{}", r.out);
    }
    let json: Vec<&OsStr> = [OsStr::new("--json")].into_iter().chain(args).collect();
    let r = run(&env, &manifest, &json);
    let checked: Value = serde_json::from_str(&r.out).unwrap();
    assert_eq!((r.code, &checked["outcome"]), (0, &json!("nothing_to_do")), "{checked}");
    let mut unknown: Vec<&str> = checked["unknown"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
    unknown.sort_unstable();
    assert_eq!(unknown, ["contributes.comands", "contributes.commands[0].titel"], "{checked}");

    let known = written(&env, "plugin.json", &echo_plugin());
    let args =
        ["--json".as_ref(), "plugin".as_ref(), "check".as_ref(), known.as_os_str(), "--".as_ref(), program.as_os_str()];
    let r = run(&env, &known, &args);
    assert_eq!(serde_json::from_str::<Value>(&r.out).unwrap()["unknown"], json!([]), "{}", r.out);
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
    let echo = listed["result"].as_array().unwrap().iter().find(|p| p["id"] == "echo").unwrap();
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
