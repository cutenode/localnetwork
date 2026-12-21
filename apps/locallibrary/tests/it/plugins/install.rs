//! Plugins installed from a release's direct link (`plugin install`, `plugin remove`): the
//! release is published to a pretend data server that's also Local Network's directory and the PLC
//! directory, and the program it carries runs the binary itself, which serves the test plugin with
//! the manifest `LOCALLIBRARY_TEST_SERVE` names.

use std::path::{Path, PathBuf};

use locallibrary::atmosphere::release;
use locallibrary::plugin::pin;

use super::*;
use crate::mock_pds::MockPds;
use crate::support::Run;

/// The publisher, and their release's record key.
const PUBLISHER: &str = "did:plc:publisher";
const KEY: &str = "echo:0.1.0";

/// The echo plugin's manifest as a release carries it.
fn manifest() -> Value {
    let mut m: Value = serde_json::from_str(&echo_plugin()).unwrap();
    m.as_object_mut().unwrap().remove("$schema");
    m
}

/// A computer's operating system and processor, as software.release names them.
type Target = (&'static str, &'static str);

/// This computer's.
fn here() -> Target {
    (std::env::consts::OS, release::arch_named(std::env::consts::ARCH))
}

/// A program running the binary cargo built for the tests (too big to be a plugin's itself).
fn program() -> Vec<u8> {
    let binary = assert_cmd::cargo::cargo_bin("locallibrary");
    format!("#!/bin/sh\nexec '{}' \"$@\"\n", binary.display()).into_bytes()
}

/// A release of the plugin `manifest` with `bytes` as its program for the computer `target`,
/// stored as the blob `cid`: its direct link.
fn publish(pds: &MockPds, manifest: Value, target: Target, bytes: &[u8], cid: &str) -> String {
    pds.put_blob(cid, bytes.to_vec());
    let blob = json!({ "$type": "blob", "ref": { "$link": cid }, "mimeType": "application/octet-stream", "size": bytes.len() });
    let program = json!({
        "$type": "software.release.defs#blobArtifact",
        "fileName": "echo",
        "blob": blob,
        "target": { "os": target.0, "architectures": [target.1] },
    });
    let plugin = json!({ "$type": "computer.localnetwork.locallibrary.plugin", "manifest": manifest });
    let project = format!("at://{PUBLISHER}/software.release.project/echo");
    let artifacts = json!({ "project": project, "artifacts": [plugin, program] });
    let cid = pds.put(PUBLISHER, "software.release.manifest", "3m1", artifacts);
    let pointer = json!({ "uri": format!("at://{PUBLISHER}/software.release.manifest/3m1"), "cid": cid });
    let version = json!({ "project": project, "version": "0.1.0", "manifest": pointer });
    pds.put(PUBLISHER, "software.release.version", KEY, version);
    format!("at://{PUBLISHER}/software.release.version/{KEY}")
}

/// `args` run in `env`, with its plugins installed in `installed`, the publisher's data server
/// `pds`, and the test plugin served with the echo manifest in `served`.
fn run(env: &Env, pds: &MockPds, installed: &Path, served: &Path, args: &[&str]) -> Run {
    let mut c = env.command();
    c.env("LOCALLIBRARY_INSTALLED_PLUGINS", installed)
        .env("LOCALLIBRARY_TEST_PLC", &pds.url)
        .env("LOCALLIBRARY_TEST_SERVE", served)
        .args(args);
    let out = c.output().unwrap();
    Run {
        out: String::from_utf8(out.stdout).unwrap(),
        err: String::from_utf8(out.stderr).unwrap(),
        code: out.status.code().unwrap(),
    }
}

/// A setting up of all that: the environment, the data server, the folder plugins install in and
/// the manifest file the test plugin serves.
fn setup() -> (Env, MockPds, PathBuf, PathBuf) {
    let pds = MockPds::start();
    let env = Env::new().with_directory(&pds.url);
    let served = env.outside("served.json");
    std::fs::write(&served, manifest().to_string()).unwrap();
    let installed = env.outside("installed");
    (env, pds, installed, served)
}

/// The ids `plugin list --json` lists, each with the release it was installed from.
fn listed(r: &Run) -> Vec<(String, Option<String>)> {
    let all: Value = serde_json::from_str(&r.out).unwrap_or_else(|e| panic!("{e}: {}\n{}", r.out, r.err));
    let all = all["result"].as_array().unwrap().iter();
    all.map(|p| (p["id"].as_str().unwrap().into(), p["installed"].as_str().map(String::from))).collect()
}

/// A plugin installs from its release's link once you agree to what it asks for, after being told
/// nobody reviewed it; it's listed with where it came from and runs its commands until it's
/// removed. Its program is fetched only once you agree.
#[test]
fn a_plugin_installed_from_its_release_runs_until_removed() {
    let (env, pds, installed, served) = setup();
    let bytes = program();
    let link = publish(&pds, manifest(), here(), &bytes, &pin::of(&bytes));

    let r = run(&env, &pds, &installed, &served, &["plugin", "install", &link]);
    assert_eq!(r.code, 3, "{}\n{}", r.out, r.err);
    assert!(r.out.contains(&format!("install the echo plugin 0.1.0 from {link}")), "{}", r.out);
    assert!(r.out.contains("nobody has reviewed this plugin: it runs as you"), "{}", r.out);
    assert!(r.out.contains("may read your exports' tracks and playlists  It reads a drive's tracks"), "{}", r.out);
    let r = run(&env, &pds, &installed, &served, &["--json", "plugin", "install", &link]);
    let plan: Value = serde_json::from_str(&r.out).unwrap();
    assert_eq!(
        (plan["applied"].clone(), plan["plan"]["capabilities"][0]["capability"].clone()),
        (json!(false), json!("library:read"))
    );
    assert!(pds.calls("com.atproto.sync.getBlob").is_empty(), "fetched before it was agreed to");
    assert!(!installed.exists());

    let r = run(&env, &pds, &installed, &served, &["--yes", "plugin", "install", &link]);
    assert_eq!(r.code, 0, "{}\n{}", r.out, r.err);
    assert!(r.out.contains("installed the echo plugin 0.1.0"), "{}", r.out);
    let r = run(&env, &pds, &installed, &served, &["--json", "plugin", "list"]);
    assert_eq!(listed(&r).last(), Some(&("echo".to_string(), Some(link.clone()))));
    let r = run(&env, &pds, &installed, &served, &["plugin", "list"]);
    assert!(r.out.contains(&format!("not reviewed: installed from {link}")), "{}", r.out);
    #[cfg(unix)]
    {
        let r = run(&env, &pds, &installed, &served, &["--json", "echo", "echo", "--params", r#"{"n": 1}"#]);
        assert_eq!(serde_json::from_str::<Value>(&r.out).ok().map(|v| v["n"].clone()), Some(json!(1)), "{}", r.err);
    }

    let r = run(&env, &pds, &installed, &served, &["--yes", "plugin", "remove", "echo"]);
    assert_eq!(r.code, 0, "{}\n{}", r.out, r.err);
    assert!(r.out.contains("removed the echo plugin"), "{}", r.out);
    let r = run(&env, &pds, &installed, &served, &["--json", "plugin", "list"]);
    assert!(listed(&r).iter().all(|(id, _)| id != "echo"));
    let r = run(&env, &pds, &installed, &served, &["plugin", "uninstall", "echo"]);
    assert_eq!(r.code, 1, "{}", r.err);
    assert!(r.err.contains(r#"not found: an installed plugin "echo""#), "{}", r.err);
}

/// The plan says all a plugin asks for (the accounts it signs in with and the limits it keeps to)
/// or that it asks for nothing, and an account plugin installs without a program.
#[test]
fn a_plan_says_what_a_plugin_asks_for() {
    let (env, pds, installed, served) = setup();
    let bytes = program();
    let mut m = manifest();
    m["accounts"] = json!([{ "type": "discogs", "scopes": ["database"], "reason": "it searches Discogs" }]);
    m["net"] = json!([{ "host": "api.discogs.com", "per_second": 1, "reason": "Discogs allows 60 a minute" }]);
    let net = json!({ "capability": "net:api.discogs.com", "reason": "It searches Discogs." });
    m["capabilities"].as_array_mut().unwrap().push(net);
    let link = publish(&pds, m, here(), &bytes, &pin::of(&bytes));
    let r = run(&env, &pds, &installed, &served, &["plugin", "install", &link]);
    assert!(r.out.contains("asks for discogs accounts (database)  it searches Discogs"), "{}\n{}", r.out, r.err);
    assert!(r.out.contains("limits itself to"), "{}", r.out);
    assert!(r.out.contains("Discogs allows 60 a minute"), "{}", r.out);

    let keys = json!({ "key": { "title": "API key" } });
    let scopes =
        json!({ "read": { "title": "read", "requests": [{ "method": "GET", "url": "https://example.com/*" }] } });
    let account_type = json!({
        "type": "example",
        "title": "Example",
        "kind": "keys",
        "keys_url": "https://example.com/keys",
        "authorization": "Key {key}",
        "keys": keys,
        "scopes": scopes,
    });
    let account = json!({
        "id": "example-account",
        "name": "Example Account",
        "version": "0.1.0",
        "protocol": manifest()["protocol"],
        "contributes": { "account_types": [account_type] },
    });
    let link = publish(&pds, account, ("ios", "arm64"), b"for another computer", &pin::of(b"for another computer"));
    let r = run(&env, &pds, &installed, &served, &["plugin", "install", &link]);
    assert!(r.out.contains("it asks for no capabilities"), "{}\n{}", r.out, r.err);
    let r = run(&env, &pds, &installed, &served, &["--yes", "plugin", "install", &link]);
    assert_eq!(r.code, 0, "{}\n{}", r.out, r.err);
    let folder = installed.join("example-account");
    assert!(folder.join("install.json").exists() && !folder.join("program").exists());
    assert!(pds.calls("com.atproto.sync.getBlob").is_empty(), "an account plugin's program was fetched");
    let r = run(&env, &pds, &installed, &served, &["--json", "plugin", "list"]);
    assert!(listed(&r).contains(&("example-account".to_string(), Some(link))), "{}", r.out);
}

/// A release that couldn't run here isn't installed, saying why: its manifest's version isn't the
/// release's, its id is one locallibrary ships, it has no program for this computer, or its
/// program's bytes aren't the ones its CID names.
#[test]
fn a_release_that_couldnt_run_isnt_installed() {
    let (env, pds, installed, served) = setup();
    let bytes = program();
    let cid = pin::of(&bytes);
    let shipped = SHIPPED[0];
    let cases: [(Value, Target, &[u8], &str); 4] = [
        (json!({ "version": "0.2.0" }), here(), &bytes, "the release is version 0.1.0, but its manifest says 0.2.0"),
        (json!({ "id": shipped }), here(), &bytes, &format!("the {shipped} plugin is one locallibrary ships")),
        (
            json!({}),
            ("ios", "arm64"),
            &bytes,
            &format!("the release has no program for this computer ({}, {})", here().0, here().1),
        ),
        (json!({}), here(), b"other bytes", "the plugin's program isn't the release's: its bytes aren't the ones"),
    ];
    for (change, target, stored, said) in cases {
        let mut m = manifest();
        m.as_object_mut().unwrap().extend(change.as_object().unwrap().clone());
        let link = publish(&pds, m, target, stored, &cid);
        let r = run(&env, &pds, &installed, &served, &["--yes", "plugin", "install", &link]);
        assert_eq!(r.code, 1, "{said}\n{}\n{}", r.out, r.err);
        assert!(r.err.contains(said), "{said}\n{}", r.err);
        assert!(!installed.join("echo").exists() && !installed.join(shipped).exists(), "{said}");
    }
    let r = run(&env, &pds, &installed, &served, &["--yes", "plugin", "remove", shipped]);
    assert!(
        r.err.contains(&format!("the {shipped} plugin is one locallibrary ships: it can't be removed")),
        "{}",
        r.err
    );
}

/// The plugin `manifest` installed in `installed` as `id`, as `plugin install` would have.
fn installed_as(installed: &Path, id: &str, manifest: Value) {
    let dir = installed.join(id);
    std::fs::create_dir_all(&dir).unwrap();
    let release = format!("at://{PUBLISHER}/software.release.version/{id}");
    let record = json!({ "release": release, "program": null, "manifest": manifest });
    std::fs::write(dir.join("install.json"), record.to_string()).unwrap();
}

/// An installed plugin that can't run (its install record damaged, its manifest past a third
/// party's rules, or clashing with another installed plugin) is left out, saying why, and every
/// other plugin works; removing it takes it away.
#[test]
fn an_installed_plugin_that_cant_run_is_left_out() {
    let (env, pds, installed, served) = setup();
    std::fs::create_dir_all(installed.join("broken")).unwrap();
    std::fs::write(installed.join("broken").join("install.json"), "{").unwrap();
    let mut flagged = manifest();
    flagged["id"] = "flagged".into();
    flagged["flag"] = "no-such-flag".into();
    installed_as(&installed, "flagged", flagged);
    let mut twin = manifest();
    twin["id"] = "twin".into();
    installed_as(&installed, "echo", manifest());
    installed_as(&installed, "twin", twin);
    let r = run(&env, &pds, &installed, &served, &["--json", "plugin", "list"]);
    assert_eq!(r.code, 0, "{}", r.err);
    for said in ["the broken plugin is left out:", "the flagged plugin is left out:", "the twin plugin is left out:"] {
        assert!(r.err.contains(said), "{said}\n{}", r.err);
    }
    let ids: Vec<String> = listed(&r).into_iter().map(|(id, _)| id).collect();
    assert!(!ids.iter().any(|id| ["broken", "flagged", "twin"].contains(&id.as_str())), "{ids:?}");
    let r = run(&env, &pds, &installed, &served, &["--yes", "plugin", "remove", "broken"]);
    assert_eq!(r.code, 0, "{}", r.err);
    assert!(!installed.join("broken").exists());
}

/// With no folder named, installed plugins are kept in the home folder's data folder, beside the
/// vault's default.
#[cfg(unix)]
#[test]
fn installed_plugins_are_kept_in_the_home_folder_by_default() {
    let (env, _pds, _installed, _served) = setup();
    let home = env.outside("home");
    let data = if cfg!(target_os = "macos") { "Library/Application Support" } else { ".local/share" };
    let broken = home.join(data).join("locallibrary-plugins").join("broken");
    std::fs::create_dir_all(&broken).unwrap();
    std::fs::write(broken.join("install.json"), "{").unwrap();
    let mut c = env.command();
    c.env("LOCALLIBRARY_INSTALLED_PLUGINS", "").env("HOME", &home).env_remove("XDG_DATA_HOME");
    let out = c.args(["--json", "plugin", "list"]).output().unwrap();
    let err = String::from_utf8_lossy(&out.stderr);
    assert!(err.contains("the broken plugin is left out:"), "{err}");
}
