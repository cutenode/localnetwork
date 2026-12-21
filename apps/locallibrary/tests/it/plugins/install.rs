//! Plugins installed from a release's direct link (`plugin install`, `plugin remove`): the
//! release is published to a pretend data server that's also Local Network's directory and the PLC
//! directory, and the program it carries runs the binary itself, which serves the test plugin with
//! the manifest `LOCALLIBRARY_TEST_SERVE` names.

use std::path::{Path, PathBuf};

use hegel::TestCase;
use hegel::generators as gs;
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

/// The echo plugin's release with the program `bytes` installs from its link once you agree to what
/// it asks for, after being told nobody reviewed it, and its program is fetched only then; it's
/// listed with where it came from, runs its commands, is said to replace itself when it's installed
/// again, and is gone once it's removed.
fn installs_and_runs_until_removed(env: &Env, pds: &MockPds, installed: &Path, served: &Path, bytes: &[u8]) {
    let link = publish(pds, manifest(), here(), bytes, &pin::of(bytes));
    let fetched = || pds.calls("com.atproto.sync.getBlob").len();
    let before = fetched();
    let r = run(env, pds, installed, served, &["plugin", "install", &link]);
    assert_eq!(r.code, 3, "{}\n{}", r.out, r.err);
    assert!(r.out.contains(&format!("install the echo plugin 0.1.0 from {link}\n")), "{}", r.out);
    assert!(r.out.contains("nobody has reviewed this plugin: it runs as you"), "{}", r.out);
    assert!(r.out.contains("may read your exports' tracks and playlists  It reads a drive's tracks"), "{}", r.out);
    let r = run(env, pds, installed, served, &["--json", "plugin", "install", &link]);
    let plan: Value = serde_json::from_str(&r.out).unwrap();
    assert_eq!(
        (plan["applied"].clone(), plan["plan"]["capabilities"][0]["capability"].clone()),
        (json!(false), json!("library:read"))
    );
    assert_eq!(fetched(), before, "fetched before it was agreed to");
    assert!(!installed.join("echo").exists());

    let r = run(env, pds, installed, served, &["--yes", "plugin", "install", &link]);
    assert_eq!(r.code, 0, "{}\n{}", r.out, r.err);
    assert!(r.out.contains("installed the echo plugin 0.1.0"), "{}", r.out);
    let r = run(env, pds, installed, served, &["--json", "plugin", "list"]);
    assert_eq!(listed(&r).last(), Some(&("echo".to_string(), Some(link.clone()))));
    let r = run(env, pds, installed, served, &["plugin", "list"]);
    assert!(r.out.contains(&format!("not reviewed: installed from {link}")), "{}", r.out);
    #[cfg(unix)]
    {
        let r = run(env, pds, installed, served, &["--json", "echo", "echo", "--params", r#"{"n": 1}"#]);
        assert_eq!(serde_json::from_str::<Value>(&r.out).ok().map(|v| v["n"].clone()), Some(json!(1)), "{}", r.err);
    }
    let r = run(env, pds, installed, served, &["plugin", "install", &link]);
    assert!(r.out.contains(&format!("install the echo plugin 0.1.0 from {link}, in place of 0.1.0")), "{}", r.out);

    let r = run(env, pds, installed, served, &["--yes", "plugin", "remove", "echo"]);
    assert_eq!(r.code, 0, "{}\n{}", r.out, r.err);
    assert!(r.out.contains("removed the echo plugin"), "{}", r.out);
    let r = run(env, pds, installed, served, &["--json", "plugin", "list"]);
    assert!(listed(&r).iter().all(|(id, _)| id != "echo"));
    let r = run(env, pds, installed, served, &["plugin", "uninstall", "echo"]);
    assert_eq!(r.code, 1, "{}", r.err);
    assert!(r.err.contains(r#"not found: an installed plugin "echo""#), "{}", r.err);
}

/// A release that couldn't run here isn't installed, saying why and leaving nothing behind: its
/// manifest's version isn't the release's, its id is one locallibrary ships, it has no program for
/// this computer, or its program's bytes aren't the ones its CID names; a link to anything but a
/// release isn't one. In whatever order they're tried, the release that can run installs
/// ([`installs_and_runs_until_removed`]), and a plugin locallibrary ships can't be removed.
#[hegel::test(test_cases = 3)]
fn prop_only_a_release_that_could_run_installs(tc: TestCase) {
    let (env, pds, installed, served) = setup();
    let bytes = program();
    let cid = pin::of(&bytes);
    let shipped = SHIPPED[0];
    let other: &[u8] = b"other bytes";
    for case in tc.draw(gs::permutations(vec![0u8, 1, 2, 3, 4, 5])) {
        let (change, target, stored, said) = match case {
            0 => {
                installs_and_runs_until_removed(&env, &pds, &installed, &served, &bytes);
                continue;
            }
            1 => (
                json!({ "version": "0.2.0" }),
                here(),
                &bytes[..],
                "the release is version 0.1.0, but its manifest says 0.2.0".into(),
            ),
            2 => (
                json!({ "id": shipped }),
                here(),
                &bytes[..],
                format!("the {shipped} plugin is one locallibrary ships"),
            ),
            3 => {
                let said = format!("the release has no program for this computer ({}, {})", here().0, here().1);
                (json!({}), ("ios", "arm64"), &bytes[..], said)
            }
            4 => {
                (json!({}), here(), other, "the plugin's program isn't the release's: its bytes aren't the ones".into())
            }
            _ => (
                json!({}),
                here(),
                &bytes[..],
                "isn't a release's link: give at://ACCOUNT/software.release.version/KEY".into(),
            ),
        };
        let mut m = manifest();
        m.as_object_mut().unwrap().extend(change.as_object().unwrap().clone());
        let link = match case {
            5 => tc.draw(gs::sampled_from(vec![
                "https://example.com/echo".to_string(),
                format!("at://{PUBLISHER}/software.release.manifest/3m1"),
            ])),
            _ => publish(&pds, m, target, stored, &cid),
        };
        let r = run(&env, &pds, &installed, &served, &["--yes", "plugin", "install", &link]);
        assert_eq!(r.code, 1, "{said}\n{}\n{}", r.out, r.err);
        assert!(r.err.contains(&said), "{said}\n{}", r.err);
        assert!(!installed.join("echo").exists() && !installed.join(shipped).exists(), "{said}");
    }
    let r = run(&env, &pds, &installed, &served, &["--yes", "plugin", "remove", shipped]);
    assert!(
        r.err.contains(&format!("the {shipped} plugin is one locallibrary ships: it can't be removed")),
        "{}",
        r.err
    );
}

/// The plan says all a plugin asks for, each with its reason, whatever that says: the capabilities
/// it needs, the accounts it signs in with and the rates it keeps to. An account plugin asks for
/// nothing, and installs without a program.
#[hegel::test(test_cases = 3)]
fn prop_a_plan_says_all_a_plugin_asks_for(tc: TestCase) {
    let (env, pds, installed, served) = setup();
    let bytes = program();
    let reason = || gs::text().alphabet("abcdefgh").min_size(1).max_size(12);
    let (asked, limited, needed) = (tc.draw(reason()), tc.draw(reason()), tc.draw(reason()));
    let per_second = tc.draw(gs::integers::<u8>().min_value(1).max_value(9));
    let mut m = manifest();
    m["accounts"] = json!([{ "type": "discogs", "scopes": ["database"], "reason": asked }]);
    m["net"] = json!([{ "host": "api.discogs.com", "per_second": per_second, "reason": limited }]);
    let net = json!({ "capability": "net:api.discogs.com", "reason": needed });
    m["capabilities"].as_array_mut().unwrap().push(net);
    let link = publish(&pds, m, here(), &bytes, &pin::of(&bytes));
    let r = run(&env, &pds, &installed, &served, &["plugin", "install", &link]);
    let requests = if per_second == 1 { "request" } else { "requests" };
    for line in [
        format!("asks for discogs accounts (database)  {asked}\n"),
        format!("limits itself to {per_second} {requests} a second to api.discogs.com  {limited}\n"),
        format!("  {needed}\n"),
    ] {
        assert!(r.out.contains(&line), "{line}\n{}\n{}", r.out, r.err);
    }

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

/// The plugin `manifest` installed in `installed` as `id`, as `plugin install` would have.
fn installed_as(installed: &Path, id: &str, manifest: Value) {
    let dir = installed.join(id);
    std::fs::create_dir_all(&dir).unwrap();
    let release = format!("at://{PUBLISHER}/software.release.version/{id}");
    let record = json!({ "release": release, "program": null, "manifest": manifest });
    std::fs::write(dir.join("install.json"), record.to_string()).unwrap();
}

/// An installed plugin that can't run is left out, saying why, and every other plugin works: its
/// install record isn't one (whatever it holds instead), its manifest is past a third party's
/// rules, or it clashes with another installed plugin. Removing it takes it away.
#[hegel::test(test_cases = 5)]
fn prop_an_installed_plugin_that_cant_run_is_left_out(tc: TestCase) {
    let (env, pds, installed, served) = setup();
    let id = || gs::text().alphabet("abcxyz").min_size(1).max_size(6);
    let (broken, flagged) = (format!("broken-{}", tc.draw(id())), format!("flagged-{}", tc.draw(id())));
    let record = match tc.draw(gs::booleans()) {
        true => {
            tc.draw(gs::sampled_from(vec!["{".to_string(), "[]".into(), "null".into(), r#"{"release": 1}"#.into()]))
        }
        false => tc.draw(gs::text().max_size(8)),
    };
    std::fs::create_dir_all(installed.join(&broken)).unwrap();
    std::fs::write(installed.join(&broken).join("install.json"), record).unwrap();
    let mut m = manifest();
    m["id"] = flagged.clone().into();
    m["flag"] = "no-such-flag".into();
    installed_as(&installed, &flagged, m);
    let mut twin = manifest();
    twin["id"] = "twin".into();
    installed_as(&installed, "echo", manifest());
    installed_as(&installed, "twin", twin);
    let r = run(&env, &pds, &installed, &served, &["--json", "plugin", "list"]);
    assert_eq!(r.code, 0, "{}", r.err);
    for id in [broken.as_str(), &flagged, "twin"] {
        let said = format!("the {id} plugin is left out:");
        assert!(r.err.contains(&said), "{said}\n{}", r.err);
    }
    let ids: Vec<String> = listed(&r).into_iter().map(|(id, _)| id).collect();
    assert!(!ids.iter().any(|id| [broken.as_str(), &flagged, "twin"].contains(&id.as_str())), "{ids:?}");
    let r = run(&env, &pds, &installed, &served, &["--yes", "plugin", "remove", &broken]);
    assert_eq!(r.code, 0, "{}", r.err);
    assert!(!installed.join(&broken).exists());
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
