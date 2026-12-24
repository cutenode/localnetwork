use super::*;

use crate::model::Track;

fn lib(paths: &[&str], added: &str) -> Library {
    Library {
            tracks: paths
                .iter()
                .enumerate()
                .map(|(i, p)| {
                    let mut t: Track = serde_json::from_value(serde_json::json!({
                        "id": i as u32 + 1, "title": p, "artist": "", "album": "", "album_artist": "", "genre": "",
                        "label": "", "key": "", "remixer": "", "original_artist": "", "composer": "", "comment": "",
                        "mix_name": "", "isrc": "", "bpm": 120.0, "duration_secs": 100, "year": 0, "track_number": 0,
                        "disc_number": 0, "rating": 0, "color": null, "play_count": 0, "bitrate": 320,
                        "sample_rate": 44100, "sample_depth": 16, "file_size": 1, "file_path": format!("/Contents/{p}"),
                        "analyze_path": "", "date_added": added, "release_date": "", "artwork_id": null, "artwork_path": null
                    }))
                    .unwrap();
                    t.id = i as u32 + 1;
                    t
                })
                .collect(),
            ..Default::default()
        }
}

fn side(label: &str, fp: u8, lineage: &[u8], library: Library) -> Side {
    Side {
        label: label.into(),
        id: None,
        export_id: None,
        fingerprint: Some(Hash::of(&[fp])),
        aliases: Vec::new(),
        lineage: lineage
            .iter()
            .map(|f| LineageEntry {
                fingerprint: Hash::of(&[*f]),
                at: loclib_model::timestamp::now(),
                op: LineageOp::Sync,
                snapshot: None,
                source: None,
                tracks: 0,
            })
            .collect(),
        library,
        sequence: None,
        exported_at: None,
        pending: false,
        mid_copy: false,
        packed_from: None,
        files: Vec::new(),
        library_plus: None,
        on_drive: true,
    }
}

#[test]
fn lineage_decides() {
    let l = lib(&["a", "b"], "2026-01-01");
    // A re-exported (fp 2) after both were synced at fp 1.
    let a = side("A", 2, &[1], l.clone());
    let b = side("B", 1, &[1], l.clone());
    let c = compare(&a, &b);
    assert_eq!((c.relation, c.confidence), (Relation::LeftNewer, Confidence::High));
    assert_eq!(compare(&b, &a).relation, Relation::RightNewer);
    // Both re-exported independently.
    let b2 = side("B", 3, &[1], l.clone());
    assert_eq!(compare(&a, &b2).relation, Relation::Diverged);
    // A edited back to fp 1 after B was synced at fp 2: B's history has fp 1 from before, but
    // only A moved on since. Once B is re-exported too, both did.
    let back = side("A", 1, &[1, 2, 1], l.clone());
    assert_eq!(compare(&back, &side("B", 2, &[1, 2], l.clone())).relation, Relation::LeftNewer);
    assert_eq!(compare(&back, &side("B", 3, &[1, 2], l.clone())).relation, Relation::Diverged);
    // C changed from fp 1 before A went through fp 2 and back: C's history has A's current state,
    // but from before A moved on.
    assert_eq!(compare(&side("C", 3, &[1, 3], l.clone()), &back).relation, Relation::Diverged);
    assert_eq!(compare(&a, &side("A2", 2, &[], l)).relation, Relation::Identical);
}

#[test]
fn more_tracks_alone_dont_make_a_drive_newer() {
    // A newer export that removed a track, against an older drive: nothing else tells them
    // apart (OneLibrary-only drives have no save counter).
    let older = side("older", 1, &[], lib(&["a", "b", "c", "d"], "2026-01-01"));
    let newer = side("newer", 2, &[], lib(&["a", "b", "c"], "2026-01-01"));
    let c = compare(&older, &newer);
    assert_eq!((c.relation, c.confidence), (Relation::LeftNewer, Confidence::Low));
    // Whichever side the other signals favour, one with fewer tracks isn't copied on them.
    let mut newer = newer;
    newer.sequence = Some(9);
    newer.exported_at = Some(loclib_model::timestamp::now());
    let mut older = older;
    older.sequence = Some(1);
    older.exported_at = Some(loclib_model::timestamp::now() - chrono::Duration::days(3));
    newer.library.tracks[0].date_added = "2026-02-01".into();
    let c = compare(&older, &newer);
    assert_eq!((c.relation, c.confidence), (Relation::Undetermined, Confidence::Low), "{:?}", c.evidence);
}

#[test]
fn a_drive_whose_last_operation_was_cut_off_isnt_copied_from() {
    let l = lib(&["a", "b"], "2026-01-01");
    let mut a = side("A", 2, &[1], l.clone());
    let b = side("B", 1, &[1], l);
    a.pending = true;
    let c = compare(&a, &b);
    assert_eq!((c.relation, c.confidence), (Relation::Undetermined, Confidence::Low));
    assert_eq!(compare(&b, &a).relation, Relation::Undetermined);
    // Onto it is fine: B is behind, and copying onto it replaces what was cut off.
    let (mut a, mut b) = (a, b);
    std::mem::swap(&mut a.pending, &mut b.pending);
    assert_eq!(compare(&a, &b).relation, Relation::LeftNewer);
}

#[test]
fn an_undetermined_comparison_says_why() {
    let why = |a: &Side, b: &Side| compare(a, b).undetermined().map(str::to_string);
    let l = lib(&["a", "b", "c"], "");
    assert!(why(&side("A", 1, &[], l.clone()), &side("B", 2, &[], l.clone())).unwrap().contains("doesn't tell"));

    // B's save counter and newest track outweigh A's extra track.
    let mut more = side("A", 1, &[], lib(&["a", "b", "c"], "2026-01-01"));
    more.sequence = Some(1);
    let mut fewer = side("B", 2, &[], lib(&["a", "b"], "2026-01-01"));
    fewer.sequence = Some(9);
    fewer.library.tracks[0].date_added = "2026-02-01".into();
    assert!(why(&more, &fewer).unwrap().contains("fewer tracks"));

    let mut cut_off = side("B", 2, &[1], l.clone());
    cut_off.pending = true;
    assert!(why(&side("A", 1, &[1], l.clone()), &cut_off).unwrap().contains("didn't finish"));
    assert_eq!(why(&side("A", 1, &[1], l.clone()), &side("B", 2, &[1], l)), None, "B is newer");
}

#[test]
fn heuristics_without_lineage() {
    let old = side("old", 1, &[], lib(&["a", "b", "c"], "2026-01-01"));
    let new = side("new", 2, &[], lib(&["a", "b", "c", "d"], "2026-02-01"));
    let c = compare(&old, &new);
    assert_eq!(c.relation, Relation::RightNewer);
    assert_eq!(c.confidence, Confidence::Medium);
    assert_eq!(c.diff.added_tracks.len(), 1);

    let x = side("x", 1, &[], lib(&["a", "b", "c", "x"], ""));
    let y = side("y", 2, &[], lib(&["a", "b", "c", "y"], ""));
    assert_eq!(compare(&x, &y).relation, Relation::Diverged);

    let other = side("other", 3, &[], lib(&["p", "q", "r"], ""));
    let c = compare(&old, &other);
    assert_eq!(c.relation, Relation::Unrelated);
    assert_eq!(c.suggestion, Suggestion::Merge);
}

/// Comparing the other way round says the same with the sides swapped, whatever the two
/// sides hold: an identical state is identical, and a side whose lineage holds the other's
/// state (nothing cut off) is newer, for certain.
#[hegel::test(test_cases = 400)]
fn prop_comparing_the_other_way_round_swaps_the_answer(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let pool = ["a", "b", "c", "d", "e", "f"];
    let draw_side = |tc: &hegel::TestCase, label: &str| {
        let tracks: Vec<&str> = pool.iter().copied().filter(|_| tc.draw(gs::weighted_booleans(0.7))).collect();
        let added = tc.draw(gs::sampled_from(vec!["", "2026-01-01", "2026-02-01"]));
        let lineage: Vec<u8> = tc.draw(gs::vecs(gs::integers::<u8>().max_value(4)).max_size(3));
        let mut s = side(label, tc.draw(gs::integers::<u8>().max_value(4)), &lineage, lib(&tracks, added));
        s.sequence = tc.draw(gs::optional(gs::integers::<u32>().max_value(9)));
        s.exported_at = tc
            .draw(gs::optional(gs::integers::<i64>().min_value(0).max_value(5)))
            .map(|d| loclib_model::timestamp::now() - chrono::Duration::days(d));
        s.pending = tc.draw(gs::weighted_booleans(0.15));
        s.mid_copy = s.pending && tc.draw(gs::booleans());
        s.export_id = tc.draw(gs::optional(gs::integers::<u128>().max_value(1))).map(Uuid::from_u128);
        s
    };
    let a = draw_side(&tc, "A");
    let b = draw_side(&tc, "B");
    let ab = compare(&a, &b);
    let ba = compare(&b, &a);
    let mirror = |r: Relation| match r {
        Relation::LeftNewer => Relation::RightNewer,
        Relation::RightNewer => Relation::LeftNewer,
        r => r,
    };
    assert_eq!(
        (mirror(ab.relation), ab.confidence),
        (ba.relation, ba.confidence),
        "{:?} / {:?}",
        ab.evidence,
        ba.evidence
    );
    assert_eq!(ab.left_is_newer(), ba.relation == Relation::RightNewer);
    assert!(!ab.evidence.is_empty());
    assert_eq!(ab.undetermined().is_some(), ab.relation == Relation::Undetermined);
    assert_eq!((ab.left.label.as_str(), ab.right.label.as_str()), ("A", "B"));
    if a.fingerprint == b.fingerprint {
        assert_eq!((ab.relation, ab.confidence), (Relation::Identical, Confidence::High));
        assert_eq!(ab.suggestion, Suggestion::Nothing);
    }
    let plain = !a.pending && !b.pending && !a.mid_copy && !b.mid_copy;
    if plain && a.fingerprint != b.fingerprint && b.knows(&a) && !a.knows(&b) {
        assert_eq!((ab.relation, ab.confidence), (Relation::RightNewer, Confidence::High));
        assert_eq!(ab.suggestion, Suggestion::UpdateLeft);
    }
    // The diff runs from the older side to the newer.
    let (older, newer) = if ab.relation == Relation::LeftNewer { (&b, &a) } else { (&a, &b) };
    let added: usize = newer
        .library
        .tracks
        .iter()
        .filter(|t| !older.library.tracks.iter().any(|o| o.file_path == t.file_path))
        .count();
    assert_eq!(ab.diff.added_tracks.len(), added);
}

/// A drive packed from the other is another library, whichever side it's on and whatever else
/// says; and a side every other signal says is newer but that holds only some of the other's
/// tracks isn't copied over it without being asked, either way round.
#[hegel::test(test_cases = 100)]
fn prop_packed_drives_and_newer_sides_with_fewer_tracks_are_not_copied_over(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let pool = ["a", "b", "c", "d", "e", "f", "g", "h"];
    let n = tc.draw(gs::integers::<usize>().min_value(2).max_value(pool.len()));
    let m = tc.draw(gs::integers::<usize>().min_value(1).max_value(n - 1));
    let newer_seq = tc.draw(gs::integers::<u32>().min_value(1).max_value(9));
    let days = tc.draw(gs::integers::<i64>().min_value(1).max_value(30));
    // Fewer tracks, every other signal newer.
    let mut fewer = side("Fewer", 1, &[], lib(&pool[..m], "2026-03-01"));
    let mut more = side("More", 2, &[], lib(&pool[..n], "2026-01-01"));
    fewer.sequence = Some(newer_seq);
    more.sequence = Some(newer_seq - 1);
    fewer.exported_at = Some(loclib_model::timestamp::now());
    more.exported_at = Some(loclib_model::timestamp::now() - chrono::Duration::days(days));
    for (l, r) in [(&fewer, &more), (&more, &fewer)] {
        let c = compare(l, r);
        assert_eq!((c.relation, c.confidence), (Relation::Undetermined, Confidence::Low), "{:?}", c.evidence);
        assert_eq!(c.suggestion, Suggestion::ChooseOrMerge);
        assert!(c.undetermined().is_some_and(|why| why.contains("fewer tracks")), "{:?}", c.evidence);
    }

    // Packed from the other: unrelated, even when lineage or tracks say otherwise.
    let (from, packed) = (Uuid::from_u128(1), Uuid::from_u128(2));
    let lineage = tc.draw(gs::booleans());
    let mut source = side("Source", 3, &[], lib(&pool[..n], "2026-01-01"));
    let mut copy = side("Copy", 4, if lineage { &[3, 4] } else { &[] }, lib(&pool[..m], "2026-01-01"));
    source.id = Some(from);
    copy.id = Some(packed);
    copy.packed_from = Some(from);
    for (l, r) in [(&source, &copy), (&copy, &source)] {
        let c = compare(l, r);
        assert_eq!((c.relation, c.confidence), (Relation::Unrelated, Confidence::High), "{:?}", c.evidence);
        assert_eq!(c.suggestion, Suggestion::Merge);
        assert!(c.evidence.iter().any(|e| e.signal == "pack" && e.detail == "Copy was packed from Source"));
    }
}

/// Two exports no lineage links that share under half the smaller one's tracks are unrelated:
/// for certain when they share under a fifth, otherwise less so. The overlap is the share of
/// the smaller library's tracks the other has too.
#[hegel::test(test_cases = 200)]
fn prop_libraries_sharing_little_are_unrelated_as_surely_as_they_share_little(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let n = tc.draw(gs::integers::<usize>().min_value(1).max_value(10));
    let m = tc.draw(gs::integers::<usize>().min_value(1).max_value(10));
    let shared = tc.draw(gs::integers::<usize>().max_value(n.min(m)));
    let left: Vec<String> = (0..n).map(|i| if i < shared { format!("s{i}") } else { format!("l{i}") }).collect();
    let right: Vec<String> = (0..m).map(|i| if i < shared { format!("s{i}") } else { format!("r{i}") }).collect();
    let a = side("A", 1, &[], lib(&left.iter().map(String::as_str).collect::<Vec<_>>(), ""));
    let b = side("B", 2, &[], lib(&right.iter().map(String::as_str).collect::<Vec<_>>(), ""));
    let c = compare(&a, &b);
    let overlap = shared as f64 / n.min(m) as f64;
    assert_eq!(c.overlap, overlap);
    if overlap < 0.5 {
        let sure = if overlap < 0.2 { Confidence::High } else { Confidence::Medium };
        assert_eq!((c.relation, c.confidence, c.suggestion), (Relation::Unrelated, sure, Suggestion::Merge));
        assert!(c.evidence.iter().any(|e| e.signal == "overlap"), "{:?}", c.evidence);
    } else {
        assert_ne!(c.relation, Relation::Unrelated, "{:?}", c.evidence);
    }
}

/// A snapshot whose library database is listed without the hash of its content can't be
/// compared from: it says which file has no hash, whichever database it is.
#[hegel::test(test_cases = 10)]
fn prop_a_snapshot_database_listed_without_a_hash_cant_be_compared_from(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
    let key = tc.draw(gs::sampled_from(vec![paths::EXPORT_PDB, paths::LIBRARY_PLUS_DB]));
    let snapshot = Snapshot {
        id: Hash::of(b"snapshot"),
        export_id: Uuid::from_u128(1),
        parents: Vec::new(),
        created: loclib_model::timestamp::now(),
        message: None,
        source: None,
        fingerprint: Hash::of(b"state"),
        summary: Default::default(),
        lineage: Vec::new(),
        files: vec![crate::tree::FileEntry {
            path: key.into(),
            size: tc.draw(gs::integers::<u64>().max_value(1 << 20)),
            mtime: 0,
            class: paths::FileClass::Database,
            hash: None,
        }],
        min_reader: crate::vault::MANIFEST_READER,
    };
    let err = Side::from_snapshot(&vault, &snapshot, "stored").unwrap_err();
    assert_eq!(err.to_string(), Error::invalid(format!("{key} has no hash")).to_string());
}

/// A library file: audio counted by size, anything else hashed from `content`.
fn file(path: &str, size: u64, content: &str) -> FileEntry {
    let class = paths::classify(path).unwrap_or(FileClass::Audio);
    let hash = (class != FileClass::Audio).then(|| Hash::of(content.as_bytes()));
    FileEntry { path: path.into(), size, mtime: 0, class, hash }
}

/// The intact export: its database, an analysis file and two tracks' audio.
fn intact() -> Vec<FileEntry> {
    vec![
        file(paths::EXPORT_PDB, 4096, "db"),
        file("PIONEER/USBANLZ/P000/00000001/ANLZ0000.DAT", 100, "grid"),
        file("Contents/a.mp3", 8_000_000, ""),
        file("Contents/b.mp3", 6_000_000, ""),
    ]
}

/// A drive holding `files`, fingerprinted from them, last synced at `synced`.
fn holding(label: &str, files: Vec<FileEntry>, synced: Hash) -> Side {
    let mut s = side(label, 0, &[], lib(&["a", "b"], "2026-01-01"));
    s.fingerprint = crate::device::fingerprint(&files, None).unwrap();
    s.lineage = vec![LineageEntry {
        fingerprint: synced,
        at: loclib_model::timestamp::now(),
        op: LineageOp::Sync,
        snapshot: None,
        source: None,
        tracks: 0,
    }];
    s.files = files;
    s
}

#[test]
fn a_drive_missing_audio_or_holding_it_cut_short_is_damaged_not_newer() {
    let synced = crate::device::fingerprint(&intact(), None).unwrap().unwrap();
    let good = holding("B", intact(), synced);
    let mut files = intact();
    files[2].size = 500_000;
    files.remove(3);
    let bad = holding("A", files, synced);
    let c = compare(&bad, &good);
    assert_eq!((c.relation, c.confidence, c.suggestion), (Relation::Damaged, Confidence::High, Suggestion::UpdateLeft));
    let d = c.damage.as_ref().unwrap();
    assert_eq!((d.left, d.drive.as_str(), d.intact.as_str()), (true, "A", "B"));
    assert_eq!(
        (&d.missing[..], &d.cut_short[..]),
        (&["Contents/b.mp3".to_string()][..], &["Contents/a.mp3".to_string()][..])
    );
    assert_eq!(d.files().collect::<Vec<_>>(), ["Contents/b.mp3", "Contents/a.mp3"]);
    assert_eq!(c.evidence[0].detail, "A is missing 1 audio file and has 1 cut short; B holds them intact");
    let c = compare(&good, &bad);
    assert_eq!((c.relation, c.suggestion), (Relation::Damaged, Suggestion::UpdateRight));
    assert!(c.damage.is_some_and(|d| !d.left));

    // A stored snapshot isn't a drive whose files get damaged: it's another state.
    let mut stored = bad.clone();
    stored.on_drive = false;
    assert_ne!(compare(&stored, &good).relation, Relation::Damaged);
    // A drive holding audio the other lacks, or larger, is the intact one.
    let mut more = intact();
    more[3].size += 1;
    more.push(file("Contents/c.mp3", 1, ""));
    let c = compare(&holding("A", more, synced), &good);
    let d = c.damage.expect("B is the damaged one");
    assert_eq!(
        (d.left, &d.missing[..], &d.cut_short[..]),
        (false, &["Contents/c.mp3".to_string()][..], &["Contents/b.mp3".to_string()][..])
    );
}

#[test]
fn a_database_edit_is_newer_even_with_audio_cut_short() {
    let synced = crate::device::fingerprint(&intact(), None).unwrap().unwrap();
    let good = holding("B", intact(), synced);
    let mut edited = intact();
    edited[0].hash = Some(Hash::of(b"db, edited"));
    assert_eq!(compare(&holding("A", edited.clone(), synced), &good).relation, Relation::LeftNewer);
    edited[2].size = 500_000;
    let c = compare(&holding("A", edited, synced), &good);
    assert_eq!((c.relation, c.damage.is_none()), (Relation::LeftNewer, true));
}

#[test]
fn damage_says_what_is_wrong() {
    let damage = |missing: usize, cut_short: usize| Damage {
        left: true,
        drive: "A".into(),
        intact: "B".into(),
        missing: vec![String::new(); missing],
        cut_short: vec![String::new(); cut_short],
    };
    assert_eq!(damage(2, 0).describe(), "is missing 2 audio files");
    assert_eq!(damage(0, 1).describe(), "has 1 audio file cut short");
    assert_eq!(damage(1, 3).describe(), "is missing 1 audio file and has 3 cut short");
}

/// Whichever audio files one drive lacks or holds cut short, when nothing else differs it's
/// damaged, named with exactly those files, either way round; any other change makes it
/// something else.
#[hegel::test(test_cases = 200)]
fn prop_only_audio_lost_on_one_drive_makes_it_damaged(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let n = tc.draw(gs::integers::<usize>().min_value(1).max_value(6));
    let mut files = vec![file(paths::EXPORT_PDB, 4096, "db")];
    for i in 0..n {
        let size = tc.draw(gs::integers::<u64>().min_value(2).max_value(9_000_000));
        files.push(file(&format!("Contents/{i}.mp3"), size, ""));
    }
    let synced = crate::device::fingerprint(&files, None).unwrap().unwrap();
    // Each audio file kept, cut short or deleted, at least one of them not kept.
    let fates: Vec<u8> = (0..n).map(|_| tc.draw(gs::integers::<u8>().max_value(2))).collect();
    tc.assume(fates.iter().any(|f| *f > 0));
    let mut damaged = vec![files[0].clone()];
    let (mut missing, mut cut_short) = (Vec::new(), Vec::new());
    for (f, fate) in files[1..].iter().zip(&fates) {
        match fate {
            0 => damaged.push(f.clone()),
            1 => {
                let size = tc.draw(gs::integers::<u64>().min_value(1).max_value(f.size - 1));
                damaged.push(FileEntry { size, ..f.clone() });
                cut_short.push(f.path.clone());
            }
            _ => missing.push(f.path.clone()),
        }
    }
    let edited = tc.draw(gs::booleans());
    if edited {
        damaged[0].hash = Some(Hash::of(b"db, edited"));
    }
    let (bad, good) = (holding("A", damaged, synced), holding("B", files, synced));
    let left = tc.draw(gs::booleans());
    let c = if left { compare(&bad, &good) } else { compare(&good, &bad) };
    if edited {
        assert_ne!(c.relation, Relation::Damaged);
        assert!(c.damage.is_none());
        return;
    }
    assert_eq!((c.relation, c.confidence), (Relation::Damaged, Confidence::High), "{:?}", c.evidence);
    let d = c.damage.unwrap();
    assert_eq!((d.left, d.drive.as_str(), d.intact.as_str()), (left, "A", "B"));
    assert_eq!((d.missing, d.cut_short), (missing, cut_short));
    assert_eq!(c.suggestion, if left { Suggestion::UpdateLeft } else { Suggestion::UpdateRight });
}
