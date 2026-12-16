//! Hegel properties for writing tracks' key and tempo to the collection (`collection_write::values`), and
//! for edits that wait while rekordbox runs.

use rustc_hash::FxHashMap;

use hegel::generators as gs;
use serde_json::Value as Json;

use super::*;

/// Keys in a few notations, and the `djmdKey` row each is written as in [`with_c_minor`]: none for
/// a key the collection has no row for, or that isn't a key.
const KEYS: [(&str, Option<&str>); 6] =
    [("8A", Some("1")), ("1m", Some("1")), ("Cm", Some("2")), ("5A", Some("2")), ("3B", None), ("H#", None)];

/// [`writable`] with a second key, C minor, beside the A minor its first track has.
fn with_c_minor() -> Fixture {
    let f = writable();
    f.exec("INSERT INTO djmdKey (ID, ScaleName, Seq) VALUES ('2', 'Cm', 2);");
    f
}

/// Each track's tempo (hundredths) and `KeyID` as the collection holds them now, by id. A track it
/// doesn't have isn't there.
fn values(lib: &Lib) -> FxHashMap<String, (Json, Json)> {
    let ids = [TRACK.to_string(), OTHER.to_string()];
    let ids: Vec<&str> = ids.iter().map(String::as_str).collect();
    let now = mw::track_values_at(&lib.db, DEFAULT_KEY, &ids, &["BPM", "KeyID"]).unwrap();
    now.into_iter().map(|t| (t.track_id, (t.values[0].1.clone(), t.values[1].1.clone()))).collect()
}

/// What happens to a planned track before the write.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Since {
    Nothing,
    /// rekordbox changes its tempo.
    Changed,
    /// rekordbox removes it.
    Removed,
}

/// Any keys and tempos written to two tracks, a third the collection lacks, rekordbox changing or
/// removing a track after the plan, rekordbox open, and the write cut short before or after the
/// swap: each track gets exactly what it was planned with, in the collection's own key row, or is
/// left as it is saying why. Undo puts back each track the write changed and nothing changed
/// since, and says which it left. A run is a few encrypted writes, so there are few.
#[hegel::test(test_cases = 12)]
fn prop_keys_and_tempos_land_as_planned_or_say_why_and_undo_puts_them_back(tc: hegel::TestCase) {
    CUT.set(None);
    let lib = Lib::new(&with_c_minor());
    let mut want = values(&lib);
    let names = [(TRACK, "Daft Punk - One More Time"), (OTHER, "Floorplan - Never Grow Old")];
    let mut tracks = Vec::new();
    let mut drawn = Vec::new();
    for (id, name) in names {
        let key = tc.draw(gs::optional(gs::sampled_from(KEYS.to_vec())));
        let bpm = tc.draw(gs::optional(gs::integers::<i64>().min_value(6000).max_value(20000)));
        let since = tc.draw(gs::sampled_from(vec![Since::Nothing, Since::Changed, Since::Removed]));
        tracks.push(ValuesTrack::new(
            id.to_string(),
            name.into(),
            key.map(|k| k.0.into()),
            bpm.map(|b| b as f64 / 100.0),
        ));
        drawn.push((id.to_string(), name, key, bpm, since));
    }
    let absent = tc.draw(gs::booleans());
    if absent {
        tracks.push(ValuesTrack::new("999".into(), "Nobody - Nothing".into(), None, Some(124.5)));
    }
    let planned = values_plan(&lib.db, DEFAULT_KEY, "write keys and BPMs from Heard".into(), tracks).unwrap();
    assert_eq!(absent, planned.warnings == ["Nobody - Nothing isn't in rekordbox's collection now"], "{planned:?}");
    let asked: Vec<_> = drawn.iter().filter(|d| d.2.is_some() || d.3.is_some()).collect();
    assert_eq!(planned.noop, asked.is_empty(), "{:?}", planned.summary);
    for (_, name, key, bpm, _) in &asked {
        let mut said = Vec::new();
        said.extend(key.map(|k| format!("key {}", k.0)));
        said.extend(bpm.map(|b| format!("{:.2} BPM", b as f64 / 100.0)));
        let line = format!("{name}: {}", said.join(", "));
        assert!(planned.summary.contains(&line), "{line} in {:?}", planned.summary);
    }
    if planned.noop {
        return;
    }

    // rekordbox changes or removes tracks after the plan.
    for (id, _, _, _, since) in &drawn {
        match since {
            Since::Nothing => continue,
            Since::Changed => rekordbox_at(&lib.db, &format!("UPDATE djmdContent SET BPM = 13000 WHERE ID = '{id}'")),
            Since::Removed => rekordbox_at(&lib.db, &format!("DELETE FROM djmdContent WHERE ID = '{id}'")),
        }
        match since {
            Since::Changed => want.get_mut(id).unwrap().0 = Json::from(13000),
            _ => {
                want.remove(id);
            }
        }
    }
    let before = std::fs::read(&lib.db).unwrap();
    assert_eq!(values(&lib), want);

    // While rekordbox runs the write is refused, and nothing changes or waits.
    if tc.draw(gs::weighted_booleans(0.2)) {
        RUNNING.with(|r| r.store(true, Ordering::Relaxed));
        let e = planned.apply(Some(&lib.store), &Ctx::silent()).unwrap_err().to_string();
        RUNNING.with(|r| r.store(false, Ordering::Relaxed));
        assert!(e.contains("rekordbox is open"), "{e}");
        assert_eq!(std::fs::read(&lib.db).unwrap(), before);
        assert!(staged(&lib.store, &lib.db).unwrap().is_empty() && written(&lib.store, &lib.db).unwrap().is_empty());
    }

    // Each track planned and still as planned takes its tempo, and its key where the collection
    // has a row for it; the others are said.
    let unwritten = want.clone();
    let mut said = Vec::new();
    let mut changed = Vec::new();
    for (id, name, key, bpm, since) in &asked {
        match since {
            Since::Changed => said.push(format!("{name}: its key or tempo changed in rekordbox since")),
            Since::Removed => said.push(format!("{name}: it isn't in rekordbox's collection now")),
            Since::Nothing => {
                let now = want.get_mut(id.as_str()).unwrap();
                if let Some(b) = bpm {
                    now.0 = Json::from(*b);
                }
                match key {
                    Some((_, Some(row))) => now.1 = Json::from(*row),
                    Some(("H#", None)) => said.push(format!("{name}: \"H#\" isn't a key")),
                    Some((k, None)) => said.push(format!("{name}: the collection has no key \"{k}\"")),
                    None => {}
                }
                if bpm.is_some() || key.is_some_and(|k| k.1.is_some()) {
                    changed.push(id.clone());
                }
            }
        }
    }
    let cut = tc.draw(gs::sampled_from(vec![None, Some(Cut::BeforeSwap), Some(Cut::AfterSwap)]));
    CUT.set(cut);
    let made = planned.apply(Some(&lib.store), &Ctx::silent());
    CUT.set(None);
    match cut {
        None => {
            let w = made.unwrap();
            assert_eq!((w.written, w.tracks), (usize::from(!changed.is_empty()), changed.len()), "{w:?}");
            assert_eq!(w.warnings.len(), said.len(), "{:?} should be {said:?}", w.warnings);
            for s in &said {
                assert!(w.warnings.iter().any(|h| h.starts_with(s.as_str())), "{s} in {:?}", w.warnings);
            }
            if let Some(b) = &w.backup {
                assert_eq!(std::fs::read(b).unwrap(), before, "the backup is the collection as it was");
            }
        }
        // Cut short, it's finished or dropped by the next look, by what master.db holds.
        Some(c) => {
            assert!(made.is_err());
            recover(&lib.store, &canonical(&lib.db), DEFAULT_KEY).unwrap();
            if c == Cut::BeforeSwap {
                assert_eq!(std::fs::read(&lib.db).unwrap(), before, "cut short before the swap");
                changed.clear();
                want = unwritten;
            }
        }
    }
    assert_eq!(values(&lib), want);
    let done = written(&lib.store, &lib.db).unwrap();
    assert_eq!(done.len(), usize::from(!changed.is_empty()), "{done:?}");
    assert!(!writing_path(&lib.store, &canonical(&lib.db)).exists(), "nothing half done");

    // rekordbox changes a written track since (both columns, as undo compares only those the write
    // wrote): undo leaves it, saying so, and puts the rest back.
    let moved = changed.first().filter(|_| tc.draw(gs::booleans())).cloned();
    if let Some(id) = &moved {
        rekordbox_at(&lib.db, &format!("UPDATE djmdContent SET BPM = 5000, KeyID = NULL WHERE ID = '{id}'"));
    }
    let undo = undo_plan(&lib.store, &lib.db, DEFAULT_KEY).unwrap();
    assert_eq!(undo.noop, changed.is_empty(), "{:?}", undo.summary);
    if undo.noop {
        return;
    }
    assert_eq!(undo.summary, ["put back what write keys and BPMs from Heard replaced, as a new change"]);
    if tc.draw(gs::weighted_booleans(0.2)) {
        RUNNING.with(|r| r.store(true, Ordering::Relaxed));
        let e = undo.apply(Some(&lib.store), &Ctx::silent()).unwrap_err().to_string();
        RUNNING.with(|r| r.store(false, Ordering::Relaxed));
        assert!(e.contains("rekordbox is open"), "{e}");
    }
    let back = undo.apply(Some(&lib.store), &Ctx::silent()).unwrap();
    assert_eq!(back.write.tracks, changed.len() - usize::from(moved.is_some()), "{back:?}");
    let left: Vec<&String> = back.write.warnings.iter().collect();
    match &moved {
        Some(id) => {
            let line = format!("track {id}'s key or tempo changed since the edit was written");
            assert!(left.len() == 1 && left[0].contains(&line), "{left:?}");
        }
        None => assert!(left.is_empty(), "{left:?}"),
    }
    for id in &changed {
        let now = values(&lib)[id].clone();
        match Some(id) == moved.as_ref() {
            true => assert_eq!(now, (Json::from(5000), Json::Null)),
            false => assert_eq!(now, as_it_starts(id), "{id} is back as it was"),
        }
    }
}

/// A track of [`with_c_minor`] as it starts: its tempo and `KeyID`.
fn as_it_starts(id: &str) -> (Json, Json) {
    match id.parse::<u32>().unwrap() {
        TRACK => (Json::from(12280), Json::from("1")),
        _ => (Json::from(12800), Json::Null),
    }
}

/// Any cue edits made while rekordbox runs wait, and a look at the collection counts them and says
/// why, nothing decrypted. Undo drops them newest first, through the store the CLI names, and a
/// drop applied twice is stale; once none waits, the look says nothing and master.db never changed.
#[hegel::test(test_cases = 10)]
fn prop_waiting_edits_are_counted_and_undo_drops_them_newest_first(tc: hegel::TestCase) {
    let lib = Lib::new(&writable());
    let original = std::fs::read(&lib.db).unwrap();
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    let hots = tc.draw(gs::vecs(gs::integers::<u8>().min_value(2).max_value(7)).min_size(1).max_size(4));
    for (n, hot) in hots.iter().enumerate() {
        let w = lib.apply(&[TRACK], CueOp::Set(set_cue(Some(*hot), 3000 + 100 * n as u32))).collection.unwrap();
        assert_eq!((w.written, w.waiting), (0, n + 1), "{w:?}");
    }
    let waiting: Vec<String> = staged(&lib.store, &lib.db).unwrap().iter().map(|s| s.edit.describe()).collect();
    assert_eq!(waiting.len(), hots.len());

    for left in (0..hots.len()).rev() {
        let seen = look(&lib.store, &lib.db).unwrap();
        assert_eq!(seen.waiting, left + 1, "{seen:?}");
        assert!(seen.why.as_deref().is_some_and(|w| w.contains("rekordbox is open")), "{seen:?}");
        assert!(seen.held.is_empty(), "{seen:?}");
        let undo = undo_plan(&lib.store, &lib.db, DEFAULT_KEY).unwrap();
        assert!(undo.plan.waiting, "{:?}", undo.summary);
        assert_eq!(undo.summary, [format!("drop {} (waiting, not written yet)", waiting[left])]);
        let r = undo.apply(None, &Ctx::silent()).unwrap();
        assert!(r.dropped && r.write.waiting == left, "{r:?}");
        let e = undo.apply(None, &Ctx::silent()).unwrap_err().to_string();
        assert!(e.contains("written meanwhile"), "{e}");
    }
    let seen = look(&lib.store, &lib.db).unwrap();
    assert_eq!((seen.waiting, seen.why), (0, None));
    assert!(undo_plan(&lib.store, &lib.db, DEFAULT_KEY).unwrap().noop);
    RUNNING.with(|r| r.store(false, Ordering::Relaxed));
    assert_eq!(std::fs::read(&lib.db).unwrap(), original);
}
