//! Writing tracks' beat grids to the collection (`collection_write::analysis`).

use loclib_rekordbox_db::test_util::{ANALYSIS_DIR, analysed, scratch_db};

use super::*;
use crate::analysis_edit::NewAnalysis;
use crate::anlz::{self, Beat};
use crate::collection_analysis::CollectionAnalysis;

/// [`analysed`]'s collection with its track's `.DAT` and `.EXT` in the share folder, beside a store,
/// as [`Lib`] has a collection; `sql` changes it first.
struct Analysed {
    lib: Lib,
    share: PathBuf,
}

impl Analysed {
    fn new(sql: &str) -> Analysed {
        let (dat, ext) = anlz::new_analysis_files("/Users/dj/Music/one.mp3").unwrap();
        let dat = anlz::write_beat_grid(&dat, &grid()).unwrap();
        let f = analysed(&[("DAT", dat.as_slice()), ("EXT", ext.as_slice())]);
        f.exec(sql);
        let lib = Lib::new(&f);
        let share = lib.db.parent().unwrap().join("share").join(ANALYSIS_DIR);
        std::fs::create_dir_all(&share).unwrap();
        std::fs::write(share.join("ANLZ0000.DAT"), dat).unwrap();
        std::fs::write(share.join("ANLZ0000.EXT"), ext).unwrap();
        Analysed { lib, share }
    }

    fn grid(&self) -> Vec<Beat> {
        anlz::beat_grid(&std::fs::read(self.share.join("ANLZ0000.DAT")).unwrap()).unwrap()
    }

    fn plan(&self, beats: Vec<Beat>) -> Planned<AnalysisPlan> {
        let edit = CollectionAnalysis {
            analysis: NewAnalysis { beats: Some(beats), ..Default::default() },
            ..Default::default()
        };
        let t = AnalysisTrack::new(TRACK.to_string(), "Daft Punk - One More Time".into(), edit);
        analysis_plan(&self.lib.db, DEFAULT_KEY, "move the beat grid".into(), vec![t]).unwrap()
    }

    /// The track's tempo (hundredths) and `AnalysisUpdated`.
    fn row(&self) -> String {
        self.query(&format!("SELECT BPM || ' ' || AnalysisUpdated FROM djmdContent WHERE ID = '{TRACK}'"))
    }

    /// What `sql` reads of the collection now: one text value.
    fn query(&self, sql: &str) -> String {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("plain.db");
        let mut bytes = loclib_rekordbox_db::test_util::plain(&self.lib.db);
        bytes[18..20].copy_from_slice(&[1, 1]);
        std::fs::write(&path, bytes).unwrap();
        scratch_db(&path).query_row(sql, [], |r| r.get(0)).unwrap()
    }
}

/// 64 beats at 120.5 BPM from 1 s.
fn grid() -> Vec<Beat> {
    (0..64).map(|i| Beat { beat_number: (i % 4 + 1) as u16, bpm: 120.5, time_ms: 1000 + i * 498 }).collect()
}

/// A grid nudged by hand is written into the track's `.DAT` over a backup in the store, its tempo
/// and `AnalysisUpdated` with it; undo puts the file back from its backup as a new write, and the
/// counter only goes up.
#[test]
fn a_nudged_grid_is_written_and_taken_back() {
    let a = Analysed::new("");
    let dat = std::fs::read(a.share.join("ANLZ0000.DAT")).unwrap();
    let before = a.row();
    let nudged = anlz::shifted_grid(&grid(), 7);
    let planned = a.plan(nudged.clone());
    assert!(!planned.noop && planned.warnings.is_empty(), "{:?}", planned.warnings);
    let w = planned.apply(Some(&a.lib.store), &Ctx::silent()).unwrap();
    assert_eq!((w.written, w.tracks), (1, 1), "{w:?}");
    assert_eq!(a.grid(), nudged);
    assert_ne!(a.row(), before, "AnalysisUpdated goes up");
    let after = w.count.unwrap().1;
    assert!(w.backup.unwrap().starts_with(a.lib.store.root()), "the backup is the store's");

    let undo = undo_plan(&a.lib.store, &a.lib.db, DEFAULT_KEY).unwrap();
    assert!(undo.summary[0].contains("move the beat grid"), "{:?}", undo.summary);
    let back = undo.apply(Some(&a.lib.store), &Ctx::silent()).unwrap();
    assert_eq!(back.write.tracks, 1, "{back:?}");
    assert_eq!(std::fs::read(a.share.join("ANLZ0000.DAT")).unwrap(), dat);
    assert!(back.write.count.unwrap().1 > after, "undo moves forward");
}

/// While rekordbox runs the write is refused and nothing changes: it isn't kept waiting.
#[test]
fn a_grid_waits_for_nothing_while_rekordbox_runs() {
    let a = Analysed::new("");
    let (db, dat) = (std::fs::read(&a.lib.db).unwrap(), std::fs::read(a.share.join("ANLZ0000.DAT")).unwrap());
    let planned = a.plan(anlz::shifted_grid(&grid(), 7));
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    let err = planned.apply(Some(&a.lib.store), &Ctx::silent()).unwrap_err().to_string();
    assert!(err.contains("rekordbox is open"), "{err}");
    assert_eq!(std::fs::read(&a.lib.db).unwrap(), db);
    assert_eq!(std::fs::read(a.share.join("ANLZ0000.DAT")).unwrap(), dat);
    assert!(staged(&a.lib.store, &a.lib.db).unwrap().is_empty());
}

/// A track rekordbox analysed again since the plan is held back, said, and left as it is.
#[test]
fn a_track_analysed_again_since_is_held_back() {
    let a = Analysed::new("");
    let planned = a.plan(anlz::shifted_grid(&grid(), 7));
    // rekordbox analyses it again meanwhile.
    let again = Analysed::new(&format!("UPDATE djmdContent SET AnalysisUpdated = 9 WHERE ID = '{TRACK}';"));
    std::fs::copy(&again.lib.db, &a.lib.db).unwrap();
    let w = planned.apply(Some(&a.lib.store), &Ctx::silent()).unwrap();
    assert_eq!((w.written, w.tracks), (0, 0), "{w:?}");
    assert!(w.warnings.iter().any(|h| h.contains("analysed it again since")), "{w:?}");
    assert_eq!(a.grid(), grid());
}

/// A track rekordbox never analysed has no files to write, so the plan leaves it out and says so.
#[test]
fn a_track_rekordbox_never_analysed_is_left_out() {
    let a = Analysed::new(&format!("UPDATE djmdContent SET AnalysisDataPath = NULL WHERE ID = '{TRACK}';"));
    let planned = a.plan(anlz::shifted_grid(&grid(), 7));
    assert!(planned.noop);
    assert!(planned.warnings.iter().any(|w| w.contains("hasn't analysed it")), "{:?}", planned.warnings);
}

/// A write cut short after the swap is finished by the next look, so it can still be undone.
#[test]
fn a_grid_write_cut_short_after_the_swap_is_finished_and_undone() {
    let a = Analysed::new("");
    let dat = std::fs::read(a.share.join("ANLZ0000.DAT")).unwrap();
    let planned = a.plan(anlz::shifted_grid(&grid(), 7));
    CUT.set(Some(Cut::AfterSwap));
    let cut = planned.apply(Some(&a.lib.store), &Ctx::silent());
    CUT.set(None);
    assert!(cut.is_err());
    assert!(written(&a.lib.store, &a.lib.db).unwrap().is_empty(), "not remembered yet");
    recover(&a.lib.store, &canonical(&a.lib.db), DEFAULT_KEY).unwrap();
    let undo = undo_plan(&a.lib.store, &a.lib.db, DEFAULT_KEY).unwrap();
    assert!(!undo.noop, "the cut write is remembered once the next look finishes it");
    undo.apply(Some(&a.lib.store), &Ctx::silent()).unwrap();
    assert_eq!(std::fs::read(a.share.join("ANLZ0000.DAT")).unwrap(), dat);
}

/// A write cut short before the swap leaves nothing behind: the next look forgets it.
#[test]
fn a_grid_write_cut_short_before_the_swap_leaves_nothing() {
    let a = Analysed::new("");
    let planned = a.plan(anlz::shifted_grid(&grid(), 7));
    CUT.set(Some(Cut::BeforeSwap));
    let cut = planned.apply(Some(&a.lib.store), &Ctx::silent());
    CUT.set(None);
    assert!(cut.is_err());
    assert_eq!(a.grid(), grid());
    recover(&a.lib.store, &canonical(&a.lib.db), DEFAULT_KEY).unwrap();
    assert!(undo_plan(&a.lib.store, &a.lib.db, DEFAULT_KEY).unwrap().noop);
}

/// A plan of nothing to write, or of a track that isn't in the collection, is a no-op; the track
/// that isn't there is said.
#[test]
fn a_plan_of_nothing_or_of_a_track_not_there_is_a_noop() {
    let a = Analysed::new("");
    let nothing = AnalysisTrack::new(TRACK.to_string(), "Nothing".into(), CollectionAnalysis::default());
    let planned = analysis_plan(&a.lib.db, DEFAULT_KEY, "nothing".into(), vec![nothing]).unwrap();
    assert!(planned.noop && planned.warnings.is_empty(), "{:?}", planned.warnings);

    let edit = CollectionAnalysis {
        analysis: NewAnalysis { beats: Some(grid()), ..Default::default() },
        ..Default::default()
    };
    let gone = AnalysisTrack::new("404".into(), "Nobody - Gone".into(), edit);
    let planned = analysis_plan(&a.lib.db, DEFAULT_KEY, "move the beat grid".into(), vec![gone]).unwrap();
    assert!(planned.noop);
    assert_eq!(planned.warnings, ["Nobody - Gone isn't in rekordbox's collection now"]);
}

/// A key the track already has writes nothing.
#[test]
fn the_key_the_track_has_writes_nothing() {
    let a = Analysed::new("");
    let sql = format!("SELECT k.ScaleName FROM djmdContent c JOIN djmdKey k ON k.ID = c.KeyID WHERE c.ID = '{TRACK}'");
    let edit = CollectionAnalysis { key: Some(a.query(&sql)), ..Default::default() };
    let t = AnalysisTrack::new(TRACK.to_string(), "Daft Punk - One More Time".into(), edit);
    let planned = analysis_plan(&a.lib.db, DEFAULT_KEY, "set the key".into(), vec![t]).unwrap();
    let w = planned.apply(Some(&a.lib.store), &Ctx::silent()).unwrap();
    assert_eq!((w.written, w.tracks), (0, 0), "{w:?}");
}

/// A track taken out of the collection after the plan is left out, and said.
#[test]
fn a_track_gone_since_the_plan_is_left_out() {
    let a = Analysed::new("");
    let planned = a.plan(anlz::shifted_grid(&grid(), 7));
    let gone = Analysed::new(&format!("DELETE FROM djmdContent WHERE ID = '{TRACK}';"));
    std::fs::copy(&gone.lib.db, &a.lib.db).unwrap();
    let w = planned.apply(Some(&a.lib.store), &Ctx::silent()).unwrap();
    assert_eq!((w.written, w.tracks), (0, 0), "{w:?}");
    assert!(w.warnings.iter().any(|h| h.contains("isn't in rekordbox's collection now")), "{w:?}");
}

/// A file that can't be swapped in once master.db is: the write is made all the same and said, and
/// the next look puts the file in.
#[test]
fn a_file_that_cant_be_swapped_in_is_said_and_put_in_later() {
    let a = Analysed::new("");
    let nudged = anlz::shifted_grid(&grid(), 7);
    let planned = a.plan(nudged.clone());
    mw::FAIL_RENAMES.set(true);
    let w = planned.apply(Some(&a.lib.store), &Ctx::silent());
    mw::FAIL_RENAMES.set(false);
    let w = w.unwrap();
    assert_eq!(w.written, 1, "{w:?}");
    assert!(w.warnings.iter().any(|h| h.contains("was written")), "{w:?}");
    assert_eq!(a.grid(), grid(), "not in place yet");
    a.plan(anlz::shifted_grid(&nudged, 1)).apply(Some(&a.lib.store), &Ctx::silent()).unwrap();
    assert_eq!(a.grid(), anlz::shifted_grid(&nudged, 1));
}

/// Undo leaves a track that changed since the write (here, taken out of the collection), and says so.
#[test]
fn undo_leaves_a_track_changed_since() {
    let a = Analysed::new("");
    a.plan(anlz::shifted_grid(&grid(), 7)).apply(Some(&a.lib.store), &Ctx::silent()).unwrap();
    let gone = Analysed::new(&format!("DELETE FROM djmdContent WHERE ID = '{TRACK}';"));
    std::fs::copy(&gone.lib.db, &a.lib.db).unwrap();
    let undo = undo_plan(&a.lib.store, &a.lib.db, DEFAULT_KEY).unwrap();
    let back = undo.apply(Some(&a.lib.store), &Ctx::silent()).unwrap();
    assert_eq!(back.write.tracks, 0, "{back:?}");
    assert!(back.write.warnings.iter().any(|h| h.contains("changed since the edit was written")), "{back:?}");
}
