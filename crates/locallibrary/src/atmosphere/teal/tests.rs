use hegel::TestCase;
use hegel::generators as gs;
use serde_json::json;

use super::*;

fn started() -> DateTime<Utc> {
    "2026-10-03T22:15:00.123456Z".parse().unwrap()
}

#[test]
fn a_listen_counts_past_teals_threshold() {
    assert!(counts(90, 90) && !counts(90, 89), "under two minutes, all of it");
    assert!(counts(300, 150) && !counts(300, 149), "else half");
    assert!(counts(600, 240) && !counts(600, 239), "at most four minutes");
    assert!(!counts(0, 1000), "a track of no length never counts");
}

#[test]
fn a_play_is_shaped_as_teals_and_keyed_by_when_it_started() {
    let mut e = SetEntry::added("Bicep feat. Clara La San - Glue");
    (e.mix_name, e.album, e.isrc, e.duration_secs) =
        ("Extended Mix".into(), "Isles".into(), "GB-AHT-17-00123".into(), 300);
    e.musicbrainz.recording = Some(uuid::Uuid::from_u128(1));
    let record = play_record(&e, started()).unwrap();
    assert_eq!(
        record,
        json!({
            "$type": PLAY,
            "trackName": "Glue",
            "artists": [{ "artistName": "Bicep" }, { "artistName": "Clara La San" }],
            "trackDiscriminant": "Extended Mix",
            "releaseName": "Isles",
            "isrc": "GBAHT1700123",
            "recordingMbId": "mbid:00000000-0000-0000-0000-000000000001",
            "duration": 300,
            "playedTime": "2026-10-03T22:15:00.123Z",
            "submissionClientAgent": format!("locallibrary/{}", env!("CARGO_PKG_VERSION")),
        })
    );
    assert_eq!(play_key(started()), play_key(started()), "the same listen, the same key");
    assert_ne!(play_key(started()), play_key(started() + chrono::Duration::microseconds(1)));
    assert_eq!(play_key(started()).len(), 13);
}

/// `text` (`Artist - Title`) as a track with an ISRC, which a play needs.
fn identified(text: &str) -> SetEntry {
    SetEntry { isrc: "GBAHT1700123".into(), ..SetEntry::added(text) }
}

#[test]
fn an_unidentified_or_too_long_track_is_never_played() {
    assert_eq!(play_record(&SetEntry::added("Bicep - Glue"), started()), None, "no ISRC or recording ID");
    let isrc = |s: &str| SetEntry { isrc: s.into(), ..SetEntry::added("Bicep - Glue") };
    assert_eq!(play_record(&isrc("GB-AHT-17"), started()), None, "an ISRC that isn't one");
    let mut by_id = SetEntry::added("Bicep - Glue");
    by_id.musicbrainz.recording = Some(uuid::Uuid::from_u128(1));
    assert!(play_record(&by_id, started()).is_some(), "a recording ID identifies it");
    assert_eq!(play_record(&identified("ID"), started()), None, "no artist");
    assert_eq!(play_record(&identified("Bicep - "), started()), None, "no title");
    let long = identified(&format!("Bicep - {}", "a".repeat(257)));
    assert_eq!(play_record(&long, started()), None, "a cut title is another track");
    let long_artist = identified(&format!("Bicep, {} - Glue", "a".repeat(257)));
    assert_eq!(play_record(&long_artist, started()), None, "nor is a cut artist's name");
    let mut e = identified("Bicep - Glue");
    e.album = "a".repeat(257);
    assert!(play_record(&e, started()).unwrap().get("releaseName").is_none(), "an optional field too long is left out");
}

/// Every play fits teal's limits: a title and artists of at most 256 bytes, never cut, and a
/// discriminant of at most 128.
#[hegel::test(test_cases = 200)]
fn prop_a_play_never_cuts_a_name(tc: TestCase) {
    let name = || gs::text().alphabet("aé ").max_size(300);
    let (artist, title, mix) = (tc.draw(name()), tc.draw(name()), tc.draw(name()));
    let mut e = identified("");
    (e.artist, e.title, e.mix_name) = (artist.clone(), title.clone(), mix.clone());
    let Some(r) = play_record(&e, started()) else {
        let title_fits = !title.trim().is_empty() && title.trim().len() <= 256;
        let artists = artist_credits(&artist);
        assert!(!title_fits || artists.is_empty() || artists.iter().any(|a| a.len() > 256));
        return;
    };
    assert_eq!(r["trackName"], title.trim());
    assert!(r["artists"].as_array().unwrap().iter().all(|a| a["artistName"].as_str().unwrap().len() <= 256));
    match r.get("trackDiscriminant") {
        Some(d) => assert_eq!(d, mix.trim()),
        None => assert!(mix.trim().is_empty() || mix.trim().len() > 128),
    }
}
