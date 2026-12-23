//! Properties of publishing to an Atmosphere account (`publish`, `atmosphere::lexicon`,
//! `api::*_publish_*`): the records built from settings, profile documents and sets fit their
//! Lexicons, survive JSON and read back; the Lexicon check refuses what breaks them; and random
//! sequences of edits published to a pretend data server (`support/mock_pds.rs`) leave it holding
//! what a model of the records says. Nothing here touches the network.

use crate::common;
use crate::mock_pds::{MockPds, Writes};
use crate::session::{DID, session_json, sign_in_as};

use indexmap::IndexMap;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use chrono::{DateTime, NaiveDate, Utc};
use hegel::generators as gs;
use hegel::{Generator, TestCase};
use locallibrary::api::{self, ImportPublishedSettings, ProfileRequest, SetPublishRequest, SetSettings};
use locallibrary::atmosphere::directory::Fetched;
use locallibrary::atmosphere::lexicon::{self, ADDRESS, PROFILE, SET, SETTINGS};
use locallibrary::atmosphere::repo;
use locallibrary::atmosphere::{self, AccountInfo, Client, Storage};
use locallibrary::equipment;
use locallibrary::error::Reason;
use locallibrary::fields::roles::{RoleField, RoleOrPart};
use locallibrary::fields::{Analyzer, FieldStore, FieldValue, Role};
use locallibrary::flags::keys;
use locallibrary::plugin::Analyzed;
use locallibrary::profile::{
    self, Basis, Count, DocEnergy, DocEra, DocLibrary, DocSets, DocShare, Precision, PrefsUpdate, ProfileDocument,
    Section,
};
use locallibrary::progress::Ctx;
use locallibrary::publish;
use locallibrary::sets::{
    EntryOrigin, LINK_LIMIT, MusicBrainzIds, Partner, Recording, Set, SetBook, SetEntry, SetLink,
};
use locallibrary::settings::{self, Category, SCHEMA, SettingDef};
use locallibrary::vault::Vault;
use loclib_plugin::StrongRef;
use serde_json::{Map, Value, json};
use unicode_segmentation::UnicodeSegmentation;
use uuid::Uuid;

const PUT: &str = "com.atproto.repo.putRecord";
/// A record's CID.
const CID: &str = "bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm";

/// A pretend data server, which Local Network's directory and website are at too for this test,
/// with publishing on for everyone.
fn network() -> MockPds {
    let pds = MockPds::start();
    locallibrary::testing::directory_on_this_thread(Some(pds.url.clone()));
    pds.set_flags(&[(keys::ATMOSPHERE_PUBLISHING, true, 0)], &[]);
    pds
}

/// Sign `DID` in on this computer (the session in files, not the keychain) with a session for
/// `pds` that was given `scopes`.
fn sign_in(root: &Path, pds: &str, scopes: &str) {
    sign_in_as(root, session_json(DID, "s1", pds, scopes, Some("refresh-1"), "2099-01-01T00:00:00.000Z"));
}

/// What a sign-in that allows publishing is given.
fn publishing() -> String {
    crate::mock_pds::allowed(&atmosphere::publish_scopes()).join(" ")
}

/// `v` without the fields that only say when.
fn timeless(mut v: Value) -> Value {
    if let Some(m) = v.as_object_mut() {
        for f in ["updatedAt", "generatedAt", "createdAt"] {
            m.remove(f);
        }
    }
    v
}

/// `v` as a record says it, whether as written or as the directory keeps it: without the fields
/// that only say when, its `$type`, or the fields the directory adds to a set.
fn as_said(v: Value) -> Value {
    let mut v = timeless(v);
    if let Some(m) = v.as_object_mut() {
        for f in ["$type", "trackCount", "namedTracks"] {
            m.remove(f);
        }
    }
    v
}

fn group(def: &SettingDef) -> &'static str {
    match def.category {
        Category::Player => "player",
        Category::Display => "display",
        Category::Mixer => "mixer",
    }
}

/// Any time from 1970 to 2100, to the nanosecond (records keep milliseconds).
#[hegel::test_helper]
fn time(tc: &TestCase) -> DateTime<Utc> {
    let last = DateTime::from_timestamp(4_102_444_800, 999_999_999).unwrap();
    tc.draw(gs::default::<DateTime<Utc>>().min_value(DateTime::UNIX_EPOCH.naive_utc()).max_value(last.naive_utc()))
}

/// A setting and one of its values.
#[hegel::test_helper]
fn setting(tc: &TestCase) -> (&'static SettingDef, &'static str) {
    let def = tc.draw(gs::sampled_from(SCHEMA.iter().collect::<Vec<_>>()));
    let choice = tc.draw(gs::sampled_from(def.choices)).id;
    (def, choice)
}

/// What each key of a base means: the setting and its value, or `None` for nothing this version
/// knows.
type Meanings = IndexMap<String, Option<(&'static str, &'static str)>>;

/// Settings as a profile's base: setting keys with one of their values, now and then spelled
/// loosely, or a key or value this version doesn't know; and what each key means.
#[hegel::test_helper]
fn loose_base(tc: &TestCase) -> (IndexMap<String, String>, Meanings) {
    let (mut base, mut meaning) = (IndexMap::new(), IndexMap::new());
    for _ in 0..tc.draw(gs::integers::<usize>().max_value(10)) {
        let (def, choice) = setting(tc);
        let (k, v, m) = match tc.draw(gs::integers::<u8>().max_value(5)) {
            0 => ("new_setting".to_string(), "on".to_string(), None),
            1 => (def.key.to_string(), "sideways".to_string(), None),
            2 => (
                format!(" {} ", def.key.to_uppercase().replace('_', "-")),
                choice.to_uppercase(),
                Some((def.key, choice)),
            ),
            _ => (def.key.to_string(), choice.to_string(), Some((def.key, choice))),
        };
        base.insert(k.clone(), v);
        meaning.insert(k, m);
    }
    (base, meaning)
}

/// Settings as `settings set` keeps them: each key once, with one of its values.
#[hegel::test_helper]
fn canonical_settings(tc: &TestCase, min: usize, max: usize) -> IndexMap<String, String> {
    let n = tc.draw(gs::integers::<usize>().min_value(min).max_value(max));
    (0..n).map(|_| setting(tc)).map(|(d, c)| (d.key.to_string(), c.to_string())).collect()
}

/// My Settings built from any base fit the settings Lexicon, survive JSON, and read back as the
/// settings the base sets (however loosely spelled), with nothing skipped and the time as
/// records carry it; groups with nothing in them stay out. Breaking a value's type, adding a
/// field the Lexicon doesn't have or dropping the time is refused.
#[hegel::test(test_cases = 300)]
fn prop_my_settings_fit_their_lexicon_and_read_back(tc: TestCase) {
    let (base, meaning) = loose_base(&tc);
    let now = time(&tc);
    let record = publish::settings_record(&base, now);
    lexicon::validate(SETTINGS, &record).unwrap();
    assert_eq!(serde_json::from_str::<Value>(&record.to_string()).unwrap(), record);

    let expected: IndexMap<String, String> =
        meaning.values().flatten().map(|(k, v)| (k.to_string(), v.to_string())).collect();
    let back = publish::settings_from_record(&record).unwrap();
    assert_eq!(back.values.clone().into_iter().collect::<IndexMap<_, _>>(), expected);
    assert!(back.skipped.is_empty(), "{:?}", back.skipped);
    assert_eq!(back.updated_at, Some(publish::timestamp(now)));
    assert_eq!(record["updatedAt"].as_str().unwrap().len(), "2026-10-05T12:00:00.123Z".len());
    for (field, v) in record.as_object().unwrap() {
        match field.as_str() {
            "$type" | "updatedAt" => {}
            g => assert!(["player", "display", "mixer"].contains(&g) && !v.as_object().unwrap().is_empty(), "{record}"),
        }
    }

    let mut broken = record.clone();
    let want = match tc.draw(gs::integers::<u8>().max_value(3)) {
        0 if !expected.is_empty() => {
            let (key, _) = expected.iter().next().unwrap();
            let def = settings::find(key).unwrap();
            let field = publish::camel(def.key);
            broken[group(def)][&field] = json!(1);
            format!("{}.{field} should be text", group(def))
        }
        1 => {
            broken["player"] = json!({ "slipReverse": "on" });
            "player.slipReverse isn't in the Lexicon".to_string()
        }
        2 => {
            broken.as_object_mut().unwrap().remove("updatedAt");
            "the record is missing updatedAt".to_string()
        }
        _ => {
            broken["display"] = json!("bright");
            "display should be an object".to_string()
        }
    };
    let err = lexicon::validate(SETTINGS, &broken).unwrap_err().to_string();
    assert!(err.contains(&want), "{err} (wanted {want})");
}

/// Reading someone's My Settings keeps each setting they published in its own group with a
/// value this version knows, and skips (on one line) everything else: settings in another
/// group, values or settings this version doesn't know, values that aren't text. Fields beside
/// the groups are passed over; a record of another type is refused.
#[hegel::test(test_cases = 300)]
fn prop_reading_my_settings_keeps_what_it_knows_and_skips_the_rest(tc: TestCase) {
    let mut record = Map::new();
    // For each group and field, whether it's a known setting (its key and value) or skipped.
    let mut known: IndexMap<(String, String), Option<(String, String)>> = IndexMap::new();
    for name in ["player", "display", "mixer"] {
        if !tc.draw(gs::booleans()) {
            continue;
        }
        let mut fields = Map::new();
        for _ in 0..tc.draw(gs::integers::<usize>().max_value(6)) {
            let (def, choice) = setting(&tc);
            let field = publish::camel(def.key);
            let (field, value, meant) = match tc.draw(gs::integers::<u8>().max_value(5)) {
                0 => (field, json!("sideways"), None),
                1 => (field, tc.draw(gs::sampled_from(vec![json!(1), json!(true), Value::Null, json!(["on"])])), None),
                2 => {
                    let odd = format!("new{}", tc.draw(gs::text().max_size(6)));
                    tc.assume(settings::find(&publish::snake(&odd)).is_none());
                    (odd, json!("on"), None)
                }
                _ if group(def) != name => (field, json!(choice), None),
                _ => (field, json!(choice), Some((def.key.to_string(), choice.to_string()))),
            };
            fields.insert(field.clone(), value);
            known.insert((name.to_string(), field), meant);
        }
        record.insert(name.into(), Value::Object(fields));
    }
    let updated = tc.draw(gs::optional(gs::sampled_from(vec![json!("2026-10-05T12:00:00.000Z"), json!(7)])));
    if let Some(u) = &updated {
        record.insert("updatedAt".into(), u.clone());
    }
    if tc.draw(gs::booleans()) {
        record.insert("version".into(), json!(2));
    }
    let ty = tc.draw(gs::sampled_from(vec![json!(SETTINGS), json!(SETTINGS), json!(PROFILE), Value::Null]));
    if !ty.is_null() {
        record.insert("$type".into(), ty.clone());
    }
    let record = Value::Object(record);

    let read = publish::settings_from_record(&record);
    if ty != SETTINGS {
        let err = read.unwrap_err().to_string();
        assert!(err.contains("isn't a My Settings record") && !err.chars().any(char::is_control), "{err}");
        return;
    }
    let read = read.unwrap();
    let values: IndexMap<String, String> = known.values().flatten().cloned().collect();
    assert_eq!(read.values.into_iter().collect::<IndexMap<_, _>>(), values);
    assert_eq!(read.skipped.len(), known.values().filter(|m| m.is_none()).count(), "{:?}", read.skipped);
    for s in &read.skipped {
        assert!(!s.chars().any(char::is_control), "{s:?}");
        assert!(["player.", "display.", "mixer."].iter().any(|g| s.starts_with(g)), "{s:?}");
    }
    assert_eq!(read.updated_at.as_deref(), updated.as_ref().and_then(Value::as_str));
}

/// Setting keys and record fields convert both ways: `camel` then `snake` gives back any
/// lowercase snake-case key, `snake` then `camel` any camel-case field made from one, and every
/// setting's field is in its group of the settings Lexicon.
#[hegel::test(test_cases = 300)]
fn prop_setting_keys_and_fields_convert_both_ways(tc: TestCase) {
    let key: String = tc.draw(hegel::one_of!(
        gs::sampled_from(SCHEMA.iter().map(|d| d.key.to_string()).collect::<Vec<_>>()),
        gs::from_regex("[a-z][a-z0-9]{0,6}(_[a-z][a-z0-9]{0,6}){0,3}").fullmatch(true),
    ));
    let field = publish::camel(&key);
    assert!(!field.contains('_'), "{field}");
    assert_eq!(publish::snake(&field), key);
    assert_eq!(publish::camel(&publish::snake(&field)), field);
    if let Some(def) = settings::find(&key) {
        let doc = &lexicon::document(SETTINGS).unwrap()["defs"][group(def)]["properties"];
        assert!(doc.get(&field).is_some(), "{field}");
    }
}

/// A share as the record should have it: a whole percent from 0 to 100, at most half a percent
/// from the share (clamped to 0 and 1).
fn assert_percent(p: &Value, x: f64) {
    let p = p.as_i64().unwrap_or_else(|| panic!("{p} for {x}"));
    assert!((0..=100).contains(&p), "{x} became {p}");
    if !x.is_nan() {
        assert!((p as f64 - (x * 100.0).clamp(0.0, 100.0)).abs() <= 0.5, "{x} became {p}");
    }
}

fn share() -> impl hegel::PrintableGenerator<f64> {
    hegel::one_of!(gs::floats::<f64>().min_value(0.0).max_value(1.0), gs::floats::<f64>())
}

#[hegel::test_helper]
fn count(tc: &TestCase) -> Count {
    let n = tc.draw(gs::integers::<u64>().max_value(1 << 40));
    if tc.draw(gs::booleans()) { Count::Exact { count: n } } else { Count::AtLeast { at_least: n } }
}

/// A profile document as `profile::document` makes one: any sections and shares (even out of
/// range), and lists within the Lexicon's limits, except the players, which can run past the 16 a
/// record lists.
#[hegel::test_helper]
fn document(tc: &TestCase) -> ProfileDocument {
    let some = || tc.draw(gs::booleans());
    let x = || tc.draw(share());
    let shares = || {
        let names: Vec<String> = tc.draw(gs::vecs(gs::text().max_size(12)).max_size(10));
        names.into_iter().map(|name| DocShare { name, share: x() }).collect::<Vec<_>>()
    };
    let opt = |v: f64| some().then_some(v);
    ProfileDocument {
        version: profile::DOCUMENT_VERSION,
        generated_at: time(tc),
        precision: if some() { Precision::Exact } else { Precision::Rounded },
        basis: tc.draw(gs::sampled_from(vec![Basis::Plays, Basis::History, Basis::Library])),
        sets: some().then(|| DocSets {
            count: count(tc),
            since: tc.draw(gs::optional(gs::integers::<i32>().min_value(1950).max_value(2100))),
            median_tracks: tc.draw(gs::integers::<u64>().max_value(500)),
        }),
        energy: some().then(|| DocEnergy { high: x(), mid: x(), low: x() }),
        genres: some().then(&shares),
        artists: some().then(&shares),
        era: some().then(|| DocEra {
            median_year: tc.draw(gs::optional(gs::integers::<i32>().min_value(1900).max_value(2100))),
            recent: opt(x()),
        }),
        library: some().then(|| DocLibrary { tracks: count(tc), playlists: count(tc) }),
        players: some().then(|| {
            let models: Vec<&str> = equipment::MODELS.iter().map(|m| m.name).collect();
            tc.draw(gs::vecs(gs::sampled_from(models)).max_size(20)).into_iter().map(String::from).collect()
        }),
    }
}

fn assert_count(v: &Value, c: Count) {
    match c {
        Count::Exact { count } => assert_eq!(v, &json!({ "count": count })),
        Count::AtLeast { at_least } => assert_eq!(v, &json!({ "atLeast": at_least })),
    }
}

/// Whatever the document holds, its profile record fits the profile Lexicon and survives JSON:
/// shares become whole percents, counts keep whether they're exact, at most 16 players are
/// listed, and a section the document leaves out stays out. A share over 100, a missing basis or a
/// section older versions wrote is refused.
#[hegel::test(test_cases = 200)]
fn prop_a_profile_record_fits_its_lexicon_whatever_the_document_holds(tc: TestCase) {
    let doc = document(&tc);
    let r = publish::profile_record(&doc);
    lexicon::validate(PROFILE, &r).unwrap();
    assert_eq!(serde_json::from_str::<Value>(&r.to_string()).unwrap(), r);
    assert_eq!(r["generatedAt"], publish::timestamp(doc.generated_at));
    let present = |field: &str, section: bool| assert_eq!(r.get(field).is_some(), section, "{field}");
    present("sets", doc.sets.is_some());
    present("energy", doc.energy.is_some());
    present("genres", doc.genres.is_some());
    present("era", doc.era.is_some());
    present("library", doc.library.is_some());
    present("players", doc.players.is_some());
    if let Some(s) = &doc.sets {
        assert_count(&r["sets"]["total"], s.count);
        assert_eq!(r["sets"].get("since").and_then(Value::as_i64), s.since.map(i64::from));
    }
    for (field, list) in [("genres", &doc.genres), ("artists", &doc.artists)] {
        for (s, v) in list.iter().flatten().zip(r[field].as_array().into_iter().flatten()) {
            assert_eq!(v["name"], s.name);
            assert_percent(&v["share"], s.share);
        }
    }
    if let Some(c) = &doc.library {
        assert_count(&r["library"]["tracks"], c.tracks);
        assert_count(&r["library"]["playlists"], c.playlists);
    }
    if let Some(players) = &doc.players {
        let published: Vec<&str> =
            r["players"].as_array().unwrap().iter().map(|p| p["model"].as_str().unwrap()).collect();
        let kept: Vec<&str> = players.iter().take(publish::PLAYERS_LIMIT).map(String::as_str).collect();
        assert_eq!(published, kept);
    }

    let mut broken = r.clone();
    let want = match tc.draw(gs::integers::<u8>().max_value(2)) {
        0 => {
            broken["energy"] = json!({ "high": 101, "mid": 0, "low": 0 });
            "energy.high is 101, outside"
        }
        1 => {
            broken.as_object_mut().unwrap().remove("basis");
            "missing basis"
        }
        // A section older versions wrote isn't one locallibrary writes.
        _ => {
            broken["tempo"] = json!({ "low": 122, "high": 128, "median": 125 });
            "tempo isn't in the Lexicon"
        }
    };
    let err = lexicon::validate(PROFILE, &broken).unwrap_err().to_string();
    assert!(err.contains(want), "{err}");
}

/// ISRCs as exports spell them, and what a set record should name (`None`: left out).
const ISRCS: [(&str, Option<&str>); 6] = [
    ("", None),
    ("GB-AHT-17-00123", Some("GBAHT1700123")),
    (" gbaht1700123 ", Some("GBAHT1700123")),
    ("us-s1z-99-00001", Some("USS1Z9900001")),
    ("123", None),
    ("GB-AHT-17-0012\u{3a9}", None),
];
/// Keys as exports spell them, and the Camelot key a set record should name.
const KEYS: [(&str, Option<&str>); 6] =
    [("", None), ("Am", Some("8A")), ("8A", Some("8A")), ("C", Some("8B")), ("12b", Some("12B")), ("H#", None)];

/// What a set says that must never go out: notes, the recording, sessions, files, the label and
/// the genre.
const PRIVATE: &str = "PRIVATE";

/// A set's track `i` (with `may_break`, now and then with a title too long for a record), and
/// (as `isrc` and `key`) what its record should name.
#[hegel::test_helper]
fn entry(tc: &TestCase, i: usize, may_break: bool) -> (SetEntry, Option<&'static str>, Option<&'static str>) {
    let (isrc, isrc_out) = tc.draw(gs::sampled_from(ISRCS.to_vec()));
    let (key, key_out) = tc.draw(gs::sampled_from(KEYS.to_vec()));
    let mut title: String = tc.draw(gs::text().max_size(10));
    if may_break && tc.draw(gs::weighted_booleans(0.05)) {
        title = "t".repeat(301);
    }
    let bpm = tc.draw(hegel::one_of!(
        gs::just(0.0),
        gs::floats::<f64>().min_value(-5.0).max_value(300.0),
        gs::floats::<f64>()
    ));
    let e = SetEntry {
        title,
        mix_name: tc.draw(gs::sampled_from(vec![String::new(), " Extended Mix ".into(), "m".repeat(129)])),
        artist: tc.draw(hegel::one_of!(
            gs::sampled_from(vec!["", "Bicep", "Four Tet", "Overmono"]).map(String::from),
            gs::text().max_size(10)
        )),
        album: tc.draw(hegel::one_of!(
            gs::sampled_from(vec!["", " Isles ", "Selected Ambient Works 85-92"]).map(String::from),
            gs::text().max_size(10),
            gs::just("a".repeat(257))
        )),
        label: format!("{PRIVATE}-LABEL"),
        genre: format!("{PRIVATE}-GENRE"),
        isrc: isrc.into(),
        key: key.into(),
        bpm,
        year: 2021,
        duration_secs: 300,
        file: Some(format!("/Contents/{PRIVATE}-FILE-{i}.mp3")),
        start_seconds: tc.draw(gs::optional(gs::integers::<u32>())),
        musicbrainz: MusicBrainzIds {
            recording: tc.draw(gs::optional(gs::integers::<u128>())).map(Uuid::from_u128),
            release: tc.draw(gs::optional(gs::integers::<u128>())).map(Uuid::from_u128),
            artists: tc.draw(gs::vecs(gs::integers::<u128>()).max_size(3)).into_iter().map(Uuid::from_u128).collect(),
        },
        unnamed: tc.draw(gs::weighted_booleans(0.2)),
        origin: tc.draw(gs::sampled_from(vec![EntryOrigin::Session, EntryOrigin::Recording, EntryOrigin::Added])),
        session: Some(format!("{PRIVATE}SESSION")),
    };
    (e, isrc_out, key_out)
}

/// What a named track's record should give as its ISRC and key.
type Named = (Option<&'static str>, Option<&'static str>);

/// A set as the DJ might have described it, with what its tracks' records should name, and
/// (with `may_break`) now and then something its record can't hold: why, for each.
#[hegel::test_helper]
fn set(tc: &TestCase, may_break: bool) -> (Set, Vec<Named>, Vec<&'static str>) {
    let mut broken = Vec::new();
    let mut breaks = |why: &'static str| {
        let b = may_break && tc.draw(gs::weighted_booleans(0.06));
        if b {
            broken.push(why);
        }
        b
    };
    let title =
        if breaks("the title") { Some("x".repeat(101)) } else { tc.draw(gs::optional(gs::text().max_size(100))) };
    let kind = if breaks("the kind") { Some("k".repeat(65)) } else { tc.draw(gs::optional(gs::text().max_size(64))) };
    let venue =
        if breaks("the venue") { Some("v".repeat(101)) } else { tc.draw(gs::optional(gs::text().max_size(100))) };
    let country = if breaks("the country") {
        Some(" G ".to_string())
    } else {
        tc.draw(gs::optional(hegel::one_of!(gs::just("  ".to_string()), gs::from_regex("[A-Z]{2,3}").fullmatch(true))))
    };
    let tid = || gs::from_regex("[2-7a-j][2-7a-z]{12}").fullmatch(true);
    let event = if breaks("the event") {
        Some("https://example.com/event".to_string())
    } else {
        tc.draw(gs::optional(tid().map(|k| repo::at_uri("did:plc:club", "community.lexicon.calendar.event", &k))))
    };
    let did = || gs::from_regex("did:plc:[a-z2-7]{24}").fullmatch(true);
    let mut with: Vec<Partner> = tc
        .draw(gs::vecs(gs::tuples!(gs::text().max_size(64), gs::optional(did()))).max_size(3))
        .into_iter()
        .map(|(name, did)| Partner { name, did })
        .collect();
    if breaks("a partner's DID") {
        with.push(Partner { name: "Ayla".into(), did: Some("ayla.example.com".into()) });
    }
    if breaks("the partners") {
        with.extend((0..21).map(|i| Partner { name: format!("P{i}"), did: None }));
    }
    let uris: Vec<String> = if breaks("a link") {
        vec!["mixcloud dot com".to_string()]
    } else {
        let uri =
            gs::from_regex("[a-z0-9-]{1,12}").fullmatch(true).map(|s| format!("https://www.mixcloud.com/dj/{s}/"));
        tc.draw(gs::vecs(uri).max_size(LINK_LIMIT).unique(true))
    };
    let broken_name = !uris.is_empty() && breaks("a link's name");
    let links: Vec<SetLink> = uris
        .into_iter()
        .enumerate()
        .map(|(i, uri)| {
            let name = if broken_name && i == 0 {
                Some("n".repeat(65))
            } else {
                tc.draw(gs::optional(gs::text().max_size(64)))
            };
            SetLink { uri, name, from: tc.draw(gs::optional(gs::just("mixcloud:mix".to_string()))) }
        })
        .collect();
    let recording_record = if breaks("the recording's record") {
        Some(tc.draw(gs::sampled_from(vec![
            StrongRef { uri: "https://plyr.fm/track/1".into(), cid: CID.into() },
            StrongRef { uri: repo::at_uri("did:plc:dj", "fm.plyr.track", "3m4n5o6p7q8r9"), cid: "bafy".into() },
        ])))
    } else {
        tc.draw(gs::optional(
            tid().map(|k| StrongRef { uri: repo::at_uri("did:plc:dj", "fm.plyr.track", &k), cid: CID.into() }),
        ))
    };
    let n = tc.draw(gs::integers::<usize>().max_value(6));
    let (mut tracks, mut out) = (Vec::new(), Vec::new());
    for i in 0..n {
        let (e, isrc, key) = entry(tc, i, may_break);
        tracks.push(e);
        out.push((isrc, key));
    }
    let now = time(tc);
    let set = Set {
        id: tc.draw(tid()),
        title,
        date: tc.draw(
            gs::default::<NaiveDate>()
                .min_value(NaiveDate::from_num_days_from_ce_opt(730_000).unwrap())
                .max_value(NaiveDate::from_num_days_from_ce_opt(740_000).unwrap()),
        ),
        kind,
        venue,
        city: tc.draw(gs::optional(gs::text().max_size(12))),
        country,
        event,
        with,
        links,
        recording_record,
        recording: tc.draw(gs::booleans()).then(|| Recording {
            path: format!("/Users/dj/{PRIVATE}-REC.wav").into(),
            report: Some(format!("{PRIVATE}-REPORT")),
        }),
        notes: Some(format!("{PRIVATE}-NOTES")),
        sessions: vec![format!("{PRIVATE}SESSION")],
        tracks,
        created_at: now,
        updated_at: now,
    };
    (set, out, broken)
}

fn trimmed(s: &Option<String>) -> Option<String> {
    s.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(String::from)
}

/// `r` is `set`'s record with the tracks at the positions in `hidden` unidentified: each field
/// trimmed (blank ones left out), an address only with a country, sources in a fixed order,
/// tracks named as `names` says or saying only where they start, and nothing private.
fn assert_set_record(r: &Value, set: &Set, names: &[Named], hidden: &BTreeSet<usize>) {
    for (field, v) in [("title", &set.title), ("kind", &set.kind), ("venue", &set.venue), ("event", &set.event)] {
        assert_eq!(r.get(field).and_then(Value::as_str), trimmed(v).as_deref(), "{field}");
    }
    assert_eq!(r["date"], set.date.format("%Y-%m-%d").to_string());
    match trimmed(&set.country) {
        None => assert!(r.get("location").is_none()),
        Some(country) => {
            let mut place = json!({ "$type": ADDRESS, "country": country });
            if let Some(v) = trimmed(&set.venue) {
                place["name"] = v.into();
            }
            if let Some(c) = trimmed(&set.city) {
                place["locality"] = c.into();
            }
            assert_eq!(r["location"], place);
        }
    }
    let with: Vec<Value> = set
        .with
        .iter()
        .map(|p| match trimmed(&p.did) {
            Some(did) => json!({ "name": p.name.trim(), "did": did }),
            None => json!({ "name": p.name.trim() }),
        })
        .collect();
    assert_eq!(r.get("playedWith"), (!with.is_empty()).then(|| json!(with)).as_ref());
    let links: Vec<Value> = set
        .links
        .iter()
        .map(|l| match trimmed(&l.name) {
            Some(name) => json!({ "uri": l.uri.trim(), "name": name }),
            None => json!({ "uri": l.uri.trim() }),
        })
        .collect();
    assert_eq!(r.get("links"), (!links.is_empty()).then(|| json!(links)).as_ref());
    assert_eq!(
        r.get("recording"),
        set.recording_record.as_ref().map(|rec| json!({ "uri": rec.uri, "cid": rec.cid })).as_ref()
    );
    let sources: Vec<Value> =
        [(EntryOrigin::Session, "history"), (EntryOrigin::Recording, "mix"), (EntryOrigin::Added, "added")]
            .into_iter()
            .filter(|(o, _)| set.tracks.iter().any(|e| e.origin == *o))
            .map(|(_, kind)| json!({ "kind": kind }))
            .collect();
    assert_eq!(r.get("sources"), (!sources.is_empty()).then(|| json!(sources)).as_ref());
    let tracks = r["tracks"].as_array().unwrap();
    assert_eq!(tracks.len(), set.tracks.len());
    for (i, ((e, (isrc, key)), t)) in set.tracks.iter().zip(names).zip(tracks).enumerate() {
        let start = e.start_seconds.map(Value::from);
        if e.unnamed || hidden.contains(&(i + 1)) {
            let mut want = json!({ "unidentified": true });
            if let Some(s) = start {
                want["startSeconds"] = s;
            }
            assert_eq!(t, &want, "track {}", i + 1);
            continue;
        }
        let text = |s: &str| Some(s.trim()).filter(|s| !s.is_empty()).map(Value::from);
        assert_eq!(t.get("trackName").cloned(), text(&e.title), "track {}", i + 1);
        // The key it's known by everywhere, so readers group it with the same track in other sets.
        let track_key = e.track_key().filter(|k| k.len() <= 4096);
        assert_eq!(t.get("trackKey").and_then(Value::as_str), track_key.as_deref(), "track {}", i + 1);
        let discriminant = text(&e.mix_name).filter(|d| d.as_str().is_some_and(|d| d.len() <= 128));
        assert_eq!(t.get("trackDiscriminant").cloned(), discriminant);
        assert_eq!(t.get("duration").cloned(), (e.duration_secs > 0).then(|| e.duration_secs.into()));
        assert_eq!(t.get("artist").cloned(), text(&e.artist));
        assert_eq!(t.get("isrc").and_then(Value::as_str), *isrc);
        assert_eq!(t.get("key").and_then(Value::as_str), *key);
        assert_eq!(t.get("startSeconds"), start.as_ref());
        let release = text(&e.album).filter(|a| a.as_str().is_some_and(|a| a.chars().count() <= 256));
        assert_eq!(t.get("releaseName").cloned(), release);
        let mbid = |id: Option<Uuid>| id.map(|id| Value::from(format!("mbid:{id}")));
        assert_eq!(t.get("recordingMbId").cloned(), mbid(e.musicbrainz.recording));
        assert_eq!(t.get("releaseMbId").cloned(), mbid(e.musicbrainz.release));
        // Artists one by one, as the profile counts them, when the credit names more than one or
        // the tags identify its one; their IDs only when the tags have one for each, its
        // collaborations split into their acts when that's what the IDs are one for.
        let ids = &e.musicbrainz.artists;
        let names = locallibrary::model::artist_credits(&e.artist);
        let acts = locallibrary::model::collab_credits(&e.artist);
        let names = if ids.len() != names.len() && ids.len() == acts.len() { acts } else { names };
        let paired = ids.len() == names.len();
        match t.get("artists") {
            None => assert!(names.len() < 2 && !(paired && names.len() == 1), "{names:?} {ids:?}"),
            Some(artists) => {
                let want: Vec<Value> = names
                    .iter()
                    .enumerate()
                    .map(|(i, n)| match paired {
                        true => json!({ "artistName": n, "artistMbId": format!("mbid:{}", ids[i]) }),
                        false => json!({ "artistName": n }),
                    })
                    .collect();
                assert_eq!(artists, &json!(want));
            }
        }
        assert!(t.get("transitionIn").is_none(), "no recording's report");
        match t.get("bpmCentis") {
            None => assert!(!e.bpm.is_finite() || e.bpm <= 0.0, "{}", e.bpm),
            Some(c) => {
                let c = c.as_u64().unwrap() as f64;
                assert!(
                    e.bpm > 0.0 && (e.bpm * 100.0 > u32::MAX as f64 || (c - e.bpm * 100.0).abs() <= 0.5),
                    "{} {c}",
                    e.bpm
                );
            }
        }
        assert!(t.get("unidentified").is_none());
    }
    let text = r.to_string();
    assert!(!text.contains(PRIVATE), "{text}");
    for field in ["updatedAt", "unnamed", "origin", "notes", "path", "report", "sessions", "musicbrainz"] {
        assert!(!text.contains(&format!("\"{field}\"")), "{field}: {text}");
    }
}

/// Whatever the set, its record says where and when it was played and its tracks in order, with
/// the ones marked unnamed or hidden saying only where they start, and nothing private; it
/// survives JSON, and fits the set Lexicon exactly when the set holds nothing the Lexicon can't
/// (a title over 100 graphemes, a partner's DID that isn't one, more than 20 partners...).
#[hegel::test(test_cases = 300)]
fn prop_a_set_record_names_only_what_it_should_and_fits_unless_the_set_cant(tc: TestCase) {
    let (s, names, mut broken) = set(&tc, true);
    let hidden: BTreeSet<usize> = tc
        .draw(gs::vecs(gs::integers::<usize>().min_value(1).max_value(s.tracks.len() + 2)).max_size(3))
        .into_iter()
        .collect();
    // A title too long breaks the record only when the track is named in it.
    let named = |i: usize, e: &SetEntry| !e.unnamed && !hidden.contains(&(i + 1));
    if s.tracks.iter().enumerate().any(|(i, e)| named(i, e) && e.title.graphemes(true).count() > 300) {
        broken.push("a track's title");
    }
    let now = time(&tc);
    let r = publish::set_record(&s, &hidden, None, now);
    assert_set_record(&r, &s, &names, &hidden);
    assert_eq!(r["createdAt"], publish::timestamp(now));
    assert_eq!(serde_json::from_str::<Value>(&r.to_string()).unwrap(), r);
    let checked = lexicon::validate(SET, &r);
    assert_eq!(checked.is_ok(), broken.is_empty(), "{broken:?}: {checked:?}");
}

/// The Lexicon check refuses each way of breaking a set record, naming what's wrong, and takes
/// each change the Lexicon allows: a kind or source it doesn't know, a link's name, a location of
/// another type, a track's MusicBrainz ID, an optional field left out.
#[hegel::test(test_cases = 300)]
fn prop_the_lexicon_check_refuses_each_break_and_takes_each_allowed_change(tc: TestCase) {
    let (s, _, _) = set(&tc, false);
    let mut r = publish::set_record(&s, &BTreeSet::new(), None, time(&tc));
    let n = s.tracks.len();
    let track = || tc.draw(gs::integers::<usize>().max_value(n.max(1) - 1));
    let want: Option<String> = match tc.draw(gs::integers::<u8>().max_value(18)) {
        0 => {
            let f = tc.draw(gs::sampled_from(vec!["date", "tracks", "createdAt"]));
            r.as_object_mut().unwrap().remove(f);
            Some(format!("the record is missing {f}"))
        }
        1 => {
            let f = tc.draw(gs::sampled_from(vec!["mood", "with", "link", "source", "updatedAt", "notes"]));
            r[f] = json!("x");
            Some(format!("{f} isn't in the Lexicon"))
        }
        2 => {
            r["$type"] =
                tc.draw(gs::sampled_from(vec![json!(PROFILE), json!(SETTINGS), json!("app.example.set"), json!(1)]));
            Some(format!("its $type isn't {SET}"))
        }
        3 => {
            r = tc.draw(gs::sampled_from(vec![json!([]), json!("set"), Value::Null]));
            Some("it isn't an object".into())
        }
        4 => {
            r["title"] = "x".repeat(tc.draw(gs::integers::<usize>().min_value(101).max_value(300))).into();
            Some("title is longer than 100 graphemes".into())
        }
        5 if n > 0 => {
            let i = track();
            let (field, value, why) = tc.draw(gs::sampled_from(vec![
                ("bpmCentis", json!(12500.5), "should be a whole number"),
                ("bpmCentis", json!(-1), "is -1, outside"),
                ("startSeconds", json!("0:00"), "should be a whole number"),
                ("unidentified", json!("yes"), "should be true or false"),
                ("key", json!("10AB"), "is 4 bytes long"),
                ("isrc", json!("GB"), "is 2 bytes long"),
                ("trackName", json!(["Glue"]), "should be text"),
            ]));
            r["tracks"][i][field] = value;
            Some(format!("tracks[{i}].{field} {why}"))
        }
        6 => {
            r["date"] = "3 Oct".into();
            Some("date is 5 bytes long".into())
        }
        7 => {
            r["createdAt"] = tc.draw(gs::sampled_from(vec!["yesterday", "2026-10-04", "2026-10-04 09:30"])).into();
            Some("createdAt isn't a date and time".into())
        }
        8 => {
            r["playedWith"] = json!([{ "did": "did:plc:abc" }]);
            Some("playedWith[0] is missing name".into())
        }
        9 => {
            r["location"] = json!({ "$type": ADDRESS, "name": "Fabric" });
            Some("location is missing country".into())
        }
        10 => {
            r["links"] = json!(vec![json!({ "uri": "https://example.com/" }); 11]);
            Some("links has 11 entries".into())
        }
        11 => {
            r["kind"] = tc.draw(gs::text().max_size(64)).into();
            None
        }
        12 => {
            r["sources"] = json!([{ "kind": tc.draw(gs::from_regex("[a-z]{1,20}").fullmatch(true)) }]);
            None
        }
        13 => {
            r["links"] =
                json!([{ "uri": "https://station.example/archive", "name": tc.draw(gs::text().max_size(64)) }]);
            None
        }
        14 => {
            r["location"] =
                json!({ "$type": "community.lexicon.location.geo", "latitude": "51.52", "longitude": "-0.10" });
            None
        }
        15 if n > 0 => {
            // As locallibrary and teal.fm write it; a bare UUID isn't the URI the Lexicon takes.
            let i = track();
            let bare = tc.draw(gs::booleans());
            let prefix = if bare { "" } else { "mbid:" };
            r["tracks"][i]["recordingMbId"] = format!("{prefix}c1a3e5c0-7b5e-4d51-9d0e-3c8b1f1f8a2b").into();
            bare.then(|| format!("tracks[{i}].recordingMbId isn't a URI"))
        }
        16 if n > 0 => {
            let i = track();
            r["tracks"][i]["recordingMbId"] = 1.into();
            Some(format!("tracks[{i}].recordingMbId should be text"))
        }
        17 => {
            let (uri, cid, why) = tc.draw(gs::sampled_from(vec![
                ("https://plyr.fm/track/1", CID, "recording.uri isn't an at:// URI"),
                ("at://did:plc:dj/fm.plyr.track/3m4n5o6p7q8r9", "bafy", "recording.cid isn't a CID"),
            ]));
            r["recording"] = json!({ "uri": uri, "cid": cid });
            Some(why.into())
        }
        _ => {
            let f = tc.draw(gs::sampled_from(vec![
                "title",
                "kind",
                "venue",
                "location",
                "event",
                "playedWith",
                "links",
                "recording",
                "sources",
            ]));
            r.as_object_mut().unwrap().remove(f);
            None
        }
    };
    let checked = lexicon::validate(SET, &r);
    match want {
        None => assert!(checked.is_ok(), "{checked:?}"),
        Some(want) => {
            let err = checked.unwrap_err();
            assert_eq!(err.code(), "invalid");
            let err = err.to_string();
            assert!(
                err.starts_with("the set record doesn't fit its Lexicon: ") && err.contains(&want),
                "{err} (wanted {want})"
            );
        }
    }
    let err = lexicon::validate("app.example.set", &r).unwrap_err().to_string();
    assert!(err.contains("isn't one of locallibrary's record types"), "{err}");
}

/// Sessions given these scopes, and whether they may write sets.
fn scope_sets() -> Vec<(Vec<String>, bool)> {
    let s = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    vec![
        (s(&["atproto"]), false),
        (crate::mock_pds::allowed(&atmosphere::publish_scopes()), true),
        (s(&["atproto", "transition:generic"]), true),
        (s(&["atproto", "repo:*"]), true),
        (s(&["atproto", &format!("repo:{SETTINGS}?action=create&action=update")]), false),
        (s(&["atproto", &format!("repo:{SET}?action=create")]), false),
        (s(&["atproto", &format!("repo:{SET}?action=create&action=update")]), true),
    ]
}

fn account_with(scopes: Vec<String>) -> AccountInfo {
    AccountInfo {
        did: DID.into(),
        handle: Some("dj.example.com".into()),
        pds: "https://127.0.0.1:9".into(),
        auth_server: "https://127.0.0.1:9".into(),
        scopes,
        signed_in_at: loclib_model::timestamp::now(),
        sign_in_again_by: loclib_model::timestamp::now() + chrono::Duration::days(14),
        access_expires_at: None,
        client: Client::Loopback,
        storage: Storage::File,
    }
}

/// A plan for a set over what's published in its place (as written, or as the directory keeps
/// it): signed out, it can only be looked at; signed in, it keeps when the published record says
/// it was first published (when that's a time), changes something exactly when the record differs
/// in more than its times and what the directory adds or leaves out, and says
/// which scope the session lacks. Applying a plan that changes nothing writes nothing and says
/// what's there; one the session can't write, or with nobody signed in, stops with nothing sent.
#[hegel::test(test_cases = 100)]
fn prop_a_plan_keeps_when_a_set_first_went_out_and_knows_when_nothing_changed(tc: TestCase) {
    let (s, _, _) = set(&tc, false);
    let record = publish::set_record(&s, &BTreeSet::new(), None, time(&tc));
    let (scopes, may_write) = tc.draw(gs::sampled_from(scope_sets()));
    let signed_in = tc.draw(gs::booleans());
    let account = signed_in.then(|| account_with(scopes));
    let uri = repo::at_uri(DID, SET, &s.id);
    let mut value = record.clone();
    match tc.draw(gs::integers::<u8>().max_value(3)) {
        0 => value["createdAt"] = publish::timestamp(time(&tc)).into(),
        1 => value["title"] = "Published from elsewhere".into(),
        2 => value["createdAt"] = json!(1_700_000_000),
        _ => drop(value.as_object_mut().unwrap().remove("createdAt")),
    }
    if tc.draw(gs::booleans()) {
        let set = value.as_object_mut().unwrap();
        set.remove("$type");
        set.insert("trackCount".into(), s.tracks.len().into());
        set.insert("namedTracks".into(), json!([]));
    }
    let current = tc.draw(gs::booleans()).then(|| Fetched {
        uri: uri.clone(),
        cid: "bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm".to_string(),
        value: value.clone(),
    });
    let plan = publish::plan_over(account.clone(), SET, &s.id, record.clone(), current.clone()).unwrap();

    let mut want = record.clone();
    if signed_in && let Some(created) = current.as_ref().map(|c| &c.value["createdAt"]).filter(|c| c.is_string()) {
        want["createdAt"] = created.clone();
    }
    let changed = !signed_in || current.as_ref().is_none_or(|c| as_said(c.value.clone()) != as_said(record.clone()));
    assert_eq!(plan.record, want);
    assert_eq!(plan.changed, changed);
    assert_eq!(plan.uri, signed_in.then_some(uri));
    assert_eq!(plan.current, if signed_in { current.clone() } else { None });
    let missing = format!("repo:{SET}?action=create&action=update");
    assert_eq!(plan.missing_scope, (signed_in && !may_write).then_some(missing));
    assert_eq!((plan.collection.as_str(), plan.rkey.as_str()), (SET, s.id.as_str()));

    let dir = tempfile::tempdir().unwrap();
    locallibrary::testing::flags_answered(dir.path(), &[keys::ATMOSPHERE_PUBLISHING]);
    let applied = publish::apply(dir.path(), &plan);
    match (signed_in, changed) {
        (false, _) => assert!(applied.unwrap_err().to_string().contains("not signed in")),
        (true, false) => {
            let p = applied.unwrap();
            let c = current.clone().unwrap();
            assert_eq!((p.written, p.uri, p.cid, p.record), (false, c.uri, c.cid, want));
        }
        (true, true) if !may_write => assert_eq!(applied.unwrap_err().reason(), Some(Reason::MissingScope)),
        // Planned for an account this computer isn't signed in to: nothing to write with.
        (true, true) => assert!(applied.unwrap_err().to_string().contains("not signed in")),
    }
    let written: Vec<_> = std::fs::read_dir(dir.path()).unwrap().map(|e| e.unwrap().file_name()).collect();
    assert_eq!(written, [locallibrary::flags::CACHE_FILE], "nothing written here but the flags answer");

    let mut broken = record;
    broken["mood"] = "dark".into();
    assert_eq!(publish::plan_over(account, SET, &s.id, broken, current).unwrap_err().code(), "invalid");
}

/// Something that happens to My Settings between publishes.
#[derive(Debug, Clone)]
enum Step {
    /// The DJ changes settings in the profile's base.
    Change(IndexMap<String, String>),
    /// My Settings are planned and published.
    Publish,
    /// Another app (or computer) publishes My Settings.
    Elsewhere(&'static str),
    /// Another app publishes between the plan and applying it.
    Overtaken(&'static str),
    /// The server refuses the next publish so; then the DJ deals with it and publishes again.
    Refused(Writes),
    /// The server changes the DPoP nonce writes must carry.
    NewNonce,
    /// The DJ signs in without allowing publishing, tries, and signs in again allowing it.
    Unpermitted,
}

/// How many kinds of [`Step`] there are.
const KINDS: u8 = 7;

/// A step of the kind numbered `kind`.
#[hegel::test_helper]
fn step(tc: &TestCase, kind: u8) -> Step {
    let elsewhere = || tc.draw(gs::sampled_from(vec!["on", "off"]));
    match kind {
        0 => Step::Change(canonical_settings(tc, 1, 3)),
        1 => Step::Publish,
        2 => Step::Elsewhere(elsewhere()),
        3 => Step::Overtaken(elsewhere()),
        4 => Step::Refused(tc.draw(gs::sampled_from(vec![
            Writes::RefuseScope,
            Writes::RefuseToken,
            Writes::RefuseRecord,
        ]))),
        5 => Step::NewNonce,
        _ => Step::Unpermitted,
    }
}

/// My Settings as another app publishes them.
fn theirs(quantize: &str) -> Value {
    json!({ "$type": SETTINGS, "player": { "quantize": quantize }, "updatedAt": "2026-10-05T00:00:00.000Z" })
}

/// What the test knows: the profile's base, what the server holds, and the nonce it wants.
struct Model {
    base: IndexMap<String, String>,
    server: Option<Value>,
    nonce: String,
}

impl Model {
    /// Plan publishing My Settings, checking the plan against the model: `None` when there's
    /// nothing to publish.
    fn plan(&self, root: &Path) -> Option<api::PlannedPublish> {
        let plan = api::settings_publish_plan(root);
        if self.base.is_empty() {
            assert_eq!(plan.unwrap_err().reason(), Some(Reason::EmptyProfile));
            return None;
        }
        let plan = plan.unwrap();
        let base: IndexMap<String, String> = self.base.clone().into_iter().collect();
        let want = timeless(publish::settings_record(&base, loclib_model::timestamp::now()));
        let changed = self.server.as_ref().is_none_or(|s| timeless(s.clone()) != want);
        assert_eq!(timeless(plan.record.clone()), want);
        assert_eq!(plan.current.as_ref().map(|c| &c.value), self.server.as_ref());
        assert_eq!((plan.changed, plan.noop, plan.destructive), (changed, !changed, changed && self.server.is_some()));
        assert_eq!(plan.uri, Some(repo::at_uri(DID, SETTINGS, "self")));
        Some(plan)
    }

    /// Publish My Settings, applying the plan or (`at_once`) planning and publishing in one go,
    /// refused as `refused` says: the server ends up with what the model says, a write replaces
    /// only the record that was read, and a refusal leaves it alone.
    fn publish(&mut self, root: &Path, pds: &MockPds, refused: Option<&Writes>, at_once: bool) {
        let Some(plan) = self.plan(root) else { return };
        let before = pds.record(DID, SETTINGS, "self");
        let writes = pds.calls(PUT).len();
        let result = if at_once { api::settings_publish_apply(root) } else { plan.apply(None, &Ctx::silent()) };
        if !plan.changed {
            assert!(!result.unwrap().written);
            assert_eq!(pds.calls(PUT).len(), writes, "nothing written");
            return;
        }
        let Some(refusal) = refused else {
            let published = result.unwrap();
            let (stored, cid) = pds.record(DID, SETTINGS, "self").unwrap();
            assert!(published.written);
            assert_eq!(published.cid, cid);
            assert_eq!(timeless(stored.clone()), timeless(plan.record.clone()));
            if !at_once {
                assert_eq!(stored, plan.record, "exactly the record planned");
            }
            let last = pds.calls(PUT).pop().unwrap();
            assert_eq!(
                last.json()["swapRecord"],
                before.map_or(Value::Null, |(_, cid)| cid.into()),
                "swaps what was read"
            );
            assert_eq!(last.dpop().unwrap().1["nonce"], self.nonce.as_str(), "follows the server's nonce");
            self.server = Some(stored);
            return;
        };
        let err = result.unwrap_err();
        match refusal {
            Writes::RefuseScope => assert_eq!(err.reason(), Some(Reason::MissingScope), "{err}"),
            Writes::RefuseToken => assert_eq!(err.reason(), Some(Reason::SessionEnded), "{err}"),
            _ => assert!(
                err.to_string().contains("refused to publish My Settings (InvalidRequest: Record is too big)"),
                "{err}"
            ),
        }
        assert_eq!(pds.record(DID, SETTINGS, "self"), before, "a refusal changes nothing");
    }
}

/// Random edits, publishes, other apps' writes, refusals, nonce changes and sessions that may
/// not publish leave the server holding what a model of My Settings says: a first publish
/// creates the record and later ones replace exactly the record they read, nothing is written
/// when nothing changed, a different record published in between makes applying a stale plan
/// fail with theirs kept, a session without the scope sends nothing, and after a refusal (once the DJ
/// signed in again, if the session ended) publishing again goes through. Applying a plan and
/// `settings_publish_apply` agree.
#[hegel::test(test_cases = 2)]
fn prop_publishing_my_settings_converges_on_the_model(tc: TestCase) {
    let pds = network();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("vault");
    sign_in(&root, &pds.url, &publishing());
    let mut model = Model { base: IndexMap::new(), server: None, nonce: "nonce-1".into() };
    // Some settings first (publishing none is refused, as another test checks), then every kind
    // of step once, in any order, now and then with another edit or publish among them.
    let mut kinds: Vec<u8> = tc.draw(gs::permutations((0..KINDS).collect::<Vec<_>>()));
    kinds.insert(0, 0);
    for _ in 0..tc.draw(gs::integers::<usize>().max_value(1)) {
        let at = tc.draw(gs::integers::<usize>().max_value(kinds.len()));
        kinds.insert(at, tc.draw(gs::integers::<u8>().max_value(1)));
    }
    for (n, kind) in kinds.into_iter().enumerate() {
        let at_once = tc.draw(gs::booleans());
        match step(&tc, kind) {
            Step::Change(values) => {
                let vault = Vault::open(&root).unwrap();
                let values: IndexMap<String, String> = values.clone().into_iter().collect();
                api::settings_set(&vault, &SetSettings { values: values.clone(), drive: None }).unwrap();
                model.base.extend(values);
            }
            Step::Publish => model.publish(&root, &pds, None, at_once),
            Step::Elsewhere(q) => {
                pds.put(DID, SETTINGS, "self", theirs(q));
                model.server = Some(theirs(q));
            }
            Step::Overtaken(q) => {
                let Some(plan) = model.plan(&root) else { continue };
                // Records are known by their content: writing what's there already changes nothing.
                let same = model.server == Some(theirs(q));
                pds.put(DID, SETTINGS, "self", theirs(q));
                let applied = plan.apply(None, &Ctx::silent());
                model.server = Some(theirs(q));
                match (plan.changed, same) {
                    (false, _) => assert!(!applied.unwrap().written),
                    (true, true) => {
                        assert!(applied.unwrap().written);
                        model.server = Some(plan.record.clone());
                    }
                    (true, false) => assert_eq!(applied.unwrap_err().code(), "stale_plan"),
                }
                assert_eq!(pds.record(DID, SETTINGS, "self").map(|r| r.0), model.server, "theirs isn't lost");
            }
            Step::Refused(how) => {
                pds.set_writes(how.clone());
                model.publish(&root, &pds, Some(&how), at_once);
                pds.set_writes(Writes::Accept);
                if atmosphere::status(&root).unwrap().is_none() {
                    sign_in(&root, &pds.url, &publishing());
                }
                model.publish(&root, &pds, None, at_once);
            }
            Step::Unpermitted => {
                sign_in(&root, &pds.url, "atproto");
                if let Some(plan) = model.plan(&root) {
                    assert_eq!(plan.missing_scope, Some(format!("repo:{SETTINGS}?action=create&action=update")));
                    assert!(plan.warnings.iter().any(|w| w.contains("can't publish yet")), "{:?}", plan.warnings);
                    let writes = pds.calls(PUT).len();
                    match (plan.changed, plan.apply(None, &Ctx::silent())) {
                        (true, applied) => assert_eq!(applied.unwrap_err().reason(), Some(Reason::MissingScope)),
                        (false, applied) => assert!(!applied.unwrap().written),
                    }
                    assert_eq!(pds.calls(PUT).len(), writes, "nothing sent");
                }
                sign_in(&root, &pds.url, &publishing());
            }
            Step::NewNonce => {
                model.nonce = format!("nonce-{}", n + 2);
                pds.set_nonce(&model.nonce);
            }
        }
        assert_eq!(pds.record(DID, SETTINGS, "self").map(|r| r.0), model.server, "after step {n}");
    }
}

/// Importing someone's published My Settings (the signed-in account's own, or anyone's, as Local
/// Network's directory has them) adds them to the profile's base (theirs winning) or, asked to,
/// replaces the base with them; the plan lists exactly the values that change, says it's a no-op
/// when none do and destructive when one already set changes, warns about a few of the settings it
/// skips (and that the directory couldn't be asked to read your own again, when the session may
/// not), and applying it (or importing in one go) leaves the base as the model says. Nobody to
/// import from, or nothing published, and there's nothing to import.
#[hegel::test(test_cases = 4)]
fn prop_importing_my_settings_adds_to_the_base_or_replaces_it(tc: TestCase) {
    let pds = network();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("vault");
    assert_eq!(api::settings_publish_plan(&root).unwrap_err().reason(), Some(Reason::EmptyProfile));
    // Without a vault yet, the base is empty and importing makes one.
    let base = if tc.draw(gs::booleans()) { canonical_settings(&tc, 0, 5) } else { IndexMap::new() };
    if !base.is_empty() {
        let vault = Vault::open_or_init(&root).unwrap();
        api::settings_set(&vault, &SetSettings { values: base.clone().into_iter().collect(), drive: None }).unwrap();
    }
    if !base.is_empty() {
        // Signed out, publishing them can be looked at.
        let plan = api::settings_publish_plan(&root).unwrap();
        assert!(plan.account.is_none() && plan.uri.is_none() && plan.current.is_none() && plan.changed);
        assert!(plan.warnings[0].starts_with("not signed in"), "{:?}", plan.warnings);
    }
    let published = canonical_settings(&tc, 0, 6);
    // Settings this version doesn't know: a few say enough, so some at and past the 20 shown.
    let unknown = tc.draw(gs::sampled_from(vec![0usize, 3, 20, 21, 25]));
    let replace = tc.draw(gs::booleans());
    // Nobody signed in or named: nothing to import from.
    let refused = |from: Option<&str>| {
        let req = ImportPublishedSettings { from: from.map(String::from), replace };
        api::settings_import_published_plan(&root, &req).unwrap_err()
    };
    assert_eq!(refused(None).reason(), Some(Reason::NotSignedIn));
    assert_eq!(refused(Some("not a handle!")).code(), "not_found");
    // Whose: the signed-in account's own (with a session that may have the directory read it
    // again, or not), or someone named.
    let (from, cant_ask) = match tc.draw(gs::booleans()) {
        true => {
            let may_ask = tc.draw(gs::booleans());
            sign_in(&root, &pds.url, &if may_ask { publishing() } else { "atproto".into() });
            (None, !may_ask)
        }
        false => (Some(format!(" @{DID} ")), false),
    };
    let req = ImportPublishedSettings { from, replace };
    if tc.draw(gs::weighted_booleans(0.1)) {
        assert_eq!(api::settings_import_published_plan(&root, &req).unwrap_err().code(), "not_found");
        return;
    }
    let mut record = publish::settings_record(&published.clone().into_iter().collect(), loclib_model::timestamp::now());
    for i in 0..unknown {
        record["mixer"][format!("newSetting{i}")] = "on".into();
    }
    pds.put(DID, SETTINGS, "self", record);

    let plan = api::settings_import_published_plan(&root, &req).unwrap();
    let mut after = if replace { IndexMap::new() } else { base.clone() };
    after.extend(published.clone());
    let keys: BTreeSet<&String> = base.keys().chain(after.keys()).collect();
    let changes: Vec<(String, Option<String>, Option<String>)> = keys
        .into_iter()
        .map(|k| (k.clone(), base.get(k).cloned(), after.get(k).cloned()))
        .filter(|(_, from, to)| from != to)
        .collect();
    let planned: Vec<_> = plan.changes.iter().map(|c| (c.key.clone(), c.from.clone(), c.to.clone())).collect();
    assert_eq!(planned, changes);
    assert_eq!(plan.published.values.clone().into_iter().collect::<IndexMap<_, _>>(), published);
    assert_eq!(plan.published.skipped.len(), unknown);
    let asking = usize::from(cant_ask);
    assert_eq!(plan.warnings.len(), unknown.min(20) + usize::from(unknown > 20) + asking, "{:?}", plan.warnings);
    assert_eq!((plan.noop, plan.destructive), (changes.is_empty(), changes.iter().any(|c| c.1.is_some())));
    assert_eq!((plan.from.did.as_str(), plan.uri.clone()), (DID, repo::at_uri(DID, SETTINGS, "self")));
    let profile = match tc.draw(gs::booleans()) {
        true => api::settings_import_published_apply(&root, &req).unwrap(),
        false => plan.apply(None, &Ctx::silent()).unwrap(),
    };
    assert_eq!(profile.base.into_iter().collect::<IndexMap<_, _>>(), after);
}

/// `track 3 isn't named: why`, or `tracks 3, 7 aren't named: why`.
fn unnamed_note(positions: &[usize], why: &str) -> Option<String> {
    let list: Vec<String> = positions.iter().map(usize::to_string).collect();
    match list.as_slice() {
        [] => None,
        [one] => Some(format!("track {one} isn't named: {why}")),
        many => Some(format!("tracks {} aren't named: {why}", many.join(", "))),
    }
}

/// A set published from the vault is the record `set_record` makes for it, with the tracks the
/// set marks unnamed, the request hides and the profile hides left unidentified, and notes saying
/// which and why; a track that isn't there can't be hidden. Signed in, it goes out under the
/// set's id; publishing it again unchanged writes nothing, and once it's edited replaces exactly
/// what was read, keeping when it first went out; it's listed as published by its key, and
/// deleting the set takes the record off the account. Signed out, it can only be looked at, and
/// nothing is listed.
#[hegel::test(test_cases = 3)]
fn prop_a_published_set_is_its_record_and_replaces_only_what_was_read(tc: TestCase) {
    let pds = network();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("vault");
    let signed_in = tc.draw(gs::weighted_booleans(0.8));
    if signed_in {
        sign_in(&root, &pds.url, &publishing());
    }
    let (s, names, _) = set(&tc, false);
    let vault = Vault::open_or_init(&root).unwrap();
    let mut book = SetBook::load(&vault).unwrap();
    book.sets.push(s.clone());
    book.save(&vault).unwrap();
    let artists: Vec<String> = s.tracks.iter().map(|e| e.artist.trim().to_string()).filter(|a| !a.is_empty()).collect();
    let hide_artist: Vec<String> = if artists.is_empty() {
        Vec::new()
    } else {
        tc.draw(gs::vecs(gs::sampled_from(artists)).min_size(1).max_size(1))
    };
    api::profile_prefs_update(&vault, &PrefsUpdate { hide_artist, ..Default::default() }).unwrap();
    let prefs = api::profile_prefs(&vault).unwrap();
    let n = s.tracks.len();
    let bad = SetPublishRequest { set: s.id.clone(), hide: vec![tc.draw(gs::sampled_from(vec![0, n + 1]))] };
    let err = api::set_publish_plan(&root, &bad).unwrap_err();
    assert!(err.to_string().contains(&format!("there's no track {} to hide", bad.hide[0])), "{err}");
    let hide: Vec<usize> = if n == 0 {
        Vec::new()
    } else {
        tc.draw(gs::vecs(gs::integers::<usize>().min_value(1).max_value(n)).max_size(3))
    };
    let req = SetPublishRequest { set: s.id.clone(), hide: hide.clone() };
    let plan = api::set_publish_plan(&root, &req).unwrap();
    let (mut marked, mut asked, mut profile) = (Vec::new(), Vec::new(), Vec::new());
    for (i, e) in s.tracks.iter().enumerate() {
        match i + 1 {
            n if e.unnamed => marked.push(n),
            n if hide.contains(&n) => asked.push(n),
            n if !prefs.may_name(&e.name(), &e.artist) => profile.push(n),
            _ => {}
        }
    }
    let hidden: BTreeSet<usize> = asked.iter().chain(&profile).copied().collect();
    assert_set_record(&plan.record, &s, &names, &hidden);
    assert_eq!(
        timeless(plan.record.clone()),
        timeless(publish::set_record(&s, &hidden, None, loclib_model::timestamp::now()))
    );
    let mut notes: Vec<String> = [
        unnamed_note(&marked, "marked unnamed (`sets edit --named`)"),
        unnamed_note(&asked, "hidden as asked"),
        unnamed_note(&profile, "hidden by your profile (`profile unhide`)"),
    ]
    .into_iter()
    .flatten()
    .collect();
    if plan.record.get("location").is_none() && trimmed(&s.city).is_some() {
        notes.push("the city is left out: it goes out with a country (`sets edit --country`)".into());
    }
    let key = s.id.clone();
    assert_eq!(plan.notes, notes);
    assert_eq!(plan.rkey, key);
    assert!(!plan.destructive);
    if !signed_in {
        assert!(plan.account.is_none() && plan.uri.is_none() && plan.current.is_none());
        assert_eq!(api::set_publish_apply(&root, &req).unwrap_err().code(), "account");
        assert!(pds.calls(PUT).is_empty());
        assert!(api::set_published_uris(&root, &s.id).unwrap().is_empty(), "nothing's published signed out");
        return;
    }

    let published = plan.apply(None, &Ctx::silent()).unwrap();
    assert_eq!(published.uri, repo::at_uri(DID, SET, &key));
    let (first, cid) = pds.record(DID, SET, &key).unwrap();
    assert_eq!(first, plan.record);
    assert_eq!(pds.calls(PUT).last().unwrap().json()["swapRecord"], Value::Null);
    assert_eq!(SetBook::load(&vault).unwrap().sets[0].id, key, "the set's id is its key");
    let req = SetPublishRequest { set: "last".into(), ..req };
    let again = api::set_publish_plan(&root, &req).unwrap();
    assert!(again.noop && !again.changed && !again.destructive);
    assert!(!again.apply(None, &Ctx::silent()).unwrap().written);

    let mut book = SetBook::load(&vault).unwrap();
    book.sets[0].title = Some("An edited title".into());
    tc.assume(trimmed(&s.title).as_deref() != Some("An edited title"));
    book.save(&vault).unwrap();
    let edited = api::set_publish_plan(&root, &req).unwrap();
    assert!(edited.changed && edited.destructive);
    assert!(edited.apply(None, &Ctx::silent()).unwrap().written);
    let (second, _) = pds.record(DID, SET, &key).unwrap();
    assert_eq!((&second["title"], &second["createdAt"]), (&edited.record["title"], &first["createdAt"]));
    assert_eq!(pds.calls(PUT).last().unwrap().json()["swapRecord"], cid.as_str());

    // Published, it's listed by its key; deleting the set takes its record off the account too.
    assert_eq!(api::set_published_uris(&root, &key).unwrap(), [repo::at_uri(DID, SET, &key)]);
    api::set_delete(&vault, &api::SetRef { set: Some(key.clone()), venue: None }).unwrap();
    assert!(pds.record(DID, SET, &key).is_none());
    assert!(api::set_published_uris(&root, &key).unwrap().is_empty());
}

/// The profile published from the vault's sets is the record of the profile document built from
/// them, fits its Lexicon, goes out as the account's profile, and publishing it again unchanged
/// writes nothing.
#[hegel::test(test_cases = 2)]
fn prop_the_published_profile_is_the_documents_record(tc: TestCase) {
    let pds = network();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("vault");
    sign_in(&root, &pds.url, &publishing());
    let drive = common::bigger_drive(dir.path(), "Main");
    for n in 0..tc.draw(gs::integers::<usize>().max_value(2)) {
        let tracks: BTreeSet<u32> =
            tc.draw(gs::vecs(gs::integers::<u32>().min_value(1).max_value(12)).max_size(8)).into_iter().collect();
        common::add_history(&drive, &format!("HISTORY 00{}", n + 1), &tracks.into_iter().collect::<Vec<_>>());
    }
    let vault = Vault::open(&root).unwrap();
    let publishable: Vec<Section> = Section::ALL.into_iter().filter(|s| s.publishable()).collect();
    let sections = tc.draw(gs::vecs(gs::sampled_from(publishable)).max_size(6));
    api::profile_prefs_update(&vault, &PrefsUpdate { sections: Some(sections), ..Default::default() }).unwrap();
    let req = ProfileRequest { drives: vec![drive.display().to_string()], ..Default::default() };
    let plan = api::profile_publish_plan(&root, &req, &Ctx::silent()).unwrap();
    let doc = api::profile_document(Some(&vault), &req, &Ctx::silent()).unwrap();
    assert_eq!(timeless(plan.record.clone()), timeless(publish::profile_record(&doc)));
    lexicon::validate(PROFILE, &plan.record).unwrap();
    let published = plan.apply(None, &Ctx::silent()).unwrap();
    assert_eq!((published.written, published.uri), (true, repo::at_uri(DID, PROFILE, "self")));
    assert_eq!(pds.record(DID, PROFILE, "self").unwrap().0, plan.record);
    let again = api::profile_publish_apply(&root, &req, &Ctx::silent()).unwrap();
    assert!(!again.written);
}

/// What a pretend analyzer answers for a drive track's MusicBrainz recording: an ID, nothing
/// (worked out: null), or a failure.
#[derive(Debug, Clone, Copy)]
enum Heard {
    Id(u128),
    Nothing,
    Fails,
}

/// Looking up a set's MusicBrainz IDs runs the analyzer once on exactly the tracks the record
/// names that have no IDs, by their ids on the mounted drive holding their files (again, over
/// what it kept, for those it kept values of another ISRC for), and counts those no mounted drive
/// holds; it keeps what the analyzer found in the set, leaving every other track as it was, so a
/// second lookup asks only about the tracks it found nothing for. An analyzer failing on a track,
/// or on the whole drive (a warning), counts it as failed. A set publishing refuses, or the
/// `recording` role turned off, looks up nothing.
#[hegel::test(test_cases = 30)]
fn prop_a_lookup_asks_about_the_tracks_the_record_names(tc: TestCase) {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("vault");
    let vault = Vault::open_or_init(&root).unwrap();
    locallibrary::testing::flags_answered(&root, &[keys::ATMOSPHERE_PUBLISHING]);
    let volumes = common::isolate(dir.path(), Some(&root));
    let drive = common::bigger_drive(&volumes, "Main");
    let library = common::library(&drive);
    let analyzer = Analyzer { plugin: "mb".into(), analyzer: "ids".into(), version: "1".into() };
    let field = |r: Role| (RoleOrPart::Role(r), vec![RoleField { analyzer: analyzer.clone(), field: r.name().into() }]);
    locallibrary::testing::roles_on_this_thread(Some(MusicBrainzIds::ROLES.map(field).into_iter().collect()));
    let fields = FieldStore::in_vault(&vault);
    let audio = |i: usize| locallibrary::paths::to_fs(&drive, &locallibrary::paths::key(&library.tracks[i].file_path));
    // What the analyzer keeps: the recording, and the ISRC it was looked up by.
    let keep = |i: usize, recording: FieldValue, isrc: Option<String>| {
        let isrc = isrc.map_or(FieldValue::Null, FieldValue::String);
        let kept = [("recording".to_string(), recording), ("isrc".into(), isrc)].into_iter().collect();
        fields.put(&audio(i), &analyzer, &kept).unwrap();
    };
    let heard: Vec<Heard> = (0..library.tracks.len())
        .map(|_| match tc.draw(gs::integers::<u8>().max_value(2)) {
            0 => Heard::Id(tc.draw(gs::integers::<u128>())),
            1 => Heard::Nothing,
            _ => Heard::Fails,
        })
        .collect();
    // Values kept from before, of another ISRC than the track has now: stale.
    let stale: Vec<bool> = (0..library.tracks.len()).map(|_| tc.draw(gs::weighted_booleans(0.3))).collect();
    for i in (0..library.tracks.len()).filter(|&i| stale[i]) {
        keep(i, FieldValue::String(Uuid::from_u128(7).to_string()), Some("USRC17607840".into()));
    }
    let drive_fails = tc.draw(gs::weighted_booleans(0.15));
    let n = tc.draw(gs::integers::<usize>().max_value(10));
    let mut tracks = Vec::new();
    for i in 0..n {
        let mut e = match tc.draw(gs::integers::<u8>().max_value(4)) {
            0 => SetEntry::added(&format!("Someone - Dubplate {i}")),
            1 => {
                let gone = tc.draw(gs::integers::<u8>().max_value(2));
                SetEntry { file: Some(format!("/Contents/gone/{gone}.mp3")), ..SetEntry::added("Gone - Away") }
            }
            _ => {
                let t = &library.tracks[tc.draw(gs::integers::<usize>().max_value(library.tracks.len() - 1))];
                SetEntry::from_track(t, EntryOrigin::Added, None)
            }
        };
        e.unnamed = tc.draw(gs::weighted_booleans(0.2));
        if tc.draw(gs::weighted_booleans(0.2)) {
            e.musicbrainz.recording = Some(Uuid::from_u128(u128::MAX - i as u128));
        }
        tracks.push(e);
    }
    if let Some(e) = tracks.first().filter(|_| tc.draw(gs::weighted_booleans(0.3))) {
        api::profile_prefs_update(&vault, &PrefsUpdate { hide: vec![e.name().to_lowercase()], ..Default::default() })
            .unwrap();
    }
    let mut hide: Vec<usize> = (1..=n).filter(|_| tc.draw(gs::weighted_booleans(0.2))).collect();
    let refused = tc.draw(gs::weighted_booleans(0.1));
    if refused {
        hide.push(n + 1);
    }
    let off = tc.draw(gs::weighted_booleans(0.1));
    if off {
        locallibrary::fields::roles::turn_off(&vault, Role::Recording).unwrap();
    }
    let set = Set {
        id: "3m2abcdefgh22".into(),
        date: NaiveDate::from_ymd_opt(2026, 10, 3).unwrap(),
        tracks: tracks.clone(),
        created_at: loclib_model::timestamp::now(),
        updated_at: loclib_model::timestamp::now(),
        ..Default::default()
    };
    SetBook { sets: vec![set], ..Default::default() }.save(&vault).unwrap();
    let req = SetPublishRequest { set: "last".into(), hide };

    let asked: std::cell::RefCell<Vec<(Vec<u32>, bool)>> = Default::default();
    let analyze = |_: &locallibrary::Device, ids: &[u32], again: bool| {
        asked.borrow_mut().push((ids.to_vec(), again));
        if drive_fails {
            return Err(locallibrary::Error::Invalid("the plugin stopped".into()));
        }
        let mut done = Analyzed::default();
        for id in ids {
            let i = library.tracks.iter().position(|t| t.id == *id).unwrap();
            let recording = match heard[i] {
                Heard::Fails => {
                    let track = locallibrary::model::TrackRef::from(&library.tracks[i]);
                    done.failures.push(locallibrary::audio_cache::TrackFailure { track, error: "no".into() });
                    done.failed += 1;
                    continue;
                }
                Heard::Id(n) => FieldValue::String(Uuid::from_u128(n).to_string()),
                Heard::Nothing => FieldValue::Null,
            };
            keep(i, recording, locallibrary::model::isrc(&library.tracks[i].isrc));
            done.analyzed += 1;
        }
        Ok(done)
    };
    let warnings = common::Warnings::default();
    let looked = api::set_lookup(&root, &req, analyze, &warnings.ctx());
    if refused || off {
        assert_eq!(looked.map_err(|e| e.code()), if refused { Err("invalid") } else { Ok(api::SetLookup::default()) });
        assert!(asked.take().is_empty(), "nothing asked");
        locallibrary::testing::roles_on_this_thread(None);
        return;
    }
    let looked = looked.unwrap();

    // What the record names decides what's asked.
    let record = api::set_publish_plan(&root, &req).unwrap().record.clone();
    let named = |i: usize| record["tracks"][i]["unidentified"] != true;
    let held: IndexMap<String, usize> =
        library.tracks.iter().enumerate().map(|(i, t)| (locallibrary::paths::file_key(&t.file_path), i)).collect();
    let mut wanted: Vec<String> = Vec::new();
    for (_, e) in tracks.iter().enumerate().filter(|(i, e)| named(*i) && e.musicbrainz.is_empty()) {
        if let Some(k) = e.file_key().filter(|k| !wanted.contains(k)) {
            wanted.push(k);
        }
    }
    let on_drive: Vec<usize> = wanted.iter().filter_map(|k| held.get(k).copied()).collect();
    let ids_of = |of: &[usize]| of.iter().map(|&i| library.tracks[i].id).collect::<Vec<u32>>();
    let calls = |of: &[usize]| {
        let (redo, fresh): (Vec<usize>, Vec<usize>) = of.iter().partition(|&&i| stale[i]);
        [(ids_of(&fresh), false), (ids_of(&redo), true)]
            .into_iter()
            .filter(|(ids, _)| !ids.is_empty())
            .collect::<Vec<_>>()
    };
    assert_eq!(asked.take(), calls(&on_drive));
    let found: Vec<usize> =
        on_drive.iter().copied().filter(|&i| !drive_fails && matches!(heard[i], Heard::Id(_))).collect();
    let failed = on_drive.iter().filter(|&&i| drive_fails || matches!(heard[i], Heard::Fails)).count();
    let unmounted = wanted.len() - on_drive.len();
    assert_eq!(looked, api::SetLookup { asked: on_drive.len(), found: found.len(), failed, unmounted });
    let drive_warnings = if drive_fails {
        [false, true].iter().filter(|&&r| on_drive.iter().any(|&i| stale[i] == r)).count()
    } else {
        0
    };
    assert_eq!(warnings.said().len(), drive_warnings, "{:?}", warnings.said());
    let after = SetBook::load(&vault).unwrap().sets.remove(0).tracks;
    for (i, (before, now)) in tracks.iter().zip(&after).enumerate() {
        let filled = before.file_key().filter(|k| wanted.contains(k)).and_then(|k| held.get(&k).copied());
        let musicbrainz = match filled.filter(|j| before.musicbrainz.is_empty() && found.contains(j)) {
            Some(j) => {
                let Heard::Id(n) = heard[j] else { unreachable!("found") };
                MusicBrainzIds { recording: Some(Uuid::from_u128(n)), ..Default::default() }
            }
            None => before.musicbrainz.clone(),
        };
        assert_eq!(now, &SetEntry { musicbrainz, ..before.clone() }, "track {}", i + 1);
    }

    // Found once, kept: only the rest are asked about again, and what it worked out failing
    // over stale values is still stale.
    api::set_lookup(&root, &req, analyze, &Ctx::silent()).unwrap();
    let still_stale = |i: &usize| stale[*i] && (drive_fails || matches!(heard[*i], Heard::Fails));
    let rest: Vec<usize> = on_drive.iter().copied().filter(|i| !found.contains(i)).collect();
    let (redo, fresh): (Vec<usize>, Vec<usize>) = rest.iter().partition(|i| still_stale(i));
    let again: Vec<(Vec<u32>, bool)> =
        [(ids_of(&fresh), false), (ids_of(&redo), true)].into_iter().filter(|(ids, _)| !ids.is_empty()).collect();
    assert_eq!(asked.take(), again);
    locallibrary::testing::roles_on_this_thread(None);
}

/// Where a drive track's file is, for [`prop_a_track_is_read_back_from_the_drive_it_was_analysed_on`]:
/// on both drives, only on the one whose library reads, only on the one whose library doesn't,
/// or on neither.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Held {
    Both,
    Readable,
    Unreadable,
    Nowhere,
}

/// With a plugged-in drive whose library can't be read (a warning) before one whose library can,
/// each track is analysed on the drive that lists it and read back from that drive, though the
/// other holds a file at the same path (another one, as a copy changed since is); a file only the
/// unreadable drive holds isn't missing, and only a file on neither drive is. Cancelled while the
/// analyzer runs, a lookup keeps nothing.
#[hegel::test(test_cases = 10)]
fn prop_a_track_is_read_back_from_the_drive_it_was_analysed_on(tc: TestCase) {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("vault");
    let vault = Vault::open_or_init(&root).unwrap();
    let volumes = common::isolate(dir.path(), Some(&root));
    // Drives are taken in the order of their paths: the unreadable one first.
    let readable = common::bigger_drive(&volumes, "B-Main");
    let unreadable = volumes.join("A-Broken");
    common::copy_dir(&readable, &unreadable);
    std::fs::write(unreadable.join(locallibrary::paths::EXPORT_PDB), b"not a database").unwrap();
    let library = common::library(&readable);
    let analyzer = Analyzer { plugin: "mb".into(), analyzer: "ids".into(), version: "1".into() };
    let field = |r: Role| (RoleOrPart::Role(r), vec![RoleField { analyzer: analyzer.clone(), field: r.name().into() }]);
    locallibrary::testing::roles_on_this_thread(Some(MusicBrainzIds::ROLES.map(field).into_iter().collect()));
    let file = |drive: &Path, i: usize| {
        locallibrary::paths::to_fs(drive, &locallibrary::paths::key(&library.tracks[i].file_path))
    };
    let n = tc.draw(gs::integers::<usize>().min_value(1).max_value(library.tracks.len()));
    let mut held = Vec::new();
    for i in 0..n {
        let h = tc.draw(gs::sampled_from(vec![Held::Both, Held::Readable, Held::Unreadable, Held::Nowhere]));
        match h {
            // Another file at the same path: kept values are another file's.
            Held::Both => std::fs::write(file(&unreadable, i), b"changed since it was copied").unwrap(),
            Held::Readable => std::fs::remove_file(file(&unreadable, i)).unwrap(),
            Held::Unreadable => std::fs::remove_file(file(&readable, i)).unwrap(),
            Held::Nowhere => {
                for d in [&readable, &unreadable] {
                    std::fs::remove_file(file(d, i)).unwrap();
                }
            }
        }
        held.push(h);
    }
    let tracks: Vec<SetEntry> =
        library.tracks[..n].iter().map(|t| SetEntry::from_track(t, EntryOrigin::Added, None)).collect();
    let set = Set {
        id: "3m2abcdefgh22".into(),
        date: NaiveDate::from_ymd_opt(2026, 10, 3).unwrap(),
        tracks: tracks.clone(),
        created_at: loclib_model::timestamp::now(),
        updated_at: loclib_model::timestamp::now(),
        ..Default::default()
    };
    SetBook { sets: vec![set], ..Default::default() }.save(&vault).unwrap();
    let fields = FieldStore::in_vault(&vault);
    let asked: std::cell::RefCell<Vec<(PathBuf, Vec<u32>)>> = Default::default();
    let analyze = |d: &locallibrary::Device, ids: &[u32], _again: bool| {
        asked.borrow_mut().push((d.root().to_path_buf(), ids.to_vec()));
        for id in ids {
            let i = library.tracks.iter().position(|t| t.id == *id).unwrap();
            let recording = FieldValue::String(Uuid::from_u128(i as u128 + 1).to_string());
            let audio = d.checked_path(&locallibrary::paths::key(&library.tracks[i].file_path)).unwrap();
            fields.put(&audio, &analyzer, &[("recording".to_string(), recording)].into_iter().collect()).unwrap();
        }
        Ok(Analyzed { analyzed: ids.len(), ..Analyzed::default() })
    };
    let req = SetPublishRequest { set: "last".into(), hide: Vec::new() };
    // Cancelled while an analyzer runs, the lookup stops there, the set as it was.
    let cancel = |_: &locallibrary::Device, _: &[u32], _: bool| Err(locallibrary::Error::Cancelled);
    let cancelled = api::set_lookup(&root, &req, cancel, &Ctx::silent());
    let any = held.iter().any(|h| matches!(h, Held::Both | Held::Readable));
    assert_eq!(cancelled.is_err_and(|e| matches!(e, locallibrary::Error::Cancelled)), any);
    assert_eq!(SetBook::load(&vault).unwrap().sets[0].tracks, tracks);
    let warnings = common::Warnings::default();
    let looked = api::set_lookup(&root, &req, analyze, &warnings.ctx()).unwrap();

    let on_readable: Vec<usize> = (0..n).filter(|&i| matches!(held[i], Held::Both | Held::Readable)).collect();
    let ids: Vec<u32> = on_readable.iter().map(|&i| library.tracks[i].id).collect();
    let calls = asked.take();
    assert_eq!(
        calls.iter().map(|(_, ids)| ids.clone()).collect::<Vec<_>>(),
        [ids].into_iter().filter(|i| !i.is_empty()).collect::<Vec<_>>()
    );
    let readable_root = locallibrary::device::dunce_canonicalize(&readable);
    assert!(calls.iter().all(|(d, _)| locallibrary::device::dunce_canonicalize(d) == readable_root), "{calls:?}");
    let unmounted = held.iter().filter(|h| **h == Held::Nowhere).count();
    let found = on_readable.len();
    assert_eq!(looked, api::SetLookup { asked: found, found, failed: 0, unmounted });
    let said = warnings.said();
    assert!(said.len() == 1 && said[0].contains("couldn't read A-Broken's library"), "{said:?}");
    let after = SetBook::load(&vault).unwrap().sets.remove(0).tracks;
    for (i, e) in after.iter().enumerate() {
        let want = on_readable.contains(&i).then(|| Uuid::from_u128(i as u128 + 1));
        assert_eq!(e.musicbrainz.recording, want, "track {} ({:?})", i + 1, held[i]);
    }
    locallibrary::testing::roles_on_this_thread(None);
}

/// A set with more tracks than a set record holds can't be published, saying how many it has;
/// one within that whose record is over what a data server not updated since May 2026 takes (its
/// tracks' names long) is planned with a note saying how big it is, and a smaller one without.
#[hegel::test(test_cases = 8)]
fn prop_a_set_too_big_for_a_record_says_so(tc: TestCase) {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("vault");
    let vault = Vault::open_or_init(&root).unwrap();
    locallibrary::testing::flags_answered(&root, &[keys::ATMOSPHERE_PUBLISHING]);
    let (s, _, _) = set(&tc, false);
    let limit = publish::SET_TRACK_LIMIT;
    let sizes = [
        (tc.draw(gs::integers::<usize>().min_value(limit + 1).max_value(520)), 8),
        (
            tc.draw(gs::integers::<usize>().min_value(400).max_value(limit)),
            // Within the 300 graphemes an artist or a title may have.
            tc.draw(gs::integers::<usize>().min_value(200).max_value(300)),
        ),
        (tc.draw(gs::integers::<usize>().max_value(20)), tc.draw(gs::integers::<usize>().min_value(1).max_value(100))),
    ];
    let sets: Vec<Set> = sizes
        .iter()
        .enumerate()
        .map(|(k, (n, len))| Set {
            id: format!("{}{k}", &s.id[..12]),
            tracks: (0..*n)
                .map(|i| SetEntry::added(&format!("{} - {i:0>len$}", "x".repeat(*len), len = *len)))
                .collect(),
            ..s.clone()
        })
        .collect();
    let mut book = SetBook::load(&vault).unwrap();
    book.sets.extend(sets.clone());
    book.save(&vault).unwrap();
    for (set, (n, len)) in sets.iter().zip(sizes) {
        let planned = api::set_publish_plan(&root, &SetPublishRequest { set: set.id.clone(), hide: Vec::new() });
        if n > limit {
            let e = planned.unwrap_err();
            let want = format!("the set has {n} tracks, more than a set record holds ({limit})");
            assert!(e.to_string().contains(&want), "{e}");
            continue;
        }
        let plan = planned.unwrap();
        let size = serde_json::to_vec(&plan.record).unwrap().len();
        let note = format!(
            "the record is {} KB: a data server not updated since May 2026 refuses one over 150 KB",
            size / 1024
        );
        let big = size > publish::OLDER_PDS_REQUEST_BYTES;
        assert_eq!(big, len >= 200, "{n} tracks of {len}: {size} bytes");
        assert_eq!(plan.notes.contains(&note), big, "{n} tracks of {len}: {size} bytes, {:?}", plan.notes);
    }
}

/// How a take-down names its record: the Picks, a shared playlist by its path in the library or by
/// the at:// URI it was published at (with the account's DID or handle), or another account's.
#[derive(Debug, Clone, Copy, PartialEq)]
enum TakenDown {
    Picks,
    Path,
    Uri,
    Handle,
    Theirs,
}

/// Whatever the directory has read, and whether it can be asked at all, a session that may delete
/// takes the Picks or a shared playlist off the DJ's own data server, which says whether it had
/// one, and the plan shows what the directory had. A session that may not deletes nothing, signed
/// out there's nothing to take down from, a playlist never shared from here isn't found by its
/// path, and another account's is refused before anything's asked.
#[hegel::test(test_cases = 40)]
fn prop_a_take_down_leaves_nothing_on_the_djs_own_server(tc: TestCase) {
    let pds = network();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("vault");
    Vault::open_or_init(&root).unwrap();
    let drive = common::bigger_drive(dir.path(), "Main");
    let lib = common::library(&drive);
    let list = lib.playlists.iter().find(|p| !p.is_folder && !p.track_ids.is_empty()).expect("a playlist");
    let path = lib.playlist_path(list.id);
    let named = tc.draw(gs::sampled_from(vec![
        TakenDown::Picks,
        TakenDown::Path,
        TakenDown::Uri,
        TakenDown::Handle,
        TakenDown::Theirs,
    ]));
    let (signed_in, may_delete, published) =
        (tc.draw(gs::booleans()), tc.draw(gs::booleans()), tc.draw(gs::booleans()));
    let (indexed, reachable, kept) = (tc.draw(gs::booleans()), tc.draw(gs::booleans()), tc.draw(gs::booleans()));
    let picks = named == TakenDown::Picks;
    let collection = if picks { lexicon::PICKS } else { lexicon::PLAYLIST };
    let deletes = format!("{} repo:{} repo:{}", publishing(), lexicon::PICKS, lexicon::PLAYLIST);
    // Published from here, the directory reads it as it goes out, and the playlist's key is kept
    // for its path; one the directory hasn't read was published by another app.
    let key = match (published, indexed) {
        (true, true) => {
            sign_in(&root, &pds.url, &deletes);
            let req =
                api::PlaylistPublishRequest { library: common::path(&drive).into(), playlist: path.clone(), picks };
            let done = api::playlist_publish_apply(&root, &req).unwrap();
            done.uri.rsplit('/').next().unwrap().to_string()
        }
        _ => {
            let key = if picks { "self" } else { "0123456789abcdef" };
            if published {
                pds.put_unindexed(DID, collection, key, json!({ "$type": collection }));
            }
            key.to_string()
        }
    };
    let key = key.as_str();
    let uri = format!("at://{DID}/{collection}/{key}");
    let shared = root.join(publish::lists::SHARED_FILE);
    match kept {
        true => std::fs::write(&shared, json!({ path.as_str(): key }).to_string()).unwrap(),
        false => drop(std::fs::remove_file(&shared)),
    }
    let mut file = atmosphere::session_store::AccountFile::load(&root).unwrap();
    match signed_in {
        true => {
            sign_in(&root, &pds.url, if may_delete { &deletes } else { "atproto" });
            file = atmosphere::session_store::AccountFile::load(&root).unwrap();
            file.account.as_mut().unwrap().info.handle = Some("dj.example.com".into());
        }
        false => file.account = None,
    }
    file.save(&root).unwrap();
    if !reachable {
        locallibrary::testing::directory_on_this_thread(Some("http://127.0.0.1:9".into()));
    }
    let req = match named {
        TakenDown::Picks => api::PlaylistUnpublishRequest { picks: true, ..Default::default() },
        TakenDown::Path => api::PlaylistUnpublishRequest {
            drive: Some(common::path(&drive)),
            playlist: Some(path.clone()),
            picks: false,
        },
        TakenDown::Uri | TakenDown::Handle | TakenDown::Theirs => {
            let on = match named {
                TakenDown::Uri => DID,
                TakenDown::Handle => "dj.example.com",
                _ => "did:plc:someoneelse",
            };
            let playlist = Some(format!("at://{on}/{collection}/{key}"));
            api::PlaylistUnpublishRequest { playlist, ..Default::default() }
        }
    };
    let through_plan = tc.draw(gs::booleans());
    let asked = pds.requests().len();
    let plan = api::playlist_unpublish_plan(&root, &req);
    let applied = match &plan {
        Ok(p) if through_plan => p.apply(None, &Ctx::silent()),
        _ => api::playlist_unpublish_apply(&root, &req),
    };
    let on_server = || pds.record(DID, collection, key).is_some();
    let said = format!(
        "{named:?} signed in {signed_in}, may delete {may_delete}, published {published}, indexed {indexed}, reachable {reachable}, kept {kept}"
    );

    if named == TakenDown::Path && !kept {
        for e in [plan.map(drop).unwrap_err(), applied.map(drop).unwrap_err()] {
            assert_eq!(e.code(), "not_found", "{e}: {said}");
            assert!(e.to_string().contains("at:// URI"), "{e}: {said}");
        }
        assert_eq!(on_server(), published, "{said}");
        return;
    }
    if named == TakenDown::Theirs && signed_in {
        for e in [plan.map(drop).unwrap_err(), applied.map(drop).unwrap_err()] {
            assert_eq!(e.code(), "invalid", "{e}: {said}");
            assert!(e.to_string().contains("did:plc:someoneelse") && e.to_string().contains(DID), "{e}: {said}");
        }
        assert_eq!(pds.requests().len(), asked, "nothing asked: {said}");
        return;
    }
    let plan = plan.unwrap();
    if !signed_in {
        assert!(plan.account.is_none() && plan.uri.is_none() && plan.current.is_none() && plan.noop, "{said}");
        assert!(plan.warnings.iter().any(|w| w.starts_with("not signed in")), "{:?}: {said}", plan.warnings);
        assert_eq!(applied.unwrap_err().code(), "account", "{said}");
        assert_eq!(on_server(), published, "{said}");
        return;
    }
    assert_eq!(plan.uri.as_deref(), Some(uri.as_str()), "{said}");
    assert_eq!(plan.current.is_some(), published && indexed && reachable, "{said}");
    assert_eq!(plan.unasked.is_none(), reachable, "{said}");
    assert_eq!(plan.missing_scope.is_none(), may_delete, "{said}");
    assert!(!plan.noop && plan.summary[0].starts_with("take down "), "{:?}: {said}", plan.summary);
    match applied {
        Ok(done) => {
            assert!(may_delete, "{said}");
            assert_eq!((done.uri.as_str(), done.deleted), (uri.as_str(), published), "{said}");
            assert!(!on_server(), "{said}");
        }
        Err(e) => {
            assert!(!may_delete, "{e}: {said}");
            assert_eq!(e.reason(), Some(Reason::MissingScope), "{e}: {said}");
            assert_eq!(on_server(), published, "nothing deleted without the scope: {said}");
        }
    }
}
