//! Publishing to an Atmosphere account, against a pretend data server on 127.0.0.1
//! (`support/mock_pds.rs`), which stands in for Local Network's directory and website too: the
//! requests' shapes, DPoP-bound writes, reads that only go to the directory, and what a refusal
//! says. Nothing here signs in to a real account or touches the network.

#![cfg(feature = "account")]

mod recordings;
mod signing_in;
mod takedown;

use crate::common;
use crate::mock_pds;
use crate::session::{DID, session_json, sign_in_as};

use std::path::Path;

use chrono::{NaiveDate, Utc};
use locallibrary::Track;
use locallibrary::api::{self, ImportPublishedSettings, ProfileRequest, SetPublishRequest, SetRef, SetSettings};
use locallibrary::atmosphere;
use locallibrary::atmosphere::lexicon::{self, PROFILE, RECORDING, SET, SETTINGS};
use locallibrary::edit::Edit;
use locallibrary::error::Reason;
use locallibrary::flags::keys;
use locallibrary::mix::{Transition, report};
use locallibrary::profile::PrefsUpdate;
use locallibrary::progress::Ctx;
use locallibrary::publish;
use locallibrary::sets::{EntryOrigin, MusicBrainzIds, Partner, Recording, Set, SetBook, SetEntry, SetLink};
use locallibrary::store::Store;
use loclib_plugin::StrongRef;
use mock_pds::{MockPds, Writes, base64url};
use serde_json::{Value, json};
use sha2::Digest;
use uuid::Uuid;

const PUT: &str = "com.atproto.repo.putRecord";
const DELETE: &str = "com.atproto.repo.deleteRecord";
/// How a record is read: from the directory, never from a data server.
const GET: &str = "computer.localnetwork.directory.getRecords";
const PDS_GET: &str = "com.atproto.repo.getRecord";
const REQUEST_INDEX: &str = "computer.localnetwork.directory.requestIndex";
const PUBLISHING: &str = "atproto repo:computer.localnetwork.locallibrary.settings \
                          repo:computer.localnetwork.dj.profile repo:computer.localnetwork.dj.set \
                          repo:computer.localnetwork.dj.recording \
                          rpc:computer.localnetwork.directory.requestIndex?aud=* blob:audio/*";

/// A pretend data server, which Local Network's directory and website are at too for this test,
/// with publishing and uploads on for everyone.
fn network() -> MockPds {
    let pds = network_with_flags_off();
    pds.set_flags(&[(keys::ATMOSPHERE_PUBLISHING, true, 0), (keys::ATMOSPHERE_RECORDING_UPLOADS, true, 0)], &[]);
    pds
}

/// [`network`], with every feature flag off.
fn network_with_flags_off() -> MockPds {
    let pds = MockPds::start();
    locallibrary::testing::directory_on_this_thread(Some(pds.url.clone()));
    pds
}

/// Sign `DID` in on this computer (the session in files, not the keychain) with a session for
/// `pds` that was given `scopes`. Returns the session's DPoP key.
fn sign_in(root: &Path, pds: &str, scopes: &str, expires_at: &str, refresh: Option<&str>) -> Value {
    let session = session_json(DID, "s1", pds, scopes, refresh, expires_at);
    let key = session["dpop_key"].clone();
    sign_in_as(root, session);
    key
}

const LATER: &str = "2099-01-01T00:00:00.000Z";

fn set(root: &Path, values: &[(&str, &str)]) {
    let store = Store::open_or_init(root).unwrap();
    let values = values.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
    api::settings_set(&store, &SetSettings { values, drive: None }).unwrap();
}

fn without(mut v: Value, field: &str) -> Value {
    v.as_object_mut().unwrap().remove(field);
    v
}

#[test]
fn my_settings_go_out_in_a_dpop_bound_put_record_and_come_back() {
    let pds = network();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("store");
    let key = sign_in(&root, &pds.url, PUBLISHING, LATER, Some("refresh-1"));
    set(&root, &[("quantize", "off"), ("jog_mode", "cdj"), ("crossfader_curve", "constant-power")]);

    let plan = api::settings_publish_plan(&root).unwrap();
    let uri = format!("at://{DID}/{SETTINGS}/self");
    assert_eq!(plan.uri.as_deref(), Some(uri.as_str()));
    assert!(plan.current.is_none() && plan.changed && plan.missing_scope.is_none());
    assert!(plan.notes.is_empty(), "{:?}", plan.notes);
    // Reading needs no session: the directory's getRecords, and never the data server.
    let reads = pds.calls(GET);
    assert_eq!(reads.len(), 1);
    assert!(reads[0].header("authorization").is_none() && reads[0].header("dpop").is_none());
    assert_eq!(reads[0].params, [("uris".to_string(), uri.clone())]);
    assert!(pds.calls(PDS_GET).is_empty());

    let published = api::settings_publish_apply(&root).unwrap();
    assert!(published.written);
    assert_eq!(published.uri, uri);
    let (stored, cid) = pds.record(DID, SETTINGS, "self").unwrap();
    assert_eq!(published.cid, cid);
    assert_eq!(stored["player"], json!({ "quantize": "off", "jogMode": "cdj" }));

    // The server asked for its DPoP nonce once; the write went again with it.
    let writes = pds.calls(PUT);
    assert_eq!(writes.len(), 2);
    let w = &writes[1];
    let body = w.json();
    assert_eq!(
        (body["repo"].as_str(), body["collection"].as_str(), body["rkey"].as_str()),
        (Some(DID), Some(SETTINGS), Some("self"))
    );
    // Nothing to replace yet, and nothing may be there by the time it's written.
    assert_eq!(body.get("swapRecord"), Some(&Value::Null), "nothing to replace yet");
    assert_eq!(without(body["record"].clone(), "updatedAt"), without(plan.record.clone(), "updatedAt"));
    assert_eq!(w.header("authorization"), Some("DPoP access-token"));
    let (header, claims) = w.dpop().unwrap();
    assert_eq!((header["typ"].as_str(), header["alg"].as_str()), (Some("dpop+jwt"), Some("ES256")));
    assert_eq!((&header["jwk"]["x"], &header["jwk"]["y"]), (&key["x"], &key["y"]), "bound to the session's key");
    assert!(header["jwk"].get("d").is_none(), "the private key stays home");
    assert_eq!(claims["htm"], "POST");
    assert!(claims["htu"].as_str().unwrap().starts_with(&format!("{}/xrpc/{PUT}", pds.url)));
    assert_eq!(claims["ath"], base64url(&sha2::Sha256::digest(b"access-token")));
    assert_eq!(claims["nonce"], "nonce-1");
    assert!(claims["jti"].is_string() && claims["iat"].is_number());
    assert_ne!(writes[0].dpop().unwrap().1["nonce"], "nonce-1");

    // Unchanged: nothing is written.
    let again = api::settings_publish_plan(&root).unwrap();
    assert!(!again.changed && again.current.is_some());
    assert!(!api::settings_publish_apply(&root).unwrap().written);
    assert_eq!(pds.calls(PUT).len(), 2);

    // A change replaces the record, but only the one that was read.
    set(&root, &[("quantize", "on")]);
    let plan = api::settings_publish_plan(&root).unwrap();
    assert!(plan.changed);
    assert!(api::settings_publish_apply(&root).unwrap().written);
    assert_eq!(pds.calls(PUT).last().unwrap().json()["swapRecord"], cid.as_str());

    // Published from another computer since the plan read it: a conflict, not lost.
    set(&root, &[("language", "german")]);
    let stale = api::settings_publish_plan(&root).unwrap();
    pds.put(DID, SETTINGS, "self", json!({ "$type": SETTINGS, "updatedAt": "2026-10-05T00:00:00.000Z" }));
    let err = locallibrary::publish::apply(&root, &stale).unwrap_err();
    assert_eq!(err.code(), "conflict", "{err}");
    assert!(err.to_string().contains("isn't the version Local Network's directory has; run it again"), "{err}");
    // Applying the plan someone confirmed: it's stale.
    let err = stale.apply(None, &Ctx::silent()).unwrap_err();
    assert_eq!(err.code(), "stale_plan", "{err}");
    // Planned again, it replaces what's there now.
    assert!(api::settings_publish_apply(&root).unwrap().written);

    // Another computer, signed out, imports them from the account's server.
    let other = dir.path().join("other");
    let from = ImportPublishedSettings { from: Some(DID.into()), ..Default::default() };
    let plan = api::settings_import_published_plan(&other, &from).unwrap();
    assert_eq!(plan.from.did, DID);
    assert!(plan.changes.iter().all(|c| c.from.is_none()));
    assert_eq!(plan.changes.len(), 4);
    let profile = api::settings_import_published_apply(&other, &from).unwrap();
    assert_eq!(profile.base, Store::open(&root).unwrap().settings_profile().unwrap().base);
    // Signed in, it's the account's own by default.
    assert!(
        api::settings_import_published_plan(&root, &ImportPublishedSettings::default()).unwrap().changes.is_empty()
    );
    // The directory was asked once to read what the account published before it kept it.
    assert_eq!(pds.calls(REQUEST_INDEX).len(), 1);
    assert!(pds.calls(PDS_GET).is_empty());
}

#[test]
fn refusals_say_how_to_go_on() {
    let pds = network();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("store");
    sign_in(&root, &pds.url, PUBLISHING, LATER, Some("refresh-1"));
    set(&root, &[("quantize", "off")]);

    pds.set_writes(Writes::RefuseScope);
    let err = api::settings_publish_apply(&root).unwrap_err();
    assert_eq!(err.code(), "account");
    assert!(err.to_string().contains("doesn't allow locallibrary to publish My Settings"), "{err}");
    assert!(err.to_string().contains("sign in again, allowing publishing"), "{err}");
    assert_eq!(err.reason(), Some(Reason::MissingScope));
    let sign_in_again = &err.detail().actions[0];
    assert_eq!(
        (sign_in_again.method.as_deref(), &sign_in_again.params["publish"]),
        (Some("account.login.begin"), &json!(true))
    );

    // A token the server no longer takes: jacquard tries again, then it's time to sign in.
    pds.set_writes(Writes::RefuseToken);
    let before = pds.calls(PUT).len();
    let err = api::settings_publish_apply(&root).unwrap_err();
    assert!(err.to_string().contains("didn't accept the session for did:plc:testdj"), "{err}");
    assert_eq!(err.reason(), Some(Reason::SessionEnded), "{err}");
    let refused = pds.calls(PUT)[before..].iter().filter(|r| r.dpop().unwrap().1["nonce"] == "nonce-1").count();
    assert_eq!(refused, 2, "tried again before giving up");

    pds.set_writes(Writes::RefuseRecord);
    let err = api::settings_publish_apply(&root).unwrap_err();
    assert!(err.to_string().contains("refused to publish My Settings (InvalidRequest: Record is too big)"), "{err}");
    assert!(pds.record(DID, SETTINGS, "self").is_none());

    // Signed in only to say who you are: the plan says so, and nothing is sent.
    sign_in(&root, &pds.url, "atproto", LATER, Some("refresh-2"));
    pds.set_writes(Writes::Accept);
    let plan = api::settings_publish_plan(&root).unwrap();
    assert_eq!(plan.missing_scope, Some(format!("repo:{SETTINGS}?action=create&action=update")));
    let before = pds.calls(PUT).len();
    let err = api::settings_publish_apply(&root).unwrap_err();
    assert_eq!(err.reason(), Some(Reason::MissingScope), "{err}");
    assert_eq!(pds.calls(PUT).len(), before);
}

#[test]
fn a_session_that_ran_out_and_cant_be_refreshed_has_ended() {
    let pds = network();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("store");
    sign_in(&root, &pds.url, PUBLISHING, "2026-01-01T00:00:00.000Z", None);
    set(&root, &[("quantize", "off")]);
    let err = api::settings_publish_apply(&root).unwrap_err();
    assert_eq!(err.code(), "account");
    assert!(err.to_string().contains("has ended"), "{err}");
    assert_eq!(err.reason(), Some(Reason::SessionEnded), "{err}");
    assert_eq!(err.detail().actions[0].method.as_deref(), Some("account.login.begin"));
    // jacquard looked up the authorization server to refresh; nothing was written.
    assert!(pds.requests().iter().any(|r| r.path == "/.well-known/oauth-authorization-server"));
    assert!(pds.calls(PUT).is_empty());
    // The session is gone from this computer.
    assert!(atmosphere::status(&root).unwrap().is_none());
    assert!(!root.join(atmosphere::store::SECRETS_FILE).exists());
}

/// The plyr.fm track a set's recording is, and its version.
const PLYR_TRACK: &str = "at://did:plc:dj/fm.plyr.track/3m2plyrtrack2";
const PLYR_TRACK_CID: &str = "bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm";

/// A set with every field, built from `sessions`, saved in the store at `root`.
fn save_set(root: &Path, id: &str, sessions: &[&str]) -> Set {
    let at = Utc::now();
    let entry = |text: &str, origin: EntryOrigin, start: u32| SetEntry {
        file: Some(format!("/Contents/{text}.mp3")),
        start_seconds: Some(start),
        session: sessions.first().map(|s| s.to_string()),
        origin,
        ..SetEntry::added(text)
    };
    let mut glue = entry("Bicep - Glue", EntryOrigin::Recording, 0);
    (glue.isrc, glue.bpm, glue.key) = ("GB-AHT-17-00123".into(), 129.98, "Am".into());
    let set = Set {
        id: id.into(),
        title: Some("Friday warm-up".into()),
        date: NaiveDate::from_ymd_opt(2026, 10, 3).unwrap(),
        kind: Some("club".into()),
        venue: Some("Fabric".into()),
        city: Some("London".into()),
        country: Some("GB".into()),
        event: Some("at://did:plc:club/community.lexicon.calendar.event/3lte3c7x43l2e".into()),
        with: vec![
            Partner { name: "Ayla".into(), did: Some("did:plc:ayla".into()) },
            Partner { name: "Sam".into(), did: None },
        ],
        links: vec![SetLink {
            uri: "https://www.mixcloud.com/dj/friday-warm-up/".into(),
            name: Some("Mixcloud".into()),
            from: None,
        }],
        recording_record: Some(StrongRef { uri: PLYR_TRACK.into(), cid: PLYR_TRACK_CID.into() }),
        recording: Some(Recording {
            path: "/Users/dj/Recordings/REC001.WAV".into(),
            report: Some("report-7f3a".into()),
        }),
        notes: Some("PRIVATE: the monitors were too loud".into()),
        sessions: sessions.iter().map(|s| s.to_string()).collect(),
        tracks: vec![
            glue,
            SetEntry { unnamed: true, ..entry("Unreleased - Promo", EntryOrigin::Recording, 300) },
            entry("Floorplan - Never Grow Old", EntryOrigin::Session, 600),
            entry("Calvin Harris feat. Rihanna - This Is What You Came For", EntryOrigin::Session, 900),
            entry("Four Tet - Baby", EntryOrigin::Added, 1200),
            entry("Overmono - So U Kno", EntryOrigin::Session, 1500),
        ],
        created_at: at,
        updated_at: at,
    };
    let store = Store::open_or_init(root).unwrap();
    let mut book = SetBook::load(&store).unwrap();
    book.sets.push(set.clone());
    book.save(&store).unwrap();
    set
}

/// A set of `n` tracks the recording `r` heard in turn, each blended in over the one before, with
/// every field filled: names `len` characters long (as long as the Lexicon takes an artist or
/// release), tagged with MusicBrainz IDs. Saved in the store at `root` with `r`.
fn save_heard_set(root: &Path, id: &str, n: usize, len: usize) {
    let store = Store::open_or_init(root).unwrap();
    let tracks: Vec<Track> = (0..n)
        .map(|i| Track {
            title: format!("{i:0len$}"),
            artist: format!("{i:a>len$}"),
            album: format!("{i:r>len$}"),
            isrc: "GBAHT1700123".into(),
            key: "12A".into(),
            bpm: 174.99,
            file_path: format!("/Contents/{i}.mp3"),
            ..Track::default()
        })
        .collect();
    let plays: Vec<(&Track, f64, f64)> = tracks.iter().enumerate().map(|(i, t)| (t, i as f64 * 180.0, 0.9)).collect();
    let mut r = crate::sets::report(&plays, None);
    r.transitions = (1..n)
        .map(|to| Transition {
            from: to - 1,
            to,
            at: r.plays[to].start,
            overlap: 20.0,
            harmony: Some("energy boost".into()),
            tempo_change: Some(-15.9),
        })
        .collect();
    let report = report::save(&store, &r).unwrap();
    let id_of = |i: usize| Uuid::from_u128(i as u128);
    let set = Set {
        id: id.into(),
        date: NaiveDate::from_ymd_opt(2026, 10, 3).unwrap(),
        recording: Some(Recording { path: "/Users/dj/set.wav".into(), report: Some(report) }),
        tracks: r
            .plays
            .iter()
            .enumerate()
            .map(|(i, p)| SetEntry {
                start_seconds: Some(p.start_second()),
                musicbrainz: MusicBrainzIds {
                    recording: Some(id_of(i)),
                    release: Some(id_of(i)),
                    artists: vec![id_of(i)],
                },
                ..SetEntry::from_track(&p.track, EntryOrigin::Recording, None)
            })
            .collect(),
        created_at: Utc::now(),
        updated_at: Utc::now(),
        ..Default::default()
    };
    let mut book = SetBook::load(&store).unwrap();
    book.sets.push(set);
    book.save(&store).unwrap();
}

/// A set built from a recording says how each track came in, from the recording's report. As
/// many tracks as a set record holds fit a record and the request writing it, with every field
/// of every track filled as long as the Lexicon takes (ASCII); an older data server's 150 KB
/// doesn't, which the plan says. One track more is refused.
#[test]
fn a_set_says_how_tracks_came_in_and_holds_as_many_as_a_record_can() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("store");
    save_heard_set(&root, "3m2abcdefgh22", 2, 12);
    locallibrary::testing::flags_answered(&root, &[keys::ATMOSPHERE_PUBLISHING]);
    let plan = api::set_publish_plan(&root, &publish_set("3m2abcdefgh22")).unwrap();
    let tracks = plan.record["tracks"].as_array().unwrap();
    assert!(tracks[0].get("transitionIn").is_none(), "the first track");
    assert_eq!(
        tracks[1]["transitionIn"],
        json!({ "technique": "blend", "durationMs": 20000, "harmony": "energyBoost", "tempoChangePermille": -159 })
    );
    assert_eq!(tracks[1]["recordingMbId"], format!("mbid:{}", Uuid::from_u128(1)));
    assert!(plan.notes.is_empty(), "{:?}", plan.notes);

    let most = publish::SET_TRACK_LIMIT;
    save_heard_set(&root, "3m2abcdefgh23", most, 256);
    let plan = api::set_publish_plan(&root, &publish_set("3m2abcdefgh23")).unwrap();
    let r = &plan.record;
    assert_eq!(r["tracks"][most - 1]["trackName"].as_str().unwrap().len(), 256);
    assert!(r["tracks"][most - 1]["transitionIn"].is_object());
    let request = json!({ "repo": DID, "collection": SET, "rkey": plan.rkey, "record": r, "swapRecord": Value::Null });
    let size = request.to_string().len();
    assert!(size < 1_000_000, "{size} bytes");
    assert!(size > publish::OLDER_PDS_REQUEST_BYTES, "{size} bytes");
    let record = r.to_string().len();
    let note =
        format!("the record is {} KB: a data server not updated since May 2026 refuses one over 150 KB", record / 1024);
    assert_eq!(plan.notes, [note]);

    save_heard_set(&root, "3m2abcdefgh24", most + 1, 1);
    let err = api::set_publish_plan(&root, &publish_set("3m2abcdefgh24")).unwrap_err();
    assert_eq!(err.code(), "invalid");
    assert!(
        err.to_string().contains(&format!("the set has {} tracks, more than a set record holds ({most})", most + 1)),
        "{err}"
    );
}

fn publish_set(set: &str) -> SetPublishRequest {
    SetPublishRequest { set: set.into(), hide: vec![] }
}

/// With the website saying publishing is off (or saying nothing), every write, an upload's plan and
/// importing published settings say it isn't available yet, naming the flag, and nothing is written
/// to the data server. A record's plan is a preview that says so, and asks the directory and the
/// data server nothing. With it on, it publishes; uploading a recording also waits on its own flag.
#[test]
fn publishing_waits_on_its_flag() {
    let pds = network_with_flags_off();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("store");
    sign_in(&root, &pds.url, PUBLISHING, LATER, Some("refresh-1"));
    set(&root, &[("quantize", "off")]);
    let set = save_set(&root, "3m2abcdefgh22", &[]);
    let off = |e: locallibrary::Error, flag: &str| {
        assert_eq!((e.code(), e.reason()), ("invalid", Some(Reason::Unavailable)), "{e}");
        assert_eq!(e.detail().fields["flag"], flag, "{e}");
        e.to_string()
    };
    let publishing = "publishing to an Atmosphere account isn't available yet";
    // A drive to build the profile from: planning comes before the refusal.
    let drive = common::bigger_drive(dir.path(), "Main");
    let profile = ProfileRequest { drives: vec![drive.display().to_string()], ..Default::default() };
    let upload = api::SetUploadRequest { set: set.id.clone(), max_bytes: None, hide: vec![] };
    let import = ImportPublishedSettings { from: Some(DID.into()), replace: false };
    let lib = common::library(&drive);
    let list = lib.playlists.iter().find(|p| !p.is_folder).expect("a playlist");
    let playlist = api::PlaylistPublishRequest {
        library: common::path(&drive).into(),
        playlist: lib.playlist_path(list.id),
        picks: true,
    };
    // The flag's own answer is all that's asked.
    assert!(!locallibrary::flags::check(&root, keys::ATMOSPHERE_PUBLISHING));
    let flag_asked = pds.requests().len();
    for plan in [
        api::settings_publish_plan(&root),
        api::set_publish_plan(&root, &publish_set(&set.id)),
        api::playlist_publish_plan(&root, &playlist),
    ] {
        let plan = plan.unwrap();
        assert!(plan.plan.notes.iter().any(|n| n.contains("only a preview")), "{:?}", plan.plan.notes);
    }
    let refused = [
        api::settings_publish_apply(&root).map(drop),
        api::profile_publish_apply(&root, &profile, &Ctx::silent()).map(drop),
        api::set_publish_apply(&root, &publish_set(&set.id)).map(drop),
        api::set_upload_plan(&root, &upload).map(drop),
        api::settings_import_published_plan(&root, &import).map(drop),
        api::playlist_publish_apply(&root, &playlist).map(drop),
    ];
    for r in refused {
        assert_eq!(off(r.unwrap_err(), keys::ATMOSPHERE_PUBLISHING), publishing);
    }
    let asked: Vec<String> = pds.requests().into_iter().map(|r| r.path).collect();
    let writes = ["putRecord", "createRecord", "deleteRecord", "applyWrites", "uploadBlob"];
    assert!(!asked.iter().any(|p| writes.iter().any(|w| p.ends_with(w))), "{asked:?}");
    assert_eq!(asked.len(), flag_asked, "nothing asked after the flag: {asked:?}");

    // On: a plan made now publishes, but uploads wait on their own flag.
    locallibrary::testing::flags_answered(&root, &[keys::ATMOSPHERE_PUBLISHING]);
    let plan = api::settings_publish_plan(&root).unwrap();
    assert!(plan.apply(None, &Ctx::silent()).unwrap().written);
    let e = api::set_upload_plan(&root, &upload).unwrap_err();
    assert_eq!(off(e, keys::ATMOSPHERE_RECORDING_UPLOADS), "uploading recordings isn't available yet");

    // Turned off between planning and applying: the write is refused too.
    let plan = api::set_publish_plan(&root, &publish_set(&set.id)).unwrap();
    locallibrary::testing::flags_answered(&root, &[]);
    assert_eq!(off(plan.apply(None, &Ctx::silent()).unwrap_err(), keys::ATMOSPHERE_PUBLISHING), publishing);
    assert!(pds.record(DID, SET, &set.id).is_none());
}

#[test]
fn a_set_goes_out_as_its_record_with_nothing_private() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("store");
    let set = save_set(&root, "3m2abcdefgh22", &["0123456789abcdef0123456789abcdef"]);
    locallibrary::testing::flags_answered(&root, &[keys::ATMOSPHERE_PUBLISHING]);
    let store = Store::open(&root).unwrap();
    let hide = PrefsUpdate {
        hide: vec!["floorplan - never grow old".into()],
        hide_artist: vec!["Rihanna".into()],
        ..Default::default()
    };
    api::profile_prefs_update(&store, &hide).unwrap();

    // Signed out, the record can be looked at (`--dry-run`), not published.
    let req = SetPublishRequest { set: "friday warm-up".into(), hide: vec![6] };
    let plan = api::set_publish_plan(&root, &req).unwrap();
    assert!(plan.account.is_none() && plan.uri.is_none() && plan.current.is_none());
    assert_eq!(plan.rkey, set.id);
    let r = &plan.record;
    lexicon::validate(SET, r).unwrap();
    assert_eq!(
        (&r["title"], &r["date"], &r["kind"], &r["venue"]),
        (&json!("Friday warm-up"), &json!("2026-10-03"), &json!("club"), &json!("Fabric"))
    );
    assert_eq!(
        r["location"],
        json!({ "$type": lexicon::ADDRESS, "name": "Fabric", "locality": "London", "country": "GB" })
    );
    assert_eq!(r["event"], "at://did:plc:club/community.lexicon.calendar.event/3lte3c7x43l2e");
    assert_eq!(r["playedWith"], json!([{ "name": "Ayla", "did": "did:plc:ayla" }, { "name": "Sam" }]));
    assert_eq!(r["links"], json!([{ "uri": "https://www.mixcloud.com/dj/friday-warm-up/", "name": "Mixcloud" }]));
    assert_eq!(r["recording"], json!({ "uri": PLYR_TRACK, "cid": PLYR_TRACK_CID }));
    assert_eq!(r["sources"], json!([{ "kind": "history" }, { "kind": "mix" }, { "kind": "added" }]));
    let tracks = r["tracks"].as_array().unwrap();
    assert_eq!(
        tracks[0],
        json!({
            "trackName": "Glue",
            "trackKey": "isrc:GBAHT1700123",
            "artist": "Bicep",
            "isrc": "GBAHT1700123",
            "bpmCentis": 12998,
            "key": "8A",
            "startSeconds": 0,
        })
    );
    assert_eq!(tracks[1], json!({ "unidentified": true, "startSeconds": 300 }), "marked unnamed");
    assert_eq!(tracks[2], json!({ "unidentified": true, "startSeconds": 600 }), "the profile hides the track");
    assert_eq!(tracks[3], json!({ "unidentified": true, "startSeconds": 900 }), "the profile hides the artist");
    assert_eq!(
        tracks[4],
        json!({ "trackName": "Baby", "trackKey": "name:four tet\nbaby\n", "artist": "Four Tet", "startSeconds": 1200 })
    );
    assert_eq!(tracks[5], json!({ "unidentified": true, "startSeconds": 1500 }), "hidden as asked");
    assert_eq!(
        plan.notes,
        [
            "track 2 isn't named: marked unnamed (`sets edit --named`)",
            "track 6 isn't named: hidden as asked",
            "tracks 3, 4 aren't named: hidden by your profile (`profile unhide`)",
        ]
    );
    // The notes, the recording, the sessions, the files and the set's own bookkeeping stay here.
    let text = r.to_string();
    for private in
        ["PRIVATE", "REC001", "report-7f3a", "0123456789abcdef", "Contents", "updatedAt", "unnamed", "origin"]
    {
        assert!(!text.contains(private), "{private}: {text}");
    }
    assert_eq!(api::set_publish_apply(&root, &req).unwrap_err().code(), "account");

    let bad = |req: SetPublishRequest| api::set_publish_plan(&root, &req).unwrap_err().code();
    assert_eq!(bad(SetPublishRequest { hide: vec![7], ..req.clone() }), "invalid");
    assert_eq!(bad(SetPublishRequest { hide: vec![0], ..req.clone() }), "invalid");
    assert_eq!(bad(publish_set("Saturday")), "not_found");
    assert_eq!(api::set_publish_plan(&dir.path().join("nowhere"), &req).unwrap_err().code(), "not_found");
    // Without a country, there's no address to give the city in.
    let mut book = SetBook::load(&store).unwrap();
    book.sets[0].country = None;
    book.save(&store).unwrap();
    let plan = api::set_publish_plan(&root, &req).unwrap();
    assert!(plan.record.get("location").is_none() && plan.record["venue"] == "Fabric");
    assert_eq!(plan.notes.last().unwrap(), "the city is left out: it goes out with a country (`sets edit --country`)");
    // A set that doesn't fit the Lexicon isn't planned.
    book.sets[0].links = vec![SetLink { uri: "mixcloud dot com".into(), name: None, from: None }];
    book.save(&store).unwrap();
    let err = api::set_publish_plan(&root, &req).unwrap_err().to_string();
    assert!(err.contains("links[0].uri isn't a URI"), "{err}");
}

#[test]
fn a_set_and_the_profile_go_where_they_should() {
    let pds = network();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("store");
    sign_in(&root, &pds.url, PUBLISHING, LATER, Some("refresh-1"));
    let set = save_set(&root, "3m2abcdefgh22", &[]);

    let plan = api::set_publish_plan(&root, &publish_set("last")).unwrap();
    assert_eq!(plan.uri, Some(format!("at://{DID}/{SET}/{}", set.id)));
    assert!(plan.current.is_none() && !plan.destructive);
    let published = api::set_publish_apply(&root, &publish_set("last")).unwrap();
    assert_eq!(published.uri, format!("at://{DID}/{SET}/{}", set.id), "the key is the set's id");
    let (first, _) = pds.record(DID, SET, &set.id).unwrap();
    assert_eq!(without(first.clone(), "createdAt"), without(plan.record.clone(), "createdAt"));

    // Again: as published, so nothing to write. What's published is read once.
    let reads = pds.calls(GET).len();
    let plan = api::set_publish_plan(&root, &publish_set("last")).unwrap();
    assert_eq!(pds.calls(GET).len(), reads + 1);
    assert!(!plan.changed && plan.noop, "{:?}", plan.notes);
    assert!(!api::set_publish_apply(&root, &publish_set("last")).unwrap().written);
    // Edited, it replaces its record, keeping when it was first published.
    let store = Store::open(&root).unwrap();
    let mut book = SetBook::load(&store).unwrap();
    book.sets[0].title = Some("Friday closing".into());
    book.save(&store).unwrap();
    let plan = api::set_publish_plan(&root, &publish_set("last")).unwrap();
    assert!(plan.changed && plan.destructive);
    assert!(plan.apply(None, &Ctx::silent()).unwrap().written);
    let (second, _) = pds.record(DID, SET, &set.id).unwrap();
    assert_eq!((second["title"].as_str(), &second["createdAt"]), (Some("Friday closing"), &first["createdAt"]));
    assert!(pds.calls(PUT).last().unwrap().json()["swapRecord"].is_string());
    assert_eq!(SetBook::load(&store).unwrap().sets[0].id, set.id, "the set keeps its id");

    // The set changed since the plan read it: refused, nothing sent.
    let plan = api::set_publish_plan(&root, &SetPublishRequest { set: "last".into(), hide: vec![1] }).unwrap();
    let mut book = SetBook::load(&store).unwrap();
    book.sets[0].title = Some("Friday".into());
    book.save(&store).unwrap();
    let writes = pds.calls(PUT).len();
    assert_eq!(plan.apply(None, &Ctx::silent()).unwrap_err().code(), "stale_plan");
    assert_eq!(pds.calls(PUT).len(), writes);

    let drive = common::bigger_drive(dir.path(), "Main");
    common::add_history(&drive, "HISTORY 001", &[1, 2, 3, 4, 5, 6]);
    let profile = ProfileRequest { drives: vec![drive.display().to_string()], ..Default::default() };
    let published = api::profile_publish_apply(&root, &profile, &Ctx::silent()).unwrap();
    assert_eq!(published.uri, format!("at://{DID}/{PROFILE}/self"));
    let (record, _) = pds.record(DID, PROFILE, "self").unwrap();
    assert_eq!(record["sets"]["total"]["count"], 1);
    assert!(record.get("signature").is_none());
}

/// Deleting a published set deletes its record and its recording's from the account too, in
/// DPoP-bound `deleteRecord`s of whatever version is there, the set's first (so it never points at
/// a recording that's gone), before the set: when the session may not delete them or the server
/// refuses, the set stays. They go whatever the directory has read. A set deleted signed out sends
/// nothing.
#[test]
fn deleting_a_published_set_deletes_its_record_and_recording() {
    let pds = network();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("store");
    let id = "3m2abcdefgh22";
    let by_id = |id: &str| SetRef { set: Some(id.into()), venue: None };
    let left = |root: &Path| -> Vec<String> {
        SetBook::load(&Store::open(root).unwrap()).unwrap().sets.into_iter().map(|s| s.id).collect()
    };
    // Its recording, as `sets upload` publishes it under the set's key.
    let recording = json!({
        "$type": RECORDING,
        "audio": { "$type": "blob", "ref": { "$link": PLYR_TRACK_CID }, "mimeType": "audio/mpeg", "size": 1 },
        "createdAt": "2026-10-05T00:00:00.000Z",
    });
    // Given create and update only, as the permission set was before it took delete.
    let mut without_delete = PUBLISHING.to_string();
    for c in [SET, RECORDING] {
        without_delete =
            without_delete.replace(&format!("repo:{c} "), &format!("repo:{c}?action=create&action=update "));
    }
    sign_in(&root, &pds.url, &without_delete, LATER, Some("refresh-1"));
    save_set(&root, id, &[]);
    save_set(&root, "3m2zzzzzzzz22", &[]);
    api::set_publish_apply(&root, &publish_set(id)).unwrap();
    pds.put(DID, RECORDING, id, recording.clone());
    let uris = [format!("at://{DID}/{SET}/{id}"), format!("at://{DID}/{RECORDING}/{id}")];
    assert_eq!(api::set_published_uris(&root, id).unwrap(), uris);
    assert!(api::set_published_uris(&root, "3m2zzzzzzzz22").unwrap().is_empty());
    let store = Store::open(&root).unwrap();
    let on_account = |c: &str| pds.record(DID, c, id).is_some();

    let err = api::set_delete(&store, &by_id(id)).unwrap_err();
    assert_eq!(err.reason(), Some(Reason::MissingScope), "{err}");
    assert!(err.to_string().contains("sign in again, allowing publishing"), "{err}");
    assert!(pds.calls(DELETE).is_empty(), "stopped before the server");
    assert!(on_account(SET) && on_account(RECORDING) && left(&root).contains(&id.to_string()));

    sign_in(&root, &pds.url, PUBLISHING, LATER, Some("refresh-2"));
    pds.set_writes(Writes::RefuseToken);
    let err = api::set_delete(&store, &by_id(id)).unwrap_err();
    assert_eq!(err.reason(), Some(Reason::SessionEnded), "{err}");
    assert!(err.to_string().ends_with("; sign in again, allowing publishing"), "{err}");
    assert!(on_account(SET) && on_account(RECORDING) && left(&root).contains(&id.to_string()));

    pds.set_writes(Writes::Accept);
    let before = pds.calls(DELETE).len();
    assert_eq!(api::set_delete(&store, &by_id(id)).unwrap().id, id);
    for c in [SET, RECORDING] {
        assert!(!on_account(c) && pds.indexed(DID, c, id).is_none(), "{c} is gone");
    }
    assert_eq!(left(&root), ["3m2zzzzzzzz22"]);
    let deleted: Vec<Value> = pds.calls(DELETE)[before..]
        .iter()
        .filter(|d| d.dpop().unwrap().1["nonce"] == "nonce-1")
        .inspect(|d| assert_eq!(d.header("authorization"), Some("DPoP access-token")))
        .map(|d| d.json())
        .collect();
    let body = |c: &str| json!({ "repo": DID, "collection": c, "rkey": id });
    assert_eq!(deleted, [body(SET), body(RECORDING)], "whatever version is there, the set's first");
    assert!(api::set_published_uris(&root, id).unwrap().is_empty());

    // Never published: the server has none, so nothing on it changes.
    api::set_delete(&store, &by_id("3m2zzzzzzzz22")).unwrap();
    assert!(left(&root).is_empty());

    // A recording published without the set's record: it goes too.
    save_set(&root, id, &[]);
    pds.put(DID, RECORDING, id, recording.clone());
    api::set_delete(&store, &by_id(id)).unwrap();
    assert!(!on_account(RECORDING) && left(&root).is_empty());

    // Both published, and the directory hasn't read them, or can't be reached: they go.
    for reachable in [true, false] {
        save_set(&root, id, &[]);
        for (c, record) in [(SET, json!({ "$type": SET })), (RECORDING, recording.clone())] {
            pds.put_unindexed(DID, c, id, record);
        }
        pds.set_firehose(false);
        if !reachable {
            locallibrary::testing::directory_on_this_thread(Some("http://127.0.0.1:9".into()));
        }
        api::set_delete(&store, &by_id(id)).unwrap();
        assert!(!on_account(SET) && !on_account(RECORDING) && left(&root).is_empty(), "{reachable}");
    }
    locallibrary::testing::directory_on_this_thread(Some(pds.url.clone()));
    pds.set_firehose(true);

    // A session that may not publish: a set the directory doesn't have is deleted here, with no
    // error and nothing sent.
    sign_in(&root, &pds.url, "atproto", LATER, Some("refresh-3"));
    save_set(&root, id, &[]);
    let before = pds.calls(DELETE).len();
    api::set_delete(&store, &by_id(id)).unwrap();
    assert!(pds.calls(DELETE).len() == before && left(&root).is_empty());
    sign_in(&root, &pds.url, PUBLISHING, LATER, Some("refresh-4"));

    // Signed out, nothing is asked: the set goes, and a record published from it stays.
    save_set(&root, id, &[]);
    api::set_publish_apply(&root, &publish_set(id)).unwrap();
    atmosphere::logout(&root).unwrap();
    let before = pds.requests().len();
    api::set_delete(&store, &by_id(id)).unwrap();
    assert_eq!(pds.requests().len(), before);
    assert!(on_account(SET) && left(&root).is_empty());
}

#[test]
fn a_first_publish_doesnt_replace_one_made_meanwhile() {
    let pds = network();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("store");
    sign_in(&root, &pds.url, PUBLISHING, LATER, Some("refresh-1"));
    set(&root, &[("quantize", "off")]);
    let plan = api::settings_publish_plan(&root).unwrap();
    assert!(plan.current.is_none());
    // Another computer publishes first.
    let theirs = json!({ "$type": SETTINGS, "updatedAt": "2026-10-05T00:00:00.000Z" });
    pds.put(DID, SETTINGS, "self", theirs.clone());
    let err = plan.apply(None, &Ctx::silent()).unwrap_err();
    assert_eq!(err.code(), "stale_plan", "{err}");
    assert_eq!(pds.record(DID, SETTINGS, "self").unwrap().0, theirs, "theirs stays");
}

#[test]
fn a_plan_is_written_only_to_the_account_it_was_for() {
    let pds = network();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("store");
    sign_in(&root, &pds.url, PUBLISHING, LATER, Some("refresh-1"));
    set(&root, &[("quantize", "off")]);
    let plan = api::settings_publish_plan(&root).unwrap();
    assert_eq!(plan.account.as_ref().unwrap().did, DID);
    // Someone signs in with another account (in another window, say) before it's confirmed.
    sign_in_as(&root, session_json("did:plc:someoneelse", "s1", &pds.url, PUBLISHING, Some("refresh-2"), LATER));
    let err = plan.apply(None, &Ctx::silent()).unwrap_err();
    assert_eq!(err.code(), "stale_plan", "{err}");
    assert!(err.to_string().contains("did:plc:someoneelse is signed in now"), "{err}");
    assert!(pds.calls(PUT).is_empty() && pds.record("did:plc:someoneelse", SETTINGS, "self").is_none());
}

#[test]
fn checking_asks_the_server_and_says_when_it_refuses() {
    let pds = network();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("store");
    sign_in(&root, &pds.url, "atproto", LATER, Some("refresh-1"));
    pds.set_account(DID, "dj.example.com");
    let info = api::account_check(&root, &Ctx::silent()).unwrap();
    assert_eq!(info.handle.as_deref(), Some("dj.example.com"));
    let asked = pds.calls("com.atproto.server.getSession");
    assert_eq!(asked.last().unwrap().header("authorization"), Some("DPoP access-token"));

    // The DJ revoked locallibrary in their account's settings: the token is refused.
    pds.set_writes(Writes::RefuseToken);
    let err = api::account_check(&root, &Ctx::silent()).unwrap_err();
    assert_eq!(err.reason(), Some(Reason::SessionEnded), "{err}");
    assert!(err.to_string().contains("didn't accept the session"), "{err}");
}

#[test]
fn signing_out_revokes_the_refresh_token_too() {
    let pds = network();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("store");
    sign_in(&root, &pds.url, "atproto", LATER, Some("refresh-1"));
    let r = api::account_logout(&root).unwrap();
    assert!(r.revoked && r.left_behind.is_none());
    let revoked: Vec<String> = pds
        .requests()
        .iter()
        .filter(|r| r.path == "/oauth/revoke")
        .map(|r| String::from_utf8_lossy(&r.body).into_owned())
        .collect();
    assert_eq!(revoked.len(), 2, "{revoked:?}");
    assert!(revoked[0].contains("token=refresh-1") && revoked[1].contains("token=access-token"), "{revoked:?}");
    assert!(atmosphere::status(&root).unwrap().is_none());

    // A server that won't revoke them: signed out here, and said so.
    sign_in(&root, &pds.url, "atproto", LATER, Some("refresh-1"));
    pds.set_revocation(400);
    let r = api::account_logout(&root).unwrap();
    assert!(r.account.is_some() && !r.revoked);
    assert!(atmosphere::status(&root).unwrap().is_none());
}

#[test]
fn signing_out_of_a_session_that_has_ended_says_whose_it_was() {
    let pds = network();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("store");
    // Ran out, with nothing to refresh it: finding that out removes it.
    sign_in(&root, &pds.url, "atproto", "2026-01-01T00:00:00.000Z", None);
    let r = api::account_logout(&root).unwrap();
    assert_eq!(r.account.map(|a| a.did).as_deref(), Some(DID));
    assert!(!r.revoked && r.left_behind.is_none());
    assert!(atmosphere::status(&root).unwrap().is_none());
}

#[test]
fn importing_adds_to_the_base_unless_asked_to_replace_it() {
    let pds = network();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("store");
    set(&root, &[("quantize", "off"), ("jog_mode", "cdj")]);
    let mut unknown: serde_json::Map<String, Value> =
        (0..30).map(|i| (format!("newSetting{i}"), Value::from("on"))).collect();
    unknown.insert("quantize".into(), "on".into());
    unknown.insert("evil\u{1b}]0;owned\u{7}".into(), "on".into());
    let theirs = json!({ "$type": SETTINGS, "player": unknown, "updatedAt": "2026-10-05T00:00:00.000Z" });
    pds.put(DID, SETTINGS, "self", theirs);
    let from = ImportPublishedSettings { from: Some(DID.into()), replace: false };

    // Theirs over yours; what they didn't publish stays.
    let plan = api::settings_import_published_plan(&root, &from).unwrap();
    assert_eq!(plan.changes.len(), 1, "{:?}", plan.changes);
    assert_eq!((plan.changes[0].from.as_deref(), plan.changes[0].to.as_deref()), (Some("off"), Some("on")));
    assert!(plan.summary[0].starts_with("add the 1 settings"), "{:?}", plan.summary);
    // A few of the settings this version doesn't know say enough, and none plays with the terminal.
    assert_eq!(plan.warnings.len(), 21, "{:?}", plan.warnings);
    assert!(plan.warnings.last().unwrap().contains("left out 11 more"), "{:?}", plan.warnings);
    assert!(plan.published.skipped.iter().all(|s| !s.chars().any(char::is_control)), "{:?}", plan.published.skipped);
    let profile = api::settings_import_published_apply(&root, &from).unwrap();
    assert_eq!(profile.base, [("jog_mode".to_string(), "cdj".to_string()), ("quantize".into(), "on".into())].into());

    // Asked to replace: the base becomes theirs.
    let replace = ImportPublishedSettings { replace: true, ..from };
    let plan = api::settings_import_published_plan(&root, &replace).unwrap();
    assert_eq!(plan.changes.len(), 1);
    assert_eq!((plan.changes[0].key.as_str(), plan.changes[0].to.as_deref()), ("jog_mode", None));
    let profile = api::settings_import_published_apply(&root, &replace).unwrap();
    assert_eq!(profile.base, [("quantize".to_string(), "on".to_string())].into());
}

/// What the account published before Local Network's directory kept it: the first plan has the
/// directory read the account again, with a token the account's server signed for that one method
/// at the website, and sees it; from then on the directory isn't asked again.
#[test]
fn what_was_published_before_the_directory_kept_it_is_read_again_once() {
    let pds = network();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("store");
    sign_in(&root, &pds.url, PUBLISHING, LATER, Some("refresh-1"));
    set(&root, &[("quantize", "off")]);
    let earlier = json!({ "$type": SETTINGS, "player": { "quantize": "on" }, "updatedAt": "2026-10-01T00:00:00.000Z" });
    let cid = pds.put_unindexed(DID, SETTINGS, "self", earlier.clone());
    pds.put_unindexed("did:plc:someoneelse", SETTINGS, "self", earlier.clone());

    let plan = api::settings_publish_plan(&root).unwrap();
    assert_eq!(plan.current.as_ref().map(|c| (&c.value, c.cid.as_str())), Some((&earlier, cid.as_str())));
    assert!(plan.notes.is_empty(), "{:?}", plan.notes);
    let asked = pds.calls("com.atproto.server.getServiceAuth");
    assert_eq!(asked.len(), 1);
    let website = format!("did:web:{}", pds.url.trim_start_matches("http://").replace(':', "%3A"));
    assert_eq!((asked[0].query["aud"].as_str(), asked[0].query["lxm"].as_str()), (website.as_str(), REQUEST_INDEX));
    assert_eq!(asked[0].header("authorization"), Some("DPoP access-token"));
    let index = pds.calls(REQUEST_INDEX);
    assert_eq!(index.len(), 1);
    assert!(index[0].method == "POST" && index[0].header("authorization").unwrap().starts_with("Bearer "));
    assert!(pds.indexed("did:plc:someoneelse", SETTINGS, "self").is_none(), "only the caller's own");

    // Replacing it names the version the directory had.
    assert!(plan.apply(None, &Ctx::silent()).unwrap().written);
    assert_eq!(pds.calls(PUT).last().unwrap().json()["swapRecord"], cid.as_str());
    api::settings_publish_plan(&root).unwrap();
    assert_eq!(pds.calls(REQUEST_INDEX).len(), 1, "asked once");
    assert_eq!(atmosphere::store::AccountFile::load(&root).unwrap().indexed, [DID]);
    assert!(pds.calls(PDS_GET).is_empty());
}

/// A directory that hasn't finished reading, or a session that may not ask it to: the plan says
/// so and goes on with what the directory has, and it's asked again next time. Replacing a record
/// the directory doesn't have yet is refused at the data server, saying to run it again.
#[test]
fn a_directory_that_hasnt_read_the_account_yet_is_asked_again() {
    let pds = network();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("store");
    sign_in(&root, &pds.url, PUBLISHING, LATER, Some("refresh-1"));
    set(&root, &[("quantize", "off")]);
    pds.put_unindexed(DID, SETTINGS, "self", json!({ "$type": SETTINGS, "updatedAt": "2026-10-01T00:00:00.000Z" }));
    pds.set_index_finishes(false);
    let plan = api::settings_publish_plan(&root).unwrap();
    assert!(plan.current.is_none());
    assert_eq!(
        plan.notes,
        [
            "Local Network's directory couldn't be asked to read this account's earlier records (it's still reading them)"
        ]
    );
    let err = plan.apply(None, &Ctx::silent()).unwrap_err();
    assert_eq!(err.code(), "stale_plan", "{err}");
    assert!(err.to_string().contains("run it again in a minute, once the directory has caught up"), "{err}");

    pds.set_index_finishes(true);
    let plan = api::settings_publish_plan(&root).unwrap();
    assert!(plan.current.is_some() && plan.notes.is_empty(), "{:?}", plan.notes);
    assert_eq!(pds.calls(REQUEST_INDEX).len(), 2);

    // Signed in before publishing's permission set let it ask: it can't, and says how to.
    let other = dir.path().join("other");
    let without_asking = PUBLISHING.replace(" rpc:computer.localnetwork.directory.requestIndex?aud=*", "");
    sign_in(&other, &pds.url, &without_asking, LATER, Some("refresh-2"));
    set(&other, &[("quantize", "off")]);
    let plan = api::settings_publish_plan(&other).unwrap();
    assert!(
        plan.notes[0].ends_with("(the session doesn't allow it: sign in again, allowing publishing)"),
        "{:?}",
        plan.notes
    );
    assert_eq!(pds.calls(REQUEST_INDEX).len(), 2, "nothing asked");
}

/// The directory lags behind a write for a moment: a plan made meanwhile replaces nothing it
/// didn't see, and once the directory catches up, publishing goes on.
#[test]
fn a_write_the_directory_hasnt_caught_up_with_isnt_written_over() {
    let pds = network();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("store");
    sign_in(&root, &pds.url, PUBLISHING, LATER, Some("refresh-1"));
    set(&root, &[("quantize", "off")]);
    assert!(api::settings_publish_apply(&root).unwrap().written);
    pds.set_firehose(false);
    set(&root, &[("quantize", "on")]);
    assert!(api::settings_publish_apply(&root).unwrap().written);
    let (newest, _) = pds.record(DID, SETTINGS, "self").unwrap();

    set(&root, &[("jog_mode", "cdj")]);
    let err = api::settings_publish_apply(&root).unwrap_err();
    assert_eq!((err.code(), err.reason()), ("conflict", Some(Reason::Changed)), "{err}");
    assert_eq!(pds.record(DID, SETTINGS, "self").unwrap().0, newest, "the newest stays");
    pds.set_firehose(true);
    assert!(api::settings_publish_apply(&root).unwrap().written);
    assert_eq!(pds.record(DID, SETTINGS, "self").unwrap().0["player"]["jogMode"], "cdj");
}

/// Someone else's settings the directory doesn't have: it says so, without asking it to read
/// their account (only the account itself can).
#[test]
fn someone_elses_settings_the_directory_doesnt_have_arent_found() {
    let pds = network();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("store");
    sign_in(&root, &pds.url, PUBLISHING, LATER, Some("refresh-1"));
    pds.put_unindexed("did:plc:someoneelse", SETTINGS, "self", json!({ "$type": SETTINGS }));
    let from = ImportPublishedSettings { from: Some("did:plc:someoneelse".into()), ..Default::default() };
    let err = api::settings_import_published_plan(&root, &from).unwrap_err();
    assert_eq!(err.code(), "not_found");
    assert_eq!(
        err.to_string(),
        "not found: My Settings published by did:plc:someoneelse (Local Network's directory doesn't have them yet)"
    );
    assert!(pds.calls(REQUEST_INDEX).is_empty() && pds.calls(PDS_GET).is_empty());
}

/// A prep listen goes to teal.fm as one play once plays are on and it's long enough, keyed by when
/// it started: the same listen again writes nothing. Off, without the scope, or for a track the
/// profile hides or nothing identifies, nothing goes, and while publishing is off a play is
/// refused as every other record is.
#[test]
fn a_listen_goes_to_teal_once_when_plays_are_on() {
    use locallibrary::atmosphere::teal;
    let pds = network();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("store");
    sign_in(&root, &pds.url, PUBLISHING, LATER, Some("refresh-1"));
    let mut track = SetEntry::added("Bicep - Glue");
    (track.duration_secs, track.isrc) = (300, "GBAHT1700123".into());
    let started = "2026-10-03T22:15:00Z".parse().unwrap();
    let listen = |secs| api::TealListen { track: track.clone(), started, listened_secs: secs };
    assert_eq!(api::teal_listened(&root, &listen(300)).unwrap(), None, "off until turned on");
    let on = api::teal_plays_set(&root, &api::TealPlaysRequest { on: true }).unwrap();
    assert_eq!(on.missing_scope.as_deref(), Some(teal::PLAY_SCOPE), "the session can't write plays yet");

    sign_in(&root, &pds.url, &format!("{PUBLISHING} {}", teal::PLAY_SCOPE), LATER, Some("refresh-1"));
    assert_eq!(api::teal_plays_set(&root, &api::TealPlaysRequest { on: true }).unwrap().missing_scope, None);
    assert_eq!(api::teal_listened(&root, &listen(149)).unwrap(), None, "auditioning doesn't count");
    let unidentified = api::TealListen { track: SetEntry { isrc: String::new(), ..track.clone() }, ..listen(300) };
    assert_eq!(api::teal_listened(&root, &unidentified).unwrap(), None, "no ISRC or recording ID");
    let store = Store::open_or_init(&root).unwrap();
    let hide = PrefsUpdate { hide_artist: vec!["Bicep".into()], ..Default::default() };
    api::profile_prefs_update(&store, &hide).unwrap();
    assert_eq!(api::teal_listened(&root, &listen(300)).unwrap(), None, "the profile hides it");
    api::profile_prefs_update(&store, &PrefsUpdate { reset: true, ..Default::default() }).unwrap();
    assert!(pds.record(DID, teal::PLAY, &teal::play_key(started)).is_none(), "nothing written for them");
    let written = api::teal_listened(&root, &listen(150)).unwrap().expect("a play");
    let key = teal::play_key(started);
    assert_eq!(written.uri, format!("at://{DID}/{}/{key}", teal::PLAY));
    let (play, cid) = pds.record(DID, teal::PLAY, &key).unwrap();
    assert_eq!(play["trackName"], "Glue");
    // Refused for anything else, it says so and nothing's written.
    pds.set_writes(Writes::RefuseRecord);
    let refused = api::TealListen { started: "2026-10-03T23:00:00Z".parse().unwrap(), ..listen(300) };
    assert!(api::teal_listened(&root, &refused).is_err());
    assert!(pds.record(DID, teal::PLAY, &teal::play_key(refused.started)).is_none());
    pds.set_writes(Writes::Accept);
    // Refused by the server, as there's one there already: the play stays as it was.
    assert_eq!(api::teal_listened(&root, &listen(300)).unwrap(), None, "the same listen again");
    assert_eq!(pds.record(DID, teal::PLAY, &key).unwrap().1, cid);
    locallibrary::testing::flags_answered(&root, &[]);
    let later = api::TealListen { started: Utc::now(), ..listen(300) };
    let e = api::teal_listened(&root, &later).unwrap_err();
    assert_eq!(
        (e.reason(), &e.detail().fields["flag"]),
        (Some(Reason::Unavailable), &json!(keys::ATMOSPHERE_PUBLISHING))
    );
    assert!(pds.record(DID, teal::PLAY, &teal::play_key(later.started)).is_none());
    locallibrary::testing::flags_answered(&root, &[keys::ATMOSPHERE_PUBLISHING]);
    api::teal_plays_set(&root, &api::TealPlaysRequest { on: false }).unwrap();
    assert_eq!(api::teal_listened(&root, &api::TealListen { started: Utc::now(), ..listen(300) }).unwrap(), None);
}

/// While what the profile hides can't be read, no play is written: not with the store damaged, a
/// newer version's or gone, nor with the profile's choices damaged. Whole again, they hide it.
#[test]
fn a_listen_isnt_written_while_what_the_profile_hides_cant_be_read() {
    use locallibrary::atmosphere::teal;
    let pds = network();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("store");
    sign_in(&root, &pds.url, &format!("{PUBLISHING} {}", teal::PLAY_SCOPE), LATER, Some("refresh-1"));
    let store = Store::open_or_init(&root).unwrap();
    let hide = PrefsUpdate { hide_artist: vec!["Bicep".into()], ..Default::default() };
    api::profile_prefs_update(&store, &hide).unwrap();
    api::teal_plays_set(&root, &api::TealPlaysRequest { on: true }).unwrap();
    let mut track = SetEntry::added("Bicep - Glue");
    (track.duration_secs, track.isrc) = (300, "GBAHT1700123".into());
    let listen = api::TealListen { track, started: "2026-10-03T22:15:00Z".parse().unwrap(), listened_secs: 300 };

    let files = [root.join("store.json"), root.join(locallibrary::profile::PREFS_FILE)];
    let whole = files.each_ref().map(|f| std::fs::read(f).unwrap());
    let mut newer: Value = serde_json::from_slice(&whole[0]).unwrap();
    newer["format"] = json!(9999);
    let cases = [
        (0, Some(b"{ not json".to_vec())),
        (0, Some(newer.to_string().into_bytes())),
        (0, None),
        (1, Some(b"{ not json".to_vec())),
    ];
    for (file, broken) in cases {
        match &broken {
            Some(bytes) => std::fs::write(&files[file], bytes).unwrap(),
            None => std::fs::remove_file(&files[file]).unwrap(),
        }
        assert!(api::teal_listened(&root, &listen).is_err(), "{:?}: {broken:?}", files[file]);
        std::fs::write(&files[file], &whole[file]).unwrap();
    }
    assert_eq!(api::teal_listened(&root, &listen).unwrap(), None, "hidden");
    assert!(pds.record(DID, teal::PLAY, &teal::play_key(listen.started)).is_none());
}

/// A plan for a set with no event, signed in, suggests the shows on its day (or the day before)
/// as the directory has them: the DJ's own, however many they announced, and those another
/// manager of their project announced for it, never one claiming a project its author doesn't
/// manage. The DJ decides, and once linked, the set's record names the event.
#[test]
fn a_set_plan_suggests_the_shows_on_its_day_and_publishes_the_one_linked() {
    const SHOW: &str = "computer.localnetwork.show";
    const PROJECT: &str = "computer.localnetwork.project";
    let (root_did, partner) = ("did:plc:root", "did:plc:partner");
    let pds = network();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("store");
    sign_in(&root, &pds.url, PUBLISHING, LATER, Some("refresh-1"));
    let set = save_set(&root, "3m2abcdefgh22", &[]);
    let store = Store::open(&root).unwrap();
    let mut book = SetBook::load(&store).unwrap();
    book.sets[0].event = None;
    book.save(&store).unwrap();

    let project = |rkey: &str| format!("at://{root_did}/{PROJECT}/{rkey}");
    pds.put(root_did, PROJECT, "3m2ours", json!({ "managers": [DID, partner] }));
    pds.put(root_did, PROJECT, "3m2mine", json!({ "managers": [DID] }));
    pds.put(root_did, PROJECT, "3m2theirs", json!({ "managers": [partner] }));
    let event = |n: &str| format!("at://did:plc:venue/community.lexicon.calendar.event/{n}");
    let show = |name: &str, day: &str, n: &str, project: String| {
        let starts = format!("{day}T22:00:00+01:00");
        json!({ "name": name, "startsAt": starts, "event": { "uri": event(n) }, "project": project })
    };
    // The DJ's own show, older by key than 120 others they announced (more than a page).
    pds.put(DID, SHOW, "3m2a", show("Warehouse Friday", "2026-10-03", "own", project("3m2mine")));
    for i in 0..120 {
        pds.put(
            DID,
            SHOW,
            &format!("3m2z{i:03}"),
            show("Elsewhere", "2026-01-01", &format!("old{i}"), project("3m2mine")),
        );
    }
    // The other manager's show for their shared project, the night before: the set ran past midnight.
    pds.put(partner, SHOW, "3m2p", show("Thursday All Night", "2026-10-02", "partner", project("3m2ours")));
    // Theirs for a project the DJ isn't on, and one claiming the DJ's own project, aren't the DJ's.
    pds.put(partner, SHOW, "3m2q", show("Not Ours", "2026-10-03", "theirs", project("3m2theirs")));
    pds.put(partner, SHOW, "3m2r", show("Claimed", "2026-10-03", "claimed", project("3m2mine")));

    let plan = api::set_publish_plan(&root, &publish_set("3m2abcdefgh22")).unwrap();
    let linking = |n: &str| format!("`locallibrary sets edit {} --event {}` links it", set.short_id(), event(n));
    let suggested: Vec<&String> = plan.notes.iter().filter(|n| n.starts_with("played at")).collect();
    assert_eq!(
        suggested,
        [
            &format!("played at Warehouse Friday on 2026-10-03? {}", linking("own")),
            &format!("played at Thursday All Night on 2026-10-02? {}", linking("partner")),
        ],
        "{:?}",
        plan.notes
    );
    // A list the directory can't answer leaves out only its own shows.
    for (fails, left) in [(partner, "Warehouse Friday"), (DID, "Thursday All Night")] {
        pds.set_list_fails(Some(fails));
        let plan = api::set_publish_plan(&root, &publish_set("3m2abcdefgh22")).unwrap();
        let suggested: Vec<&String> = plan.notes.iter().filter(|n| n.starts_with("played at")).collect();
        assert!(suggested.len() == 1 && suggested[0].contains(left), "{fails}: {:?}", plan.notes);
    }
    pds.set_list_fails(None);

    let link = api::EditSet {
        set: set.id.clone(),
        fields: api::SetFields { event: Some(event("partner")), ..Default::default() },
        ..Default::default()
    };
    api::set_edit(&store, &link, &Ctx::silent()).unwrap();
    let plan = api::set_publish_plan(&root, &publish_set("3m2abcdefgh22")).unwrap();
    assert!(!plan.notes.iter().any(|n| n.starts_with("played at")), "linked: {:?}", plan.notes);
    assert!(api::set_publish_apply(&root, &publish_set("3m2abcdefgh22")).unwrap().written);
    assert_eq!(pds.record(DID, SET, &set.id).unwrap().0["event"], event("partner"));
}

/// A playlist goes out as its record under a key from its path, or as the DJ's Picks; sharing it
/// again replaces the same record, and a folder or a playlist the drive hasn't got is refused.
#[test]
fn a_playlist_is_shared_or_published_as_picks() {
    let pds = network();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("store");
    let scopes = format!(
        "{PUBLISHING} repo:computer.localnetwork.dj.picks?action=create&action=update \
         repo:computer.localnetwork.dj.playlist?action=create&action=update"
    );
    sign_in(&root, &pds.url, &scopes, LATER, Some("refresh-1"));
    let drive = common::bigger_drive(dir.path(), "Main");
    // In a folder, so its key is its path's, not its name's.
    let name = common::library(&drive).playlists.iter().find(|p| !p.is_folder).expect("a playlist").name.clone();
    common::apply(
        &drive,
        &[
            Edit::CreatePlaylist { path: "Shared".into(), folder: true },
            Edit::MovePlaylist { playlist: name, into: Some("Shared".into()), position: None },
        ],
    );
    let lib = common::library(&drive);
    let list = lib.playlists.iter().find(|p| !p.is_folder && !p.track_ids.is_empty()).expect("a playlist");
    let path = lib.playlist_path(list.id);
    assert!(path.starts_with("Shared/"), "{path}");
    let req =
        |picks| api::PlaylistPublishRequest { library: common::path(&drive).into(), playlist: path.clone(), picks };

    let plan = api::playlist_publish_plan(&root, &req(false)).unwrap();
    let key = publish::lists::playlist_key(&root, &path).unwrap();
    assert_eq!(plan.uri, Some(format!("at://{DID}/{}/{key}", lexicon::PLAYLIST)));
    assert_eq!(plan.record["tracks"].as_array().unwrap().len(), list.track_ids.len());
    assert!(api::playlist_publish_apply(&root, &req(false)).unwrap().written);
    let (shared, _) = pds.record(DID, lexicon::PLAYLIST, &key).unwrap();
    assert_eq!(shared["name"], list.name.as_str());
    assert!(!api::playlist_publish_apply(&root, &req(false)).unwrap().written, "as published: nothing to write");

    let picks = api::playlist_publish_apply(&root, &req(true)).unwrap();
    assert_eq!(picks.uri, format!("at://{DID}/{}/self", lexicon::PICKS));
    let (record, _) = pds.record(DID, lexicon::PICKS, "self").unwrap();
    assert_eq!(record["tracks"].as_array().unwrap().len(), list.track_ids.len());

    let missing = api::PlaylistPublishRequest { playlist: "Nowhere/Nothing".into(), ..req(false) };
    assert_eq!(api::playlist_publish_plan(&root, &missing).unwrap_err().code(), "not_found");
    if let Some(folder) = lib.playlists.iter().find(|p| p.is_folder) {
        let folder = api::PlaylistPublishRequest { playlist: lib.playlist_path(folder.id), ..req(false) };
        assert!(api::playlist_publish_plan(&root, &folder).unwrap_err().to_string().contains("is a folder"));
    }
}

/// A shared playlist and the Picks come down again: the playlist by its path in the library, or,
/// once it's renamed there, by the at:// URI it was published at. Signed out nothing can be, a
/// session that may not delete them deletes nothing, and the data server says when it had none.
#[test]
fn a_shared_playlist_or_the_picks_are_taken_down() {
    let pds = network();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("store");
    let drive = common::bigger_drive(dir.path(), "Main");
    let lib = common::library(&drive);
    let list = lib.playlists.iter().find(|p| !p.is_folder && !p.track_ids.is_empty()).expect("a playlist");
    let path = lib.playlist_path(list.id);
    let shared = |playlist: &str| api::PlaylistUnpublishRequest {
        drive: Some(common::path(&drive)),
        playlist: Some(playlist.into()),
        picks: false,
    };
    let picks = api::PlaylistUnpublishRequest { picks: true, ..Default::default() };

    let never = api::playlist_unpublish_plan(&root, &shared(&path)).unwrap_err();
    assert_eq!(never.code(), "not_found", "never shared from here: {never}");
    assert!(never.to_string().contains("at:// URI"), "{never}");
    let by_uri = api::PlaylistUnpublishRequest {
        playlist: Some(format!("at://{DID}/{}/0123456789abcdef", lexicon::PLAYLIST)),
        ..Default::default()
    };
    let signed_out = api::playlist_unpublish_plan(&root, &by_uri).unwrap();
    assert!(signed_out.account.is_none() && signed_out.uri.is_none());
    assert_eq!(api::playlist_unpublish_apply(&root, &picks).unwrap_err().code(), "account");

    let writes = format!(
        "{PUBLISHING} repo:computer.localnetwork.dj.picks?action=create&action=update \
         repo:computer.localnetwork.dj.playlist?action=create&action=update"
    );
    sign_in(&root, &pds.url, &writes, LATER, Some("refresh-1"));
    let publish = |picks| {
        let req = api::PlaylistPublishRequest { library: common::path(&drive).into(), playlist: path.clone(), picks };
        api::playlist_publish_apply(&root, &req).unwrap()
    };
    let uri = publish(false).uri;
    publish(true);
    let key = publish::lists::kept_key(&root, &path).unwrap().unwrap();
    let plan = api::playlist_unpublish_plan(&root, &shared(&path)).unwrap();
    assert_eq!(plan.uri.as_deref(), Some(uri.as_str()));
    assert_eq!(plan.missing_scope, Some(format!("repo:{}?action=delete", lexicon::PLAYLIST)));
    let err = api::playlist_unpublish_apply(&root, &shared(&path)).unwrap_err();
    assert_eq!(err.reason(), Some(Reason::MissingScope), "{err}");
    assert!(pds.record(DID, lexicon::PLAYLIST, &key).is_some(), "nothing deleted without the scope");

    let deletes = format!("{PUBLISHING} repo:computer.localnetwork.dj.picks repo:computer.localnetwork.dj.playlist");
    sign_in(&root, &pds.url, &deletes, LATER, Some("refresh-1"));
    let taken = api::playlist_unpublish_apply(&root, &shared(&path)).unwrap();
    assert_eq!((taken.uri.as_str(), taken.deleted), (uri.as_str(), true));
    assert!(pds.record(DID, lexicon::PLAYLIST, &key).is_none());
    let again = api::playlist_unpublish_plan(&root, &shared(&path)).unwrap();
    assert!(again.current.is_none() && again.missing_scope.is_none());
    assert!(!api::playlist_unpublish_apply(&root, &shared(&path)).unwrap().deleted, "nothing left to take down");

    // Renamed since it was shared: no key is kept for its new path, so its at:// URI finds it.
    publish(false);
    common::apply(&drive, &[Edit::RenamePlaylist { playlist: path.clone(), name: "Renamed".into() }]);
    let renamed = common::library(&drive).playlist_path(list.id);
    assert_eq!(api::playlist_unpublish_apply(&root, &shared(&renamed)).unwrap_err().code(), "not_found");
    assert!(pds.record(DID, lexicon::PLAYLIST, &key).is_some());
    // Another account's, with the same key: refused, naming both, and this account's stays.
    let theirs = uri.replace(DID, "did:plc:someoneelse");
    let req = api::PlaylistUnpublishRequest { playlist: Some(theirs), ..Default::default() };
    let asked = pds.requests().len();
    for refused in
        [api::playlist_unpublish_plan(&root, &req).map(drop), api::playlist_unpublish_apply(&root, &req).map(drop)]
    {
        let e = refused.unwrap_err();
        assert_eq!(e.code(), "invalid", "{e}");
        assert!(e.to_string().contains("did:plc:someoneelse") && e.to_string().contains(DID), "{e}");
    }
    assert_eq!(pds.requests().len(), asked, "nothing asked");
    // Its own, by the account's handle.
    let mut file = atmosphere::store::AccountFile::load(&root).unwrap();
    file.account.as_mut().unwrap().info.handle = Some("dj.example.com".into());
    file.save(&root).unwrap();
    let by_handle = uri.replace(DID, "dj.example.com");
    let req = api::PlaylistUnpublishRequest { playlist: Some(by_handle), ..Default::default() };
    assert_eq!(api::playlist_unpublish_plan(&root, &req).unwrap().uri.as_ref(), Some(&uri));
    assert!(pds.record(DID, lexicon::PLAYLIST, &key).is_some());
    let by_uri = api::PlaylistUnpublishRequest { playlist: Some(uri.clone()), ..Default::default() };
    assert!(api::playlist_unpublish_apply(&root, &by_uri).unwrap().deleted);
    assert!(pds.record(DID, lexicon::PLAYLIST, &key).is_none());

    // Publishing turned off since: what's public still comes down.
    locallibrary::testing::flags_answered(&root, &[]);
    assert!(api::playlist_unpublish_plan(&root, &picks).unwrap().current.is_some());
    assert!(api::playlist_unpublish_apply(&root, &picks).unwrap().deleted);
    assert!(pds.record(DID, lexicon::PICKS, "self").is_none());

    // One the directory hasn't read, or can't be asked about, is on the DJ's own server: the plan
    // doesn't say there's nothing, and it comes down.
    for reachable in [true, false] {
        pds.put_unindexed(DID, lexicon::PICKS, "self", json!({ "$type": lexicon::PICKS }));
        if !reachable {
            locallibrary::testing::directory_on_this_thread(Some("http://127.0.0.1:9".into()));
        }
        let plan = api::playlist_unpublish_plan(&root, &picks).unwrap();
        assert!(plan.current.is_none() && !plan.noop, "{:?}", plan.summary);
        let said = if reachable { "directory doesn't have" } else { "directory couldn't be asked about (" };
        assert!(plan.summary[0].starts_with("take down your Picks as "), "{:?}", plan.summary);
        assert!(plan.summary[0].contains(said) && plan.unasked.is_none() == reachable, "{:?}", plan.summary);
        assert!(plan.apply(None, &Ctx::silent()).unwrap().deleted, "{reachable}");
        assert!(pds.record(DID, lexicon::PICKS, "self").is_none());
    }

    let refused = [
        api::PlaylistUnpublishRequest { picks: true, ..shared(&path) },
        api::PlaylistUnpublishRequest { playlist: Some(uri.replace("dj.playlist", "dj.set")), ..Default::default() },
        api::PlaylistUnpublishRequest { drive: Some("Main".into()), playlist: Some(uri.clone()), picks: false },
        api::PlaylistUnpublishRequest { playlist: Some(path.clone()), ..Default::default() },
        api::PlaylistUnpublishRequest::default(),
    ];
    for req in refused {
        assert_eq!(api::playlist_unpublish_plan(&root, &req).unwrap_err().code(), "invalid", "{req:?}");
    }
}
