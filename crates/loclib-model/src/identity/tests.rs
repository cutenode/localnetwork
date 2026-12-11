use hegel::TestCase;
use hegel::generators as gs;
use serde::Deserialize;

use super::*;

/// One of the cases the website's copy is tested against too.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Case {
    why: String,
    recording_mb_id: Option<String>,
    isrc: Option<String>,
    artists: Vec<String>,
    title: String,
    discriminant: Option<String>,
    key: Option<String>,
}

#[test]
fn the_shared_cases_key_as_written() {
    let cases: Vec<Case> = serde_json::from_str(include_str!("cases.json")).unwrap();
    for c in cases {
        let artists: Vec<&str> = c.artists.iter().map(String::as_str).collect();
        let key =
            track_key(c.recording_mb_id.as_deref(), c.isrc.as_deref(), &artists, &c.title, c.discriminant.as_deref());
        assert_eq!(key, c.key, "{}", c.why);
    }
}

#[test]
fn a_musicbrainz_id_is_read_bare_or_prefixed() {
    let id = "8f3471b5-7e6a-48da-86a9-c1c07a0f47ae";
    assert_eq!(bare_mbid(id).as_deref(), Some(id));
    assert_eq!(bare_mbid(&format!("MBID:{}", id.to_uppercase())).as_deref(), Some(id));
    assert_eq!(bare_mbid("8f3471b57e6a48da86a9c1c07a0f47ae"), None);
    assert_eq!(bare_mbid("mbid:8f3471b5-7e6a-48da-86a9-c1c07a0f47ag"), None);
}

/// Letters, digits, punctuation and spaces, for names.
const NAME: &str = "abcdeoruyAEOU019 .,!'-";

/// `s` as someone else might have tagged it: some letters in capitals or with an accent on
/// them, punctuation dropped or added, and spaces doubled or added round it.
fn retagged(tc: &TestCase, s: &str) -> String {
    let mut out = String::new();
    if tc.draw(gs::booleans()) {
        out.push_str("  ");
    }
    for c in s.chars() {
        let c = if tc.draw(gs::booleans()) { c.to_ascii_uppercase() } else { c };
        match c {
            ' ' => out.push_str(if tc.draw(gs::booleans()) { " \t " } else { " " }),
            '.' | ',' | '!' | '\'' | '-' if tc.draw(gs::booleans()) => {}
            _ => out.push(c),
        }
        if c.is_ascii_alphabetic() && tc.draw(gs::booleans()) {
            out.push(tc.draw(gs::sampled_from(vec!['\u{301}', '\u{308}', '\u{300}', '\u{30a}'])));
        }
        if tc.draw(gs::weighted_booleans(0.1)) {
            out.push('?');
        }
    }
    out
}

/// Accents, case, punctuation and spacing never change a key, and neither does the order of the
/// artists.
#[hegel::test(test_cases = 300)]
fn prop_a_track_retagged_keeps_its_key(tc: TestCase) {
    let name = || gs::text().alphabet(NAME).max_size(12);
    let artists: Vec<String> = tc.draw(gs::vecs(name()).max_size(3));
    let (title, discriminant) = (tc.draw(name()), tc.draw(gs::optional(name())));
    let key = |artists: &[String], title: &str, discriminant: Option<&str>| {
        let artists: Vec<&str> = artists.iter().map(String::as_str).collect();
        track_key(None, None, &artists, title, discriminant)
    };
    let mut again: Vec<String> = artists.iter().map(|a| retagged(&tc, a)).collect();
    again.reverse();
    let retagged_discriminant = discriminant.as_deref().map(|d| retagged(&tc, d));
    assert_eq!(
        key(&again, &retagged(&tc, &title), retagged_discriminant.as_deref()),
        key(&artists, &title, discriminant.as_deref())
    );
}

/// A recording ID beats an ISRC, which beats the names; a name key is only ever made of
/// normalized names.
#[hegel::test(test_cases = 300)]
fn prop_an_id_beats_an_isrc_beats_the_names(tc: TestCase) {
    let name = || gs::text().alphabet(NAME).max_size(12);
    let hex = || gs::text().alphabet("0123456789abcdefABCDEF");
    let groups: Vec<String> = [8, 4, 4, 4, 12].iter().map(|&n| tc.draw(hex().min_size(n).max_size(n))).collect();
    let id = tc.draw(gs::optional(gs::just(groups.join("-"))));
    let isrc = tc.draw(gs::optional(gs::text().alphabet("A9z").min_size(12).max_size(12)));
    let artists: Vec<String> = tc.draw(gs::vecs(name()).max_size(3));
    let title = tc.draw(name());
    let artist_refs: Vec<&str> = artists.iter().map(String::as_str).collect();
    let key = track_key(id.as_deref(), isrc.as_deref(), &artist_refs, &title, None);
    match (&id, &isrc) {
        (Some(id), _) => assert_eq!(key, Some(format!("mbid:{}", id.to_ascii_lowercase()))),
        (None, Some(isrc)) => assert_eq!(key, Some(format!("isrc:{}", isrc.to_ascii_uppercase()))),
        (None, None) => {
            let named = !normalize_name(&title).is_empty() && artists.iter().any(|a| !normalize_name(a).is_empty());
            assert_eq!(key.is_some(), named);
            let key = key.unwrap_or_default();
            assert!(key.is_empty() || key.starts_with("name:"), "{key:?}");
            assert!(key.lines().count() <= 3);
        }
    }
}
