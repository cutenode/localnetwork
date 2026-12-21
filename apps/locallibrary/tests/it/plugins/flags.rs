//! Plugins left out while their flags say so (a manifest's `flag`, and `kill_switch`), as the
//! command line meets them: checked when a command first reaches a plugin, and only shown, from
//! what the flags cache last knew, by `plugin list`.

use chrono::TimeDelta;

use super::*;
use crate::mock_oauth::{Reply, Server};

/// A website that answers every request with a failure, counting them.
fn website() -> Server {
    Server::new(|_, _| Reply { status: 500, headers: Vec::new(), body: Vec::new() })
}

/// The flags cache in `env`'s vault (made if it isn't there): the website answered `age` ago,
/// saying `on` for everyone and every other flag off.
fn cached(env: &Env, age: TimeDelta, on: &[&str]) {
    locallibrary::Vault::open_or_init(&env.vault).unwrap();
    let flags: Vec<Value> = on
        .iter()
        .map(|key| json!({ "key": key, "enabled": true, "signedOut": true, "everyone": true, "percentage": 0, "targeted": false }))
        .collect();
    let cache = json!({ "did": null, "fetched_at": loclib_model::timestamp::now() - age, "last_attempt_at": null, "flags": flags });
    std::fs::write(env.vault.join("flags.json"), cache.to_string()).unwrap();
}

/// `plugin list` says which plugins their flags hold back as the cache last knew, however old
/// that is, and never asks the website: a stale cache makes no request.
#[test]
fn plugin_list_shows_what_the_flags_cache_last_knew_without_asking() {
    let site = website();
    let env = Env::new().with_directory(&site.url);
    cached(&env, TimeDelta::hours(3), &["youtubeDestination", "pauseMusicbrainzLookups"]);
    let listed = env.json(&["plugin", "list"])["result"].take();
    let held = |id: &str| listed.as_array().unwrap().iter().find(|p| p["id"] == id).unwrap()["held_back"].clone();
    assert_eq!(held("youtube"), Value::Null, "its flag is on");
    assert_eq!(held("mixcloud"), json!("not available yet (its flag mixcloudDestination is off, as last known)"));
    assert_eq!(
        held("musicbrainz"),
        json!("paused for now (its kill switch pauseMusicbrainzLookups is on, as last known)")
    );
    assert_eq!(held("interop"), Value::Null, "it names no flag");
    let text = env.ok(&["plugin", "list"]);
    assert!(text.contains("not available yet (its flag soundcloudDestination is off, as last known)"), "{text}");
    assert!(site.got().is_empty(), "the website was asked: {:?}", site.got().len());
}

/// A destination whose flag is off is held back when publishing reaches it, saying so; with no
/// flags cache every flag is off.
#[test]
fn a_destination_held_back_by_its_flag_says_it_isnt_available_yet() {
    let site = website();
    let env = Env::new().with_directory(&site.url);
    env.pulled("A");
    let recording = env.outside("friday.wav");
    std::fs::write(&recording, b"RIFF").unwrap();
    let at = "2026-10-03T23:00:00Z";
    let set = json!({
        "id": "3m4n5o6p7q8r9", "title": "Friday", "date": "2026-10-03", "recording": { "path": recording },
        "tracks": [], "created_at": at, "updated_at": at,
    });
    std::fs::write(env.vault.join("sets.json"), json!({ "sets": [set] }).to_string()).unwrap();
    let r = env.run(&["--yes", "sets", "publish", "Friday", "--to", "youtube:video"]);
    assert_ne!(r.code, 0, "{}", r.out);
    assert!(r.err.contains("the youtube plugin isn't available yet (its flag youtubeDestination is off)"), "{}", r.err);
}

/// With `pauseMusicbrainzLookups` on in a fresh cache, fetching cover art from the cover art
/// plugin is refused before it's started: it makes no request.
#[test]
fn a_paused_plugin_makes_no_request() {
    let site = website();
    let env = Env::new().with_directory(&site.url);
    env.demo("USB");
    cached(&env, TimeDelta::minutes(1), &["pauseMusicbrainzLookups"]);
    let r = env.run(&["--yes", "art", "fetch", "USB", "--from", "coverart"]);
    // A provider failing is a warning, which comes on either stream.
    let said = format!("{}{}", r.out, r.err);
    assert!(
        said.contains("the coverart plugin is paused for now (its kill switch pauseMusicbrainzLookups is on)"),
        "{said}"
    );
    assert!(site.got().is_empty(), "the website was asked: {:?}", site.got().len());
}

/// rekordbox-backup waits on `rekordboxBackup`: with no flags cache, `collection backup` says it
/// isn't available yet, before anything is copied.
#[test]
fn rekordbox_backup_waits_on_its_flag() {
    let site = website();
    let env = Env::new().with_directory(&site.url);
    locallibrary::Vault::open_or_init(&env.vault).unwrap();
    let r = env.run(&["--yes", "collection", "backup"]);
    assert_ne!(r.code, 0, "{}", r.out);
    let off = "the rekordbox-backup plugin isn't available yet (its flag rekordboxBackup is off)";
    assert!(r.err.contains(off), "{}", r.err);
}
