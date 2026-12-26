//! `locallibrary personal-space`, against a pretend data server on 127.0.0.1 that keeps spaces
//! (standing in for the website's feature flags too): what it says at each step from off to
//! synced, how two computers' changes meet, a library the vault can't read now, and sharing a set
//! with the DJ's managers.

#![cfg(feature = "account")]

use serde_json::json;

use crate::mock_pds::MockPds;
use crate::support::account::{DID, PUBLISHING, sign_in};
use crate::support::{Env, line};

const FLAG: &str = "atmospherePersonalSpace";
const DRAFT: &str = "computer.localnetwork.locallibrary.draft";

/// The DJ's personal space on the pretend server.
fn space() -> String {
    format!("at:space/{DID}/computer.localnetwork.space.personal/self")
}

#[test]
fn from_off_to_synced_and_what_it_says_on_the_way() {
    let pds = MockPds::start();
    pds.set_account(DID, "dj.example.com");
    let env = Env::new().with_directory(&pds.url);

    // Off, help and Tab leave it out, and it says so in one line and changes nothing. The
    // website's answer is kept in the vault, for help to read.
    locallibrary::Vault::open_or_init(&env.vault).unwrap();
    env.ok(&["account", "flags", "--refresh"]);
    let listed = || {
        let help = env.ok(&["--help"]);
        let tab = env.command().env("COMPLETE", "fish").args(["--", "locallibrary", ""]).output().unwrap();
        let tab = String::from_utf8(tab.stdout).unwrap();
        let (helped, tabbed) = (
            help.lines().any(|l| l.trim_start().starts_with("personal-space ")),
            tab.lines().any(|l| l.split('\t').next() == Some("personal-space")),
        );
        assert_eq!(helped, tabbed, "help and Tab agree:\n{help}\n{tab}");
        helped
    };
    assert!(!listed());
    for args in [&["personal-space"][..], &["personal-space", "on"]] {
        assert_eq!(env.fails(1, args), "error: your personal space isn't available yet\n", "{args:?}");
    }

    pds.set_flags(&[(FLAG, true, 0)], &[]);
    env.ok(&["account", "flags", "--refresh"]);
    assert!(listed());
    let out = env.ok(&["personal-space"]);
    assert!(out.contains("Off. `locallibrary"), "{out}");
    let out = env.ok(&["personal-space", "sync"]);
    assert!(out.contains("The personal space is off. `locallibrary personal-space on` turns it on."), "{out}");
    assert_eq!(env.json(&["personal-space", "sync"])["outcome"], "nothing_to_do");
    let out = env.ok(&["personal-space", "on"]);
    assert!(out.contains("kept there") && out.contains("Not synced yet"), "{out}");
    let out = env.ok(&["personal-space", "off", "settings"]);
    assert!(out.contains("settings   this computer only") && out.contains("sets       kept there"), "{out}");
    // A kind it doesn't keep is a mistake in the command, so a usage error.
    let err = env.fails(2, &["personal-space", "off", "cues"]);
    assert!(err.contains("\"cues\" isn't something the personal space keeps (sets, settings"), "{err}");
    let err = env.fails(1, &["personal-space", "sync"]);
    assert!(err.contains("not signed in to an Atmosphere account"), "{err}");

    sign_in(&env.vault, &pds.url, &PUBLISHING, json!({}));
    pds.set_spaces(false);
    let out = env.ok(&["personal-space", "sync"]);
    assert!(out.contains("support"), "the line about the server: {out}");
    assert_eq!(env.json(&["personal-space", "sync"])["outcome"], "nothing_to_do");
    pds.set_spaces(true);
    env.ok(&["--yes", "sets", "new", "--title", "Friday", "--date", "2026-10-03", "--notes", "warm-up"]);
    let out = env.ok(&["personal-space", "sync"]);
    assert!(out.contains("0 from your personal space, 1 to it"), "{out}");
    assert!(env.ok(&["personal-space", "sync"]).contains("Up to date"));
    assert_eq!(env.json(&["personal-space", "sync"])["outcome"], "nothing_to_do");
    env.ok(&["--yes", "sets", "new", "--title", "Saturday", "--date", "2026-10-04"]);
    assert_eq!(env.json(&["personal-space", "sync"])["outcome"], "applied");
    assert!(env.ok(&["personal-space", "status"]).contains("Last synced "));
    // What it says of itself, never the copies a sync keeps (every set's notes among them).
    let v = env.json(&["personal-space", "status"]);
    assert_eq!((&v["on"], &v["off"]), (&json!(true), &json!(["settings"])), "{v}");
    assert!(v["synced_at"].is_string() && !v.to_string().contains("warm-up"), "{v}");

    // Off for this account now, as the website says.
    pds.set_flags(&[(FLAG, false, 0)], &[]);
    env.ok(&["account", "flags", "--refresh"]);
    let err = env.fails(1, &["personal-space", "sync"]);
    assert!(err.contains("your personal space isn't available yet"), "{err}");
    let r = env.run(&["--json", "personal-space", "sync"]);
    let v: serde_json::Value = serde_json::from_str(&r.out).unwrap();
    assert_eq!((&v["error"]["reason"], &v["error"]["fields"]["flag"]), (&json!("unavailable"), &json!(FLAG)), "{v}");
}

#[test]
fn two_computers_changing_the_same_thing_wait_for_the_dj_to_choose() {
    let pds = MockPds::start();
    pds.set_account(DID, "dj.example.com");
    pds.set_flags(&[(FLAG, true, 0)], &[]);
    let (here, there) = (Env::new().with_directory(&pds.url), Env::new().with_directory(&pds.url));
    for env in [&here, &there] {
        sign_in(&env.vault, &pds.url, &PUBLISHING, json!({}));
        env.ok(&["personal-space", "on"]);
    }
    here.ok(&["--yes", "sets", "new", "--title", "Friday", "--date", "2026-10-03", "--notes", "first"]);
    here.ok(&["personal-space", "sync"]);
    assert!(there.ok(&["personal-space", "sync"]).contains("1 from your personal space, 0 to it"));

    let both_change = |mine: &str, theirs: &str| {
        here.ok(&["--yes", "sets", "edit", "last", "--notes", mine]);
        there.ok(&["--yes", "sets", "edit", "last", "--notes", theirs]);
        there.ok(&["personal-space", "sync"]);
    };
    both_change("here", "there");
    let out = here.exits(1, &["personal-space", "sync"]);
    assert!(out.contains("both sides changed notes"), "{out}");
    assert!(
        out.contains("Run `locallibrary personal-space sync --keep here` or `--keep personal-space` to choose."),
        "{out}"
    );
    // `--json` says why it exits 1.
    let v: serde_json::Value = serde_json::from_str(&here.exits(1, &["--json", "personal-space", "sync"])).unwrap();
    assert_eq!(v["outcome"], "conflict", "{v}");
    here.ok(&["personal-space", "sync", "--keep", "personal-space"]);
    assert_eq!(here.json(&["sets", "show", "last"])["notes"], "there");

    both_change("mine", "theirs");
    here.ok(&["personal-space", "sync", "--keep", "here"]);
    there.ok(&["personal-space", "sync"]);
    assert_eq!(there.json(&["sets", "show", "last"])["notes"], "mine");

    // A record a newer version wrote: said, and left alone.
    let odd = json!({ "$type": DRAFT, "set": "not json" });
    pds.put_space_record(&space(), DID, DRAFT, "3kaaaaaaaaaaa", Some(odd));
    let out = here.ok(&["personal-space", "sync"]);
    assert!(out.contains("sets/3kaaaaaaaaaaa: ") && out.contains("(left as it is; a newer locallibrary"), "{out}");
}

/// A library whose snapshot can't be read now (an analysis file gone from the vault) is left out
/// of the sync, which says so and goes on; once the file is back, the next sync reads it.
#[test]
fn a_library_the_vault_cant_read_now_is_left_out_and_said() {
    let pds = MockPds::start();
    pds.set_account(DID, "dj.example.com");
    pds.set_flags(&[(FLAG, true, 0)], &[]);
    let env = Env::new().with_directory(&pds.url);
    env.pulled("A");
    sign_in(&env.vault, &pds.url, &PUBLISHING, json!({}));
    env.ok(&["personal-space", "on"]);
    let vault = locallibrary::Vault::open(&env.vault).unwrap();
    let snapshot = vault.load_snapshot(&vault.exports().unwrap()[0].head.unwrap()).unwrap();
    let analysis = snapshot.files.iter().find(|f| f.path.contains("USBANLZ") && f.path.ends_with(".DAT")).unwrap();
    let object = vault.object_path(&analysis.hash.unwrap());
    let bytes = std::fs::read(&object).unwrap();
    std::fs::remove_file(&object).unwrap();

    let out = env.ok(&["personal-space", "sync"]);
    let said = line(&out, "prep of A: ");
    assert!(said.contains("(the personal space's copy stays; the next sync reads it again)"), "{out}");
    assert!(out.contains(" to it"), "the rest went: {out}");
    std::fs::write(&object, bytes).unwrap();
    let out = env.ok(&["personal-space", "sync"]);
    assert!(!out.contains("prep of A: "), "{out}");
}

#[test]
fn a_set_is_shared_with_managers_and_taken_back() {
    let pds = MockPds::start();
    pds.set_account(DID, "dj.example.com");
    pds.set_flags(&[(FLAG, true, 0)], &[]);
    let env = Env::new().with_directory(&pds.url);
    sign_in(&env.vault, &pds.url, &PUBLISHING, json!({}));
    let backstage = "at:space/did:plc:root/computer.localnetwork.space.backstage/3kperformer";
    pds.put_space_record(backstage, "did:plc:root", "computer.localnetwork.dj.setDraft", "x", None);
    env.ok(&["--yes", "sets", "new", "--title", "Friday", "--date", "2026-10-03"]);
    let performer = "at:space/did:plc:root/computer.localnetwork.space.performer/3kperformer";

    let out = env.ok(&["sets", "share", "last", "--performer", performer]);
    assert!(out.contains("with your managers") && out.contains("Shared set "), "{out}");
    assert_eq!(pds.space_records(backstage, DID, "computer.localnetwork.dj.setDraft").len(), 1);
    let out = env.ok(&["sets", "share", "last", "--performer", performer, "--stop"]);
    assert!(out.contains("is no longer shared with your managers"), "{out}");
    assert!(pds.space_records(backstage, DID, "computer.localnetwork.dj.setDraft").is_empty());
}

/// For any run of `personal-space on` and `off` (all of it or some kinds), edits of a set, sharing
/// it with managers and taking it back, and `sync` (keeping either side, or neither), each on
/// either of two computers: after each, `status` says what was turned on and off; each share says
/// what it did; a sync while it's off moves nothing; and one that meets a change both sides made
/// exits 1 naming it, until a sync keeps one side. Printed for people or as `--json`, each says
/// the same.
#[hegel::test(test_cases = 8)]
fn prop_the_personal_space_commands_say_what_they_did(tc: hegel::TestCase) {
    use std::collections::BTreeSet;

    use hegel::generators as gs;
    let pds = MockPds::start();
    pds.set_account(DID, "dj.example.com");
    pds.set_flags(&[(FLAG, true, 0)], &[]);
    let envs = [Env::new().with_directory(&pds.url), Env::new().with_directory(&pds.url)];
    let mut model = [(false, BTreeSet::<&str>::new()), (false, BTreeSet::new())];
    for env in &envs {
        sign_in(&env.vault, &pds.url, &PUBLISHING, json!({}));
    }
    let backstage = "at:space/did:plc:root/computer.localnetwork.space.backstage/3kperformer";
    pds.put_space_record(backstage, "did:plc:root", "computer.localnetwork.dj.setDraft", "x", None);
    envs[0].ok(&["--yes", "sets", "new", "--title", "Friday", "--date", "2026-10-03", "--notes", "first"]);
    let kinds = vec!["sets", "settings", "history", "playlists", "prep"];
    let steps: usize = tc.draw(gs::integers::<usize>().min_value(1).max_value(6));
    for _ in 0..steps {
        let who: usize = tc.draw(gs::sampled_from(vec![0usize, 1]));
        let (env, (on, off)) = (&envs[who], &mut model[who]);
        let json_out: bool = tc.draw(gs::booleans());
        match tc.draw(gs::sampled_from(vec!["on", "off", "edit", "share", "sync", "sync"])) {
            turn @ ("on" | "off") => {
                let named: Vec<&str> = tc.draw(gs::subsequences(kinds.clone()));
                env.ok(&[&["personal-space", turn], &named[..]].concat());
                match (named.is_empty(), turn == "on") {
                    (true, to) => *on = to,
                    (false, true) => {
                        *on = true;
                        for k in &named {
                            off.remove(k);
                        }
                    }
                    (false, false) => off.extend(named),
                }
            }
            "share" => {
                let stop: bool = tc.draw(gs::booleans());
                let performer = "at:space/did:plc:root/computer.localnetwork.space.performer/3kperformer";
                let mut args = vec!["sets", "share", "last", "--performer", performer];
                if stop {
                    args.push("--stop");
                }
                if env.run(&["sets", "show", "last"]).code == 0 {
                    let said = if stop { "is no longer shared with your managers" } else { "Shared set " };
                    let out = env.ok(&args);
                    assert!(out.contains(said), "{out}");
                }
            }
            "edit" => {
                let notes: &str = tc.draw(gs::sampled_from(vec!["first", "warm-up", "closing"]));
                if env.run(&["sets", "show", "last"]).code == 0 {
                    env.ok(&["--yes", "sets", "edit", "last", "--notes", notes]);
                }
            }
            _ => {
                let keep: Option<&str> = tc.draw(gs::optional(gs::sampled_from(vec!["here", "personal-space"])));
                let mut args = vec!["personal-space", "sync"];
                if let Some(keep) = keep {
                    args.extend(["--keep", keep]);
                }
                let r = env.run(&[&["--json"][..], &args].concat());
                let v: serde_json::Value = serde_json::from_str(&r.out).unwrap_or_else(|e| panic!("{e}: {}", r.out));
                let conflicts = v["conflicts"].as_array().map_or(0, Vec::len);
                assert_eq!(r.code, i32::from(conflicts > 0), "{v}");
                assert_eq!(conflicts > 0, v["outcome"] == "conflict", "{v}");
                if !*on {
                    assert_eq!(v["outcome"], "nothing_to_do", "{v}");
                    assert_eq!(v["skipped"], "off", "{v}");
                }
                if keep.is_some() {
                    assert_eq!(conflicts, 0, "a side was kept: {v}");
                }
                if !json_out && conflicts == 0 {
                    let out = env.ok(&args);
                    let said = if *on { "Up to date" } else { "The personal space is off." };
                    assert!(out.contains(said), "a second sync moves nothing: {out}");
                }
            }
        }
        // Whatever it did, `status` says what was turned on and off.
        let (env, (on, off)) = (&envs[who], &model[who]);
        if json_out {
            let v = env.json(&["personal-space"]);
            let said: BTreeSet<&str> = v["off"].as_array().unwrap().iter().map(|k| k.as_str().unwrap()).collect();
            assert_eq!((&v["on"], &said), (&json!(*on), off), "{v}");
        } else {
            let out = env.ok(&["personal-space", "status"]);
            assert_eq!(out.contains("Off. `locallibrary personal-space on`"), !*on, "{out}");
            for k in &kinds {
                let state = if off.contains(k) { "this computer only" } else { "kept there" };
                assert_eq!(out.contains(&format!("{k:<10} {state}")), *on, "{k}: {out}");
            }
        }
    }
}
