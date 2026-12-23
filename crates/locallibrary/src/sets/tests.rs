use super::*;
use crate::sets::query::tests::set;

#[test]
fn sets_are_found_by_id_title_day_or_last() {
    let book = SetBook {
        sets: vec![
            set("3m2abcdefgh22", "2026-10-03", Some("Friday")),
            set("3m2abzzzzzz22", "2026-09-12", Some("Warm-up")),
            set("3m4qqqqqqqq22", "2026-09-12", None),
        ],
        ..Default::default()
    };
    assert_eq!(book.find("last").unwrap().title.as_deref(), Some("Friday"));
    assert_eq!(book.find("3m2abc").unwrap().title.as_deref(), Some("Friday"));
    assert_eq!(book.find("warm-UP").unwrap().id, "3m2abzzzzzz22");
    assert_eq!(book.find("2026-10-03").unwrap().id, "3m2abcdefgh22");
    let err = book.find("2026-09-12").unwrap_err().to_string();
    assert!(err.contains("could be any of"), "{err}");
    let err = book.find("3m2ab").unwrap_err().to_string();
    assert!(err.contains("could be any of"), "{err}");
    assert!(book.find("3m2").is_err(), "a prefix needs 4 characters");
    assert_eq!(book.find("nope").unwrap_err().code(), "not_found");
}

/// Regression: an infinite or NaN tempo went into `sets.json` as `null`, and then the book
/// didn't read.
#[test]
fn a_tempo_that_is_no_number_is_saved_as_unknown() {
    for bpm in [f64::INFINITY, f64::NEG_INFINITY, f64::NAN] {
        let e = SetEntry { bpm, ..SetEntry::added("Bicep - Glue") };
        let back: SetEntry = serde_json::from_str(&serde_json::to_string(&e).unwrap()).unwrap();
        assert_eq!(back, SetEntry { bpm: 0.0, ..e });
    }
}

#[test]
fn ids_are_tids_on_the_day() {
    // The spec's example: 2023-11-07T20:21:04.000Z with clock id 0.
    assert_eq!(tid(1_699_388_464_000_000, 0).len(), 13);
    let day = NaiveDate::from_ymd_opt(2026, 10, 3).unwrap();
    let id = new_id(day).unwrap();
    assert_eq!(id.len(), 13);
    assert!(id.bytes().all(|b| b"234567abcdefghijklmnopqrstuvwxyz".contains(&b)));
    let first = id.as_bytes()[0];
    assert!(b"234567abcdefghij".contains(&first), "the top bit is 0");
    // Sorting by id sorts by day.
    let later = new_id(day.succ_opt().unwrap().succ_opt().unwrap()).unwrap();
    assert!(later > id);
}

/// The same TIDs as the AT Protocol library's.
#[cfg(feature = "account")]
#[test]
fn tids_match_the_protocol_library() {
    for (micros, clock) in [(0, 0), (1_699_388_464_000_000, 0), (1_791_321_253_123_456, 1023), (u64::MAX >> 11, 517)] {
        let theirs = jacquard_common::types::tid::Tid::from_time(micros, clock);
        assert_eq!(tid(micros, clock), theirs.as_str(), "{micros} {clock}");
    }
}

#[test]
fn entries_name_and_key_their_track() {
    let e = SetEntry::added("Floorplan - Never Grow Old");
    assert_eq!((e.artist.as_str(), e.title.as_str(), e.origin), ("Floorplan", "Never Grow Old", EntryOrigin::Added));
    assert_eq!(e.name(), "Floorplan - Never Grow Old");
    assert_eq!(SetEntry::added("ID").name(), "ID");
    let t = loclib_model::test_util::track(1, "", "A", "/Contents/X/A.mp3");
    assert_eq!(
        SetEntry::from_track(&t, EntryOrigin::Session, Some("ab")).file_key().as_deref(),
        Some("contents/x/a.mp3")
    );
}

#[test]
fn a_window_names_its_day_or_its_span() {
    let at = |s: &str| DateTime::parse_from_rfc3339(s).unwrap().with_timezone(&Utc);
    let w = Window { after: Some(at("2026-09-29T12:00:00Z")), before: Some(at("2026-10-03T12:00:00Z")), exact: false };
    assert!(w.label().starts_with("between "), "{}", w.label());
    assert_eq!(Window::default().label(), "unknown");
    let w = Window { after: None, before: Some(at("2026-10-03T12:00:00Z")), exact: false };
    assert!(w.label().starts_with("before "), "{}", w.label());
    // A timed log from 22:00 to 03:00 (local) is the night it started.
    let local = |h: u32, d: u32| {
        NaiveDate::from_ymd_opt(2026, 10, d)
            .unwrap()
            .and_hms_opt(h, 0, 0)
            .unwrap()
            .and_local_timezone(Local)
            .unwrap()
            .with_timezone(&Utc)
    };
    let night = Window { after: Some(local(22, 3)), before: Some(local(3, 4)), exact: true };
    assert_eq!(night.day(), NaiveDate::from_ymd_opt(2026, 10, 3));
    assert_eq!(Window { exact: false, ..night }.day(), None, "a window across days is no one day");
}

use hegel::TestCase;
use hegel::generators as gs;

/// A window names the local day it falls on (a timed log, the day it started), else the span
/// it's known to lie in, as far as that's known.
#[hegel::test(test_cases = 300)]
fn prop_a_window_names_its_day_or_what_it_spans(tc: TestCase) {
    // Days no time zone changes its clocks on.
    let local = |d: u32, h: u32| {
        NaiveDate::from_ymd_opt(2026, 11, d)
            .unwrap()
            .and_hms_opt(h, 0, 0)
            .unwrap()
            .and_local_timezone(Local)
            .earliest()
            .unwrap()
            .with_timezone(&Utc)
    };
    let at = || {
        tc.draw(gs::booleans()).then(|| {
            local(
                tc.draw(gs::integers::<u32>().min_value(10).max_value(12)),
                tc.draw(gs::integers::<u32>().max_value(23)),
            )
        })
    };
    let w = Window { after: at(), before: at(), exact: tc.draw(gs::booleans()) };
    let day = |t: DateTime<Utc>| t.with_timezone(&Local).date_naive();
    let on = match (w.after, w.before) {
        (Some(a), _) if w.exact => Some(day(a)),
        (Some(a), Some(b)) if day(a) == day(b) => Some(day(a)),
        _ => None,
    };
    assert_eq!(w.day(), on);
    let named = |t: DateTime<Utc>| day(t).format("%-d %b %Y").to_string();
    let label = match (on, w.after, w.before) {
        (Some(d), ..) => format!("on {}", d.format("%-d %b %Y")),
        (None, Some(a), Some(b)) => format!("between {} and {}", named(a), named(b)),
        (None, None, Some(b)) => format!("before {}", named(b)),
        (None, Some(a), None) => format!("after {}", named(a)),
        (None, None, None) => "unknown".into(),
    };
    assert_eq!(w.label(), label);
}

/// A track typed in is `Artist - Title` split at the first ` - ` (else a title), trimmed, and
/// named back that way; a library track keeps its details trimmed, its file, and where it
/// came from.
#[hegel::test(test_cases = 300)]
fn prop_entries_name_the_track_they_hold(tc: TestCase) {
    let part = || tc.draw(gs::sampled_from(vec!["", " Floorplan", "Never Grow Old ", "A - B", "ID"]));
    let (artist, title) = (part(), part());
    let text = match tc.draw(gs::booleans()) {
        true => format!("{artist} - {title}"),
        false => title.to_string(),
    };
    let e = SetEntry::added(&text);
    let (a, t) = text.split_once(" - ").map_or(("", text.as_str()), |(a, t)| (a.trim(), t.trim()));
    assert_eq!(
        (e.artist.as_str(), e.title.as_str(), e.origin, e.file.as_deref()),
        (a, t.trim(), EntryOrigin::Added, None)
    );
    let name = match (a, t.trim()) {
        ("", t) => t.to_string(),
        (a, "") => a.to_string(),
        (a, t) => format!("{a} - {t}"),
    };
    assert_eq!(e.name(), name);

    let file = tc.draw(gs::sampled_from(vec!["", "/Contents/A/B.mp3", "/CONTENTS/x.MP3"]));
    let mut track = loclib_model::test_util::track(1, artist, title, file);
    track.album = format!(" {title} ");
    let origin = if tc.draw(gs::booleans()) { EntryOrigin::Session } else { EntryOrigin::Recording };
    let session = tc.draw(gs::sampled_from(vec![None, Some("ab12")]));
    let e = SetEntry::from_track(&track, origin, session);
    assert_eq!(
        (e.artist.as_str(), e.title.as_str(), e.album.as_str(), e.bpm, e.duration_secs),
        (artist.trim(), title.trim(), title.trim(), track.bpm, track.duration_secs)
    );
    assert_eq!((e.origin, e.session.as_deref(), e.start_seconds, e.unnamed), (origin, session, None, false));
    assert_eq!(e.file.as_deref(), Some(file).filter(|f| !f.is_empty()));
    assert_eq!(e.file_key(), Some(file).filter(|f| !f.is_empty()).map(|f| f[1..].to_lowercase()));
}

/// A session's short id is its first 8 characters (all of a shorter one), and it names the
/// session again: `find` takes it back to that session unless another id starts the same way.
/// Ids are hex hashes; a two-letter alphabet makes them share prefixes.
#[hegel::test(test_cases = 100)]
fn prop_sessions_are_listed_by_a_short_id(tc: TestCase) {
    use crate::sets::build::tests::session;
    assert_eq!(session("0123456789abcdef", &[], Window::default()).short_id(), "01234567");
    assert_eq!(session("ab12", &[], Window::default()).short_id(), "ab12");

    let ids = tc.draw(gs::hashsets(gs::text().alphabet("ab").min_size(4).max_size(12)).min_size(1).max_size(4));
    let sessions: Vec<Session> = ids.iter().map(|id| session(id, &[], Window::default())).collect();
    for s in &sessions {
        let short = s.short_id();
        assert!(s.id.starts_with(short), "{short:?} doesn't start {:?}", s.id);
        assert_eq!(short.chars().count(), s.id.chars().count().min(8));
        let sharing = sessions.iter().filter(|o| o.id.starts_with(short)).count();
        if sharing == 1 {
            assert_eq!(super::session::find(&sessions, short).unwrap().id, s.id);
        }
    }
}

/// A file's MusicBrainz IDs are read as Picard tags them, whichever way ID3 joins several (a
/// frame each in ID3v2.4, `/` in ID3v2.3); anything that isn't a UUID is left out, and a file
/// without tags, or that isn't audio, has none.
#[test]
fn musicbrainz_ids_are_read_from_the_tags() {
    use lofty::config::WriteOptions;
    use lofty::tag::{Tag, TagType};
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("glue.wav");
    std::fs::write(&path, crate::probe::tests::wav(8_000, 16, 0.25)).unwrap();
    assert!(MusicBrainzIds::read(&path).is_empty(), "no tags");
    let ids = [
        "c1a3e5c0-7b5e-4d51-9d0e-3c8b1f1f8a2b",
        "5f6f2c4e-1d7a-4b4e-8f5c-2a9b3c1d0e7f",
        "e0ddb3c4-0a5c-44d5-9c38-04d9a2e4e8a0",
    ];
    let uuid = |i: usize| Uuid::parse_str(ids[i]).unwrap();
    let mut tag = Tag::new(TagType::Id3v2);
    tag.insert_text(ItemKey::MusicBrainzRecordingId, ids[0].into());
    tag.insert_text(ItemKey::MusicBrainzReleaseId, "not a uuid".into());
    tag.push(lofty::tag::TagItem::new(
        ItemKey::MusicBrainzArtistId,
        lofty::tag::ItemValue::Text(format!("{}/{}", ids[1], ids[2])),
    ));
    tag.push(lofty::tag::TagItem::new(ItemKey::MusicBrainzArtistId, lofty::tag::ItemValue::Text(ids[0].into())));
    tag.save_to_path(&path, WriteOptions::default()).unwrap();
    assert_eq!(
        MusicBrainzIds::read(&path),
        MusicBrainzIds { recording: Some(uuid(0)), release: None, artists: vec![uuid(1), uuid(2), uuid(0)] }
    );
    std::fs::write(&path, b"not audio").unwrap();
    assert!(MusicBrainzIds::read(&path).is_empty());
}

/// A MusicBrainz ID as a tag may hold it: a UUID, one with space around it, or not one at all.
#[hegel::test_helper]
fn mb_value(tc: &TestCase) -> String {
    match tc.draw(gs::integers::<u8>().max_value(3)) {
        0 => tc.draw(gs::sampled_from(vec!["not a uuid", "", "1234"])).to_string(),
        1 => format!(" {} ", Uuid::from_u128(tc.draw(gs::integers::<u128>()))),
        _ => Uuid::from_u128(tc.draw(gs::integers::<u128>())).to_string(),
    }
}

/// Whatever MusicBrainz IDs a file's tags hold, a frame each or joined by `/`, reading them
/// gives back the UUIDs among them in order (the first recording and release, every artist)
/// and leaves out the rest; a file that isn't audio has none.
#[hegel::test(test_cases = 40)]
fn prop_musicbrainz_ids_read_back_as_tagged(tc: TestCase) {
    use lofty::config::WriteOptions;
    use lofty::tag::{ItemValue, Tag, TagItem, TagType};
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("glue.wav");
    std::fs::write(&path, crate::probe::tests::wav(8_000, 16, 0.25)).unwrap();
    let mut tag = Tag::new(TagType::Id3v2);
    let mut want = MusicBrainzIds::default();
    for key in [ItemKey::MusicBrainzRecordingId, ItemKey::MusicBrainzReleaseId, ItemKey::MusicBrainzArtistId] {
        // Frames of values, each frame's values joined by `/`. ID3 keeps one recording and one
        // release frame; artists may come in several.
        let most = if key == ItemKey::MusicBrainzArtistId { 3 } else { 1 };
        let frames: Vec<Vec<String>> = (0..tc.draw(gs::integers::<u8>().max_value(most)))
            .map(|_| (0..tc.draw(gs::integers::<u8>().min_value(1).max_value(3))).map(|_| mb_value(&tc)).collect())
            .collect();
        let valid: Vec<Uuid> = frames.iter().flatten().filter_map(|v| Uuid::parse_str(v.trim()).ok()).collect();
        match key {
            ItemKey::MusicBrainzRecordingId => want.recording = valid.first().copied(),
            ItemKey::MusicBrainzReleaseId => want.release = valid.first().copied(),
            _ => want.artists = valid,
        }
        for frame in frames {
            tag.push(TagItem::new(key, ItemValue::Text(frame.join("/"))));
        }
    }
    let tagged = !tag.is_empty();
    if tagged {
        tag.save_to_path(&path, WriteOptions::default()).unwrap();
    }
    assert_eq!(MusicBrainzIds::read(&path), want, "tagged: {tagged}");
    std::fs::write(&path, tc.draw(gs::binary().max_size(64))).unwrap();
    assert!(MusicBrainzIds::read(&path).is_empty());
}

/// Whatever an analyzer answers for the MusicBrainz roles (a UUID or not, null, another type, or
/// nothing), reading them for a track gives the recording and release that are UUIDs, and the
/// artists only when every one is and there's one for each name the track's credit splits into;
/// none of them when the analyzer says it worked from another ISRC, and no artists when from
/// another credit. Exactly those answers are stale.
#[hegel::test(test_cases = 300)]
fn prop_musicbrainz_ids_are_read_from_the_roles(tc: TestCase) {
    use crate::fields::FieldValue;
    use crate::fields::roles::{Role, RoleValues};
    let names = tc.draw(gs::integers::<usize>().max_value(3));
    let joined = tc.draw(gs::sampled_from(vec![", ", " feat. ", "; "]));
    let artist = (0..names).map(|i| format!("Artist {i}")).collect::<Vec<_>>().join(joined);
    let credits = crate::model::artist_credits(&artist);
    let isrc = tc.draw(gs::sampled_from(vec!["GBCFB1700586", "gb-cfb-17-00586", "", "not one"]));
    let e = SetEntry { isrc: isrc.into(), ..SetEntry::added(&format!("{artist} - Title")) };
    let mut values = RoleValues::new();
    let mut want = MusicBrainzIds::default();
    for role in [Role::Recording, Role::Release, Role::Artists] {
        let value = match tc.draw(gs::integers::<u8>().max_value(3)) {
            0 => continue,
            1 => FieldValue::Null,
            2 => FieldValue::Integer(1),
            _ if role == Role::Artists => {
                let n = match tc.draw(gs::weighted_booleans(0.7)) {
                    true => names,
                    false => tc.draw(gs::integers::<usize>().max_value(4)),
                };
                let ids: Vec<String> = (0..n).map(|_| mb_value(&tc)).collect();
                let parsed: Option<Vec<Uuid>> = ids.iter().map(|v| Uuid::parse_str(v.trim()).ok()).collect();
                want.artists = parsed.filter(|p| p.len() == names).unwrap_or_default();
                FieldValue::Strings(ids)
            }
            _ => {
                let v = mb_value(&tc);
                let id = Uuid::parse_str(v.trim()).ok();
                match role {
                    Role::Recording => want.recording = id,
                    _ => want.release = id,
                }
                FieldValue::String(v)
            }
        };
        values.insert(role, value);
    }
    // What the analyzer says it worked from: nothing, this track's ISRC (spelt any way) or
    // credit, or another.
    let has_isrc = crate::model::isrc(isrc).is_some();
    let same_isrc = match tc.draw(gs::integers::<u8>().max_value(3)) {
        0 => true,
        1 => {
            values.insert(Role::Isrc, FieldValue::Null);
            !has_isrc
        }
        2 => {
            values.insert(Role::Isrc, FieldValue::String(" GBCFB-1700586 ".into()));
            crate::model::isrc(isrc).as_deref() == Some("GBCFB1700586")
        }
        _ => {
            values.insert(Role::Isrc, FieldValue::String("USRC17607840".into()));
            false
        }
    };
    let same_credits = match tc.draw(gs::integers::<u8>().max_value(2)) {
        0 => true,
        1 => {
            values.insert(Role::Credits, FieldValue::Strings(credits.clone()));
            true
        }
        _ => {
            values.insert(Role::Credits, FieldValue::Strings(vec!["Someone Else".into()]));
            false
        }
    };
    if !same_credits {
        want.artists.clear();
    }
    if !same_isrc {
        want = MusicBrainzIds::default();
    }
    assert_eq!(MusicBrainzIds::from_roles(&values, &e), want, "{values:?} for {e:?}");
    assert_eq!(MusicBrainzIds::stale(&values, &e), !(same_isrc && same_credits), "{values:?} for {e:?}");
}

/// Tags come first, and roles fill in what they lack: the recording and the release each, the
/// artists only all together.
#[test]
fn tags_come_first_and_roles_fill_in_the_rest() {
    let id = |n| Some(Uuid::from_u128(n));
    let tagged = MusicBrainzIds { recording: id(1), release: None, artists: vec![Uuid::from_u128(2)] };
    let heard =
        MusicBrainzIds { recording: id(3), release: id(4), artists: vec![Uuid::from_u128(5), Uuid::from_u128(6)] };
    let both = MusicBrainzIds { recording: id(1), release: id(4), artists: vec![Uuid::from_u128(2)] };
    assert_eq!(tagged.clone().or(heard.clone()), both);
    let untagged = MusicBrainzIds { artists: vec![], ..tagged };
    assert_eq!(untagged.or(heard.clone()).artists, heard.artists);
}

/// What an analyzer says it worked an ISRC out from, or a credit, in a shape neither can take (a
/// number, a flag, a list for the ISRC, one name for the credit) is about another track: the IDs
/// it found are stale, and none of them are read.
#[hegel::test(test_cases = 100)]
fn prop_answers_of_another_shape_are_stale(tc: TestCase) {
    use crate::fields::FieldValue;
    use crate::fields::roles::{Role, RoleValues};
    let e = SetEntry { isrc: "GBCFB1700586".into(), ..SetEntry::added("Artist 0 - Title") };
    let mut values = RoleValues::new();
    values.insert(Role::Recording, FieldValue::String("a3e7b2a9-0a4c-4f5b-9d1e-2c3b4a5d6e7f".into()));
    let odd = tc.draw(gs::sampled_from(vec![
        FieldValue::Integer(1),
        FieldValue::Number(1.5),
        FieldValue::Boolean(true),
        FieldValue::Strings(vec!["GBCFB1700586".into()]),
        FieldValue::String("Artist 0".into()),
    ]));
    let about_isrc = !matches!(odd, FieldValue::String(_)) && tc.draw(gs::booleans());
    match about_isrc {
        true => values.insert(Role::Isrc, odd),
        false => values.insert(Role::Credits, odd),
    };
    assert!(MusicBrainzIds::stale(&values, &e), "{values:?}");
    let read = MusicBrainzIds::from_roles(&values, &e);
    assert_eq!(read.recording.is_some(), !about_isrc, "{values:?}");
    assert!(read.artists.is_empty());
}

/// A set found to edit is the set found to read, by any query, and a book that isn't one doesn't
/// load.
#[hegel::test(test_cases = 100)]
fn prop_a_set_found_to_edit_is_the_one_found_to_read(tc: TestCase) {
    let mut book = SetBook {
        sets: vec![
            set("3m2abcdefgh22", "2026-10-03", Some("Friday")),
            set("3m2abzzzzzz22", "2026-09-12", Some("Warm-up")),
            set("3m4qqqqqqqq22", "2026-09-12", None),
        ],
        ..Default::default()
    };
    let query =
        tc.draw(gs::sampled_from(vec!["last", "3m2abc", "WARM-UP", "2026-10-03", "2026-09-12", "3m2", "nope", " "]));
    let found = book.find(query).map(|s| s.id.clone()).map_err(|e| e.to_string());
    let editing = book.find_mut(query).map(|s| s.id.clone()).map_err(|e| e.to_string());
    assert_eq!(editing, found, "{query:?}");

    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
    assert!(SetBook::load(&vault).unwrap().sets.is_empty());
    book.save(&vault).unwrap();
    assert_eq!(SetBook::load(&vault).unwrap().sets.len(), 3);
    let garbage = tc.draw(gs::sampled_from(vec!["", "not json", "{\"sets\": 3}"]));
    std::fs::write(vault.root().join(SETS_FILE), garbage).unwrap();
    assert!(SetBook::load(&vault).is_err(), "{garbage:?}");
}

/// Sessions of drawn lists, some of them sharing a name: a session is found by its whole id and
/// by its name when only it has that name; a name more than one has is refused, naming each of
/// them by its short id, its name and where it was recorded.
#[hegel::test(test_cases = 100)]
fn prop_a_session_shared_by_name_is_refused_naming_each(tc: TestCase) {
    let names = ["HISTORY 001", "HISTORY 002", "Friday"];
    let drawn = tc.draw(gs::vecs(gs::sampled_from(&names[..])).min_size(1).max_size(5));
    let sessions: Vec<Session> = drawn
        .iter()
        .enumerate()
        .map(|(i, name)| Session {
            id: format!("{:x}{i:011}", 10 + i),
            name: name.to_string(),
            path: name.to_string(),
            source: "device_library".into(),
            drives: vec![format!("Drive{i}")],
            first_seen_on: None,
            window: Window::default(),
            tracks: Vec::new(),
            missing: 0,
            sets: Vec::new(),
            dismissed: false,
        })
        .collect();
    for s in &sessions {
        assert_eq!(session::find(&sessions, &s.id).unwrap().id, s.id);
    }
    let q = tc.draw(gs::sampled_from(&names[..]));
    let same: Vec<&Session> = sessions.iter().filter(|s| s.name == q).collect();
    match (session::find(&sessions, q), &same[..]) {
        (Err(e), []) => assert_eq!(e.code(), "not_found"),
        (Ok(found), [one]) => assert_eq!(found.id, one.id),
        (Err(e), many) if many.len() > 1 => {
            let said = e.to_string();
            assert!(said.contains("could be any of"), "{said}");
            for s in many {
                let described = format!("{} {} ({}, ", s.short_id(), s.name, s.drives[0]);
                assert!(said.contains(&described), "{described:?}: {said}");
            }
        }
        (got, same) => panic!("{q}: {got:?} for {} sessions so named", same.len()),
    }
}

fn link(uri: &str, from: Option<&str>) -> SetLink {
    SetLink { uri: uri.into(), name: from.map(|f| f.to_uppercase()), from: from.map(String::from) }
}

/// Publishing to a second destination keeps the first one's link; publishing there again
/// replaces its own, after the ones the DJ added, and a link given twice is kept once.
#[test]
fn each_destination_keeps_one_link_beside_the_ones_added() {
    let mut s = set("3m2abcdefgh22", "2026-10-03", Some("Friday"));
    s.links = vec![link("https://radio.example/friday", None)];
    s.keep_link(link("https://mixcloud.com/dj/friday/", Some("mixcloud:mix"))).unwrap();
    s.keep_link(link("https://youtube.com/watch?v=1", Some("youtube:video"))).unwrap();
    s.keep_link(link("https://mixcloud.com/dj/friday-2/", Some("mixcloud:mix"))).unwrap();
    let uris: Vec<&str> = s.links.iter().map(|l| l.uri.as_str()).collect();
    assert_eq!(
        uris,
        ["https://radio.example/friday", "https://mixcloud.com/dj/friday-2/", "https://youtube.com/watch?v=1"]
    );
    // A destination's link at an address the DJ added takes its place.
    s.keep_link(link("https://radio.example/friday", Some("archive:item"))).unwrap();
    assert_eq!(s.links[0], link("https://radio.example/friday", Some("archive:item")));
    assert_eq!(s.links.len(), 3);
    #[cfg(feature = "account")]
    {
        let record = crate::publish::set_record(&s, &Default::default(), None, loclib_model::timestamp::now());
        assert_eq!(record["links"].as_array().unwrap().len(), 3, "{record}");
    }
}

/// An 11th link is refused, before anything's published and as it's kept, and changes nothing.
#[test]
fn a_set_keeps_at_most_ten_links() {
    let mut s = set("3m2abcdefgh22", "2026-10-03", Some("Friday"));
    s.links = (0..LINK_LIMIT).map(|i| link(&format!("https://added.example/{i}"), None)).collect();
    let before = s.links.clone();
    assert!(s.has_room_for("mixcloud:mix").is_err());
    let e = s.keep_link(link("https://mixcloud.com/dj/friday/", Some("mixcloud:mix"))).unwrap_err();
    assert_eq!(
        e.to_string(),
        "the set has 10 links, as many as it can publish: take one off first (`sets edit --link`)"
    );
    assert_eq!(s.links, before);
    // Its own link replaced, or one at an address it has, still fits.
    s.links[9] = link("https://mixcloud.com/dj/friday/", Some("mixcloud:mix"));
    s.has_room_for("mixcloud:mix").unwrap();
    s.keep_link(link("https://mixcloud.com/dj/friday-2/", Some("mixcloud:mix"))).unwrap();
    s.keep_link(link("https://added.example/0", Some("archive:item"))).unwrap();
    assert_eq!(s.links.len(), LINK_LIMIT);
}
