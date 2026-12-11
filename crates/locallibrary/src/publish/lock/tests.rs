use hegel::TestCase;
use hegel::generators as gs;
use serde_json::{Value, json};

use super::*;
use crate::atmosphere::lexicon::{self, LOCK};

fn record() -> Value {
    json!({
        "$type": LOCK,
        "label": "Friday at Tresor",
        "lockVersion": 1,
        "stateFingerprint": format!("blake3:{}", "a1".repeat(32)),
        "contentRoot": format!("blake3:{}", "0f".repeat(32)),
        "trackCount": 1200,
        "byteCount": 48_000_000_000_u64,
        "createdAt": "2026-11-24T21:00:00.000Z",
    })
}

#[test]
fn a_lock_fits_its_lexicon() {
    lexicon::validate(LOCK, &record()).unwrap();
}

/// Paths, playlist names or anything else the Lexicon doesn't name never go out with a lock, and
/// what it does name has to be the shape it says.
#[test]
fn a_lock_with_a_path_or_a_bad_field_is_refused() {
    let with = |field: &str, value: Value| {
        let mut r = record();
        r[field] = value;
        lexicon::validate(LOCK, &r).unwrap_err().to_string()
    };
    assert!(with("path", "/Contents/Bicep/Glue.mp3".into()).contains("path"), "a path");
    assert!(with("playlists", json!(["Friday"])).contains("playlists"), "playlist names");
    with("lockVersion", 0.into());
    with("stateFingerprint", "blake3:abc".into());
    with("contentRoot", format!("blake3:{}", "0f".repeat(33)).into());
    with("trackCount", (-1).into());
    let mut r = record();
    r.as_object_mut().unwrap().remove("contentRoot");
    assert!(lexicon::validate(LOCK, &r).is_err(), "the content root is required");
}

#[test]
fn a_label_keys_as_its_letters_and_digits_with_dashes_between() {
    for (label, want) in [
        ("Friday", "friday"),
        ("Friday at Tresor", "friday-at-tresor"),
        ("Friday   at\tTresor", "friday-at-tresor"),
        ("Friday, 2026-11-20 (Tresor)!", "friday-2026-11-20-tresor"),
        ("  --Friday--  ", "friday"),
        ("...Friday?", "friday"),
        ("Café Ölü", "caf-l"),
        ("Röyksopp b2b 坂本", "r-yksopp-b2b"),
        ("SET_01.v2", "set-01-v2"),
    ] {
        assert_eq!(key(label).unwrap(), want, "{label:?}");
    }
    for label in ["", "   ", "--", "坂本龍一", "Ёлка"] {
        assert_eq!(key(label).unwrap_err().code(), "invalid", "{label:?}");
    }
}

/// Whatever the label, a key is only `a` to `z`, `0` to `9` and single dashes between them, so
/// every repository takes it, and it's the label's letters and digits in order.
#[hegel::test(test_cases = 300)]
fn prop_a_lock_key_is_always_a_record_key(tc: TestCase) {
    let label: String = tc.draw(gs::text().alphabet("aZ9 -_.!é坂\t").max_size(40));
    let kept: String = label.chars().filter(char::is_ascii_alphanumeric).map(|c| c.to_ascii_lowercase()).collect();
    let Ok(k) = key(&label) else {
        assert!(kept.is_empty(), "{label:?}");
        return;
    };
    assert!(k.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'), "{k:?}");
    assert!(!k.starts_with('-') && !k.ends_with('-') && !k.contains("--"), "{k:?}");
    assert_eq!(k.replace('-', ""), kept, "{label:?}");
}

/// Two labels that key alike can't both be published: the second would replace the first. The
/// same label again is publishing that lock again.
#[test]
fn two_labels_with_the_same_key_are_refused() {
    let published = ["Friday at Tresor", "Saturday"];
    let e = refuse_same_key("friday at tresor!", published).unwrap_err();
    assert_eq!(e.code(), "invalid");
    assert!(e.to_string().contains("\"Friday at Tresor\" is published under the key friday-at-tresor"), "{e}");
    assert_eq!(refuse_same_key("Friday at Tresor", published).unwrap(), "friday-at-tresor");
    assert_eq!(refuse_same_key("Sunday", published).unwrap(), "sunday");
    assert_eq!(refuse_same_key("Sunday", ["坂本"]).unwrap(), "sunday", "a label with no key clashes with none");
}
