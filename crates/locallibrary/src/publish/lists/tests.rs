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
fn a_shared_playlist_fits_its_lexicon() {
    let tracks = [track(1, "Bicep", "Glue", "/Contents/glue.mp3")];
    let record = playlist_record(" Warm-up ", &tracks, &ProfilePrefs::default(), now()).unwrap();
    lexicon::validate(lexicon::PLAYLIST, &record).unwrap();
    assert_eq!((&record["name"], record["tracks"].as_array().unwrap().len()), (&json!("Warm-up"), 1));
}

/// A shared playlist keeps one key per path, the same each time it's shared, and the key is
/// random: nobody can check a guessed path against it.
#[test]
fn a_shared_playlist_keeps_a_random_key_for_its_path() {
    let dir = tempfile::tempdir().unwrap();
    let key = playlist_key(dir.path(), "Sets/Warm-up").unwrap();
    assert_eq!(playlist_key(dir.path(), "Sets/Warm-up").unwrap(), key);
    assert_ne!(playlist_key(dir.path(), "Old/Warm-up").unwrap(), key);
    assert_eq!(key.len(), 16);
    let elsewhere = tempfile::tempdir().unwrap();
    assert_ne!(playlist_key(elsewhere.path(), "Sets/Warm-up").unwrap(), key, "a key worked out from the path");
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
