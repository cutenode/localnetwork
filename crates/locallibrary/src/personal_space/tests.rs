use std::sync::OnceLock;
use std::sync::atomic::{AtomicUsize, Ordering};

use chrono::NaiveDate;
use hegel::TestCase;
use hegel::generators as gs;
use serde_json::{Map, json};
use uuid::Uuid;

use super::*;
use crate::atmosphere::personal_space::uri;
use crate::atmosphere::publish_scopes;
use crate::atmosphere::tests::mock_pds::{MockPds, allowed};
use crate::atmosphere::tests::save_session;
use crate::flags::{CACHE_FILE, Cache, Flag, Gates};
use crate::profile::ProfilePrefs;
use crate::sets::{Partner, Set, SetBook};
use crate::vault::DriveRecord;

const DID: &str = "did:plc:abc";

/// A computer: its vault, signed in to the DJ's account on `pds`, with the release flag on.
fn computer(pds: &MockPds) -> (tempfile::TempDir, Vault) {
    computer_as(pds, DID)
}

/// [`computer`], signed in to `did`.
fn computer_as(pds: &MockPds, did: &str) -> (tempfile::TempDir, Vault) {
    crate::testing::directory_on_this_thread(Some(pds.url.clone()));
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path()).unwrap();
    pds.set_account(did, "dj.example.com");
    sign_in(pds, dir.path(), did);
    (dir, vault)
}

/// Signs the vault at `root` in to `did` on `pds`, with the release flag on.
fn sign_in(pds: &MockPds, root: &std::path::Path, did: &str) {
    save_session(root, did, &pds.url, &allowed(&publish_scopes()).join(" "));
    flag_as(root, did, true);
}

/// The website's answer, as the flag check keeps it, with the personal space's flag `on`.
fn flag(root: &std::path::Path, on: bool) {
    flag_as(root, DID, on);
}

/// [`flag`], for `did`.
fn flag_as(root: &std::path::Path, did: &str, on: bool) {
    let now = loclib_model::timestamp::now();
    let gates = Gates { enabled: true, signed_out: on, everyone: on, percentage: 0, targeted: false };
    let flags = vec![Flag { key: flags::keys::ATMOSPHERE_PERSONAL_SPACE.into(), gates }];
    let cache = Cache { did: Some(did.into()), fetched_at: Some(now), last_attempt_at: Some(now), flags };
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
fn a_set_shared_with_managers_is_a_copy_in_the_djs_backstage() {
    let pds = MockPds::start();
    let (dir, vault) = computer(&pds);
    let id = new_set(&vault, "check the second transition");
    let performer = "at:space/did:plc:root/computer.localnetwork.space.performer/3kperformer";
    let backstage = "at:space/did:plc:root/computer.localnetwork.space.backstage/3kperformer";
    // The root holds the backstage; the DJ, a manager, writes their own repo in it.
    pds.put_space_record(backstage, "did:plc:root", lexicon::SET_DRAFT, "x", None);

    let shared = share::share(&vault, "last", performer).unwrap();
    assert_eq!((shared.set.as_str(), shared.backstage.as_str(), shared.removed), (id.as_str(), backstage, false));
    let draft = pds.space_record(backstage, DID, lexicon::SET_DRAFT, &id).unwrap();
    assert_eq!(draft["set"]["$type"], lexicon::SET);
    assert_eq!(draft["notes"], "check the second transition");
    assert!(!draft.to_string().contains("set.wav"), "where the recording is stays here");
    assert!(pds.space_records(&uri(DID), DID, lexicon::DRAFT).is_empty(), "the personal space isn't touched");

    let removed = share::unshare(&vault, &id, performer).unwrap();
    assert!(removed.removed);
    assert!(pds.space_record(backstage, DID, lexicon::SET_DRAFT, &id).is_none());

    // A project's at:// URI, how a backstage was named before projects moved onto performers.
    let err = share::share(&vault, "last", "at://did:plc:root/computer.localnetwork.project/3kperformer").unwrap_err();
    assert!(err.to_string().contains("isn't a performer space's URI"), "{err}");
    flag(dir.path(), false);
    let err = share::share(&vault, "last", performer).unwrap_err();
    assert_eq!(err.reason(), Some(crate::error::Reason::Unavailable), "{err}");
    assert_eq!(err.detail().fields["flag"], crate::flags::keys::ATMOSPHERE_PERSONAL_SPACE, "{err}");
    assert_eq!(err.to_string(), "sharing sets with your managers isn't available yet");
}

/// For any run of shares and unshares, with notes or none, and the flag on or off: a set shared is
/// a copy in the DJ's backstage holding its notes when it has some, taken back it's gone, the
/// personal space is never touched, and without the flag each is refused with nothing written.
#[hegel::test(test_cases = 8)]
fn prop_a_set_is_shared_with_managers_only_as_a_copy_in_the_backstage(tc: TestCase) {
    let pds = MockPds::start();
    let (dir, vault) = computer(&pds);
    let notes: &str = tc.draw(gs::sampled_from(vec!["", "  ", "check the second transition"]));
    let id = new_set(&vault, notes);
    let performer = "at:space/did:plc:root/computer.localnetwork.space.performer/3kperformer";
    let backstage = "at:space/did:plc:root/computer.localnetwork.space.backstage/3kperformer";
    pds.put_space_record(backstage, "did:plc:root", lexicon::SET_DRAFT, "x", None);
    let steps: Vec<(bool, bool)> =
        tc.draw(gs::vecs(gs::tuples!(gs::booleans(), gs::booleans())).min_size(1).max_size(4));
    // Shared once first, so every case sees a copy made.
    let steps = std::iter::once((true, true)).chain(steps);
    let mut there = false;
    for (sharing, on) in steps {
        flag(dir.path(), on);
        let done =
            if sharing { share::share(&vault, "last", performer) } else { share::unshare(&vault, &id, performer) };
        let draft = pds.space_record(backstage, DID, lexicon::SET_DRAFT, &id);
        if !on {
            let e = done.unwrap_err();
            assert_eq!(e.reason(), Some(crate::error::Reason::Unavailable), "{e}");
            assert_eq!(draft.is_some(), there, "nothing written");
            continue;
        }
        let shared = done.unwrap();
        assert_eq!(
            (shared.set.as_str(), shared.backstage.as_str(), shared.removed),
            (id.as_str(), backstage, !sharing)
        );
        there = sharing;
        assert_eq!(draft.is_some(), there);
        if let Some(draft) = draft {
            assert_eq!(draft["set"]["$type"], lexicon::SET);
            let kept = Some(notes).filter(|n| !n.trim().is_empty()).map(Value::from);
            assert_eq!(draft.get("notes").cloned(), kept, "{draft}");
        }
        assert!(pds.space_records(&uri(DID), DID, lexicon::DRAFT).is_empty(), "the personal space isn't touched");
    }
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
            min_reader: crate::vault::MANIFEST_READER,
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

/// For any run of snapshots of either export: a library's playlists go to the space by track
/// identity as its latest snapshot holds them, and its prep in batches under its prefix, each
/// prepped track once. A snapshot of the export sent last sends nothing, and a computer without the
/// library keeps the copy and sends nothing.
#[hegel::test(test_cases = 6)]
fn prop_a_library_keeps_its_playlists_and_prep_as_its_latest_snapshot_holds_them(tc: TestCase) {
    let exports: Vec<&str> = tc.draw(gs::vecs(gs::sampled_from(vec![DEMO_PDB, PLAYLIST_PDB])).min_size(1).max_size(3));
    let pds = MockPds::start();
    let (_a, here) = computer(&pds);
    let (_b, there) = computer(&pds);
    turn(&here, true, &[]).unwrap();
    turn(&there, true, &[]).unwrap();
    let mut sent = None;
    for (i, pdb) in exports.into_iter().enumerate() {
        let (library, _) = library_with_snapshot(&here, pdb, &format!("pulled {i}"));
        let report = sync(&here, None).unwrap();
        assert_eq!(report.pushed.is_empty(), sent == Some(pdb), "{pdb}: {report:?}");
        sent = Some(pdb);
        let lib = crate::pdb::read_library(&fixture(pdb)).unwrap();
        let at = format!("export.{library}");
        let record = pds.space_record(&uri(DID), DID, lexicon::SPACE_PLAYLIST, &at).unwrap();
        let kept: Value = serde_json::from_str(record["playlist"].as_str().unwrap()).unwrap();
        assert_eq!(kept, playlists::library_content("Home", &lib, &keys(&lib)));
        let mut prepped = Map::new();
        for (k, record) in pds.space_records(&uri(DID), DID, lexicon::PREP) {
            let batch = k.strip_prefix(&format!("{at}.")).and_then(|n| n.parse::<usize>().ok());
            assert!(batch.is_some_and(|n| n < prep::BATCHES), "{k}");
            let batch: Value = serde_json::from_str(record["prep"].as_str().unwrap()).unwrap();
            for (track, prep) in batch["tracks"].as_object().unwrap() {
                assert!(prepped.insert(track.clone(), prep.clone()).is_none(), "{track} is kept once");
            }
        }
        let has_prep = |t: &&crate::model::Track| t.rating > 0 || t.color.is_some() || !t.comment.trim().is_empty();
        for k in lib.tracks.iter().filter(has_prep).filter_map(key) {
            assert!(prepped.contains_key(&k), "{pdb}: {k}");
        }
    }
    sync(&there, None).unwrap();
    assert!(there.exports().unwrap().is_empty());
    assert!(sync(&there, None).unwrap().pushed.is_empty());
}

/// For any rules saved on either computer in turn: once it syncs and then the other does, the
/// other has the same rules, changed in place, added and removed as the first did.
#[hegel::test(test_cases = 10)]
fn prop_smart_playlists_follow_the_dj(tc: TestCase) {
    let pds = MockPds::start();
    let computers = [computer(&pds), computer(&pds)];
    for (_, vault) in &computers {
        turn(vault, true, &[]).unwrap();
    }
    let by_path = |vault: &Vault| {
        let mut rules = vault.smart_playlists().unwrap().playlists;
        rules.sort_by(|a, b| a.path.cmp(&b.path));
        rules
    };
    let rounds: usize = tc.draw(gs::integers::<usize>().min_value(1).max_value(3));
    for _ in 0..rounds {
        let who: usize = tc.draw(gs::sampled_from(vec![0usize, 1]));
        let paths: Vec<&str> = tc.draw(gs::subsequences(vec!["Smart/Closing", "Smart/Peak time", "Smart/Warm-up"]));
        let mut rules = Vec::new();
        for path in paths {
            let filter: &str = tc.draw(gs::sampled_from(vec!["bpm:118-124", "bpm:126-132", "bpm:128-134"]));
            let limit: Option<usize> = tc.draw(gs::optional(gs::integers::<usize>().min_value(1).max_value(100)));
            rules.push(crate::smart::SmartPlaylist {
                path: path.into(),
                filter: filter.into(),
                sort: None,
                limit,
                drives: Vec::new(),
            });
        }
        let (vault, other) = (&computers[who].1, &computers[1 - who].1);
        let mut smart = vault.smart_playlists().unwrap();
        smart.playlists = rules;
        vault.save_smart_playlists(&smart).unwrap();
        sync(vault, None).unwrap();
        sync(other, None).unwrap();
        assert_eq!(by_path(other), by_path(vault));
        assert!(sync(vault, None).unwrap().pulled.is_empty(), "settled");
    }
}

/// For any number of tracks' prep, each far smaller than a record as a track's is: each track is
/// kept once, under the prefix, every record fits in a request, and prep that would fit in one
/// record stays in [`prep::BATCHES`].
#[hegel::test(test_cases = 20)]
fn prop_prep_is_batched_each_track_once_and_every_record_fits(tc: TestCase) {
    use crate::atmosphere::personal_space::RECORD_BYTES;
    let n: usize = tc.draw(gs::integers::<usize>().max_value(300));
    let comment: usize = tc.draw(gs::integers::<usize>().max_value(100_000));
    let prepped = json!({ "rating": 5, "comment": "\"x".repeat(comment) });
    let tracks: IndexMap<String, Value> = (0..n).map(|i| (format!("isrc:GBAHT17{i:05}"), prepped.clone())).collect();
    let sent = |r: &Value| serde_json::to_string(&Value::String(r.to_string())).unwrap().len();
    let fits_one = sent(&json!({ "export": "Home", "tracks": tracks.clone() })) <= RECORD_BYTES;
    let records = prep::batched("export.x", "Home", tracks);
    let mut held = Map::new();
    for (k, record) in &records {
        assert!(sent(record) <= RECORD_BYTES, "{k}: {}", sent(record));
        let batch: usize = k.strip_prefix("export.x.").unwrap().parse().unwrap();
        assert!(!fits_one || batch < prep::BATCHES, "{k}");
        assert_eq!(record["export"], "Home");
        for (track, prep) in record["tracks"].as_object().unwrap() {
            assert!(held.insert(track.clone(), prep.clone()).is_none(), "{track} is kept once");
        }
    }
    assert_eq!(held.len(), n);
}

/// For either analysis file gone from the vault, and whether it comes back: the library's prep
/// waits, said once with the file, while the rest goes; back, the prep goes.
#[hegel::test(test_cases = 4)]
fn prop_prep_waits_for_a_missing_analysis_file(tc: TestCase) {
    let ext: &str = tc.draw(gs::sampled_from(vec![".EXT", ".DAT"]));
    let back: bool = tc.draw(gs::booleans());
    let pds = MockPds::start();
    let (_a, here) = computer(&pds);
    turn(&here, true, &[]).unwrap();
    let drive = tempfile::tempdir().unwrap();
    crate::tags::tests::tagged_drive(drive.path());
    let mut device = crate::Device::open(drive.path()).unwrap();
    crate::sync::pull(&here, &mut device, &Default::default(), &crate::Ctx::silent()).unwrap();
    let snapshot = here.load_snapshot(&here.exports().unwrap()[0].head.unwrap()).unwrap();
    let file = snapshot.files.iter().find(|f| f.path.contains("USBANLZ") && f.path.ends_with(ext)).unwrap();
    let missing = here.object_path(&file.hash.unwrap());
    let bytes = std::fs::read(&missing).unwrap();
    std::fs::remove_file(&missing).unwrap();
    let report = sync(&here, None).unwrap();
    let said = format!("prep of {}: {}", here.exports().unwrap()[0].name, missing.display());
    assert!(report.left_out.len() == 1 && report.left_out[0].starts_with(&said), "{:?}", report.left_out);
    assert!(pds.space_records(&uri(DID), DID, lexicon::PREP).is_empty());
    assert!(!pds.space_records(&uri(DID), DID, lexicon::SPACE_PLAYLIST).is_empty(), "the rest went");
    if back {
        std::fs::write(&missing, bytes).unwrap();
    }
    let report = sync(&here, None).unwrap();
    assert_eq!(report.left_out.is_empty(), back, "{:?}", report.left_out);
    assert_eq!(pds.space_records(&uri(DID), DID, lexicon::PREP).is_empty(), !back);
}

/// An imported play log of two plays a minute apart, the first with an ISRC.
fn imported(vault: &Vault) -> String {
    import(vault, "0123456789abcdef0123456789abcdef")
}

/// [`imported`], under `id`.
fn import(vault: &Vault, id: &str) -> String {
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
        id: id.into(),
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
    newer_as(pds, DID, collection, field, key, f);
}

/// [`newer`], in `did`'s space.
fn newer_as(pds: &MockPds, did: &str, collection: &str, field: &str, key: &str, f: impl FnOnce(&mut Value)) {
    let mut record = pds.space_record(&uri(did), did, collection, key).unwrap();
    let mut content: Value = serde_json::from_str(record[field].as_str().unwrap()).unwrap();
    f(&mut content);
    record[field] = content.to_string().into();
    pds.put_space_record(&uri(did), did, collection, key, Some(record));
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

/// A kind's name, in any case and with space around it, reads as that kind. Anything else is
/// refused, quoting what was given and naming what the personal space keeps.
#[hegel::test(test_cases = 200)]
fn prop_a_kind_reads_from_its_name_and_nothing_else(tc: TestCase) {
    let named: Option<Kind> = tc.draw(gs::optional(gs::sampled_from(Kind::ALL.to_vec())));
    let padding: String = tc.draw(gs::from_regex("[ \t\n]{0,2}").fullmatch(true));
    let given = match named {
        Some(kind) => {
            let upper: Vec<bool> = tc.draw(gs::vecs(gs::booleans()).min_size(8).max_size(8));
            let name = kind.name().chars().zip(upper.into_iter().cycle());
            let name: String = name.map(|(c, up)| if up { c.to_ascii_uppercase() } else { c }).collect();
            format!("{padding}{name}{padding}")
        }
        None => tc.draw(gs::from_regex("[a-zA-Z \t]{0,10}").fullmatch(true)),
    };
    let is_a_name = Kind::ALL.iter().any(|k| k.name().eq_ignore_ascii_case(given.trim()));
    match Kind::parse(&given) {
        Ok(kind) if named.is_some() => assert_eq!(Some(kind), named, "{given:?}"),
        Ok(kind) => assert!(is_a_name && kind.name().eq_ignore_ascii_case(given.trim()), "{given:?}"),
        Err(e) => {
            assert!(named.is_none() && !is_a_name, "{given:?}: {e}");
            assert_eq!(e.code(), "invalid");
            let kinds: Vec<&str> = Kind::ALL.iter().map(|k| k.name()).collect();
            let says = format!("{given:?} isn't something the personal space keeps ({})", kinds.join(", "));
            assert!(e.to_string().contains(&says), "{e}");
        }
    }
}

/// Turning the personal space, or some of its kinds, on and off keeps what the DJ said last: the
/// whole is on when the last thing said of it, or of any kind, was on, and a kind is off when the
/// last thing said of that kind was off. A kind goes to the space only when both are on, and the
/// next load reads the same.
#[hegel::test(test_cases = 100)]
fn prop_turning_keeps_what_the_dj_said_last(tc: TestCase) {
    let steps: Vec<(bool, Vec<Kind>)> =
        tc.draw(gs::vecs(gs::tuples!(gs::booleans(), gs::subsequences(Kind::ALL.to_vec()))).max_size(8));
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path()).unwrap();
    for n in 1..=steps.len() {
        let (on, kinds) = &steps[n - 1];
        let saved = turn(&vault, *on, kinds).unwrap();
        let said = &steps[..n];
        let whole = said.iter().rev().find(|(on, kinds)| kinds.is_empty() || *on).is_some_and(|(on, _)| *on);
        for kind in Kind::ALL {
            let off = said.iter().rev().find(|(_, kinds)| kinds.contains(&kind)).is_some_and(|(on, _)| !on);
            assert_eq!(saved.keeps(kind), whole && !off, "{kind:?} after {said:?}");
            assert_eq!(saved.off.contains(&kind), off, "{kind:?} after {said:?}");
        }
        assert_eq!(saved.on, whole, "after {said:?}");
        assert_eq!(Saved::load(&vault).unwrap(), saved);
    }
}

/// One mock data server for all of a property's cases (a server per case would leave a thread
/// behind each), with spaces until a case says otherwise.
fn shared_pds() -> &'static MockPds {
    static PDS: OnceLock<MockPds> = OnceLock::new();
    let pds = PDS.get_or_init(MockPds::start);
    pds.set_spaces(true);
    pds
}

/// An account no case has used yet, so its personal space starts out empty.
fn new_did() -> String {
    static CASES: AtomicUsize = AtomicUsize::new(0);
    format!("did:plc:case{}", CASES.fetch_add(1, Ordering::SeqCst))
}

/// A set's notes and title (`None`: there's no set).
type Fields = Option<(Option<&'static str>, Option<&'static str>)>;

/// What a side does to a set both have: whether it removes it, and the notes and title it gives
/// it (`None`: as they were).
type Change = (bool, Option<&'static str>, Option<&'static str>);

/// `base` after `change`.
fn changed(base: Fields, (removed, notes, title): Change) -> Fields {
    let (n, t) = base?;
    (!removed).then(|| (notes.or(n), title.or(t)))
}

/// What two sides' copies of a set come to against the copy both had, as the module's docs say:
/// the side that changed wins, and when both changed, field by field. `Err` names the fields
/// both changed differently, sorted (none: the whole set).
fn agreed(base: Fields, ours: Fields, theirs: Fields) -> std::result::Result<Fields, Vec<String>> {
    if ours == theirs || theirs == base {
        return Ok(ours);
    }
    if ours == base {
        return Ok(theirs);
    }
    let (Some(b), Some(o), Some(t)) = (base, ours, theirs) else { return Err(Vec::new()) };
    let field = |b, o, t| if o == t || t == b { Some(o) } else { (o == b).then_some(t) };
    match (field(b.0, o.0, t.0), field(b.1, o.1, t.1)) {
        (Some(notes), Some(title)) => Ok(Some((notes, title))),
        (notes, title) => {
            let both = [("notes", notes.is_none()), ("title", title.is_none())];
            Err(both.into_iter().filter(|(_, c)| *c).map(|(f, _)| f.to_string()).collect())
        }
    }
}

fn owned(fields: Fields) -> Option<(Option<String>, Option<String>)> {
    fields.map(|(n, t)| (n.map(String::from), t.map(String::from)))
}

/// Two computers change a set both had, and one syncs after the other: what they come to is
/// each side's change where only one changed, merged field by field where both did, and where
/// both changed the same field differently (or one removed it and the other changed it), left
/// as it is on both sides and listed, until the DJ says which side to keep. Then both computers
/// and the space hold it, and syncing again moves nothing.
#[hegel::test(test_cases = 40)]
#[hegel::explicit_test_case(here = (false, Some("warm-up"), None::<&'static str>), there = (false, Some("closing"), Some("Friday")), prefer = None::<Side>)]
#[hegel::explicit_test_case(here = (false, Some("warm-up"), None::<&'static str>), there = (false, Some("closing"), Some("Friday")), prefer = Some(Side::Here))]
#[hegel::explicit_test_case(here = (true, None::<&'static str>, None::<&'static str>), there = (false, None::<&'static str>, Some("Friday")), prefer = Some(Side::PersonalSpace))]
#[hegel::explicit_test_case(here = (false, None::<&'static str>, Some("Saturday")), there = (false, Some("closing"), None::<&'static str>), prefer = None::<Side>)]
fn prop_a_set_both_changed_merges_or_waits_for_the_dj(tc: TestCase) {
    let change = || {
        gs::tuples!(
            gs::booleans(),
            gs::optional(gs::sampled_from(vec!["first", "warm-up", "closing"])),
            gs::optional(gs::sampled_from(vec!["Friday", "Saturday"]))
        )
    };
    let here: Change = tc.draw(change());
    let there: Change = tc.draw(change());
    let prefer: Option<Side> = tc.draw(gs::optional(gs::sampled_from(vec![Side::Here, Side::PersonalSpace])));
    let pds = shared_pds();
    let did = new_did();
    let (_a, a) = computer_as(pds, &did);
    let (_b, b) = computer_as(pds, &did);
    turn(&a, true, &[]).unwrap();
    turn(&b, true, &[]).unwrap();
    let id = new_set(&a, "first");
    sync(&a, None).unwrap();
    sync(&b, None).unwrap();
    let make = |vault: &Vault, (removed, notes, title): Change| match removed {
        true => {
            let mut book = SetBook::load(vault).unwrap();
            book.sets.retain(|s| s.id != id);
            book.save(vault).unwrap();
        }
        false => edit(vault, &id, |s| {
            s.notes = notes.map(String::from).or(s.notes.take());
            s.title = title.map(String::from).or(s.title.take());
        }),
    };
    make(&a, here);
    make(&b, there);
    sync(&b, None).unwrap();

    let on = |vault: &Vault| set(vault, &id).map(|s| (s.notes, s.title));
    let in_space = || {
        let record = pds.space_record(&uri(&did), &did, lexicon::DRAFT, &id)?;
        let s: Value = serde_json::from_str(record["set"].as_str().unwrap()).unwrap();
        Some((s["notes"].as_str().map(String::from), s["title"].as_str().map(String::from)))
    };
    let base = Some((Some("first"), None));
    let (ours, theirs) = (changed(base, here), changed(base, there));
    let mut report = sync(&a, prefer).unwrap();
    let expected = match (agreed(base, ours, theirs), prefer) {
        (Ok(merged), _) => merged,
        (Err(_), Some(Side::Here)) => ours,
        (Err(_), Some(Side::PersonalSpace)) => theirs,
        (Err(fields), None) => {
            report.conflicts.iter_mut().for_each(|c| c.fields.sort());
            assert_eq!(report.conflicts, vec![Conflict { kind: Kind::Sets, key: id.clone(), fields }]);
            assert!(report.pushed.is_empty() && report.pulled.is_empty(), "{report:?}");
            assert_eq!((on(&a), in_space()), (owned(ours), owned(theirs)), "left as it is on both sides");
            return;
        }
    };
    assert!(report.conflicts.is_empty(), "{report:?}");
    let moved = |m: &[Moved]| m.iter().map(|m| (m.key.clone(), m.removed)).collect::<Vec<_>>();
    let went = |to: Fields, from: Fields| match to == from {
        true => vec![],
        false => vec![(id.clone(), to.is_none())],
    };
    assert_eq!(moved(&report.pushed), went(expected, theirs), "{report:?}");
    assert_eq!(moved(&report.pulled), went(expected, ours), "{report:?}");
    sync(&b, None).unwrap();
    assert_eq!((on(&a), on(&b), in_space()), (owned(expected), owned(expected), owned(expected)));
    for vault in [&a, &b] {
        let report = sync(vault, None).unwrap();
        assert!(report.pushed.is_empty() && report.pulled.is_empty() && report.conflicts.is_empty(), "{report:?}");
    }
}

/// The objects in `v`, as JSON pointers.
fn objects(v: &Value, at: &str, out: &mut Vec<String>) {
    match v {
        Value::Object(fields) => {
            out.push(at.to_string());
            fields.iter().for_each(|(k, v)| objects(v, &format!("{at}/{k}"), out));
        }
        Value::Array(items) => items.iter().enumerate().for_each(|(i, v)| objects(v, &format!("{at}/{i}"), out)),
        _ => {}
    }
}

/// A set as a newer version wrote it, with fields this version has no name for anywhere in it,
/// reads here as the set without them, and one with a field this version reads as something else
/// is refused. Changed here, the newer version's fields are put back where the set still has
/// what held them, and the changes made here stay: a list in this side's order, items added or
/// fields removed here as they are here.
#[hegel::test(test_cases = 150)]
fn prop_what_a_newer_version_added_to_a_set_is_read_past_and_put_back(tc: TestCase) {
    let partners: Vec<&str> = tc.draw(gs::subsequences(vec!["Sam", "Robin", "Kai"]));
    let tracks: Vec<&str> = tc.draw(gs::subsequences(vec!["A - One", "B - Two", "C - Three"]));
    let date = NaiveDate::from_ymd_opt(2026, 10, 3).unwrap();
    let now = loclib_model::timestamp::now();
    let set = Set {
        id: crate::sets::new_id(date).unwrap(),
        date,
        notes: Some("warm-up".into()),
        recording: Some(crate::sets::Recording { path: "/Users/dj/Music/set.wav".into(), report: None }),
        with: partners.iter().map(|&name| Partner { name: name.into(), did: None }).collect(),
        tracks: tracks.iter().map(|&t| crate::sets::SetEntry::added(t)).collect(),
        created_at: now,
        updated_at: now,
        ..Set::default()
    };
    let known = Kind::Sets.known("k", &serde_json::to_value(&set).unwrap()).unwrap();
    assert!(known.get("recording").is_none(), "where the recording is stays here");
    let mut places = Vec::new();
    objects(&known, "", &mut places);
    let added: Vec<String> = tc.draw(gs::subsequences(places));
    let mut newer = known.clone();
    for at in &added {
        newer.pointer_mut(at).unwrap()["mood"] = json!({ "late": at });
    }
    assert_eq!(Kind::Sets.known("k", &newer).unwrap(), known, "read past {added:?}");
    assert_eq!(merge::restore(&known, &newer, &known), newer, "unchanged here: the record as it was");

    let wrong: Option<&str> = tc.draw(gs::optional(gs::sampled_from(vec!["date", "tracks", "created_at"])));
    if let Some(field) = wrong {
        let mut odd = newer.clone();
        odd[field] = json!({ "day": 7 });
        let err = Kind::Sets.known("k", &odd).unwrap_err();
        assert_eq!(err.code(), "invalid", "{err}");
    }

    let edits: Vec<&str> =
        tc.draw(gs::subsequences(vec!["notes", "no notes", "title", "reverse tracks", "add a partner"]));
    let edit = |v: &mut Value| {
        for e in &edits {
            match *e {
                "notes" => v["notes"] = "closing".into(),
                "no notes" => drop(v.as_object_mut().unwrap().remove("notes")),
                "title" => v["title"] = "Friday".into(),
                "reverse tracks" => v["tracks"].as_array_mut().unwrap().reverse(),
                _ => match v.get_mut("with").and_then(Value::as_array_mut) {
                    Some(with) => with.push(json!({ "name": "Alex" })),
                    None => v["with"] = json!([{ "name": "Alex" }]),
                },
            }
        }
    };
    let (mut ours, mut want) = (known.clone(), newer.clone());
    edit(&mut ours);
    edit(&mut want);
    assert_eq!(merge::restore(&ours, &newer, &known), want, "{edits:?} with {added:?}");
}

/// Each kind's records in the space and what a computer keeps of it, by key.
type Snapshot = IndexMap<Kind, (IndexMap<String, Value>, IndexMap<String, Value>)>;

fn snapshot(pds: &MockPds, did: &str, vault: &Vault) -> Snapshot {
    let mut saved = Saved::load(vault).unwrap();
    let side = |kind: Kind, saved: &mut Saved| {
        let records = pds.space_records(&uri(did), did, kind.collection());
        (records, kind.here(vault, saved).unwrap())
    };
    Kind::ALL.into_iter().map(|kind| (kind, side(kind, &mut saved))).collect()
}

/// What a sync of `vault` that wasn't skipped did, against what was there before it (`before`,
/// with what the DJ chose then, `saved`): every record the space changed is one it says it
/// pushed, everything this computer changed is one it says it pulled, records this version can't
/// read and records both changed differently are as they were on both sides and listed, and
/// every other record of a kind the DJ keeps reads the same on both sides, a History dismissed
/// on this computer as in the space. A kind turned off is left alone.
fn check_sync(pds: &MockPds, did: &str, vault: &Vault, saved: &Saved, before: &Snapshot, report: &SyncReport) {
    let after = snapshot(pds, did, vault);
    let dismissed = SetBook::load(vault).unwrap().dismissed;
    for kind in Kind::ALL {
        let ((there0, here0), (there1, here1)) = (&before[&kind], &after[&kind]);
        let of = |m: &[Moved]| m.iter().filter(|m| m.kind == kind).map(|m| m.key.clone()).collect::<BTreeSet<_>>();
        let (pushed, pulled) = (of(&report.pushed), of(&report.pulled));
        if !saved.keeps(kind) {
            assert_eq!((there0, here0), (there1, here1), "{kind:?} is off");
            assert!(pushed.is_empty() && pulled.is_empty(), "{report:?}");
            continue;
        }
        let readable: IndexMap<&String, Value> =
            there1.iter().filter_map(|(k, r)| kind.content(k, r).ok().map(|c| (k, c))).collect();
        let unreadable: BTreeSet<String> = there1.keys().filter(|k| !readable.contains_key(k)).cloned().collect();
        let prefix = format!("{}/", kind.name());
        let listed = report.unreadable.iter().filter_map(|u| u.strip_prefix(&prefix));
        let listed: BTreeSet<String> = listed.map(|u| u.split_once(": ").unwrap().0.to_string()).collect();
        assert_eq!(listed, unreadable, "{:?}", report.unreadable);
        let conflicts: BTreeSet<String> =
            report.conflicts.iter().filter(|c| c.kind == kind).map(|c| c.key.clone()).collect();
        for key in unreadable.iter().chain(&conflicts) {
            assert_eq!(there0.get(key), there1.get(key), "{kind:?} {key} left as it is in the space");
            assert!(!pushed.contains(key) && !pulled.contains(key), "{kind:?} {key}: {report:?}");
        }
        for key in &conflicts {
            assert_eq!(here0.get(key), here1.get(key), "{kind:?} {key} left as it is here");
        }
        let keys = there0.keys().chain(there1.keys());
        let changed_there: BTreeSet<String> = keys.filter(|k| there0.get(*k) != there1.get(*k)).cloned().collect();
        assert_eq!(pushed, changed_there, "{kind:?}: {report:?}");
        let keys = here0.keys().chain(here1.keys());
        let changed_here: BTreeSet<String> = keys.filter(|k| here0.get(*k) != here1.get(*k)).cloned().collect();
        assert!(changed_here.is_subset(&pulled), "{kind:?}: {changed_here:?} changed here: {report:?}");
        for m in report.pushed.iter().chain(&report.pulled).filter(|m| m.kind == kind) {
            assert_eq!(m.removed, !here1.contains_key(&m.key) && !there1.contains_key(&m.key), "{m:?}");
        }
        let keys: BTreeSet<&String> = here1.keys().chain(readable.keys().copied()).collect();
        for key in keys.into_iter().filter(|k| !unreadable.contains(*k) && !conflicts.contains(*k)) {
            let known = |v: Option<&Value>| v.map(|v| kind.known(key, v).unwrap());
            assert_eq!(known(here1.get(key)), known(readable.get(key)), "{kind:?} {key}");
            if kind == Kind::History
                && let Some(history) = readable.get(key)
            {
                assert_eq!(history["dismissed"] == true, dismissed.contains(key), "{key}");
            }
        }
    }
    for record in after[&Kind::Sets].0.values() {
        assert!(!record.to_string().contains("/Music/"), "where a recording is stays here: {record}");
    }
    for record in after[&Kind::History].0.values() {
        assert!(!record.to_string().contains("/Contents") && !record.to_string().contains(".csv"), "{record}");
    }
}

/// Two computers on one account do what a DJ does, in any order: make, change and remove sets,
/// import play logs and dismiss them, turn the personal space or its kinds off and on, and sync,
/// sometimes without the flag, an account or a server with spaces, and sometimes saying which side
/// to keep. Meanwhile a newer version adds fields to records in the space and writes ones this
/// version can't read. Every sync does what [`check_sync`] says, a skipped one says why and
/// changes nothing, and what a newer version added stays in its record unless this computer's
/// side was chosen over it. Turned back on and settled, both computers hold the same sets as the
/// space, and syncing again moves nothing.
#[hegel::test(test_cases = 30)]
fn prop_two_computers_keep_one_personal_space(tc: TestCase) {
    const HISTORIES: [&str; 2] = ["0123456789abcdef0123456789abcdef", "fedcba9876543210fedcba9876543210"];
    let pds = shared_pds();
    let did = new_did();
    let computers = [computer_as(pds, &did), computer_as(pds, &did)];
    for (_, vault) in &computers {
        let off = SyncReport { skipped: Some(Skipped::Off), ..SyncReport::default() };
        assert_eq!(sync(vault, None).unwrap(), off, "nothing goes until the DJ turns it on");
        turn(vault, true, &[]).unwrap();
    }
    // Records a newer version added a field to, by kind and key.
    let mut newer: BTreeSet<(Kind, String)> = BTreeSet::new();
    let steps: usize = tc.draw(gs::integers::<usize>().min_value(1).max_value(16));
    for _ in 0..steps {
        let who: usize = tc.draw(gs::sampled_from(vec![0usize, 1]));
        let (dir, vault) = &computers[who];
        let ids: Vec<String> = SetBook::load(vault).unwrap().sets.into_iter().map(|s| s.id).collect();
        let ops = vec!["add", "edit", "remove", "import", "dismiss", "newer", "unreadable", "turn", "sync", "sync"];
        match tc.draw(gs::sampled_from(ops)) {
            "add" => drop(new_set(vault, tc.draw(gs::sampled_from(vec!["first", "closing"])))),
            "edit" | "remove" if ids.is_empty() => {}
            "edit" => {
                let id: String = tc.draw(gs::sampled_from(ids));
                match tc.draw(gs::sampled_from(vec!["notes", "partner"])) {
                    "notes" => {
                        let notes: &str = tc.draw(gs::sampled_from(vec!["first", "warm-up", "closing"]));
                        edit(vault, &id, |s| s.notes = Some(notes.into()));
                    }
                    _ => {
                        let name: &str = tc.draw(gs::sampled_from(vec!["Sam", "Robin"]));
                        edit(vault, &id, |s| s.with.push(Partner { name: name.into(), did: None }));
                    }
                }
            }
            "remove" => {
                let id: String = tc.draw(gs::sampled_from(ids));
                let mut book = SetBook::load(vault).unwrap();
                book.sets.retain(|s| s.id != id);
                book.save(vault).unwrap();
            }
            // Play logs are imported on the first computer, which the second only knows from the space.
            "import" => {
                let (_, first) = &computers[0];
                let id: &str = tc.draw(gs::sampled_from(HISTORIES.to_vec()));
                if !SetBook::load(first).unwrap().imported.iter().any(|l| l.id == id) {
                    import(first, id);
                }
            }
            "dismiss" => {
                let (_, first) = &computers[0];
                let mut book = SetBook::load(first).unwrap();
                let logs: Vec<String> = book.imported.iter().map(|l| l.id.clone()).collect();
                if !logs.is_empty() {
                    let id: String = tc.draw(gs::sampled_from(logs));
                    if !book.dismissed.remove(&id) {
                        book.dismissed.insert(id);
                    }
                    book.save(first).unwrap();
                }
            }
            "newer" => {
                let kind: Kind = tc.draw(gs::sampled_from(Kind::ALL.to_vec()));
                let records = pds.space_records(&uri(&did), &did, kind.collection());
                let keys: Vec<String> = records
                    .iter()
                    .filter(|(k, r)| kind.content(k, r).is_ok_and(|c| c.is_object()))
                    .map(|(k, _)| k.clone())
                    .collect();
                // Only an object takes a newer version's field: a settings area this version
                // doesn't know reads as whatever JSON it holds.
                if !keys.is_empty() {
                    let key: String = tc.draw(gs::sampled_from(keys));
                    newer_as(pds, &did, kind.collection(), kind.field(), &key, |c| {
                        c["mood"] = "late".into();
                        if let Some(first) = c.get_mut("with").and_then(|w| w.get_mut(0)) {
                            first["pronouns"] = "they".into();
                        }
                    });
                    newer.insert((kind, key));
                }
            }
            "unreadable" => {
                let kind: Kind = tc.draw(gs::sampled_from(Kind::ALL.to_vec()));
                let mut keys: Vec<String> =
                    pds.space_records(&uri(&did), &did, kind.collection()).into_keys().collect();
                keys.push("3kaaaaaaaaaaa".into());
                let key: String = tc.draw(gs::sampled_from(keys));
                let mut record = json!({ "$type": kind.collection() });
                // Prep's content is any JSON, so only text that isn't JSON, or none, is one it can't read.
                let ways = match kind {
                    Kind::Prep => vec!["not json", "nothing"],
                    _ => vec!["not json", "not one", "nothing"],
                };
                match tc.draw(gs::sampled_from(ways)) {
                    "not json" => record[kind.field()] = "not json".into(),
                    "not one" => record[kind.field()] = "[1]".into(),
                    _ => {}
                }
                pds.put_space_record(&uri(&did), &did, kind.collection(), &key, Some(record));
                newer.remove(&(kind, key));
            }
            "turn" => {
                let on: bool = tc.draw(gs::booleans());
                let kinds: Vec<Kind> = tc.draw(gs::subsequences(Kind::ALL.to_vec()));
                turn(vault, on, &kinds).unwrap();
            }
            _ => {
                let prefer: Option<Side> =
                    tc.draw(gs::optional(gs::sampled_from(vec![Side::Here, Side::PersonalSpace])));
                let trouble = tc.draw(gs::sampled_from(vec!["none", "none", "no flag", "signed out", "no spaces"]));
                let saved = Saved::load(vault).unwrap();
                // Without the flag, or signed out once it's on, the sync is refused.
                let refused = match trouble {
                    "no flag" => Some(crate::error::Reason::Unavailable),
                    "signed out" if saved.on => Some(crate::error::Reason::NotSignedIn),
                    _ => None,
                };
                let expected = match trouble {
                    _ if !saved.on => Some(Skipped::Off),
                    "no spaces" => Some(Skipped::NoSpaces),
                    _ => None,
                };
                match trouble {
                    "no flag" => flag_as(dir.path(), &did, false),
                    "signed out" => {
                        crate::atmosphere::logout(dir.path()).unwrap();
                        flag_as(dir.path(), &did, true);
                    }
                    "no spaces" => pds.set_spaces(false),
                    _ => {}
                }
                let before = snapshot(pds, &did, vault);
                let synced = sync(vault, prefer);
                pds.set_spaces(true);
                sign_in(pds, dir.path(), &did);
                if let Some(reason) = refused {
                    let e = synced.unwrap_err();
                    assert_eq!(e.reason(), Some(reason), "{trouble}: {e}");
                    assert_eq!(snapshot(pds, &did, vault), before, "a refused sync changes nothing");
                    continue;
                }
                let report = synced.unwrap();
                assert_eq!(report.skipped, expected, "{trouble}");
                if expected.is_some() {
                    assert_eq!(report, SyncReport { skipped: expected, ..SyncReport::default() });
                    assert_eq!(snapshot(pds, &did, vault), before, "a skipped sync changes nothing");
                    continue;
                }
                check_sync(pds, &did, vault, &saved, &before, &report);
                if prefer == Some(Side::Here) {
                    newer.retain(|(kind, key)| !report.pushed.iter().any(|m| m.kind == *kind && m.key == *key));
                }
            }
        }
        newer.retain(|(kind, key)| pds.space_record(&uri(&did), &did, kind.collection(), key).is_some());
        for (kind, key) in &newer {
            let record = pds.space_record(&uri(&did), &did, kind.collection(), key).unwrap();
            assert_eq!(kind.content(key, &record).unwrap()["mood"], "late", "{kind:?} {key}");
        }
    }

    // Both turned back on, each side's choices kept, then settled.
    let [(_, a), (_, b)] = &computers;
    let settle = [(a, Some(Side::Here)), (b, Some(Side::PersonalSpace)), (a, None), (b, None), (a, None)];
    for (n, (vault, prefer)) in settle.into_iter().enumerate() {
        turn(vault, true, &Kind::ALL).unwrap();
        let (saved, before) = (Saved::load(vault).unwrap(), snapshot(pds, &did, vault));
        let report = sync(vault, prefer).unwrap();
        check_sync(pds, &did, vault, &saved, &before, &report);
        assert!(report.conflicts.is_empty(), "{report:?}");
        if n >= 3 {
            assert!(report.pushed.is_empty() && report.pulled.is_empty(), "settled: {report:?}");
        }
    }
    let (on_a, on_b) = (snapshot(pds, &did, a), snapshot(pds, &did, b));
    let readable = |(there, here): &(IndexMap<String, Value>, IndexMap<String, Value>)| -> IndexMap<String, Value> {
        let known = |k: &String| there.get(k).is_none_or(|r| Kind::Sets.content(k, r).is_ok());
        here.iter().filter(|(k, _)| known(k)).map(|(k, v)| (k.clone(), Kind::Sets.known(k, v).unwrap())).collect()
    };
    assert_eq!(readable(&on_a[&Kind::Sets]), readable(&on_b[&Kind::Sets]), "both hold the same sets");
}

/// Records in the space this version can't read (not JSON, not a set or a History, or no content
/// at all) are listed and left as they are on both sides, whatever this computer did to the same
/// key since the last sync, and syncing again leaves them so. The records around them still sync.
#[hegel::test(test_cases = 40)]
fn prop_records_this_version_cant_read_stay_as_they_are(tc: TestCase) {
    let pds = shared_pds();
    let did = new_did();
    let (_dir, vault) = computer_as(pds, &did);
    turn(&vault, true, &[]).unwrap();
    let sets: usize = tc.draw(gs::integers::<usize>().min_value(1).max_value(3));
    let ids: Vec<String> = (0..sets).map(|_| new_set(&vault, "first")).collect();
    let history = imported(&vault);
    sync(&vault, None).unwrap();
    let mut odd: Vec<(Kind, String)> =
        tc.draw(gs::subsequences(ids.clone())).into_iter().map(|k| (Kind::Sets, k)).collect();
    if tc.draw(gs::booleans()) {
        odd.push((Kind::History, history.clone()));
    }
    if tc.draw(gs::booleans()) {
        odd.push((Kind::Sets, "3kaaaaaaaaaaa".into()));
    }
    for (kind, key) in &odd {
        let mut record = json!({ "$type": kind.collection() });
        match tc.draw(gs::sampled_from(vec!["not json", "not one", "nothing"])) {
            "not json" => record[kind.field()] = "not json".into(),
            "not one" => record[kind.field()] = "[1]".into(),
            _ => {}
        }
        pds.put_space_record(&uri(&did), &did, kind.collection(), key, Some(record));
    }
    for id in &ids {
        match tc.draw(gs::sampled_from(vec!["keep", "edit", "remove"])) {
            "edit" => edit(&vault, id, |s| s.notes = Some("closing".into())),
            "remove" => {
                let mut book = SetBook::load(&vault).unwrap();
                book.sets.retain(|s| s.id != *id);
                book.save(&vault).unwrap();
            }
            _ => {}
        }
    }

    for _ in 0..2 {
        let (saved, before) = (Saved::load(&vault).unwrap(), snapshot(pds, &did, &vault));
        let report = sync(&vault, None).unwrap();
        check_sync(pds, &did, &vault, &saved, &before, &report);
        let mut listed: Vec<String> = report.unreadable.iter().map(|u| u.split_once(": ").unwrap().0.into()).collect();
        let mut expected: Vec<String> = odd.iter().map(|(k, key)| format!("{}/{key}", k.name())).collect();
        listed.sort();
        expected.sort();
        assert_eq!(listed, expected, "{report:?}");
        for (kind, key) in &odd {
            let (there0, here0) = &before[kind];
            let (there1, here1) = &snapshot(pds, &did, &vault)[kind];
            assert_eq!((there0.get(key), here0.get(key)), (there1.get(key), here1.get(key)), "{kind:?} {key}");
        }
    }
}

/// The private settings in `did`'s space: each area's content, by its name.
fn areas(pds: &MockPds, did: &str) -> IndexMap<String, Value> {
    let records = pds.space_records(&uri(did), did, lexicon::PREFERENCES);
    records.into_iter().map(|(k, r)| (k, serde_json::from_str(r["values"].as_str().unwrap()).unwrap())).collect()
}

/// The DJ sets any of the private settings on one computer: a drive's My Settings, the profile's
/// choices, a plugin's settings, Automatically Restore Access, a snapshot's label and a library's
/// name. Another computer then has each of them, the overrides once it knows the drive (they wait
/// until then) and the label only where it has the snapshot, while what's the first computer's
/// own (a plugin's services, text that could be a folder) never leaves it. What a computer with
/// the plugin sent and this one can't tell is the plugin's waits and stays in the space, and so
/// does an area only a newer version knows. Taken off on the first computer, each goes on the
/// other. Every sync does what [`check_sync`] says, and settled, syncing again moves nothing.
#[hegel::test(test_cases = 30)]
fn prop_private_settings_follow_the_dj_and_this_computers_stay(tc: TestCase) {
    let quantize: Option<&str> = tc.draw(gs::optional(gs::sampled_from(vec!["on", "off"])));
    let hidden: Vec<&str> = tc.draw(gs::subsequences(vec!["Artist - Dubplate", "B - Two"]));
    let bpm: Option<i64> = tc.draw(gs::optional(gs::integers::<i64>().min_value(60).max_value(200)));
    let loud: Option<bool> = tc.draw(gs::optional(gs::booleans()));
    let restore: Option<bool> = tc.draw(gs::optional(gs::booleans()));
    // A label on the snapshot both vaults have (`true`) or the one only the first has.
    let label: Option<bool> = tc.draw(gs::optional(gs::booleans()));
    let (from_elsewhere, newer_area, knows_drive) =
        (tc.draw(gs::booleans()), tc.draw(gs::booleans()), tc.draw(gs::booleans()));
    let pds = shared_pds();
    let did = new_did();
    let (_a, a) = computer_as(pds, &did);
    let (_b, b) = computer_as(pds, &did);
    let synced = |vault: &Vault| {
        let (saved, before) = (Saved::load(vault).unwrap(), snapshot(pds, &did, vault));
        let report = sync(vault, None).unwrap();
        check_sync(pds, &did, vault, &saved, &before, &report);
        assert!(report.conflicts.is_empty() && report.unreadable.is_empty(), "{report:?}");
        report
    };
    let register = |vault: &Vault, id: Uuid, name: &str| {
        let record = DriveRecord::new(id, name, "/Volumes/SD".into());
        vault
            .update_drives(|d| {
                d.insert(id, record);
                Ok(())
            })
            .unwrap();
    };
    let (sd, library) = (Uuid::new_v4(), Uuid::new_v4());
    let now = loclib_model::timestamp::now();
    // A snapshot of the library with no files, the same one wherever it's saved.
    let snapshot_of = |message: &str| crate::vault::Snapshot {
        id: crate::hash::Hash::of(b""),
        export_id: library,
        parents: Vec::new(),
        created: now,
        message: Some(message.into()),
        source: None,
        fingerprint: crate::hash::Hash::of(message.as_bytes()),
        summary: Default::default(),
        lineage: Vec::new(),
        files: Vec::new(),
        min_reader: crate::vault::MANIFEST_READER,
    };
    let home = crate::vault::ExportRecord { id: library, name: "Home".into(), head: None, created: now, updated: now };
    for vault in [&a, &b] {
        turn(vault, true, &[Kind::Settings]).unwrap();
        turn(vault, false, &[Kind::Sets, Kind::History]).unwrap();
        vault.save_exports(std::slice::from_ref(&home)).unwrap();
    }
    let both = a.save_snapshot(snapshot_of("both")).unwrap().id;
    assert_eq!(b.save_snapshot(snapshot_of("both")).unwrap().id, both);
    let only_a = a.save_snapshot(snapshot_of("only the first")).unwrap().id;
    register(&a, sd, "SD");
    if knows_drive {
        register(&b, sd, "Gig SD");
    }
    synced(&a);
    synced(&b);

    if let Some(q) = quantize {
        let mut profile = a.settings_profile().unwrap();
        profile.set(Some((sd, "SD")), "quantize", q).unwrap();
        a.save_settings_profile(&profile).unwrap();
    }
    if !hidden.is_empty() {
        let hidden = hidden.iter().map(|h| h.to_string()).collect();
        ProfilePrefs { hidden, ..ProfilePrefs::default() }.save(&a).unwrap();
    }
    let mut sound: IndexMap<String, Value> = IndexMap::new();
    sound.extend(bpm.map(|bpm| ("bpm".to_string(), json!(bpm))));
    sound.extend(loud.map(|loud| ("loud".to_string(), json!(loud))));
    let portable = sound.clone();
    // This computer's, and text of a plugin it hasn't, which could be a folder: neither goes.
    sound.insert("services.watch".into(), json!(true));
    sound.insert("destination".into(), json!("/Volumes/Backups"));
    crate::plugin::save_settings(&a, "sound", &sound).unwrap();
    let restore: Vec<crate::plugin::AutoRestore> =
        restore.map(|on| crate::plugin::AutoRestore { account: None, on }).into_iter().collect();
    crate::plugin::set_auto_restore(&a, restore.clone()).unwrap();
    if let Some(on_both) = label {
        a.add_label(if on_both { &both } else { &only_a }, "gig").unwrap();
    }
    synced(&a);
    let sent = serde_json::to_string(&areas(pds, &did)).unwrap();
    assert!(!sent.contains("services.watch") && !sent.contains("/Volumes/Backups"), "{sent}");

    let put = |area: &str, values: &Value| {
        let record = json!({ "$type": lexicon::PREFERENCES, "values": values.to_string() });
        pds.put_space_record(&uri(&did), &did, lexicon::PREFERENCES, area, Some(record));
    };
    let theirs = json!({ "destination": "/theirs", "every_days": 3 });
    if from_elsewhere {
        let mut plugins = areas(pds, &did).shift_remove("plugins").unwrap_or_else(|| json!({}));
        plugins["backup"] = theirs.clone();
        put("plugins", &plugins);
    }
    let lighting = json!({ "lighting": "dim" });
    if newer_area {
        put("lighting", &lighting);
    }
    synced(&b);
    // The first computer takes what came from elsewhere too, so what it takes off is its change.
    synced(&a);
    let overrides = |vault: &Vault| {
        let profile = vault.settings_profile().unwrap();
        profile.drives.get(&sd).and_then(|o| o.values.get("quantize").cloned())
    };
    let waiting = Saved::load(&b).unwrap().waiting;
    match knows_drive {
        true => assert_eq!((overrides(&b), waiting.get(&sd)), (quantize.map(String::from), None)),
        false => {
            assert_eq!(overrides(&b), None, "this computer hasn't seen the drive");
            assert_eq!(waiting.get(&sd), quantize.map(|q| json!({ "quantize": q })).as_ref());
            register(&b, sd, "Gig SD");
            synced(&b);
            assert_eq!(overrides(&b), quantize.map(String::from), "once it has");
            assert!(Saved::load(&b).unwrap().waiting.is_empty());
        }
    }
    assert_eq!(ProfilePrefs::load(&b).unwrap().hidden, hidden);
    let plugins = |vault: &Vault| {
        let mut all = crate::plugin::all_saved_settings(vault).unwrap();
        all.retain(|_, s| !s.is_empty());
        all
    };
    let mut expected = IndexMap::new();
    if !portable.is_empty() {
        expected.insert("sound".to_string(), portable.clone());
    }
    if from_elsewhere {
        expected.insert("backup".to_string(), [("every_days".to_string(), json!(3))].into_iter().collect());
    }
    assert_eq!(plugins(&b), expected, "only what's the plugin's own, by what this computer can tell");
    assert_eq!(crate::plugin::auto_restore(&b).unwrap(), restore);
    let labels = |vault: &Vault| vault.labels().unwrap().into_iter().map(|l| (l.name, l.snapshot)).collect::<Vec<_>>();
    let on_both = label == Some(true);
    assert_eq!(labels(&b), if on_both { vec![("gig".to_string(), both)] } else { Vec::new() });

    // Changed and taken off on the first computer: the same on the other.
    let renamed: Option<&str> = tc.draw(gs::optional(gs::sampled_from(vec!["Club", "Laptop"])));
    let removed: Vec<&str> = tc.draw(gs::subsequences(vec!["overrides", "profile", "plugin", "restore", "label"]));
    if let Some(name) = renamed {
        a.rename_export(library, name).unwrap();
    }
    for r in &removed {
        match *r {
            "overrides" => {
                let mut profile = a.settings_profile().unwrap();
                profile.drives.clear();
                a.save_settings_profile(&profile).unwrap();
            }
            "profile" => {
                fsutil::remove_if_exists(&a.root().join(crate::profile::PREFS_FILE)).unwrap();
            }
            "plugin" => {
                sound.retain(|k, _| !portable.contains_key(k));
                crate::plugin::save_settings(&a, "sound", &sound).unwrap();
            }
            "restore" => crate::plugin::set_auto_restore(&a, Vec::new()).unwrap(),
            _ => {
                if label.is_some() {
                    a.remove_label("gig").unwrap();
                }
            }
        }
    }
    for vault in [&a, &b] {
        synced(vault);
    }
    let gone = |area: &str| removed.contains(&area);
    let quantize = quantize.filter(|_| !gone("overrides")).map(String::from);
    assert_eq!((overrides(&a), overrides(&b)), (quantize.clone(), quantize));
    assert_eq!(ProfilePrefs::load(&b).unwrap().hidden, if gone("profile") { Vec::new() } else { hidden });
    if gone("plugin") {
        expected.shift_remove("sound");
    }
    assert_eq!(plugins(&b), expected);
    assert_eq!(crate::plugin::all_saved_settings(&a).unwrap()["sound"], sound, "this computer's stay here");
    let restore = if gone("restore") { Vec::new() } else { restore };
    assert_eq!(crate::plugin::auto_restore(&b).unwrap(), restore);
    let label = label.filter(|_| !gone("label"));
    assert_eq!(labels(&b), if label == Some(true) { vec![("gig".to_string(), both)] } else { Vec::new() });
    for vault in [&a, &b] {
        assert_eq!(vault.exports().unwrap()[0].name, renamed.unwrap_or("Home"));
    }

    // Settled: nothing moves, and what this version can't tell or doesn't know is still there.
    synced(&a);
    for vault in [&b, &a] {
        let report = synced(vault);
        assert!(report.pushed.is_empty() && report.pulled.is_empty(), "settled: {report:?}");
    }
    let now = areas(pds, &did);
    let destination = now.get("plugins").and_then(|p| p.pointer("/backup/destination"));
    assert_eq!(destination, from_elsewhere.then(|| &theirs["destination"]), "it waits for a computer with the plugin");
    assert_eq!(now.get("lighting"), newer_area.then_some(&lighting));
    // A label for a snapshot the other vault hasn't stays in the space for those that have.
    assert_eq!(now.get("vault").is_some_and(|v| v["labels"].get("gig").is_some()), label.is_some());
}
