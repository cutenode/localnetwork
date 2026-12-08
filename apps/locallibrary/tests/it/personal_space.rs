//! `locallibrary personal-space`, against a pretend data server on 127.0.0.1 that keeps spaces
//! (standing in for the website's feature flags too): what it says at each step from off to
//! synced, how two computers' changes meet, a library the vault can't read now, and sharing a set
//! with a project's managers.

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

    let out = env.ok(&["personal-space"]);
    assert!(out.contains("Not available to this account yet.") && out.contains("Off. `locallibrary"), "{out}");
    let out = env.ok(&["personal-space", "on"]);
    assert!(out.contains("Not available to this account yet.") && out.contains("kept there"), "{out}");
    env.ok(&["personal-space", "off"]);

    pds.set_flags(&[(FLAG, true, 0)], &[]);
    env.ok(&["account", "flags", "--refresh"]);
    let out = env.ok(&["personal-space", "sync"]);
    assert!(out.contains("The personal space is off. `locallibrary personal-space on` turns it on."), "{out}");
    assert_eq!(env.json(&["personal-space", "sync"])["outcome"], "nothing_to_do");
    let out = env.ok(&["personal-space", "on"]);
    assert!(out.contains("kept there") && out.contains("Not synced yet"), "{out}");
    assert!(!out.contains("Not available"), "{out}");
    let out = env.ok(&["personal-space", "off", "settings"]);
    assert!(out.contains("settings   this computer only") && out.contains("sets       kept there"), "{out}");
    // A kind it doesn't keep is a mistake in the command, so a usage error.
    let err = env.fails(2, &["personal-space", "off", "cues"]);
    assert!(err.contains("\"cues\" isn't something the personal space keeps (sets, settings"), "{err}");
    let err = env.fails(1, &["personal-space", "sync"]);
    assert!(err.contains("not signed in to an Atmosphere account"), "{err}");

    sign_in(&env.store, &pds.url, &PUBLISHING, json!({}));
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
    assert_eq!((&v["available"], &v["on"], &v["off"]), (&json!(true), &json!(true), &json!(["settings"])), "{v}");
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
        sign_in(&env.store, &pds.url, &PUBLISHING, json!({}));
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
    sign_in(&env.store, &pds.url, &PUBLISHING, json!({}));
    env.ok(&["personal-space", "on"]);
    let store = locallibrary::Store::open(&env.store).unwrap();
    let snapshot = store.load_snapshot(&store.libraries().unwrap()[0].head.unwrap()).unwrap();
    let analysis = snapshot.files.iter().find(|f| f.path.contains("USBANLZ") && f.path.ends_with(".DAT")).unwrap();
    let object = store.object_path(&analysis.hash.unwrap());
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
    sign_in(&env.store, &pds.url, &PUBLISHING, json!({}));
    let backstage = "at:space/did:plc:root/computer.localnetwork.space.backstage/3kproject";
    pds.put_space_record(backstage, "did:plc:root", "computer.localnetwork.dj.setDraft", "x", None);
    env.ok(&["--yes", "sets", "new", "--title", "Friday", "--date", "2026-10-03"]);
    let project = "at://did:plc:root/computer.localnetwork.project/3kproject";

    let out = env.ok(&["sets", "share", "last", "--project", project]);
    assert!(out.contains("with your managers") && out.contains("Shared set "), "{out}");
    assert_eq!(pds.space_records(backstage, DID, "computer.localnetwork.dj.setDraft").len(), 1);
    let out = env.ok(&["sets", "share", "last", "--project", project, "--stop"]);
    assert!(out.contains("is no longer shared with your managers"), "{out}");
    assert!(pds.space_records(backstage, DID, "computer.localnetwork.dj.setDraft").is_empty());
}
