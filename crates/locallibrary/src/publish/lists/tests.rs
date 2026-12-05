use hegel::TestCase;
use hegel::generators as gs;
use serde_json::json;

use super::*;
use loclib_model::test_util::track;

fn now() -> DateTime<Utc> {
    "2026-10-05T12:00:00Z".parse().unwrap()
}

#[test]
fn picks_fit_their_lexicon_and_name_only_what_the_profile_allows() {
    let mut glue = track(1, "Bicep", "Glue", "/Contents/glue.mp3");
    glue.mix_name = "Original Mix".into();
    let tracks = [glue, track(2, "Rihanna feat. Drake", "Work", "/Contents/work.mp3")];
    let prefs = ProfilePrefs { hidden_artists: vec!["Drake".into()], ..Default::default() };
    let record = picks_record(&tracks, &prefs, now()).unwrap();
    lexicon::validate(lexicon::PICKS, &record).unwrap();
    assert_eq!(
        record["tracks"],
        json!([
            {
                "trackName": "Glue",
                "trackKey": "name:bicep\nglue\noriginal mix",
                "trackDiscriminant": "Original Mix",
                "duration": 300,
                "artist": "Bicep",
                "bpmCentis": 12800,
            },
            { "unidentified": true },
        ])
    );
    assert_eq!(record["updatedAt"], "2026-10-05T12:00:00.000Z");
}

#[test]
fn a_shared_playlist_fits_its_lexicon_under_a_key_from_its_path() {
    let tracks = [track(1, "Bicep", "Glue", "/Contents/glue.mp3")];
    let record = playlist_record(" Warm-up ", &tracks, &ProfilePrefs::default(), now()).unwrap();
    lexicon::validate(lexicon::PLAYLIST, &record).unwrap();
    assert_eq!((&record["name"], record["tracks"].as_array().unwrap().len()), (&json!("Warm-up"), 1));
    assert_eq!(playlist_key("Sets/Warm-up"), playlist_key("Sets/Warm-up"));
    assert_ne!(playlist_key("Sets/Warm-up"), playlist_key("Old/Warm-up"));
    assert_eq!(playlist_key("Sets/Warm-up").len(), 16);
}

/// A list longer than its record holds is refused, never cut short; one that fits always fits
/// its Lexicon.
#[hegel::test(test_cases = 50)]
fn prop_a_list_fits_its_record_or_is_refused(tc: TestCase) {
    let n = tc.draw(gs::integers::<usize>().max_value(PICKS_LIMIT + 2));
    let tracks: Vec<Track> =
        (0..n).map(|i| track(i as u32 + 1, "Artist", &format!("Title {i}"), "/Contents/t.mp3")).collect();
    match picks_record(&tracks, &ProfilePrefs::default(), now()) {
        Ok(record) => {
            assert!(n <= PICKS_LIMIT);
            lexicon::validate(lexicon::PICKS, &record).unwrap();
            assert_eq!(record["tracks"].as_array().unwrap().len(), n);
        }
        Err(e) => assert!(n > PICKS_LIMIT, "{e}"),
    }
}
