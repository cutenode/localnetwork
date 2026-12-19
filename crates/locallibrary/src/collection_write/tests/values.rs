//! Writing tracks' key and tempo to the collection (`collection_write::values`).

use super::*;

/// The track's tempo (hundredths) and key row now.
fn held(lib: &Lib) -> (String, String) {
    let now = mw::track_values_at(&lib.db, DEFAULT_KEY, &[&TRACK.to_string()], &["BPM", "KeyID"]).unwrap();
    let v = &now[0].values;
    (v[0].1.to_string(), v[1].1.to_string().trim_matches('"').to_string())
}

/// A collection with a second key, C minor, beside the A minor the track has.
fn with_c_minor() -> Fixture {
    let f = writable();
    f.exec("INSERT INTO djmdKey (ID, ScaleName, Seq) VALUES ('2', 'Cm', 2);");
    f
}

fn plan(lib: &Lib, key: Option<&str>, bpm: Option<f64>) -> Planned<ValuesPlan> {
    let t = ValuesTrack::new(TRACK.to_string(), "Daft Punk - One More Time".into(), key.map(String::from), bpm);
    values_plan(&lib.db, DEFAULT_KEY, "write keys and BPMs from Heard".into(), vec![t]).unwrap()
}

/// A key and tempo are written over a backup in the store, in the spelling the collection has for
/// the key; undo puts them back as a new write, and the counter only goes up.
#[test]
fn a_key_and_tempo_are_written_and_taken_back() {
    let lib = Lib::new(&with_c_minor());
    assert_eq!(held(&lib), ("12280".into(), "1".into()));
    let original = std::fs::read(&lib.db).unwrap();
    let planned = plan(&lib, Some("5A"), Some(124.5));
    assert!(
        planned.summary.iter().any(|l| l == "Daft Punk - One More Time: key 5A, 124.50 BPM"),
        "{:?}",
        planned.summary
    );
    let w = planned.apply(Some(&lib.store), &Ctx::silent()).unwrap();
    assert_eq!((w.written, w.tracks), (1, 1), "{w:?}");
    assert_eq!(held(&lib), ("12450".into(), "2".into()));
    assert_eq!(std::fs::read(w.backup.unwrap()).unwrap(), original);
    let after = w.count.unwrap().1;

    let undo = undo_plan(&lib.store, &lib.db, DEFAULT_KEY).unwrap();
    assert!(undo.summary[0].contains("write keys and BPMs from Heard"), "{:?}", undo.summary);
    let back = undo.apply(Some(&lib.store), &Ctx::silent()).unwrap();
    assert_eq!(back.write.tracks, 1);
    assert_eq!(held(&lib), ("12280".into(), "1".into()));
    assert!(back.write.count.unwrap().1 > after, "undo moves forward");
}

/// While rekordbox runs, the write is refused and nothing changes: it isn't kept waiting.
#[test]
fn a_key_and_tempo_wait_for_nothing_while_rekordbox_runs() {
    let lib = Lib::new(&with_c_minor());
    let original = std::fs::read(&lib.db).unwrap();
    let planned = plan(&lib, None, Some(124.5));
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    let err = planned.apply(Some(&lib.store), &Ctx::silent()).unwrap_err().to_string();
    assert!(err.contains("rekordbox is open"), "{err}");
    assert_eq!(std::fs::read(&lib.db).unwrap(), original);
    assert!(staged(&lib.store, &lib.db).unwrap().is_empty());
}

/// A track whose tempo rekordbox changed since the plan is held back, said, and left as it is; a
/// key the collection has no row for is left out, the tempo written all the same.
#[test]
fn a_track_changed_since_is_held_back_and_an_unknown_key_left_out() {
    let lib = Lib::new(&with_c_minor());
    let planned = plan(&lib, None, Some(124.5));
    // rekordbox changes it meanwhile.
    let f = with_c_minor();
    f.exec(&format!("UPDATE djmdContent SET BPM = 13000 WHERE ID = '{TRACK}';"));
    let mut bytes = f.plain();
    bytes[18..20].copy_from_slice(&[2, 2]);
    std::fs::write(&lib.db, codec(DEFAULT_KEY).encrypt(&bytes).unwrap()).unwrap();
    let w = planned.apply(Some(&lib.store), &Ctx::silent()).unwrap();
    assert_eq!((w.written, w.tracks), (0, 0));
    assert!(w.warnings.iter().any(|h| h.contains("changed in rekordbox since")), "{w:?}");
    assert_eq!(held(&lib).0, "13000");

    let w = plan(&lib, Some("3B"), Some(126.0)).apply(Some(&lib.store), &Ctx::silent()).unwrap();
    assert_eq!(w.tracks, 1);
    assert!(w.warnings.iter().any(|h| h.contains("no key")), "{w:?}");
    assert_eq!(held(&lib), ("12600".into(), "1".into()));
}

/// A write cut short after the swap is finished by the next look at the store: it's remembered,
/// so undo takes it back.
#[test]
fn a_key_and_tempo_write_cut_short_after_the_swap_is_finished() {
    let lib = Lib::new(&with_c_minor());
    let planned = plan(&lib, Some("Cm"), None);
    CUT.set(Some(Cut::AfterSwap));
    let w = planned.apply(Some(&lib.store), &Ctx::silent());
    CUT.set(None);
    assert!(w.is_err());
    assert_eq!(held(&lib).1, "2", "swapped in");
    assert!(written(&lib.store, &lib.db).unwrap().is_empty(), "not remembered yet");
    recover(&lib.store, &canonical(&lib.db), DEFAULT_KEY).unwrap();
    let done = written(&lib.store, &lib.db).unwrap();
    assert_eq!(done.len(), 1, "{done:?}");
    assert_eq!(done[0].values_after[0].values, [("KeyID".to_string(), serde_json::json!("2"))]);
}

/// A write of the key the track already holds (8A is its row 1), cut short after the swap, is
/// finished by the next look too: the track's values don't show the swap, the write's own count
/// does (LOC-1567, the Hegel blob `AXic42JgYGBkZOBiZAAxGOAMLEwmAAZWAEA=`).
#[test]
fn a_write_of_the_key_a_track_holds_cut_short_after_the_swap_is_finished() {
    let lib = Lib::new(&with_c_minor());
    let original = std::fs::read(&lib.db).unwrap();
    let planned = plan(&lib, Some("8A"), None);
    CUT.set(Some(Cut::AfterSwap));
    let w = planned.apply(Some(&lib.store), &Ctx::silent());
    CUT.set(None);
    assert!(w.is_err());
    assert_ne!(std::fs::read(&lib.db).unwrap(), original, "swapped in");
    assert_eq!(held(&lib), ("12280".into(), "1".into()));
    recover(&lib.store, &canonical(&lib.db), DEFAULT_KEY).unwrap();
    let done = written(&lib.store, &lib.db).unwrap();
    assert_eq!(done.len(), 1, "{done:?}");
    assert!(!writing_path(&lib.store, &canonical(&lib.db)).exists(), "nothing half done");
}

/// A write isn't taken as swapped when `master.db`'s count carries the write's time but never rose
/// past where the write found it (the collection here is put back as it was before the write).
#[test]
fn a_write_whose_time_is_there_but_not_its_count_never_swapped() {
    let lib = Lib::new(&with_c_minor());
    let original = std::fs::read(&lib.db).unwrap();
    let planned = plan(&lib, Some("8A"), None);
    CUT.set(Some(Cut::AfterSwap));
    assert!(planned.apply(Some(&lib.store), &Ctx::silent()).is_err());
    CUT.set(None);
    std::fs::write(&lib.db, &original).unwrap();
    let path = writing_path(&lib.store, &canonical(&lib.db));
    let writing: Writing = fsutil::read_json_opt(&path).unwrap().unwrap();
    let sql = "UPDATE agentRegistry SET updated_at = '{}' WHERE registry_id = 'localUpdateCount';";
    rekordbox_at(&lib.db, &sql.replace("{}", &writing.stamped));
    recover(&lib.store, &canonical(&lib.db), DEFAULT_KEY).unwrap();
    assert!(written(&lib.store, &lib.db).unwrap().is_empty());
    assert!(!path.exists());
}

/// rekordbox counting past a write cut short after the swap (it opened before the next look)
/// leaves the rows to tell: a key that changed is finished, one the track already had is dropped,
/// as nothing it changed is left to take back.
#[test]
fn a_swap_rekordbox_counted_past_is_told_by_its_rows() {
    for (key, kept) in [("Cm", 1), ("8A", 0)] {
        let lib = Lib::new(&with_c_minor());
        let planned = plan(&lib, Some(key), None);
        CUT.set(Some(Cut::AfterSwap));
        assert!(planned.apply(Some(&lib.store), &Ctx::silent()).is_err());
        CUT.set(None);
        rekordbox_at(
            &lib.db,
            "UPDATE agentRegistry SET int_1 = int_1 + 1, updated_at = '2026-12-16 10:00:00.000 +00:00' \
             WHERE registry_id = 'localUpdateCount';",
        );
        recover(&lib.store, &canonical(&lib.db), DEFAULT_KEY).unwrap();
        let done = written(&lib.store, &lib.db).unwrap();
        assert_eq!(done.len(), kept, "{key}: {done:?}");
        assert!(!writing_path(&lib.store, &canonical(&lib.db)).exists(), "{key}");
    }
}

/// A write cut short before the swap leaves the collection and the store as they were.
#[test]
fn a_key_and_tempo_write_cut_short_before_the_swap_leaves_nothing() {
    let lib = Lib::new(&with_c_minor());
    let original = std::fs::read(&lib.db).unwrap();
    let planned = plan(&lib, Some("Cm"), None);
    CUT.set(Some(Cut::BeforeSwap));
    let w = planned.apply(Some(&lib.store), &Ctx::silent());
    CUT.set(None);
    assert!(w.is_err());
    assert_eq!(std::fs::read(&lib.db).unwrap(), original);
    recover(&lib.store, &canonical(&lib.db), DEFAULT_KEY).unwrap();
    assert!(written(&lib.store, &lib.db).unwrap().is_empty());
}

/// A plan with neither a key nor a tempo to write, or naming a track the collection doesn't have,
/// writes nothing, and says why of the track.
#[test]
fn a_plan_with_nothing_to_write_is_a_no_op() {
    let lib = Lib::new(&with_c_minor());
    let planned = plan(&lib, None, None);
    assert!(planned.noop && planned.plan.tracks.is_empty(), "{:?}", planned.summary);

    let gone = ValuesTrack::new("999".into(), "Nobody - Nothing".into(), None, Some(124.5));
    let planned = values_plan(&lib.db, DEFAULT_KEY, "write BPMs from Heard".into(), vec![gone]).unwrap();
    assert!(planned.noop, "{:?}", planned.summary);
    assert_eq!(planned.warnings, ["Nobody - Nothing isn't in rekordbox's collection now"]);
}

/// A track rekordbox removed since the plan is held back and said; one whose only value is a key
/// the collection has no row for is left as it is.
#[test]
fn a_track_removed_since_or_with_only_an_unknown_key_is_left_as_it_is() {
    let lib = Lib::new(&with_c_minor());
    let planned = plan(&lib, None, Some(124.5));
    rekordbox_at(&lib.db, &format!("DELETE FROM djmdContent WHERE ID = '{TRACK}';"));
    let w = planned.apply(Some(&lib.store), &Ctx::silent()).unwrap();
    assert_eq!((w.written, w.tracks), (0, 0), "{w:?}");
    assert!(w.warnings.iter().any(|h| h.ends_with("it isn't in rekordbox's collection now")), "{w:?}");

    let lib = Lib::new(&with_c_minor());
    let w = plan(&lib, Some("3B"), None).apply(Some(&lib.store), &Ctx::silent()).unwrap();
    assert_eq!((w.written, w.tracks), (0, 0), "{w:?}");
    assert!(w.warnings.iter().any(|h| h.contains("no key")), "{w:?}");
    assert_eq!(held(&lib), ("12280".into(), "1".into()));
}

/// Undo leaves a track whose key or tempo changed since the write, or that rekordbox removed, as
/// it is, and says so.
#[test]
fn undo_leaves_a_track_changed_or_removed_since_as_it_is() {
    for since in ["UPDATE djmdContent SET BPM = 13000", "DELETE FROM djmdContent"] {
        let lib = Lib::new(&with_c_minor());
        plan(&lib, None, Some(124.5)).apply(Some(&lib.store), &Ctx::silent()).unwrap();
        rekordbox_at(&lib.db, &format!("{since} WHERE ID = '{TRACK}';"));
        let undo = undo_plan(&lib.store, &lib.db, DEFAULT_KEY).unwrap();
        let back = undo.apply(Some(&lib.store), &Ctx::silent()).unwrap();
        assert_eq!(back.write.tracks, 0, "{since}: {back:?}");
        let said = format!("track {TRACK}'s key or tempo changed since the edit was written");
        assert!(back.write.warnings.iter().any(|h| h.contains(&said)), "{since}: {back:?}");
    }
}
