//! What a script can rely on: `--json` prints the same shape whatever is plugged in, with
//! `schema` on every document; errors keep their reason, fields and actions; a usage mistake exits
//! 2 and names the flags; `--version` names the commit and answers `--json`.

use std::collections::BTreeSet;

use hegel::TestCase;
use hegel::generators as gs;
use serde_json::{Value, json};

use crate::support::Env;

/// Reads that take a library or drive, or every one mounted when given none.
const READS: [&[&str]; 5] =
    [&["playlist", "ls"], &["tracks"], &["drive", "info"], &["tags", "list"], &["drive", "backups"]];

/// The keys of an object.
fn keys(v: &Value) -> BTreeSet<&str> {
    v.as_object().unwrap_or_else(|| panic!("an object: {v}")).keys().map(String::as_str).collect()
}

/// With some of the drives A (a library) and Club (none) unplugged, a read given no drive prints
/// `{schema: 2, result: [...]}`, one `{drive, root, result, error}` for each drive left (even one),
/// and the same read given A prints a document whose top-level keys don't depend on what else is
/// mounted.
#[hegel::test(test_cases = 8)]
fn prop_json_shape_depends_only_on_the_command_line(tc: TestCase) {
    let env = Env::from_template();
    let read = tc.draw(gs::sampled_from(&READS[..]));
    let named = env.json(&[read, &["A"]].concat());
    let unplug = tc.draw(gs::sampled_from(&[&[][..], &["Club"], &["Club", "Blank"]][..]));
    for drive in unplug {
        std::fs::remove_dir_all(env.volumes.join(drive)).unwrap();
    }
    let all = env.json(read);
    assert_eq!((keys(&all), &all["schema"]), (BTreeSet::from(["result", "schema"]), &json!(2)), "{read:?}: {all}");
    let each = all["result"].as_array().unwrap();
    assert_eq!(each.len(), if unplug.is_empty() { 2 } else { 1 }, "{read:?}: {all}");
    for d in each {
        assert_eq!(keys(d), BTreeSet::from(["drive", "error", "result", "root"]), "{read:?}: {d}");
    }
    let alone = env.json(&[read, &["A"]].concat());
    assert_eq!(keys(&alone), keys(&named), "{read:?}: {alone}");
    assert_eq!(alone["schema"], 2, "{read:?}: {alone}");
}

/// A drive that can't be read, beside one that can: its error has the reason, fields and actions
/// a top-level error has, and each `doctor` report keeps its outcome.
#[test]
fn each_drive_keeps_its_outcome_and_its_whole_error() {
    let env = Env::from_template();
    std::fs::write(env.volumes.join("Club/PIONEER/rekordbox/export.pdb"), b"not a database").unwrap();
    let r = env.run(&["--json", "doctor"]);
    let v: Value = serde_json::from_str(&r.out).unwrap();
    let each = v["result"].as_array().unwrap();
    let club = each.iter().find(|d| d["drive"] == "Club").unwrap();
    assert_eq!(keys(&club["error"]), BTreeSet::from(["actions", "fields", "kind", "message", "reason"]), "{club}");
    let a = each.iter().find(|d| d["drive"] == "A").unwrap();
    assert!(a["result"]["outcome"].is_string(), "{a}");
}

/// A read-only check that finds nothing says so, rather than that something was applied.
#[test]
fn a_clean_check_has_nothing_to_do() {
    let env = Env::from_template();
    let v = env.json(&["store", "verify"]);
    assert_eq!(v["outcome"], "nothing_to_do", "{v}");
}

/// Given no drive where several could be meant, the usage error keeps the library's reason,
/// fields and actions.
#[test]
fn which_drive_errors_keep_their_reason() {
    let env = Env::from_template();
    env.pulled("Second");
    for args in [&["library", "export", "--format", "rekordbox", "-o", "out.xml"][..], &["drive", "verify"]] {
        let r = env.run(&[&["--json"][..], args].concat());
        assert_eq!(r.code, 2, "{args:?}: {}", r.out);
        let e = &serde_json::from_str::<Value>(&r.out).unwrap()["error"];
        assert_eq!(e["kind"], "usage", "{args:?}: {e}");
        assert!(e["reason"].as_str().is_some_and(|r| r.starts_with("choose_")), "{args:?}: {e}");
        assert!(!e["fields"].as_object().unwrap().is_empty(), "{args:?}: {e}");
    }
}

/// Usage mistakes exit 2 (kind `usage` under `--json`) and say which flags to give.
#[test]
fn usage_mistakes_exit_2_naming_the_flags() {
    let env = Env::from_template();
    // An empty path where a manifest or program should be.
    let malformed = if cfg!(windows) { "nothing.toml;" } else { "nothing.toml:" };
    let mistakes: [(&[&str], &[&str]); 7] = [
        (&["tracks", "A", "--sort", "bpmm"], &["bpmm"]),
        (&["tracks", "A", "--filter", "bpm:abc"], &["bpm:abc"]),
        (&["--dev-plugin", malformed, "plugin", "list"], &["--dev-plugin"]),
        (&["store", "prune", "--dry-run"], &["--keep-last", "--keep-daily", "--keep-weekly"]),
        (&["cues", "list", "A"], &["--track", "--query"]),
        (&["cues", "A"], &["--track"]),
        (&["tags", "add", "A", "Genre/Deep"], &["--track", "--filter"]),
    ];
    for (args, flags) in mistakes {
        let err = env.fails(2, args);
        for flag in flags {
            assert!(err.contains(flag), "{args:?} doesn't name {flag}: {err}");
        }
        let r = env.run(&[&["--json"][..], args].concat());
        let v: Value = serde_json::from_str(&r.out).unwrap_or_else(|e| panic!("{args:?}: {e}\n{}", r.out));
        assert_eq!((r.code, &v["error"]["kind"]), (2, &json!("usage")), "{args:?}: {v}");
    }
}

/// LOCALLIBRARY_STORE (which every test sets) doesn't make `--store` look required.
#[test]
fn the_store_from_the_environment_stays_out_of_usage_lines() {
    let err = Env::new().fails(2, &["playlist", "new"]);
    assert!(err.contains("Usage: locallibrary playlist new"), "{err}");
    assert!(!err.contains("--store"), "{err}");
}

/// `--version` names the commit it was built from, and `--json` answers with the shapes' and the
/// sidecar's versions too.
#[test]
fn version_names_the_commit_and_answers_json() {
    let env = Env::new();
    let plain = env.ok(&["--version"]);
    for args in [["--json", "--version"], ["--version", "--json"]] {
        let v: Value = serde_json::from_str(&env.ok(&args)).unwrap();
        assert_eq!(
            (&v["schema"], &v["version"], &v["protocol"]),
            (&json!(2), &json!(env!("CARGO_PKG_VERSION")), &json!(2)),
            "{v}"
        );
        let commit = v["commit"].as_str().unwrap();
        assert!(commit.len() == 9 && commit.bytes().all(|b| b.is_ascii_hexdigit()), "{v}");
        assert_eq!(plain, format!("locallibrary {} ({commit})\n", env!("CARGO_PKG_VERSION")));
    }
}

/// When no mounted drive can be read, the read fails with the first one's error, as reading it by
/// name does, rather than printing a list of errors.
#[test]
fn a_read_none_can_answer_fails_with_its_error() {
    let env = Env::from_template();
    std::fs::remove_dir_all(env.volumes.join("A")).unwrap();
    std::fs::write(env.volumes.join("Club/PIONEER/rekordbox/export.pdb"), b"not a database").unwrap();
    let r = env.run(&["--json", "tracks"]);
    let v: Value = serde_json::from_str(&r.out).unwrap();
    assert_eq!((r.code, &v["error"]["kind"]), (1, &json!("parse")), "{v}");
}

/// A write to several drives that fails on one reports that drive's whole error.
#[cfg(unix)]
#[test]
fn a_drive_a_write_fails_on_reports_its_whole_error() {
    use std::os::unix::fs::PermissionsExt;
    let env = Env::from_template();
    env.ok(&["--yes", "smart", "add", "Smart/All", "--filter", "bpm:>=0"]);
    let rekordbox = env.volumes.join("Club/PIONEER/rekordbox");
    std::fs::set_permissions(&rekordbox, std::fs::Permissions::from_mode(0o555)).unwrap();
    let r = env.run(&["--json", "--yes", "smart", "apply", "A", "Club"]);
    std::fs::set_permissions(&rekordbox, std::fs::Permissions::from_mode(0o755)).unwrap();
    let v: Value = serde_json::from_str(&r.out).unwrap_or_else(|e| panic!("{e}: {}\n{}", r.out, r.err));
    assert_eq!(r.code, 5, "{v}");
    let club = v["report"].as_array().unwrap().iter().find(|d| d["drive"] == "Club").unwrap();
    assert_eq!(keys(&club["error"]), BTreeSet::from(["actions", "fields", "kind", "message", "reason"]), "{club}");
}
