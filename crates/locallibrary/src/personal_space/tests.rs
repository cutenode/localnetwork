use chrono::NaiveDate;
use serde_json::json;

use super::*;
use crate::atmosphere::personal_space::uri;
use crate::atmosphere::publish_scopes;
use crate::atmosphere::tests::mock_pds::{MockPds, allowed};
use crate::atmosphere::tests::save_session;
use crate::flags::{CACHE_FILE, Cache, Flag, Gates};
use crate::sets::{Set, SetBook};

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
