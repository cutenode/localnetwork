use chrono::NaiveDate;
use serde_json::{Map, json};
use uuid::Uuid;

use super::*;
use crate::atmosphere::personal_space::uri;
use crate::atmosphere::publish_scopes;
use crate::atmosphere::tests::mock_pds::{MockPds, allowed};
use crate::atmosphere::tests::save_session;
use crate::flags::{CACHE_FILE, Cache, Flag, Gates};
use crate::profile::ProfilePrefs;
use crate::sets::{Set, SetBook};
use crate::vault::DriveRecord;

const DID: &str = "did:plc:abc";

/// A computer: its vault, signed in to the DJ's account on `pds`, with the release flag on.
fn computer(pds: &MockPds) -> (tempfile::TempDir, Vault) {
    crate::testing::directory_on_this_thread(Some(pds.url.clone()));
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path()).unwrap();
    pds.set_account(DID, "dj.example.com");
    save_session(dir.path(), DID, &pds.url, &allowed(&publish_scopes()).join(" "));
    flag(dir.path(), true);
    (dir, vault)
}

/// The website's answer, as the flag check keeps it, with the personal space's flag `on`.
fn flag(root: &std::path::Path, on: bool) {
    let now = loclib_model::timestamp::now();
    let gates = Gates { enabled: true, signed_out: on, everyone: on, percentage: 0, targeted: false };
    let flags = vec![Flag { key: flags::keys::ATMOSPHERE_PERSONAL_SPACE.into(), gates }];
    let cache = Cache { did: Some(DID.into()), fetched_at: Some(now), last_attempt_at: Some(now), flags };
    fsutil::write_json_atomic(&root.join(CACHE_FILE), &cache).unwrap();
}

fn new_set(vault: &Vault, notes: &str) -> String {
    let date = NaiveDate::from_ymd_opt(2026, 10, 3).unwrap();
    let id = crate::sets::new_id(date).unwrap();
    let mut book = SetBook::load(vault).unwrap();
    let recording = Some(crate::sets::Recording { path: "/Users/dj/Music/set.wav".into(), report: None });
    let now = loclib_model::timestamp::now();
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
    book.save(vault).unwrap();
    id
}

fn edit(vault: &Vault, id: &str, f: impl FnOnce(&mut Set)) {
    let mut book = SetBook::load(vault).unwrap();
    f(book.sets.iter_mut().find(|s| s.id == id).unwrap());
    book.save(vault).unwrap();
}

fn set(vault: &Vault, id: &str) -> Option<Set> {
    SetBook::load(vault).unwrap().sets.into_iter().find(|s| s.id == id)
}

#[test]
fn nothing_reaches_the_space_until_the_flag_and_the_dj_both_say_so() {
    let pds = MockPds::start();
    let (dir, vault) = computer(&pds);
    new_set(&vault, "warm-up");
    assert_eq!(sync(&vault, None).unwrap().skipped, Some(Skipped::Off));
    flag(dir.path(), false);
    turn(&vault, true, &[]).unwrap();
    let err = sync(&vault, None).unwrap_err();
    assert_eq!(err.reason(), Some(crate::error::Reason::Unavailable), "{err}");
    assert_eq!(err.to_string(), "your personal space isn't available yet");
    assert!(pds.calls("com.atproto.space.getSpace").is_empty(), "nothing asked of the server");

    flag(dir.path(), true);
    let report = sync(&vault, None).unwrap();
    assert_eq!((report.skipped, report.pushed.len()), (None, 1));

    // A server without spaces: it says so, and everything stays here.
    pds.set_spaces(false);
    assert_eq!(sync(&vault, None).unwrap().skipped, Some(Skipped::NoSpaces));

    // Signing out forgets the flags too; on for everyone, it's still nobody's to sync.
    crate::atmosphere::logout(dir.path()).unwrap();
    let err = sync(&vault, None).unwrap_err();
    assert_eq!(err.reason(), Some(crate::error::Reason::Unavailable), "{err}");
    flag(dir.path(), true);
    let err = sync(&vault, None).unwrap_err();
    assert_eq!(err.reason(), Some(crate::error::Reason::NotSignedIn), "{err}");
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
    for vault in [&here, &there] {
        let s = set(vault, &id).unwrap();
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
    let register = |vault: &Vault, id: Uuid, name: &str| {
        vault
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
/// analyzer each role is read from and undo copies, which never go. A plugin's own settings travel.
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
    std::fs::create_dir_all(here.root().join("undo-copies")).unwrap();
    std::fs::write(here.root().join("undo-copies/collection.zip"), b"PK").unwrap();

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
/// written, in the vault or outside it, and the rest syncs.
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

    for vault in [&here, &there, &here] {
        sync(vault, None).unwrap();
    }
    assert_eq!(pds.space_record(&uri(DID), DID, lexicon::PREFERENCES, "lighting"), Some(newer));
}

/// Labels and export names reach a vault copied from this one (the same snapshot and library
/// ids), and skip one that isn't, which leaves them in the space.
#[test]
fn snapshot_labels_and_library_names_apply_where_the_vault_has_the_same_ids() {
    let pds = MockPds::start();
    let (_a, here) = computer(&pds);
    let (_b, copy) = computer(&pds);
    let (_c, other) = computer(&pds);
    // Only settings: these snapshots are bare files, which the other kinds would read.
    for vault in [&here, &copy, &other] {
        turn(vault, true, &[]).unwrap();
        turn(vault, false, &[Kind::Sets, Kind::History, Kind::Playlists, Kind::Prep]).unwrap();
    }
    let (library, snapshot) = (Uuid::new_v4(), crate::hash::Hash::of(b"before NYE"));
    let now = loclib_model::timestamp::now();
    let named = |name: &str| crate::vault::ExportRecord {
        id: library,
        name: name.into(),
        head: None,
        created: now,
        updated: now,
    };
    for (vault, name) in [(&here, "Home"), (&copy, "Home")] {
        vault.save_exports(&[named(name)]).unwrap();
        let file = vault.snapshot_path(&snapshot);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, "{}").unwrap();
    }
    here.add_label(&snapshot, "before NYE").unwrap();
    other.save_exports(&[crate::vault::ExportRecord { id: Uuid::new_v4(), ..named("Laptop") }]).unwrap();

    sync(&here, None).unwrap();
    let report = sync(&copy, None).unwrap();
    assert!(report.conflicts.is_empty(), "{report:?}");
    assert_eq!(copy.exports().unwrap()[0].name, "Home");
    assert_eq!(
        copy.labels().unwrap().iter().map(|l| (&l.name, l.snapshot)).collect::<Vec<_>>(),
        [(&"before NYE".to_string(), snapshot)]
    );

    // Another vault has neither: nothing applies there, and the space keeps both.
    sync(&other, None).unwrap();
    assert!(other.labels().unwrap().is_empty());
    assert_eq!(other.exports().unwrap()[0].name, "Laptop");
    assert!(sync(&other, None).unwrap().pushed.is_empty(), "skipping isn't a change");
    let record = pds.space_record(&uri(DID), DID, lexicon::PREFERENCES, "vault").unwrap();
    let vault: Value = serde_json::from_str(record["values"].as_str().unwrap()).unwrap();
    assert_eq!(vault["exports"][library.to_string()], "Home");
    assert_eq!(vault["exports"].as_object().unwrap().len(), 2, "this vault's export joins them");
    assert!(vault["labels"]["before NYE"].is_string());

    // A label taken off on the copy comes off here; a library renamed here is renamed there.
    copy.remove_label("before NYE").unwrap();
    here.rename_export(library, "Club").unwrap();
    sync(&copy, None).unwrap();
    sync(&here, None).unwrap();
    sync(&copy, None).unwrap();
    assert!(here.labels().unwrap().is_empty());
    assert_eq!(copy.exports().unwrap()[0].name, "Club");
}

#[test]
fn a_set_shared_with_managers_is_a_copy_in_the_projects_backstage() {
    let pds = MockPds::start();
    let (dir, vault) = computer(&pds);
    let id = new_set(&vault, "check the second transition");
    let project = "at://did:plc:root/computer.localnetwork.project/3kproject";
    let backstage = "at:space/did:plc:root/computer.localnetwork.space.backstage/3kproject";
    // The root holds the backstage; the DJ, a manager, writes their own repo in it.
    pds.put_space_record(backstage, "did:plc:root", lexicon::SET_DRAFT, "x", None);

    let shared = share::share(&vault, "last", project).unwrap();
    assert_eq!((shared.set.as_str(), shared.backstage.as_str(), shared.removed), (id.as_str(), backstage, false));
    let draft = pds.space_record(backstage, DID, lexicon::SET_DRAFT, &id).unwrap();
    assert_eq!(draft["set"]["$type"], lexicon::SET);
    assert_eq!(draft["notes"], "check the second transition");
    assert!(!draft.to_string().contains("set.wav"), "where the recording is stays here");
    assert!(pds.space_records(&uri(DID), DID, lexicon::DRAFT).is_empty(), "the personal space isn't touched");

    let removed = share::unshare(&vault, &id, project).unwrap();
    assert!(removed.removed);
    assert!(pds.space_record(backstage, DID, lexicon::SET_DRAFT, &id).is_none());

    let err = share::share(&vault, "last", "at://did:plc:root/computer.localnetwork.epk/3k").unwrap_err();
    assert!(err.to_string().contains("isn't a project's at:// URI"), "{err}");
    flag(dir.path(), false);
    let err = share::share(&vault, "last", project).unwrap_err();
    assert_eq!(err.reason(), Some(crate::error::Reason::Unavailable), "{err}");
    assert_eq!(err.detail().fields["flag"], crate::flags::keys::ATMOSPHERE_PERSONAL_SPACE, "{err}");
    assert_eq!(err.to_string(), "sharing sets with your managers isn't available yet");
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

#[test]
fn smart_playlists_follow_the_dj_keeping_their_order() {
    let pds = MockPds::start();
    let (_a, here) = computer(&pds);
    let (_b, there) = computer(&pds);
    turn(&here, true, &[]).unwrap();
    turn(&there, true, &[]).unwrap();
    let rule = |path: &str, filter: &str| crate::smart::SmartPlaylist {
        path: path.into(),
        filter: filter.into(),
        sort: None,
        limit: Some(50),
        drives: Vec::new(),
    };
    let save = |vault: &Vault, rules: Vec<crate::smart::SmartPlaylist>| {
        let mut smart = vault.smart_playlists().unwrap();
        smart.playlists = rules;
        vault.save_smart_playlists(&smart).unwrap();
    };
    save(&here, vec![rule("Smart/Peak time", "bpm:126-132"), rule("Smart/Warm-up", "bpm:118-124")]);
    sync(&here, None).unwrap();
    assert_eq!(pds.space_records(&uri(DID), DID, lexicon::SPACE_PLAYLIST).len(), 2);
    sync(&there, None).unwrap();
    assert_eq!(there.smart_playlists().unwrap(), here.smart_playlists().unwrap());

    // Changed on one computer: changed in place on the other. Removed: removed.
    save(&there, vec![rule("Smart/Peak time", "bpm:128-134")]);
    sync(&there, None).unwrap();
    let report = sync(&here, None).unwrap();
    assert_eq!(report.pulled.len(), 2, "{report:?}");
    assert_eq!(here.smart_playlists().unwrap().playlists, vec![rule("Smart/Peak time", "bpm:128-134")]);

    // A newer version's field stays in the rule; a rule this version can't read stops nothing.
    let key = pds.space_records(&uri(DID), DID, lexicon::SPACE_PLAYLIST).keys().next().unwrap().clone();
    newer(&pds, lexicon::SPACE_PLAYLIST, "playlist", &key, |r| r["shuffle"] = true.into());
    sync(&here, None).unwrap();
    save(&here, vec![rule("Smart/Peak time", "bpm:130-136")]);
    sync(&here, None).unwrap();
    let kept = there_now(&pds, lexicon::SPACE_PLAYLIST, "playlist", &key);
    assert_eq!((&kept["filter"], &kept["shuffle"]), (&json!("bpm:130-136"), &json!(true)));
    newer(&pds, lexicon::SPACE_PLAYLIST, "playlist", &key, |r| r["limit"] = "fifty".into());
    for _ in 0..2 {
        assert_eq!(sync(&here, None).unwrap().unreadable.len(), 1);
    }
}

/// rekordcrate's demo export: tracks rated and coloured, no playlists.
const DEMO_PDB: &str = "tests/fixtures/rekordcrate/demo_tracks/PIONEER/rekordbox/export.pdb";
/// rekordbox-pdb's twelve-track export with a playlist.
const PLAYLIST_PDB: &str = "../../vendor/rekordbox-pdb/tests/data/bigger-export.pdb";

fn fixture(pdb: &str) -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(pdb)
}

/// `track`'s identity key, as a set it's in would be published with it (no MusicBrainz IDs).
fn key(track: &crate::model::Track) -> Option<String> {
    crate::sets::SetEntry::from_track(track, crate::sets::EntryOrigin::Added, None).track_key()
}

/// Each of `lib`'s tracks' keys ([`key`]), by track id.
fn keys(lib: &crate::model::Library) -> exports::Keys {
    lib.tracks.iter().filter_map(|t| Some((t.id, key(t)?))).collect()
}

/// A library in `vault` whose latest snapshot holds the export `pdb`, as `message` saved it.
fn library_with_snapshot(vault: &Vault, pdb: &str, message: &str) -> (Uuid, crate::hash::Hash) {
    let bytes = std::fs::read(fixture(pdb)).unwrap();
    let hash = vault.import_bytes(&bytes).unwrap();
    let library = match vault.exports().unwrap().first() {
        Some(l) => l.id,
        None => vault.create_export("Home").unwrap().id,
    };
    let entry = crate::tree::FileEntry {
        path: crate::paths::EXPORT_PDB.into(),
        size: bytes.len() as u64,
        mtime: 0,
        class: crate::paths::FileClass::Database,
        hash: Some(hash),
    };
    let snapshot = vault
        .save_snapshot(crate::vault::Snapshot {
            id: crate::hash::Hash::of(b""),
            export_id: library,
            parents: vec![],
            created: loclib_model::timestamp::now(),
            message: Some(message.into()),
            source: None,
            fingerprint: crate::hash::Hash::of(message.as_bytes()),
            summary: Default::default(),
            lineage: vec![],
            files: vec![entry],
        })
        .unwrap();
    vault.set_head(library, snapshot.id).unwrap();
    (library, snapshot.id)
}

#[test]
fn playlists_in_a_library_are_kept_by_track_identity_and_never_written_to_a_drive() {
    let pds = MockPds::start();
    let (_a, here) = computer(&pds);
    let (_b, there) = computer(&pds);
    turn(&here, true, &[]).unwrap();
    turn(&there, true, &[]).unwrap();
    let (library, _) = library_with_snapshot(&here, PLAYLIST_PDB, "pulled");
    let key = format!("export.{library}");

    let report = sync(&here, None).unwrap();
    assert!(report.pushed.contains(&Moved { kind: Kind::Playlists, key: key.clone(), removed: false }), "{report:?}");
    let record = pds.space_record(&uri(DID), DID, lexicon::SPACE_PLAYLIST, &key).unwrap();
    let text = record["playlist"].as_str().unwrap();
    assert!(!text.contains("/Contents"), "no paths: {text}");
    let kept: Value = serde_json::from_str(text).unwrap();
    assert_eq!(kept["export"], "Home");
    let lists = kept["playlists"].as_array().unwrap();
    assert!(!lists.is_empty());
    let lib = crate::pdb::read_library(&fixture(PLAYLIST_PDB)).unwrap();
    assert_eq!(kept, playlists::library_content("Home", &lib, &keys(&lib)));
    let first = lib.playlists.iter().find(|p| !p.is_folder && lib.playlist_path(p.id) == lists[0]["path"]).unwrap();
    assert_eq!(lists[0]["tracks"].as_array().unwrap().len(), lib.tracks_by_id(&first.track_ids).len());
    let keys: Vec<&Value> = lists.iter().flat_map(|l| l["tracks"].as_array().unwrap()).collect();
    assert!(
        keys.iter()
            .all(|t| t.is_null() || t.as_str().is_some_and(|k| k.starts_with("name:") || k.starts_with("isrc:")))
    );
    assert!(keys.iter().any(|t| t.is_string()), "{keys:?}");

    // Another computer without the library keeps the copy and writes nothing anywhere.
    sync(&there, None).unwrap();
    assert!(there.exports().unwrap().is_empty());
    assert!(sync(&there, None).unwrap().pushed.is_empty());

    // A newer snapshot of the same export reads the same playlists: nothing to send.
    library_with_snapshot(&here, PLAYLIST_PDB, "pulled again");
    assert!(sync(&here, None).unwrap().pushed.is_empty());
}

/// A big library's prep fits what the data server takes: 100,000 tracks prepped as a DJ preps
/// them (8 hot cues, 4 memory cues and 2 loops, rating, colour, comment, My Tags) spread over as
/// many records as it takes, each track once, none bigger in a request than a record may be.
#[test]
fn the_prep_of_a_big_library_fits_in_the_requests_the_data_server_takes() {
    use crate::atmosphere::personal_space::{BODY_BYTES, RECORD_BYTES};
    let cue = |hot: Option<u8>, at: u32, looped: bool| {
        json!({
            "hot_cue": hot,
            "start_ms": 123_456 + at,
            "end_ms": looped.then_some(131_456 + at),
            "comment": "Drop",
            "color": [255, 0, 128],
            "color_id": 1,
            "loop_beats": looped.then_some([4, 1]),
            "active_loop": false,
        })
    };
    let cues: Vec<Value> = (0..8u8)
        .map(|n| cue(Some(n), u32::from(n) * 16_000, false))
        .chain((0..4).map(|n| cue(None, n * 30_000, false)))
        .chain((0..2).map(|n| cue(None, n * 60_000, true)))
        .collect();
    let prepped = json!({
        "cues": cues,
        "rating": 5,
        "colour": 3,
        "comment": "Peak time, big room, mix out on the break",
        "tags": ["Genre/Techno", "Venue/Booth", "Mood/Dark"],
    });
    let tracks: IndexMap<String, Value> =
        (0..100_000).map(|i| (format!("isrc:GBAHT17{i:05}"), prepped.clone())).collect();
    let records = prep::batched("export.x", "Home", tracks);
    let sent = |r: &Value| serde_json::to_string(&Value::String(r.to_string())).unwrap().len();
    let sizes: Vec<usize> = records.values().map(sent).collect();
    let (biggest, all) = (sizes.iter().max().copied().unwrap(), sizes.iter().sum::<usize>());
    eprintln!("{} records, the biggest {biggest} bytes in a request, {all} in all", records.len());
    assert!(biggest <= RECORD_BYTES && RECORD_BYTES < BODY_BYTES, "{biggest}");
    assert!(records.len() > prep::BATCHES, "64 aren't enough: {}", records.len());
    let held: usize = records.values().map(|r| r["tracks"].as_object().unwrap().len()).sum();
    assert_eq!(held, 100_000, "each track once");
    // A small library stays in 64 at most.
    let few: IndexMap<String, Value> = (0..1_000).map(|i| (format!("isrc:GBAHT17{i:05}"), prepped.clone())).collect();
    assert!(prep::batched("export.x", "Home", few).len() <= prep::BATCHES);
}

/// A track whose file is tagged with its recording's MusicBrainz ID goes by it in the personal
/// space, as in a set it's published in: one key for it everywhere.
#[test]
fn a_tagged_track_goes_by_its_musicbrainz_id_as_when_published() {
    use lofty::config::WriteOptions;
    use lofty::tag::{ItemKey, Tag, TagExt, TagType};
    let pds = MockPds::start();
    let (dir, here) = computer(&pds);
    turn(&here, true, &[]).unwrap();
    let lib = crate::pdb::read_library(&fixture(PLAYLIST_PDB)).unwrap();
    let list = lib.playlists.iter().find(|p| !p.is_folder && !p.track_ids.is_empty()).unwrap();
    let track = lib.tracks_by_id(&list.track_ids)[0].clone();
    let (library, head) = library_with_snapshot(&here, PLAYLIST_PDB, "pulled");
    // Its file in the vault, as a pull keeps it, tagged as MusicBrainz Picard tags one.
    let id = Uuid::from_u128(7);
    let wav = dir.path().join("tagged.wav");
    std::fs::write(&wav, crate::probe::tests::wav(8_000, 16, 0.25)).unwrap();
    let mut tag = Tag::new(TagType::Id3v2);
    tag.insert_text(ItemKey::MusicBrainzRecordingId, id.to_string());
    tag.save_to_path(&wav, WriteOptions::default()).unwrap();
    let hash = here.import_file(&wav, None, &crate::Ctx::silent()).unwrap().0;
    let mut snapshot = here.load_snapshot(&head).unwrap();
    snapshot.files.push(crate::tree::FileEntry {
        path: track.file_path.trim_start_matches('/').into(),
        size: 0,
        mtime: 0,
        class: crate::paths::FileClass::Audio,
        hash: Some(hash),
    });
    fsutil::write_json_atomic(&here.snapshot_path(&head), &snapshot).unwrap();

    sync(&here, None).unwrap();
    let record = pds.space_record(&uri(DID), DID, lexicon::SPACE_PLAYLIST, &format!("export.{library}")).unwrap();
    let kept: Value = serde_json::from_str(record["playlist"].as_str().unwrap()).unwrap();
    let path = lib.playlist_path(list.id);
    let listed = kept["playlists"].as_array().unwrap().iter().find(|p| p["path"] == path.as_str()).unwrap();
    assert_eq!(listed["tracks"][0], format!("mbid:{id}"), "{listed}");
    let mut published = crate::sets::SetEntry::from_track(&track, crate::sets::EntryOrigin::Added, None);
    published.musicbrainz.recording = Some(id);
    assert_eq!(listed["tracks"][0], published.track_key().unwrap(), "as its published set keys it");
}

#[test]
fn track_prep_is_batched_by_track_identity_and_follows_a_newer_snapshot() {
    let pds = MockPds::start();
    let (_a, here) = computer(&pds);
    turn(&here, true, &[]).unwrap();
    let (library, _) = library_with_snapshot(&here, DEMO_PDB, "pulled");
    let lib = crate::pdb::read_library(&fixture(DEMO_PDB)).unwrap();
    sync(&here, None).unwrap();
    let records = pds.space_records(&uri(DID), DID, lexicon::PREP);
    let prefix = format!("export.{library}.");
    assert!(
        records
            .keys()
            .all(|k| k.strip_prefix(&prefix).is_some_and(|n| n.parse::<usize>().is_ok_and(|n| n < prep::BATCHES)))
    );
    // Every track with a rating, colour or comment is kept once, by its key, and nothing has a path.
    let mut kept = Map::new();
    for record in records.values() {
        let text = record["prep"].as_str().unwrap();
        assert!(!text.contains("/Contents") && !text.contains("USBANLZ"), "{text}");
        let batch: Value = serde_json::from_str(text).unwrap();
        assert_eq!(batch["export"], "Home");
        kept.extend(batch["tracks"].as_object().unwrap().clone());
    }
    let prepped: Vec<_> = lib
        .tracks
        .iter()
        .filter(|t| t.rating > 0 || t.color.is_some() || !t.comment.trim().is_empty())
        .filter_map(key)
        .collect();
    assert!(!prepped.is_empty(), "the demo export has a comment, rating or colour on some tracks");
    for key in &prepped {
        assert!(kept.contains_key(key), "{key}");
    }
    // Each kept track says what its library does, under the names the record uses.
    for t in &lib.tracks {
        let Some(prep) = key(t).and_then(|k| kept.get(&k)) else { continue };
        let rating = (t.rating > 0).then(|| json!(t.rating));
        assert_eq!(prep.get("rating").cloned(), rating, "{}", t.title);
        assert_eq!(prep.get("colour").cloned(), t.color.map(|c| json!(c.id())), "{}", t.title);
        let comment = Some(t.comment.trim()).filter(|c| !c.is_empty()).map(|_| json!(t.comment));
        assert_eq!(prep.get("comment").cloned(), comment, "{}", t.title);
    }

    // Unchanged snapshot: nothing read, nothing sent. A new one with the same export: the same prep.
    assert!(sync(&here, None).unwrap().pushed.is_empty());
    library_with_snapshot(&here, DEMO_PDB, "again");
    assert!(sync(&here, None).unwrap().pushed.is_empty());
    assert_eq!(Saved::load(&here).unwrap().heads[lexicon::PREP][&library], here.exports().unwrap()[0].head.unwrap());
}

/// A drive with only OneLibrary, whose tracks have no analysis files yet, keeps its My Tags with
/// its tracks' prep, and no cues.
#[test]
fn a_onelibrary_drives_my_tags_are_kept_with_track_prep() {
    let pds = MockPds::start();
    let (_a, here) = computer(&pds);
    turn(&here, true, &[]).unwrap();
    let drive = tempfile::tempdir().unwrap();
    let lib = crate::tags::tests::tagged_drive(drive.path());
    for key in [crate::paths::EXPORT_PDB, crate::paths::EXPORT_EXT_PDB] {
        std::fs::remove_file(crate::paths::to_fs(drive.path(), key)).unwrap();
    }
    let mut device = crate::Device::open(drive.path()).unwrap();
    crate::sync::pull(&here, &mut device, &Default::default(), &crate::Ctx::silent()).unwrap();

    sync(&here, None).unwrap();

    let mut kept = Map::new();
    for record in pds.space_records(&uri(DID), DID, lexicon::PREP).values() {
        let batch: Value = serde_json::from_str(record["prep"].as_str().unwrap()).unwrap();
        kept.extend(batch["tracks"].as_object().unwrap().clone());
    }
    assert_eq!(kept[&key(&lib.tracks[1]).unwrap()]["tags"], json!(["Venue/Booth"]));
    assert!(kept.values().all(|prep| prep.get("cues").is_none()), "{kept:?}");
}

/// A vault missing an analysis file its export's snapshot lists can't make that library's prep:
/// the sync goes on with everything else, says which file, and sends none of that library's prep
/// until it can.
#[test]
fn prep_waits_while_the_vault_is_missing_an_analysis_file() {
    let pds = MockPds::start();
    let (_a, here) = computer(&pds);
    turn(&here, true, &[]).unwrap();
    let drive = tempfile::tempdir().unwrap();
    crate::tags::tests::tagged_drive(drive.path());
    let mut device = crate::Device::open(drive.path()).unwrap();
    crate::sync::pull(&here, &mut device, &Default::default(), &crate::Ctx::silent()).unwrap();
    let head = here.exports().unwrap()[0].head.unwrap();
    let snapshot = here.load_snapshot(&head).unwrap();
    let object = |ext: &str| {
        let file = snapshot.files.iter().find(|f| f.path.contains("USBANLZ") && f.path.ends_with(ext)).unwrap();
        here.object_path(&file.hash.unwrap())
    };

    for ext in [".EXT", ".DAT"] {
        let missing = object(ext);
        let bytes = std::fs::read(&missing).unwrap();
        std::fs::remove_file(&missing).unwrap();
        let report = sync(&here, None).unwrap();
        let said = format!("prep of {}: {}", here.exports().unwrap()[0].name, missing.display());
        assert!(report.left_out.len() == 1 && report.left_out[0].starts_with(&said), "{:?}", report.left_out);
        assert!(pds.space_records(&uri(DID), DID, lexicon::PREP).is_empty());
        assert!(!pds.space_records(&uri(DID), DID, lexicon::SPACE_PLAYLIST).is_empty(), "the rest went");
        std::fs::write(&missing, bytes).unwrap();
    }
    let report = sync(&here, None).unwrap();
    assert!(report.left_out.is_empty(), "{:?}", report.left_out);
    assert!(!pds.space_records(&uri(DID), DID, lexicon::PREP).is_empty(), "read again once it's there");
}

/// A pulled drive's My Tags ride with its tracks' prep, from exportExt.pdb and OneLibrary both,
/// beside the rating, colour and hot cue the DJ gave a track. (The demo export has none of them,
/// so this is the test that sees them.)
#[test]
fn my_tags_cues_rating_and_colour_from_a_pulled_drive_are_kept_with_track_prep() {
    let pds = MockPds::start();
    let (_a, here) = computer(&pds);
    turn(&here, true, &[]).unwrap();
    let drive = tempfile::tempdir().unwrap();
    let lib = crate::tags::tests::tagged_drive(drive.path());
    let mut device = crate::Device::open(drive.path()).unwrap();
    let fields = crate::model::TrackFields { rating: Some(4), color: Some("aqua".into()), ..Default::default() };
    let tracks = crate::query::TrackSelector { ids: vec![lib.tracks[0].id], ..Default::default() };
    let cue = crate::cue_edit::SetCue {
        hot_cue: Some(crate::cue_edit::HotCue(0)),
        at: crate::cue_edit::CuePosition::Ms(1000),
        snap: false,
        loop_beats: None,
        name: Some("Drop".into()),
        color: None,
    };
    let edits = [
        crate::edit::Edit::EditTracks { tracks, fields },
        crate::edit::Edit::Cues {
            tracks: vec![lib.tracks[0].file_path.clone()],
            change: crate::cue_edit::CueChange::Set(cue),
        },
    ];
    let plan = crate::edit::plan(&device, &edits, &Default::default(), &crate::Ctx::silent()).unwrap();
    crate::edit::apply(&plan, &mut device, &crate::Ctx::silent()).unwrap();
    crate::sync::pull(&here, &mut device, &Default::default(), &crate::Ctx::silent()).unwrap();

    sync(&here, None).unwrap();

    let mut kept = Map::new();
    for record in pds.space_records(&uri(DID), DID, lexicon::PREP).values() {
        let batch: Value = serde_json::from_str(record["prep"].as_str().unwrap()).unwrap();
        kept.extend(batch["tracks"].as_object().unwrap().clone());
    }
    for t in &lib.tracks[..2] {
        assert_eq!(kept[&key(t).unwrap()]["tags"], json!(["Venue/Booth"]), "{}", t.title);
    }
    let first = &kept[&key(&lib.tracks[0]).unwrap()];
    assert_eq!((&first["rating"], &first["colour"]), (&json!(4), &json!(crate::model::TrackColor::Aqua.id())));
    let cues = first["cues"].as_array().unwrap();
    assert_eq!(cues.len(), 1, "{cues:?}");
    assert!(cues[0].to_string().contains("Drop"), "{cues:?}");
}

/// An imported play log of two plays a minute apart, the first with an ISRC.
fn imported(vault: &Vault) -> String {
    let start = loclib_model::timestamp::now() - chrono::TimeDelta::hours(3);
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
        imported_at: loclib_model::timestamp::now(),
        plays,
    };
    let mut book = SetBook::load(vault).unwrap();
    book.imported.push(log.clone());
    book.save(vault).unwrap();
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
