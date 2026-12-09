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

/// `edits` waiting in the app's store to be written to `db`.
fn waiting(app: &App, db: &Path, edits: Vec<CollectionCueEdit>) {
    let store = Store::open_or_init(&app.store_root).unwrap();
    let staged: Vec<Staged> = (edits.into_iter().enumerate())
        .map(|(i, edit)| Staged {
            id: format!("s{i}"),
            at: chrono::Utc::now(),
            db: collection_write::canonical(db),
            key: key(),
            edit,
        })
        .collect();
    std::fs::create_dir_all(store.root().join("collection")).unwrap();
    std::fs::write(store.root().join("collection/staged.json"), serde_json::to_vec(&staged).unwrap()).unwrap();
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
    let store = Store::open_existing(&app.store_root).unwrap().unwrap();
    assert_eq!(collection_write::staged(&store, &db).unwrap().len(), 1);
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
    assert_eq!(say_yes(&mut app), "dropped the waiting cue edit: it was never written");
    assert_eq!(app.collection_writes.waiting, 0);
    assert_eq!(std::fs::read(&db).unwrap(), before);
}

/// What a cue edit or undo of the collection came to, as the footer says it.
#[test]
fn says_what_a_collection_write_came_to() {
    let (mut app, _dir, _db) = opened_with(Vec::new());
    let mut applied = |operation: &str, report: serde_json::Value| {
        let result = Ok(Box::new(Applied { operation: operation.into(), report }));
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
    let result = Ok(Box::new(Applied { operation: operation.into(), report }));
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
