use hegel::generators as gs;
use serde_json::json;

use super::*;

/// One field's value: a number, a list, or (one level down) an object.
#[hegel::test_helper]
fn field(tc: &hegel::TestCase) -> Option<Value> {
    match tc.draw(gs::integers::<u8>().max_value(3)) {
        0 => None,
        1 => Some(json!([tc.draw(gs::integers::<u8>().max_value(2))])),
        2 => {
            let inner: Map<String, Value> = ["x", "y"]
                .into_iter()
                .filter(|_| tc.draw(gs::booleans()))
                .map(|k| (k.to_string(), json!(tc.draw(gs::integers::<u8>().max_value(2)))))
                .collect();
            Some(Value::Object(inner))
        }
        _ => Some(json!(tc.draw(gs::integers::<u8>().max_value(2)))),
    }
}

/// A small record of up to three fields, or none.
#[hegel::test_helper]
fn record(tc: &hegel::TestCase) -> Option<Value> {
    if tc.draw(gs::integers::<u8>().max_value(4)) == 0 {
        return None;
    }
    let fields = ["a", "b", "c"].into_iter().filter_map(|k| field(tc).map(|v| (k.to_string(), v)));
    Some(Value::Object(fields.collect()))
}

/// `base` with some of its fields changed, added or removed, so two such copies often share most
/// fields and differ in a few (sometimes the same one); sometimes a record of its own.
#[hegel::test_helper]
fn changed(tc: &hegel::TestCase, base: &Option<Value>) -> Option<Value> {
    let Some(Value::Object(b)) = base.as_ref().filter(|_| tc.draw(gs::integers::<u8>().max_value(5)) > 0) else {
        return record(tc);
    };
    let mut out = Map::new();
    for k in ["a", "b", "c"] {
        let value = if tc.draw(gs::booleans()) { b.get(k).cloned() } else { field(tc) };
        if let Some(v) = value {
            out.insert(k.to_string(), v);
        }
    }
    Some(Value::Object(out))
}

/// When only one side changed, the merge is that side, whatever the change was.
#[hegel::test(test_cases = 300)]
fn prop_the_side_that_changed_wins(tc: hegel::TestCase) {
    let base = record(&tc);
    let other = changed(&tc, &base);
    assert_eq!(merge(base.as_ref(), other.as_ref(), base.as_ref()), Merged::Agreed(other.clone()));
    assert_eq!(merge(base.as_ref(), base.as_ref(), other.as_ref()), Merged::Agreed(other));
}

/// Which side is this computer's doesn't change what they come to, nor which fields conflict.
#[hegel::test(test_cases = 300)]
fn prop_both_sides_count_the_same(tc: hegel::TestCase) {
    let base = record(&tc);
    let (ours, theirs) = (changed(&tc, &base), changed(&tc, &base));
    let mut one = merge(base.as_ref(), ours.as_ref(), theirs.as_ref());
    let mut other = merge(base.as_ref(), theirs.as_ref(), ours.as_ref());
    for m in [&mut one, &mut other] {
        if let Merged::Conflict(paths) = m {
            paths.sort();
        }
    }
    assert_eq!(one, other);
}

/// Every field of an agreed merge is one side's: nothing is made up, and a field neither side
/// changed keeps its value.
#[hegel::test(test_cases = 300)]
fn prop_an_agreed_merge_holds_only_what_a_side_has(tc: hegel::TestCase) {
    let base = record(&tc);
    let (ours, theirs) = (changed(&tc, &base), changed(&tc, &base));
    let Merged::Agreed(merged) = merge(base.as_ref(), ours.as_ref(), theirs.as_ref()) else { return };
    let field = |r: &Option<Value>, k: &str| r.as_ref().and_then(|v| v.get(k)).cloned();
    for k in ["a", "b", "c"] {
        let m = field(&merged, k);
        let (b, o, t) = (field(&base, k), field(&ours, k), field(&theirs, k));
        if o == t {
            assert_eq!(m, o, "{k}");
        }
        if m.as_ref().is_some_and(|m| !m.is_object()) {
            assert!(m == o || m == t, "{k}: {m:?} is neither side's");
        }
        if o == b && t == b && merged.is_some() {
            assert_eq!(m, b, "{k}: untouched");
        }
    }
}

/// A beat in a track, as a map's key: a number with a fraction, which a path to an error can't
/// name (serde_path_to_error keeps only keys read as text or whole numbers).
#[derive(Debug, PartialEq, Eq, Hash, serde::Deserialize)]
#[serde(from = "f64")]
struct Beat(u64);

impl From<f64> for Beat {
    fn from(beat: f64) -> Self {
        Beat(beat.to_bits())
    }
}

#[derive(Debug, PartialEq, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Cue {
    x: u8,
}

/// A record of cues: in a list, by name and by beat.
#[derive(Debug, PartialEq, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Cues {
    #[serde(default)]
    list: Vec<Cue>,
    #[serde(default)]
    by_name: indexmap::IndexMap<String, Cue>,
    #[serde(default)]
    by_beat: indexmap::IndexMap<Beat, Cue>,
}

/// A record a newer version wrote, with a field this version has no name for in any of its
/// objects, reads as the record without it wherever the path to the field names each step: the
/// record itself, an item of a list, a value by name. Under a key the path can't name (a beat),
/// the field can't be found to leave out, so the record is refused, naming the field.
#[hegel::test(test_cases = 200)]
fn prop_what_a_newer_version_added_is_read_past_only_where_its_path_finds_it(tc: hegel::TestCase) {
    let cue = |x: u8| json!({ "x": x });
    let list: Vec<u8> = tc.draw(gs::vecs(gs::integers::<u8>().max_value(2)).max_size(2));
    let names: Vec<&str> = tc.draw(gs::subsequences(vec!["drop", "break"]));
    let beats: Vec<&str> = tc.draw(gs::subsequences(vec!["1.5", "32.25"]));
    let known = json!({
        "list": list.iter().map(|&x| cue(x)).collect::<Vec<_>>(),
        "by_name": names.iter().map(|&n| (n.to_string(), cue(1))).collect::<Map<_, _>>(),
        "by_beat": beats.iter().map(|&b| (b.to_string(), cue(2))).collect::<Map<_, _>>(),
    });
    let mut places = vec![String::new()];
    places.extend((0..list.len()).map(|i| format!("/list/{i}")));
    places.extend(names.iter().map(|n| format!("/by_name/{n}")));
    places.extend(beats.iter().map(|b| format!("/by_beat/{b}")));
    let added: Vec<String> = tc.draw(gs::subsequences(places));
    let mut newer = known.clone();
    for at in &added {
        newer.pointer_mut(at).unwrap()["mood"] = json!({ "late": true });
    }
    let under_a_beat = added.iter().any(|at| at.starts_with("/by_beat/"));
    let cues: Cues = read(&known).unwrap();
    assert_eq!((cues.list.len(), cues.by_name.len(), cues.by_beat.len()), (list.len(), names.len(), beats.len()));
    match read::<Cues>(&newer) {
        Ok(got) => {
            assert!(!under_a_beat, "{added:?}");
            assert_eq!(got, cues, "{added:?}");
        }
        Err(e) => {
            assert!(under_a_beat, "{added:?}: {e}");
            assert!(e.to_string().starts_with("unknown field `mood`"), "{e}");
        }
    }
}

#[test]
fn changes_to_different_fields_both_stay() {
    let base = json!({ "quantize": "on", "plugins": { "sound": { "bpm": 1 }, "ab": { "x": 1 } } });
    let ours = json!({ "quantize": "off", "plugins": { "sound": { "bpm": 2 }, "ab": { "x": 1 } } });
    let theirs = json!({ "quantize": "on", "plugins": { "sound": { "bpm": 1 }, "ab": { "x": 1, "y": 2 } }, "new": 1 });
    let want = json!({ "quantize": "off", "plugins": { "sound": { "bpm": 2 }, "ab": { "x": 1, "y": 2 } }, "new": 1 });
    assert_eq!(merge(Some(&base), Some(&ours), Some(&theirs)), Merged::Agreed(Some(want)));
}

#[test]
fn the_same_field_changed_two_ways_is_a_conflict_named_by_its_path() {
    let base = json!({ "a": { "b": 1, "c": 1 }, "list": [1] });
    let ours = json!({ "a": { "b": 2, "c": 1 }, "list": [1, 2] });
    let theirs = json!({ "a": { "b": 3, "c": 2 }, "list": [2, 1] });
    assert_eq!(merge(Some(&base), Some(&ours), Some(&theirs)), Merged::Conflict(vec!["a.b".into(), "list".into()]));
    // Deleted on one side and changed on the other: the whole record.
    assert_eq!(merge(Some(&base), None, Some(&theirs)), Merged::Conflict(vec![String::new()]));
    // Made on both sides apart: merged as if it had been empty, so only what both made differs.
    let expected = vec!["a.b".into(), "a.c".into(), "list".into()];
    assert_eq!(merge(None, Some(&ours), Some(&theirs)), Merged::Conflict(expected));
    let (here, there) = (json!({ "a": 1, "b": 2 }), json!({ "b": 2, "c": 3 }));
    assert_eq!(merge(None, Some(&here), Some(&there)), Merged::Agreed(Some(json!({ "a": 1, "b": 2, "c": 3 }))));
    assert_eq!(merge(None, Some(&json!(1)), Some(&json!(2))), Merged::Conflict(vec![String::new()]));
    // Deleted on both.
    assert_eq!(merge(Some(&base), None, None), Merged::Agreed(None));
}

#[test]
fn a_field_one_side_removed_goes() {
    let base = json!({ "a": 1, "b": 1 });
    let ours = json!({ "a": 1 });
    let theirs = json!({ "a": 2, "b": 1 });
    assert_eq!(merge(Some(&base), Some(&ours), Some(&theirs)), Merged::Agreed(Some(json!({ "a": 2 }))));
}

#[test]
fn what_only_a_newer_version_knows_is_put_back() {
    // `new` and each item's `mood` are a newer version's; this one keeps the rest.
    let base = json!({ "a": 1, "b": 1, "new": 1, "list": [{ "x": 1, "mood": "up" }, { "x": 2, "mood": "down" }] });
    let known = json!({ "a": 1, "b": 1, "list": [{ "x": 1 }, { "x": 2 }] });
    assert_eq!(restore(&known, &base, &known), base, "unchanged here: the copy both had");

    // Changed and removed here: those stay, and so does what this version doesn't know.
    let ours = json!({ "a": 2, "list": [{ "x": 2 }, { "x": 3 }, { "x": 1 }] });
    let want = json!({ "a": 2, "new": 1, "list": [{ "x": 2, "mood": "down" }, { "x": 3 }, { "x": 1, "mood": "up" }] });
    assert_eq!(restore(&ours, &base, &known), want);

    // Something that isn't an object or a list of the same items is ours.
    assert_eq!(restore(&json!(2), &json!({ "x": 1 }), &json!(1)), json!(2));
    let (base, known) = (json!([{ "x": 1, "y": 1 }]), json!([]));
    assert_eq!(restore(&json!([{ "x": 1 }]), &base, &known), json!([{ "x": 1 }]));
}
