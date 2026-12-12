use chrono::NaiveDate;
use serde_json::json;
use uuid::Uuid;

use super::*;
use crate::atmosphere::personal_space::uri;
use crate::atmosphere::publish_scopes;
use crate::atmosphere::tests::mock_pds::{MockPds, allowed};
use crate::atmosphere::tests::save_session;
use crate::flags::{CACHE_FILE, Cache, Flag, Gates};
use crate::profile::ProfilePrefs;
use crate::sets::{Set, SetBook};
use crate::store::DriveRecord;

const DID: &str = "did:plc:abc";

/// A computer: its vault, signed in to the DJ's account on `pds`, with the release flag on.
fn computer(pds: &MockPds) -> (tempfile::TempDir, Store) {
    crate::testing::directory_on_this_thread(Some(pds.url.clone()));
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open_or_init(dir.path()).unwrap();
    pds.set_account(DID, "dj.example.com");
    save_session(dir.path(), DID, &pds.url, &allowed(&publish_scopes()).join(" "));
    flag(dir.path(), true);
    (dir, store)
}

/// The website's answer, as the flag check keeps it, with the personal space's flag `on`.
fn flag(root: &std::path::Path, on: bool) {
    let now = Utc::now();
    let gates = Gates { enabled: true, signed_out: on, everyone: on, percentage: 0, targeted: false };
    let flags = vec![Flag { key: flags::keys::ATMOSPHERE_PERSONAL_SPACE.into(), gates }];
    let cache = Cache { did: Some(DID.into()), fetched_at: Some(now), last_attempt_at: Some(now), flags };
    fsutil::write_json_atomic(&root.join(CACHE_FILE), &cache).unwrap();
}

fn new_set(store: &Store, notes: &str) -> String {
    let date = NaiveDate::from_ymd_opt(2026, 10, 3).unwrap();
    let id = crate::sets::new_id(date).unwrap();
    let mut book = SetBook::load(store).unwrap();
    let recording = Some(crate::sets::Recording { path: "/Users/dj/Music/set.wav".into(), report: None });
    let now = Utc::now();
    let set = Set {
        id: id.clone(),
        date,
        notes: Some(notes.into()),
        recording,
        created_at: now,
        updated_at: now,
        ..Set::default()
    };
    book.sets.push(set);
    book.save(store).unwrap();
    id
}

fn edit(store: &Store, id: &str, f: impl FnOnce(&mut Set)) {
    let mut book = SetBook::load(store).unwrap();
    f(book.sets.iter_mut().find(|s| s.id == id).unwrap());
    book.save(store).unwrap();
}

fn set(store: &Store, id: &str) -> Option<Set> {
    SetBook::load(store).unwrap().sets.into_iter().find(|s| s.id == id)
}

#[test]
fn nothing_reaches_the_space_until_the_flag_and_the_dj_both_say_so() {
    let pds = MockPds::start();
    let (dir, store) = computer(&pds);
    new_set(&store, "warm-up");
    assert_eq!(sync(&store, None).unwrap().skipped, Some(Skipped::Off));
    flag(dir.path(), false);
    turn(&store, true, &[]).unwrap();
    assert_eq!(sync(&store, None).unwrap().skipped, Some(Skipped::NotYet));
    assert!(pds.calls("com.atproto.space.getSpace").is_empty(), "nothing asked of the server");

    flag(dir.path(), true);
    let report = sync(&store, None).unwrap();
    assert_eq!((report.skipped, report.pushed.len()), (None, 1));

    // A server without spaces: it says so, and everything stays here.
    pds.set_spaces(false);
    assert_eq!(sync(&store, None).unwrap().skipped, Some(Skipped::NoSpaces));

    // Signing out forgets the flags too; on for everyone, it's still nobody's to sync.
    crate::atmosphere::logout(dir.path()).unwrap();
    assert_eq!(sync(&store, None).unwrap().skipped, Some(Skipped::NotYet));
    flag(dir.path(), true);
    assert_eq!(sync(&store, None).unwrap().skipped, Some(Skipped::NotSignedIn));
}

#[test]
fn sets_follow_the_dj_to_another_computer_without_this_ones_paths() {
    let pds = MockPds::start();
    let (_a, here) = computer(&pds);
    let (_b, there) = computer(&pds);
    turn(&here, true, &[]).unwrap();
    turn(&there, true, &[]).unwrap();
    let id = new_set(&here, "played after Sam");

    let report = sync(&here, None).unwrap();
    assert_eq!(report.pushed, vec![Moved { kind: Kind::Sets, key: id.clone(), removed: false }]);
    let record = pds.space_record(&uri(DID), DID, lexicon::DRAFT, &id).unwrap();
    assert!(!record["set"].as_str().unwrap().contains("set.wav"), "where the recording is stays here");

    let report = sync(&there, None).unwrap();
    assert_eq!(report.pulled, vec![Moved { kind: Kind::Sets, key: id.clone(), removed: false }]);
    let arrived = set(&there, &id).unwrap();
    assert_eq!((arrived.notes.as_deref(), arrived.recording), (Some("played after Sam"), None));
    // Nothing changed since: nothing moves.
    let again = sync(&there, None).unwrap();
    assert!(again.pulled.is_empty() && again.pushed.is_empty());

    // Each computer changes a different field: both changes stay, and this one keeps its recording.
    edit(&here, &id, |s| s.notes = Some("closing set".into()));
    edit(&there, &id, |s| s.title = Some("Friday".into()));
    sync(&here, None).unwrap();
    sync(&there, None).unwrap();
    sync(&here, None).unwrap();
    for store in [&here, &there] {
        let s = set(store, &id).unwrap();
        assert_eq!((s.notes.as_deref(), s.title.as_deref()), (Some("closing set"), Some("Friday")));
    }
    assert!(set(&here, &id).unwrap().recording.is_some());

    // Removed on one: removed on the other.
    let mut book = SetBook::load(&there).unwrap();
    book.sets.clear();
    book.save(&there).unwrap();
    sync(&there, None).unwrap();
    let report = sync(&here, None).unwrap();
    assert_eq!(report.pulled, vec![Moved { kind: Kind::Sets, key: id.clone(), removed: true }]);
    assert!(set(&here, &id).is_none());
    assert!(pds.space_records(&uri(DID), DID, lexicon::DRAFT).is_empty());
}

#[test]
fn a_record_both_changed_differently_waits_for_the_dj_to_choose() {
    let pds = MockPds::start();
    let (_a, here) = computer(&pds);
    let (_b, there) = computer(&pds);
    turn(&here, true, &[]).unwrap();
    turn(&there, true, &[]).unwrap();
    let id = new_set(&here, "first");
    sync(&here, None).unwrap();
    sync(&there, None).unwrap();
    edit(&here, &id, |s| s.notes = Some("here".into()));
    edit(&there, &id, |s| s.notes = Some("there".into()));
    sync(&there, None).unwrap();

    let report = sync(&here, None).unwrap();
    assert_eq!(report.conflicts, vec![Conflict { kind: Kind::Sets, key: id.clone(), fields: vec!["notes".into()] }]);
    assert_eq!(set(&here, &id).unwrap().notes.as_deref(), Some("here"), "left as it is");
    assert_eq!(sync(&here, None).unwrap().conflicts.len(), 1, "until the DJ chooses");

    let report = sync(&here, Some(Side::PersonalSpace)).unwrap();
    assert!(report.conflicts.is_empty());
    assert_eq!(set(&here, &id).unwrap().notes.as_deref(), Some("there"));

    edit(&here, &id, |s| s.notes = Some("mine".into()));
    edit(&there, &id, |s| s.notes = Some("theirs".into()));
    sync(&there, None).unwrap();
    sync(&here, Some(Side::Here)).unwrap();
    sync(&there, None).unwrap();
    assert_eq!(set(&there, &id).unwrap().notes.as_deref(), Some("mine"));
}

#[test]
fn a_record_this_version_cant_read_stays_as_it_is() {
    let pds = MockPds::start();
    let (_a, here) = computer(&pds);
    turn(&here, true, &[]).unwrap();
    sync(&here, None).unwrap();
    let odd = json!({ "$type": lexicon::DRAFT, "set": "not json" });
    pds.put_space_record(&uri(DID), DID, lexicon::DRAFT, "3kaaaaaaaaaaa", Some(odd.clone()));
    let report = sync(&here, None).unwrap();
    assert_eq!(report.unreadable.len(), 1);
    assert!(report.unreadable[0].starts_with("sets/3kaaaaaaaaaaa: "), "{:?}", report.unreadable);
    assert_eq!(pds.space_record(&uri(DID), DID, lexicon::DRAFT, "3kaaaaaaaaaaa"), Some(odd.clone()));

    // A set both sides have, changed there in a way this version can't read: neither side's copy
    // moves, even after it's changed here.
    let id = new_set(&here, "warm-up");
    sync(&here, None).unwrap();
    pds.put_space_record(&uri(DID), DID, lexicon::DRAFT, &id, Some(odd.clone()));
    edit(&here, &id, |s| s.notes = Some("closing".into()));
    let report = sync(&here, None).unwrap();
    assert!(report.pushed.is_empty() && report.pulled.is_empty() && report.conflicts.is_empty(), "{report:?}");
    assert_eq!(report.unreadable.len(), 2, "{:?}", report.unreadable);
    assert_eq!(set(&here, &id).unwrap().notes.as_deref(), Some("closing"));
    assert_eq!(pds.space_record(&uri(DID), DID, lexicon::DRAFT, &id), Some(odd));
}

#[test]
fn private_settings_follow_the_dj_and_drive_overrides_find_the_drive_by_id() {
    let pds = MockPds::start();
    let (_a, here) = computer(&pds);
    let (_b, there) = computer(&pds);
    turn(&here, true, &[]).unwrap();
    turn(&there, true, &[]).unwrap();
    let (sd, other) = (Uuid::new_v4(), Uuid::new_v4());
    let register = |store: &Store, id: Uuid, name: &str| {
        store
            .update_drives(|d| {
                d.insert(id, DriveRecord::new(id, name, "/Volumes/SD".into()));
                Ok(())
            })
            .unwrap()
    };
    register(&here, sd, "SD");
    let mut profile = here.settings_profile().unwrap();
    profile.set(Some((sd, "SD")), "quantize", "off").unwrap();
    profile.set(None, "quantize", "on").unwrap();
    here.save_settings_profile(&profile).unwrap();
    let prefs = ProfilePrefs { hidden: vec!["Artist - Dubplate".into()], ..ProfilePrefs::default() };
    prefs.save(&here).unwrap();
    crate::plugin::save_settings(&here, "sound", &[("bpm".to_string(), json!(124.5))].into()).unwrap();

    sync(&here, None).unwrap();
    let keys: Vec<String> = pds.space_records(&uri(DID), DID, lexicon::PREFERENCES).keys().cloned().collect();
    assert_eq!(keys, ["driveOverrides", "plugins", "profile"]);
    let record = pds.space_record(&uri(DID), DID, lexicon::PREFERENCES, "driveOverrides").unwrap();
    let values: Value = serde_json::from_str(record["values"].as_str().unwrap()).unwrap();
    assert_eq!(values, json!({ sd.to_string(): { "quantize": "off" } }), "by the drive's id");

    // This computer hasn't seen the drive: its overrides wait for it.
    sync(&there, None).unwrap();
    assert_eq!(ProfilePrefs::load(&there).unwrap().hidden, prefs.hidden);
    assert_eq!(crate::plugin::all_saved_settings(&there).unwrap()["sound"]["bpm"], json!(124.5));
    assert!(there.settings_profile().unwrap().drives.is_empty());
    assert!(there.settings_profile().unwrap().base.is_empty(), "My Settings themselves are a public record");
    assert!(sync(&there, None).unwrap().pushed.is_empty(), "waiting isn't a change");

    // Another drive of the same name isn't it; the drive itself, renamed, is.
    register(&there, other, "SD");
    sync(&there, None).unwrap();
    assert!(there.settings_profile().unwrap().drives.is_empty());
    register(&there, sd, "Gig SD");
    sync(&there, None).unwrap();
    let placed = there.settings_profile().unwrap();
    assert_eq!(placed.drives[&sd].values["quantize"], "off");
    assert_eq!(placed.drives[&sd].name, "Gig SD", "under the name this computer knows it by");
    assert!(Saved::load(&there).unwrap().waiting.is_empty());
    assert!(sync(&here, None).unwrap().pulled.is_empty(), "the same overrides, on the same drive");
}

/// What's this computer's stays here: a plugin's schedules, services, the capabilities agreed to
/// here and the player's keys, which another computer keeps its own of, and sign-in tokens, the
/// analyzer each role is read from and backups, which never go. A plugin's own settings travel.
#[test]
fn only_what_isnt_this_computers_goes_to_the_space() {
    let pds = MockPds::start();
    let (_a, here) = computer(&pds);
    let (_b, there) = computer(&pds);
    turn(&here, true, &[Kind::Settings]).unwrap();
    turn(&there, true, &[Kind::Settings]).unwrap();
    let kept = |pairs: &[(&str, Value)]| -> IndexMap<String, Value> {
        pairs.iter().map(|(k, v)| (k.to_string(), v.clone())).collect()
    };
    let mine = kept(&[
        ("loud", json!(true)),
        ("schedules.backup", json!(true)),
        ("services.watch", json!(true)),
        ("capabilities.library:delete-without-undo-copy", json!(true)),
        ("keys.analyze", json!("a")),
    ]);
    crate::plugin::save_settings(&here, "echo", &mine).unwrap();
    let theirs = kept(&[("schedules.backup", json!(false)), ("keys.analyze", json!("z"))]);
    crate::plugin::save_settings(&there, "echo", &theirs).unwrap();
    crate::plugin::save_host_settings(&here, &kept(&[("analysis.roles.recording", json!("musicbrainz.ids"))])).unwrap();
    // Where a secret setting is kept without a keychain.
    std::fs::create_dir_all(here.root().join("secrets/plugins")).unwrap();
    std::fs::write(here.root().join("secrets/plugins/echo.json"), r#"{"token":"s3cret-token"}"#).unwrap();
    std::fs::create_dir_all(here.root().join("backups")).unwrap();
    std::fs::write(here.root().join("backups/collection.zip"), b"PK").unwrap();

    sync(&here, None).unwrap();
    let sent = serde_json::to_string(&pds.space_records(&uri(DID), DID, lexicon::PREFERENCES)).unwrap();
    for never in ["schedules", "services", "capabilities", "keys.analyze", "analysis.roles", "s3cret", "collection.zip"]
    {
        assert!(!sent.contains(never), "{never} went: {sent}");
    }
    assert!(sent.contains("loud"), "{sent}");

    sync(&there, None).unwrap();
    let got = &crate::plugin::all_saved_settings(&there).unwrap()["echo"];
    assert_eq!(got, &kept(&[("schedules.backup", json!(false)), ("keys.analyze", json!("z")), ("loud", json!(true))]));
}

/// A record whose plugin id names another folder is refused and left as it is: nothing of it is
/// written, in the store or outside it, and the rest syncs.
#[test]
fn a_record_naming_another_folder_for_a_plugin_writes_nothing() {
    let pds = MockPds::start();
    let (dir, here) = computer(&pds);
    turn(&here, true, &[Kind::Settings]).unwrap();
    ProfilePrefs { headline: Some("House".into()), ..ProfilePrefs::default() }.save(&here).unwrap();
    let elsewhere = dir.path().join("elsewhere");
    for id in ["../x", "..", "a/b", elsewhere.to_str().unwrap(), ""] {
        let values = json!({ id: { "on": true } }).to_string();
        let record = json!({ "$type": lexicon::PREFERENCES, "values": values });
        pds.put_space_record(&uri(DID), DID, lexicon::PREFERENCES, "plugins", Some(record.clone()));
        let report = sync(&here, None).unwrap();
        assert!(report.unreadable.len() == 1, "{id:?}: {report:?}");
        assert!(report.unreadable[0].contains("isn't a plugin's id"), "{:?}", report.unreadable);
        for written in ["plugins", "x", "settings.json"].map(|f| here.root().join(f)).iter().chain([&elsewhere]) {
            assert!(!written.exists(), "{id:?}: {written:?}");
        }
        assert_eq!(pds.space_record(&uri(DID), DID, lexicon::PREFERENCES, "plugins"), Some(record));
    }
    assert!(pds.space_record(&uri(DID), DID, lexicon::PREFERENCES, "profile").is_some(), "the rest went");
}

/// What this computer can't tell is a plugin's own (text of one it doesn't have) isn't set here,
/// and stays in the space for the computer that has it, sync after sync.
#[test]
fn text_of_a_plugin_not_here_waits_and_stays_in_the_space() {
    let pds = MockPds::start();
    let (_a, here) = computer(&pds);
    turn(&here, true, &[Kind::Settings]).unwrap();
    let values = json!({ "backup": { "destination": "/theirs", "every_days": 3 } });
    let record = json!({ "$type": lexicon::PREFERENCES, "values": values.to_string() });
    pds.put_space_record(&uri(DID), DID, lexicon::PREFERENCES, "plugins", Some(record.clone()));
    for _ in 0..3 {
        sync(&here, None).unwrap();
        assert_eq!(
            crate::plugin::all_saved_settings(&here).unwrap()["backup"],
            [("every_days".into(), json!(3))].into()
        );
        assert_eq!(pds.space_record(&uri(DID), DID, lexicon::PREFERENCES, "plugins").as_ref(), Some(&record));
    }
    // Set here since, the rest of the plugin's goes beside it.
    crate::plugin::save_settings(&here, "backup", &[("every_days".into(), json!(5))].into()).unwrap();
    sync(&here, None).unwrap();
    let kept = pds.space_record(&uri(DID), DID, lexicon::PREFERENCES, "plugins").unwrap();
    let kept: Value = serde_json::from_str(kept["values"].as_str().unwrap()).unwrap();
    assert_eq!(kept, json!({ "backup": { "every_days": 5, "destination": "/theirs" } }));
}

/// The profile's choices, plugin settings and Automatically Restore Access follow the DJ, and
/// go on the other computer when they go here. An area only a newer version knows stays.
#[test]
fn a_settings_area_removed_here_goes_there_and_a_newer_versions_area_stays() {
    let pds = MockPds::start();
    let (_a, here) = computer(&pds);
    let (_b, there) = computer(&pds);
    turn(&here, true, &[]).unwrap();
    turn(&there, true, &[]).unwrap();
    ProfilePrefs { headline: Some("House".into()), ..ProfilePrefs::default() }.save(&here).unwrap();
    crate::plugin::save_settings(&here, "sound", &[("bpm".to_string(), json!(124.5))].into()).unwrap();
    let restore = vec![crate::plugin::AutoRestore { account: None, on: false }];
    crate::plugin::set_auto_restore(&here, restore.clone()).unwrap();
    sync(&here, None).unwrap();
    let newer = json!({ "$type": lexicon::PREFERENCES, "values": "{\"lighting\":\"dim\"}" });
    pds.put_space_record(&uri(DID), DID, lexicon::PREFERENCES, "lighting", Some(newer.clone()));

    sync(&there, None).unwrap();
    assert_eq!(ProfilePrefs::load(&there).unwrap().headline.as_deref(), Some("House"));
    assert_eq!(crate::plugin::all_saved_settings(&there).unwrap()["sound"]["bpm"], json!(124.5));
    assert_eq!(crate::plugin::auto_restore(&there).unwrap(), restore);

    fsutil::remove_if_exists(&here.root().join(crate::profile::PREFS_FILE)).unwrap();
    crate::plugin::save_settings(&here, "sound", &IndexMap::new()).unwrap();
    crate::plugin::set_auto_restore(&here, Vec::new()).unwrap();
    sync(&here, None).unwrap();
    sync(&there, None).unwrap();
    assert!(!there.root().join(crate::profile::PREFS_FILE).exists());
    assert!(crate::plugin::all_saved_settings(&there).unwrap().values().all(IndexMap::is_empty));
    assert!(crate::plugin::auto_restore(&there).unwrap().is_empty());

    for store in [&here, &there, &here] {
        sync(store, None).unwrap();
    }
    assert_eq!(pds.space_record(&uri(DID), DID, lexicon::PREFERENCES, "lighting"), Some(newer));
}

/// Labels and library names reach a vault copied from this one (the same snapshot and library
/// ids), and skip one that isn't, which leaves them in the space.
#[test]
fn snapshot_labels_and_library_names_apply_where_the_vault_has_the_same_ids() {
    let pds = MockPds::start();
    let (_a, here) = computer(&pds);
    let (_b, copy) = computer(&pds);
    let (_c, other) = computer(&pds);
    // Only settings: these snapshots are bare files, which the other kinds would read.
    for store in [&here, &copy, &other] {
        turn(store, true, &[]).unwrap();
        turn(store, false, &[Kind::Sets, Kind::History]).unwrap();
    }
    let (library, snapshot) = (Uuid::new_v4(), crate::hash::Hash::of(b"before NYE"));
    let now = Utc::now();
    let named = |name: &str| crate::store::LibraryRecord {
        id: library,
        name: name.into(),
        head: None,
        created: now,
        updated: now,
    };
    for (store, name) in [(&here, "Home"), (&copy, "Home")] {
        store.save_libraries(&[named(name)]).unwrap();
        let file = store.snapshot_path(&snapshot);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, "{}").unwrap();
    }
    here.add_label(&snapshot, "before NYE").unwrap();
    other.save_libraries(&[crate::store::LibraryRecord { id: Uuid::new_v4(), ..named("Laptop") }]).unwrap();

    sync(&here, None).unwrap();
    let report = sync(&copy, None).unwrap();
    assert!(report.conflicts.is_empty(), "{report:?}");
    assert_eq!(copy.libraries().unwrap()[0].name, "Home");
    assert_eq!(
        copy.labels().unwrap().iter().map(|l| (&l.name, l.snapshot)).collect::<Vec<_>>(),
        [(&"before NYE".to_string(), snapshot)]
    );

    // Another vault has neither: nothing applies there, and the space keeps both.
    sync(&other, None).unwrap();
    assert!(other.labels().unwrap().is_empty());
    assert_eq!(other.libraries().unwrap()[0].name, "Laptop");
    assert!(sync(&other, None).unwrap().pushed.is_empty(), "skipping isn't a change");
    let record = pds.space_record(&uri(DID), DID, lexicon::PREFERENCES, "vault").unwrap();
    let vault: Value = serde_json::from_str(record["values"].as_str().unwrap()).unwrap();
    assert_eq!(vault["libraries"][library.to_string()], "Home");
    assert_eq!(vault["libraries"].as_object().unwrap().len(), 2, "this vault's library joins them");
    assert!(vault["labels"]["before NYE"].is_string());

    // A label taken off on the copy comes off here; a library renamed here is renamed there.
    copy.remove_label("before NYE").unwrap();
    here.rename_library(library, "Club").unwrap();
    sync(&copy, None).unwrap();
    sync(&here, None).unwrap();
    sync(&copy, None).unwrap();
    assert!(here.labels().unwrap().is_empty());
    assert_eq!(copy.libraries().unwrap()[0].name, "Club");
}

#[test]
fn a_kind_turned_off_stays_on_this_computer() {
    let pds = MockPds::start();
    let (_a, here) = computer(&pds);
    turn(&here, true, &[]).unwrap();
    turn(&here, false, &[Kind::Sets]).unwrap();
    new_set(&here, "private");
    ProfilePrefs { headline: Some("House".into()), ..ProfilePrefs::default() }.save(&here).unwrap();
    let report = sync(&here, None).unwrap();
    assert_eq!(report.pushed, vec![Moved { kind: Kind::Settings, key: "profile".into(), removed: false }]);
    assert!(pds.space_records(&uri(DID), DID, lexicon::DRAFT).is_empty());

    let saved = turn(&here, true, &[Kind::Sets]).unwrap();
    assert!(saved.keeps(Kind::Sets) && saved.keeps(Kind::Settings));
    let saved = turn(&here, false, &[]).unwrap();
    assert!(!saved.keeps(Kind::Settings));
    assert_eq!(Kind::parse(" Sets").unwrap(), Kind::Sets);
    assert!(Kind::parse("cues").unwrap_err().to_string().contains("sets, settings"));
}

#[test]
fn another_account_starts_afresh() {
    let pds = MockPds::start();
    let (dir, here) = computer(&pds);
    turn(&here, true, &[]).unwrap();
    new_set(&here, "mine");
    sync(&here, None).unwrap();
    assert_eq!(Saved::load(&here).unwrap().did.as_deref(), Some(DID));
    let other = "did:plc:other";
    pds.set_account(other, "other.example.com");
    save_session(dir.path(), other, &pds.url, &allowed(&publish_scopes()).join(" "));
    let mut cache: Cache = fsutil::read_json(&dir.path().join(CACHE_FILE)).unwrap();
    cache.did = Some(other.into());
    fsutil::write_json_atomic(&dir.path().join(CACHE_FILE), &cache).unwrap();
    let report = sync(&here, None).unwrap();
    assert_eq!(report.pushed.len(), 1, "its space hasn't the set yet");
    assert_eq!(Saved::load(&here).unwrap().did.as_deref(), Some(other));
    assert_eq!(pds.space_records(&uri(other), other, lexicon::DRAFT).len(), 1);
}

/// An imported play log of two plays a minute apart, the first with an ISRC.
fn imported(store: &Store) -> String {
    let start = Utc::now() - chrono::TimeDelta::hours(3);
    let entry = |text: &str, isrc: &str| {
        let mut e = crate::sets::SetEntry::added(text);
        e.isrc = isrc.into();
        e.file = Some("/Contents/Artist/track.mp3".into());
        e
    };
    let play = |e, started, player: Option<&str>| crate::sets::TimedPlay {
        entry: e,
        started,
        stopped: None,
        player: player.map(String::from),
    };
    let mut closer = entry("Artist feat. Guest - Closer", "");
    closer.mix_name = "Extended Mix".into();
    let plays = vec![
        play(entry("Artist - Opener", "GBABC2600001"), start, None),
        play(closer, start + chrono::TimeDelta::minutes(1), Some("2")),
    ];
    let log = crate::sets::ImportedSession {
        id: "0123456789abcdef0123456789abcdef".into(),
        name: "Friday".into(),
        tool: "beat_link_trigger".into(),
        file: "/Users/dj/playlist.csv".into(),
        imported_at: Utc::now(),
        plays,
    };
    let mut book = SetBook::load(store).unwrap();
    book.imported.push(log.clone());
    book.save(store).unwrap();
    log.id
}

#[test]
fn play_history_has_a_copy_in_the_space_by_track_identity_and_no_paths() {
    let pds = MockPds::start();
    let (_a, here) = computer(&pds);
    let (_b, there) = computer(&pds);
    turn(&here, true, &[]).unwrap();
    turn(&there, true, &[]).unwrap();
    let id = imported(&here);
    let report = sync(&here, None).unwrap();
    assert_eq!(report.pushed, vec![Moved { kind: Kind::History, key: id.clone(), removed: false }]);
    let record = pds.space_record(&uri(DID), DID, lexicon::HISTORY, &id).unwrap();
    let text = record["history"].as_str().unwrap();
    assert!(!text.contains("/Contents") && !text.contains("playlist.csv"), "no paths: {text}");
    let history: Value = serde_json::from_str(text).unwrap();
    let said = (&history["name"], &history["source"], &history["exact"]);
    assert_eq!(said, (&json!("Friday"), &json!("beat_link_trigger"), &json!(true)));
    // Keyed as the published set keys it, mix name and all.
    let closer =
        loclib_model::identity::track_key(None, None, &["Artist", "Guest"], "Closer", Some("Extended Mix")).unwrap();
    assert_eq!(history["plays"], json!([{ "track": "isrc:GBABC2600001", "at": 0 }, { "track": closer, "at": 60 }]));

    // Dismissed on one computer, dismissed on the other.
    sync(&there, None).unwrap();
    let mut book = SetBook::load(&here).unwrap();
    book.dismissed.insert(id.clone());
    book.save(&here).unwrap();
    sync(&here, None).unwrap();
    let report = sync(&there, None).unwrap();
    assert_eq!(report.pulled, vec![Moved { kind: Kind::History, key: id.clone(), removed: false }]);
    assert!(SetBook::load(&there).unwrap().dismissed.contains(&id));

    // Gone from this vault: the space keeps its copy.
    let mut book = SetBook::load(&here).unwrap();
    book.imported.clear();
    book.save(&here).unwrap();
    let report = sync(&here, None).unwrap();
    assert!(report.pushed.is_empty() && report.pulled.is_empty(), "{report:?}");
    assert!(pds.space_record(&uri(DID), DID, lexicon::HISTORY, &id).is_some());
}

/// The record `key` of `collection` in the space, its content changed by `f` as a newer version
/// would.
fn newer(pds: &MockPds, collection: &str, field: &str, key: &str, f: impl FnOnce(&mut Value)) {
    let mut record = pds.space_record(&uri(DID), DID, collection, key).unwrap();
    let mut content: Value = serde_json::from_str(record[field].as_str().unwrap()).unwrap();
    f(&mut content);
    record[field] = content.to_string().into();
    pds.put_space_record(&uri(DID), DID, collection, key, Some(record));
}

/// The content of the record `key` of `collection` in the space.
fn there_now(pds: &MockPds, collection: &str, field: &str, key: &str) -> Value {
    let record = pds.space_record(&uri(DID), DID, collection, key).unwrap();
    serde_json::from_str(record[field].as_str().unwrap()).unwrap()
}

#[test]
fn what_a_newer_version_added_to_a_record_stays_in_it() {
    let pds = MockPds::start();
    let (_a, here) = computer(&pds);
    turn(&here, true, &[]).unwrap();
    let id = new_set(&here, "warm-up");
    let history = imported(&here);
    sync(&here, None).unwrap();
    newer(&pds, lexicon::DRAFT, "set", &id, |s| {
        s["mood"] = "late".into();
        s["notes"] = "from the newer one".into();
    });
    newer(&pds, lexicon::HISTORY, "history", &history, |h| {
        h["room"] = "main".into();
        h["plays"][1]["deck"] = 2.into();
    });

    sync(&here, None).unwrap();
    let report = sync(&here, None).unwrap();
    assert!(report.pushed.is_empty(), "nothing changed here: {report:?}");
    assert_eq!(set(&here, &id).unwrap().notes.as_deref(), Some("from the newer one"));

    // Changed here: the change goes, and what the newer version added stays.
    edit(&here, &id, |s| s.notes = Some("closing".into()));
    let mut book = SetBook::load(&here).unwrap();
    book.dismissed.insert(history.clone());
    book.save(&here).unwrap();
    let report = sync(&here, None).unwrap();
    assert_eq!(report.pushed.len(), 2, "{report:?}");
    let set = there_now(&pds, lexicon::DRAFT, "set", &id);
    assert_eq!((&set["notes"], &set["mood"]), (&json!("closing"), &json!("late")));
    let history = there_now(&pds, lexicon::HISTORY, "history", &history);
    assert_eq!((&history["dismissed"], &history["room"]), (&json!(true), &json!("main")));
    assert_eq!(history["plays"][1]["deck"], json!(2));
}

#[test]
fn what_a_newer_version_added_inside_a_set_stays_in_it() {
    let pds = MockPds::start();
    let (_a, here) = computer(&pds);
    turn(&here, true, &[]).unwrap();
    let id = new_set(&here, "warm-up");
    sync(&here, None).unwrap();
    newer(&pds, lexicon::DRAFT, "set", &id, |s| s["with"] = json!([{ "name": "Sam", "pronouns": "they" }]));

    sync(&here, None).unwrap();
    assert_eq!(set(&here, &id).unwrap().with[0].name, "Sam");

    edit(&here, &id, |s| s.notes = Some("closing".into()));
    sync(&here, None).unwrap();
    let set = there_now(&pds, lexicon::DRAFT, "set", &id);
    assert_eq!((&set["notes"], &set["with"][0]["pronouns"]), (&json!("closing"), &json!("they")));
}

#[test]
fn a_record_of_a_shape_this_version_cant_read_stops_nothing_else() {
    let pds = MockPds::start();
    let (_a, here) = computer(&pds);
    turn(&here, true, &[]).unwrap();
    let id = new_set(&here, "warm-up");
    sync(&here, None).unwrap();
    newer(&pds, lexicon::DRAFT, "set", &id, |s| s["date"] = json!({ "day": "2026-10-03" }));
    let odd = pds.space_record(&uri(DID), DID, lexicon::DRAFT, &id);
    let history = imported(&here);

    for _ in 0..2 {
        let report = sync(&here, None).unwrap();
        assert_eq!(report.unreadable.len(), 1, "{:?}", report.unreadable);
        assert!(report.unreadable[0].starts_with(&format!("sets/{id}: ")), "{:?}", report.unreadable);
    }
    assert!(pds.space_record(&uri(DID), DID, lexicon::HISTORY, &history).is_some(), "the history still went");
    assert_eq!(pds.space_record(&uri(DID), DID, lexicon::DRAFT, &id), odd, "left as it is");
    assert_eq!(set(&here, &id).unwrap().notes.as_deref(), Some("warm-up"));
}

#[test]
fn what_a_newer_version_added_to_the_profiles_choices_stays() {
    let pds = MockPds::start();
    let (_a, here) = computer(&pds);
    turn(&here, true, &[Kind::Settings]).unwrap();
    ProfilePrefs { headline: Some("House".into()), ..ProfilePrefs::default() }.save(&here).unwrap();
    sync(&here, None).unwrap();
    newer(&pds, lexicon::PREFERENCES, "values", "profile", |p| p["theme"] = "dark".into());

    sync(&here, None).unwrap();
    assert!(sync(&here, None).unwrap().pushed.is_empty(), "nothing changed here");
    ProfilePrefs { headline: Some("Techno".into()), ..ProfilePrefs::load(&here).unwrap() }.save(&here).unwrap();
    assert_eq!(sync(&here, None).unwrap().pushed.len(), 1);
    let profile = there_now(&pds, lexicon::PREFERENCES, "values", "profile");
    assert_eq!((&profile["headline"], &profile["theme"]), (&json!("Techno"), &json!("dark")));
}

#[test]
fn settings_this_version_cant_keep_stop_nothing_else() {
    let pds = MockPds::start();
    let (_a, here) = computer(&pds);
    turn(&here, true, &[]).unwrap();
    let drive = Uuid::new_v4();
    let areas = [
        ("driveOverrides", json!({ drive.to_string(): { "a newer setting": "on" } })),
        ("accounts", json!({ "on": true })),
        ("vault", json!({ "labels": { "gig": 1 } })),
    ];
    for (area, values) in &areas {
        let record = json!({ "$type": lexicon::PREFERENCES, "values": values.to_string() });
        pds.put_space_record(&uri(DID), DID, lexicon::PREFERENCES, area, Some(record));
    }
    let id = new_set(&here, "warm-up");

    for _ in 0..2 {
        let report = sync(&here, None).unwrap();
        assert_eq!(report.unreadable.len(), 3, "{:?}", report.unreadable);
    }
    for (area, values) in areas {
        assert_eq!(there_now(&pds, lexicon::PREFERENCES, "values", area), values, "{area} left as it is");
    }
    assert!(here.settings_profile().unwrap().drives.is_empty());
    assert!(pds.space_record(&uri(DID), DID, lexicon::DRAFT, &id).is_some(), "the sets still went");
}
