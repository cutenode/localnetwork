use locallibrary::collection_write::Staged;
use locallibrary::cue_edit::collection::Base;
use locallibrary::cue_edit::{CollectionCueEdit, CollectionTrack, CueChange, CueRef};

use super::*;
use crate::tui::app::background::Msg;
use crate::tui::app::drives::collection_root;
use crate::tui::app::testing::*;
use crate::tui::edits::Applied;
use crate::tui::keymap::Act;

/// The first track of `writable`'s collection, by its `djmdContent.ID`.
const TRACK: u32 = 84935471;

/// rekordbox 7's collection as a cue edit finds it (`writable`, decrypted), as `master.db` in `dir`.
fn master_db(dir: &Path) -> PathBuf {
    let db = dir.join("rekordbox/master.db");
    std::fs::create_dir_all(db.parent().unwrap()).unwrap();
    std::fs::write(&db, loclib_rekordbox_db::test_util::writable().plain()).unwrap();
    db
}

/// `edits` waiting in the app's vault to be written to `db`.
fn waiting(app: &App, db: &Path, edits: Vec<CollectionCueEdit>) {
    let vault = Vault::open_or_init(&app.vault_root).unwrap();
    let staged: Vec<Staged> = (edits.into_iter().enumerate())
        .map(|(i, edit)| Staged {
            id: format!("s{i}"),
            at: loclib_model::timestamp::now(),
            db: collection_write::canonical(db),
            key: key(),
            edit,
        })
        .collect();
    std::fs::create_dir_all(vault.root().join("collection")).unwrap();
    std::fs::write(vault.root().join("collection/staged.json"), serde_json::to_vec(&staged).unwrap()).unwrap();
}

/// Every cue of [`TRACK`] deleted.
fn deleted() -> CollectionCueEdit {
    let track = CollectionTrack {
        id: TRACK.to_string(),
        name: "Daft Punk - One More Time".into(),
        after: Vec::new(),
        base: Base::Rows { rows: rows() },
        grid: None,
        held: None,
    };
    CollectionCueEdit { tracks: vec![track], change: CueChange::Delete(CueRef::All), from: None }
}

/// [`TRACK`]'s cue rows in `writable`'s collection: what an edit of it is planned on.
fn rows() -> Vec<locallibrary::cue_edit::collection::Row> {
    let dir = tempfile::tempdir().unwrap();
    let db = master_db(dir.path());
    let key = loclib_rekordbox_db::masterdb::resolve_key(None);
    loclib_rekordbox_db::masterdb::write::cue_rows_at(&db, &key, &[&TRACK.to_string()]).unwrap().remove(0).rows
}

fn showing_collection(app: &App) -> bool {
    app.loading.is_none() && app.loaded.as_ref().is_some_and(|l| l.is_collection())
}

/// The collection open in the player, with `changes` waiting; nothing looked at in the background
/// until a test says so.
fn opened_with(edits: Vec<CollectionCueEdit>) -> (App, tempfile::TempDir, PathBuf) {
    let (mut app, dir) = blank(View::Library);
    let db = master_db(dir.path());
    app.collection_db = Some(db.clone());
    app.collection_writes.in_flight = true;
    waiting(&app, &db, edits);
    app.handle_msg(Msg::Drives(Vec::new()));
    wait(&mut app, showing_collection);
    (app, dir, db)
}

/// What's waiting shows, and a look only counts it: the player never writes the collection by
/// itself, whether rekordbox runs or not.
#[test]
fn waiting_edits_show_and_a_look_never_writes_them() {
    let (mut app, _dir, db) = opened_with(vec![deleted()]);
    let before = std::fs::read(&db).unwrap();
    let l = app.loaded.as_ref().unwrap();
    assert!(l.collection_cues.as_ref().unwrap().get(&TRACK).is_none_or(Vec::is_empty), "shown as deleted");

    for _ in 0..2 {
        app.collection_writes.in_flight = false;
        app.collection_writes.changed();
        app.watch_collection_writes();
        assert!(app.collection_writes.in_flight);
        wait(&mut app, |a| !a.collection_writes.in_flight);
    }
    assert_eq!(app.collection_writes.waiting, 1);
    assert_eq!(std::fs::read(&db).unwrap(), before);
    let vault = Vault::open_existing(&app.vault_root).unwrap().unwrap();
    assert_eq!(collection_write::staged(&vault, &db).unwrap().len(), 1);
}

/// The status line counts what waits, says why, and what's held back.
#[test]
fn the_status_line_says_what_waits_and_what_is_held() {
    let (mut app, _dir, _db) = opened_with(Vec::new());
    let why = Some(loclib_rekordbox_db::Refusal::AgentRunning.to_string());
    app.looked_at_collection(Looked { write: Ok(CollectionWrite { waiting: 3, why, ..Default::default() }) });
    let s = crate::tui::ui::screen(&mut app, 160, 30);
    assert!(s.contains("3 cue edits waiting for rekordbox's agent to quit"), "{s}");

    app.looked_at_collection(Looked { write: Ok(CollectionWrite { waiting: 2, ..Default::default() }) });
    assert_eq!(app.collection_waiting().as_deref(), Some("2 cue edits waiting: write them from the palette"));

    let held = vec!["rename or recolour hot cue A on 1 track(s) on Daft Punk - One More Time: changed".to_string()];
    app.looked_at_collection(Looked { write: Ok(CollectionWrite { waiting: 1, held, ..Default::default() }) });
    assert_eq!(
        app.collection_waiting().as_deref(),
        Some("1 cue edit waiting (1 track not written: changed in rekordbox)")
    );

    app.looked_at_collection(Looked { write: Err("staged.json is damaged".into()) });
    assert!(app.collection_writes.waiting == 1 && !app.collection_writes.in_flight);
}

/// Writing the collection shows every edit waiting before anything is written.
#[test]
fn writing_shows_what_waits_before_writing_it() {
    let (mut app, _dir, db) = opened_with(vec![deleted()]);
    let before = std::fs::read(&db).unwrap();
    app.perform(Act::WriteCollection, None);
    let (operation, summary) = confirming(&mut app);
    assert_eq!(operation, "collection.apply");
    assert!(summary.contains("delete cues on 1 track(s)"), "{summary}");
    assert_eq!(std::fs::read(&db).unwrap(), before);
}

/// `u` on the collection drops the edit waiting, after showing what that does.
#[test]
fn undo_on_the_collection_drops_the_edit_waiting() {
    let (mut app, _dir, db) = opened_with(vec![deleted()]);
    let before = std::fs::read(&db).unwrap();
    app.undo_on(collection_root());
    let (operation, summary) = confirming(&mut app);
    assert_eq!(operation, "collection.undo");
    assert!(summary.contains("(waiting, not written yet)"), "{summary}");
    let load = app.load;
    assert_eq!(say_yes(&mut app), "dropped the waiting cue edit: it was never written");
    assert_eq!(app.collection_writes.waiting, 0);
    // The collection showed the edit as if written: it's read again, and the deck with it.
    assert!(app.load > load, "the collection is read again");
    assert_eq!(std::fs::read(&db).unwrap(), before);
}

/// What a cue edit or undo of the collection came to, as the footer says it.
#[test]
fn says_what_a_collection_write_came_to() {
    let (mut app, _dir, _db) = opened_with(Vec::new());
    let mut applied = |operation: &str, report: serde_json::Value| {
        let result = Ok(Box::new(Applied { operation: operation.into(), report, job: None }));
        app.handle_msg(Msg::Applied { job: 1, root: collection_root(), result });
        (last_message(&app).to_string(), app.collection_writes.waiting)
    };
    let kept = serde_json::json!({ "collection": { "written": 0, "waiting": 2, "why": "rekordbox is open" } });
    assert_eq!(
        applied("cues", kept),
        ("kept: 2 cue edits waiting for rekordbox and its agent to quit, then write them from the palette".into(), 2)
    );
    let undone = serde_json::json!({ "dropped": false, "write": { "written": 1, "waiting": 0 } });
    assert_eq!(
        applied("collection.undo", undone).0,
        "undone in rekordbox's collection: as it was, written as a new change"
    );
    let wrote = serde_json::json!({ "collection": { "written": 1, "waiting": 0 } });
    assert_eq!(applied("cues", wrote).0, format!("wrote 1 cue edit to rekordbox's collection{UNDO_HINT}"));
    let partly = serde_json::json!({ "written": 1, "waiting": 1, "held": ["x on y: changed"] });
    assert_eq!(
        applied("collection.apply", partly),
        (
            format!(
                "wrote 1 cue edit to rekordbox's collection{UNDO_HINT} · 1 track not written: changed in rekordbox"
            ),
            1
        )
    );
    let nothing = serde_json::json!({ "dropped": false, "write": { "written": 0, "warnings": ["undo: x: left"] } });
    assert_eq!(applied("collection.undo", nothing).0, "nothing put back in rekordbox's collection · undo: x: left");
    let two = serde_json::json!({ "dropped": false, "write": { "written": 0, "warnings": ["undo: x: left", "undo: z: left"] } });
    assert_eq!(
        applied("collection.undo", two).0,
        "nothing put back in rekordbox's collection · undo: x: left (and 1 more)"
    );
    let held = serde_json::json!({ "written": 0, "waiting": 1, "held": ["x on y: changed"] });
    assert_eq!(
        applied("collection.apply", held).0,
        "nothing written to rekordbox's collection · 1 track not written: changed in rekordbox"
    );
}

/// The key the player writes with, as a staged edit keeps it.
fn key() -> String {
    collection_write::key_id(&loclib_rekordbox_db::masterdb::resolve_key(None))
}

/// Whatever a look or a write of the collection came to, the status line and the toast say it:
/// how many wait and why, the tracks held back, and every warning (the first, and how many more).
#[hegel::test(test_cases = 40)]
fn prop_the_status_line_and_the_toast_say_what_a_write_came_to(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let (mut app, _dir, _db) = opened_with(Vec::new());
    let count = |tc: &hegel::TestCase| tc.draw(gs::integers::<usize>().max_value(3));
    let why = tc.draw(gs::sampled_from(vec![
        None,
        Some(loclib_rekordbox_db::Refusal::RekordboxRunning.to_string()),
        Some(loclib_rekordbox_db::Refusal::AgentRunning.to_string()),
    ]));
    let w = CollectionWrite {
        written: count(&tc),
        tracks: count(&tc),
        waiting: count(&tc),
        why: why.clone(),
        held: (0..count(&tc)).map(|i| format!("an edit on track {i}: changed")).collect(),
        warnings: (0..count(&tc)).map(|i| format!("undo: track {i}: left")).collect(),
        ..Default::default()
    };

    // A look: the status line.
    app.collection_writes.in_flight = true;
    app.looked_at_collection(Looked { write: Ok(w.clone()) });
    match app.collection_waiting() {
        None => assert_eq!(w.waiting, 0),
        Some(line) => {
            assert!(line.starts_with(&plural(w.waiting, "cue edit")), "{line}");
            assert_eq!(line.contains("not written: changed in rekordbox"), !w.held.is_empty(), "{line}");
            let agent = why.as_deref().is_some_and(|y| y.starts_with("rekordbox's agent"));
            assert_eq!(line.contains("rekordbox's agent to quit"), agent, "{line}");
            assert_eq!(line.contains("from the palette"), why.is_none() && w.held.is_empty(), "{line}");
        }
    }
    // A look that failed goes to the log (looks come every few seconds, too often for a toast), and
    // doesn't stop the next.
    app.looked_at_collection(Looked { write: Err("unreadable".into()) });
    assert!(!app.collection_writes.in_flight);
    assert!(app.log.iter().any(|(m, l, _)| m.ends_with(": unreadable") && *l == Level::Error), "{:?}", app.log);

    // A write or an undo: the toast.
    let write = serde_json::to_value(&w).unwrap();
    let dropped = tc.draw(gs::booleans());
    let (operation, report) = match tc.draw(gs::integers::<u8>().max_value(3)) {
        0 => ("cues", serde_json::json!({ "collection": write })),
        1 => ("collection.apply", write),
        2 => ("collection.values", write),
        _ => ("collection.undo", serde_json::json!({ "dropped": dropped, "write": write })),
    };
    let result = Ok(Box::new(Applied { operation: operation.into(), report, job: None }));
    app.handle_msg(Msg::Applied { job: 1, root: collection_root(), result });
    let said = last_message(&app).to_string();
    assert_eq!(said.contains("not written: changed in rekordbox"), !w.held.is_empty(), "{said}");
    assert_eq!(said.contains("undo: track 0: left"), !w.warnings.is_empty(), "{said}");
    let more = w.warnings.len().saturating_sub(1);
    assert_eq!(said.contains(&format!("(and {more} more)")), more > 0, "{said}");
    // Keys and BPMs written say on how many tracks.
    let values = format!("wrote the keys and BPMs of {} to rekordbox's collection", plural(w.tracks, "track"));
    assert_eq!(said.contains(&values), operation == "collection.values" && w.written > 0, "{said}");
    assert_eq!(app.collection_writes.waiting, w.waiting);
}

/// [`TRACK`] playing from 1.23 s in player mode, on a 120 BPM grid from 0.1 s.
fn playing(app: &mut App) {
    play(app, TRACK);
}

/// [`playing`], for the collection's track `id`.
fn play(app: &mut App, id: u32) {
    let track = app.loaded.as_ref().unwrap().library.tracks.iter().find(|t| t.id == id).cloned().unwrap();
    app.now = Some(crate::tui::app::NowPlaying {
        id: 1,
        key: None,
        root: collection_root(),
        analysis: locallibrary::anlz::TrackAnalysis { beats: grid(100, 120.0, 400), ..Default::default() },
        waves: Default::default(),
        filled: Default::default(),
        art: None,
        duration: std::time::Duration::from_secs(200),
        phrases: Vec::new(),
        matches: None,
        playlists: Vec::new(),
        loading: false,
        opening: true,
        advancing: false,
        track,
    });
    app.pending_seek = Some(std::time::Duration::from_millis(1_230));
    app.view = View::Library;
    app.deck_layout = true;
}

/// rekordbox's settings in `dir`, for this test's process alone: its agent's options naming a
/// version whose collection is known (as on a computer without the app, such as CI's), and its
/// log, when there's `log`, which says whether Cloud Library Sync is off.
fn rekordbox_settings(dir: &Path, log: Option<&str>) {
    let agent = dir.join("Pioneer/rekordboxAgent");
    std::fs::create_dir_all(agent.join("storage")).unwrap();
    let options = serde_json::json!({ "options": [["app_ver", loclib_rekordbox_db::masterdb::write::VERSIONS[0]]] });
    std::fs::write(agent.join("storage/options.json"), options.to_string()).unwrap();
    if let Some(log) = log {
        std::fs::write(agent.join("log.log"), log).unwrap();
    }
    // SAFETY: nextest runs each test in a process of its own.
    unsafe { std::env::set_var("LOCALLIBRARY_REKORDBOX_SETTINGS", dir.join("Pioneer")) };
}

/// rekordbox's agent's log saying Cloud Library Sync is off.
const SYNC_OFF: &str = "[261126T012209.793-0600] I/main\n  rekordboxAgent/3.1.4 (darwin_arm64; 27.0.0)\n\
                        [261126T012213.828-0600] I/sync mode: null => standalone\n";

/// [`TRACK`] playing from the collection, with rekordbox and its agent closed (as this test says
/// they are, whatever runs here) and Cloud Library Sync off: cue edits are written at once.
fn writing_with_rekordbox_closed() -> (App, tempfile::TempDir, PathBuf) {
    let (mut app, dir, db) = opened_with(Vec::new());
    rekordbox_settings(dir.path(), Some(SYNC_OFF));
    loclib_rekordbox_db::masterdb::files::test_running(Default::default());
    playing(&mut app);
    (app, dir, db)
}

/// Whether the deck shows hot cue H.
fn on_deck(app: &App) -> bool {
    app.now.as_ref().unwrap().analysis.cues.iter().any(|c| c.hot_cue == Some(7))
}

/// A pad on a collection track sets its hot cue as `cues set collection` does: drawn at once,
/// then written to `master.db`, with rekordbox and its agent closed (as this test says they are,
/// whatever runs here), and kept as the collection's cues, for the track played again. `del` and
/// the pad delete it from both, and `u` takes it back from the collection.
#[test]
fn a_pad_sets_a_hot_cue_on_the_collection() {
    let (mut app, _dir, db) = writing_with_rekordbox_closed();
    press(&mut app, "8");
    assert!(on_deck(&app), "drawn at once");
    wait(&mut app, |a| a.job.is_none() && a.cue_saving.is_none() && a.cue_saves.is_empty());
    assert_eq!(last_message(&app), format!("hot cue H{UNDO_HINT}"));
    let vault = Vault::open_or_init(&app.vault_root).unwrap();
    assert!(collection_write::staged(&vault, &db).unwrap().is_empty(), "nothing kept to write later");
    assert!(on_deck(&app) && kept(&app));
    assert!(at_1_1_s(&db), "written to master.db");

    // del, then the pad: off the deck, and off master.db.
    crate::tui::app::testing::key(&mut app, ratatui::crossterm::event::KeyCode::Delete);
    press(&mut app, "8");
    assert!(!on_deck(&app));
    wait(&mut app, |a| a.job.is_none() && a.cue_saving.is_none() && a.cue_saves.is_empty());
    assert_eq!(last_message(&app), format!("hot cue H deleted{UNDO_HINT}"));
    assert!(!at_1_1_s(&db) && !kept(&app), "deleted from master.db");

    let undo = app.undo_drive().unwrap();
    assert_eq!(undo, collection_root());
    app.undo_on(undo);
    assert_eq!(confirming(&mut app).0, "collection.undo");
}

/// `u` on a pad's hot cue takes it out of `master.db` and off the deck: the collection is read
/// again, and the playing track's cues with it.
#[test]
fn undoing_a_pad_on_the_collection_takes_it_off_the_deck() {
    let (mut app, _dir, db) = writing_with_rekordbox_closed();
    press(&mut app, "8");
    wait(&mut app, |a| a.job.is_none() && a.cue_saving.is_none() && a.cue_saves.is_empty());
    assert!(on_deck(&app) && at_1_1_s(&db));
    app.undo_on(collection_root());
    assert_eq!(confirming(&mut app).0, "collection.undo");
    say_yes(&mut app);
    assert!(!at_1_1_s(&db) && !kept(&app), "taken out of master.db");
    assert!(!on_deck(&app), "and off the deck");
}

/// The collection read asked for last, held back from the app until a test hands it over.
fn read_held(app: &mut App) -> Msg {
    loop {
        match app.rx.recv_timeout(std::time::Duration::from_secs(60)).expect("the collection is read") {
            Msg::Library(load, root, read) if load == app.load => return Msg::Library(load, root, read),
            msg => app.handle_msg(msg),
        }
    }
}

/// A pad's hot cue written while the collection is read stays on the deck and in the collection's
/// cues: the read begun before it was written, landing after, doesn't take it away.
#[test]
fn a_pad_written_while_the_collection_is_read_stays_on_the_deck() {
    let (mut app, _dir, db) = writing_with_rekordbox_closed();
    app.load_collection();
    let read = read_held(&mut app);
    press(&mut app, "8");
    wait(&mut app, |a| a.job.is_none() && a.cue_saving.is_none() && a.cue_saves.is_empty());
    assert!(at_1_1_s(&db), "written to master.db");
    app.handle_msg(read);
    wait(&mut app, read_back);
    assert!(on_deck(&app), "on the deck");
    assert!(kept(&app), "in the collection's cues, for the track played again");
}

/// Whether the open collection's cues for [`TRACK`] have hot cue H.
fn kept(app: &App) -> bool {
    let l = app.loaded.as_ref().unwrap();
    l.collection_cues.as_ref().unwrap().get(&TRACK).is_some_and(|c| c.iter().any(|c| c.hot_cue == Some(7)))
}

/// The pad's hot cue being written answered with `w`, as `cues set collection` reports it.
fn written(app: &mut App, w: CollectionWrite) {
    app.job = Some(job(true, false));
    let report = serde_json::json!({ "collection": w });
    app.on_applied(99, collection_root(), Ok(Box::new(Applied { operation: "cues".into(), report, job: None })));
}

/// A pad's hot cue kept to write later, while rekordbox or its agent runs: the status line says
/// it waits, and the deck and the collection's cues keep it.
#[test]
fn a_pad_on_the_collection_waits_while_rekordbox_runs() {
    let (mut app, _dir, _db) = opened_with(Vec::new());
    playing(&mut app);
    let why = "rekordbox is running";
    press(&mut app, "8");
    written(&mut app, CollectionWrite { waiting: 1, why: Some(why.into()), ..Default::default() });
    assert_eq!(last_message(&app), format!("hot cue H: waiting for rekordbox and its agent to quit{UNDO_HINT}"));
    assert_eq!((app.collection_writes.waiting, app.collection_writes.why.as_deref()), (1, Some(why)));
    assert!(kept(&app));
    assert_eq!(app.undo_drive(), Some(collection_root()));
}

/// A pad's hot cue written once another track plays is kept in the collection's cues for the
/// track it was set on, by its id, and the track playing now keeps its own.
#[test]
fn a_pad_written_after_the_track_changed_keeps_its_cue_on_its_track() {
    let (mut app, _dir, _db) = opened_with(Vec::new());
    playing(&mut app);
    press(&mut app, "8");
    let l = app.loaded.as_ref().unwrap();
    let other = l.library.tracks.iter().find(|t| t.id != TRACK).cloned().unwrap();
    let other_had = l.collection_cues.as_ref().unwrap().get(&other.id).cloned();
    let now = app.now.as_mut().unwrap();
    (now.track, now.analysis.cues) = (other.clone(), Vec::new());
    written(&mut app, CollectionWrite { written: 1, tracks: 1, ..Default::default() });
    assert_eq!(last_message(&app), format!("hot cue H{UNDO_HINT}"));
    assert!(kept(&app));
    let l = app.loaded.as_ref().unwrap();
    assert_eq!(l.collection_cues.as_ref().unwrap().get(&other.id).cloned(), other_had);
}

/// A pad's hot cue that a read of the collection since has already is kept once.
#[test]
fn a_pad_written_after_a_read_that_has_it_keeps_it_once() {
    let (mut app, _dir, _db) = opened_with(Vec::new());
    playing(&mut app);
    press(&mut app, "8");
    let set = app.now.as_ref().unwrap().analysis.cues.iter().find(|c| c.hot_cue == Some(7)).cloned().unwrap();
    let all = app.loaded.as_mut().unwrap().collection_cues.as_mut().unwrap();
    std::sync::Arc::make_mut(all).entry(TRACK).or_default().push(set.clone());
    written(&mut app, CollectionWrite { written: 1, tracks: 1, ..Default::default() });
    let cues = &app.loaded.as_ref().unwrap().collection_cues.as_ref().unwrap()[&TRACK];
    assert_eq!(cues.iter().filter(|c| c.hot_cue == Some(7)).collect::<Vec<_>>(), [&set]);
}

/// Whether [`TRACK`] has a cue at 1.1 s in the collection at `db`.
fn at_1_1_s(db: &Path) -> bool {
    let key = loclib_rekordbox_db::masterdb::resolve_key(None);
    let cues = loclib_rekordbox_db::masterdb::write::cue_rows_at(db, &key, &[&TRACK.to_string()]).unwrap();
    cues[0].rows.iter().any(|r| r.iter().any(|(c, v)| c == "InMsec" && v == 1_100))
}

/// A pad's hot cue whose write is refused (here, as nothing says Cloud Library Sync is off) is
/// taken back off the deck, saying why.
#[test]
fn a_refused_pad_on_the_collection_is_taken_back() {
    let (mut app, dir, db) = opened_with(Vec::new());
    rekordbox_settings(dir.path(), None);
    let before = std::fs::read(&db).unwrap();
    playing(&mut app);
    press(&mut app, "8");
    wait(&mut app, |a| a.job.is_none() && a.cue_saving.is_none() && a.cue_saves.is_empty());
    let said = last_message(&app).to_string();
    assert!(said.contains("Cloud Library Sync is off"), "{said}");
    assert!(app.now.as_ref().unwrap().analysis.cues.iter().all(|c| c.hot_cue != Some(7)), "taken back");
    assert_eq!(std::fs::read(&db).unwrap(), before);
}

mod covers;
