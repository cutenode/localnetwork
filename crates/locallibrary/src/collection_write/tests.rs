use std::sync::atomic::{AtomicBool, Ordering};

use super::*;
use crate::api::{self, CollectionRef, CueOp, EditCues};
use crate::cue_edit::{CuePosition, HotCue, SetCue};
use crate::query::TrackSelector;
use loclib_rekordbox_db::masterdb::DEFAULT_KEY;
use loclib_rekordbox_db::test_util::{Fixture, UPDATE_COUNT, codec, writable};

mod analysis;

const TRACK: u32 = 84935471;

thread_local! {
    static RUNNING: AtomicBool = const { AtomicBool::new(false) };
}

fn running() -> Option<Running> {
    Some(Running { rekordbox: RUNNING.with(|r| r.load(Ordering::Relaxed)), agent: false })
}

/// rekordbox's agent's log of one run, its sync mode `mode`, as the agent writes it.
fn agent_log(mode: &str) -> String {
    format!(
        "[261126T012209.793-0600] I/main\n  rekordboxAgent/3.1.4 (darwin_arm64; 27.0.0)\n[261126T012213.828-0600] I/sync mode: {mode}\n"
    )
}

/// A collection (`f`'s, encrypted, in WAL mode as rekordbox keeps it) and a vault, in temporary
/// folders; rekordbox closed and its agent's log saying sync is off, until a test says otherwise.
struct Lib {
    _dir: tempfile::TempDir,
    db: PathBuf,
    vault: Vault,
}

impl Lib {
    fn new(f: &Fixture) -> Lib {
        let dir = tempfile::tempdir().unwrap();
        let rekordbox = dir.path().join("rekordbox");
        std::fs::create_dir(&rekordbox).unwrap();
        let mut bytes = f.plain();
        bytes[18..20].copy_from_slice(&[2, 2]);
        let db = rekordbox.join("master.db");
        std::fs::write(&db, codec(DEFAULT_KEY).encrypt(&bytes).unwrap()).unwrap();
        let log = dir.path().join("log.log");
        std::fs::write(&log, agent_log("null => standalone")).unwrap();
        let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
        TEST_TARGET.with(|t| *t.borrow_mut() = Some((running, Some(log))));
        RUNNING.with(|r| r.store(false, Ordering::Relaxed));
        crate::api::THREAD_VAULT_ROOT.with(|r| *r.borrow_mut() = Some(vault.root().to_path_buf()));
        Lib { _dir: dir, db, vault }
    }

    fn reference(&self) -> CollectionRef {
        CollectionRef { db: Some(self.db.clone()), key: None }
    }

    fn edit(&self, op: CueOp) -> EditCues {
        EditCues {
            drive: String::new(),
            collection: Some(self.reference()),
            tracks: TrackSelector { ids: vec![TRACK], ..Default::default() },
            edit: op,
        }
    }

    fn set(&self, hot: u8, ms: u32) -> crate::cue_edit::CueReport {
        let set = SetCue {
            hot_cue: Some(HotCue(hot)),
            at: CuePosition::Ms(ms),
            snap: false,
            loop_beats: None,
            name: None,
            color: None,
        };
        let plan = api::cues_plan(&self.edit(CueOp::Set(set)), &Ctx::silent()).unwrap();
        plan.apply(Some(&self.vault), &Ctx::silent()).unwrap()
    }

    /// The track's cues as the collection reads them: (hot cue, start).
    fn cues(&self) -> Vec<(Option<u8>, u32)> {
        let c = masterdb::open(&self.db, DEFAULT_KEY).unwrap();
        c.cues.get(&TRACK).map(|l| l.iter().map(|c| (c.hot_cue, c.start_ms)).collect()).unwrap_or_default()
    }
}

#[test]
fn a_cue_edit_is_written_over_a_backup_in_the_vault() {
    let lib = Lib::new(&writable());
    let before = lib.cues();
    assert_eq!(before, [(None, 500), (Some(0), 1000), (Some(1), 2000)]);
    let original = std::fs::read(&lib.db).unwrap();

    let report = lib.set(2, 3000);
    let w = report.collection.unwrap();
    assert_eq!((w.written, w.waiting, report.tracks_changed), (1, 0, 1));
    assert_eq!(w.count.unwrap().0, UPDATE_COUNT);
    assert!(w.count.unwrap().1 > UPDATE_COUNT);
    // The other cues are as they were.
    assert_eq!(lib.cues(), [(None, 500), (Some(0), 1000), (Some(1), 2000), (Some(2), 3000)]);
    // The backup is in the vault, the file as it was.
    let backup = w.backup.unwrap();
    assert!(backup.starts_with(lib.vault.root().join("collection/backups")));
    assert_eq!(std::fs::read(&backup).unwrap(), original);
    let done = written(&lib.vault, &lib.db).unwrap();
    assert_eq!(done.len(), 1);
    assert_eq!(done[0].what, "set hot cue C on 1 track(s)");
    assert!(staged(&lib.vault, &lib.db).unwrap().is_empty());
}

#[test]
fn edits_made_while_rekordbox_runs_wait_and_are_shown_until_written() {
    let lib = Lib::new(&writable());
    let original = std::fs::read(&lib.db).unwrap();
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    let w = lib.set(2, 3000).collection.unwrap();
    assert_eq!((w.written, w.waiting), (0, 1));
    assert!(w.why.unwrap().contains("rekordbox is open"));
    // A second one waits after it, planned on the cues as they'll be with the first.
    lib.set(3, 4000);
    assert_eq!(std::fs::read(&lib.db).unwrap(), original);
    let waiting = staged(&lib.vault, &lib.db).unwrap();
    assert_eq!(waiting.len(), 2);

    // What the player shows meanwhile.
    let c = masterdb::open(&lib.db, DEFAULT_KEY).unwrap();
    let mut cues = c.cues.clone();
    crate::cue_edit::collection::overlay(&mut cues, &c.content_ids, waiting.iter().map(|s| &s.edit));
    let shown: Vec<_> = cues[&TRACK].iter().map(|c| (c.hot_cue, c.start_ms)).collect();
    assert_eq!(shown, [(None, 500), (Some(0), 1000), (Some(1), 2000), (Some(2), 3000), (Some(3), 4000)]);

    // Once rekordbox has quit, both are written in one go, in order.
    RUNNING.with(|r| r.store(false, Ordering::Relaxed));
    let w = flush(&lib.vault, &lib.db, DEFAULT_KEY, &Ctx::silent()).unwrap();
    assert_eq!((w.written, w.waiting), (2, 0));
    assert_eq!(lib.cues(), [(None, 500), (Some(0), 1000), (Some(1), 2000), (Some(2), 3000), (Some(3), 4000)]);
    assert_eq!(written(&lib.vault, &lib.db).unwrap().len(), 2);
}

#[test]
fn undo_moves_forward_and_drops_what_waits() {
    let lib = Lib::new(&writable());
    let before = lib.cues();
    let first = lib.set(2, 3000).collection.unwrap().count.unwrap();

    let plan = undo_plan(&lib.vault, &lib.db, DEFAULT_KEY).unwrap();
    assert!(!plan.noop && !plan.waiting);
    let r = plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap();
    assert_eq!(lib.cues(), before);
    // A new change, counted after the first.
    let undo = r.write.count.unwrap();
    assert!(undo.0 == first.1 && undo.1 > first.1, "{first:?} then {undo:?}");
    // Nothing more to undo: an undo isn't undone, the first is marked undone.
    assert!(undo_plan(&lib.vault, &lib.db, DEFAULT_KEY).unwrap().noop);

    // One waiting is only dropped.
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    lib.set(4, 5000);
    let plan = undo_plan(&lib.vault, &lib.db, DEFAULT_KEY).unwrap();
    assert!(plan.waiting);
    assert!(plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap().dropped);
    assert!(staged(&lib.vault, &lib.db).unwrap().is_empty());
}

#[test]
fn an_undo_leaves_a_track_rekordbox_changed_since() {
    let lib = Lib::new(&writable());
    lib.set(2, 3000);
    // rekordbox changes a column the cues as read don't show: a memory cue's colour.
    lib.rekordbox("UPDATE djmdCue SET Color = 5 WHERE ContentID = '84935471' AND Kind = 0");
    let was = std::fs::read(&lib.db).unwrap();
    let backups = lib.backups();
    let r = undo_plan(&lib.vault, &lib.db, DEFAULT_KEY).unwrap().apply(Some(&lib.vault), &Ctx::silent()).unwrap();
    assert_eq!(r.write.warnings.len(), 1, "{:?}", r.write.warnings);
    assert!(r.write.warnings[0].contains("changed since"));
    assert!(lib.cues().contains(&(Some(2), 3000)));
    // Nothing to put back: nothing written, no backup made.
    assert_eq!((r.write.written, r.write.backup.as_ref()), (0, None));
    assert_eq!(std::fs::read(&lib.db).unwrap(), was);
    assert_eq!(lib.backups(), backups);
}

#[test]
fn cloud_library_sync_refuses_and_keeps_nothing() {
    let lib = Lib::new(&writable());
    TEST_TARGET.with(|t| *t.borrow_mut() = Some((running, None)));
    let original = std::fs::read(&lib.db).unwrap();
    let set = SetCue {
        hot_cue: Some(HotCue(2)),
        at: CuePosition::Ms(3000),
        snap: false,
        loop_beats: None,
        name: None,
        color: None,
    };
    let plan = api::cues_plan(&lib.edit(CueOp::Set(set)), &Ctx::silent()).unwrap();
    let e = plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap_err();
    assert!(e.to_string().contains("Cloud Library Sync"), "{e}");
    assert_eq!(std::fs::read(&lib.db).unwrap(), original);
    assert!(staged(&lib.vault, &lib.db).unwrap().is_empty());
}

/// With rekordbox open, an edit with Cloud Library Sync on is refused now rather than kept: it'd
/// show on the deck as made and never be written.
#[test]
fn cloud_library_sync_refuses_an_edit_that_would_wait_too() {
    let lib = Lib::new(&writable());
    let log = lib.db.parent().unwrap().parent().unwrap().join("log.log");
    std::fs::write(&log, agent_log("standalone => cloud")).unwrap();
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    let set = SetCue {
        hot_cue: Some(HotCue(2)),
        at: CuePosition::Ms(3000),
        snap: false,
        loop_beats: None,
        name: None,
        color: None,
    };
    let plan = api::cues_plan(&lib.edit(CueOp::Set(set)), &Ctx::silent()).unwrap();
    let e = plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap_err();
    assert!(e.to_string().contains("Cloud Library Sync"), "{e}");
    assert!(staged(&lib.vault, &lib.db).unwrap().is_empty());
}

#[test]
fn repair_makes_the_lists_agree() {
    let lib = Lib::new(&writable());
    let plan = repair_plan(&lib.db, DEFAULT_KEY, false).unwrap();
    assert!(plan.noop, "no track has a list to disagree yet");
    let plan = repair_plan(&lib.db, DEFAULT_KEY, true).unwrap();
    let t = &plan.tracks[0];
    assert_eq!((plan.tracks.len(), t.id.as_str(), t.name.as_str()), (1, "84935471", "Daft Punk - One More Time"));
    assert_eq!(t.changes, ["no list yet: one of 3 cue(s) is made"]);
    let was = std::fs::read(&lib.db).unwrap();
    let lists = |lib: &Lib| mw::cue_rows_at(&lib.db, DEFAULT_KEY, &["84935471"]).unwrap()[0].content_cue.clone();
    let w = plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap();
    assert_eq!((w.written, w.tracks), (1, 1));
    assert!(lists(&lib).is_some());
    assert!(repair_plan(&lib.db, DEFAULT_KEY, true).unwrap().noop);
    // A repair is undone like an edit: the list it made goes again.
    let undo = undo_plan(&lib.vault, &lib.db, DEFAULT_KEY).unwrap();
    assert!(undo.summary[0].contains("repair the cue lists of 1 track(s)"), "{:?}", undo.summary);
    undo.apply(Some(&lib.vault), &Ctx::silent()).unwrap();
    assert_eq!(lists(&lib), None);
    assert!(std::fs::read(&lib.db).unwrap() != was, "a new change, not the backup put back");
    assert!(undo_plan(&lib.vault, &lib.db, DEFAULT_KEY).unwrap().noop);
}

#[test]
fn only_the_latest_backups_are_kept_each_collection_its_own() {
    let lib = Lib::new(&writable());
    let dir = backups_of(&lib.vault, &canonical(&lib.db));
    std::fs::create_dir_all(&dir).unwrap();
    for i in 0..BACKUPS_KEPT + 3 {
        let name = format!("master.2020-01-01T0000{i:02}.000Z.db");
        std::fs::write(dir.join(&name), b"old").unwrap();
        std::fs::create_dir_all(dir.join(format!("{name}.share"))).unwrap();
    }
    // Another collection's backups, all older: never pruned by a write of this one.
    let other = backups_of(&lib.vault, Path::new("/elsewhere/master.db"));
    std::fs::create_dir_all(&other).unwrap();
    for i in 0..BACKUPS_KEPT + 3 {
        std::fs::write(other.join(format!("master.2019-01-01T0000{i:02}.000Z.db")), b"other").unwrap();
    }
    lib.set(2, 3000);
    let names = |d: &Path| -> Vec<String> {
        let mut n: Vec<String> =
            std::fs::read_dir(d).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        n.sort();
        n
    };
    let kept: Vec<String> = names(&dir).into_iter().filter(|n| n.ends_with(".db")).collect();
    assert_eq!(kept.len(), BACKUPS_KEPT);
    // The one just made is among them, and each pruned backup's share folder went with it.
    assert!(kept.iter().any(|n| !n.starts_with("master.2020")));
    assert!(!dir.join("master.2020-01-01T000000.000Z.db.share").exists());
    assert!(dir.join("master.2020-01-01T000012.000Z.db.share").exists());
    assert_eq!(names(&other).len(), BACKUPS_KEPT + 3);
}

/// The backup of a repair, which only it holds the lists of, outlives ten later writes.
#[test]
fn a_repairs_backup_outlives_later_writes() {
    let lib = Lib::new(&writable());
    repair_plan(&lib.db, DEFAULT_KEY, true).unwrap().apply(Some(&lib.vault), &Ctx::silent()).unwrap();
    let repair = written(&lib.vault, &lib.db).unwrap()[0].backup.clone();
    assert!(repair.exists());
    for i in 0..BACKUPS_KEPT as u32 + 1 {
        lib.set(2, 3000 + i);
    }
    assert!(repair.exists(), "{}", repair.display());
}

/// The track's cues as the collection reads them, every track: what a property compares.
type Shown = Vec<(u32, Vec<(Option<u8>, u32, Option<u32>, String, Option<[u8; 3]>)>)>;

fn shown(cues: &indexmap::IndexMap<u32, Vec<loclib_model::analysis::Cue>>) -> Shown {
    let mut out: Shown = cues
        .iter()
        .map(|(id, l)| {
            let mut l: Vec<_> =
                l.iter().map(|c| (c.hot_cue, c.start_ms, c.end_ms, c.comment.clone(), c.color)).collect();
            l.sort();
            (*id, l)
        })
        .filter(|(_, l)| !l.is_empty())
        .collect();
    out.sort();
    out
}

impl Lib {
    /// The collection's cues with what's waiting over them: what the player shows.
    fn shown(&self) -> Shown {
        let mut c = masterdb::open(&self.db, DEFAULT_KEY).unwrap();
        let waiting = staged(&self.vault, &self.db).unwrap();
        crate::cue_edit::collection::overlay(&mut c.cues, &c.content_ids, waiting.iter().map(|s| &s.edit));
        shown(&c.cues)
    }
}

/// Any run of cue edits of the collection, some made while rekordbox runs: none changes master.db
/// while it runs, `localUpdateCount` only rises, what's written once rekordbox quits is what the
/// player showed meanwhile, and undoing every edit puts every cue back as it was.
/// Each case writes a few encrypted copies, so they're few.
#[hegel::test(test_cases = 6)]
fn prop_collection_cue_edits_land_as_shown_and_undo_puts_them_back(tc: hegel::TestCase) {
    use crate::cue_edit::{AutoCues, CueRef, CueStyle, UpdateCue};
    use hegel::generators as gs;

    let lib = Lib::new(&writable());
    let original = lib.shown();
    let mut count = UPDATE_COUNT;
    let mut rose = |w: &CollectionWrite| {
        if let Some((was, now)) = w.count {
            assert!(was >= count && now > was, "localUpdateCount went {count} then {was} -> {now}");
            count = now;
        }
    };
    let steps = tc.draw(gs::integers::<usize>().min_value(1).max_value(5));
    for _ in 0..steps {
        let running = tc.draw(gs::booleans());
        RUNNING.with(|r| r.store(running, Ordering::Relaxed));
        let before = std::fs::read(&lib.db).unwrap();
        let hot = HotCue(tc.draw(gs::integers::<u8>().max_value(7)));
        let ms = tc.draw(gs::sampled_from(vec![0u32, 500, 1000, 2500, 4000]));
        let set = |hot_cue| SetCue {
            hot_cue,
            at: CuePosition::Ms(ms),
            snap: false,
            loop_beats: None,
            name: None,
            color: None,
        };
        let op = match tc.draw(gs::integers::<u8>().max_value(8)) {
            0 => Some(CueOp::Set(set(Some(hot)))),
            1 => Some(CueOp::Set(set(None))),
            2 => Some(CueOp::Update(UpdateCue { cue: CueRef::Hot(hot), name: Some("Named".into()), color: None })),
            3 => {
                let colour = tc.draw(gs::sampled_from(vec!["red", "aqua", "none"]));
                Some(CueOp::Update(UpdateCue { cue: CueRef::Hot(hot), name: None, color: Some(colour.into()) }))
            }
            4 => Some(CueOp::Delete { cue: if tc.draw(gs::booleans()) { CueRef::All } else { CueRef::Hot(hot) } }),
            5 => Some(CueOp::Copy { from: TrackSelector { ids: vec![TRACK], ..Default::default() } }),
            6 => Some(CueOp::Auto(AutoCues { style: CueStyle::Rekordbox, overwrite: false })),
            7 => {
                // A written edit is undone only while rekordbox is closed: refused, not kept, else.
                let plan = undo_plan(&lib.vault, &lib.db, DEFAULT_KEY).unwrap();
                match plan.apply(Some(&lib.vault), &Ctx::silent()) {
                    Ok(r) => rose(&r.write),
                    Err(e) => assert!(running && !plan.waiting, "{e}"),
                }
                None
            }
            _ => {
                let plan = apply_staged_plan(&lib.vault, &lib.db, DEFAULT_KEY).unwrap();
                rose(&plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap());
                None
            }
        };
        if let Some(op) = op {
            let mut req = lib.edit(op);
            if matches!(req.edit, CueOp::Copy { .. }) {
                req.tracks.ids = vec![205356547];
            }
            // An edit that doesn't apply (no such cue) is refused when planned.
            if let Ok(plan) = api::cues_plan(&req, &Ctx::silent()) {
                let r = plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap();
                rose(r.collection.as_ref().unwrap_or(&CollectionWrite::default()));
            }
        }
        if running {
            assert_eq!(std::fs::read(&lib.db).unwrap(), before, "master.db changed while rekordbox ran");
        }
    }

    // rekordbox quits: what's waiting is written as it was shown.
    RUNNING.with(|r| r.store(false, Ordering::Relaxed));
    let showing = lib.shown();
    let w = flush(&lib.vault, &lib.db, DEFAULT_KEY, &Ctx::silent()).unwrap();
    rose(&w);
    assert!(w.held.is_empty(), "nothing changed in rekordbox, so nothing is held: {:?}", w.held);
    assert_eq!(lib.shown(), showing);

    // Every edit undone, newest first: the cues as they were.
    for _ in 0..20 {
        let plan = undo_plan(&lib.vault, &lib.db, DEFAULT_KEY).unwrap();
        if plan.noop {
            break;
        }
        let r = plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap();
        assert!(r.write.warnings.is_empty(), "{:?}", r.write.warnings);
        rose(&r.write);
    }
    assert_eq!(lib.shown(), original);

    // Giving every track with cues a list changes no cue, and undoing that changes none either.
    let plan = repair_plan(&lib.db, DEFAULT_KEY, true).unwrap();
    if !plan.noop {
        rose(&plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap());
        assert!(repair_plan(&lib.db, DEFAULT_KEY, true).unwrap().noop);
        assert_eq!(lib.shown(), original);
        let r = undo_plan(&lib.vault, &lib.db, DEFAULT_KEY).unwrap().apply(Some(&lib.vault), &Ctx::silent()).unwrap();
        rose(&r.write);
    }
    assert!(undo_plan(&lib.vault, &lib.db, DEFAULT_KEY).unwrap().noop);
    assert_eq!(lib.shown(), original);
}

/// Another track of [`writable`]'s, with no cues.
const OTHER: u32 = 205356547;

fn set_cue(hot: Option<u8>, ms: u32) -> SetCue {
    SetCue { hot_cue: hot.map(HotCue), at: CuePosition::Ms(ms), snap: false, loop_beats: None, name: None, color: None }
}

impl Lib {
    fn collection(&self) -> masterdb::Collection {
        masterdb::open(&self.db, DEFAULT_KEY).unwrap()
    }

    /// [`TRACK`] analysed: the demo track's analysis files, beat grid and phrases, where its
    /// `AnalysisDataPath` says in rekordbox's `share` folder.
    fn analysed(&self) {
        for file in ["ANLZ0000.DAT", "ANLZ0000.EXT"] {
            let at = Path::new("PIONEER/USBANLZ/P016/0000875E").join(file);
            let to = self.db.parent().unwrap().join("share").join(&at);
            std::fs::create_dir_all(to.parent().unwrap()).unwrap();
            let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/rekordcrate/demo_tracks");
            std::fs::copy(fixtures.join(at), to).unwrap();
        }
    }
}

#[test]
fn a_plan_refuses_what_it_cant_do_and_passes_over_what_it_cant_place() {
    use crate::cue_edit::collection::plan;
    use crate::cue_edit::{AutoCues, CueEdit, CueStyle};

    // TRACK's grid runs past its end, cut short to 5s; OTHER has no grid.
    let f = writable();
    f.exec("UPDATE djmdContent SET Length = 5 WHERE ID = '84935471';");
    let lib = Lib::new(&f);
    lib.analysed();
    let c = lib.collection();
    let b: FxHashMap<String, Base> = mw::cue_rows_at(&lib.db, DEFAULT_KEY, &["84935471", "205356547"])
        .unwrap()
        .into_iter()
        .map(|c| (c.track_id, Base::Rows { rows: c.rows }))
        .collect();
    let plan = |c: &masterdb::Collection, ids: &[u32], edit: &CueEdit| plan(c, ids, edit, &b);
    let set = CueEdit::Set(set_cue(Some(2), 3000));
    assert!(plan(&c, &[], &set).unwrap_err().to_string().contains("no tracks selected"));
    assert!(plan(&c, &[TRACK, OTHER], &set).unwrap_err().to_string().contains("2 tracks selected; pick one"));

    let auto = CueEdit::Auto(AutoCues { style: CueStyle::Rekordbox, overwrite: false });
    let p = plan(&c, &[TRACK, OTHER], &auto).unwrap();
    assert!(p.tracks.is_empty(), "{:?}", p.tracks);
    assert_eq!(p.warnings.len(), 2, "{:?}", p.warnings);
    assert!(p.warnings.iter().any(|w| w.contains("past the end")), "{:?}", p.warnings);
    assert!(p.warnings.iter().any(|w| w.contains("has no beat grid")), "{:?}", p.warnings);

    // A track the edit leaves as it is isn't in the plan (OTHER has no cues to delete).
    let p = plan(&c, &[TRACK, OTHER], &CueEdit::Delete(crate::cue_edit::CueRef::All)).unwrap();
    assert_eq!(p.tracks.len(), 1);

    // A copy leaves out the track it's from.
    let p = plan(&c, &[TRACK, OTHER], &CueEdit::Copy { from: TRACK }).unwrap();
    assert_eq!(p.tracks.len(), 1);

    // A memory cue's colour isn't written: refused, even where the cue has that colour already.
    let coloured = SetCue { color: Some("red".into()), ..set_cue(None, 500) };
    let recolour = crate::cue_edit::UpdateCue {
        cue: crate::cue_edit::CueRef::Memory(CuePosition::Ms(500)),
        name: None,
        color: Some("red".into()),
    };
    for edit in [CueEdit::Set(coloured.clone()), CueEdit::SetMany(vec![coloured]), CueEdit::Update(recolour)] {
        let e = plan(&c, &[TRACK], &edit).unwrap_err();
        assert!(e.to_string().contains("memory cue's colour"), "{e}");
    }
}

#[test]
fn a_waiting_edit_of_a_track_the_collection_lacks_shows_nothing() {
    use crate::cue_edit::{CollectionCueEdit, CollectionTrack, CueChange, CueRef};

    let lib = Lib::new(&writable());
    let c = lib.collection();
    let mut cues = c.cues.clone();
    let gone = CollectionTrack {
        id: "gone".into(),
        name: "Gone".into(),
        after: Vec::new(),
        base: Base::Rows { rows: Vec::new() },
        grid: None,
        held: None,
    };
    let edit = CollectionCueEdit { tracks: vec![gone], change: CueChange::Delete(CueRef::All), from: None };
    crate::cue_edit::collection::overlay(&mut cues, &c.content_ids, [&edit]);
    assert_eq!(shown(&cues), shown(&c.cues));
}

impl Lib {
    /// What rekordbox does meanwhile: `sql` run on master.db, outside any write from here.
    fn rekordbox(&self, sql: &str) {
        let dir = tempfile::tempdir().unwrap();
        let plain = dir.path().join("plain.db");
        std::fs::write(&plain, loclib_rekordbox_db::test_util::plain(&self.db)).unwrap();
        rusqlite::Connection::open(&plain).unwrap().execute_batch(sql).unwrap();
        let bytes = std::fs::read(&plain).unwrap();
        std::fs::write(&self.db, codec(DEFAULT_KEY).encrypt(&bytes).unwrap()).unwrap();
    }

    /// The backups in the vault, by name.
    fn backups(&self) -> Vec<String> {
        let Ok(dir) = std::fs::read_dir(folder(&self.vault).join("backups")) else { return Vec::new() };
        let mut names: Vec<String> = dir.map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        names.sort();
        names
    }

    /// `op` on `tracks`, planned and applied: written now, or waiting while rekordbox runs.
    fn apply(&self, tracks: &[u32], op: CueOp) -> crate::cue_edit::CueReport {
        let mut req = self.edit(op);
        req.tracks.ids = tracks.to_vec();
        api::cues_plan(&req, &Ctx::silent()).unwrap().apply(Some(&self.vault), &Ctx::silent()).unwrap()
    }

    /// The cues of track `id` as the collection reads them: (hot cue, start, name).
    fn cues_of(&self, id: u32) -> Vec<(Option<u8>, u32, String)> {
        let c = self.collection();
        c.cues
            .get(&id)
            .map(|l| l.iter().map(|c| (c.hot_cue, c.start_ms, c.comment.clone())).collect())
            .unwrap_or_default()
    }
}

/// A rename of hot cue A, the correctness review's case.
fn rename_a(name: &str) -> CueOp {
    use crate::cue_edit::{CueRef, UpdateCue};
    CueOp::Update(UpdateCue { cue: CueRef::Hot(HotCue(0)), name: Some(name.into()), color: None })
}

/// An edit waiting while rekordbox changed the same cue is held back, never written over it; what
/// changed is said, and it stays held (shown as not written) until dropped.
#[test]
fn a_waiting_edit_is_held_back_where_rekordbox_changed_the_track_since() {
    let lib = Lib::new(&writable());
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    lib.apply(&[TRACK], rename_a("pr780 renamed"));
    // The DJ renames and moves hot cue A in rekordbox meanwhile.
    lib.rekordbox("UPDATE djmdCue SET Comment = 'named in rekordbox later', InMsec = 2025 WHERE ID = 'c1'");
    RUNNING.with(|r| r.store(false, Ordering::Relaxed));
    let was = std::fs::read(&lib.db).unwrap();

    let w = flush(&lib.vault, &lib.db, DEFAULT_KEY, &Ctx::silent()).unwrap();
    assert_eq!((w.written, w.tracks, w.waiting), (0, 0, 1));
    assert_eq!(w.held.len(), 1, "{:?}", w.held);
    assert!(
        w.held[0].contains("changed in rekordbox since: hot cue A at 0:01.000 changed (InMsec, Comment)"),
        "{:?}",
        w.held
    );
    assert_eq!(std::fs::read(&lib.db).unwrap(), was, "nothing written over it");
    assert!(lib.cues_of(TRACK).contains(&(Some(0), 2025, "named in rekordbox later".into())));
    // Still held at the next write, which writes another edit made since, and shown as rekordbox has it.
    lib.apply(&[OTHER], CueOp::Set(set_cue(Some(0), 1000)));
    let next = flush(&lib.vault, &lib.db, DEFAULT_KEY, &Ctx::silent()).unwrap();
    assert_eq!(next.held, w.held);
    assert_eq!(lib.cues_of(OTHER), [(Some(0), 1000, String::new())]);
    assert_eq!(lib.shown(), shown(&lib.collection().cues));
    // Dropped, it's gone.
    let plan = undo_plan(&lib.vault, &lib.db, DEFAULT_KEY).unwrap();
    assert!(plan.waiting && plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap().dropped);
    assert!(staged(&lib.vault, &lib.db).unwrap().is_empty());
}

/// Tierney's track 250392: two first-bar memory cues a few ms apart. A waiting delete of the one at
/// 15 ms, after rekordbox's analysis removed it, doesn't take the 24 ms one next to it.
#[test]
fn a_waiting_delete_never_takes_the_cue_next_to_one_rekordbox_removed() {
    use crate::cue_edit::CueRef;
    let lib = Lib::new(&writable());
    lib.rekordbox(
        "INSERT INTO djmdCue (ID, ContentID, ContentUUID, InMsec, OutMsec, Kind, ColorTableIndex, Comment) VALUES \
         ('m15', '84935471', 'uuid-84935471', 15, -1, 0, 0, '1.1Bars'), \
         ('m24', '84935471', 'uuid-84935471', 24, -1, 0, 0, '1.1Bars')",
    );
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    lib.apply(&[TRACK], CueOp::Delete { cue: CueRef::Memory(CuePosition::Ms(15)) });
    lib.rekordbox("DELETE FROM djmdCue WHERE ID = 'm15'");
    RUNNING.with(|r| r.store(false, Ordering::Relaxed));

    let w = flush(&lib.vault, &lib.db, DEFAULT_KEY, &Ctx::silent()).unwrap();
    assert_eq!((w.written, w.held.len()), (0, 1), "{:?}", w.held);
    assert!(w.held[0].contains("memory cue at 0:00.015 deleted"), "{:?}", w.held);
    assert!(lib.cues_of(TRACK).contains(&(None, 24, "1.1Bars".into())));
}

/// An edit of two tracks, one of them changed in rekordbox since: the other is written, the
/// changed one held back, and the counts say exactly that.
#[test]
fn the_tracks_of_an_edit_rekordbox_left_alone_are_written_and_the_rest_held() {
    use crate::cue_edit::CueRef;
    let lib = Lib::new(&writable());
    lib.apply(&[OTHER], CueOp::Set(set_cue(Some(0), 1000)));
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    let r = lib.apply(&[TRACK, OTHER], CueOp::Delete { cue: CueRef::All });
    assert_eq!(r.tracks_changed, 0, "waiting, not written");
    lib.rekordbox("UPDATE djmdCue SET Comment = 'kept' WHERE ContentID = '205356547'");
    RUNNING.with(|r| r.store(false, Ordering::Relaxed));

    let w = flush(&lib.vault, &lib.db, DEFAULT_KEY, &Ctx::silent()).unwrap();
    assert_eq!((w.written, w.tracks, w.waiting, w.held.len()), (1, 1, 1, 1), "{w:?}");
    assert!(w.held[0].contains("Floorplan"), "{:?}", w.held);
    assert!(lib.cues_of(TRACK).is_empty());
    assert_eq!(lib.cues_of(OTHER), [(Some(0), 1000, "kept".into())]);
    // What's left waiting is the held track alone; what was written can be undone.
    let left = staged(&lib.vault, &lib.db).unwrap();
    assert_eq!(left[0].edit.tracks.len(), 1);
    assert!(left[0].edit.tracks[0].held.is_some());
    assert_eq!(written(&lib.vault, &lib.db).unwrap().last().unwrap().after.len(), 1);
}

/// A second edit planned on a waiting one is written with it in one go, on what the first left;
/// held back with it when the first is.
#[test]
fn an_edit_planned_on_a_waiting_one_goes_with_it() {
    let lib = Lib::new(&writable());
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    lib.apply(&[TRACK], rename_a("first"));
    lib.apply(&[TRACK], CueOp::Set(set_cue(Some(2), 3000)));
    let waiting = staged(&lib.vault, &lib.db).unwrap();
    assert_eq!(waiting[1].edit.tracks[0].base, Base::Waiting { edit: waiting[0].id.clone() });
    lib.rekordbox("UPDATE djmdCue SET Comment = 'rekordbox' WHERE ID = 'c3'");
    RUNNING.with(|r| r.store(false, Ordering::Relaxed));

    let w = flush(&lib.vault, &lib.db, DEFAULT_KEY, &Ctx::silent()).unwrap();
    assert_eq!((w.written, w.held.len()), (0, 2), "{:?}", w.held);
    assert!(w.held[1].contains("the edit it was planned after is held back"), "{:?}", w.held);
    assert!(!lib.cues_of(TRACK).iter().any(|c| c.0 == Some(2)));
}

/// An edit placed by beat waits on the grid it was planned on: analysed again since, it's held.
#[test]
fn an_edit_placed_by_beat_is_held_once_the_grid_is_analysed_again() {
    let lib = Lib::new(&writable());
    lib.analysed();
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    let by_beat = SetCue { at: CuePosition::Beat(5), ..set_cue(Some(2), 0) };
    lib.apply(&[TRACK], CueOp::Set(by_beat));
    assert!(staged(&lib.vault, &lib.db).unwrap()[0].edit.tracks[0].grid.is_some());
    let dat = lib.db.parent().unwrap().join("share/PIONEER/USBANLZ/P016/0000875E/ANLZ0000.DAT");
    let mut bytes = std::fs::read(&dat).unwrap();
    *bytes.last_mut().unwrap() ^= 1;
    std::fs::write(&dat, bytes).unwrap();
    RUNNING.with(|r| r.store(false, Ordering::Relaxed));

    let w = flush(&lib.vault, &lib.db, DEFAULT_KEY, &Ctx::silent()).unwrap();
    assert_eq!((w.written, w.held.len()), (0, 1), "{:?}", w.held);
    assert!(w.held[0].contains("beat grid was analysed again"), "{:?}", w.held);
}

/// An edit applied after its tracks changed is refused as stale, as `*.apply` promises, and kept
/// nowhere.
#[test]
fn an_edit_applied_after_its_track_changed_is_stale() {
    let lib = Lib::new(&writable());
    let plan = api::cues_plan(&lib.edit(rename_a("late")), &Ctx::silent()).unwrap();
    lib.rekordbox("UPDATE djmdCue SET Comment = 'rekordbox' WHERE ID = 'c1'");
    let was = std::fs::read(&lib.db).unwrap();
    let e = plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap_err();
    assert!(matches!(e, Error::StalePlan(_)), "{e}");
    assert!(e.to_string().contains("hot cue A at 0:01.000 changed (Comment)"), "{e}");
    assert_eq!(std::fs::read(&lib.db).unwrap(), was);
    assert!(staged(&lib.vault, &lib.db).unwrap().is_empty());
}

/// A written edit is undone only with rekordbox closed: refused while it runs, not kept waiting.
#[test]
fn a_written_edit_is_undone_only_while_rekordbox_is_closed() {
    let lib = Lib::new(&writable());
    lib.set(2, 3000);
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    let plan = undo_plan(&lib.vault, &lib.db, DEFAULT_KEY).unwrap();
    assert!(!plan.waiting);
    let e = plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap_err();
    assert!(e.to_string().contains("rekordbox is open"), "{e}");
    assert!(staged(&lib.vault, &lib.db).unwrap().is_empty());
    assert!(lib.cues().contains(&(Some(2), 3000)));
}

/// While rekordbox's agent runs, or rekordbox starts while the write is made, the edits wait.
#[test]
fn edits_wait_for_the_agent_and_for_a_rekordbox_that_starts_meanwhile() {
    thread_local! {
        static LOOKS: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
    }
    fn agent() -> Option<Running> {
        Some(Running { rekordbox: false, agent: true })
    }
    /// rekordbox starts after the first look.
    fn starts() -> Option<Running> {
        let n = LOOKS.with(|l| l.replace(l.get() + 1));
        Some(Running { rekordbox: n > 0, agent: false })
    }

    let lib = Lib::new(&writable());
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    lib.set(2, 3000);
    RUNNING.with(|r| r.store(false, Ordering::Relaxed));
    let original = std::fs::read(&lib.db).unwrap();
    let log = TEST_TARGET.with(|t| t.borrow().clone().unwrap().1);
    TEST_TARGET.with(|t| *t.borrow_mut() = Some((agent, log.clone())));
    let w = flush(&lib.vault, &lib.db, DEFAULT_KEY, &Ctx::silent()).unwrap();
    assert_eq!((w.written, w.waiting), (0, 1));
    assert!(w.why.unwrap().contains("agent"));

    TEST_TARGET.with(|t| *t.borrow_mut() = Some((starts, log)));
    let w = flush(&lib.vault, &lib.db, DEFAULT_KEY, &Ctx::silent()).unwrap();
    assert_eq!((w.written, w.waiting), (0, 1));
    assert!(w.why.unwrap().contains("rekordbox is open"));
    assert_eq!(std::fs::read(&lib.db).unwrap(), original);
}

#[test]
fn an_undo_of_nothing_does_nothing_and_one_written_meanwhile_is_stale() {
    let lib = Lib::new(&writable());
    let plan = undo_plan(&lib.vault, &lib.db, DEFAULT_KEY).unwrap();
    assert!(plan.noop);
    let r = plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap();
    assert!(!r.dropped && r.write == CollectionWrite::default());

    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    lib.set(2, 3000);
    let plan = undo_plan(&lib.vault, &lib.db, DEFAULT_KEY).unwrap();
    assert!(plan.waiting);
    RUNNING.with(|r| r.store(false, Ordering::Relaxed));
    flush(&lib.vault, &lib.db, DEFAULT_KEY, &Ctx::silent()).unwrap();
    let e = plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap_err();
    assert!(e.to_string().contains("written meanwhile"), "{e}");
}

/// A cue edit that changes nothing is neither written nor kept waiting, whether rekordbox runs or
/// not: no backup, nothing in the written log, master.db as it was.
#[test]
fn a_cue_edit_that_changes_nothing_writes_and_keeps_nothing() {
    let lib = Lib::new(&writable());
    let was = std::fs::read(&lib.db).unwrap();
    let (_, _, name) = lib.cues_of(TRACK).into_iter().find(|c| c.0 == Some(0)).unwrap();
    for running in [false, true] {
        RUNNING.with(|r| r.store(running, Ordering::Relaxed));
        let plan = api::cues_plan(&lib.edit(rename_a(&name)), &Ctx::silent()).unwrap();
        assert!(plan.noop, "running: {running}");
        let r = plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap();
        assert_eq!((r.tracks_changed, r.collection, r.undo_copy), (0, None, None), "running: {running}");
    }
    assert_eq!(std::fs::read(&lib.db).unwrap(), was);
    assert!(staged(&lib.vault, &lib.db).unwrap().is_empty());
    assert!(written(&lib.vault, &lib.db).unwrap().is_empty());
    assert_eq!(lib.backups(), Vec::<String>::new());
}

/// Writing needs a vault for its backups: the one named when none is given.
#[test]
fn a_write_keeps_its_backups_in_the_vault_named() {
    let lib = Lib::new(&writable());
    assert_eq!(vault_for(None).unwrap().root(), lib.vault.root());
    crate::api::THREAD_VAULT_ROOT.with(|r| *r.borrow_mut() = None);
    if crate::api::vault_root().is_none() {
        assert!(vault_for(None).unwrap_err().to_string().contains("needs locallibrary's vault"));
    }
}

/// The API's collection plans name the collection by a [`CollectionRef`].
#[test]
fn the_api_plans_repair_apply_and_undo_of_the_collection_named() {
    let lib = Lib::new(&writable());
    let r = lib.reference();
    assert_eq!(api::collection_repair_plan(&r, true).unwrap().tracks.len(), 1);
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    lib.set(2, 3000);
    assert_eq!(api::collection_apply_plan(&lib.vault, &r).unwrap().edits, ["set hot cue C on 1 track(s)"]);
    assert!(api::collection_undo_plan(&lib.vault, &r).unwrap().waiting);
}

/// A cue edit of the collection is planned over what's waiting,
/// with or without a vault, and a copy is from one track.
#[test]
fn collection_cue_edits_are_planned_over_what_waits() {
    use crate::cue_edit::{AutoCues, CueStyle};

    let lib = Lib::new(&writable());
    let auto = lib.edit(CueOp::Auto(AutoCues { style: CueStyle::FirstCue, overwrite: false }));
    let plan = api::cues_plan(&auto, &Ctx::silent()).unwrap();
    // Its analysis file is named but isn't there: said, not taken for no grid.
    assert!(plan.tracks.is_empty() && plan.warnings[0].contains("beat grid can't be read"), "{:?}", plan.warnings);

    let both = TrackSelector { ids: vec![TRACK, OTHER], ..Default::default() };
    let mut copy = lib.edit(CueOp::Copy { from: both });
    copy.tracks.ids = vec![OTHER];
    let e = api::cues_plan(&copy, &Ctx::silent()).unwrap_err();
    assert!(e.to_string().contains("copy from one track (2 selected)"), "{e}");

    crate::api::THREAD_VAULT_ROOT.with(|r| *r.borrow_mut() = None);
    if crate::api::vault_root().is_none() {
        let set = lib.edit(CueOp::Set(set_cue(Some(2), 3000)));
        assert_eq!(api::cues_plan(&set, &Ctx::silent()).unwrap().tracks.len(), 1);
    }
}

/// Rows are the same whatever their order, and any column changed counts, said as a DJ would.
#[test]
fn cue_rows_compare_by_every_column_in_any_order() {
    use crate::cue_edit::collection::{changes, same_rows};
    use serde_json::json;
    let row = |id: &str, kind: i64, ms: (i64, i64), comment: &str| -> Row {
        let col = |n: &str, v| (n.to_string(), v);
        vec![
            col("ID", json!(id)),
            col("Kind", json!(kind)),
            col("InMsec", json!(ms.0)),
            col("OutMsec", json!(ms.1)),
            col("Comment", json!(comment)),
        ]
    };
    let was = vec![row("1", 1, (1000, -1), "Drop"), row("2", 0, (500, -1), ""), row("3", 0, (2000, 4000), "")];
    let reordered = vec![was[2].clone(), was[0].clone(), was[1].clone()];
    assert!(same_rows(&was, &reordered));
    assert_eq!(changes(&was, &reordered), None);

    let mut now = vec![row("1", 1, (1000, -1), "Drop it"), row("4", 2, (3000, -1), "")];
    now[0].push(("Color".into(), json!(5)));
    assert_eq!(
        changes(&was, &now).unwrap(),
        "hot cue A at 0:01.000 changed (Comment, Color); memory cue at 0:00.500 deleted; memory loop at 0:02.000 deleted; \
         hot cue B at 0:03.000 added"
    );
    // The same cues stored again under new IDs.
    let again = vec![row("9", 1, (1000, -1), "Drop"), row("8", 0, (500, -1), ""), row("7", 0, (2000, 4000), "")];
    assert!(changes(&was, &again).unwrap().contains("added"));
    // The same row twice, stored once: the rows differ, no cue does.
    let twice = vec![was[0].clone(), was[0].clone()];
    assert_eq!(changes(&twice, &was[..1]).unwrap(), "its cue rows were stored again");
}

/// A write killed right after `master.db` was swapped is finished by the next one: remembered once,
/// no longer waiting, never written again, and its undo puts back the cues as they were.
#[test]
fn a_write_cut_short_after_the_swap_is_finished_by_the_next() {
    let lib = Lib::new(&writable());
    let original = lib.cues_of(TRACK);
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    lib.apply(&[TRACK], rename_a("cut short"));
    RUNNING.with(|r| r.store(false, Ordering::Relaxed));
    CUT.set(Some(Cut::AfterSwap));
    assert!(flush(&lib.vault, &lib.db, DEFAULT_KEY, &Ctx::silent()).is_err());
    CUT.set(None);
    assert!(writing_path(&lib.vault, &canonical(&lib.db)).exists());
    assert_eq!(staged(&lib.vault, &lib.db).unwrap().len(), 1, "the vault's files weren't written");
    let swapped = std::fs::read(&lib.db).unwrap();
    assert!(lib.cues_of(TRACK).contains(&(Some(0), 1000, "cut short".into())));

    let w = flush(&lib.vault, &lib.db, DEFAULT_KEY, &Ctx::silent()).unwrap();
    assert_eq!((w.written, w.waiting), (0, 0), "{w:?}");
    assert_eq!(std::fs::read(&lib.db).unwrap(), swapped, "not written again");
    assert!(!writing_path(&lib.vault, &canonical(&lib.db)).exists());
    let done = written(&lib.vault, &lib.db).unwrap();
    assert_eq!(done.len(), 1);
    assert!(done[0].backup.starts_with(folder(&lib.vault).join("backups")), "{:?}", done[0].backup);

    undo_plan(&lib.vault, &lib.db, DEFAULT_KEY).unwrap().apply(Some(&lib.vault), &Ctx::silent()).unwrap();
    assert_eq!(lib.cues_of(TRACK), original);
}

/// A write killed before the swap left `master.db` as it was: the next one forgets it and writes
/// the edit, once.
#[test]
fn a_write_cut_short_before_the_swap_is_made_by_the_next() {
    let lib = Lib::new(&writable());
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    lib.apply(&[TRACK], rename_a("once"));
    RUNNING.with(|r| r.store(false, Ordering::Relaxed));
    let was = std::fs::read(&lib.db).unwrap();
    CUT.set(Some(Cut::BeforeSwap));
    assert!(flush(&lib.vault, &lib.db, DEFAULT_KEY, &Ctx::silent()).is_err());
    CUT.set(None);
    assert_eq!(std::fs::read(&lib.db).unwrap(), was);
    assert!(writing_path(&lib.vault, &canonical(&lib.db)).exists());

    let w = flush(&lib.vault, &lib.db, DEFAULT_KEY, &Ctx::silent()).unwrap();
    assert_eq!((w.written, w.waiting), (1, 0), "{w:?}");
    assert_eq!(written(&lib.vault, &lib.db).unwrap().len(), 1);
    assert!(lib.cues_of(TRACK).contains(&(Some(0), 1000, "once".into())));
    assert!(!writing_path(&lib.vault, &canonical(&lib.db)).exists());
}

/// The same collection named another way (through a link) is the same collection: an edit made
/// through one name is waiting, and written, under the other.
#[cfg(unix)]
#[test]
fn a_collection_is_known_by_its_canonical_path() {
    let lib = Lib::new(&writable());
    let link = lib.db.parent().unwrap().parent().unwrap().join("linked");
    std::os::unix::fs::symlink(lib.db.parent().unwrap(), &link).unwrap();
    let through = link.join("master.db");
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    let mut req = lib.edit(rename_a("linked"));
    req.collection = Some(CollectionRef { db: Some(through.clone()), key: None });
    api::cues_plan(&req, &Ctx::silent()).unwrap().apply(Some(&lib.vault), &Ctx::silent()).unwrap();
    assert_eq!(staged(&lib.vault, &lib.db).unwrap().len(), 1);
    assert_eq!(staged(&lib.vault, &through).unwrap()[0].db, canonical(&lib.db));
    RUNNING.with(|r| r.store(false, Ordering::Relaxed));
    assert_eq!(flush(&lib.vault, &lib.db, DEFAULT_KEY, &Ctx::silent()).unwrap().written, 1);
}

/// An edit made with another key waits for it, said, and so do edits of a collection that isn't
/// there now (its volume unmounted, say), until it's back or they're dropped.
#[test]
fn edits_wait_for_their_own_key_and_for_their_collection() {
    let lib = Lib::new(&writable());
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    lib.set(2, 3000);
    RUNNING.with(|r| r.store(false, Ordering::Relaxed));
    let mut all = all_staged(&lib.vault).unwrap();
    all[0].key = key_id("another key");
    let mut gone = all[0].clone();
    gone.id = "gone".into();
    gone.db = lib.db.parent().unwrap().join("moved/master.db");
    all.push(gone);
    save(&staged_path(&lib.vault), &all).unwrap();

    let w = flush(&lib.vault, &lib.db, DEFAULT_KEY, &Ctx::silent()).unwrap();
    assert_eq!((w.written, w.waiting), (0, 1), "{w:?}");
    assert!(w.warnings.iter().any(|n| n.contains("made with another key")), "{:?}", w.warnings);
    assert!(w.warnings.iter().any(|n| n.contains("moved/master.db, which isn't there now")), "{:?}", w.warnings);
    let moved = lib.db.parent().unwrap().join("moved/master.db");
    assert_eq!(staged(&lib.vault, &moved).unwrap().iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["gone"]);
    assert_eq!(all_staged(&lib.vault).unwrap().len(), 2);
    assert_ne!(key_id(DEFAULT_KEY), key_id("another key"));
    assert!(!std::fs::read_to_string(staged_path(&lib.vault)).unwrap().contains(DEFAULT_KEY));
}

/// The vault's collection files are its owner's only: they name tracks and the cues they had.
#[cfg(unix)]
#[test]
fn the_stores_collection_files_are_private() {
    use std::os::unix::fs::PermissionsExt;
    let lib = Lib::new(&writable());
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    lib.set(2, 3000);
    RUNNING.with(|r| r.store(false, Ordering::Relaxed));
    flush(&lib.vault, &lib.db, DEFAULT_KEY, &Ctx::silent()).unwrap();
    for f in [staged_path(&lib.vault), written_path(&lib.vault)] {
        assert_eq!(std::fs::metadata(&f).unwrap().permissions().mode() & 0o777, 0o600, "{}", f.display());
    }
}

/// A write waiting on another's lock says so first.
#[test]
fn a_write_waiting_for_the_lock_says_so() {
    let lib = Lib::new(&writable());
    let said = std::sync::Mutex::new(Vec::new());
    let progress = |e: &crate::progress::Event| {
        if let crate::progress::Event::Warning { message } = e {
            said.lock().unwrap().push(message.clone());
        }
    };
    let ctx = Ctx::new(&progress, Default::default());
    let held = lock(&lib.vault, &ctx).unwrap();
    std::thread::scope(|s| {
        let waiting = s.spawn(|| lock(&lib.vault, &ctx).map(drop));
        let until = std::time::Instant::now() + std::time::Duration::from_secs(10);
        while said.lock().unwrap().is_empty() && std::time::Instant::now() < until {
            std::thread::yield_now();
        }
        drop(held);
        waiting.join().unwrap().unwrap();
    });
    assert_eq!(*said.lock().unwrap(), ["waiting for another write of rekordbox's collection"]);
}

/// Runs `op` while another thread holds the vault's lock, freeing it once `op` says it waits, and
/// checks that `op` had changed none of the vault's collection files by then.
fn while_locked<T>(lib: &Lib, op: impl FnOnce(&Ctx<'_>) -> T) -> T {
    let files = || [staged_path(&lib.vault), written_path(&lib.vault)].map(|p| std::fs::read(p).ok());
    let before = files();
    let (held, is_held) = std::sync::mpsc::channel();
    let (free, is_free) = std::sync::mpsc::channel::<()>();
    let seen = std::sync::Mutex::new(None);
    let progress = |e: &crate::progress::Event| {
        let mut seen = seen.lock().unwrap();
        if let crate::progress::Event::Warning { message } = e
            && message == "waiting for another write of rekordbox's collection"
            && seen.is_none()
        {
            *seen = Some(files());
            free.send(()).unwrap();
        }
    };
    let ctx = Ctx::new(&progress, Default::default());
    let out = std::thread::scope(|s| {
        s.spawn(move || {
            let taken = lock(&lib.vault, &Ctx::silent()).unwrap();
            held.send(()).unwrap();
            let _ = is_free.recv();
            drop(taken);
        });
        is_held.recv().unwrap();
        // Frees the lock when `op` is done, should it never have waited for it, or panicked.
        struct Free<'a>(&'a std::sync::mpsc::Sender<()>);
        impl Drop for Free<'_> {
            fn drop(&mut self) {
                let _ = self.0.send(());
            }
        }
        let _free = Free(&free);
        op(&ctx)
    });
    assert_eq!(seen.into_inner().unwrap(), Some(before), "it didn't wait for the lock before changing the vault");
    out
}

/// Every change to the edits waiting and the writes made waits for the vault's lock first: staging
/// an edit, dropping one, writing what waits, undoing a write and a repair.
#[test]
fn every_change_to_the_vault_waits_for_its_lock() {
    let lib = Lib::new(&writable());
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    lib.set(2, 3000);
    RUNNING.with(|r| r.store(false, Ordering::Relaxed));
    let db = canonical(&lib.db);
    let first = staged(&lib.vault, &db).unwrap().remove(0);
    let id = while_locked(&lib, |ctx| stage(&lib.vault, &db, DEFAULT_KEY, first.edit.clone(), ctx).unwrap());
    assert!(while_locked(&lib, |ctx| drop_staged(&lib.vault, &db, &id, ctx).unwrap()).is_some());
    assert_eq!(while_locked(&lib, |ctx| flush(&lib.vault, &db, DEFAULT_KEY, ctx).unwrap()).tracks, 1);
    let undo = undo_plan(&lib.vault, &db, DEFAULT_KEY).unwrap();
    assert!(!while_locked(&lib, |ctx| undo.apply(Some(&lib.vault), ctx).unwrap()).dropped);
    let repair = repair_plan(&lib.db, DEFAULT_KEY, true).unwrap();
    while_locked(&lib, |ctx| repair.apply(Some(&lib.vault), ctx).unwrap());
}

/// A cue edit's plan says every edit waiting that's written with it.
#[test]
fn a_cue_edits_plan_names_the_edits_written_with_it() {
    let lib = Lib::new(&writable());
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    lib.set(2, 3000);
    RUNNING.with(|r| r.store(false, Ordering::Relaxed));
    let plan = api::cues_plan(&lib.edit(rename_a("now")), &Ctx::silent()).unwrap();
    assert!(
        plan.summary.iter().any(|l| l.starts_with("also written with it: set hot cue C on 1 track(s) (made ")),
        "{:?}",
        plan.summary
    );
}

/// The plan of writing what waits names the tracks it would hold back, and is stale once another
/// edit waits.
#[test]
fn the_apply_plan_says_what_it_holds_back_and_goes_stale() {
    let lib = Lib::new(&writable());
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    lib.apply(&[TRACK], rename_a("waiting"));
    lib.rekordbox("UPDATE djmdCue SET Comment = 'rekordbox' WHERE ID = 'c1'");
    RUNNING.with(|r| r.store(false, Ordering::Relaxed));
    let plan = apply_staged_plan(&lib.vault, &lib.db, DEFAULT_KEY).unwrap();
    assert!(plan.noop);
    assert_eq!(plan.held.len(), 1, "{:?}", plan.held);
    assert!(plan.summary.iter().any(|l| l.starts_with("not written: ")), "{:?}", plan.summary);

    let plan = apply_staged_plan(&lib.vault, &lib.db, DEFAULT_KEY).unwrap();
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    lib.set(2, 3000);
    RUNNING.with(|r| r.store(false, Ordering::Relaxed));
    let e = plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap_err();
    assert!(matches!(e, Error::StalePlan(_)), "{e}");
}

/// A copy lands on the same beats of the target's own grid, as another file of the same recording
/// starts elsewhere (Paparazzi's two files, first downbeats 147 ms apart); by time, said, where a
/// track has no grid.
#[test]
fn a_copy_lands_on_the_same_beats_of_the_targets_grid() {
    let f = writable();
    f.exec("UPDATE djmdContent SET AnalysisDataPath = '/PIONEER/USBANLZ/P016/00000001/ANLZ0000.DAT' WHERE ID = '205356547';");
    let lib = Lib::new(&f);
    lib.analysed();
    let share = lib.db.parent().unwrap().join("share/PIONEER/USBANLZ/P016");
    let dat = std::fs::read(share.join("0000875E/ANLZ0000.DAT")).unwrap();
    let beats = crate::anlz::beat_grid(&dat).unwrap();
    let later: Vec<_> = beats.iter().map(|b| loclib_model::analysis::Beat { time_ms: b.time_ms + 147, ..*b }).collect();
    std::fs::create_dir_all(share.join("00000001")).unwrap();
    std::fs::write(share.join("00000001/ANLZ0000.DAT"), loclib_anlz::write_beat_grid(&dat, &later).unwrap()).unwrap();

    let copy = || CueOp::Copy { from: TrackSelector { ids: vec![TRACK], ..Default::default() } };
    let plan = api::cues_plan(
        &EditCues { tracks: TrackSelector { ids: vec![OTHER], ..Default::default() }, ..lib.edit(copy()) },
        &Ctx::silent(),
    )
    .unwrap();
    assert!(plan.warnings.is_empty(), "{:?}", plan.warnings);
    plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap();
    let starts: Vec<u32> = lib.cues_of(OTHER).iter().map(|c| c.1).collect();
    let mut want: Vec<u32> = lib.cues_of(TRACK).iter().map(|c| c.1 + 147).collect();
    want.sort();
    let mut got = starts.clone();
    got.sort();
    assert_eq!(got, want);

    // Onto a track with no grid: by time, and said.
    let plan = api::cues_plan(
        &EditCues { tracks: TrackSelector { ids: vec![4], ..Default::default() }, ..lib.edit(copy()) },
        &Ctx::silent(),
    )
    .unwrap();
    assert!(
        plan.warnings.iter().any(|w| w.contains("copied by time, not by beat: it has no beat grid")),
        "{:?}",
        plan.warnings
    );
}

/// A grid rekordbox analysed but that can't be read (damaged, or still downloading) is said, not
/// taken for no grid: an edit by beat is refused, auto cues pass the track over saying why.
#[test]
fn a_grid_that_cant_be_read_is_said() {
    use crate::cue_edit::{AutoCues, CueStyle};
    let lib = Lib::new(&writable());
    lib.analysed();
    let dat = lib.db.parent().unwrap().join("share/PIONEER/USBANLZ/P016/0000875E/ANLZ0000.DAT");
    std::fs::write(&dat, b"PMAI damaged").unwrap();
    let by_beat = SetCue { at: CuePosition::Beat(5), ..set_cue(Some(2), 0) };
    let e = api::cues_plan(&lib.edit(CueOp::Set(by_beat)), &Ctx::silent()).unwrap_err();
    assert!(e.to_string().contains("beat grid can't be read from"), "{e}");
    let auto = api::cues_plan(
        &lib.edit(CueOp::Auto(AutoCues { style: CueStyle::Rekordbox, overwrite: false })),
        &Ctx::silent(),
    )
    .unwrap();
    assert!(auto.warnings.iter().any(|w| w.contains("beat grid can't be read from")), "{:?}", auto.warnings);
    // By time it's fine.
    assert!(api::cues_plan(&lib.edit(CueOp::Set(set_cue(Some(2), 3000))), &Ctx::silent()).is_ok());
}

/// Two memory cues as far either side of the position deleted: the one written gone is the one the
/// plan showed gone, whatever order the rows are stored in.
#[test]
fn a_tie_deletes_the_cue_the_plan_showed() {
    use crate::cue_edit::CueRef;
    let lib = Lib::new(&writable());
    lib.rekordbox(
        "INSERT INTO djmdCue (ID, ContentID, ContentUUID, InMsec, OutMsec, Kind, ColorTableIndex, Comment) VALUES \
         ('late', '84935471', 'uuid-84935471', 3050, -1, 0, 0, 'late'), \
         ('early', '84935471', 'uuid-84935471', 2950, -1, 0, 0, 'early')",
    );
    let plan = api::cues_plan(&lib.edit(CueOp::Delete { cue: CueRef::Memory(CuePosition::Ms(3000)) }), &Ctx::silent())
        .unwrap();
    let shown: Vec<String> =
        plan.collection.as_ref().unwrap().tracks[0].after.iter().map(|c| c.comment.clone()).collect();
    plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap();
    let names: Vec<String> = lib.cues_of(TRACK).into_iter().map(|c| c.2).collect();
    assert!(shown.iter().filter(|n| *n == "early" || *n == "late").count() == 1, "{shown:?}");
    for n in ["early", "late"] {
        assert_eq!(names.contains(&n.to_string()), shown.contains(&n.to_string()), "{names:?} vs {shown:?}");
    }
}

/// A repair whose tracks changed since its plan is stale, and nothing's written.
#[test]
fn a_repair_planned_before_a_change_is_stale() {
    let lib = Lib::new(&writable());
    let plan = repair_plan(&lib.db, DEFAULT_KEY, true).unwrap();
    lib.rekordbox("UPDATE djmdCue SET Comment = 'rekordbox' WHERE ID = 'c1'");
    let was = std::fs::read(&lib.db).unwrap();
    let e = plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap_err();
    assert!(matches!(e, Error::StalePlan(_)), "{e}");
    assert_eq!(std::fs::read(&lib.db).unwrap(), was);
}

/// A track the write refuses is held back with why, the edit after it on the same track with it,
/// and another track's edit is written all the same.
#[test]
fn a_track_the_write_refuses_is_held_and_the_rest_written() {
    use loclib_rekordbox_db::masterdb::write::CueEntry;
    let lib = Lib::new(&writable());
    lib.apply(&[OTHER], CueOp::Set(set_cue(Some(0), 1000)));
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    lib.apply(&[TRACK], rename_a("refused"));
    lib.apply(&[TRACK], CueOp::Set(set_cue(Some(2), 3000)));
    lib.apply(&[OTHER], rename_a("written"));
    RUNNING.with(|r| r.store(false, Ordering::Relaxed));
    // As if the plan had asked for a hot cue no write takes.
    let mut all = all_staged(&lib.vault).unwrap();
    all[0].edit.tracks[0].after.push(CueEntry { hot_cue: Some(20), start_ms: 5000, ..Default::default() });
    save(&staged_path(&lib.vault), &all).unwrap();

    let w = flush(&lib.vault, &lib.db, DEFAULT_KEY, &Ctx::silent()).unwrap();
    assert_eq!((w.written, w.tracks, w.held.len()), (1, 1, 2), "{w:?}");
    assert!(w.held[0].contains("past P"), "{:?}", w.held);
    assert!(w.held[1].contains("an edit of it made before couldn't be written"), "{:?}", w.held);
    assert!(lib.cues_of(OTHER).contains(&(Some(0), 1000, "written".into())));
    assert!(!lib.cues_of(TRACK).iter().any(|c| c.2 == "refused" || c.0 == Some(2)), "{:?}", lib.cues_of(TRACK));
}

/// `sql` run on the collection at `db`, as rekordbox would.
fn rekordbox_at(db: &Path, sql: &str) {
    let dir = tempfile::tempdir().unwrap();
    let plain = dir.path().join("plain.db");
    std::fs::write(&plain, loclib_rekordbox_db::test_util::plain(db)).unwrap();
    rusqlite::Connection::open(&plain).unwrap().execute_batch(sql).unwrap();
    std::fs::write(db, codec(DEFAULT_KEY).encrypt(&std::fs::read(&plain).unwrap()).unwrap()).unwrap();
}

/// rekordbox changing a track between the look at its rows and the write (it opened and quit in
/// between) is caught inside the write too: held, not written over.
#[test]
fn a_change_between_the_look_and_the_write_is_held() {
    let lib = Lib::new(&writable());
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    lib.apply(&[TRACK], rename_a("late"));
    RUNNING.with(|r| r.store(false, Ordering::Relaxed));
    MEANWHILE.set(Some(|db| rekordbox_at(db, "UPDATE djmdCue SET Comment = 'rekordbox' WHERE ID = 'c1'")));
    let w = flush(&lib.vault, &lib.db, DEFAULT_KEY, &Ctx::silent()).unwrap();
    assert_eq!((w.written, w.held.len()), (0, 1), "{w:?}");
    assert!(w.held[0].contains("hot cue A at 0:01.000 changed (Comment)"), "{:?}", w.held);
    assert!(lib.cues_of(TRACK).contains(&(Some(0), 1000, "rekordbox".into())));
}

/// An edit planned after one that's since dropped is held: it was planned on cues that never came.
#[test]
fn an_edit_planned_after_a_dropped_one_is_held() {
    let lib = Lib::new(&writable());
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    lib.apply(&[TRACK], rename_a("first"));
    lib.apply(&[TRACK], CueOp::Set(set_cue(Some(2), 3000)));
    let first = staged(&lib.vault, &lib.db).unwrap()[0].id.clone();
    assert!(drop_staged(&lib.vault, &lib.db, &first, &Ctx::silent()).unwrap().is_some());
    RUNNING.with(|r| r.store(false, Ordering::Relaxed));
    let w = flush(&lib.vault, &lib.db, DEFAULT_KEY, &Ctx::silent()).unwrap();
    assert!(w.held[0].contains("the edit it was planned after isn't waiting any more"), "{:?}", w.held);
}

/// Finishing a write is safe to run twice: what's remembered is remembered once.
#[test]
fn finishing_a_write_twice_remembers_it_once() {
    let lib = Lib::new(&writable());
    let db = canonical(&lib.db);
    let one = Written::new("w1", &db, "an edit".into(), Vec::new(), Vec::new());
    let writing = || Writing {
        at: loclib_model::timestamp::now(),
        db: db.clone(),
        written: vec![one.clone()],
        ..Default::default()
    };
    finish(&lib.vault, writing(), PathBuf::from("b"), (1, 2)).unwrap();
    finish(&lib.vault, writing(), PathBuf::from("b"), (1, 2)).unwrap();
    assert_eq!(written(&lib.vault, &db).unwrap().len(), 1);
}

/// Two edits of one track cut short after the swap are both finished: the track's rows read as
/// the second left them.
#[test]
fn two_edits_of_a_track_cut_short_are_finished_together() {
    let lib = Lib::new(&writable());
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    lib.apply(&[TRACK], rename_a("one"));
    lib.apply(&[TRACK], CueOp::Set(set_cue(Some(2), 3000)));
    RUNNING.with(|r| r.store(false, Ordering::Relaxed));
    CUT.set(Some(Cut::AfterSwap));
    assert!(flush(&lib.vault, &lib.db, DEFAULT_KEY, &Ctx::silent()).is_err());
    CUT.set(None);
    let w = flush(&lib.vault, &lib.db, DEFAULT_KEY, &Ctx::silent()).unwrap();
    assert_eq!((w.written, w.waiting), (0, 0), "{w:?}");
    assert_eq!(written(&lib.vault, &lib.db).unwrap().len(), 2);
}

/// An undo planned twice is stale the second time; one the write refuses (Cloud Library Sync on
/// since) is refused, and nothing's left half done.
#[test]
fn an_undo_applied_twice_is_stale_and_a_refused_one_leaves_nothing() {
    let lib = Lib::new(&writable());
    lib.set(2, 3000);
    lib.set(3, 4000);
    let plan = undo_plan(&lib.vault, &lib.db, DEFAULT_KEY).unwrap();
    plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap();
    // The latest edit is taken back, and only it: the cues as the first left them.
    assert_eq!(lib.cues(), [(None, 500), (Some(0), 1000), (Some(1), 2000), (Some(2), 3000)]);
    let e = plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap_err();
    assert!(e.to_string().contains("undone meanwhile"), "{e}");

    let log = lib.db.parent().unwrap().parent().unwrap().join("log.log");
    std::fs::write(&log, agent_log("standalone => cloud")).unwrap();
    let e = undo_plan(&lib.vault, &lib.db, DEFAULT_KEY).unwrap().apply(Some(&lib.vault), &Ctx::silent()).unwrap_err();
    assert!(e.to_string().contains("Cloud Library Sync"), "{e}");
    assert!(!writing_path(&lib.vault, &canonical(&lib.db)).exists());
    assert!(lib.cues().contains(&(Some(2), 3000)));
}

/// A repair is written now or refused: not while rekordbox runs.
#[test]
fn a_repair_waits_for_nothing() {
    let lib = Lib::new(&writable());
    let plan = repair_plan(&lib.db, DEFAULT_KEY, true).unwrap();
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    let e = plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap_err();
    assert!(e.to_string().contains("rekordbox is open"), "{e}");
}

/// A repair shows, cue by cue, what changes in each list: a name the row has changed, a cue added
/// since, one marked deleted, or the same cues written again.
#[test]
fn a_repair_says_what_changes_in_each_list() {
    let lib = Lib::new(&writable());
    lib.set(2, 3000);
    lib.rekordbox(
        "UPDATE djmdCue SET Comment = 'renamed' WHERE ID = 'c1'; \
         UPDATE djmdCue SET rb_local_deleted = 1 WHERE ID = 'c2'; \
         INSERT INTO djmdCue (ID, ContentID, ContentUUID, InMsec, OutMsec, Kind, ColorTableIndex, Comment) VALUES \
         ('new', '84935471', 'uuid-84935471', 7000, -1, 0, 0, '')",
    );
    let plan = repair_plan(&lib.db, DEFAULT_KEY, false).unwrap();
    let changes = &plan.tracks[0].changes;
    assert!(changes.contains(&"hot cue A at 0:01.000: Comment as the row has it".to_string()), "{changes:?}");
    assert!(changes.iter().any(|c| c == "memory cue at 0:07.000: added to the list"), "{changes:?}");
    assert!(
        changes.iter().any(|c| c == "memory cue at 0:00.500: taken off the list (no cue row has it)"),
        "{changes:?}"
    );

    let lib = Lib::new(&writable());
    lib.set(2, 3000);
    lib.rekordbox("UPDATE contentCue SET Cues = ' ' || Cues");
    let plan = repair_plan(&lib.db, DEFAULT_KEY, false).unwrap();
    assert_eq!(plan.tracks[0].changes, ["the same cues, written again as the rows make them"]);
}

/// An analysis rekordbox is still downloading is said so for an edit by beat.
#[test]
fn a_grid_still_downloading_is_said() {
    let lib = Lib::new(&writable());
    lib.analysed();
    lib.rekordbox(
        "CREATE TABLE IF NOT EXISTS contentFile (ID VARCHAR(255) PRIMARY KEY, Path VARCHAR(255), Size INTEGER); \
         INSERT INTO contentFile (ID, Path, Size) VALUES ('f1', '/PIONEER/USBANLZ/P016/0000875E/ANLZ0000.DAT', 1)",
    );
    let by_beat = SetCue { at: CuePosition::Beat(5), ..set_cue(Some(2), 0) };
    let e = api::cues_plan(&lib.edit(CueOp::Set(by_beat)), &Ctx::silent()).unwrap_err();
    assert!(e.to_string().contains("analysis is still downloading"), "{e}");
}

/// Which edits place cues by the beat grid, so a grid analysed again since holds them.
#[test]
fn edits_by_beat_are_known() {
    use crate::cue_edit::collection::by_beat;
    use crate::cue_edit::{AutoCues, CueChange, CueRef, CueStyle, UpdateCue};
    let at_beat = SetCue { at: CuePosition::Beat(3), ..set_cue(None, 0) };
    let memory_at_beat = CueRef::Memory(CuePosition::Beat(3));
    assert!(by_beat(&CueChange::Set(at_beat.clone())));
    assert!(by_beat(&CueChange::SetMany(vec![set_cue(None, 1), at_beat])));
    assert!(!by_beat(&CueChange::SetMany(vec![set_cue(None, 1)])));
    assert!(by_beat(&CueChange::Update(UpdateCue { cue: memory_at_beat.clone(), name: None, color: None })));
    assert!(by_beat(&CueChange::Delete(memory_at_beat)));
    assert!(!by_beat(&CueChange::Delete(CueRef::All)));
    assert!(by_beat(&CueChange::Auto(AutoCues { style: CueStyle::Rekordbox, overwrite: false })));
    assert!(by_beat(&CueChange::Copy { from: String::new() }));
    assert!(!by_beat(&CueChange::Carry { from: String::new(), shift_ms: 0 }));
}

/// The look the player makes counts what waits on this computer's own rekordbox detection.
#[test]
fn a_look_counts_what_waits() {
    let lib = Lib::new(&writable());
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    lib.set(2, 3000);
    TEST_TARGET.with(|t| *t.borrow_mut() = None);
    assert_eq!(look(&lib.vault, &lib.db).unwrap().waiting, 1);
}

/// rekordbox writing its collection between the plan's read of the cues and its read of the rows
/// they're written over: the edit is planned again on what rekordbox wrote, so rekordbox's change
/// stays.
#[test]
fn a_cue_edit_is_planned_on_one_read_of_the_collection() {
    let lib = Lib::new(&writable());
    api::BETWEEN_READS.set(Some(|db| rekordbox_at(db, "UPDATE djmdCue SET InMsec = 1100 WHERE ID = 'c1'")));
    let report = lib.set(2, 3000);
    assert_eq!(report.collection.unwrap().written, 1);
    let cues: Vec<(Option<u8>, u32)> = lib.cues_of(TRACK).into_iter().map(|(h, ms, _)| (h, ms)).collect();
    assert!(cues.contains(&(Some(0), 1100)) && cues.contains(&(Some(2), 3000)), "{cues:?}");
}

/// A collection rekordbox keeps writing while the edit is planned refuses it, with nothing staged.
#[test]
fn a_cue_edit_is_refused_while_rekordbox_keeps_writing() {
    fn writes(db: &Path) {
        rekordbox_at(db, "UPDATE djmdCue SET InMsec = InMsec + 1 WHERE ID = 'c1'");
        api::BETWEEN_READS.set(Some(writes));
    }
    let lib = Lib::new(&writable());
    api::BETWEEN_READS.set(Some(writes));
    let set = set_cue(Some(2), 3000);
    let e = api::cues_plan(&lib.edit(CueOp::Set(set)), &Ctx::silent()).unwrap_err();
    api::BETWEEN_READS.set(None);
    assert!(matches!(&e, crate::Error::Conflict(why) if why.contains("kept writing")), "{e}");
    assert!(staged(&lib.vault, &lib.db).unwrap().is_empty());
}

/// A cue edit of two tracks, one of which rekordbox changed between the plan and the write: that
/// one is held, and the report counts only the other.
#[test]
fn a_track_held_at_its_write_is_not_counted_as_changed() {
    let lib = Lib::new(&writable());
    lib.apply(&[OTHER], CueOp::Set(set_cue(Some(0), 1000)));
    let mut both = lib.edit(CueOp::Delete { cue: crate::cue_edit::CueRef::All });
    both.tracks.ids.push(OTHER);
    let plan = api::cues_plan(&both, &Ctx::silent()).unwrap();
    MEANWHILE.set(Some(|db| rekordbox_at(db, "UPDATE djmdCue SET Comment = 'rekordbox' WHERE ID = 'c1'")));
    let report = plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap();
    let w = report.collection.unwrap();
    assert_eq!((w.written, w.held.len()), (1, 1), "{w:?}");
    assert_eq!(report.tracks_changed, 1, "the other track only");
}

/// A repair cut short after the swap (only lists change, the rows don't) is finished by the next
/// write like an edit: remembered, so it can be undone, with its backup.
#[test]
fn a_repair_cut_short_after_the_swap_is_finished_by_the_next() {
    let lib = Lib::new(&writable());
    let plan = repair_plan(&lib.db, DEFAULT_KEY, true).unwrap();
    CUT.set(Some(Cut::AfterSwap));
    assert!(plan.apply(Some(&lib.vault), &Ctx::silent()).is_err());
    CUT.set(None);
    let lists = |lib: &Lib| mw::cue_rows_at(&lib.db, DEFAULT_KEY, &["84935471"]).unwrap()[0].content_cue.clone();
    assert!(lists(&lib).is_some(), "the repair went in");
    assert!(written(&lib.vault, &lib.db).unwrap().is_empty());

    flush(&lib.vault, &lib.db, DEFAULT_KEY, &Ctx::silent()).unwrap();
    let done = written(&lib.vault, &lib.db).unwrap();
    assert_eq!(done.len(), 1, "remembered once");
    assert!(done[0].repair && done[0].backup.is_file(), "{:?}", done[0]);
    undo_plan(&lib.vault, &lib.db, DEFAULT_KEY).unwrap().apply(Some(&lib.vault), &Ctx::silent()).unwrap();
    assert_eq!(lists(&lib), None);
}

/// Edits waiting while rekordbox runs, then rekordbox changing a track they touch (before the
/// write, or during it), then the write cut short anywhere or not: whatever the order, rekordbox's
/// change stays, the tracks it didn't touch are written as shown, each written edit is remembered
/// once, nothing is left half done, and undoing everything leaves rekordbox's change too.
#[hegel::test(test_cases = 8)]
fn prop_waiting_edits_never_write_over_rekordbox_and_finish_once(tc: hegel::TestCase) {
    use crate::cue_edit::{CueRef, UpdateCue};
    use hegel::generators as gs;

    // A case that failed can leave its hooks set on this thread: none carries over.
    MEANWHILE.set(None);
    CUT.set(None);
    api::BETWEEN_READS.set(None);
    let lib = Lib::new(&writable());
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    // rekordbox may also write while the first edit is planned: it's planned again on that.
    let between = tc.draw(gs::booleans());
    if between {
        api::BETWEEN_READS.set(Some(|db| rekordbox_at(db, "UPDATE djmdCue SET Comment = 'between' WHERE ID = 'c3'")));
    }
    let edits = tc.draw(gs::integers::<usize>().min_value(1).max_value(4));
    for _ in 0..edits {
        let (tracks, op) = match tc.draw(gs::integers::<u8>().max_value(4)) {
            0 => (vec![TRACK], rename_a(&format!("ours {}", tc.draw(gs::integers::<u8>().max_value(9))))),
            1 => {
                (vec![TRACK], CueOp::Set(set_cue(Some(tc.draw(gs::integers::<u8>().min_value(2).max_value(5))), 3000)))
            }
            2 => (vec![TRACK, OTHER], CueOp::Delete { cue: CueRef::All }),
            3 => (vec![OTHER], CueOp::Set(set_cue(Some(0), 1000))),
            _ => (
                vec![TRACK],
                CueOp::Update(UpdateCue { cue: CueRef::Hot(HotCue(1)), name: Some("loop".into()), color: None }),
            ),
        };
        let mut req = lib.edit(op);
        req.tracks.ids = tracks;
        // An edit with nothing to do on a track (no such cue) is refused when planned.
        if let Ok(plan) = api::cues_plan(&req, &Ctx::silent()) {
            plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap();
        }
    }
    let waiting = staged(&lib.vault, &lib.db).unwrap();
    if waiting.is_empty() {
        return;
    }
    let touches = |id: u32| waiting.iter().any(|s| s.edit.tracks.iter().any(|t| t.id == id.to_string()));
    // rekordbox changes the memory cue at 0.5 s: before the write, during it, or not at all.
    let when = tc.draw(gs::integers::<u8>().max_value(2));
    match when {
        0 => lib.rekordbox("UPDATE djmdCue SET Comment = 'rekordbox' WHERE ID = 'c2'"),
        1 => MEANWHILE.set(Some(|db| rekordbox_at(db, "UPDATE djmdCue SET Comment = 'rekordbox' WHERE ID = 'c2'"))),
        _ => {}
    }
    RUNNING.with(|r| r.store(false, Ordering::Relaxed));
    let other_shown = lib.shown().into_iter().find(|(id, _)| *id == OTHER);
    let cut = tc.draw(gs::sampled_from(vec![None, Some(Cut::BeforeSwap), Some(Cut::AfterSwap)]));
    CUT.set(cut);
    let r = lib.reference();
    let first = api::collection_apply_plan(&lib.vault, &r).and_then(|p| p.apply(Some(&lib.vault), &Ctx::silent()));
    CUT.set(None);
    MEANWHILE.set(None);
    // After a cut, the next write finishes the cut one first: a plan made before that is stale.
    let apply = || api::collection_apply_plan(&lib.vault, &r)?.apply(Some(&lib.vault), &Ctx::silent());
    let w = match apply() {
        Err(crate::Error::StalePlan(_)) if cut.is_some() => apply(),
        other => other,
    }
    .unwrap();
    assert!(first.is_ok() || cut.is_some(), "{first:?}");
    assert!(!writing_path(&lib.vault, &canonical(&lib.db)).exists(), "nothing half done");

    // rekordbox's change stays: every edit of the track it changed is held, never written over.
    let changed = when < 2 && touches(TRACK);
    if when < 2 {
        assert!(lib.cues_of(TRACK).iter().any(|(h, ms, c)| (*h, *ms, c.as_str()) == (None, 500, "rekordbox")));
    }
    let held = api::collection_staged(&lib.vault, &r).unwrap();
    assert_eq!(held.is_empty(), !changed, "{held:?}");
    for s in &held {
        assert!(s.edit.tracks.iter().all(|t| t.held.is_some() || t.id != TRACK.to_string()), "{held:?}");
    }
    // The track rekordbox didn't touch is written as it was shown.
    if waiting.iter().all(|s| s.edit.tracks.len() == 1) {
        assert_eq!(lib.shown().into_iter().find(|(id, _)| *id == OTHER), other_shown, "{w:?}");
    }
    // Each edit is remembered once.
    let done = written(&lib.vault, &lib.db).unwrap();
    let mut ids: Vec<&str> = done.iter().map(|d| d.id.as_str()).collect();
    ids.sort();
    ids.dedup();
    assert_eq!(ids.len(), done.len(), "an edit remembered twice");

    // What's held is dropped, by the start of its id; one that isn't there is said.
    for s in &held {
        assert_eq!(
            api::collection_drop(&lib.vault, &r, &s.id[..s.id.len() - 1], &Ctx::silent()).unwrap(),
            s.edit.describe()
        );
    }
    assert!(matches!(api::collection_drop(&lib.vault, &r, "none", &Ctx::silent()), Err(crate::Error::NotFound(_))));
    assert!(api::collection_staged(&lib.vault, &r).unwrap().is_empty());

    // Everything undone, newest first: rekordbox's change is left as it is.
    for _ in 0..10 {
        let plan = api::collection_undo_plan(&lib.vault, &r).unwrap();
        if plan.noop {
            break;
        }
        plan.apply(Some(&lib.vault), &Ctx::silent()).unwrap();
    }
    if when < 2 {
        assert!(lib.cues_of(TRACK).iter().any(|(h, ms, c)| (*h, *ms, c.as_str()) == (None, 500, "rekordbox")));
    }
    // And what rekordbox wrote while the first edit was planned stays too: that edit was planned on it.
    if between {
        assert!(lib.cues_of(TRACK).iter().any(|(h, ms, c)| (*h, *ms, c.as_str()) == (Some(1), 2000, "between")));
    }
}

/// Rows are the same in any order and different when any column, row or list entry differs, and
/// what changed is said by the cue and column; a list made from the rows is the same cues.
#[hegel::test(test_cases = 40)]
fn prop_rows_and_lists_compare_by_every_column_in_any_order(tc: hegel::TestCase) {
    use hegel::generators as gs;
    thread_local! {
        static ROWS: std::cell::RefCell<Vec<Row>> = const { std::cell::RefCell::new(Vec::new()) };
    }
    if ROWS.with_borrow(Vec::is_empty) {
        let lib = Lib::new(&writable());
        let rows = mw::cue_rows_at(&lib.db, DEFAULT_KEY, &[&TRACK.to_string()]).unwrap().remove(0).rows;
        ROWS.set(rows);
    }
    let rows = ROWS.with_borrow(Clone::clone);
    let mut shuffled = rows.clone();
    for i in (1..shuffled.len()).rev() {
        let j = tc.draw(gs::integers::<usize>().max_value(i));
        shuffled.swap(i, j);
    }
    assert!(same_rows(&rows, &shuffled) && changes(&rows, &shuffled).is_none());

    let column = |r: &Row, n: &str| r.iter().position(|(c, _)| c == n).unwrap();
    let i = tc.draw(gs::integers::<usize>().max_value(rows.len() - 1));
    let mut now = rows.clone();
    let said = match tc.draw(gs::integers::<u8>().max_value(2)) {
        0 => {
            let name = tc.draw(gs::sampled_from(vec!["Comment", "InMsec", "Color", "BeatLoopSize"]));
            let c = column(&now[i], name);
            now[i][c].1 = serde_json::json!("changed");
            format!("changed ({name})")
        }
        1 => {
            now.remove(i);
            "deleted".to_string()
        }
        _ => {
            let mut added = rows[i].clone();
            let c = column(&added, "ID");
            added[c].1 = serde_json::json!("new");
            now.push(added);
            "added".to_string()
        }
    };
    assert!(!same_rows(&rows, &now));
    let told = changes(&rows, &now).unwrap();
    assert!(told.contains(&said), "{told} should say {said}");

    // A list made from the rows: the same cues, stamps aside; one entry off, gone or extra is said.
    let dead =
        |r: &Row| r.iter().find(|(c, _)| c == "rb_local_deleted").and_then(|(_, v)| v.as_i64()).unwrap_or(0) != 0;
    assert!(!rows.iter().any(dead), "the fixture's cues are live");
    let live = rows.len();
    assert_eq!(list_changes(&rows, None), [format!("no list yet: one of {live} cue(s) is made")]);
    let list = |entries: &[Row]| -> Row {
        let maps: Vec<serde_json::Map<String, serde_json::Value>> =
            entries.iter().map(|r| r.iter().cloned().collect()).collect();
        vec![("Cues".to_string(), serde_json::Value::String(serde_json::to_string(&maps).unwrap()))]
    };
    let mut entries = rows.clone();
    for e in &mut entries {
        let c = column(e, "updated_at");
        e[c].1 = serde_json::json!("stamped again");
    }
    assert_eq!(list_changes(&rows, Some(&list(&entries))), ["the same cues, written again as the rows make them"]);
    let said = match tc.draw(gs::integers::<u8>().max_value(2)) {
        0 => {
            let c = column(&entries[i], "Comment");
            entries[i][c].1 = serde_json::json!("off");
            "Comment as the row has it"
        }
        1 => {
            entries.remove(i);
            "added to the list"
        }
        _ => {
            let mut extra = rows[i].clone();
            let c = column(&extra, "ID");
            extra[c].1 = serde_json::json!("gone");
            entries.push(extra);
            "taken off the list"
        }
    };
    let told = list_changes(&rows, Some(&list(&entries)));
    assert!(told.iter().any(|t| t.contains(said)), "{told:?} should say {said}");
}

/// A collection under another key offers the cue edit again with the key in `collection.key`,
/// where the edit takes it (the drive it names kept), and the edit given it is planned.
#[test]
fn a_collection_under_another_key_is_asked_for_where_the_cue_edit_takes_it() {
    let f = writable();
    let lib = Lib::new(&f);
    let mut bytes = f.plain();
    bytes[18..20].copy_from_slice(&[2, 2]);
    std::fs::write(&lib.db, codec("letmein").encrypt(&bytes).unwrap()).unwrap();
    let sent = serde_json::json!({
        "collection": { "db": lib.db },
        "ids": [TRACK],
        "edit": { "op": "set", "hot_cue": "C", "at": { "ms": 3000 } },
    });
    let edit = |v: serde_json::Value| loclib_plugin::params::<EditCues>(v).unwrap();
    let e = api::cues_plan(&edit(sent.clone()), &Ctx::silent()).unwrap_err();
    assert_eq!(e.reason(), Some(crate::error::Reason::WrongKey), "{e}");
    let [retry] = &e.detail().actions[..] else { panic!("{:?}", e.detail().actions) };
    let mut again = sent.as_object().unwrap().clone();
    again.extend(retry.params.clone());
    again["collection"]["key"] = "letmein".into();
    api::cues_plan(&edit(again.into()), &Ctx::silent()).unwrap();
}

/// A key the vault's records of the collection's edits don't have, waiting or written, at any
/// depth, is refused naming it and the file.
#[test]
fn a_collection_edit_record_with_a_key_it_doesnt_have_is_refused() {
    let lib = Lib::new(&writable());
    lib.set(2, 3000);
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    lib.set(3, 4000);
    let refused = |file: PathBuf, at: &str, read: &dyn Fn() -> Result<()>| {
        let kept = std::fs::read(&file).unwrap();
        let mut v: serde_json::Value = serde_json::from_slice(&kept).unwrap();
        v.pointer_mut(at).and_then(serde_json::Value::as_object_mut).unwrap().insert("zzUnknown".into(), 0.into());
        std::fs::write(&file, v.to_string()).unwrap();
        let e = read().unwrap_err().to_string();
        assert!(e.contains("unknown field `zzUnknown`") && e.contains(&file.display().to_string()), "{at}: {e}");
        std::fs::write(&file, kept).unwrap();
    };
    for at in ["/0", "/0/before/0"] {
        refused(written_path(&lib.vault), at, &|| all_written(&lib.vault).map(drop));
    }
    for at in ["/0", "/0/edit", "/0/edit/tracks/0", "/0/edit/tracks/0/after/0", "/0/edit/tracks/0/base"] {
        refused(staged_path(&lib.vault), at, &|| all_staged(&lib.vault).map(drop));
    }
}

mod cover;
mod props;
mod restore;
mod values;
