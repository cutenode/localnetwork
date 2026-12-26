use locallibrary::anlz::{Beat, Mood, Phrase, SongStructure};
use locallibrary::query::QueryContext;
use locallibrary::sets::{EntryOrigin, SetBook, SetEntry};

use super::testing::*;
use super::*;

#[test]
fn phrases_are_placed_with_the_beat_grid() {
    // 120 BPM: a beat every 500 ms from 0.
    let beats = (0..64).map(|i| Beat { beat_number: (i % 4 + 1) as u16, bpm: 120.0, time_ms: i * 500 }).collect();
    let phrase = |kind, start_beat, end_beat| Phrase { kind, start_beat, end_beat, fill_beat: None };
    let analysis = TrackAnalysis {
        beats,
        structure: Some(SongStructure {
            mood: Mood::High,
            phrases: vec![phrase(PhraseKind::Intro, 1, 33), phrase(PhraseKind::Up, 33, 97)],
        }),
        ..Default::default()
    };
    let spans = phrase_spans(&analysis, Duration::from_secs(40));
    assert_eq!(spans.len(), 2);
    assert_eq!((spans[0].start_ms, spans[0].end_ms, spans[0].bars), (0.0, 16_000.0, 8));
    // Runs past the end of the grid: ends with the track.
    assert_eq!((spans[1].start_ms, spans[1].end_ms, spans[1].bars), (16_000.0, 40_000.0, 16));
}

/// rekordbox phrased some fast tracks at half tempo: these phrases (a 180 BPM track's, as its
/// analysis has them) end at beat 242 of 488. Placed at half tempo they run to the end of the track
/// rather than halfway, with bars twice as long.
#[test]
fn phrases_counted_at_half_tempo_run_the_whole_track() {
    let beats: Vec<Beat> = (0..488u32)
        .map(|i| Beat { beat_number: (i % 4 + 1) as u16, bpm: 180.0, time_ms: 138 + i * 1000 / 3 })
        .collect();
    let last = f64::from(beats[487].time_ms);
    let phrase = |kind, start_beat, end_beat| Phrase { kind, start_beat, end_beat, fill_beat: None };
    let analysis = TrackAnalysis {
        beats,
        structure: Some(SongStructure {
            mood: Mood::High,
            phrases: vec![
                phrase(PhraseKind::Intro, 2, 17),
                phrase(PhraseKind::Chorus, 17, 53),
                phrase(PhraseKind::Chorus, 53, 117),
                phrase(PhraseKind::Down, 117, 149),
                phrase(PhraseKind::Down, 149, 177),
                phrase(PhraseKind::Outro, 177, 242),
            ],
        }),
        ..Default::default()
    };
    let spans = phrase_spans(&analysis, Duration::from_secs(162));
    let outro = spans.last().unwrap();
    assert!(outro.end_ms > 0.98 * last, "the outro ends at {} of {last}", outro.end_ms);
    assert_eq!(spans[2].bars, 32);
    assert!(spans.windows(2).all(|w| w[0].end_ms == w[1].start_ms));
}

/// Phrases out of order (a plugin's can be) are placed on their own beats: the latest end, not the
/// last phrase's, says whether they count the grid at half tempo. The deck's property found these
/// on a two-beat grid, where the one that can't be drawn coming last put the other off the grid.
#[test]
fn phrases_out_of_order_are_placed_on_their_beats() {
    let phrase = |start_beat, end_beat| Phrase { kind: PhraseKind::Intro, start_beat, end_beat, fill_beat: None };
    let analysis = TrackAnalysis {
        beats: grid(0, 90.0, 2),
        structure: Some(SongStructure { mood: Mood::Mid, phrases: vec![phrase(2, 3), phrase(0, 2)] }),
        ..Default::default()
    };
    let spans = phrase_spans(&analysis, Duration::from_secs(10));
    assert_eq!(spans.len(), 1);
    assert_eq!((spans[0].start_ms, spans[0].bars), (f64::from(analysis.beats[1].time_ms), 1));
}

fn titles(app: &App) -> Vec<String> {
    let l = app.loaded.as_ref().unwrap();
    app.visible.iter().map(|&i| l.library.tracks[i].title.clone()).collect()
}

/// Enter on `id` in the sidebar, listing the list it's in first (the menu for `Browse`).
fn select_tree(app: &mut App, id: NodeId) {
    if id == NodeId::Browse {
        return app.browse_menu();
    }
    let l = app.loaded.as_mut().unwrap();
    if l.tree_position(&id).is_none() {
        l.reveal(&id);
    }
    let row = l.tree_position(&id).unwrap();
    app.focus = Focus::Playlists;
    app.playlist_state.select(Some(row));
    key(app, KeyCode::Enter);
}

#[test]
fn search_filters_and_sorts() {
    let (mut app, _dir) = app_with(library());
    assert_eq!(titles(&app), ["Around the World", "Never Grow Old", "Tell You No Lie", "Around the World"]);
    press(&mut app, "/floor");
    assert_eq!(titles(&app), ["Never Grow Old", "Tell You No Lie"]);
    // The filter language.
    app.on_key(KeyEvent::new(KeyCode::Char('u'), KeyModifiers::CONTROL));
    press(&mut app, "bpm:>=124");
    assert_eq!(titles(&app), ["Never Grow Old", "Tell You No Lie"]);
    press(&mut app, "-");
    assert!(app.filter_error.is_some());
    assert_eq!(titles(&app).len(), 2, "half-typed, the last good result stays");
    key(&mut app, KeyCode::Backspace);
    press(&mut app, " -genre:house key:8A");
    assert_eq!(titles(&app), ["Never Grow Old"]);
    press(&mut app, "\n");
    assert!(!app.searching && app.filter_error.is_none());
    // Sorting: the next column, or the other way round (both in :); the selected track stays
    // selected.
    key(&mut app, KeyCode::Esc);
    assert!(app.query.is_empty());
    app.sort = Some(SortKey { field: SortField::Bpm, descending: false });
    app.track_state.select(Some(0));
    app.refresh_visible();
    assert_eq!(titles(&app), ["Around the World", "Around the World", "Tell You No Lie", "Never Grow Old"]);
    app.perform(Act::SortReverse, None);
    assert_eq!(titles(&app)[0], "Never Grow Old");
    assert_eq!(app.selected_track(), Some(0), "still on the track it was on");
    app.perform(Act::Sort, None);
    assert_eq!(app.sort.map(|k| k.field), Some(SortField::Key));
}

#[test]
fn search_can_cover_the_whole_drive() {
    let (mut app, _dir) = app_with(library());
    select_tree(&mut app, NodeId::Playlist(1));
    select_tree(&mut app, NodeId::Playlist(2));
    assert_eq!(titles(&app), ["Never Grow Old", "Around the World", "Tell You No Lie"]);
    press(&mut app, "/around");
    assert_eq!(titles(&app).len(), 1);
    press(&mut app, "\t");
    assert!(app.search_all);
    assert_eq!(titles(&app).len(), 2, "both copies, from anywhere on the drive");
}

/// Plain words search what `tracks --filter` searches (comments and paths too), the same way.
#[test]
fn search_reads_like_the_filter_language() {
    let mut lib = library();
    lib.tracks[0].comment = "Peak time weapon".into();
    let (mut app, _dir) = app_with(lib.clone());
    let search = |app: &mut App, q: &str| {
        press(app, "/");
        app.on_key(KeyEvent::new(KeyCode::Char('u'), KeyModifiers::CONTROL));
        press(app, q);
    };
    let ctx = QueryContext::new(&lib);
    for q in [
        "weapon",
        "copy/1",
        "\"never grow\"",
        "lie|weapon",
        "\"punk around\"",
        "8a house",
        "floor 3b",
        "-techno",
        "floor -lie bpm:>120",
        "\"never grow\" -genre:house artist:floor|daft",
    ] {
        search(&mut app, q);
        let f = Filter::parse(q).unwrap();
        let cli: Vec<String> = f.select(&ctx).iter().map(|t| t.title.clone()).collect();
        assert_eq!(titles(&app), cli, "{q}");
    }
    // The CLI refuses a term with nothing to look for; the search box must cope with one too.
    assert!(Filter::parse("|").is_err());
    search(&mut app, "|");
    search(&mut app, "weapon");
    assert_eq!(titles(&app), ["Around the World"], "in the comment");
    search(&mut app, "\"punk around\"");
    assert!(app.visible.is_empty(), "a word doesn't run from the artist into the title");
}

#[test]
fn browses_by_category() {
    let (mut app, _dir) = app_with(library());
    select_tree(&mut app, NodeId::Browse);
    select_tree(&mut app, NodeId::Category(Category::Bpm));
    select_tree(&mut app, NodeId::Group(Category::Bpm, "125".into()));
    assert_eq!(app.focus, Focus::Tracks);
    assert_eq!(titles(&app), ["Never Grow Old"]);
    assert_eq!(app.loaded.as_ref().unwrap().playlist_name(), "BPM › 125–129");
    select_tree(&mut app, NodeId::Category(Category::History));
    select_tree(&mut app, NodeId::Group(Category::History, "9".into()));
    assert_eq!(titles(&app), ["Tell You No Lie", "Never Grow Old"], "in the order they were played");
}

/// Sets in the vault at `vault_root`: Friday (track 3, one typed in by hand, track 2), an
/// older one at Corsica Studios (track 1), and one with nothing on the drive.
fn save_sets(vault_root: &Path, lib: &Library) {
    let vault = Vault::open_or_init(vault_root).unwrap();
    let entry = |i: usize| SetEntry::from_track(&lib.tracks[i], EntryOrigin::Session, None);
    let friday = vec![entry(2), SetEntry::added("Unknown - ID"), entry(1)];
    let sets = vec![
        set("3lzcorsica222", "2026-09-12", None, Some("Corsica Studios"), vec![entry(0)]),
        set("3m2friday2222", "2026-10-03", Some("Friday at the Warehouse"), Some("Warehouse"), friday),
        set("3lxradio22222", "2026-08-01", Some("Radio"), None, vec![SetEntry::added("Unknown - ID")]),
    ];
    SetBook { sets, ..Default::default() }.save(&vault).unwrap();
}

/// Browse › Sets: the vault's sets, each with its tracks on the drive in the order played and
/// a count of the rest; played and marked (to save as a playlist) like any list. Without a
/// vault there's nothing to browse.
#[test]
fn browses_the_sets_in_the_vault() {
    let lib = library();
    let (mut app, _dir) = app_with(lib.clone());
    read_sets(&mut app);
    select_tree(&mut app, NodeId::Browse);
    let l = app.loaded.as_ref().unwrap();
    assert!(l.tree_position(&NodeId::Category(Category::Sets)).is_none(), "no vault, no Sets");
    assert!(app.toast.is_none(), "and nothing to say about it");

    // The sets come in above History: the sidebar's cursor stays on it.
    save_sets(&app.vault_root.clone(), &lib);
    let history = l.tree_position(&NodeId::Category(Category::History));
    app.playlist_state.select(history);
    app.read_sets();
    read_sets(&mut app);
    let l = app.loaded.as_ref().unwrap();
    assert_eq!(app.playlist_state.selected(), l.tree_position(&NodeId::Category(Category::History)));
    assert_ne!(app.playlist_state.selected(), history);

    select_tree(&mut app, NodeId::Category(Category::Sets));
    let l = app.loaded.as_ref().unwrap();
    let names: Vec<&str> = l.tree.iter().map(|n| n.name.as_str()).collect();
    assert_eq!(
        names,
        ["2026-10-03 Friday at the Warehouse", "2026-09-12 Corsica Studios", "2026-08-01 Radio"],
        "newest first"
    );
    select_tree(&mut app, NodeId::Group(Category::Sets, "3lxradio22222".into()));
    let screen = super::super::ui::screen(&mut app, 120, 30);
    assert!(screen.contains("None of its tracks are on this drive."), "{screen}");
    select_tree(&mut app, NodeId::Group(Category::Sets, "3m2friday2222".into()));
    assert_eq!(titles(&app), ["Tell You No Lie", "Never Grow Old"], "in the order played");
    let l = app.loaded.as_ref().unwrap();
    assert_eq!((l.playlist_name().as_str(), l.left_out()), ("Sets › 2026-10-03 Friday at the Warehouse", 1));
    let screen = super::super::ui::screen(&mut app, 120, 30);
    assert!(screen.contains("Friday at the Warehouse 2 · 1 not on this drive"), "{screen}");

    // Marked to save as a playlist, and played, in the set's order.
    app.perform(Act::MarkAll, None);
    let tracks = app.target().unwrap().tracks;
    assert_eq!(tracks, ["/Contents/3.mp3", "/Contents/2.mp3"]);
    app.play_selected();
    assert_eq!(app.queue.items, [2, 1]);

    // A session remembered from before they were called that still opens.
    let saved: SavedNode = serde_json::from_str(r#"{"kind":"group","category":"history","key":"9"}"#).unwrap();
    let l = app.loaded.as_ref().unwrap();
    assert_eq!(l.node_title(&l.find_node(&saved).unwrap()), "History › HISTORY 001");
}

#[test]
fn marks_and_the_queue() {
    let (mut app, _dir) = app_with(library());
    press(&mut app, "mm");
    assert_eq!(app.marks.len(), 2);
    assert_eq!(app.track_state.selected(), Some(2), "marking moves down");
    assert_eq!(app.targets(), [0, 1]);
    press(&mut app, "a");
    assert_eq!(app.queue_picks.len(), 2);
    press(&mut app, "a");
    assert_eq!(app.queue_picks.len(), 2, "no repeats");
    app.perform(Act::MarkAll, None);
    assert!(app.marks.is_empty());
    assert_eq!(app.targets(), [2], "the selected track when nothing is marked");
    press(&mut app, "a");
    press(&mut app, "t");
    assert!(app.show_queue);
    key(&mut app, KeyCode::Tab);
    assert_eq!(app.focus, Focus::Queue);
    app.queue_state.select(Some(2));
    app.on_key(KeyEvent::new(KeyCode::Up, KeyModifiers::SHIFT));
    let ids = |app: &App| app.queue_picks.items.iter().map(|t| t.track.id).collect::<Vec<_>>();
    assert_eq!(ids(&app), [1, 3, 2]);
    assert_eq!(app.queue_state.selected(), Some(1));
    press(&mut app, "\u{7f}");
    assert_eq!(ids(&app), [1, 2]);
    app.perform(Act::QueueClear, None);
    assert!(matches!(app.modal, Some(Modal::Ask(..))));
    press(&mut app, "y");
    assert!(app.queue_picks.is_empty());
}

#[test]
fn edits_go_through_a_plan_and_a_confirmation() {
    let (mut app, _dir) = app_with(library());
    press(&mut app, "e");
    assert!(matches!(app.modal, Some(Modal::Menu(_))));
    // A rating straight from the menu: planning starts in the background.
    press(&mut app, "5");
    assert!(app.modal.is_none());
    assert!(app.job.as_ref().is_some_and(|j| !j.writing));
    // The test drive has no export, so the plan fails and says why.
    let t = Instant::now();
    while app.job.is_some() && t.elapsed() < Duration::from_secs(10) {
        std::thread::sleep(Duration::from_millis(5));
        app.tick();
    }
    assert!(app.job.is_none());
    assert!(
        app.toast.as_ref().is_some_and(|(m, level, _)| *level == Level::Error && m.contains("not a rekordbox export"))
    );
    // Removing needs a playlist in view.
    press(&mut app, "\u{7f}");
    assert!(app.job.is_none());
    assert!(app.toast.as_ref().is_some_and(|(m, ..)| m == "the list shown isn't a playlist"));
}

#[test]
fn quitting_waits_for_a_write_to_finish() {
    let (mut app, _dir) = app_with(library());
    let root = app.loaded.as_ref().unwrap().root().to_path_buf();
    let job = |writing| Job {
        id: 7,
        label: if writing { "Writing TEST".into() } else { "Planning".into() },
        detail: String::new(),
        cancel: locallibrary::CancelToken::new(),
        writing,
        committed: writing,
        too_late: "writing the drive: too late to stop",
        started: Instant::now(),
        touched: Vec::new(),
        after: None,
    };
    // Planning only reads the drive: quitting stops it, once asked.
    app.job = Some(job(false));
    app.on_key(KeyEvent::new(KeyCode::Char('c'), KeyModifiers::CONTROL));
    app.on_key(KeyEvent::new(KeyCode::Char('c'), KeyModifiers::CONTROL));
    assert!(matches!(&app.modal, Some(Modal::Ask(q, _)) if q == "Planning is under way: quit anyway?"));
    press(&mut app, "y");
    assert!(app.quit && app.job.is_none());

    // Writing: ctrl-c, the palette's quit and a signal all wait for the write.
    app.quit = false;
    app.job = Some(job(true));
    app.perform(Act::Quit, None);
    app.on_key(KeyEvent::new(KeyCode::Char('c'), KeyModifiers::CONTROL));
    app.request_quit();
    assert!(!app.quit && app.quit_after_write);
    assert!(app.toast.as_ref().is_some_and(|(m, ..)| m.contains("quitting when it's done")));
    press(&mut app, "\u{1b}");
    assert!(!app.quit_after_write && app.job.is_some(), "esc stays, and the write goes on");

    // The write ends while waiting at exit (the screen gone, say): then it quits.
    app.perform(Act::Quit, None);
    press(&mut app, "y");
    let tx = app.sender();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(50));
        let _ = tx.send(Msg::Applied { job: 7, root, result: Err(Error::Cancelled) });
    });
    app.finish_write();
    assert!(app.job.is_none() && app.quit);
    assert_eq!(app.exit_message.as_deref(), Some("cancelled: nothing was written"));
}

/// `m` in the tree marks playlists and folders (to pack them, or for XML of them); they're
/// ticked there and offered first when packing; esc twice (at the sidebar's menu) clears them
/// with the track marks.
#[test]
fn marks_playlists_in_the_tree() {
    let (mut app, _dir) = app_with(library());
    let row = |app: &App, id| app.loaded.as_ref().unwrap().tree_position(&NodeId::Playlist(id)).unwrap();
    app.open_level(&NodeId::Playlists);
    app.focus = Focus::Playlists;
    app.playlist_state.select(Some(row(&app, 1)));
    press(&mut app, "m");
    assert_eq!(app.list_marks, ["Sets"]);
    let s = super::super::ui::screen(&mut app, 100, 30);
    assert!(s.contains("✓ Sets"), "{s}");
    app.perform(Act::Pack, None);
    let Some(Modal::Pick(p)) = &app.modal else { panic!("no choice: {:?}", app.toast) };
    assert_eq!(p.items[0].label, "the marked playlists: Sets");
    press(&mut app, "\u{1b}");
    // Esc goes back up to the menu first; then twice clears the marks.
    press(&mut app, "\u{1b}");
    assert_eq!((app.loaded.as_ref().unwrap().level.clone(), app.list_marks.len()), (NodeId::Browse, 1));
    press(&mut app, "\u{1b}\u{1b}");
    assert!(app.list_marks.is_empty());
}

#[test]
fn adding_to_a_playlist_picks_it_in_the_tree() {
    let (mut app, _dir) = app_with(library());
    press(&mut app, "ep");
    assert!(app.picking.is_some());
    assert_eq!(app.focus, Focus::Playlists);
    // Keys other than moving about do nothing while picking; esc gives up.
    press(&mut app, "i");
    assert!(!app.show_details);
    press(&mut app, "\u{1b}");
    assert!(app.picking.is_none());
    assert_eq!(app.focus, Focus::Tracks);
}

#[test]
fn reading_the_drive_again_keeps_the_view() {
    let (mut app, dir) = app_with(library());
    select_tree(&mut app, NodeId::Playlist(1));
    select_tree(&mut app, NodeId::Playlist(2));
    app.sort = Some(SortKey { field: SortField::Title, descending: false });
    app.refresh_visible();
    app.track_state.select(Some(2));
    let selected = app.selected_track().map(|i| app.loaded.as_ref().unwrap().library.tracks[i].file_path.clone());
    press(&mut app, "m");
    // The drive comes back with new ids and another track in the playlist, as after an edit.
    let mut lib = library();
    for t in &mut lib.tracks {
        t.id += 100;
    }
    lib.playlists[1].track_ids = vec![104, 102, 101, 103];
    let root = app.loaded.as_ref().unwrap().root().to_path_buf();
    app.install(root, Loaded::prepare(Device::open(dir.path()).unwrap(), lib));
    let l = app.loaded.as_ref().unwrap();
    assert_eq!(l.playlist_name(), "Sets › Friday");
    assert_eq!(titles(&app), ["Around the World", "Around the World", "Never Grow Old", "Tell You No Lie"]);
    let now = app.selected_track().map(|i| l.library.tracks[i].file_path.clone());
    assert_eq!(now, selected);
    assert_eq!(app.marks.len(), 1);
    assert!(app.loaded.as_ref().unwrap().tree.iter().any(|n| n.name == "Friday"), "the folder is still open");
}

#[test]
fn the_drive_opened_last_is_shown_whichever_read_finishes_last() {
    let (mut app, dir) = app_with(library());
    let (a, b) = (dir.path().join("A"), dir.path().join("B"));
    for r in [&a, &b] {
        std::fs::create_dir_all(r).unwrap();
    }
    app.load_library(a.clone());
    let first = app.load;
    app.load_library(b.clone());
    let read = |root: &Path| {
        let mut lib = library();
        lib.tracks.truncate(1);
        Ok(Box::new(Loaded::prepare(Device::open(root).unwrap(), lib)))
    };
    // B (opened last) comes back first; A's read finishing afterwards changes nothing.
    let b_root = Device::open(&b).unwrap().root().to_path_buf();
    app.handle_msg(Msg::Library(app.load, b_root.clone(), read(&b)));
    app.handle_msg(Msg::Library(first, a.clone(), read(&a)));
    assert_eq!(app.loaded.as_ref().unwrap().root(), b_root);
    assert!(app.loading.is_none());
    // Nor does an error from a read nobody waits for any more.
    app.toast = None;
    app.handle_msg(Msg::Library(first, a, Err("gone".into())));
    assert!(app.toast.is_none());
}

#[test]
fn notices_unplugging_and_missing_files() {
    let (mut app, _dir) = app_with(library());
    let (root, generation) = {
        let l = app.loaded.as_ref().unwrap();
        (l.root().to_path_buf(), l.generation)
    };
    app.handle_msg(Msg::Missing(generation, vec![false, true, false, false]));
    let l = app.loaded.as_ref().unwrap();
    assert!(l.problems.is_missing(1));
    assert!(l.problems.has_copies(0) && l.problems.has_copies(3));
    app.handle_msg(Msg::Missing(generation + 99, vec![true; 4]));
    assert!(!app.loaded.as_ref().unwrap().problems.is_missing(0), "results for another load are dropped");
    app.handle_msg(Msg::Volumes(Vec::new(), Some((root, false))));
    assert!(app.loaded.as_ref().unwrap().stale);
    press(&mut app, "e");
    let Some(Modal::Menu(m)) = &app.modal else { panic!("no menu") };
    assert!(m.items.iter().find(|i| i.action == Action::RatingMenu).unwrap().unavailable.is_some());
}

/// On a drive with no missing files and no copies, the files check takes Problems out of the
/// menu: the cursor that was on it stays on a row, the one above.
#[test]
fn the_files_check_keeps_the_sidebars_cursor_on_a_row() {
    let mut lib = library();
    lib.tracks.truncate(3);
    let (mut app, _dir) = app_with(lib);
    // Before the check, Problems isn't worked out: listed, with no count.
    let l = app.loaded.as_mut().unwrap();
    l.groups.remove(&Category::Problems);
    l.rebuild_tree();
    let last = l.tree.len() - 1;
    assert_eq!(app.loaded.as_ref().unwrap().tree[last].id, NodeId::Category(Category::Problems));
    app.playlist_state.select(Some(last));
    let generation = app.loaded.as_ref().unwrap().generation;
    app.handle_msg(Msg::Missing(generation, vec![false; 3]));
    let l = app.loaded.as_ref().unwrap();
    assert_eq!(l.tree.len(), last, "Problems left out");
    assert_eq!(app.playlist_state.selected(), Some(last - 1), "on the row above it");
}

#[test]
fn tag_filters_read_the_drives_my_tags() {
    let (_dir, root) = demo_drive();
    let mut device = Device::open_export(&root).unwrap();
    let lib = device.library().unwrap();
    let tagged = lib.tracks[1].clone();
    let edit = locallibrary::tags::Edit::Add { tag: "Genre/Techno".into(), tracks: vec![tagged.id] };
    let plan = locallibrary::tags::plan(&device, &edit).unwrap();
    locallibrary::tags::apply(&plan, &mut device, &Ctx::silent()).unwrap();
    let mut app = App::blank(root.join("vault"), None);
    app.install(root.clone(), Loaded::prepare(Device::open_export(&root).unwrap(), lib));
    press(&mut app, "/tag:techno");
    assert!(app.visible.is_empty(), "nothing until My Tags are read");
    assert_eq!(app.filter_note.as_deref(), Some("reading My Tags…"));
    wait(&mut app, |a| a.filter_note.is_none());
    assert_eq!(titles(&app), std::slice::from_ref(&tagged.title));
    press(&mut app, " -artist:nobody");
    assert_eq!(titles(&app), [tagged.title], "read once, kept for the next filter");
}

/// Regression: a `playlist:` naming nothing matched no track, and negated every track, with
/// nothing said.
#[test]
fn a_filter_naming_no_playlist_says_so() {
    let (mut app, _dir) = app_with(library());
    press(&mut app, "/-playlist:friday");
    assert_eq!((app.filter_error.as_deref(), app.visible.len()), (None, 1), "the copy of track 1 isn't in it");
    press(&mut app, "x");
    let e = app.filter_error.clone().unwrap_or_default();
    assert!(e.contains("playlist \"fridayx\""), "{e}");
}

#[test]
fn edits_a_real_drive_and_keeps_the_view() {
    let (_dir, root) = demo_drive();
    let device = Device::open_export(&root).unwrap();
    let lib = device.library().unwrap();
    let mut app = App::blank(root.join("vault"), None);
    app.install(root.clone(), Loaded::prepare(device, lib));
    let track =
        |app: &App| app.selected_track().map(|i| app.loaded.as_ref().unwrap().library.tracks[i].clone()).unwrap();

    // A rating for the selected track, straight from the menu.
    app.track_state.select(Some(1));
    let title = track(&app).title;
    press(&mut app, "e4");
    written(&mut app);
    assert_eq!(track(&app).title, title, "still on the same track");
    assert_eq!(track(&app).rating, 4);

    // A new playlist holding both tracks, named in the prompt.
    app.perform(Act::MarkAll, None);
    press(&mut app, "en");
    assert!(matches!(app.modal, Some(Modal::Prompt(_))));
    press(&mut app, "Sets/Warmup\n");
    written(&mut app);
    let lib = app.loaded.as_ref().unwrap().library.clone();
    let warmup = lib.find_playlist("Sets/Warmup").unwrap();
    assert_eq!(warmup.track_ids.len(), 2);
    assert_eq!(app.marks.len(), 2, "the marks survive");

    // Open it, sort it by BPM and write that order to the drive.
    press(&mut app, "\u{1b}");
    assert_eq!(app.marks.len(), 2, "one esc only says what a second does");
    press(&mut app, "\u{1b}");
    assert!(app.marks.is_empty());
    let l = app.loaded.as_mut().unwrap();
    l.reveal(&NodeId::Playlist(warmup.id));
    select_tree(&mut app, NodeId::Playlist(warmup.id));
    app.sort = Some(SortKey { field: SortField::Bpm, descending: false });
    app.refresh_visible();
    press(&mut app, "es");
    written(&mut app);
    let l = app.loaded.as_ref().unwrap();
    assert_eq!(l.playlist_name(), "Sets › Warmup", "the playlist is still open");
    let warmup = &l.library.find_playlist("Sets/Warmup").unwrap().track_ids;
    let bpms: Vec<f64> = l.library.tracks_by_id(warmup).iter().map(|t| t.bpm).collect();
    assert_eq!(bpms, [120.0, 128.0]);

    // Remove the selected track from it with del.
    press(&mut app, "\u{7f}");
    written(&mut app);
    assert_eq!(app.visible.len(), 1);

    // Add it back by picking the playlist in the tree.
    app.loaded.as_mut().unwrap().node = NodeId::All;
    app.refresh_visible();
    app.track_state.select(Some(0));
    press(&mut app, "ep");
    let row = app.loaded.as_ref().unwrap().tree.iter().position(|n| n.name == "Warmup").unwrap();
    app.playlist_state.select(Some(row));
    press(&mut app, "\n");
    let said = written(&mut app);
    assert!(said.contains("written to") || said.starts_with("nothing to change"), "{said}");

    // Another process writing the drive: the lock error is a message, not a crash.
    let lock = Device::open(&root).unwrap().lock().unwrap();
    press(&mut app, "e5");
    wait(&mut app, |a| a.job.is_none() && a.loading.is_none());
    let msg = app.toast.as_ref().map(|t| t.0.clone()).unwrap_or_default();
    assert!(msg.contains("busy"), "{msg}");
    drop(lock);
}

/// `u` plans putting the last undo copy back, shows it, and takes the change back on `y`; the
/// message after a change says so.
#[test]
fn u_undoes_the_last_change() {
    let (_dir, root) = demo_drive();
    let device = Device::open_export(&root).unwrap();
    let lib = device.library().unwrap();
    let mut app = App::blank(root.join("vault"), None);
    app.install(root.clone(), Loaded::prepare(device, lib));
    app.track_state.select(Some(1));
    let rating = |app: &App| app.selected_track().map(|i| app.loaded.as_ref().unwrap().library.tracks[i].rating);
    let before = rating(&app);
    press(&mut app, "e4");
    let said = written(&mut app);
    assert_eq!(rating(&app), Some(4));
    assert!(said.ends_with("u undo"), "{said}");

    press(&mut app, "u");
    wait(&mut app, |a| a.job.is_none());
    let Some(Modal::Confirm(c)) = &mut app.modal else { panic!("no confirmation: {:?}", app.toast) };
    let u = c.undo().expect("an undo plan");
    assert!(u.undo_copy.reason.contains("edit"), "{}", u.undo_copy.reason);
    assert_eq!(u.diff.changed_tracks.len(), 1);
    c.shown -= Duration::from_secs(1);
    let screen = super::super::ui::screen(&mut app, 100, 30);
    assert!(screen.contains("put back the undo copy (before") && screen.contains("1 track as they were"), "{screen}");
    let generation = app.loaded.as_ref().unwrap().generation;
    press(&mut app, "y");
    let said = written(&mut app);
    assert_ne!(app.loaded.as_ref().unwrap().generation, generation, "read again");
    assert_eq!(rating(&app), before);
    assert!(said.starts_with("undone on"), "{said}");

    // In the Drives view, u is for the selected drive; nothing left to undo says so.
    app.drives = vec![Device::open(&root).unwrap().info()];
    app.drive_state.select(Some(0));
    press(&mut app, "3u");
    wait(&mut app, |a| a.job.is_none());
    match &app.modal {
        Some(Modal::Confirm(c)) => assert!(c.undo().is_some()),
        _ => assert!(app.toast.as_ref().is_some_and(|t| t.0.contains("undo")), "{:?}", app.toast),
    }
}

/// From the Drives view: pull a drive into the vault (then nothing more to pull), check it,
/// and refuse to eject a folder (it's no volume).
#[test]
fn the_drives_view_pulls_checks_and_ejects() {
    let (dir, root) = demo_drive();
    let device = Device::open_export(&root).unwrap();
    let lib = device.library().unwrap();
    let mut app = App::blank(dir.path().join("vault"), None);
    app.install(root.clone(), Loaded::prepare(device, lib));
    app.drives = vec![Device::open(&root).unwrap().info()];
    app.drive_state.select(Some(0));
    press(&mut app, "3");
    assert_eq!(app.view, View::Drives);

    // e lists what can be done, in Prepare's order; s saves.
    press(&mut app, "e");
    let Some(Modal::Pick(p)) = &app.modal else { panic!("no menu") };
    assert!(p.title.starts_with("Drive · "));
    assert!(p.items.iter().any(|i| i.label.starts_with("save a snapshot") && i.detail == "s"));
    press(&mut app, "s");
    let (op, summary) = confirming(&mut app);
    assert_eq!(op, "pull");
    assert!(summary.contains("starting the export"), "{summary}");
    assert!(!dir.path().join("vault").exists(), "planning made no vault");
    let said = say_yes(&mut app);
    assert!(said.starts_with("saved DEMO in the vault"), "{said}");
    let vault = Vault::open(dir.path().join("vault")).unwrap();
    assert_eq!(vault.exports().unwrap().len(), 1);
    // The status the Drives view reads (made here: tests read no other drives).
    let library = vault.exports().unwrap()[0].name.clone();
    app.status = Some(Ok(vec![fleet(Device::open(&root).unwrap().info(), Some(&library))]));

    // Saved: nothing more to pull.
    app.perform(Act::Pull, None);
    wait(&mut app, |a| a.job.is_none());
    assert!(app.modal.is_none());
    assert!(last_message(&app).contains("saved in the vault already"), "{}", last_message(&app));

    // A check: its results in a panel.
    app.perform(Act::Check, None);
    assert!(app.job.as_ref().is_some_and(|j| j.label == "Checking DEMO"));
    wait(&mut app, |a| a.job.is_none());
    let Some(Modal::Report(r)) = &app.modal else { panic!("no report: {}", last_message(&app)) };
    assert_eq!(r.title, "Check · DEMO");
    assert!(r.lines.iter().any(|(_, l)| l == "DEMO"), "{:?}", r.lines);
    press(&mut app, "\u{1b}");
    assert!(app.modal.is_none(), "esc closes it");

    // Eject: the test's drive is a folder, with nothing to eject.
    app.perform(Act::Eject, None);
    wait(&mut app, |a| a.job.is_none());
    assert!(app.modal.is_none());
    assert!(last_message(&app).contains("nothing to eject"), "{}", last_message(&app));
}

/// Packing the queue for a set: saved as a playlist on the drive first, then packed onto
/// another drive, picked from the list.
#[test]
fn packs_the_queue_onto_another_drive() {
    let (dir, root) = demo_drive();
    let device = Device::open_export(&root).unwrap();
    let lib = device.library().unwrap();
    let mut app = App::blank(dir.path().join("vault"), None);
    app.install(root.clone(), Loaded::prepare(device, lib));
    let target = dir.path().join("SET");
    std::fs::create_dir_all(&target).unwrap();
    let target = Device::open(&target).unwrap().root().to_path_buf();
    app.drives = vec![Device::open(&root).unwrap().info(), Device::open(&target).unwrap().info()];
    app.perform(Act::MarkAll, None);
    press(&mut app, "a");
    assert_eq!(app.queue_picks.len(), 2);

    app.perform(Act::Pack, None);
    let Some(Modal::Pick(p)) = &app.modal else { panic!("no choice") };
    let at = p.items.iter().position(|i| i.label.starts_with("the queue's 2 tracks")).expect("the queue");
    let Some(Modal::Pick(p)) = &mut app.modal else { panic!() };
    p.state.select(Some(at));
    press(&mut app, "\n");
    let Some(Modal::Pick(p)) = &app.modal else { panic!("no drives to pick") };
    assert_eq!(p.items.len(), 1, "the other drive");
    assert_eq!(p.items[0].label, "SET");
    press(&mut app, "\n");
    assert!(matches!(&app.modal, Some(Modal::Prompt(p)) if p.text.starts_with("Sets/")));
    app.on_key(KeyEvent::new(KeyCode::Char('u'), KeyModifiers::CONTROL));
    press(&mut app, "Sets/Friday\n");
    let (op, _) = confirming(&mut app);
    assert_eq!(op, "edit");
    say_yes(&mut app);
    // Then the pack, planned once the playlist is there.
    let (op, summary) = confirming(&mut app);
    assert_eq!(op, "pack");
    assert!(summary.contains("Sets/Friday") && summary.contains("SET"), "{summary}");
    let said = say_yes(&mut app);
    assert!(said.starts_with("packed onto SET"), "{said}");
    let packed = Device::open_export(&target).unwrap().library().unwrap();
    assert!(packed.find_playlist("Sets/Friday").is_some_and(|p| p.track_ids.len() == 2));
    assert_eq!(packed.tracks.len(), 2);
}

/// Bringing a playlist back lists what the drive's snapshots hold, the newest snapshot's first,
/// narrowed by what's typed; picked, it asks from which of the snapshots holding it. From the
/// library's playlists, the list starts on the one selected.
#[test]
fn brings_back_a_playlist_from_a_snapshot() {
    let (dir, root) = demo_drive();
    let vault_root = dir.path().join("vault");
    // Two snapshots holding different playlists: Warmup, then Peak with Warmup deleted.
    let edit = |edits| {
        let req = api::EditRequest { drive: root.display().to_string(), edits, options: Default::default() };
        api::edit_apply(&req, &Ctx::silent()).unwrap();
    };
    let lib = Device::open_export(&root).unwrap().library().unwrap();
    let paths: Vec<String> = lib.tracks.iter().map(|t| t.file_path.clone()).collect();
    let vault = Vault::open_or_init(&vault_root).unwrap();
    let pull = |message: &str| {
        let req =
            api::PullRequest { drive: root.display().to_string(), message: Some(message.into()), ..Default::default() };
        api::pull(&vault, &req, &Ctx::silent()).unwrap();
    };
    edit(super::super::edits::create("Warmup", false, &paths));
    pull("with Warmup");
    edit(vec![super::super::edits::delete("Warmup")]);
    edit(super::super::edits::create("Peak", false, &paths[..1]));
    pull("with Peak");

    let device = Device::open_export(&root).unwrap();
    let lib = device.library().unwrap();
    assert!(lib.find_playlist("Warmup").is_none());
    let mut app = App::blank(vault_root, None);
    app.install(root.clone(), Loaded::prepare(device, lib));
    app.drives = vec![Device::open(&root).unwrap().info()];
    app.perform(Act::RestorePlaylist, None);
    wait(&mut app, |a| a.job.is_none());
    let Some(Modal::Pick(p)) = &app.modal else { panic!("nothing listed: {}", last_message(&app)) };
    let labels: Vec<&str> = p.items.iter().map(|i| i.label.as_str()).collect();
    assert_eq!(labels, ["Peak", "Warmup"], "the newest snapshot's first");
    press(&mut app, "warm");
    let Some(Modal::Pick(p)) = &app.modal else { panic!("no list") };
    let shown: Vec<&str> = p.shown.iter().map(|&i| p.items[i].label.as_str()).collect();
    assert_eq!(shown, ["Warmup"], "narrowed by what's typed");
    press(&mut app, "\n");
    let Some(Modal::Pick(p)) = &app.modal else { panic!("no snapshots: {}", last_message(&app)) };
    let labels: Vec<&str> = p.items.iter().map(|i| i.label.as_str()).collect();
    assert_eq!(labels.len(), 2, "the newest that has it, and the one snapshot holding it: {labels:?}");
    assert_eq!(labels[0], "the newest snapshot that has it");
    assert!(labels[1].ends_with("with Warmup"), "{labels:?}");
    press(&mut app, "\n");
    let (op, summary) = confirming(&mut app);
    assert_eq!(op, "playlist.restore");
    assert!(summary.starts_with("bring back Warmup"), "{summary}");
    say_yes(&mut app);
    let l = app.loaded.as_mut().unwrap();
    let warmup = l.library.find_playlist("Warmup").expect("brought back");
    assert_eq!(warmup.track_ids.len(), 2);

    // Selected in the library's playlists, Warmup (listed second) is where the list starts.
    let id = NodeId::Playlist(warmup.id);
    l.reveal(&id);
    let row = l.tree.iter().position(|n| n.id == id);
    (app.view, app.focus) = (View::Library, Focus::Playlists);
    app.playlist_state.select(row);
    app.perform(Act::RestorePlaylist, None);
    wait(&mut app, |a| a.job.is_none());
    let Some(Modal::Pick(p)) = &app.modal else { panic!("nothing listed: {}", last_message(&app)) };
    assert_eq!(p.selected().map(|i| p.items[i].label.as_str()), Some("Warmup"));
}

/// After rekordbox exports over edits made here, the player offers to replay them: `y`
/// shows the plan, esc puts the offer away for the run.
#[test]
fn offers_to_replay_edits_rekordbox_exported_over() {
    let (_dir, root) = demo_drive();
    let pdb = root.join(paths::EXPORT_PDB);
    let exported = std::fs::read(&pdb).unwrap();
    let device = Device::open_export(&root).unwrap();
    let lib = device.library().unwrap();
    let mut app = App::blank(root.join("vault"), None);
    app.install(root.clone(), Loaded::prepare(device, lib));
    let generation = |app: &App| app.loaded.as_ref().unwrap().generation;
    let g = generation(&app);
    wait(&mut app, |a| a.replay_checked == g);
    assert!(app.replay_offer.is_none(), "nothing recorded yet");

    // An edit made here: recorded, and on the drive, so there's nothing to replay.
    app.track_state.select(Some(1));
    let rating = |app: &App| app.selected_track().map(|i| app.loaded.as_ref().unwrap().library.tracks[i].rating);
    press(&mut app, "e4");
    written(&mut app);
    let g = generation(&app);
    wait(&mut app, |a| a.replay_checked == g);
    assert!(app.replay_offer.is_none(), "the edit is on the drive");

    // rekordbox exports again (the database as it was): the edit is gone, and offered back.
    let export_again = |app: &mut App| {
        std::fs::write(&pdb, &exported).unwrap();
        // A while after the edit, as an export would be.
        let later = std::time::SystemTime::now() + Duration::from_secs(10);
        std::fs::File::options().write(true).open(&pdb).unwrap().set_modified(later).unwrap();
        app.load_library(root.clone());
        wait(app, |a| a.loading.is_none());
        let g = generation(app);
        wait(app, |a| a.replay_checked == g);
    };
    export_again(&mut app);
    assert_ne!(rating(&app), Some(4));
    let o = app.replay_offer.as_ref().expect("an offer");
    assert_eq!((o.edits, o.drive.as_str()), (1, "DEMO"));
    app.toast = None;
    let s = super::super::ui::screen(&mut app, 100, 30);
    assert!(s.contains("rekordbox exported over 1 edit on DEMO. Replay?"), "{s}");
    assert!(s.lines().last().unwrap().contains("y replay edits"), "{s}");
    press(&mut app, "y");
    let (op, _) = confirming(&mut app);
    assert_eq!(op, "edits.replay");
    say_yes(&mut app);
    assert_eq!(rating(&app), Some(4), "made again");
    let g = generation(&app);
    wait(&mut app, |a| a.replay_checked == g);
    assert!(app.replay_offer.is_none());

    // Put away with esc: not offered again this run, though it's in the palette.
    export_again(&mut app);
    assert!(app.replay_offer.is_some());
    press(&mut app, "\u{1b}");
    assert!(app.replay_offer.is_none());
    export_again(&mut app);
    assert!(app.replay_offer.is_none());
    press(&mut app, "y");
    assert!(app.job.is_none() && app.modal.is_none(), "y is only for the offer");
    // The actions menu replays too.
    press(&mut app, "ey");
    let (op, _) = confirming(&mut app);
    assert_eq!(op, "edits.replay");
}

/// My Tags: a new tag given to the selected track (through the tags plan), shown in the
/// column and under Browse › My Tags.
#[test]
fn gives_tracks_a_my_tag_and_shows_them() {
    let (_dir, root) = demo_drive();
    let device = Device::open_export(&root).unwrap();
    let lib = device.library().unwrap();
    let mut app = App::blank(root.join("vault"), None);
    app.install(root.clone(), Loaded::prepare(device, lib));
    app.track_state.select(Some(0));
    app.perform(Act::TagsColumn, None);
    assert!(app.show_tags_column);
    wait(&mut app, |a| matches!(a.loaded.as_ref().unwrap().my_tags, MyTags::Read(_)));

    app.perform(Act::Tag, None);
    wait(&mut app, |a| a.job.is_none());
    let Some(Modal::Pick(p)) = &app.modal else { panic!("no tags: {}", last_message(&app)) };
    assert_eq!(p.title, "My Tag for 1 track");
    assert_eq!(p.items[0].label, "a new tag…");
    assert_eq!(p.selected(), Some(0));
    press(&mut app, "\n");
    assert!(matches!(&app.modal, Some(Modal::Prompt(p)) if p.text == "Genre/"));
    press(&mut app, "Deep\n");
    let (op, _) = confirming(&mut app);
    assert_eq!(op, "tags");
    let said = say_yes(&mut app);
    assert!(said.starts_with("My Tags changed on 1 track"), "{said}");
    wait(&mut app, |a| matches!(a.loaded.as_ref().unwrap().my_tags, MyTags::Read(_)));
    let s = super::super::ui::screen(&mut app, 140, 30);
    assert!(s.contains("My Tags") && s.contains("Deep"), "{s}");

    // Browse › My Tags › Genre › Deep holds it.
    select_tree(&mut app, NodeId::Browse);
    select_tree(&mut app, NodeId::Category(Category::MyTags));
    select_tree(&mut app, NodeId::Group(Category::MyTags, "Genre/Deep".into()));
    assert_eq!(app.visible.len(), 1);
    assert_eq!(app.loaded.as_ref().unwrap().playlist_name(), "My Tags › Genre › Deep");
}

/// A rule-based playlist from the search box's filter: saved in the vault, then filled on
/// the drive once confirmed; the rules are listed in a panel.
#[test]
fn makes_a_smart_playlist_from_the_search() {
    let (dir, root) = demo_drive();
    let device = Device::open_export(&root).unwrap();
    let lib = device.library().unwrap();
    let mut app = App::blank(dir.path().join("vault"), None);
    app.install(root.clone(), Loaded::prepare(device, lib));
    app.perform(Act::SmartNew, None);
    assert!(app.modal.is_none() && last_message(&app).starts_with("in Library, search first"));
    press(&mut app, "/bpm:>=125\n");
    assert_eq!(app.visible.len(), 1);
    app.perform(Act::SmartNew, None);
    assert!(matches!(&app.modal, Some(Modal::Prompt(p)) if p.text == "Smart/bpm:>=125"));
    app.on_key(KeyEvent::new(KeyCode::Char('u'), KeyModifiers::CONTROL));
    press(&mut app, "Smart/Fast\n");
    let (op, _) = confirming(&mut app);
    assert_eq!(op, "smart.write");
    say_yes(&mut app);
    let l = app.loaded.as_ref().unwrap();
    assert_eq!(l.library.find_playlist("Smart/Fast").map(|p| p.track_ids.len()), Some(1));

    app.perform(Act::SmartList, None);
    wait(&mut app, |a| a.job.is_none());
    let Some(Modal::Report(r)) = &app.modal else { panic!("no rules: {}", last_message(&app)) };
    assert!(r.lines.iter().any(|(_, l)| l == "Smart/Fast"), "{:?}", r.lines);
    assert!(r.lines.iter().any(|(_, l)| l.starts_with("bpm:>=125")), "{:?}", r.lines);
    // Filling them again changes nothing.
    press(&mut app, "\u{1b}");
    app.perform(Act::SmartApply, None);
    wait(&mut app, |a| a.job.is_none());
    assert!(app.modal.is_none() && last_message(&app).starts_with("nothing to change"), "{}", last_message(&app));
}

/// The list shown, written where asked (never onto the drive), replacing a file there only once
/// that's asked about.
#[test]
fn exports_the_list_shown() {
    let (dir, root) = demo_drive();
    let device = Device::open_export(&root).unwrap();
    let lib = device.library().unwrap();
    let mut app = App::blank(dir.path().join("vault"), None);
    app.install(root.clone(), Loaded::prepare(device, lib));
    let out = dir.path().join("out");
    let type_path = |app: &mut App, path: &Path| {
        app.on_key(KeyEvent::new(KeyCode::Char('u'), KeyModifiers::CONTROL));
        press(app, &format!("{}\n", path.display()));
        wait(app, |a| a.job.is_none());
    };
    app.perform(Act::ExportList, None);
    assert!(matches!(&app.modal, Some(Modal::Prompt(p)) if p.text.ends_with("DEMO.m3u8")));
    type_path(&mut app, &out.join("all.csv"));
    assert!(last_message(&app).ends_with("2 tracks"), "{}", last_message(&app));
    let csv = std::fs::read_to_string(out.join("all.csv")).unwrap();
    assert!(csv.contains("Demo Track 1"), "{csv}");

    // A file that's there is replaced only once that's asked about.
    std::fs::write(out.join("all.csv"), "mine").unwrap();
    app.perform(Act::ExportList, None);
    type_path(&mut app, &out.join("all.csv"));
    assert!(matches!(&app.modal, Some(Modal::Ask(q, _)) if q.contains("Replace it?")));
    press(&mut app, "n");
    assert_eq!(std::fs::read_to_string(out.join("all.csv")).unwrap(), "mine");
    app.perform(Act::ExportList, None);
    type_path(&mut app, &out.join("all.csv"));
    press(&mut app, "y");
    wait(&mut app, |a| a.job.is_none());
    assert!(std::fs::read_to_string(out.join("all.csv")).unwrap().contains("Demo Track 1"));

    // Not onto the drive itself.
    app.perform(Act::ExportList, None);
    type_path(&mut app, &root.join("x.m3u8"));
    assert!(last_message(&app).starts_with("not onto the drive"));
    assert!(!root.join("x.m3u8").exists());
}

/// The set shown last run, on starting: said to be reading until the sets are in. Read again
/// (after an edit, say), it stays as it was meanwhile.
#[test]
fn a_set_shown_stays_shown_while_the_sets_are_read() {
    let lib = library();
    let dir = tempfile::tempdir().unwrap();
    save_sets(&dir.path().join("vault"), &lib);
    let mut app = App::blank(dir.path().join("vault"), None);
    let device = Device::open(dir.path()).unwrap();
    let root = device.root().to_path_buf();
    let friday = SavedNode::Group { category: Category::Sets, key: "3m2friday2222".into() };
    app.restore = Some((root.clone(), friday));
    app.install(root.clone(), Loaded::prepare(device, lib.clone()));
    assert!(app.visible.is_empty() && app.animating());
    let screen = super::super::ui::screen(&mut app, 120, 30);
    assert!(screen.contains("Reading the sets…"), "{screen}");
    read_sets(&mut app);
    assert_eq!(titles(&app), ["Tell You No Lie", "Never Grow Old"]);
    assert!(!app.animating());
    let l = app.loaded.as_ref().unwrap();
    let shown = l.tree_position(&NodeId::Group(Category::Sets, "3m2friday2222".into()));
    assert!(shown.is_some() && app.playlist_state.selected() == shown, "the tree's cursor on it");
    app.install(root.clone(), Loaded::prepare(Device::open(&root).unwrap(), lib));
    assert_eq!(titles(&app), ["Tell You No Lie", "Never Grow Old"]);
}

/// A set as it is on the drive: its tracks there, in the order played, written the way a
/// playlist is.
#[test]
fn exports_a_set() {
    let (dir, root) = demo_drive();
    let device = Device::open_export(&root).unwrap();
    let lib = device.library().unwrap();
    let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
    let entry = |i: usize| SetEntry::from_track(&lib.tracks[i], EntryOrigin::Session, None);
    let elsewhere = SetEntry { file: Some("/Contents/elsewhere.mp3".into()), ..entry(0) };
    let tracks = vec![entry(1), elsewhere, entry(0)];
    let friday = set("3m2friday2222", "2026-10-03", Some("Friday at the Warehouse"), None, tracks);
    SetBook { sets: vec![friday], ..Default::default() }.save(&vault).unwrap();
    let mut app = App::blank(vault.root().to_path_buf(), None);
    app.install(root.clone(), Loaded::prepare(device, lib.clone()));
    read_sets(&mut app);
    select_tree(&mut app, NodeId::Browse);
    select_tree(&mut app, NodeId::Category(Category::Sets));
    select_tree(&mut app, NodeId::Group(Category::Sets, "3m2friday2222".into()));

    app.perform(Act::ExportList, None);
    let Some(Modal::Prompt(p)) = &app.modal else { panic!("no prompt: {}", last_message(&app)) };
    assert!(p.text.ends_with("/2026-10-03 Friday at the Warehouse.m3u8"), "{}", p.text);
    let out = dir.path().join("out").join("friday.m3u8");
    app.on_key(KeyEvent::new(KeyCode::Char('u'), KeyModifiers::CONTROL));
    press(&mut app, &format!("{}\n", out.display()));
    wait(&mut app, |a| a.job.is_none());
    assert!(last_message(&app).ends_with(": 2 tracks"), "{}", last_message(&app));
    let m3u8 = std::fs::read_to_string(&out).unwrap();
    let (first, second) = (&lib.tracks[1], &lib.tracks[0]);
    let at = |t: &Track| m3u8.find(&format!(",{} - {}\n", t.artist, t.title)).unwrap();
    assert!(m3u8.starts_with("#EXTM3U\n#PLAYLIST:2026-10-03 Friday at the Warehouse\n"), "{m3u8}");
    assert!(at(first) < at(second), "in the order played: {m3u8}");
    assert!(!m3u8.contains("elsewhere"), "{m3u8}");
}

/// Regression: a failed sign-in's error stayed on screen after leaving the Publish view, over
/// every other view until esc. Leaving a view puts its errors away (they're still in the log);
/// showing the same view again, or an info message, doesn't.
#[test]
fn leaving_a_view_puts_its_errors_away() {
    let (mut app, _dir) = app_with(library());
    app.set_view(View::Profile);
    app.toast("signing in: it broke", Level::Error);
    app.toast("older error held", Level::Error);
    app.set_view(View::Profile);
    assert!(app.toast.is_some() && app.held.is_some(), "the same view again keeps them");
    app.set_view(View::Library);
    assert!(app.toast.is_none() && app.held.is_none());
    assert!(app.log.iter().any(|(m, ..)| m == "signing in: it broke"), "still in the log");
    app.toast("loaded", Level::Info);
    app.set_view(View::Drives);
    assert!(app.toast.is_some(), "an info message goes in its own time");
}

#[test]
fn errors_stay_until_esc_and_every_message_is_kept() {
    let (mut app, _dir) = app_with(library());
    app.toast("can't read it", Level::Error);
    app.toast("added 1 to the queue", Level::Info);
    assert_eq!(app.held.as_deref(), Some("can't read it"), "the error stays above the newer message");
    // Info messages go after a while; errors don't.
    app.toast.as_mut().unwrap().2 -= Duration::from_secs(10);
    app.tick();
    assert!(app.toast.is_none() && app.held.is_some());
    app.toast("worse", Level::Error);
    // As old as the info message that went, no older: an `Instant` can't go back past the
    // machine's boot, which a CI runner may have done minutes ago.
    app.toast.as_mut().unwrap().2 -= Duration::from_secs(10);
    app.tick();
    assert!(app.toast.is_some());
    // The first esc puts errors away (and does nothing else).
    press(&mut app, "m");
    press(&mut app, "\u{1b}");
    assert!(app.toast.is_none() && app.held.is_none());
    assert_eq!(app.marks.len(), 1);
    // The log has everything, and the messages show it until enter or esc.
    assert_eq!(app.log.len(), 3);
    app.perform(Act::Messages, None);
    assert!(app.show_log);
    let s = super::super::ui::screen(&mut app, 80, 24);
    assert!(s.contains("Messages") && s.contains("can't read it") && s.contains("worse"), "{s}");
    press(&mut app, "x");
    assert!(app.show_log, "x leaves it open");
    press(&mut app, "\n");
    assert!(!app.show_log, "enter closes it");
    // A long message wraps, in rows of its own between the deck and the status row.
    let long = format!("{} end", "word ".repeat(30));
    app.toast(long, Level::Info);
    press(&mut app, "/");
    let toast = app.toast.take();
    let quiet = super::super::ui::screen(&mut app, 60, 20);
    app.toast = toast;
    let s = super::super::ui::screen(&mut app, 60, 20);
    let rows: Vec<&str> = s.lines().collect();
    assert!(rows[19].starts_with("  SEARCH  / "), "{s}");
    assert!(rows[17].contains("end") && rows[15].contains("word"), "{s}");
    // The strip stays whole, three rows up: the rows it had are the message's.
    let quiet: Vec<&str> = quiet.lines().collect();
    assert_eq!(rows[12..15], quiet[15..18], "{s}");
}

#[test]
fn remembers_the_queue_view_and_modes() {
    let dir = tempfile::tempdir().unwrap();
    let vault = dir.path().join("vault");
    std::fs::create_dir(dir.path().join("drive")).unwrap();
    let mut app = App::with_library(&dir.path().join("drive"), library());
    let root = app.loaded.as_ref().unwrap().root().to_path_buf();
    // The app's vault is inside the test drive (not saved there), so save beside another.
    app.vault_root = vault.clone();
    press(&mut app, "ma");
    app.shuffle = true;
    app.repeat = Repeat::All;
    app.view = View::Mixes;
    let lib = app.loaded.as_ref().unwrap().library.clone();
    app.queue = Queue {
        library: lib.clone(),
        items: (0..4).collect(),
        root: root.clone(),
        drive: "TEST".into(),
        order: vec![2, 0, 1, 3],
        pos: 1,
        name: String::new(),
    };
    app.resume = Some(Duration::from_secs(95));
    app.save_state();

    let saved = state::load(&vault).unwrap();
    assert_eq!(saved.view.as_deref(), Some("Recordings"));
    assert!(saved.shuffle && saved.repeat.as_deref() == Some("all"));
    assert_eq!(saved.queue_picks.len(), 1);
    let q = saved.queue.as_ref().unwrap();
    assert_eq!((q.pos, q.at_ms), (1, 90_000), "where it was, to the last 15 seconds");
    assert_eq!(q.tracks[0], lib.tracks[2].file_path, "in the order it plays");

    // The next run: the queue's picks straight away, the list it plays on with once its drive is read.
    let mut next = App::blank(vault, None);
    next.apply_saved(&saved, true);
    assert_eq!(next.queue_picks.len(), 1);
    assert!(next.shuffle && next.repeat == Repeat::All);
    assert!(next.queue.is_empty());
    let device = Device::open(&root).unwrap();
    next.install(root.clone(), Loaded::prepare(device, library()));
    assert_eq!(next.queue.len(), 4);
    let (t, at) = next.resumable().unwrap();
    assert_eq!((t.title.as_str(), at), ("Around the World", Duration::from_secs(90)));
    assert!(super::super::ui::screen(&mut next, 100, 30).contains("carries on with"));
    // Moving on in the queue instead forgets where that track was.
    press(&mut next, "n");
    assert!(next.resume.is_none() && next.resumable().is_none());
}

/// A folder of sets opened in the Mixes view lists the recordings in it and its subfolders
/// (not hidden ones, nor other files), is listed again on the next run with what's new in it,
/// and `del` forgets it.
#[test]
fn mixes_lists_a_folder_of_sets_and_remembers_it() {
    let dir = tempfile::tempdir().unwrap();
    let sets = dir.path().join("mixes");
    let files = [
        "tachycardia/Tierney Cyren.mp3",
        "tachycardia/._Tierney Cyren.mp3",
        "one shot/techno/Untitled.mp3",
        "loose.WAV",
        "notes.txt",
        ".old/x.wav",
    ];
    for f in files {
        let p = sets.join(f);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, "x").unwrap();
    }
    let listed = |app: &mut App| {
        let until = Instant::now() + Duration::from_secs(5);
        while let Ok(msg) = app.rx.recv_timeout(until.saturating_duration_since(Instant::now())) {
            let done = matches!(msg, Msg::MixFolders(..));
            app.handle_msg(msg);
            if done {
                break;
            }
        }
    };
    let shown = |app: &App| app.mix.sources.iter().map(|s| format!("{} · {}", s.name, s.place)).collect::<Vec<_>>();

    let vault = dir.path().join("vault");
    let mut app = App::blank(vault.clone(), None);
    app.view = View::Mixes;
    app.perform(Act::MixOpen, None);
    press(&mut app, &format!("{}\n", sets.display()));
    listed(&mut app);
    let techno = Path::new("one shot").join("techno");
    assert_eq!(
        shown(&app),
        [
            "loose.WAV · mixes".into(),
            format!("Untitled.mp3 · {}", techno.display()),
            "Tierney Cyren.mp3 · tachycardia".into()
        ]
    );
    assert!(app.toast.as_ref().is_some_and(|(m, ..)| m.starts_with("3 recordings in")), "{:?}", app.toast);
    app.save_state();

    std::fs::write(sets.join("tachycardia/encore.flac"), "x").unwrap();
    let mut next = App::blank(vault.clone(), None);
    next.apply_saved(&state::load(&vault).unwrap(), false);
    next.view = View::Mixes;
    // Drawing the view lists the folders.
    super::super::ui::screen(&mut next, 100, 30);
    listed(&mut next);
    assert_eq!(next.mix.sources.len(), 4, "{:?}", shown(&next));
    assert!(super::super::ui::screen(&mut next, 100, 30).contains("encore.flac"));

    press(&mut next, "\u{7f}");
    assert!(next.mix.sources.is_empty() && next.mix.folders.is_empty(), "{:?}", shown(&next));
}

/// A library the size of a big collection, made up: `n` tracks with a few thousand artists,
/// albums and genres, every key and tempo; 500 folders two deep holding ten playlists of a
/// hundred tracks each; and twenty history lists.
fn big_library(n: u32) -> Library {
    use locallibrary::Playlist;
    let keys = ["1A", "2A", "3B", "8A", "8B", "Am", "F#m", "12B", "Ebm", "C"];
    let tracks = (1..=n)
        .map(|id| {
            let mut t = track(id, &format!("Artist {}", id % 4000), &format!("Title {id}"));
            t.album = format!("Album {}", id % 6000);
            t.genre = format!("Genre {}", id % 120);
            t.label = format!("Label {}", id % 900);
            t.comment = if id % 7 == 0 { format!("comment {id}") } else { String::new() };
            t.key = keys[id as usize % keys.len()].into();
            t.bpm = 90.0 + (id % 800) as f64 / 10.0;
            t.rating = (id % 6) as u8;
            t.play_count = (id % 13) as u16;
            t.date_added = format!("20{:02}-{:02}-01", 10 + id % 16, 1 + id % 12);
            t.file_path = format!("/Contents/Artist {}/Album {}/{id}.mp3", id % 4000, id % 6000);
            t
        })
        .collect();
    let mut playlists = Vec::new();
    let mut id = 0;
    let mut next = || {
        id += 1;
        id
    };
    let node = |id, parent, name: String, folder, track_ids| Playlist {
        id,
        parent_id: parent,
        name,
        is_folder: folder,
        sort_order: id,
        track_ids,
    };
    for f in 0..50 {
        let top = next();
        playlists.push(node(top, None, format!("Folder {f}"), true, Vec::new()));
        for g in 0..9 {
            let sub = next();
            playlists.push(node(sub, Some(top), format!("Sub {g}"), true, Vec::new()));
            for p in 0..10 {
                let start = (f * 9 + g) * 10 + p;
                let ids = (0..100).map(|k| (start * 37 + k * 101) % n + 1).collect();
                playlists.push(node(next(), Some(sub), format!("List {p}"), false, ids));
            }
        }
    }
    let history =
        (0..20).map(|h| node(100_000 + h, None, format!("HISTORY {h:03}"), false, (1..60).collect())).collect();
    Library { tracks, playlists, history_playlists: 20, history }
}

/// What runs on the UI thread stays quick with 50,000 tracks and 5,000 playlists (the bound
/// is for a debug build, many times what each takes); the rest runs in the background.
#[test]
fn a_big_library_stays_quick() {
    let dir = tempfile::tempdir().unwrap();
    // Reading and indexing the drive happen in the background: they only have to finish.
    let loaded = Loaded::prepare(Device::open(dir.path()).unwrap(), big_library(50_000));
    let root = loaded.root().to_path_buf();
    let mut app = App::blank(dir.path().join("vault"), None);
    let check = |what: &str, t: Instant| {
        let took = t.elapsed();
        assert!(took < Duration::from_secs(1), "{what} took {took:?}");
    };
    let t = Instant::now();
    app.install(root.clone(), loaded);
    check("showing the library", t);
    assert_eq!(app.visible.len(), 50_000);

    // Sort ranks and Browse's groups come from the background (other messages are left: the
    // drive here is an empty folder, which the player would take for unplugged).
    while app.loaded.as_ref().unwrap().ranks.len() < browse::SORT_FIELDS.len() {
        if let msg @ Msg::Indexed(..) = app.rx.recv_timeout(Duration::from_secs(60)).expect("indexed") {
            app.handle_msg(msg);
        }
    }
    let t = Instant::now();
    let l = app.loaded.as_mut().unwrap();
    let folders: Vec<NodeId> =
        l.library.playlists.iter().filter(|p| p.is_folder).map(|p| NodeId::Playlist(p.id)).collect();
    let mut rows = 0;
    for level in
        [NodeId::Browse, NodeId::Playlists].into_iter().chain(Category::ALL.map(NodeId::Category)).chain(folders)
    {
        l.open(&level);
        rows += l.tree.len();
    }
    check("opening every folder and category", t);
    assert!(rows > 5_000);

    for field in browse::SORT_FIELDS {
        let t = Instant::now();
        app.sort = Some(SortKey { field, descending: false });
        app.refresh_visible();
        check(&format!("sorting by {field:?}"), t);
    }

    // Typing waits for a pause; each search is then one pass over the tracks.
    let t = Instant::now();
    press(&mut app, "/artist 12");
    check("typing", t);
    assert!(app.search_due.is_some(), "not searched on every key");
    let t = Instant::now();
    app.flush_search();
    check("a search", t);
    assert!(!app.visible.is_empty() && app.visible.len() < 50_000);
    app.on_key(KeyEvent::new(KeyCode::Char('u'), KeyModifiers::CONTROL));
    press(&mut app, "bpm:120-128 key:8A~ -genre:\"genre 1\" title");
    let t = Instant::now();
    press(&mut app, "\n");
    check("a filter", t);
    assert!(!app.visible.is_empty());

    // Playing queues the whole list without copying it.
    press(&mut app, "\u{1b}");
    assert_eq!(app.visible.len(), 50_000);
    let t = Instant::now();
    app.play_selected();
    check("queueing every track", t);
    assert_eq!(app.queue.len(), 50_000);

    // Finding a list again after the drive is read again.
    let l = app.loaded.as_ref().unwrap();
    let deep = l.library.playlists.iter().rev().find(|p| !p.is_folder).unwrap();
    let saved = l.save_node(&NodeId::Playlist(deep.id));
    let t = Instant::now();
    assert_eq!(l.find_node(&saved), Some(NodeId::Playlist(deep.id)));
    check("finding a playlist by its path", t);
}

#[test]
fn tracks_open_in_the_background() {
    let (mut app, _dir) = app_with(library());
    let l = app.loaded.as_ref().unwrap();
    let (track, root) = (l.library.tracks[0].clone(), l.root().to_path_buf());
    app.now = Some(NowPlaying {
        id: 5,
        key: None,
        root,
        analysis: TrackAnalysis::default(),
        waves: Default::default(),
        filled: Default::default(),
        art: None,
        duration: Duration::from_secs(300),
        phrases: Vec::new(),
        matches: None,
        playlists: Vec::new(),
        loading: true,
        opening: true,
        advancing: false,
        track,
    });
    // A seek before the audio is in waits for it.
    app.seek_to(Duration::from_secs(30));
    assert_eq!(app.pending_seek, Some(Duration::from_secs(30)));
    // What comes back for a track started before this one is dropped.
    app.toast = None;
    app.handle_msg(Msg::Opened(4, Err("gone".into())));
    assert!(app.now.is_some() && app.toast.is_none());
    app.handle_msg(Msg::Opened(5, Err("can't decode it".into())));
    assert!(app.now.is_none());
    assert_eq!(app.toast.as_ref().map(|t| t.0.as_str()), Some("Daft Punk - Around the World: can't decode it"));
}

/// A file opened in the background plays, from where it was asked to start. (No device:
/// what plays is read from a mixer.)
#[test]
fn plays_a_file_opened_in_the_background() {
    let dir = tempfile::tempdir().unwrap();
    // Two seconds counting up: 16-bit mono WAV at 8 kHz.
    let ramp: Vec<i16> = (0..16_000).collect();
    let path = dir.path().join("set.wav");
    std::fs::write(&path, super::super::audio::tests::wav_of(8000, &ramp)).unwrap();
    let (mut audio, mut out) = Audio::offline(8000);
    audio.set_volume(1.0);
    let mut app = App::blank(dir.path().join("vault"), Some(audio));
    let mut track = track(1, "DJ", "Set");
    track.duration_secs = 2;
    app.play_file(&path, track, Duration::from_millis(500));
    assert!(app.now.as_ref().is_some_and(|n| n.opening));
    wait(&mut app, |a| a.now.as_ref().is_some_and(|n| !n.opening));
    assert!(app.audio.as_ref().unwrap().is_loaded());
    assert_eq!(app.now.as_ref().unwrap().duration, Duration::from_secs(2));
    assert!(app.pending_seek.is_none() && app.position() >= Duration::from_millis(400), "{:?}", app.position());
    assert_eq!((out.next().unwrap() * 32768.0).round(), 4000.0, "from half a second in");
}

/// Near the end of a track the next is opened and queued behind it: the player goes straight
/// on to it, and so does what it shows. One at another sample rate starts as the playing one
/// ends. Skipping or changing repeat drops what was opened. (No device: what plays is read
/// from a mixer.)
#[test]
fn plays_the_queue_without_gaps() {
    let (_dir, mut app, mut out) = playing_wavs(&[8000, 8000, 16000]);
    wait(&mut app, |a| a.now.as_ref().is_some_and(|n| !n.opening));
    // Under 30 seconds from the end: the next one's opened, and queued.
    wait(&mut app, |a| a.upcoming.as_ref().is_some_and(|u| u.queued && !u.now.loading));
    assert!(matches!(app.upcoming.as_ref().unwrap().next, Next::From { pos: 1, .. }));
    let played: Vec<f32> = (&mut out).take(4400).collect();
    let level = |s: f32| (s * 32768.0).round();
    assert_eq!((level(played[0]), level(played[3999]), level(played[4000])), (1000.0, 1000.0, 2000.0), "no gap");
    app.tick();
    let showing = |app: &App| app.now.as_ref().map(|n| (app.queue.pos, n.track.title.clone(), n.opening));
    assert_eq!(showing(&app), Some((1, "Track 2".into(), false)));
    assert!((ms(50)..ms(52)).contains(&app.position()), "{:?}", app.position());

    // Track 3 is at 16 kHz: opened, but kept to start once track 2 ends.
    wait(&mut app, |a| a.upcoming.as_ref().is_some_and(|u| u.file.is_some() && !u.queued));
    (&mut out).take(3700).for_each(drop);
    wait(&mut app, |a| a.queue.pos == 2);
    assert_eq!(showing(&app), Some((2, "Track 3".into(), false)));
    assert!(app.audio.as_ref().is_some_and(|a| a.is_loaded()));

    // Repeat all: track 1 comes next (at 8 kHz: kept, not queued). Repeat one: track 3
    // again, queued.
    app.perform(Act::Repeat, None);
    assert!(app.upcoming.is_none());
    wait(&mut app, |a| {
        a.upcoming.as_ref().is_some_and(|u| u.next == Next::From { pos: 0, item: 0 } && u.file.is_some())
    });
    app.perform(Act::Repeat, None);
    wait(&mut app, |a| a.upcoming.as_ref().is_some_and(|u| u.next == Next::From { pos: 2, item: 2 } && u.queued));
    // Skipping starts the next track afresh.
    press(&mut app, "n");
    assert!(app.upcoming.is_none() && app.now.as_ref().is_some_and(|n| n.opening));
}

/// A track that won't open moves the queue on past it, and a set played after that leaves the
/// queue where it went, for afterwards (LOC-1473, as the queue property found it).
#[test]
fn a_set_keeps_the_queue_where_a_missing_track_moved_it() {
    let (dir, mut app, _out) = playing_wavs(&[8000, 8000, 8000]);
    std::fs::remove_file(dir.path().join("Contents/2.wav")).unwrap();
    opened(&mut app);
    press(&mut app, "n");
    wait(&mut app, |a| a.now.as_ref().is_some_and(|n| !n.opening));
    assert_eq!((app.queue.pos, title(&app)), (2, Some("Track 3".into())), "on past track 2");
    let set = dir.path().join("Contents/1.wav");
    let mut t = track(9, "DJ", "Set");
    t.file_path = set.display().to_string();
    app.play_file(&set, t, Duration::ZERO);
    wait(&mut app, |a| a.now.as_ref().is_some_and(|n| !n.opening));
    assert_eq!(title(&app).as_deref(), Some("Set"));
    assert_eq!((app.queue.len(), app.queue.pos), (3, 2), "the queue stays");
}

/// Ejecting a drive stops playing from it, the track opened ahead too; another drive's
/// track plays on.
#[test]
fn ejecting_lets_go_of_the_drive() {
    let (dir, mut app, _out) = playing_wavs(&[8000, 8000]);
    wait(&mut app, |a| a.now.as_ref().is_some_and(|n| !n.opening));
    app.let_go_of(Path::new("/Volumes/ELSEWHERE"));
    assert!(app.now.is_some(), "not this drive's");
    let root = app.loaded.as_ref().unwrap().root().to_path_buf();
    app.let_go_of(&root);
    assert!(app.now.is_none() && app.upcoming.is_none());
    assert!(!app.audio.as_ref().unwrap().is_loaded());
    drop(dir);
}

/// Ejecting the drive a track plays from waits for the track's file, read ahead on a thread of
/// its own, to close: stopped, the track goes only as the output plays on, a moment later.
#[test]
fn ejecting_waits_for_the_tracks_file_to_close() {
    use std::sync::atomic::{AtomicBool, Ordering};
    let (_dir, mut app, mut out) = playing_wavs(&[8000]);
    wait(&mut app, |a| a.now.as_ref().is_some_and(|n| !n.opening));
    let root = app.loaded.as_ref().unwrap().root().to_path_buf();
    assert!(audio::open_under(&root));
    let open_at_eject = Arc::new(Mutex::new(None));
    let (seen, r) = (open_at_eject.clone(), root.clone());
    let drives = vec![locallibrary::op::Touched::path(&root, false, Vec::new())];
    let applying: Box<dyn Fn() + Send + Sync> = Box::new(move || *seen.lock().unwrap() = Some(audio::open_under(&r)));
    let plan = Plan { operation: "eject", drives, applying: Some(applying), ..Default::default() };
    app.plan(root, move |_| Ok(Box::new(plan)));
    settle(&mut app);
    let playing = Arc::new(AtomicBool::new(true));
    let output = playing.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(200));
        while output.load(Ordering::SeqCst) {
            out.by_ref().take(80).for_each(drop);
            std::thread::sleep(Duration::from_millis(10));
        }
    });
    press(&mut app, "y");
    wait(&mut app, |a| a.job.is_none());
    playing.store(false, Ordering::SeqCst);
    assert_eq!(*open_at_eject.lock().unwrap(), Some(false), "closed when the eject went on");
}

/// The queue played on to a track on another drive (LOC-995, as the queue property found it): letting go of
/// the export's drive leaves that track playing, and going to it leaves the library's search alone, since
/// only the drive open in the library has a list to show it in.
#[test]
fn another_drives_track_in_the_queue_outlasts_this_drive() {
    let (_dir, mut app, _out) = playing_wavs(&[8000, 8000]);
    let root = app.loaded.as_ref().unwrap().root().to_path_buf();
    app.queue_picks.clear();
    app.queue_picks.add(Path::new("/Volumes/OTHER"), "OTHER", [track(7, "DJ", "Elsewhere")]);
    (app.show_queue, app.focus, app.deck_layout) = (true, Focus::Queue, false);
    app.queue_state.select(Some(0));
    press(&mut app, "\n");
    let playing = |app: &App| app.now.as_ref().map(|n| (n.track.title.clone(), n.root.clone()));
    assert_eq!(playing(&app), Some(("Elsewhere".into(), PathBuf::from("/Volumes/OTHER"))));
    app.focus = Focus::Tracks;
    press(&mut app, "/zzz\n");
    app.perform(Act::GoTo, None);
    assert_eq!(app.query, "zzz", "no list here has it");
    app.let_go_of(&root);
    assert_eq!(playing(&app), Some(("Elsewhere".into(), PathBuf::from("/Volumes/OTHER"))), "it plays on");
    assert!(!app.upcoming.as_ref().is_some_and(|u| u.now.root.starts_with(&root)), "nothing of the drive up next");
}

/// Space while a track is still opening (a slow drive) isn't lost: the track opens paused, or
/// playing after a second press.
#[test]
fn space_while_opening_says_how_the_track_starts() {
    let (_dir, mut app, _out) = playing_wavs(&[8000, 8000]);
    press(&mut app, " ");
    assert!(app.now.as_ref().is_some_and(|n| n.opening) && !app.playback().1, "shown paused");
    opened(&mut app);
    assert!(app.audio.as_ref().unwrap().is_loaded() && !app.is_playing());
    press(&mut app, "n");
    press(&mut app, "  ");
    opened(&mut app);
    assert!(app.is_playing());
}

/// Single play: nothing's opened ahead, and at the end of a track the player stops, with the
/// next one ready for space.
/// Full screen, the best match is picked as the matches arrive; ↑↓ pick another and enter
/// queues it to play next, marked in the list. Autoplay turns off there too.
#[test]
fn full_screen_queues_a_match_to_play_next() {
    let (_dir, mut app, _out) = playing_wavs(&[8000, 8000, 8000]);
    wait(&mut app, |a| a.now.as_ref().is_some_and(|n| !n.loading));
    let mix = |index| Mix { index, key: Camelot::parse("8A").unwrap(), relation: Relation::Same, tempo_gap: 0.0 };
    let (library, root) = (app.queue.library.clone(), app.queue.root.clone());
    let id = app.now.as_ref().unwrap().id;
    let info =
        TrackInfo { matches: Some(Matches { library, root, items: vec![mix(2), mix(1)] }), ..Default::default() };
    app.handle_msg(Msg::TrackInfo(id, Box::new(info)));
    app.deck_layout = true;
    assert_eq!(app.next_pick.selected(), Some(0));
    press(&mut app, "j\n");
    assert_eq!(last_message(&app), "next: DJ - Track 2");
    press(&mut app, "k\n");
    // Into the queue, the last picked to play next first; the list stays as it was.
    let up: Vec<&str> = app.queue_picks.up_next().map(|t| t.track.title.as_str()).collect();
    assert_eq!(up, ["Track 3", "Track 2"]);
    assert_eq!(app.queue.len(), 3);
    // a puts the pick at the end.
    press(&mut app, "a");
    assert_eq!(last_message(&app), "already up next");
    let screen = super::super::ui::screen(&mut app, 200, 50);
    assert!(screen.contains("Track 3 next"), "{screen}");
    let hints = super::super::keymap::hints(&app, 200);
    assert!(hints.iter().any(|h| h.label == "play next") && hints.iter().any(|h| h.label == "hot cue"), "{hints:?}");
    app.perform(Act::Single, None);
    assert_eq!(last_message(&app), "autoplay off: stops after each track");
    press(&mut app, "n");
    assert_eq!(app.now.as_ref().unwrap().track.title, "Track 3");
}

#[test]
fn single_play_stops_after_each_track() {
    let (_dir, mut app, mut out) = playing_wavs(&[8000, 8000]);
    app.perform(Act::Single, None);
    wait(&mut app, |a| a.now.as_ref().is_some_and(|n| !n.opening));
    app.tick();
    assert!(app.upcoming.is_none());
    (&mut out).take(4100).for_each(drop);
    wait(&mut app, |a| a.now.is_none());
    let (t, at) = app.resumable().expect("ready");
    assert_eq!((t.title.as_str(), at, app.queue.pos), ("Track 2", Duration::ZERO, 1));
    assert!(super::super::ui::screen(&mut app, 120, 40).contains("single"));
    // Space plays it.
    press(&mut app, " ");
    assert!(app.now.as_ref().is_some_and(|n| n.track.title == "Track 2"));
}

fn ms(n: u64) -> Duration {
    Duration::from_millis(n)
}

fn title(app: &App) -> Option<String> {
    app.now.as_ref().map(|n| n.track.title.clone())
}

/// The output going away (unplugged headphones): it's let go of, with the track's file, and
/// the track waits where it was; space plays on through the output there is now.
#[test]
fn losing_the_output_lets_go_and_plays_on_through_another() {
    let (_dir, mut app, _out) = playing_wavs(&[8000, 8000]);
    app.outputs = super::super::audio::tests::OUTPUTS;
    opened(&mut app);
    app.seek_to(ms(100));
    app.audio.as_ref().unwrap().stream_failed("the device is gone", true);
    app.tick();
    assert!(app.audio.is_none(), "let go of");
    assert!(app.toast.as_ref().is_some_and(|t| t.0.contains("the device is gone")), "{:?}", app.toast);
    assert_eq!((title(&app), app.position(), app.is_playing()), (Some("Track 1".into()), ms(100), false));
    // A seek meanwhile moves where it waits.
    app.seek_to(ms(200));
    assert_eq!(app.position(), ms(200));
    press(&mut app, " ");
    output_opened(&mut app);
    assert!(app.audio.is_some(), "opened again");
    opened(&mut app);
    assert_eq!((title(&app), app.position(), app.is_playing()), (Some("Track 1".into()), ms(200), true));
    // A glitch is only said.
    app.audio.as_ref().unwrap().stream_failed("underrun", false);
    app.tick();
    assert!(app.audio.is_some() && app.is_playing());
}

/// With no output open, playing a track opens one in the background, which can take a while (a
/// Bluetooth or AirPlay device): the player goes on meanwhile, the track shows as opening, space
/// still says whether it starts paused, and once the output is open it plays, from where it was to
/// start. When no output opens, it says it can't play, and space carries on from there.
#[test]
fn the_first_play_opens_the_output_without_holding_up_the_player() {
    use super::super::audio::Outputs;
    use std::sync::{Condvar, Mutex};
    static GATE: Gate = (Mutex::new(false), Condvar::new());
    let (_dir, mut app, _out) = playing_wavs(&[8000, 8000]);
    opened(&mut app);
    app.stop();
    app.audio = None;
    app.outputs = Outputs { open: |name| open_when_let(&GATE, name), ..super::super::audio::tests::OUTPUTS };
    let (library, root) = (app.queue.library.clone(), app.queue.root.clone());
    app.play_tracks(library.clone(), vec![0, 1], root.clone(), 1);
    app.seek_to(ms(100));
    assert!(app.deck.opening.is_some() && app.animating(), "the output opening");
    // The track's file opens meanwhile, and waits for the output.
    wait(&mut app, |a| a.waiting_file.is_some());
    assert!(app.now.as_ref().is_some_and(|n| n.opening) && app.audio.is_none());
    press(&mut app, "  ");
    app.perform(Act::Quantize, None);
    assert!(!app.deck.quantize, "keys go on");
    let_open(&GATE);
    output_opened(&mut app);
    assert_eq!((title(&app), app.position(), app.is_playing()), (Some("Track 2".into()), ms(100), true));

    // No output at all: it can't play, and space carries on from where it was to start.
    app.stop();
    app.audio = None;
    app.outputs = Outputs::NONE;
    app.play_tracks(library, vec![0, 1], root, 0);
    app.seek_to(ms(200));
    output_opened(&mut app);
    assert_eq!(last_message(&app), "can't play: no audio output device");
    assert!(app.now.is_none() && app.waiting_file.is_none());
    assert_eq!(app.resumable().map(|(t, at)| (t.title.clone(), at)), Some(("Track 1".into(), ms(200))));
}

/// n at the end of the list, with a match picked to play next, plays the pick: with the output
/// gone and none to open, it says it can't play, and the pick waits for space. Hegel's
/// counterexample to the queue property, whose oracle counted only the list's tracks.
#[test]
fn n_at_the_lists_end_plays_the_pick() {
    let (_dir, mut app, _out) = playing_files(&[(8000, 4000); 3]);
    app.outputs = super::super::audio::tests::OUTPUTS;
    let (library, root) = (app.queue.library.clone(), app.queue.root.clone());
    app.play_tracks(library.clone(), vec![0, 1, 2], root.clone(), 2);
    opened(&mut app);
    // Full screen, the match (track 1) picked to play next.
    let mix = Mix { index: 0, key: Camelot::parse("8A").unwrap(), relation: Relation::Same, tempo_gap: 0.0 };
    let matches = Matches { library, root, items: vec![mix] };
    let playing = app.now.as_ref().unwrap().id;
    app.handle_msg(Msg::TrackInfo(playing, Box::new(TrackInfo { matches: Some(matches), ..Default::default() })));
    app.deck_layout = true;
    press(&mut app, "\n");
    assert_eq!(last_message(&app), "next: DJ - Track 1");
    assert!(app.next_pos(false).is_none(), "the list has nothing after track 3");
    assert!(matches!(app.next_up(false), Some(Next::Pick(..))), "the pick does");
    // The output goes away, and none opens now.
    app.audio.as_ref().unwrap().stream_failed("the device is gone", true);
    app.tick();
    assert!(app.audio.is_none(), "let go of");
    app.outputs = Outputs::NONE;
    press(&mut app, "n");
    output_opened(&mut app);
    assert_eq!(last_message(&app), "can't play: no audio output device");
    assert!(app.now.is_none() && app.audio.is_none(), "stopped");
    assert_eq!(app.resumable().map(|(t, at)| (t.title.clone(), at)), Some(("Track 1".into(), Duration::ZERO)));
}

/// A key pressed as the player goes on to the next track, before a tick has caught up with
/// it, acts on the track playing: a seek isn't lost on the one that ended.
#[test]
fn a_seek_as_the_next_track_starts_moves_that_one() {
    let (_dir, mut app, mut out) = playing_wavs(&[8000, 8000]);
    wait(&mut app, |a| a.upcoming.as_ref().is_some_and(|u| u.queued));
    // Track 1 plays out (half a second at 8 kHz) and track 2 starts, with no tick since.
    (&mut out).take(4100).for_each(drop);
    key(&mut app, KeyCode::Right);
    app.tick();
    assert_eq!((title(&app), app.position()), (Some("Track 2".into()), ms(250)));
}

/// The queued track can play out too before a tick catches up (a short one, or a slow tick):
/// the tick goes on past both, so n from there doesn't skip the track after them.
#[test]
fn a_tick_after_the_queued_track_played_out_goes_on_past_it() {
    let (_dir, mut app, mut out) = playing_wavs(&[8000, 8000, 8000, 8000]);
    wait(&mut app, |a| a.upcoming.as_ref().is_some_and(|u| u.queued));
    // Tracks 1 and 2 play out (half a second each at 8 kHz), with no tick since.
    (&mut out).take(8100).for_each(drop);
    app.tick();
    assert_eq!((app.queue.pos, title(&app)), (2, Some("Track 3".into())));
}

/// Picking another output, the track carries on as it was: paused or playing, where it was
/// (or was going, while it opens), with its loop; a recorded set too, and the queue stays.
#[test]
fn switching_outputs_keeps_the_track_as_it_was() {
    use super::super::deck::{Loop, set_loop};
    let (dir, mut app, _out) = playing_wavs(&[8000, 8000]);
    app.outputs = super::super::audio::tests::OUTPUTS;
    let switch = |app: &mut App, down: usize| {
        app.perform(Act::Outputs, None);
        outputs_listed(app);
        for _ in 0..down {
            key(app, KeyCode::Down);
        }
        press(app, "\n");
        output_opened(app);
    };
    opened(&mut app);
    let looped = Loop { start: 100.0, end: 300.0, on: true };
    set_loop(&mut app, Some(looped));
    app.seek_to(ms(150));
    press(&mut app, " ");
    switch(&mut app, 1);
    assert_eq!(app.audio.as_ref().and_then(|a| a.device()), Some("Phones"));
    opened(&mut app);
    let state = |app: &App| (title(app), app.position(), app.is_playing(), app.deck.looped);
    assert_eq!(state(&app), (Some("Track 1".into()), ms(150), false, Some(looped)));

    // Switched while the next track opens: it opens playing, from where it was to start.
    press(&mut app, "n");
    app.seek_to(ms(120));
    switch(&mut app, 0);
    opened(&mut app);
    assert_eq!(state(&app), (Some("Track 2".into()), ms(120), true, None));

    // A recorded set, paused: still paused, and the queue is still there for afterwards.
    let path = dir.path().join("Contents/1.wav");
    let mut set = track(9, "DJ", "Set");
    set.file_path = path.display().to_string();
    app.play_file(&path, set, ms(50));
    opened(&mut app);
    press(&mut app, " ");
    switch(&mut app, 1);
    opened(&mut app);
    assert_eq!((title(&app), app.position(), app.is_playing()), (Some("Set".into()), ms(50), false));
    assert_eq!((app.queue.len(), app.queue.pos), (2, 1));
}

/// A file with no audio in it (only a header) plays nothing and ends at once: it's said, and
/// with repeat one it isn't opened again and again.
#[test]
fn a_track_with_no_audio_is_skipped_not_replayed() {
    let (_dir, mut app, mut out) = playing_files(&[(8000, 0)]);
    app.repeat = Repeat::One;
    // Played through an output, which keeps asking for samples.
    let mut play = |app: &mut App| {
        (&mut out).take(100).for_each(drop);
        std::thread::sleep(Duration::from_millis(5));
        app.tick();
    };
    let t = Instant::now();
    while app.now.as_ref().is_some_and(|n| n.opening) && t.elapsed() < Duration::from_secs(10) {
        play(&mut app);
    }
    while app.now.is_some() && t.elapsed() < Duration::from_secs(10) {
        play(&mut app);
    }
    assert!(last_message(&app).ends_with("there's no audio in it"), "{}", last_message(&app));
    for _ in 0..20 {
        play(&mut app);
    }
    assert!(app.now.is_none(), "not opened again");
}

/// A track that breaks while it plays (playing it panicked on the audio thread) is said, as
/// one that won't open is.
#[test]
fn a_track_that_breaks_while_playing_is_said() {
    let (_dir, mut app, mut out) = playing_wavs(&[8000]);
    opened(&mut app);
    app.audio.as_ref().unwrap().break_playing("a bad frame");
    (&mut out).take(100).for_each(drop);
    wait(&mut app, |a| a.now.is_none());
    let said = last_message(&app);
    assert!(said.contains("Track 1: a bad frame"), "{said}");
}

/// Holding `n` asks for one track after another: only the last is opened (the drive isn't
/// read for the others).
#[test]
fn starting_tracks_quickly_opens_only_the_last() {
    let (_dir, mut app, _out) = playing_wavs(&[8000; 6]);
    let opener = app.opener_idle();
    let busy = opener.lock().unwrap();
    // The first track may have been opened before that: only what the keys ask for counts.
    while app.rx.try_recv().is_ok() {}
    press(&mut app, "nnnnn");
    drop(busy);
    let last = app.now.as_ref().unwrap().id;
    let mut opened = Vec::new();
    while let Ok(msg) = app.rx.recv_timeout(Duration::from_secs(5)) {
        if let Msg::Opened(id, _) = msg {
            opened.push(id);
        }
        if opened.contains(&last) {
            break;
        }
    }
    assert_eq!(opened, [last]);
}

/// Tracks asked for one after another while one is being opened: only the last started is
/// read (the next track, opened ahead, isn't dropped by it), and a panic in one is sent as
/// its failure.
#[test]
fn the_opener_reads_only_the_latest_start() {
    let (tx, rx) = channel();
    let mut opener = Opener::default();
    let read = Arc::new(Mutex::new(Vec::new()));
    let busy = opener.idle.clone();
    let held = busy.lock().unwrap();
    for (id, starts) in [(1, true), (2, true), (3, false), (4, true), (5, false)] {
        let read = read.clone();
        opener.open(
            &tx,
            id,
            starts,
            Box::new(move |o: &Opening| {
                read.lock().unwrap().push(id);
                o.send(Msg::Note(id.to_string(), Level::Info));
            }),
        );
    }
    opener.open(&tx, 6, false, Box::new(|_: &Opening| panic!("no such file")));
    drop(held);
    let mut said = Vec::new();
    while said.len() < 4 {
        match rx.recv_timeout(Duration::from_secs(5)).expect("sent") {
            Msg::Note(id, _) => said.push(id),
            Msg::Opened(6, Err(e)) => said.push(e),
            Msg::TrackInfo(6, _) => said.push("info".into()),
            _ => {}
        }
    }
    assert_eq!(*read.lock().unwrap(), [4, 5]);
    assert_eq!(said[..2], ["4", "5"]);
    assert!(said[2].contains("no such file") && said[3] == "info", "{said:?}");
}

/// A panic on one of the library's own threads (a scoped worker) is said as it was, rather
/// than as the worker that started it re-raises it (`probe worker panicked`).
#[test]
fn a_panic_on_a_library_thread_is_said_as_it_was() {
    let said = caught(|| {
        // What the panic hook notes, on each thread.
        std::thread::scope(|s| s.spawn(|| note("no sample rate (probe.rs:1)".into())).join().unwrap());
        note("probe worker panicked".into());
        panic!("probe worker panicked");
    })
    .unwrap_err();
    assert!(said.ends_with(": no sample rate (probe.rs:1)"), "{said}");
    let said = caught(|| panic!("on its own")).unwrap_err();
    assert!(said.ends_with(": on its own"), "the last one isn't said again: {said}");
}

/// A worker that panics (a bug, or a file the library trips over) is said, and what waits
/// for it stops waiting: here, the job the plan was for.
#[test]
fn a_worker_that_panics_says_so_and_lets_go() {
    let (mut app, _dir) = app_with(library());
    let root = app.loaded.as_ref().unwrap().root().to_path_buf();
    app.plan(root, |_| panic!("the plan fell over"));
    assert!(app.job.is_some());
    wait(&mut app, |a| a.job.is_none());
    assert!(last_message(&app).contains("the plan fell over"), "{}", last_message(&app));
    app.perform(Act::Check, None);
    assert!(app.job.is_some(), "the next job can start");
}

/// The volumes are polled once at a time: a mount whose `stat` hangs doesn't pile them up.
#[test]
fn one_volume_poll_at_a_time() {
    let (mut app, _dir) = app_with(library());
    app.volumes_in_flight = true;
    let due = Instant::now() - Duration::from_secs(5);
    app.last_volume_poll = due;
    app.tick();
    assert_eq!(app.last_volume_poll, due, "not polled again");
    app.handle_msg(Msg::Volumes(Vec::new(), None));
    app.tick();
    assert!(app.volumes_in_flight && app.last_volume_poll > due);
}

/// The times the screen shows are made again with each poll of the volumes, once a second, so a
/// new time zone shows then.
#[test]
fn the_volume_poll_lets_the_shown_times_go() {
    use crate::tui::ui::shown_time;
    let (mut app, _dir) = app_with(library());
    let at = chrono::DateTime::UNIX_EPOCH;
    let shown = shown_time(at, "%Y-%m-%d");
    app.tick();
    assert!(std::rc::Rc::ptr_eq(&shown, &shown_time(at, "%Y-%m-%d")), "let go before a poll");
    app.last_volume_poll = Instant::now() - Duration::from_secs(5);
    app.tick();
    assert!(!std::rc::Rc::ptr_eq(&shown, &shown_time(at, "%Y-%m-%d")), "kept past a poll");
}

/// A poll of the volumes that keeps failing is said once, not every second, until one works.
#[test]
fn a_failing_volume_poll_is_said_once() {
    let (mut app, _dir) = app_with(library());
    let said = |app: &App| app.log.iter().filter(|(m, ..)| m == "the watcher fell over").count();
    for _ in 0..3 {
        app.handle_msg(Msg::Failed(Work::Volumes, "the watcher fell over".into()));
    }
    assert_eq!(said(&app), 1);
    app.handle_msg(Msg::Volumes(Vec::new(), None));
    app.handle_msg(Msg::Failed(Work::Volumes, "the watcher fell over".into()));
    assert_eq!(said(&app), 2);
}

/// A details lookup that failed (it panicked on the track) isn't started again while that
/// track stays selected: the panel says so, and the screen stops redrawing at animation
/// rate. Another track is looked up as usual.
#[test]
fn a_failed_details_lookup_is_not_asked_again() {
    let (mut app, _dir) = app_with(library());
    app.show_details = true;
    let generation = app.loaded.as_ref().unwrap().generation;
    let settled = |app: &mut App, row: usize| {
        app.track_state.select(Some(row));
        let i = app.selected_track().unwrap();
        app.details_seen = Some((generation, i, Instant::now() - Duration::from_secs(1)));
        i
    };
    let i = settled(&mut app, 0);
    app.want_details();
    assert_eq!(app.details_asked, Some((generation, i)));
    app.handle_msg(Msg::Failed(Work::Details(generation, i), "it fell over".into()));
    app.want_details();
    assert_eq!(app.details_asked, None, "not asked again");
    assert!(!app.animating());
    let s = super::super::ui::screen(&mut app, 140, 30);
    assert!(s.contains("couldn't look for matches"), "{s}");

    let j = settled(&mut app, 1);
    app.want_details();
    assert_eq!(app.details_asked, Some((generation, j)));
}

/// A plan (or a task's results) ready while another dialog is open waits for it to close:
/// what's typed there stays there, and the confirmation still ignores keys at first.
#[test]
fn a_plan_waits_for_the_dialog_open() {
    let (_dir, root) = demo_drive();
    let device = Device::open_export(&root).unwrap();
    let lib = device.library().unwrap();
    let mut app = App::blank(root.join("vault"), None);
    app.install(root.clone(), Loaded::prepare(device, lib));
    app.track_state.select(Some(1));
    press(&mut app, "e4");
    written(&mut app);
    press(&mut app, "uel");
    wait(&mut app, |a| a.job.is_none());
    assert!(matches!(app.modal, Some(Modal::Prompt(_))), "the prompt stays");
    press(&mut app, "Friday y");
    let Some(Modal::Prompt(p)) = &app.modal else { panic!("no prompt") };
    assert!(p.text.ends_with("Friday y"), "{}", p.text);
    press(&mut app, "\u{1b}");
    app.tick();
    assert!(matches!(app.modal, Some(Modal::Confirm(_))), "then the plan");
    just_shown(&mut app);
    press(&mut app, "y");
    assert!(matches!(app.modal, Some(Modal::Confirm(_))) && app.job.is_none(), "keys right as it appears are ignored");

    // Behind a search being typed too.
    press(&mut app, "\u{1b}");
    press(&mut app, "u/demo");
    wait(&mut app, |a| a.job.is_none());
    assert!(app.searching && app.modal.is_none() && app.query == "demo");
    press(&mut app, "\n");
    app.tick();
    assert!(matches!(app.modal, Some(Modal::Confirm(_))));
}

/// The Drives view's menu acts on the drive it was opened for, whichever is selected when
/// an item is chosen, and refuses once it's unplugged. Its plans say what they do.
#[test]
fn the_drive_menu_acts_on_its_own_drive() {
    let (dir, root) = demo_drive();
    let other = dir.path().join("OTHER");
    std::fs::create_dir_all(&other).unwrap();
    let device = Device::open_export(&root).unwrap();
    let lib = device.library().unwrap();
    let mut app = App::blank(dir.path().join("vault"), None);
    app.install(root.clone(), Loaded::prepare(device, lib));
    let (a, b) = (Device::open(&root).unwrap().info(), Device::open(&other).unwrap().info());
    app.drives = vec![a, b.clone()];
    app.drive_state.select(Some(0));
    press(&mut app, "3e");
    app.drive_state.select(Some(1));
    press(&mut app, "s");
    let (op, _) = confirming(&mut app);
    let Some(Modal::Confirm(c)) = &app.modal else { panic!() };
    assert_eq!((op.as_str(), c.root.as_path()), ("pull", root.as_path()));
    let s = super::super::ui::screen(&mut app, 100, 30);
    assert!(s.contains("Save DEMO in the vault?") && s.contains("y save") && s.contains("DEMO: save it"), "{s}");
    press(&mut app, "\u{1b}");

    app.drive_state.select(Some(0));
    press(&mut app, "e");
    app.handle_msg(Msg::Drives(vec![b]));
    press(&mut app, "s");
    assert!(app.job.is_none() && app.modal.is_none());
    assert_eq!(last_message(&app), "DEMO isn't plugged in any more");
}

/// The drive menu and `u` know their drive by its identity: another drive mounted at its path
/// (two drives with one volume name) isn't taken for it, and the drive mounted elsewhere is
/// followed there.
#[test]
fn the_drive_menu_and_u_know_their_drive_by_identity() {
    let (dir, root) = demo_drive();
    let (_moved_dir, moved) = demo_drive();
    let device = Device::open_export(&root).unwrap();
    let lib = device.library().unwrap();
    let mut app = App::blank(dir.path().join("vault"), None);
    app.install(root.clone(), Loaded::prepare(device, lib));
    let ours = DeviceInfo { id: Some(uuid::Uuid::new_v4()), ..Device::open(&root).unwrap().info() };
    let stranger = DeviceInfo { id: Some(uuid::Uuid::new_v4()), ..ours.clone() };
    app.drives = vec![ours.clone()];
    app.drive_state.select(Some(0));
    press(&mut app, "3e");
    app.handle_msg(Msg::Drives(vec![stranger.clone()]));
    press(&mut app, "s");
    assert!(app.job.is_none() && app.modal.is_none());
    assert_eq!(last_message(&app), "DEMO isn't plugged in any more");

    let elsewhere = DeviceInfo { root: moved.clone(), ..ours.clone() };
    app.handle_msg(Msg::Drives(vec![ours.clone()]));
    press(&mut app, "e");
    app.handle_msg(Msg::Drives(vec![elsewhere.clone()]));
    press(&mut app, "s");
    let (op, _) = confirming(&mut app);
    let Some(Modal::Confirm(c)) = &app.modal else { panic!() };
    assert_eq!((op.as_str(), c.root.as_path()), ("pull", moved.as_path()));
    press(&mut app, "\u{1b}");

    app.last_undo_copy = Some(app.drive_at(moved.clone()));
    app.handle_msg(Msg::Drives(vec![ours]));
    assert_eq!(app.last_undo_copy.as_ref().map(|k| k.root.as_path()), Some(root.as_path()), "followed");
    app.handle_msg(Msg::Drives(vec![stranger]));
    assert_eq!(app.last_undo_copy, None, "not the stranger");
}

/// The Drives view says which drive `u` undoes on: the one changed last this run, else the
/// one selected. The drive menu's own undo (of its drive) shows the `u` key only when they're
/// the same.
#[test]
fn u_says_which_drive_it_undoes_on() {
    let (dir, root) = demo_drive();
    let other = dir.path().join("OTHER");
    std::fs::create_dir_all(&other).unwrap();
    let mut app = App::blank(dir.path().join("vault"), None);
    let named = |root: &Path, name: &str| DeviceInfo { name: Some(name.into()), ..Device::open(root).unwrap().info() };
    app.drives = vec![named(&root, "Main"), named(&other, "Set")];
    press(&mut app, "3");
    app.drive_state.select(Some(0));
    let undo_key = |app: &mut App| {
        press(app, "e");
        let Some(Modal::Pick(p)) = &app.modal else { panic!("no menu") };
        let key = p.items.iter().find(|i| i.label == "undo the last change").unwrap().detail.clone();
        press(app, "\u{1b}");
        key
    };
    let s = super::super::ui::screen(&mut app, 140, 40);
    assert!(s.contains("undo the last change to Main"), "{s}");
    assert_eq!(undo_key(&mut app), "u");

    app.last_undo_copy = Some(app.drive_at(app.drives[1].root.clone()));
    let s = super::super::ui::screen(&mut app, 140, 40);
    assert!(s.contains("undo the last change to Set"), "{s}");
    assert_eq!(undo_key(&mut app), "", "u undoes on Set");
}

/// After packing onto another drive from the library, `u` undoes the pack, on that drive
/// (not the one open, where the queue was saved as a playlist first). Once that drive has
/// gone, `u` undoes on the open one again.
#[test]
fn u_after_packing_undoes_on_the_drive_packed_onto() {
    let (dir, root) = demo_drive();
    let (_set_dir, target) = demo_drive();
    let device = Device::open_export(&root).unwrap();
    let lib = device.library().unwrap();
    let mut app = App::blank(dir.path().join("vault"), None);
    app.install(root.clone(), Loaded::prepare(device, lib));
    app.drives = vec![Device::open(&root).unwrap().info(), Device::open(&target).unwrap().info()];
    app.perform(Act::MarkAll, None);
    press(&mut app, "a");
    app.perform(Act::Pack, None);
    let Some(Modal::Pick(p)) = &mut app.modal else { panic!("no choice") };
    let at = p.items.iter().position(|i| i.label.starts_with("the queue's")).expect("the queue");
    p.state.select(Some(at));
    press(&mut app, "\n\n");
    press(&mut app, "\n");
    say_yes(&mut app);
    let (op, _) = confirming(&mut app);
    assert_eq!(op, "pack");
    let said = say_yes(&mut app);
    assert!(said.ends_with("u undo"), "{said}");
    press(&mut app, "u");
    let (op, _) = confirming(&mut app);
    let Some(Modal::Confirm(c)) = &app.modal else { panic!() };
    assert_eq!((op.as_str(), c.root.as_path()), ("undo", target.as_path()));

    press(&mut app, "\u{1b}");
    app.handle_msg(Msg::Drives(vec![Device::open(&root).unwrap().info()]));
    press(&mut app, "u");
    let (op, _) = confirming(&mut app);
    let Some(Modal::Confirm(c)) = &app.modal else { panic!() };
    assert_eq!((op.as_str(), c.root.as_path()), ("undo", root.as_path()));
}

#[test]
fn line_editing() {
    let key = |code| KeyEvent::new(code, KeyModifiers::NONE);
    let mut s = String::new();
    for c in "new folder ".chars() {
        edit_line(&mut s, key(KeyCode::Char(c)));
    }
    edit_line(&mut s, KeyEvent::new(KeyCode::Char('w'), KeyModifiers::CONTROL));
    assert_eq!(s, "new ");
    assert!(edit_line(&mut s, key(KeyCode::Backspace)));
    assert_eq!(s, "new");
    assert!(edit_line(&mut s, KeyEvent::new(KeyCode::Char('u'), KeyModifiers::CONTROL)));
    assert!(!edit_line(&mut s, key(KeyCode::Backspace)));
}

#[test]
fn drives_plugged_in_while_running() {
    let (mut app, _dir) = app_with(library());
    // Reads of the drive list are asked for, never made (one is "in flight" when it matters).
    app.offline = false;
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (a, b) = (Device::open(a.path()).unwrap().info(), Device::open(b.path()).unwrap().info());
    let toast = |app: &mut App| app.toast.take().map(|t| t.0);
    toast(&mut app);

    // The first list is what was there at startup: nothing to announce.
    app.handle_msg(Msg::Drives(vec![a.clone()]));
    assert_eq!(toast(&mut app), None);
    assert!(app.listed);
    // A poll finding nothing mounted or unmounted reads nothing again, nor does a drive
    // changing.
    let mounted = |d: &DeviceInfo| locallibrary::watch::MountedDrive {
        root: d.root.clone(),
        id: None,
        name: d.volume_name.clone(),
        has_export: false,
    };
    app.handle_msg(Msg::Volumes(Vec::new(), None));
    let changed = WatchEvent::Changed { drive: mounted(&a), changed: vec![locallibrary::watch::DriveChange::State] };
    app.handle_msg(Msg::Volumes(vec![changed], None));
    assert!(!app.drives_in_flight);

    app.handle_msg(Msg::Drives(vec![a.clone(), b.clone()]));
    assert_eq!(toast(&mut app), Some(format!("{} plugged in", app.drive_label(&b.root))));
    app.handle_msg(Msg::Drives(vec![a.clone()]));
    assert_eq!(toast(&mut app), None, "unplugging isn't announced here");

    // Asked for while a read runs: read again when it's done, rather than dropped. A drive
    // plugged in asks for one.
    app.drives_in_flight = true;
    app.handle_msg(Msg::Volumes(vec![WatchEvent::Attached(mounted(&b))], None));
    assert!(app.drives_again);
    app.drives_again = false;
    app.refresh_drives();
    assert!(app.drives_again);
}

/// What an input box shows of a typed line fits its columns, is the end of the line, and is
/// as much of it as fits (Bombadil found the cursor pushed out of the box by wide text).
#[hegel::test(test_cases = 500)]
fn prop_typed_tail_fits_and_keeps_the_end(tc: hegel::TestCase) {
    use hegel::generators as gs;
    use unicode_width::UnicodeWidthStr;
    let text: String =
        tc.draw(hegel::one_of!(gs::text().max_size(40), gs::text().alphabet("ab 日本😹\u{301}\u{fe0f}").max_size(40),));
    let columns = tc.draw(gs::integers::<usize>().max_value(30));
    let shown = typed_tail(&text, columns);
    assert!(text.ends_with(shown));
    assert!(shown.width() <= columns, "{shown:?} is {} columns wide, more than {columns}", shown.width());
    if let Some((i, c)) = text[..text.len() - shown.len()].char_indices().next_back() {
        assert!(text[i..].width() > columns, "{c:?} would have fit too");
    }
}

fn selected_title(app: &App) -> Option<String> {
    app.selected_track().map(|i| app.loaded.as_ref().unwrap().library.tracks[i].title.clone())
}

/// A click selects the row under it, in whichever pane, and a second click there plays it; a
/// column header sorts by it; the wheel scrolls the pane it's over; the tabs switch views.
#[test]
fn clicks_select_play_sort_and_switch_views() {
    let (mut app, _dir) = app_with(library());
    let row = spot(&mut app, "Tell You No Lie");
    mouse(&mut app, LEFT, row);
    assert_eq!(selected_title(&app).as_deref(), Some("Tell You No Lie"));
    // Clicked again: played, with the list queued from there (there's no output here to
    // play it through, which it says).
    quick_again(&mut app);
    mouse(&mut app, LEFT, row);
    assert_eq!((&app.queue.items, app.queue.pos), (&app.visible, 2));
    output_opened(&mut app);
    assert!(last_message(&app).starts_with("can't play"), "{}", last_message(&app));

    point(&mut app, LEFT, "BPM");
    assert_eq!(app.sort, Some(SortKey { field: SortField::Bpm, descending: false }));
    assert_eq!(titles(&app), ["Around the World", "Around the World", "Tell You No Lie", "Never Grow Old"]);
    assert_eq!(selected_title(&app).as_deref(), Some("Tell You No Lie"), "still selected");

    point(&mut app, MouseEventKind::ScrollDown, "♫ All tracks");
    assert_eq!((app.focus, app.playlist_state.selected()), (Focus::Playlists, Some(3)));
    point(&mut app, MouseEventKind::ScrollUp, "Tell You No Lie");
    assert_eq!((app.focus, selected_title(&app).as_deref()), (Focus::Tracks, Some("Around the World")));

    point(&mut app, LEFT, "Drives");
    assert_eq!(app.view, View::Drives);
    point(&mut app, LEFT, "Library");
    assert_eq!(app.view, View::Library);
}

/// A second click is one on the row the first was on: a click where another view's row was just
/// clicked only selects, and so does a third click on a row.
#[test]
fn a_second_click_is_on_the_same_row() {
    let (mut app, _dir) = app_with(library());
    let info = Device::open(app.loaded.as_ref().unwrap().root()).unwrap().info();
    app.drives = (0..6).map(|i| DeviceInfo { name: Some(format!("D{i}")), ..info.clone() }).collect();
    let sets = spot(&mut app, "Playlists");
    press(&mut app, "3");
    super::super::ui::screen(&mut app, 120, 30);
    app.drive_state.select(None);
    mouse(&mut app, LEFT, sets);
    assert!(app.drive_row(&app.drive_rows()).is_some(), "a drive's row clicked");
    press(&mut app, "1");
    super::super::ui::screen(&mut app, 120, 30);
    let level = |app: &App| app.loaded.as_ref().unwrap().level.clone();
    quick_again(&mut app);
    mouse(&mut app, LEFT, sets);
    let l = app.loaded.as_ref().unwrap();
    let selected = app.playlist_state.selected().map(|i| l.tree[i].name.as_str());
    assert_eq!((app.focus, selected), (Focus::Playlists, Some("Playlists")));
    assert_eq!(level(&app), NodeId::Browse, "left as it was");
    quick_again(&mut app);
    mouse(&mut app, LEFT, sets);
    assert_eq!(level(&app), NodeId::Playlists, "opened");
    mouse(&mut app, LEFT, sets);
    assert_eq!(level(&app), NodeId::Playlists, "a third click only selects");
}

/// A search that matches nothing leaves no track selected, and a click where the first row would be
/// selects none (LOC-1493, as the click property found it).
#[test]
fn a_click_on_an_empty_track_list_selects_nothing() {
    let (mut app, _dir) = app_with(library());
    press(&mut app, "/zzz\n");
    super::super::ui::screen(&mut app, 120, 30);
    let r = app.areas.tracks;
    mouse(&mut app, LEFT, (r.x + 3, r.y + 2));
    assert_eq!((app.visible.len(), app.focus, app.track_state.selected()), (0, Focus::Tracks, None));
}

/// A right-click opens the actions menu on what's under the pointer. Its items, and the
/// rating picker's, are clicked; a click outside closes it.
#[test]
fn right_click_opens_the_menu_and_its_items_are_clicked() {
    let (mut app, _dir) = app_with(library());
    point(&mut app, MouseEventKind::Down(MouseButton::Right), "Never Grow Old");
    let Some(Modal::Menu(m)) = &app.modal else { panic!("no menu") };
    assert_eq!(m.target.tracks, ["/Contents/2.mp3"]);
    point(&mut app, LEFT, "add to the queue");
    assert!(app.modal.is_none());
    assert_eq!(app.queue_picks.items.iter().map(|t| t.track.title.as_str()).collect::<Vec<_>>(), ["Never Grow Old"]);

    press(&mut app, "e");
    mouse(&mut app, MouseEventKind::Down(MouseButton::Right), (0, 0));
    assert!(app.modal.is_some(), "only the left button closes it");
    mouse(&mut app, LEFT, (0, 0));
    assert!(app.modal.is_none());

    press(&mut app, "e");
    point(&mut app, LEFT, "set the rating");
    assert!(matches!(&app.modal, Some(Modal::Menu(m)) if m.sub.is_some()));
    point(&mut app, LEFT, "no rating");
    assert!(app.modal.is_none());
    assert!(app.job.as_ref().is_some_and(|j| !j.writing), "planning it");
    wait(&mut app, |a| a.job.is_none());
}

/// The help moves with the arrows and the wheel, and esc, `?` or a click closes it; the messages
/// scroll the same way, and a click or esc closes them.
#[test]
fn the_help_and_the_messages_scroll_then_close() {
    let (mut app, _dir) = app_with(library());
    press(&mut app, "?");
    key(&mut app, KeyCode::Down);
    key(&mut app, KeyCode::Down);
    key(&mut app, KeyCode::PageDown);
    key(&mut app, KeyCode::PageUp);
    key(&mut app, KeyCode::Down);
    key(&mut app, KeyCode::Up);
    assert_eq!((app.help, app.help_row), (true, 2));
    mouse(&mut app, MouseEventKind::ScrollDown, (5, 5));
    mouse(&mut app, MouseEventKind::ScrollUp, (5, 5));
    mouse(&mut app, MouseEventKind::ScrollUp, (5, 5));
    assert_eq!(app.help_row, 0);
    mouse(&mut app, LEFT, (5, 5));
    assert!(!app.help);
    press(&mut app, "??");
    assert!(!app.help && app.view == View::Library, "the key only closes it");
    press(&mut app, "?\u{1b}");
    assert!(!app.help);

    app.perform(Act::Messages, None);
    key(&mut app, KeyCode::PageDown);
    press(&mut app, "j");
    key(&mut app, KeyCode::Up);
    assert_eq!((app.show_log, app.log_scroll), (true, 10));
    mouse(&mut app, MouseEventKind::ScrollDown, (5, 5));
    press(&mut app, "k ");
    key(&mut app, KeyCode::PageUp);
    assert_eq!(app.log_scroll, 12);
    mouse(&mut app, MouseEventKind::ScrollUp, (5, 5));
    assert_eq!(app.log_scroll, 9);
    mouse(&mut app, LEFT, (5, 5));
    assert!(!app.show_log);
    app.perform(Act::Messages, None);
    press(&mut app, "q");
    assert!(app.show_log && !app.quit, "q leaves the messages open");
    press(&mut app, "\u{1b}");
    assert!(!app.show_log && !app.quit);
}

/// In the search box: the arrows move through what it finds, enter keeps a filter that
/// doesn't read and says why, and esc (or going to another view) clears it. Sorted again, a
/// filter that can't be met shows nothing.
#[test]
fn the_search_box_moves_keeps_and_clears() {
    let (mut app, _dir) = app_with(library());
    press(&mut app, "/around");
    key(&mut app, KeyCode::Down);
    assert_eq!((app.searching, app.track_state.selected()), (true, Some(1)));
    key(&mut app, KeyCode::Up);
    assert_eq!(app.track_state.selected(), Some(0));
    key(&mut app, KeyCode::Esc);
    assert!(!app.searching && app.query.is_empty() && app.visible.len() == 4);

    // A click on another view's tab puts it away, as esc does: keys typed there are that view's.
    press(&mut app, "/around");
    point(&mut app, LEFT, "Drives");
    assert!(!app.searching && app.query.is_empty() && app.visible.len() == 4);
    press(&mut app, "1");
    assert_eq!(app.view, View::Library);

    press(&mut app, "/playlist:nothing\n");
    assert!(!app.searching);
    assert!(last_message(&app).contains("playlist \"nothing\""), "{}", last_message(&app));
    app.perform(Act::Sort, None);
    assert!(app.visible.is_empty() && app.track_state.selected().is_none());

    // With no drive open there's nothing to search.
    let (mut no_drive, _vault) = blank(View::Library);
    press(&mut no_drive, "/x");
    assert!(no_drive.visible.is_empty());
}

/// While a playlist is being picked, the sidebar lists the playlists and the mouse works only
/// there: clicks and the wheel elsewhere don't take the focus, its title takes it nowhere, and a
/// double click opens a folder or picks a playlist.
#[test]
fn picking_a_playlist_with_the_mouse_stays_in_the_tree() {
    let (mut app, _dir) = app_with(library());
    press(&mut app, "ep");
    assert!(app.picking.is_some());
    assert_eq!(app.loaded.as_ref().unwrap().level, NodeId::Playlists, "picked from the playlists");
    point(&mut app, LEFT, "Never Grow Old");
    point(&mut app, MouseEventKind::ScrollDown, "Never Grow Old");
    point(&mut app, LEFT, "Drives");
    assert_eq!((app.focus, app.view), (Focus::Playlists, View::Library));
    assert_eq!(app.playlist_state.selected(), Some(0), "one row to move to");
    point(&mut app, LEFT, "Pick a playlist");
    assert_eq!(app.loaded.as_ref().unwrap().level, NodeId::Playlists, "still the playlists");

    let sets = spot(&mut app, "Sets");
    mouse(&mut app, LEFT, sets);
    quick_again(&mut app);
    mouse(&mut app, LEFT, sets);
    let friday = spot(&mut app, "Friday");
    mouse(&mut app, LEFT, friday);
    quick_again(&mut app);
    mouse(&mut app, LEFT, friday);
    assert!(app.picking.is_none() && app.focus == Focus::Tracks);
    assert!(app.job.is_some(), "adding to Friday is planned");
    wait(&mut app, |a| a.job.is_none());
}

/// With no drive open last time here, the drive list arriving opens the first library, read
/// from its lead clone; an export's row selected goes once none of its drives is listed.
#[test]
fn the_first_library_opens_when_listed() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
    let home = vault.create_export("Home").unwrap().id;
    let mut app = App::blank(dir.path().join("vault"), None);
    let drive = |name: &str, export_id| {
        let root = dir.path().join(name);
        std::fs::create_dir_all(&root).unwrap();
        DeviceInfo { has_export: true, export_id, ..Device::open(&root).unwrap().info() }
    };
    let loose = drive("A", None);
    app.handle_msg(Msg::Drives(vec![loose.clone(), drive("MAIN", Some(home))]));
    assert_eq!(app.loading.as_deref(), Some("Reading Home…"));
    app.drive_header = Some(DriveRow::Export(home));
    wait(&mut app, |a| a.loading.is_none());
    app.handle_msg(Msg::Drives(vec![loose]));
    assert_eq!(app.drive_header, None);
}

/// The Drives view: a click selects a drive, a second opens it; one with no export says so.
/// Enter on a drive with one reads it and shows it in the library.
#[test]
fn drives_are_picked_with_the_mouse_and_opened() {
    let (_dir, root) = demo_drive();
    let empty = tempfile::tempdir().unwrap();
    let mut app = App::blank(root.join("vault"), None);
    let named = |r: &Path, name: &str| DeviceInfo { name: Some(name.into()), ..Device::open(r).unwrap().info() };
    app.drives = vec![named(&root, "Main"), named(empty.path(), "Blank")];
    press(&mut app, "3");
    // Each drive takes two lines: its name, and where it's mounted.
    let blank = spot(&mut app, "Blank");
    mouse(&mut app, LEFT, blank);
    assert_eq!(app.drive_state.selected(), Some(1));
    let (_, main) = spot(&mut app, "Main");
    mouse(&mut app, LEFT, (4, main + 1));
    assert_eq!(app.drive_state.selected(), Some(0), "the line under its name");
    mouse(&mut app, LEFT, blank);
    quick_again(&mut app);
    mouse(&mut app, LEFT, blank);
    assert_eq!((last_message(&app), app.view), ("no rekordbox export on this drive", View::Drives));

    key(&mut app, KeyCode::Up);
    press(&mut app, "\n");
    assert_eq!((app.view, app.focus), (View::Library, Focus::Playlists));
    assert!(app.loading.is_some());
    wait(&mut app, |a| a.loading.is_none());
    assert_eq!(app.loaded.as_ref().map(|l| l.root()), Some(root.as_path()));
    assert_eq!(app.drive_state.selected(), Some(0));
}

/// Clicking the track's overview seeks there; dragging along it too.
#[test]
fn the_overview_seeks_where_clicked_or_dragged() {
    let (mut app, _dir) = playing(TrackAnalysis::default());
    super::super::ui::screen(&mut app, 120, 30);
    let r = app.areas.overview;
    let at = |app: &App| app.pending_seek.map(|d| d.as_secs());
    mouse(&mut app, LEFT, (r.x + r.width / 2, r.y));
    assert!(at(&app).is_some_and(|s| (145..=155).contains(&s)), "half way through five minutes: {:?}", at(&app));
    app.last_seek -= Duration::from_secs(1);
    mouse(&mut app, MouseEventKind::Drag(MouseButton::Left), (r.x, r.y));
    assert!(at(&app).is_some_and(|s| s < 5), "the start: {:?}", at(&app));
    let start = app.pending_seek;
    mouse(&mut app, MouseEventKind::Drag(MouseButton::Left), (r.x + r.width / 2, 0));
    assert_eq!(app.pending_seek, start, "dragging elsewhere doesn't seek");
    // The outputs listed: a click closes them.
    app.perform(Act::Outputs, None);
    mouse(&mut app, MouseEventKind::ScrollDown, (r.x, r.y));
    assert!(app.deck.outputs.is_some());
    mouse(&mut app, LEFT, (r.x, r.y));
    assert!(app.deck.outputs.is_none());
}

/// Player mode's zoomed waveform, 20 seconds into a five-minute track at 120 BPM, drawn: its
/// area, and the seconds a column of it stands for.
fn zoom_at_20s(app: &mut App) -> (Rect, f64) {
    let now = app.now.as_mut().unwrap();
    (now.analysis.beats, now.analysis.detail) = (grid(0, 120.0, 600), Some(wave(150 * 300)));
    (app.resume, app.deck_layout) = (Some(Duration::from_secs(20)), true);
    super::super::ui::screen(app, 120, 40);
    let r = app.areas.zoom;
    assert!(r.width > 0 && r.height > 0, "{r:?}");
    (r, app.deck_secs / f64::from(r.width))
}

/// Dragging the zoomed waveform pulls the track along under the playhead, a column for each
/// column: right goes back, left goes on. A click alone doesn't seek.
#[test]
fn dragging_the_zoomed_waveform_scrubs() {
    let (mut app, _dir) = playing(TrackAnalysis::default());
    let (r, per_col) = zoom_at_20s(&mut app);
    app.deck.quantize = false;
    let at = |app: &App| app.pending_seek.map(|d| d.as_secs_f64()).unwrap_or(f64::NAN);
    let (mid, y) = (r.x + r.width / 2, r.y + r.height / 2);
    let drag = MouseEventKind::Drag(MouseButton::Left);
    let up = MouseEventKind::Up(MouseButton::Left);

    mouse(&mut app, LEFT, (mid, y));
    mouse(&mut app, drag, (mid, y + 1));
    mouse(&mut app, up, (mid, y + 1));
    assert_eq!(app.pending_seek, None, "a click, or a drag up and down, doesn't seek");

    mouse(&mut app, LEFT, (mid, y));
    app.last_seek -= Duration::from_secs(1);
    mouse(&mut app, drag, (mid + 10, y));
    assert!((at(&app) - (20.0 - 10.0 * per_col)).abs() < 1e-6, "right: back {per_col} s a column: {}", at(&app));
    app.last_seek -= Duration::from_secs(1);
    // Off the waveform, the drag goes on.
    mouse(&mut app, drag, (mid - 4, 0));
    assert!((at(&app) - (20.0 + 4.0 * per_col)).abs() < 1e-6, "left: on: {}", at(&app));
    mouse(&mut app, up, (mid - 6, 0));
    assert!((at(&app) - (20.0 + 6.0 * per_col)).abs() < 1e-6, "let go of where the pointer is: {}", at(&app));

    // The drag's over: dragging elsewhere doesn't scrub.
    app.pending_seek = None;
    mouse(&mut app, drag, (mid + 20, y));
    assert_eq!(app.pending_seek, None);

    // A release that went unseen (let go of outside the window): the next press ends the drag
    // where it was last seen. The wheel meanwhile leaves it be.
    mouse(&mut app, LEFT, (mid, y));
    mouse(&mut app, drag, (mid + 2, y));
    mouse(&mut app, MouseEventKind::ScrollDown, (mid + 2, y));
    app.pending_seek = None;
    mouse(&mut app, MouseEventKind::Down(MouseButton::Right), (mid, y));
    assert!((at(&app) - (20.0 - 2.0 * per_col)).abs() < 1e-6, "{}", at(&app));
    app.pending_seek = None;
    mouse(&mut app, drag, (mid + 9, y));
    assert_eq!(app.pending_seek, None, "and it's over");
}

/// With quantize on, a drag along the zoomed waveform lets go of the playhead on the nearest beat.
#[test]
fn a_quantized_scrub_lands_on_a_beat() {
    let (mut app, _dir) = playing(TrackAnalysis::default());
    let (r, per_col) = zoom_at_20s(&mut app);
    assert!(app.deck.quantize);
    let (mid, y) = (r.x + r.width / 2, r.y + 1);
    mouse(&mut app, LEFT, (mid, y));
    mouse(&mut app, MouseEventKind::Drag(MouseButton::Left), (mid + 5, y));
    mouse(&mut app, MouseEventKind::Up(MouseButton::Left), (mid + 5, y));
    let ms = app.pending_seek.unwrap().as_secs_f64() * 1000.0;
    let scrubbed = (20.0 - 5.0 * per_col) * 1000.0;
    let nearest = (scrubbed / 500.0).round() * 500.0;
    assert!((scrubbed - nearest).abs() > 50.0 && nearest != 20_000.0, "a test that shows it: {scrubbed}");
    assert!((ms - nearest).abs() < 1e-3, "on the beat at {nearest} ms: {ms}");
}

/// Playing, the track holds still while it's dragged, and plays on from where it's let go of.
#[test]
fn a_scrub_holds_playback_and_lets_it_go_on() {
    let (_dir, mut app, _out) = playing_wavs(&[8000]);
    opened(&mut app);
    app.now.as_mut().unwrap().analysis.detail = Some(wave(150));
    app.deck_layout = true;
    super::super::ui::screen(&mut app, 120, 40);
    let r = app.areas.zoom;
    assert!(app.is_playing() && r.width > 0);
    let (mid, y) = (r.x + r.width / 2, r.y + 1);
    mouse(&mut app, LEFT, (mid, y));
    assert!(app.is_playing(), "pressed, not yet dragged");
    mouse(&mut app, MouseEventKind::Drag(MouseButton::Left), (mid - 2, y));
    assert!(!app.is_playing(), "held");
    mouse(&mut app, MouseEventKind::Up(MouseButton::Left), (mid - 2, y));
    assert!(app.is_playing(), "plays on");
    let per_col = app.deck_secs / f64::from(r.width);
    assert!((app.position().as_secs_f64() - 2.0 * per_col).abs() < 0.01, "{:?}", app.position());

    // Paused, it stays paused.
    press(&mut app, " ");
    mouse(&mut app, LEFT, (mid, y));
    mouse(&mut app, MouseEventKind::Drag(MouseButton::Left), (mid + 1, y));
    mouse(&mut app, MouseEventKind::Up(MouseButton::Left), (mid + 1, y));
    assert!(!app.is_playing());
}

/// A queue of the test library's tracks on its drive, at `pos`.
fn queued(app: &mut App, pos: usize) {
    let l = app.loaded.as_ref().unwrap();
    app.queue = Queue {
        library: l.library.clone(),
        items: (0..4).collect(),
        root: l.root().to_path_buf(),
        drive: "TEST".into(),
        order: (0..4).collect(),
        pos,
        name: String::new(),
    };
}

/// Shuffle puts the track playing first and the rest in a new order, and back in the list's
/// order when it's turned off; repeat goes off, all, one. The volume, visualiser, full screen
/// and the deck's zoom keep within their bounds.
#[test]
fn playback_modes_and_bounds() {
    let (mut app, _dir) = app_with(library());
    queued(&mut app, 2);
    app.perform(Act::Shuffle, None);
    let mut order = app.queue.order.clone();
    assert_eq!((order[0], app.queue.pos, app.shuffle), (2, 0, true));
    order.sort();
    assert_eq!(order, [0, 1, 2, 3]);
    app.perform(Act::Shuffle, None);
    assert_eq!((app.queue.order.clone(), app.queue.pos), (vec![0, 1, 2, 3], 2));
    assert_eq!(last_message(&app), "shuffle off");
    let repeats: Vec<Repeat> = (0..3)
        .map(|_| {
            app.perform(Act::Repeat, None);
            app.repeat
        })
        .collect();
    assert_eq!(repeats, [Repeat::All, Repeat::One, Repeat::Off]);

    press(&mut app, &"+".repeat(20));
    assert_eq!(app.volume, 1.5);
    press(&mut app, &"-".repeat(40));
    assert_eq!(app.volume, 0.0);
    for _ in 0..3 {
        app.perform(Act::Visualiser, None);
    }
    assert_eq!(app.vis, Vis::Deck);
    app.perform(Act::Visualiser, None);
    assert_eq!(app.vis, Vis::Bars);
    for _ in 0..10 {
        app.perform(Act::Zoom(true), None);
    }
    assert_eq!(app.deck_secs, 1.5);
    for _ in 0..20 {
        app.perform(Act::Zoom(false), None);
    }
    assert_eq!(app.deck_secs, 60.0);
    press(&mut app, "f");
    assert!(app.deck_layout);
    press(&mut app, "\u{1b}");
    assert!(!app.deck_layout, "esc leaves full screen");
}

/// Going to the playing track (in :) selects it in the library, showing all tracks when the list
/// shown doesn't have it. On another drive it says so, and a search stays as it was, since the list it
/// would clear can't have the track; a recorded set is in Mixes.
#[test]
fn going_to_the_playing_track_finds_it() {
    let (mut app, _dir) = playing(TrackAnalysis::default());
    queued(&mut app, 0);
    press(&mut app, "/lie\n2");
    app.perform(Act::GoTo, None);
    assert_eq!((app.view, app.focus, app.query.as_str()), (View::Library, Focus::Tracks, ""));
    assert_eq!(app.selected_track(), Some(0));
    app.track_state.select(Some(2));
    app.perform(Act::GoTo, None);
    assert_eq!(app.selected_track(), Some(0), "in the list shown");

    let elsewhere = PathBuf::from("/Volumes/ELSEWHERE");
    app.queue.root = elsewhere.clone();
    app.now.as_mut().unwrap().root = elsewhere;
    press(&mut app, "/zzz\n");
    app.perform(Act::GoTo, None);
    assert_eq!(last_message(&app), "the track is on another drive");
    assert_eq!(app.query, "zzz", "the search stays");
    app.queue = Queue::default();
    app.perform(Act::GoTo, None);
    assert_eq!(app.view, View::Mixes, "a recorded set");
}

/// `c` and `h` jump to the next and previous cue; past the last there are no more.
#[test]
fn c_jumps_from_cue_to_cue() {
    let cues = vec![cue(Some(0), 1_000, None), cue(None, 64_000, None)];
    let (mut app, _dir) = playing(TrackAnalysis { cues, ..Default::default() });
    press(&mut app, "c");
    assert_eq!(app.pending_seek, Some(Duration::from_secs(1)));
    // (While the track opens it stays at the start: where it is is set here.)
    app.resume = Some(Duration::from_secs(70));
    press(&mut app, "h");
    assert_eq!(app.pending_seek, Some(Duration::from_secs(64)));
    press(&mut app, "c");
    assert_eq!(last_message(&app), "no more cues");
    assert_eq!(app.pending_seek, Some(Duration::from_secs(64)));
}

/// Enter in the queue plays the entry selected now, the others staying to play, wherever their
/// drive; enter in the details panel plays the matches.
#[test]
fn plays_the_queue_and_the_matches() {
    let (mut app, _dir) = app_with(library());
    let other = track(9, "Elsewhere", "Not Here");
    app.queue_picks.add(Path::new("/Volumes/OTHER"), "OTHER", [other]);
    press(&mut app, "jja");
    press(&mut app, "kka");
    press(&mut app, "t");
    app.focus = Focus::Queue;
    app.queue_state.select(Some(2));
    press(&mut app, "\n");
    assert_eq!(app.now.as_ref().map(|n| n.track.title.as_str()), Some("Around the World"));
    assert!(app.queue.is_empty() && app.playing_queue(), "a pick, not a list");
    let up: Vec<&str> = app.queue_picks.up_next().map(|t| t.track.title.as_str()).collect();
    assert_eq!(up, ["Not Here", "Tell You No Lie"]);
    // The screen: the played pick folded away (the deck says what's playing), the picks with the
    // next marked and numbered in line.
    let s = super::super::ui::screen(&mut app, 160, 40);
    assert!(s.contains("1 played") && s.contains(" 1 Not Here next") && s.contains(" 2 Tell You No Lie"), "{s}");
    assert!(!s.contains("now Around the World"), "{s}");
    // The selection went on to the pick after the one played; enter on the played row opens it.
    assert_eq!(app.queue_pick().map(|i| app.queue_picks.items[i].track.title.as_str()), Some("Tell You No Lie"));
    app.queue_state.select(Some(0));
    press(&mut app, "\n");
    assert!(app.queue_open);
    super::super::ui::screen(&mut app, 160, 40);
    let queue = app.areas.queue_rows;
    let opened = super::super::ui::screen(&mut app, 160, 40);
    let row = opened.lines().nth(queue.y as usize + 1).unwrap_or_default();
    assert!(row.contains("Around the World") && opened.contains("▾ 1 played"), "{opened}");

    app.focus = Focus::Tracks;
    press(&mut app, "ki");
    wait(&mut app, |a| a.details_current());
    press(&mut app, "\t\t");
    assert_eq!(app.focus, Focus::Details);
    // The actions menu there is for the match selected.
    press(&mut app, "e");
    let Some(Modal::Menu(m)) = &app.modal else { panic!("no menu") };
    let first = app.details.as_ref().unwrap().matches.items[0].index;
    assert_eq!(m.target.tracks, [app.loaded.as_ref().unwrap().library.tracks[first].file_path.clone()]);
    press(&mut app, "\u{1b}");
    let d = app.details.as_ref().unwrap();
    let matches: Vec<usize> = d.matches.items.iter().map(|m| m.index).collect();
    assert!(!matches.is_empty());
    assert_eq!(app.selected_match(), Some(matches[0]));
    press(&mut app, "\n");
    assert_eq!(app.queue.items, matches);
    // Hiding the panel takes the focus back to the tracks.
    press(&mut app, "i");
    assert_eq!(app.focus, Focus::Tracks);
}

/// With a pick played, the queue's first row stands for it: enter or a click opens and closes it,
/// and moving or taking out a pick goes past what's folded away.
#[test]
fn the_queue_folds_its_played_picks() {
    let (mut app, _dir) = app_with(library());
    press(&mut app, "ajajajat");
    app.focus = Focus::Queue;
    let ids = |app: &App| app.queue_picks.items.iter().map(|t| t.track.id).collect::<Vec<_>>();
    let all = ids(&app);
    assert_eq!(all.len(), 4);
    app.queue_picks.items[1].played = true;
    // Folded: the played row, then the three still to play.
    assert_eq!(app.queue_rows().len(), 4);
    app.queue_state.select(Some(1));
    assert_eq!(app.queue_pick(), Some(0));
    // Down past the played pick folded away: one press, one pick shown.
    app.on_key(KeyEvent::new(KeyCode::Down, KeyModifiers::SHIFT));
    assert_eq!(ids(&app), [all[1], all[2], all[0], all[3]]);
    assert_eq!(app.queue_pick(), Some(2), "the selection moved with it");
    app.on_key(KeyEvent::new(KeyCode::Up, KeyModifiers::SHIFT));
    assert_eq!(ids(&app), [all[1], all[0], all[2], all[3]]);
    assert_eq!(app.queue_pick(), Some(1));
    // Taken out, the selection goes on to the next pick shown.
    press(&mut app, "\u{7f}");
    assert_eq!(ids(&app), [all[1], all[2], all[3]]);
    assert_eq!(app.queue_pick(), Some(1));
    // Del on the played row takes nothing out; enter opens it, keeping the pick selected.
    app.queue_state.select(Some(0));
    press(&mut app, "\u{7f}");
    assert_eq!(app.queue_picks.len(), 3);
    press(&mut app, "\n");
    assert!(app.queue_open);
    assert_eq!(app.queue_rows().len(), 4);
    assert!(app.now.is_none(), "enter on the played row plays nothing");
    // Open, enter on a pick plays it, and it joins the played ones where it is.
    app.queue_state.select(Some(2));
    press(&mut app, "\n");
    assert_eq!(app.now.as_ref().map(|n| n.track.id), Some(all[2]));
    assert_eq!(app.queue_rows().len(), 4);
    // A click on the played row closes it, and another opens it.
    app.queue_state.select(Some(0));
    let s = super::super::ui::screen(&mut app, 120, 30);
    assert!(s.contains("▾ 2 played"), "{s}");
    let row = spot_in(&mut app, "2 played", |a| a.areas.queue_panel);
    mouse(&mut app, LEFT, row);
    assert!(!app.queue_open);
    mouse(&mut app, LEFT, row);
    assert!(app.queue_open);
}

/// The queue's selected pick, by its file.
fn picked_in_queue(app: &App) -> Option<String> {
    app.queue_pick().map(|i| app.queue_picks.items[i].track.file_path.clone())
}

/// The queue's picks, by their files.
fn queue_pick_files(app: &App) -> Vec<String> {
    app.queue_picks.items.iter().map(|t| t.track.file_path.clone()).collect()
}

/// A pick selected as it plays gives the selection to the pick after it, and back takes it to
/// the one selected then, as the played picks' row comes and goes.
#[test]
fn the_queue_selection_follows_plays_and_back() {
    let (mut app, _dir) = app_with(library());
    press(&mut app, "ajajaj\n");
    assert!(!app.queue.is_empty(), "playing the list");
    app.focus = Focus::Queue;
    let picks = queue_pick_files(&app);
    // Nothing played yet: the played row comes in above the picks as the second one plays.
    app.queue_state.select(Some(1));
    press(&mut app, "\n");
    assert_eq!(app.queue_rows().len(), 3);
    assert_eq!(picked_in_queue(&app), Some(picks[2].clone()), "on to the pick after it");
    // Back: the pick plays next again and the played row goes, the selection kept on its pick.
    app.queue_state.select(Some(1));
    assert_eq!(picked_in_queue(&app), Some(picks[0].clone()));
    app.previous();
    assert!(app.queue_picks.playing.is_none() && app.queue_rows().len() == 3);
    assert_eq!(picked_in_queue(&app), Some(picks[0].clone()));
}

/// The selection stays on its pick as a played one is queued again and as the drive is read again
/// without a played one, both taking the played picks' row away.
#[test]
fn the_queue_selection_stays_as_picks_come_and_go() {
    let (mut app, dir) = app_with(library());
    press(&mut app, "ajaja");
    app.focus = Focus::Queue;
    let picks = queue_pick_files(&app);
    app.queue_state.select(Some(0));
    press(&mut app, "\n");
    // Rows: the played one, then the second and third picks. The third stays selected as the
    // first is queued again from the track list.
    app.queue_state.select(Some(2));
    app.focus = Focus::Tracks;
    app.track_state.select(Some(0));
    press(&mut app, "a");
    assert_eq!(queue_pick_files(&app), [picks[1].clone(), picks[2].clone(), picks[0].clone()]);
    assert_eq!(picked_in_queue(&app), Some(picks[2].clone()));
    // The second plays, then the drive comes back without it: the third stays selected.
    app.focus = Focus::Queue;
    app.queue_state.select(Some(0));
    press(&mut app, "\n");
    app.queue_state.select(Some(1));
    assert_eq!((app.queue_rows().len(), picked_in_queue(&app)), (3, Some(picks[2].clone())));
    let mut lib = library();
    lib.tracks.retain(|t| t.file_path != picks[1]);
    let root = app.loaded.as_ref().unwrap().root().to_path_buf();
    app.install(root, Loaded::prepare(Device::open(dir.path()).unwrap(), lib));
    assert_eq!(queue_pick_files(&app), [picks[2].clone(), picks[0].clone()]);
    assert_eq!(picked_in_queue(&app), Some(picks[2].clone()));
}

/// The next run selects the first pick still to play, past the played ones' row, so enter plays
/// it; with every pick played, the played row.
#[test]
fn the_queue_starts_on_what_is_up_next() {
    let dir = tempfile::tempdir().unwrap();
    let vault = dir.path().join("vault");
    std::fs::create_dir(dir.path().join("drive")).unwrap();
    let mut app = App::with_library(&dir.path().join("drive"), library());
    app.vault_root = vault.clone();
    press(&mut app, "ajajat");
    app.focus = Focus::Queue;
    let picks = queue_pick_files(&app);
    app.queue_state.select(Some(0));
    press(&mut app, "\n");
    app.save_state();
    let saved = state::load(&vault).unwrap();
    let mut next = App::blank(vault.clone(), None);
    next.apply_saved(&saved, true);
    assert_eq!(next.queue_rows().len(), 3);
    assert_eq!(picked_in_queue(&next), Some(picks[1].clone()));
    // Played through: the played row, and enter opens it.
    let mut done = App::blank(vault, None);
    let mut saved = saved;
    saved.queue_picks.iter_mut().for_each(|t| t.played = true);
    done.apply_saved(&saved, true);
    assert_eq!((done.queue_state.selected(), picked_in_queue(&done)), (Some(0), None));
    // Queued to an empty selection, and the panel shown with none, it's the first up next too.
    app.queue_state.select(None);
    app.focus = Focus::Tracks;
    press(&mut app, "ka");
    assert_eq!(picked_in_queue(&app), Some(picks[1].clone()));
    app.queue_state.select(None);
    press(&mut app, "tt");
    assert_eq!(picked_in_queue(&app), Some(picks[1].clone()));
}

/// The snapshots read again keep the one selected while it's there, the last when the list
/// got shorter, and none of none; the first once there are some again.
#[test]
fn the_snapshot_selected_is_one_there_is() {
    use locallibrary::hash::Hash;
    use locallibrary::vault::{ExportRecord, SnapshotInfo};
    let at = loclib_model::timestamp::now();
    let snapshot = |i: usize| SnapshotInfo {
        id: Hash::of(&[i as u8]),
        short_id: format!("snap{i:02}"),
        export_id: uuid::Uuid::nil(),
        parents: Vec::new(),
        created: at,
        message: None,
        source: None,
        fingerprint: Hash::of(b"library"),
        summary: Default::default(),
        files: 0,
        bytes: 0,
        labels: Vec::new(),
        beside: false,
    };
    let record = ExportRecord { id: uuid::Uuid::nil(), name: "Demo".into(), head: None, created: at, updated: at };
    let history = |n: usize| Msg::History(Ok(vec![(record.clone(), (0..n).map(snapshot).collect())]));
    let (mut app, _dir) = app_with(library());
    press(&mut app, "3\t\t");
    app.handle_msg(history(4));
    assert_eq!(app.history_state.selected(), Some(0));
    press(&mut app, "jj");
    app.handle_msg(history(4));
    assert_eq!(app.history_state.selected(), Some(2), "still there");
    app.handle_msg(history(2));
    assert_eq!(app.history_state.selected(), Some(1), "the last");
    assert!(super::super::ui::screen(&mut app, 120, 30).contains("snap01"));
    app.handle_msg(history(0));
    assert_eq!(app.history_state.selected(), None);
    assert!(super::super::ui::screen(&mut app, 120, 30).contains("The vault has no snapshots yet."));
    app.handle_msg(history(3));
    assert_eq!(app.history_state.selected(), Some(0));
}

/// What comes back from the background for a read nobody waits for any more changes
/// nothing; what does is shown, and a failure is said.
#[test]
fn background_results_are_shown_or_said() {
    let (mut app, _dir) = app_with(library());
    let generation = app.loaded.as_ref().unwrap().generation;
    app.handle_msg(Msg::Status(Ok(Default::default())));
    assert!(matches!(app.status, Some(Ok(ref v)) if v.is_empty()) && !app.status_loading);
    app.history_state.select(None);
    app.handle_msg(Msg::History(Err("no vault yet".into())));
    assert!(matches!(app.history, Some(Err(_))));
    assert_eq!(app.history_state.selected(), None, "no snapshot to select");
    app.handle_msg(Msg::Note("a report was written".into(), Level::Info));
    assert_eq!(last_message(&app), "a report was written");
    app.handle_msg(Msg::Library(app.load, PathBuf::from("/Volumes/GONE"), Err("can't read it".into())));
    assert_eq!(last_message(&app), "can't read it");

    // My Tags that can't be read: a tag filter says so, and matches nothing.
    app.handle_msg(Msg::MyTags(generation, Err("no tags here".into())));
    press(&mut app, "/tag:deep");
    assert_eq!(app.filter_note.as_deref(), Some("can't read My Tags: no tags here"));
    assert!(app.visible.is_empty());
    press(&mut app, "\u{1b}");
    // Sets that can't be read: said, and Browse has none.
    app.handle_msg(Msg::Sets(generation, Err("a broken set book".into())));
    assert_eq!(last_message(&app), "can't read the sets: a broken set book");

    // Another load's index is dropped; a details lookup for a track no longer asked about too.
    let index = Index {
        ranks: vec![(SortField::Title, vec![0; 4])],
        groups: FxHashMap::default(),
        collabs: Default::default(),
    };
    app.handle_msg(Msg::Indexed(generation + 1, Box::new(index)));
    assert!(app.loaded.as_ref().unwrap().ranks.is_empty());
    let l = app.loaded.as_ref().unwrap();
    let matches = Matches { library: l.library.clone(), root: l.root().to_path_buf(), items: Vec::new() };
    let details = Details { generation, index: 1, matches, playlists: Vec::new() };
    app.handle_msg(Msg::Details(Box::new(details)));
    assert!(app.details.is_none());
}

/// The drive list arriving with no drive open opens the one open last time (else the first
/// with an export); a read of the list asked for while one ran is made once that one fails.
#[test]
fn the_drive_open_last_time_opens_when_listed() {
    let dir = tempfile::tempdir().unwrap();
    let mut app = App::blank(dir.path().join("vault"), None);
    let drive = |name: &str| {
        let root = dir.path().join(name);
        std::fs::create_dir_all(&root).unwrap();
        DeviceInfo { has_export: true, ..Device::open(&root).unwrap().info() }
    };
    let (a, b) = (drive("A"), drive("B"));
    app.preferred_root = Some(b.root.clone());
    app.status = Some(Ok(Vec::new()));
    app.drives_again = true;
    app.handle_msg(Msg::Drives(vec![a, b]));
    assert!(!app.drives_again, "read again as asked");
    assert_eq!((app.loading.as_deref(), app.drive_state.selected()), (Some("Reading B…"), Some(1)));
    // (An empty folder, read as a drive: it says why it can't be.)
    wait(&mut app, |a| a.loading.is_none());
    assert!(app.loaded.is_none() && !last_message(&app).is_empty());

    app.drives_in_flight = true;
    app.drives_again = true;
    app.handle_msg(Msg::Failed(Work::Drives, "the list fell over".into()));
    assert!(!app.drives_in_flight && !app.drives_again);
    assert_eq!(last_message(&app), "the list fell over");
}

/// The open drive unplugged is said, and reading it is refused; plugged back in, it's read
/// again.
#[test]
fn an_unplugged_drive_is_read_again_when_it_comes_back() {
    let (mut app, _dir) = app_with(library());
    let root = app.loaded.as_ref().unwrap().root().to_path_buf();
    app.handle_msg(Msg::Volumes(Vec::new(), Some((root.clone(), false))));
    assert!(last_message(&app).ends_with("was unplugged: what's shown may be out of date"));
    press(&mut app, "\n");
    assert_eq!(last_message(&app), "the drive was unplugged");
    assert!(app.now.is_none() && app.queue.is_empty());
    app.handle_msg(Msg::Volumes(Vec::new(), Some((root, true))));
    assert!(app.loading.is_some());
}

/// `f5` reads again what the view shows: the drive in the library; the vault's snapshots,
/// which without a vault say how to make one.
#[test]
fn r_reads_the_view_again() {
    let (mut app, _dir) = app_with(library());
    key(&mut app, KeyCode::F(5));
    assert!(app.loading.is_some());
    press(&mut app, "3\t\t");
    wait(&mut app, |a| a.history.is_some());
    let Some(Err(e)) = &app.history else { panic!("snapshots without a vault") };
    assert!(e.starts_with("no vault yet"), "{e}");
    app.history = None;
    key(&mut app, KeyCode::F(5));
    wait(&mut app, |a| a.history.is_some());
    assert_eq!(app.history_rows(), 0);
    // (The Drives view's status isn't read in tests: it would look at the machine's drives.)
    press(&mut app, "3");
    key(&mut app, KeyCode::F(5));
    assert!(app.status.is_none() && !app.status_loading);
}

/// The vault's snapshots in the Drives view: moved through with the keys and the mouse.
#[test]
fn the_snapshots_view_lists_the_vault() {
    let (dir, root) = demo_drive();
    let vault_root = dir.path().join("vault");
    let vault = Vault::open_or_init(&vault_root).unwrap();
    let pull = |vault: &Vault| {
        let req = api::PullRequest { drive: root.display().to_string(), ..Default::default() };
        api::pull(vault, &req, &Ctx::silent()).unwrap();
    };
    pull(&vault);
    let edit = super::super::edits::create("Warmup", false, &[]);
    let req = api::EditRequest { drive: root.display().to_string(), edits: edit, options: Default::default() };
    api::edit_apply(&req, &Ctx::silent()).unwrap();
    pull(&vault);
    let mut app = App::blank(vault_root, None);
    press(&mut app, "3\t\t\n");
    assert_eq!(last_message(&app), "open the drive to bring a playlist back to in the library first");
    let device = Device::open_export(&root).unwrap();
    let lib = device.library().unwrap();
    app.install(root.clone(), Loaded::prepare(device, lib));
    wait(&mut app, |a| a.history.is_some());
    assert_eq!(app.history_rows(), 2);
    key(&mut app, KeyCode::End);
    assert_eq!(app.history_state.selected(), Some(1));
    key(&mut app, KeyCode::Home);
    assert_eq!(app.history_state.selected(), Some(0));
    let Some(Ok(libs)) = &app.history else { panic!("no snapshots") };
    let ids: Vec<String> = libs[0].1.iter().map(|s| s.short_id[..8].to_string()).collect();
    let second = spot_in(&mut app, &ids[1], |a| a.areas.history);
    mouse(&mut app, LEFT, second);
    assert_eq!(app.history_state.selected(), Some(1));
    mouse(&mut app, MouseEventKind::ScrollUp, second);
    assert_eq!(app.history_state.selected(), Some(0));
    // Enter brings back a playlist from the snapshot selected: picked from what it holds, then
    // planned (here, it's on the drive as it is in the snapshot).
    press(&mut app, "\n");
    wait(&mut app, |a| a.job.is_none());
    let Some(Modal::Pick(p)) = &app.modal else { panic!("no list: {}", last_message(&app)) };
    assert_eq!(p.title, format!("Bring back from {} · which playlist or folder?", ids[0]));
    press(&mut app, "Warmup\n");
    wait(&mut app, |a| a.job.is_none());
    assert_eq!(last_message(&app), "nothing to change");
}

/// Paging moves a screenful of tracks (as many rows as the list shows), in the search box
/// too, else ten; home and end go to either end. Tab goes round the panes and shift-tab back.
#[test]
fn paging_and_moving_between_panes() {
    let mut lib = library();
    let more = (5..40).map(|id| track(id, "Artist", &format!("Track {id}")));
    lib.tracks.extend(more);
    let (mut app, _dir) = app_with(lib);
    super::super::ui::screen(&mut app, 120, 30);
    let page = app.areas.tracks.height as usize - 3;
    key(&mut app, KeyCode::PageDown);
    assert_eq!(app.track_state.selected(), Some(page));
    key(&mut app, KeyCode::End);
    assert_eq!(app.track_state.selected(), Some(38));
    key(&mut app, KeyCode::PageUp);
    assert_eq!(app.track_state.selected(), Some(38 - page));
    key(&mut app, KeyCode::Home);
    assert_eq!(app.track_state.selected(), Some(0));
    // The same in the search box.
    press(&mut app, "/");
    key(&mut app, KeyCode::PageDown);
    assert_eq!((app.searching, app.track_state.selected()), (true, Some(page)));
    key(&mut app, KeyCode::PageUp);
    assert_eq!(app.track_state.selected(), Some(0));
    key(&mut app, KeyCode::Esc);

    press(&mut app, "it");
    let back = KeyEvent::new(KeyCode::BackTab, KeyModifiers::SHIFT);
    let panes: Vec<Focus> = (0..5)
        .map(|_| {
            app.on_key(back);
            app.focus
        })
        .collect();
    assert_eq!(panes, [Focus::Playlists, Focus::Drives, Focus::Details, Focus::Queue, Focus::Tracks]);
    app.focus = Focus::Playlists;
    let rows = app.loaded.as_ref().unwrap().tree.len();
    key(&mut app, KeyCode::PageDown);
    assert_eq!(app.playlist_state.selected(), Some(10.min(rows - 1)), "ten down, as far as the sidebar goes");
    // The queue's panel hidden while it has the focus: the focus goes back to the tracks.
    app.focus = Focus::Queue;
    press(&mut app, "t");
    assert_eq!(app.focus, Focus::Tracks);
}

/// `del` in the tree deletes the playlist selected there (planned first); on a list that
/// isn't a playlist it says what to select. In the queue, saving it says when there's nothing
/// from this drive to save.
#[test]
fn del_in_the_tree_and_saving_an_empty_queue() {
    let (mut app, _dir) = app_with(library());
    app.focus = Focus::Playlists;
    press(&mut app, "\u{7f}");
    assert_eq!(last_message(&app), "select a playlist or folder");
    assert!(app.job.is_none());
    app.open_level(&NodeId::Playlists);
    let sets = app.loaded.as_ref().unwrap().tree_position(&NodeId::Playlist(1));
    app.playlist_state.select(sets);
    press(&mut app, "\u{7f}");
    assert!(app.job.is_some(), "deleting Sets is planned");
    wait(&mut app, |a| a.job.is_none());

    press(&mut app, "t");
    app.focus = Focus::Queue;
    app.perform(Act::QueueSave, None);
    assert_eq!(last_message(&app), "the queue has nothing from this drive");
}

/// `p` goes back a track, and on the first restarts it; `n` past the last stops, with repeat
/// off. Space with nothing playing plays the selected track; with no output it says why.
#[test]
fn moving_back_and_past_the_end_of_the_queue() {
    let (_dir, mut app, _out) = playing_wavs(&[8000, 8000]);
    opened(&mut app);
    press(&mut app, "n");
    assert_eq!(app.queue.pos, 1);
    press(&mut app, "p");
    assert_eq!((app.queue.pos, title(&app)), (0, Some("Track 1".into())));
    opened(&mut app);
    app.seek_to(ms(300));
    press(&mut app, "p");
    assert_eq!(app.queue.pos, 0, "the first track restarts");
    assert!(app.position() < ms(100), "{:?}", app.position());
    press(&mut app, "nn");
    assert!(app.now.is_none(), "stopped at the end");
    // The volume goes to the output playing.
    press(&mut app, "-");
    assert_eq!((app.volume, app.audio.as_ref().unwrap().volume()), (0.75, 0.75));

    // Nothing playing: space plays the selected track.
    app.track_state.select(Some(1));
    press(&mut app, " ");
    assert_eq!((app.queue.pos, title(&app)), (1, Some("Track 2".into())));

    let (mut silent, _dir) = app_with(library());
    press(&mut silent, " ");
    output_opened(&mut silent);
    assert!(last_message(&silent).starts_with("can't play"), "{}", last_message(&silent));
    let track = silent.loaded.as_ref().unwrap().library.tracks[0].clone();
    silent.play_file(Path::new("/nowhere/set.wav"), track, Duration::ZERO);
    output_opened(&mut silent);
    assert!(silent.now.is_none() && last_message(&silent).starts_with("can't play"));
}

/// Space carries on where the last run left off: the track it was on, from where it was.
#[test]
fn space_carries_on_where_the_last_run_left_off() {
    let (_dir, mut app, _out) = playing_wavs(&[8000, 8000]);
    app.perform(Act::Stop, None);
    assert!(app.now.is_none());
    app.queue.pos = 1;
    app.resume = Some(ms(200));
    press(&mut app, " ");
    assert_eq!(title(&app), Some("Track 2".into()));
    opened(&mut app);
    assert_eq!(app.position(), ms(200));
}

/// Shuffled, playing a list starts with the track picked and plays the rest in another order.
#[test]
fn shuffled_play_starts_with_the_track_picked() {
    let (_dir, mut app, _out) = playing_wavs(&[8000; 5]);
    app.shuffle = true;
    app.track_state.select(Some(3));
    press(&mut app, "\n");
    assert_eq!((app.queue.order[0], app.queue.pos, title(&app)), (3, 0, Some("Track 4".into())));
    let mut order = app.queue.order.clone();
    order.sort();
    assert_eq!(order, [0, 1, 2, 3, 4]);
}

/// A track that won't open, come to by moving through the queue, is passed over (and said).
#[test]
fn a_track_that_wont_open_is_passed_over() {
    let (dir, mut app, _out) = playing_wavs(&[8000, 8000, 8000]);
    std::fs::remove_file(dir.path().join("Contents/2.wav")).unwrap();
    opened(&mut app);
    press(&mut app, "n");
    wait(&mut app, |a| a.queue.pos == 2);
    opened(&mut app);
    assert_eq!(title(&app), Some("Track 3".into()));
    assert!(app.log.iter().any(|(m, ..)| m.starts_with("DJ - Track 2: ")), "{:?}", app.log);
}

/// Single play turned on while the next track is queued behind the playing one takes it off
/// the queue: the player stops at the end of the track.
#[test]
fn single_play_takes_back_the_track_queued() {
    let (_dir, mut app, mut out) = playing_wavs(&[8000, 8000]);
    wait(&mut app, |a| a.upcoming.as_ref().is_some_and(|u| u.queued));
    app.perform(Act::Single, None);
    assert!(app.upcoming.is_none());
    (&mut out).take(4100).for_each(drop);
    wait(&mut app, |a| a.now.is_none());
    assert_eq!(app.queue.pos, 1, "track 2 ready for space");
}

/// What the player shows and how it plays is remembered for the next run, and saved every
/// couple of seconds as it changes, not only on the way out.
#[test]
fn remembers_the_players_settings_and_saves_them_as_they_change() {
    let dir = tempfile::tempdir().unwrap();
    let vault = dir.path().join("vault");
    let mut app = App::blank(vault.clone(), None);
    for act in [Act::Visualiser, Act::Visualiser, Act::Ratings, Act::TagsColumn] {
        app.perform(act, None);
    }
    press(&mut app, "it");
    for act in [Act::Quantize, Act::Single, Act::AutoCue] {
        app.perform(act, None);
    }
    app.volume = 0.35;
    app.deck.output = Some("Phones".into());
    app.search_all = true;
    // Not saved until it's been a couple of seconds since the last look.
    app.last_save_check = just_now();
    app.tick();
    assert_eq!(state::load(&vault), Some(Saved::default()));
    app.last_save_check = Instant::now() - Duration::from_secs(3);
    app.tick();
    let saved = state::load(&vault).unwrap();
    assert_eq!(saved.vis.as_deref(), Some("scope"));

    let mut next = App::blank(vault, None);
    next.apply_saved(&saved, false);
    let shown =
        |a: &App| (a.vis, a.show_ratings, a.show_tags_column, a.show_details, a.show_queue, a.search_all, a.volume);
    assert_eq!(shown(&next), (Vis::Scope, true, true, true, true, true, 0.35));
    let deck = |a: &App| (a.deck.quantize, a.deck.single, a.deck.auto_cue, a.deck.output.clone());
    assert_eq!(deck(&next), (false, true, true, Some("Phones".into())));
    for (title, view) in [
        ("History", View::Drives),
        ("Snapshots", View::Drives),
        ("Mixes", View::Mixes),
        ("Profile", View::Profile),
        ("Publish", View::Profile),
    ] {
        assert_eq!(View::from_title(title), Some(view), "what {title} is now");
    }
}

/// A state file the player couldn't read as it started (one it can't parse, or one it had no
/// permission to read then) isn't saved over for the rest of that run, even once it can be read.
#[hegel::test(test_cases = 10)]
fn prop_a_state_file_unread_at_startup_is_never_saved_over(tc: hegel::TestCase) {
    let dir = tempfile::tempdir().unwrap();
    let vault = dir.path().join("vault");
    locallibrary::Vault::open_or_init(&vault).unwrap();
    let file = vault.join("tui.json");
    let unparsable = !cfg!(unix) || tc.draw(hegel::generators::booleans());
    let held = if unparsable { br#"{"volume": "loud"}"#.to_vec() } else { br#"{"volume": 0.7}"#.to_vec() };
    std::fs::write(&file, &held).unwrap();
    #[cfg(unix)]
    let mode = |bits: u32| {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(bits)).unwrap();
    };
    #[cfg(unix)]
    if !unparsable {
        mode(0o000);
        // Root reads anything.
        if std::fs::read(&file).is_ok() {
            return mode(0o644);
        }
    }
    let mut app = started(vault, None);
    #[cfg(unix)]
    mode(0o644);
    app.volume = 0.35;
    app.last_save_check = Instant::now() - Duration::from_secs(3);
    app.tick();
    app.save_state();
    assert_eq!(std::fs::read(&file).unwrap(), held);
}

/// The queue the last run had waits for its drive; it isn't put back over a track playing,
/// nor when none of its tracks are on the drive any more.
#[test]
fn the_last_runs_queue_waits_for_its_drive() {
    let (mut app, _dir) = app_with(library());
    let root = app.loaded.as_ref().unwrap().root().to_path_buf();
    let saved = |tracks: Vec<&str>| SavedQueue {
        root: root.clone(),
        drive: "TEST".into(),
        tracks: tracks.into_iter().map(String::from).collect(),
        pos: 0,
        at_ms: 30_000,
        ..Default::default()
    };
    app.restore_queue = Some(saved(vec!["/Contents/gone.mp3"]));
    app.restore_queue(&root);
    assert!(app.queue.is_empty() && app.resume.is_none(), "none of it is on the drive");
    app.restore_queue = Some(saved(vec!["/Contents/2.mp3"]));
    app.restore_queue(Path::new("/Volumes/OTHER"));
    assert!(app.restore_queue.is_some(), "waits for its own drive");
    app.now = playing(TrackAnalysis::default()).0.now.take();
    app.restore_queue(&root);
    assert!(app.queue.is_empty(), "not over a track playing");
}

/// Marks and the queue: `m` does nothing where there's nothing to mark, marks and unmarks a
/// playlist in the tree; adding what's partly in the queue says how much was new; del with
/// nothing selected in an empty queue does nothing.
#[test]
fn marking_and_the_queue_at_their_edges() {
    let (mut app, _dir) = app_with(library());
    app.focus = Focus::Details;
    press(&mut app, "m");
    assert!(app.marks.is_empty());
    app.focus = Focus::Tracks;
    press(&mut app, "/no such track\nm");
    assert!(app.marks.is_empty(), "nothing selected");
    press(&mut app, "\u{1b}");
    app.focus = Focus::Playlists;
    press(&mut app, "m");
    assert!(app.list_marks.is_empty(), "All tracks isn't a playlist");
    let sets = app.loaded.as_ref().unwrap().tree_position(&NodeId::Playlist(1));
    app.playlist_state.select(sets);
    press(&mut app, "m");
    app.playlist_state.select(sets);
    press(&mut app, "m");
    assert!(app.list_marks.is_empty(), "marked and unmarked");

    app.focus = Focus::Tracks;
    press(&mut app, "a");
    press(&mut app, "kmm");
    press(&mut app, "a");
    assert_eq!(last_message(&app), "queued 1 track (1 already up next)");
    press(&mut app, "a");
    assert_eq!(last_message(&app), "already up next");
    // In the queue: keys move through it; one taken out leaves the one after it selected.
    press(&mut app, "t");
    app.focus = Focus::Queue;
    app.queue_state.select(Some(0));
    press(&mut app, "j");
    assert_eq!(app.queue_state.selected(), Some(1));
    press(&mut app, "\u{7f}\u{7f}\u{7f}");
    assert!(app.queue_picks.is_empty() && app.queue_state.selected().is_none());

    // With nothing playing, shuffle only says it's on.
    app.perform(Act::Shuffle, None);
    assert!(app.shuffle && app.queue.order.is_empty());
    // The details panel with nothing looked up has nothing to move through, or to delete.
    press(&mut app, "i");
    app.focus = Focus::Details;
    press(&mut app, "j\u{7f}");
    assert!(app.job.is_none());
    assert_eq!(app.details_state.selected(), None);
    assert!(app.selected_match().is_none());
    press(&mut app, "\n");
    assert!(app.queue.is_empty(), "no match to play");
}

/// A click in the queue selects its row there; a click on a pane's border selects nothing;
/// a click while a prompt is open leaves it open; a click below a menu's last item leaves
/// the menu open.
#[test]
fn clicks_in_the_queue_on_borders_and_on_dialogs() {
    let (mut app, _dir) = app_with(library());
    press(&mut app, "ajajat");
    app.queue_state.select(Some(0));
    let row = spot_in(&mut app, "Tell You No Lie", |a| a.areas.queue_panel);
    mouse(&mut app, LEFT, row);
    assert_eq!((app.focus, app.queue_state.selected()), (Focus::Queue, Some(2)));
    let tracks = app.areas.tracks;
    let selected = app.track_state.selected();
    mouse(&mut app, LEFT, (tracks.x + 5, tracks.y));
    assert_eq!((app.focus, app.track_state.selected()), (Focus::Tracks, selected));

    press(&mut app, "e");
    super::super::ui::screen(&mut app, 120, 30);
    let menu = app.areas.menu;
    mouse(&mut app, LEFT, (menu.x + 3, menu.y + menu.height - 1));
    assert!(matches!(app.modal, Some(Modal::Menu(_))), "below the last item");
    press(&mut app, "c");
    super::super::ui::screen(&mut app, 120, 30);
    let menu = app.areas.menu;
    mouse(&mut app, LEFT, (menu.x + 3, menu.y + menu.height - 1));
    assert!(matches!(&app.modal, Some(Modal::Menu(m)) if m.sub.is_some()));
    press(&mut app, "\u{1b}\u{1b}");
    press(&mut app, "el");
    mouse(&mut app, LEFT, (1, 1));
    assert!(matches!(app.modal, Some(Modal::Prompt(_))));
}

/// In the Profile and Mixes views a click on a tab still switches views; in the library,
/// enter on the drive list opens the drive selected (one with no export says so).
#[test]
fn tabs_from_every_view_and_enter_on_the_drive_list() {
    let (mut app, _dir) = app_with(library());
    publishing_on(&mut app);
    press(&mut app, "4");
    point(&mut app, LEFT, "localnetwork");
    assert_eq!(app.view, View::Profile);
    point(&mut app, LEFT, "Library");
    assert_eq!(app.view, View::Library);
    let empty = tempfile::tempdir().unwrap();
    app.drives = vec![Device::open(empty.path()).unwrap().info()];
    app.drive_state.select(Some(0));
    app.focus = Focus::Drives;
    press(&mut app, "\n");
    assert_eq!(last_message(&app), "no rekordbox export on this drive");
    // Tab does nothing in the Drives view, nor del.
    press(&mut app, "3\t\u{7f}");
    assert_eq!((app.view, app.focus), (View::Drives, Focus::Drives));
}

/// The playing track's artwork is read from the drive once it's open.
#[test]
fn the_playing_tracks_artwork_is_read_from_the_drive() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("Contents")).unwrap();
    std::fs::write(dir.path().join("Contents/1.wav"), super::super::audio::tests::wav(8000, 4000, 1000)).unwrap();
    let art = dir.path().join("PIONEER/Artwork/00001/a1.png");
    std::fs::create_dir_all(art.parent().unwrap()).unwrap();
    image::RgbImage::from_pixel(4, 4, image::Rgb([200, 30, 90])).save(&art).unwrap();
    let mut t = track(1, "DJ", "Track 1");
    t.file_path = "/Contents/1.wav".into();
    t.artwork_path = Some("/PIONEER/Artwork/00001/a1.png".into());
    let mut app = App::with_library(dir.path(), Library { tracks: vec![t], ..Default::default() });
    let (audio, _out) = Audio::offline(8000);
    app.audio = Some(audio);
    press(&mut app, "\n");
    wait(&mut app, |a| a.now.as_ref().is_some_and(|n| !n.loading));
    assert!(app.now.as_ref().unwrap().art.is_some());
}

/// Asked to play through an output that's gone, it plays through the default and says so.
#[test]
fn an_output_thats_gone_plays_through_the_default() {
    let (_dir, mut app, _out) = playing_wavs(&[8000]);
    app.audio = None;
    app.outputs = super::super::audio::tests::OUTPUTS;
    app.deck.output = Some("Speakers".into());
    press(&mut app, "\n");
    output_opened(&mut app);
    assert!(app.audio.is_some());
    assert_eq!(last_message(&app), "no output called Speakers: playing through the default output");
}

/// A recorded set played on its own stops at its end; the queue stays for afterwards.
#[test]
fn a_recorded_set_stops_at_its_end() {
    let (dir, mut app, mut out) = playing_wavs(&[8000, 8000]);
    opened(&mut app);
    let mut set = track(9, "DJ", "Set");
    set.duration_secs = 0;
    let path = dir.path().join("Contents/2.wav");
    app.play_file(&path, set, Duration::ZERO);
    opened(&mut app);
    (&mut out).take(4100).for_each(drop);
    wait(&mut app, |a| a.now.is_none());
    assert_eq!((app.queue.len(), app.queue.pos), (2, 0));
}

/// Crossing a cue as it plays flashes the visualiser in the cue's colour.
#[test]
fn crossing_a_cue_flashes_its_colour() {
    let (_dir, mut app, mut out) = playing_wavs(&[8000]);
    opened(&mut app);
    let mut cue = cue(Some(0), 100, None);
    cue.color = Some([1, 2, 3]);
    app.now.as_mut().unwrap().analysis.cues = vec![cue];
    app.tick();
    assert!(app.flash.is_none());
    (&mut out).take(1600).for_each(drop);
    app.tick();
    // (Just crossed, however long the test took since.)
    let Some(flash) = &mut app.flash else { panic!("no flash") };
    flash.1 = just_now();
    assert_eq!(app.flash().map(|(c, _)| c), Some([1, 2, 3]));
    // It fades: gone a second later.
    app.flash.as_mut().unwrap().1 = Instant::now() - Duration::from_secs(1);
    assert!(app.flash().is_none());
}

/// The messages log keeps the last 200.
#[test]
fn the_log_keeps_the_last_messages() {
    let (mut app, _dir) = app_with(library());
    for i in 0..=LOG {
        app.toast(format!("message {i}"), Level::Info);
    }
    assert_eq!(app.log.len(), LOG);
    assert_eq!(app.log.front().map(|m| m.0.as_str()), Some("message 1"));
}

/// On a big library the search box narrows the list once typing pauses (at the next tick
/// after then), not on every key.
#[test]
fn a_big_library_search_waits_for_typing_to_pause() {
    let dir = tempfile::tempdir().unwrap();
    let mut app = App::with_library(dir.path(), big_library(TYPE_AHEAD as u32 + 1));
    press(&mut app, "/title 4999");
    assert_eq!(app.visible.len(), TYPE_AHEAD + 1, "not yet");
    app.search_due = Some(Instant::now());
    app.tick();
    assert_eq!(titles(&app), ["Title 4999"]);
}

/// An offer to replay edits on a drive that isn't open any more goes away.
#[test]
fn a_replay_offer_goes_with_its_drive() {
    let (mut app, dir) = app_with(library());
    let other = PathBuf::from("/Volumes/OTHER");
    app.replay_offer = Some(ReplayOffer { root: other, drive: "OTHER".into(), edits: 2 });
    let device = Device::open(dir.path()).unwrap();
    app.install(device.root().to_path_buf(), Loaded::prepare(device, library()));
    assert!(app.replay_offer.is_none());
}

/// In the Mixes view the keys for moving go through its recordings, as the wheel does
/// outside its own panes.
#[test]
fn the_mixes_view_moves_through_its_recordings() {
    let (mut app, _dir) = app_with(library());
    press(&mut app, "4");
    let recording = |i: usize| super::super::mix::Source {
        path: PathBuf::from(format!("/sets/{i}.wav")),
        name: format!("{i}.wav"),
        place: "sets".into(),
        duration_secs: None,
        when: None,
        folder: None,
    };
    app.mix.sources = (0..15).map(recording).collect();
    app.mix.list.select(Some(0));
    let selected = |app: &App| app.mix.list.selected();
    key(&mut app, KeyCode::End);
    assert_eq!(selected(&app), Some(14));
    key(&mut app, KeyCode::Home);
    key(&mut app, KeyCode::PageDown);
    assert_eq!(selected(&app), Some(10));
    mouse(&mut app, MouseEventKind::ScrollDown, (0, 0));
    assert_eq!(selected(&app), Some(13));
}

/// What the player remembers (the list shown, the view, the sort, the panels and columns,
/// playback's modes and volume, the queue's picks, the list it plays on with), however it was set, reads back as it
/// was saved and is what the next run starts with.
#[hegel::test(test_cases = 50)]
fn prop_what_is_remembered_is_what_the_next_run_starts_with(tc: hegel::TestCase) {
    use hegel::generators as gs;
    const KEYS: &[&str] =
        &["b", "B", "i", "t", "*", "#", "s", "r", "v", "Z", "S", "A", "+", "-", "a", "j", "\n", "2", "3", "1"];
    let (mut app, _dir) = app_with(library());
    // A vault off the drive: nothing is saved inside the drive that was open.
    let home = tempfile::tempdir().unwrap();
    app.vault_root = home.path().join("vault");
    for _ in 0..tc.draw(gs::integers::<usize>().max_value(20)) {
        press(&mut app, tc.draw(gs::sampled_from(KEYS)));
    }
    // Plugins' columns, shown from the palette.
    let shown = ["sound.bpm", "sound.key"].map(locallibrary::query::FieldName::new);
    app.field_columns = shown[..tc.draw(gs::integers::<usize>().max_value(shown.len()))].to_vec();
    let saved = app.saved_state();
    state::save(&app.vault_root, &saved);
    let read = state::load(&app.vault_root).unwrap();
    assert_eq!(read, saved);
    let mut next = App::blank(app.vault_root.clone(), None);
    next.apply_saved(&read, true);
    if let Some(v) = read.view.as_deref().and_then(View::from_title) {
        next.view = v;
    }
    assert_eq!(next.preferred_root.as_ref(), saved.root.as_ref(), "the drive to open first");
    assert_eq!(next.restore.as_ref().map(|r| &r.1), saved.node.as_ref(), "the list to show on it");
    // Before its drive is read, the next run has all the rest.
    assert_eq!(next.saved_state(), Saved { root: None, node: None, ..saved });
}

/// A track with any analysis (a beat grid, hot and memory cues and loops anywhere, phrases
/// that may run past the grid, waveforms) plays on the deck: its phrases start on their
/// beats (at half tempo where they count it so) and end after, a hot cue pad goes to just
/// where the cue is (a loop's plays it), and the deck draws at any size in every visualiser,
/// full screen or not, as its keys (and its actions in `:`) jump, loop and zoom about.
#[hegel::test(test_cases = 15)]
fn prop_the_deck_plays_any_analysis(tc: hegel::TestCase) {
    use super::super::ui::screen;
    use hegel::generators as gs;
    let n = tc.draw(gs::integers::<u32>().max_value(64));
    let beats =
        grid(tc.draw(gs::integers::<u32>().max_value(2_000)), tc.draw(gs::sampled_from(&[90.0, 124.0, 174.0][..])), n);
    let cues: Vec<locallibrary::anlz::Cue> = (0..tc.draw(gs::integers::<usize>().max_value(6)))
        .map(|_| {
            let start = tc.draw(gs::integers::<u32>().max_value(310_000));
            let end = tc.draw(gs::optional(gs::integers::<u32>().min_value(1).max_value(20_000))).map(|d| start + d);
            cue(tc.draw(gs::optional(gs::integers::<u8>().max_value(7))), start, end)
        })
        .collect();
    let kinds = [PhraseKind::Intro, PhraseKind::Up, PhraseKind::Down, PhraseKind::Chorus, PhraseKind::Outro];
    // As the reader leaves them (each ends after it starts, though maybe past the grid), and
    // as it never does: on beat 0, or ending where or before it starts.
    let phrases = (0..tc.draw(gs::integers::<usize>().max_value(4)))
        .map(|_| {
            let start_beat = tc.draw(gs::integers::<u16>().max_value(n as u16 + 4));
            let end_beat = match tc.draw(gs::booleans()) {
                true => start_beat + tc.draw(gs::integers::<u16>().min_value(1).max_value(40)),
                false => tc.draw(gs::integers::<u16>().max_value(start_beat)),
            };
            Phrase { kind: tc.draw(gs::sampled_from(&kinds[..])), start_beat, end_beat, fill_beat: None }
        })
        .collect();
    let analysis = TrackAnalysis {
        beats,
        cues,
        preview: tc.draw(gs::booleans()).then(|| wave(400)),
        detail: tc.draw(gs::booleans()).then(|| wave(3_000)),
        structure: tc.draw(gs::booleans()).then_some(SongStructure { mood: Mood::Mid, phrases }),
    };
    let (mut app, _dir) = playing(analysis.clone());
    let now = app.now.as_mut().unwrap();
    now.phrases = phrase_spans(&analysis, now.duration);
    // Any of the waveforms a drive can have, or none.
    if tc.draw(gs::booleans()) {
        let columns = tc.draw(gs::integers::<usize>().max_value(2_000));
        let bands = locallibrary::anlz::Bands(vec![[200, 90, 40]; columns]);
        now.waves.kinds.band_preview = Some(bands.clone());
        now.waves.kinds.band_detail = Some((bands, 150.0));
        now.waves.gains = (tc.draw(gs::sampled_from(&[1.0f32, 3.0][..])), 1.0);
    }
    if tc.draw(gs::booleans()) {
        now.waves.kinds.blue_detail = Some(wave(3_000));
        now.waves.kinds.rgb_preview = Some(wave(400));
    }
    // Only those that start on the grid (at half tempo where they count it so) and end after they
    // start are drawn.
    let scale = analysis.structure.as_ref().map_or(1, |s| s.beat_scale(n as usize));
    let on_grid = |beat: u16| SongStructure::grid_index(beat, scale) < n as usize;
    let placed: Vec<&Phrase> = (analysis.structure.iter().flat_map(|s| &s.phrases))
        .filter(|p| p.start_beat > 0 && on_grid(p.start_beat) && p.end_beat > p.start_beat)
        .collect();
    assert_eq!(now.phrases.len(), placed.len(), "{:?}", analysis.structure);
    for (p, span) in placed.iter().zip(&now.phrases) {
        assert_eq!(span.start_ms, analysis.beats[SongStructure::grid_index(p.start_beat, scale)].time_ms as f64);
        assert!(span.start_ms < span.end_ms, "{p:?} at {} to {}", span.start_ms, span.end_ms);
    }
    now.opening = tc.draw(gs::booleans());
    let end = now.duration - Duration::from_millis(250);
    const KEYS: &[&str] = &["1", "2", "3", "4", "5", "6", "7", "8", "c", "h", ",", ".", "l", "f", "b", "w"];
    // What has no key of its own, chosen in `:`.
    const NAMED: &[Act] = &[
        Act::Phrase(true),
        Act::Phrase(false),
        Act::BeatJump(-4),
        Act::BeatJump(4),
        Act::BeatJump(-32),
        Act::BeatJump(32),
        Act::LoopSize(false),
        Act::LoopSize(true),
        Act::Quantize,
        Act::Visualiser,
        Act::Zoom(false),
        Act::Zoom(true),
        Act::Pads,
    ];
    app.perform(Act::Pads, None);
    for _ in 0..tc.draw(gs::integers::<usize>().max_value(12)) {
        app.pending_seek = None;
        let mut slot = None;
        let key = match tc.draw(gs::booleans()) {
            true => {
                let act = tc.draw(gs::sampled_from(NAMED));
                app.perform(act, None);
                format!("{act:?}")
            }
            false => {
                let key = tc.draw(gs::sampled_from(KEYS));
                // Before the key: a digit pressed with the pads off isn't a pad.
                slot = key.parse::<u8>().ok().filter(|_| app.pads_on()).map(|d| d - 1);
                press(&mut app, key);
                key.to_string()
            }
        };
        let hot = slot.and_then(|s| analysis.cues.iter().find(|c| c.hot_cue == Some(s)));
        if let (Some(c), true) = (hot, app.now.as_ref().is_some_and(|n| n.opening)) {
            assert_eq!(app.pending_seek, Some(Duration::from_millis(c.start_ms as u64).min(end)), "pad {key}");
            if let Some(e) = c.end_ms {
                let l = app.deck.looped.unwrap();
                assert_eq!((l.start, l.end, l.on), (c.start_ms as f64, e as f64, true), "pad {key}'s loop");
            }
        }
        if let Some(at) = app.pending_seek {
            assert!(at <= end, "a jump to {at:?}, past {end:?}");
        }
        if let Some(l) = app.deck.looped {
            assert!(l.start < l.end, "{l:?}");
        }
        let (w, h) = (
            tc.draw(gs::integers::<u16>().min_value(1).max_value(200)),
            tc.draw(gs::integers::<u16>().min_value(1).max_value(60)),
        );
        let s = screen(&mut app, w, h);
        if w >= 100 && h >= 30 && app.view == View::Library {
            assert!(s.contains("Around the World") && s.contains("BPM"), "the deck at {w}x{h}:\n{s}");
        }
        // In Browse, the sort it starts with would hide nothing; a frame's fine either way.
        app.browsing = false;
    }
}

/// What a track's drive lacks of its analysis comes from what a plugin's analyzer kept, read with
/// the rest in the background, and drawn as the drive's would be.
#[test]
fn a_plugins_analysis_fills_in_what_the_drive_lacks() {
    let (dir, root) = demo_drive();
    echo_plugin(dir.path());
    super::testing::edit_echo(dir.path(), |m| {
        let heard = serde_json::json!({
            "name": "heard", "title": "Heard", "version": "1", "fields": { "grid": "beats", "wave": "waveform" },
        });
        m["contributes"]["analyzers"].as_array_mut().unwrap().push(heard);
    });
    let device = Device::open_export(&root).unwrap();
    let t = device.library().unwrap().tracks[0].clone();
    // The drive has no analysis for it: rekordbox's files are gone.
    let dat = device.path(&paths::key(&t.analyze_path));
    for ext in ["DAT", "EXT", "2EX"] {
        std::fs::remove_file(dat.with_extension(ext)).unwrap();
    }
    let grid: Vec<Beat> =
        (0..8).map(|i| Beat { beat_number: i % 4 + 1, bpm: 120.0, time_ms: 500 * u32::from(i) }).collect();
    let heard = serde_json::json!({
        "grid": grid,
        "wave": { "blob": "w.bands", "columns_per_sec": 150.0 },
        "blobs": { "w.bands": [10, 20, 30, 40, 50, 60] },
    });
    std::fs::write(device.path(&paths::key(&t.file_path)), heard.to_string()).unwrap();
    let vault_root = dir.path().join("vault");
    let vault = Vault::open_or_init(&vault_root).unwrap();
    let plugins = crate::plugins::host().unwrap();
    plugins.analyze("echo", "heard", &root.display().to_string(), None, &vault, &Ctx::silent()).unwrap();

    let info = track_info(&root, &t, None, None, &vault_root);
    assert_eq!(info.analysis.beats, grid);
    let detail = info.analysis.detail.as_ref().unwrap();
    assert_eq!((detail.style, detail.columns.len()), (anlz::WaveformStyle::ThreeBand, 2));
    // Another track, which rekordbox analysed, is all the drive's.
    let other = device.library().unwrap().tracks[1].clone();
    let drives = track_info(&root, &other, None, None, &vault_root).analysis;
    assert_eq!(drives.beats, Device::open(&root).map(|d| api::analysis_of(&d, &other)).unwrap().beats);

    // The deck draws them as the drive's, saying nothing of where they're from.
    let (mut app, _played) = playing(info.analysis);
    app.deck_layout = true;
    let s = crate::tui::ui::screen(&mut app, 160, 45);
    assert!(!s.contains("echo.heard") && !s.contains("not on the drive"), "{s}");
}

/// On a drive, a track the export saved no artwork for shows none, though its file holds a cover
/// and an analyzer worked one out for it: players read only the drive's artwork files, and `art
/// missing` lists it. One it saved artwork for shows that.
#[test]
fn on_a_drive_a_track_without_saved_artwork_shows_none_whatever_its_file_holds() {
    use locallibrary::fields::{Analyzer, Overlay, OverlayStore};
    let (dir, root) = demo_drive();
    echo_plugin_with(dir.path(), |m| {
        let heard =
            serde_json::json!({ "name": "heard", "title": "Heard", "version": "1", "fields": { "art": "cover" } });
        m["contributes"]["analyzers"].as_array_mut().unwrap().push(heard);
    });
    let vault_root = dir.path().join("vault");
    let device = Device::open_export(&root).unwrap();
    let mut added = device.library().unwrap().tracks[0].clone();
    added.file_path = "/Contents/added.wav".into();
    added.artwork_path = None;
    let audio = device.path(&paths::key(&added.file_path));
    std::fs::write(&audio, crate::tui::audio::tests::wav(8000, 800, 0)).unwrap();
    embed_cover(&audio, [200, 40, 90]);
    let vault = Vault::open_or_init(&vault_root).unwrap();
    let heard = Analyzer { plugin: "echo".into(), analyzer: "heard".into(), version: "1".into() };
    let mut green = Vec::new();
    let image = image::RgbImage::from_pixel(64, 64, image::Rgb([30, 200, 60]));
    image.write_to(&mut std::io::Cursor::new(&mut green), image::ImageFormat::Png).unwrap();
    let cover = locallibrary::artwork::cover_jpeg(&green).unwrap();
    OverlayStore::in_vault(&vault).put(&audio, &heard, &Overlay { cover: Some(cover), ..Overlay::default() }).unwrap();
    let info = track_info(&root, &added, None, None, &vault_root);
    assert!(info.art.is_none() && !info.filled.cover, "neither the file's cover nor the analyzer's is the drive's");
    let colour = |t: &Track| track_info(&root, t, None, None, &vault_root).art.map(|a| a.image().get_pixel(0, 0).0);

    let mut saved = added.clone();
    saved.artwork_path = Some("/PIONEER/Artwork/00001/saved.png".into());
    let image = device.path(&paths::key(saved.artwork_path.as_ref().unwrap()));
    std::fs::create_dir_all(image.parent().unwrap()).unwrap();
    std::fs::write(&image, png([20, 40, 220])).unwrap();
    let shown = colour(&saved).expect("the drive's artwork");
    assert!(shown[2] > 150 && shown[0] < 100, "{shown:?}");
}

/// A track with no key takes the one the analyzer chosen for keys worked out, when it plays; one
/// with a key of its own keeps it. Asked to work it out again, the analyzer does.
#[test]
fn an_analyzers_key_is_the_playing_tracks_where_it_has_none() {
    use locallibrary::fields::Role;
    let (dir, root) = demo_drive();
    echo_plugin_with(dir.path(), |m| {
        let heard = serde_json::json!({
            "name": "heard", "title": "Heard", "version": "1", "fields": { "tone": "string" }, "roles": { "key": "tone" },
        });
        m["contributes"]["analyzers"].as_array_mut().unwrap().push(heard);
    });
    let device = Device::open_export(&root).unwrap();
    let own = device.library().unwrap().tracks[0].clone();
    assert!(Camelot::parse(&own.key).is_some(), "rekordbox analysed it: {}", own.key);
    let t = Track { key: String::new(), ..own.clone() };
    std::fs::write(device.path(&paths::key(&t.file_path)), serde_json::json!({ "tone": "11B" }).to_string()).unwrap();
    let vault_root = dir.path().join("vault");
    let vault = Vault::open_or_init(&vault_root).unwrap();
    crate::plugins::host().unwrap();
    locallibrary::fields::roles::choose(&vault, Role::Key, Some("echo.heard")).unwrap();
    assert_eq!(track_info(&root, &t, None, None, &vault_root).key, None, "not analysed yet");

    let (drive, ctx) = (root.display().to_string(), Ctx::silent());
    let done = crate::plugins::roles::analyze(&drive, &[Role::Key], Some(&[t.id]), false, &vault, &ctx).unwrap();
    assert_eq!(done.analyzed, 1);
    assert_eq!(track_info(&root, &t, None, None, &vault_root).key, Camelot::parse("11B"));
    assert_eq!(track_info(&root, &own, None, None, &vault_root).key, None, "its own key stays");
    let again = crate::plugins::roles::analyze(&drive, &[Role::Key], Some(&[t.id]), true, &vault, &ctx).unwrap();
    assert_eq!(again.analyzed, 1);
}

/// Where a track has no key or no BPM, the analyzer's shows when it's one: a key that reads as
/// one, a BPM that's a number above zero. What the track has of its own always shows instead.
#[hegel::test]
fn prop_an_analyzers_key_and_bpm_fill_only_what_a_track_lacks(tc: hegel::TestCase) {
    use hegel::generators as gs;
    use loclib_plugin::FieldValue as V;
    let keys =
        [(V::String("11B".into()), Camelot::parse("11B")), (V::String("loud".into()), None), (V::Integer(3), None)];
    let bpms = [
        (V::Number(93.5), Some(93.5)),
        (V::Integer(128), Some(128.0)),
        (V::Number(0.0), None),
        (V::Null, None),
        (V::String("fast".into()), None),
    ];
    let (key, heard_key) = tc.draw(gs::sampled_from(keys.to_vec()));
    let (bpm, heard_bpm) = tc.draw(gs::sampled_from(bpms.to_vec()));
    let (own_key, own_bpm, read) = (tc.draw(gs::booleans()), tc.draw(gs::booleans()), tc.draw(gs::booleans()));
    let t = Track {
        key: if own_key { "8A".into() } else { String::new() },
        bpm: if own_bpm { 120.0 } else { 0.0 },
        ..track(1, "DJ", "Song")
    };
    let fields = [("echo.tone".to_string(), key), ("echo.tempo".to_string(), bpm)].into_iter().collect();
    let values = TrackValues { declared: Default::default(), tracks: [(t.id, fields)].into_iter().collect() };
    let roles = AnalyzedRoles { key: Some("echo.tone".into()), bpm: Some("echo.tempo".into()) };
    let want = match read {
        true => (heard_key.filter(|_| !own_key), heard_bpm.filter(|_| !own_bpm)),
        false => (None, None),
    };
    assert_eq!(roles.of(read.then_some(&values), &t), want);
}

/// An analyzer's BPM kept as a whole number shows where the track has none.
#[test]
fn an_analyzers_whole_number_bpm_shows() {
    use loclib_plugin::FieldValue as V;
    let t = Track { bpm: 0.0, ..track(1, "DJ", "Song") };
    let fields = [("echo.tempo".to_string(), V::Integer(128))].into_iter().collect();
    let values = TrackValues { declared: Default::default(), tracks: [(t.id, fields)].into_iter().collect() };
    let roles = AnalyzedRoles { key: None, bpm: Some("echo.tempo".into()) };
    assert_eq!(roles.of(Some(&values), &t).1, Some(128.0));
}

/// An analyzer's BPM that isn't a number doesn't show, even where the track has none.
#[test]
fn an_analyzers_bpm_as_text_doesnt_show() {
    use loclib_plugin::FieldValue as V;
    let t = Track { bpm: 0.0, ..track(1, "DJ", "Song") };
    let fields = [("echo.tempo".to_string(), V::String("128".into()))].into_iter().collect();
    let values = TrackValues { declared: Default::default(), tracks: [(t.id, fields)].into_iter().collect() };
    let roles = AnalyzedRoles { key: None, bpm: Some("echo.tempo".into()) };
    assert_eq!(roles.of(Some(&values), &t).1, None);
}

/// An analyzer's key and BPM in the track list have a `~` before them, whole in their columns;
/// a track's own have none.
#[test]
fn an_analyzers_key_and_bpm_are_marked_in_the_track_list() {
    use loclib_plugin::FieldValue as V;
    let mut lib = library();
    let heard = &mut lib.tracks[2];
    (heard.key, heard.bpm) = (String::new(), 0.0);
    let fields = [("echo.tone".to_string(), V::String("11B".into())), ("echo.tempo".to_string(), V::Number(93.5))];
    let tracks = [(heard.id, fields.into_iter().collect())].into_iter().collect();
    let (mut app, _dir) = app_with(lib);
    app.loaded.as_mut().unwrap().fields =
        Fields::Read(std::sync::Arc::new(TrackValues { declared: Default::default(), tracks }));
    app.analyzed_roles = AnalyzedRoles { key: Some("echo.tone".into()), bpm: Some("echo.tempo".into()) };
    let s = crate::tui::ui::screen(&mut app, 160, 45);
    let row = |title: &str| s.lines().find(|l| l.contains(title)).unwrap_or_else(|| panic!("no {title}:\n{s}"));
    let heard = row("Tell You No Lie");
    assert!(heard.contains(" ~11B ") && heard.contains(" ~93.5 "), "{heard}");
    let own = row("Never Grow Old");
    assert!(own.contains("128.0") && !own.contains('~'), "{own}");
}

/// Full screen, the "mixes into" panel shows each match in its own track's key, as the drive's
/// library has it (LOC-13: every match was said to show 4A). On rekordcrate's 3,886-track
/// export, playing tracks in each of the keys it has.
#[test]
fn the_mixes_into_panel_shows_each_match_with_its_own_key() {
    let dir = tempfile::tempdir().unwrap();
    let pdb = dir.path().join(paths::EXPORT_PDB);
    std::fs::create_dir_all(pdb.parent().unwrap()).unwrap();
    let fixture =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../crates/locallibrary/tests/fixtures/rekordcrate/large");
    std::fs::copy(fixture.join("export.pdb"), &pdb).unwrap();
    let mut app = app_on(dir.path());
    let lib = app.loaded.as_ref().unwrap().library.clone();
    // A track in each key there is.
    let mut keys = FxHashSet::default();
    let playing: Vec<Track> = (lib.tracks.iter())
        .filter(|t| t.bpm > 0.0 && Camelot::parse(&t.key).is_some_and(|k| keys.insert(k.code())))
        .cloned()
        .collect();
    assert!(playing.len() > 12, "the export's keys: {keys:?}");
    let mut shown = FxHashSet::default();
    for (id, track) in (100..).zip(playing) {
        let info = track_info(dir.path(), &track, Some(lib.clone()), None, &dir.path().join("vault"));
        app.now = Some(NowPlaying {
            id,
            key: Camelot::parse(&track.key),
            root: dir.path().to_path_buf(),
            analysis: TrackAnalysis::default(),
            waves: Default::default(),
            filled: Default::default(),
            art: None,
            duration: Duration::from_secs(300),
            phrases: Vec::new(),
            matches: None,
            playlists: Vec::new(),
            loading: true,
            opening: false,
            advancing: false,
            track: track.clone(),
        });
        app.handle_msg(Msg::TrackInfo(id, Box::new(info)));
        app.deck_layout = true;
        let s = super::super::ui::screen(&mut app, 200, 60);
        let m = app.now.as_ref().unwrap().matches.as_ref().expect("the drive's export is open");
        for x in m.items.iter().take(8) {
            let t = m.track(x);
            let key = Camelot::parse(&t.key).expect("matched on its key");
            assert_eq!(x.key, key, "{} - {}", t.artist, t.title);
            // Titles are cut to fit; the start of the row is enough.
            let row = format!("{:<4}{:>5.1} ", key.code(), t.bpm);
            let title: String = t.title.chars().take(12).collect();
            assert!(s.lines().any(|l| l.contains(&format!("{row}{title}"))), "{row}{title} playing {}: {s}", track.key);
            shown.insert(key.code());
        }
    }
    assert!(shown.len() > 12, "keys shown: {shown:?}");
}

/// The few rows the "mixes into" panel has room for show the other keys that mix in too, where
/// same-key tracks alone would fill them and every row would read as the playing track's key
/// (LOC-13).
#[test]
fn the_mixes_into_panel_shows_more_than_the_playing_key() {
    let at = |id, key: &str, title: &str| Track { key: key.into(), bpm: 128.0, ..track(id, "DJ", title) };
    let mut tracks = vec![at(1, "8B", "Playing")];
    tracks.extend((2..9).map(|id| at(id, "8B", &format!("Same {id}"))));
    tracks.extend([at(9, "7B", "Neighbour"), at(10, "8A", "Relative")]);
    let lib = Library { tracks, ..Default::default() };
    let (mut app, _dir) = playing_in(lib, TrackAnalysis::default());
    let l = app.loaded.as_ref().unwrap();
    let (root, lib) = (l.root().to_path_buf(), l.library.clone());
    let info = track_info(&root, &lib.tracks[0], Some(lib.clone()), None, &root.join("vault"));
    app.handle_msg(Msg::TrackInfo(1, Box::new(info)));
    app.deck_layout = true;
    let s = super::super::ui::screen(&mut app, 120, 40);
    for row in ["8B  128.0 Same 2", "7B  128.0 Neighbour", "8A  128.0 Relative"] {
        assert!(s.contains(row), "{row}:\n{s}");
    }
}

/// The player as `tui::run` makes it, with nothing to hear and the drives in [`plugins_once`] the
/// only ones mounted.
fn started(vault: PathBuf, drive: Option<String>) -> App {
    plugins_once();
    static SILENT: std::sync::Once = std::sync::Once::new();
    // SAFETY: as in `echo_plugin`.
    SILENT.call_once(|| unsafe { std::env::set_var("LOCALLIBRARY_AUDIO", "silent") });
    App::new(vault, drive)
}

/// Whatever is plugged into the machine running the tests, a test's app looks for no drive there.
#[test]
fn a_tests_app_looks_on_no_drive_of_the_machine() {
    let (_app, _dir) = app_with(library());
    assert_eq!(locallibrary::device::volume_folders(), Some(Vec::new()));
}

/// The view the last run showed comes back, by the name it had then too. What isn't a view, or
/// is behind a flag that's off now (localnetwork's, while publishing is), leaves the Library.
#[hegel::test(test_cases = 20)]
fn prop_the_view_saved_comes_back(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let titles = View::ALL
        .map(View::title)
        .into_iter()
        .chain(["History", "Snapshots", "Mixes", "Profile", "Publish", "Nowhere"])
        .collect::<Vec<_>>();
    let saved = tc.draw(gs::sampled_from(titles));
    let dir = tempfile::tempdir().unwrap();
    let vault = dir.path().join("vault");
    state::save(&vault, &Saved { view: Some(saved.to_string()), ..Default::default() });
    let publishing = cfg!(feature = "account") && tc.draw(gs::booleans());
    if publishing {
        locallibrary::testing::flags_answered(&vault, &[locallibrary::flags::keys::ATMOSPHERE_PUBLISHING]);
    }
    let want = match saved {
        "History" | "Snapshots" => View::Drives,
        "Mixes" => View::Mixes,
        "Profile" | "Publish" | "localnetwork" if !publishing => View::Library,
        "Profile" | "Publish" => View::Profile,
        "Nowhere" => View::Library,
        title => View::ALL.into_iter().find(|v| v.title() == title).unwrap(),
    };
    assert_eq!(started(vault, None).view, want);
}

/// A folder named on the command line opens as the player starts. It isn't a mounted volume, so
/// the drive list keeps it, for as long as it's there to list.
#[test]
fn a_folder_given_opens_at_the_start_and_is_listed() {
    let vault = tempfile::tempdir().unwrap();
    let (_dir, root) = demo_drive();
    let mut app = started(vault.path().join("vault"), Some(root.display().to_string()));
    wait(&mut app, |a| a.loaded.is_some());
    let opened = app.loaded.as_ref().unwrap().root().to_path_buf();
    assert_eq!(app.extra_roots, std::slice::from_ref(&opened));
    wait(&mut app, |a| a.drives.iter().any(|d| d.root == opened));

    app.extra_roots.push(opened.join("gone"));
    app.refresh_drives();
    wait(&mut app, |a| !a.drives_in_flight);
    assert_eq!(app.drives.iter().map(|d| &d.root).collect::<Vec<_>>(), [&opened]);
}

/// A mounted drive named on the command line opens too, and needs no keeping: the drive list
/// finds it anyway.
#[test]
fn a_mounted_drive_given_opens_at_the_start() {
    let vault = tempfile::tempdir().unwrap();
    let drive = plugged();
    let name = drive.0.file_name().unwrap().to_string_lossy().into_owned();
    let mut app = started(vault.path().join("vault"), Some(name));
    wait(&mut app, |a| a.loaded.is_some());
    assert!(app.extra_roots.is_empty(), "{:?}", app.extra_roots);
}

/// A name no drive has is said as the player starts, and nothing starts being read.
#[hegel::test(test_cases = 20)]
fn prop_a_drive_no_one_has_is_said_at_the_start(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let name = tc.draw(gs::text().alphabet("qxzj").min_size(4).max_size(12));
    let vault = tempfile::tempdir().unwrap();
    let app = started(vault.path().join("vault"), Some(name.clone()));
    let (said, level, _) = app.toast.as_ref().expect("said");
    assert!(said.contains(&name) && *level == Level::Error, "{said}");
    assert!(app.loading.is_none() && app.extra_roots.is_empty());
}

/// The Drives view reads how the drives stand against the vault: with no vault yet, it says how
/// to get one.
#[test]
fn the_drives_view_reads_the_status_of_whats_mounted() {
    let drive = plugged();
    let dir = tempfile::tempdir().unwrap();
    let mut app = App::blank(dir.path().join("vault"), None);
    app.offline = false;
    app.set_view(View::Drives);
    wait(&mut app, |a| a.status.is_some());
    let said = app.status.as_ref().unwrap().as_ref().err();
    assert_eq!(said.map(String::as_str), Some("no vault yet: saving a snapshot of a drive (e) makes one"));

    Vault::open_or_init(&app.vault_root).unwrap();
    app.status = None;
    app.set_view(View::Drives);
    wait(&mut app, |a| a.status.is_some());
    let mounted = app.status.as_ref().unwrap().as_ref().unwrap();
    let name = drive.0.file_name().unwrap();
    assert!(mounted.iter().any(|d| d.status.drive.root.ends_with(name)), "{name:?}");
    assert!(!app.status_loading);
}

/// Edits recorded on a drive that has no export now can't have been exported over.
#[test]
fn edits_on_a_drive_with_no_export_are_not_offered_again() {
    let (_dir, root) = demo_drive();
    let device = Device::open_export(&root).unwrap();
    let lib = device.library().unwrap();
    let mut app = App::blank(root.join("vault"), None);
    app.install(root.clone(), Loaded::prepare(device, lib.clone()));
    app.track_state.select(Some(1));
    press(&mut app, "e4");
    written(&mut app);
    std::fs::remove_file(root.join(paths::EXPORT_PDB)).unwrap();
    app.install(root.clone(), Loaded::prepare(Device::open(&root).unwrap(), lib));
    let g = app.loaded.as_ref().unwrap().generation;
    wait(&mut app, |a| a.replay_checked == g);
    assert!(app.replay_offer.is_none());
}

/// A drive plugged in while the player runs is listed and said, and the plugins that asked are
/// told.
#[test]
fn a_drive_plugged_in_is_listed_and_told_to_plugins() {
    let dir = tempfile::tempdir().unwrap();
    echo_plugin(dir.path());
    mounted(dir.path());
    super::testing::edit_echo(dir.path(), |m| {
        super::testing::also_asking(m, &["events:drives"]);
        m["contributes"]["events"] = serde_json::json!([{ "on": ["drive.mounted"] }]);
    });
    let logs = Arc::new(Mutex::new(Vec::<String>::new()));
    let logged = logs.clone();
    crate::plugins::log_to(Some(Arc::new(move |_, line| logged.lock().unwrap().push(line.into()))));

    let mut app = App::blank(dir.path().join("vault"), None);
    app.offline = false;
    let watched = locallibrary::watch::VolumeWatcher::in_folders(vec![dir.path().to_path_buf()]);
    app.watcher = Arc::new(Mutex::new(Some(watched)));
    app.handle_msg(Msg::Drives(Vec::new()));
    demo_drive_in(dir.path(), "LATE");
    app.last_volume_poll = Instant::now() - Duration::from_secs(2);
    wait(&mut app, |a| a.drives.iter().any(|d| d.root.ends_with("LATE")));
    assert!(app.log.iter().any(|(said, ..)| said == "LATE plugged in"), "{:?}", app.log);

    let heard = || logs.lock().unwrap().iter().any(|l| l.starts_with("event drive.mounted LATE "));
    let until = Instant::now() + Duration::from_secs(30);
    while !heard() && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(10));
    }
    crate::plugins::log_to(None);
    assert!(heard(), "the plugin heard it");
}

/// The matches of the track selected, as the background sends them.
fn details_arrive(app: &mut App) {
    let l = app.loaded.as_ref().unwrap();
    let (generation, index) = (l.generation, app.selected_track().unwrap());
    let matches = Matches::find(l.library.clone(), l.root().to_path_buf(), &l.library.tracks[index], 40);
    app.details_asked = Some((generation, index));
    app.handle_msg(Msg::Details(Box::new(Details { generation, index, matches, playlists: Vec::new() })));
}

/// The test library with the details panel open on a track with two matches, drawn.
fn showing_matches() -> (App, tempfile::TempDir) {
    let (mut app, dir) = app_with(library());
    app.show_details = true;
    app.track_state.select(Some(1));
    details_arrive(&mut app);
    super::super::ui::screen(&mut app, 120, 30);
    (app, dir)
}

/// A track's matches read again leave the match picked where it was.
#[test]
fn details_read_again_keep_the_match_picked() {
    let (mut app, _dir) = showing_matches();
    assert_eq!(app.details_state.selected(), Some(0), "the best one, as they arrive");
    app.details_state.select(Some(1));
    details_arrive(&mut app);
    assert_eq!(app.details_state.selected(), Some(1));
}

/// A click on a match picks it and moves the focus there, and a second click plays it.
#[hegel::test(test_cases = 20)]
fn prop_a_click_in_the_details_picks_that_match(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let (mut app, _dir) = showing_matches();
    let k = tc.draw(gs::integers::<u16>().max_value(1));
    let r = app.areas.matches;
    mouse(&mut app, LEFT, (r.x + 1, r.y + k));
    assert_eq!((app.focus, app.details_state.selected()), (Focus::Details, Some(k as usize)));
    assert!(app.now.is_none(), "a first click only picks");
    quick_again(&mut app);
    mouse(&mut app, LEFT, (r.x + 1, r.y + k));
    let d = app.details.as_ref().unwrap();
    let want = d.matches.track(&d.matches.items[k as usize]).title.clone();
    assert_eq!(app.now.as_ref().map(|n| n.track.title.as_str()), Some(want.as_str()));
}

/// The panel still shows the matches of the track selected before: enter plays none of them.
#[test]
fn enter_on_another_tracks_matches_plays_nothing() {
    let (mut app, _dir) = showing_matches();
    app.track_state.select(Some(0));
    app.focus = Focus::Details;
    press(&mut app, "\n");
    assert!(app.now.is_none());
}

/// Full screen, a click under the last match picks nothing and queues nothing.
#[hegel::test(test_cases = 20)]
fn prop_a_click_under_the_matches_picks_nothing(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let (mut app, _dir) = playing(TrackAnalysis::default());
    let (library, root) = (app.loaded.as_ref().unwrap().library.clone(), app.loaded.as_ref().unwrap().root().into());
    let mix = Mix { index: 1, key: Camelot::parse("8A").unwrap(), relation: Relation::Same, tempo_gap: 0.0 };
    app.now.as_mut().unwrap().matches = Some(Matches { library, root, items: vec![mix] });
    app.reset_next_pick();
    app.deck_layout = true;
    super::super::ui::screen(&mut app, 160, 45);
    let r = app.areas.matches;
    assert!(r.height > 2, "{r:?}");
    let under = tc.draw(gs::integers::<u16>().min_value(1).max_value(r.height - 1));
    for _ in 0..2 {
        quick_again(&mut app);
        mouse(&mut app, LEFT, (r.x + 1, r.y + under));
    }
    assert_eq!(app.next_pick.selected(), Some(0));
    assert!(app.toast.is_none(), "queued: {}", last_message(&app));
}

/// What analyzers worked out, from another read of the drive, is dropped, whatever it says.
#[hegel::test(test_cases = 50)]
fn prop_fields_from_another_read_are_dropped(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let (mut app, _dir) = app_with(library());
    let generation = app.loaded.as_ref().unwrap().generation;
    let other = generation + tc.draw(gs::integers::<u64>().min_value(1).max_value(9));
    let read = if tc.draw(gs::booleans()) { Ok(Box::default()) } else { Err("from another read".into()) };
    app.handle_msg(Msg::Fields(other, read));
    // Unread, or being read as the drive opened (an analyzer installed works out keys).
    assert!(matches!(app.loaded.as_ref().unwrap().fields, Fields::Unread | Fields::Reading));
}

/// What analyzers worked out that can't be read: a filter on a field says so, and matches
/// nothing.
#[test]
fn fields_that_cant_be_read_are_said_by_a_filter_on_one() {
    let (mut app, _dir) = app_with(library());
    let generation = app.loaded.as_ref().unwrap().generation;
    app.handle_msg(Msg::Fields(generation, Err("no values here".into())));
    press(&mut app, "/sound.bpm:>100");
    assert_eq!(app.filter_note.as_deref(), Some("can't read what analyzers worked out: no values here"));
    assert!(app.visible.is_empty());
}

/// Fetching from the palette asks about the track selected. Away from the Library, none is.
#[test]
fn fetching_asks_about_the_track_selected() {
    let plugins = tempfile::tempdir().unwrap();
    echo_plugin(plugins.path());
    let (mut app, _dir) = app_with(library());
    app.perform(Act::Fetch(loclib_plugin::ProviderKind::Artwork), None);
    let Some(Modal::Form(f)) = &app.modal else { panic!("no form: {}", last_message(&app)) };
    assert_eq!(f.title, "Fetch cover art");

    app.modal = None;
    app.set_view(View::Mixes);
    app.perform(Act::Fetch(loclib_plugin::ProviderKind::Metadata), None);
    assert!(app.modal.is_none());
    assert_eq!(last_message(&app), "no track selected");
}

/// Showing a queue with tracks in it and none picked picks the first.
#[test]
fn showing_the_queue_picks_its_first_track() {
    let (mut app, _dir) = app_with(library());
    let l = app.loaded.as_ref().unwrap();
    let (root, paths) = (l.root().to_path_buf(), [l.library.tracks[0].file_path.clone()]);
    app.add_to_queue(&root, &paths);
    app.queue_state.select(None);
    press(&mut app, "t");
    assert_eq!((app.show_queue, app.queue_state.selected()), (true, Some(0)));
}

/// A selection past the queue's end takes nothing out of it.
#[hegel::test(test_cases = 50)]
fn prop_a_selection_past_the_queues_end_removes_nothing(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let (mut app, _dir) = app_with(library());
    let l = app.loaded.as_ref().unwrap();
    let (root, paths) = (l.root().to_path_buf(), [l.library.tracks[0].file_path.clone()]);
    app.add_to_queue(&root, &paths);
    let past = tc.draw(gs::integers::<usize>().min_value(1).max_value(9));
    (app.show_queue, app.focus) = (true, Focus::Queue);
    app.queue_state.select(Some(past));
    app.perform(Act::Remove, None);
    assert_eq!((app.queue_picks.len(), app.queue_state.selected()), (1, Some(past)));
}

/// A list the library doesn't have (any more) shows no tracks.
#[hegel::test(test_cases = 50)]
fn prop_a_list_the_library_doesnt_have_shows_no_tracks(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let (mut app, _dir) = app_with(library());
    let l = app.loaded.as_mut().unwrap();
    let id = tc.draw(gs::integers::<u32>().min_value(100));
    l.node = NodeId::Playlist(id);
    app.visible.clear();
    app.refresh_visible();
    assert!(app.visible.is_empty(), "{:?}", app.visible);
}

/// A selection past the end of the list plays nothing.
#[hegel::test(test_cases = 50)]
fn prop_a_selection_past_the_list_plays_nothing(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let (mut app, _dir) = app_with(library());
    let past = app.visible.len() + tc.draw(gs::integers::<usize>().max_value(9));
    app.track_state.select(Some(past));
    press(&mut app, "\n");
    assert!(app.now.is_none() && app.queue.order.is_empty());
}

/// Queueing a match from a read of the drive newer than the list's: that very track goes in the
/// queue, to play next, and the list it plays on with stays as it was.
#[hegel::test(test_cases = 20)]
fn prop_a_match_from_a_newer_read_queues_the_same_track(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let (_dir, mut app, _out) = playing_wavs(&[8000, 8000, 8000]);
    let old = app.queue.library.clone();
    let order = tc.draw(gs::permutations(vec![0usize, 1, 2]));
    let mut tracks: Vec<Track> = order.into_iter().map(|i| old.tracks[i].clone()).collect();
    tracks.push(track(99, "DJ", "Only in the newer read"));
    let newer = Library { tracks, ..(*old).clone() };
    let picked = tc.draw(gs::integers::<usize>().max_value(3));
    let id = newer.tracks[picked].id;
    let mix = Mix { index: picked, key: Camelot::parse("8A").unwrap(), relation: Relation::Same, tempo_gap: 0.0 };
    let matches = Matches { library: Arc::new(newer), root: app.queue.root.clone(), items: vec![mix] };
    let playing = app.now.as_ref().unwrap().id;
    app.handle_msg(Msg::TrackInfo(playing, Box::new(TrackInfo { matches: Some(matches), ..Default::default() })));
    app.deck_layout = true;
    press(&mut app, "\n");
    let queued: Vec<u32> = app.queue.order.iter().map(|&i| app.queue.track(i).id).collect();
    assert_eq!(queued, [1, 2, 3]);
    assert_eq!(app.queue_picks.up_next().map(|t| t.track.id).collect::<Vec<_>>(), [id]);
    assert_eq!(app.next_up(true).and_then(|n| Some(app.track_of(&n)?.0.id)), Some(id), "plays next");
}

/// Opening the output panics (a driver that falls over): said, and waited for no longer.
#[test]
fn an_output_that_panics_opening_is_said() {
    let (mut app, _dir) = app_with(library());
    app.outputs = Outputs { open: |_| panic!("the driver fell over"), ..Outputs::NONE };
    app.open_output();
    assert!(app.deck.opening.is_some());
    wait(&mut app, |a| a.deck.opening.is_none());
    assert!(app.audio_error.as_ref().is_some_and(|e| e.contains("the driver fell over")), "{:?}", app.audio_error);
}

/// An output that doesn't open matters none when one is open already.
#[test]
fn an_output_failing_with_one_open_changes_nothing() {
    let (mut app, _dir) = app_with(library());
    let (audio, _out) = Audio::offline(8000);
    app.audio = Some(audio);
    app.deck.opening = Some(5);
    app.handle_msg(Msg::Output(5, super::super::deck::OutputAsk::Play, Err("no device".into())));
    assert!(app.audio.is_some());
    assert_eq!(app.audio_error, None);
}

/// A seek the file can't make is said, and the track plays on.
#[test]
fn a_seek_the_file_cant_make_is_said() {
    let (_dir, mut app, _out) = playing_wavs(&[8000]);
    opened(&mut app);
    super::super::audio::tests::seek_fails(app.audio.as_ref().unwrap());
    app.tick();
    assert_eq!(last_message(&app), "can't seek in this file");
    assert!(app.is_playing());
}

/// Letting go of the drive playing, for an eject: what the background has said so far goes
/// through first, so nothing it's opened stays open on the drive.
#[test]
fn letting_go_of_a_drive_stops_it_and_takes_in_what_the_background_said() {
    let (mut app, _dir) = playing(TrackAnalysis::default());
    let root = app.now.as_ref().unwrap().root.clone();
    app.sender().send(Msg::Note("a track opened".into(), Level::Info)).unwrap();
    app.let_go_of(&root);
    assert!(app.now.is_none());
    assert_eq!(last_message(&app), "a track opened");
}

/// A click on a drive in the sidebar selects it and moves the focus there.
#[hegel::test(test_cases = 20)]
fn prop_a_click_in_the_sidebar_selects_that_drive(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let (mut app, _dir) = app_with(library());
    let root = app.loaded.as_ref().unwrap().root().to_path_buf();
    let info = Device::open(&root).unwrap().info();
    let other = DeviceInfo { root: root.join("OTHER"), name: Some("OTHER".into()), ..info.clone() };
    app.drives = vec![info, other];
    super::super::ui::screen(&mut app, 120, 40);
    let r = app.areas.drives;
    let k = tc.draw(gs::integers::<u16>().max_value(1));
    mouse(&mut app, LEFT, (r.x + 2, r.y + 1 + k));
    assert_eq!((app.focus, app.drive_state.selected()), (Focus::Drives, Some(k as usize)));
}

/// A track's playlists come with the folders above them, and a playlist's own name keeps its
/// slashes.
#[test]
fn a_tracks_playlists_keep_their_names_whole() {
    let list = |id, parent, name: &str, is_folder, track_ids| locallibrary::Playlist {
        id,
        parent_id: parent,
        name: name.into(),
        is_folder,
        sort_order: id,
        track_ids,
    };
    let track = Track { id: 51, file_path: "/Contents/upstart.mp3".into(), ..Default::default() };
    let playlists = vec![
        list(1, None, "current set 2021 reduced", true, vec![]),
        list(2, Some(1), "CLOSING (END) SMALL", true, vec![]),
        list(7, Some(2), "1.2 BEATDOWN/acid", false, vec![51]),
        list(8, Some(2), "elsewhere", false, vec![50]),
        list(20, Some(1), "acid 1", false, vec![51]),
    ];
    let lib = Library { tracks: vec![track.clone()], playlists, ..Default::default() };
    assert_eq!(
        loaded::playlists_of(&lib, &track),
        ["current set 2021 reduced › CLOSING (END) SMALL › 1.2 BEATDOWN/acid", "current set 2021 reduced › acid 1"]
    );
}

/// With the pads on, a digit is a hot cue in any view, tracks marked or not, so it doesn't go to a view; esc turns the
/// pads off, and then it does (LOC-1034).
#[test]
fn with_the_pads_on_a_digit_is_a_hot_cue_whatever_is_marked() {
    let (mut app, _dir) = app_with(library());
    press(&mut app, "m");
    app.set_view(View::Drives);
    app.perform(Act::Pads, None);
    assert!(app.pads_on() && !app.marks.is_empty());
    press(&mut app, "1");
    assert_eq!(app.view, View::Drives, "1 is hot cue A while the pads are on");
    press(&mut app, "\u{1b}");
    assert!(!app.pads_on(), "esc turns the pads off first");
    press(&mut app, "1");
    assert_eq!(app.view, View::Library, "then 1 goes to the Library");
}

/// `q` plays next and waits for nothing: the key after it does what it does anyway; `Q` is nothing.
#[test]
fn q_plays_next_at_once() {
    let (mut app, _dir) = app_with(library());
    app.track_state.select(Some(1));
    press(&mut app, "q");
    assert!(!app.queue_picks.is_empty(), "q queued the track");
    press(&mut app, "t");
    assert!(app.show_queue, "the key after q is its own");
    press(&mut app, "Q");
    assert!(!app.quit, "Q isn't quitting: no key is a capital");
    press(&mut app, "\u{1b}\u{1b}\u{1b}");
    assert!(!app.quit, "esc closes the queue and never quits");
}

/// Back from a pick goes to the pick played before it, and the one it was on plays next again.
#[test]
fn previous_from_a_pick_steps_back_through_the_picks() {
    let (mut app, _dir) = app_with(library());
    app.focus = Focus::Tracks;
    press(&mut app, "\n");
    press(&mut app, "jaja");
    press(&mut app, "nn");
    let title = |app: &App| app.now.as_ref().map(|n| n.track.title.clone()).unwrap_or_default();
    assert_eq!(title(&app), "Tell You No Lie");
    press(&mut app, "p");
    assert_eq!(title(&app), "Never Grow Old");
    let up: Vec<&str> = app.queue_picks.up_next().map(|t| t.track.title.as_str()).collect();
    assert_eq!(up, ["Tell You No Lie"]);
    press(&mut app, "p");
    assert_eq!(title(&app), "Around the World", "back to the list's track");
    assert!(app.queue_picks.playing.is_none());
}

/// Back on the only pick played, with no list playing to go back to, starts that pick again: it
/// stays the one playing and stays played, rather than going back to play next.
#[test]
fn previous_from_the_first_pick_with_no_list_starts_it_again() {
    let (mut app, _dir) = app_with(library());
    let l = app.loaded.as_ref().unwrap();
    let (root, paths) = (l.root().to_path_buf(), [l.library.tracks[1].file_path.clone()]);
    app.add_to_queue(&root, &paths);
    app.focus = Focus::Queue;
    app.queue_state.select(Some(0));
    press(&mut app, "\n");
    let id = app.now.as_ref().map(|n| n.id);
    assert!(app.queue.is_empty() && app.queue_picks.is_playing(0), "a pick, not a list");
    press(&mut app, "p");
    assert_eq!(app.now.as_ref().map(|n| n.id), id, "the same track, not opened again");
    assert!(app.queue_picks.is_playing(0), "still the pick playing");
    assert_eq!(app.queue_picks.up_next().count(), 0, "still played, not up next again");
    assert_eq!(app.pending_seek, Some(Duration::ZERO), "from its start");
}

/// Fill, when it's on: with nothing queued after the playing track, its best match that hasn't
/// played goes on the end of the queue, marked, and plays. Off, the queue stops.
#[test]
fn fill_plays_on_with_the_best_match() {
    let (mut app, _dir) = app_with(library());
    // The list's last track plays (a copy of the first, the first's matches its own).
    app.track_state.select(Some(app.visible.len() - 1));
    press(&mut app, "\n");
    let id = app.now.as_ref().unwrap().id;
    let l = app.loaded.as_ref().unwrap();
    let mix = |index| Mix { index, key: Camelot::parse("8A").unwrap(), relation: Relation::Same, tempo_gap: 0.0 };
    // Its best match has played: the next best goes on.
    app.played_tracks.insert(l.library.tracks[3].file_path.clone());
    let (library, root) = (l.library.clone(), l.root().to_path_buf());
    let info =
        TrackInfo { matches: Some(Matches { library, root, items: vec![mix(3), mix(2)] }), ..Default::default() };
    app.handle_msg(Msg::TrackInfo(id, Box::new(info)));
    assert!(app.next_up(true).is_none());
    app.perform(Act::Fill, None);
    assert!(app.fill && last_message(&app).starts_with("fill on"));
    app.advance(true);
    let t = app.queue_picks.items.last().expect("filled");
    assert!(t.filled && t.played && t.track.title == "Tell You No Lie");
    assert_eq!(app.now.as_ref().map(|n| n.track.title.as_str()), Some("Tell You No Lie"));
    assert!(super::super::ui::screen(&mut app, 160, 40).contains("fill"));
    // Off, nothing's added: it stops.
    app.perform(Act::Fill, None);
    app.advance(true);
    assert!(app.now.is_none() && app.queue_picks.len() == 1);
    // Kept between runs.
    app.fill = true;
    assert!(app.saved_state().fill);
}

/// The queue the last run had comes back: its picks in order, which have played, the pick it was
/// on (ready for space, from where it was) and the list it plays on with.
#[test]
fn the_picks_and_whats_played_come_back_next_run() {
    let (mut app, _dir) = app_with(library());
    let vault = tempfile::tempdir().unwrap();
    app.vault_root = vault.path().join("vault");
    press(&mut app, "\n");
    press(&mut app, "jajaja");
    press(&mut app, "n");
    app.resume = Some(Duration::from_secs(40));
    app.stop();
    app.resume = Some(Duration::from_secs(40));
    app.save_state();
    let mut next = App::blank(app.vault_root.clone(), None);
    next.apply_saved(&state::load(&app.vault_root).expect("the saved state"), true);
    let picks = |a: &App| a.queue_picks.items.iter().map(|t| (t.track.title.clone(), t.played)).collect::<Vec<_>>();
    assert_eq!(picks(&next), picks(&app));
    assert_eq!(picks(&next)[0], ("Never Grow Old".to_string(), true));
    let (t, at) = next.resumable().expect("ready to carry on");
    assert_eq!((t.title.as_str(), at), ("Never Grow Old", Duration::from_secs(30)));
    let saved = state::load(&app.vault_root).expect("the saved state").queue.expect("the list");
    assert_eq!(saved.name, "All tracks");
}

/// The actions menu keeps a collaboration together as one artist, or counts it for each again:
/// the choice is the vault's, and Browse › Artist is grouped again at once.
#[test]
fn a_collaboration_is_kept_together_or_split_from_the_menu() {
    use crate::tui::edits::Action;
    let mut lib = library();
    lib.tracks[1].artist = "Daft Punk & Floorplan".into();
    let (mut app, _dir) = app_with(lib);
    let artists = |app: &App| -> Vec<(String, NodeId)> {
        let l = app.loaded.as_ref().unwrap();
        l.tree
            .iter()
            .filter(|n| matches!(&n.id, NodeId::Group(Category::Artist, _)))
            .map(|n| (n.name.clone(), n.id.clone()))
            .collect()
    };
    select_tree(&mut app, NodeId::Browse);
    select_tree(&mut app, NodeId::Category(Category::Artist));
    let names = |app: &App| artists(app).into_iter().map(|(n, _)| n).collect::<Vec<_>>();
    assert_eq!(names(&app), ["Daft Punk", "Floorplan"], "both are credited alone, so it splits");
    let daft = artists(&app).into_iter().find(|(n, _)| n == "Daft Punk").unwrap().1;
    select_tree(&mut app, daft);
    let row = titles(&app).iter().position(|t| t == "Never Grow Old").unwrap();
    app.track_state.select(Some(row));
    let t = app.target().unwrap();
    assert_eq!(t.collab, Some(("Daft Punk & Floorplan".into(), true)));
    app.run_action(Action::Collab, t);
    assert_eq!(names(&app), ["Daft Punk", "Daft Punk & Floorplan", "Floorplan"]);
    assert_eq!(last_message(&app), "Daft Punk & Floorplan is one artist");

    let together = artists(&app).into_iter().find(|(n, _)| n == "Daft Punk & Floorplan").unwrap().1;
    select_tree(&mut app, together);
    app.track_state.select(Some(0));
    let t = app.target().unwrap();
    assert_eq!(t.collab, Some(("Daft Punk & Floorplan".into(), false)));
    app.run_action(Action::Collab, t);
    assert_eq!(names(&app), ["Daft Punk", "Floorplan"]);
    assert_eq!(last_message(&app), "Daft Punk & Floorplan counts for each artist");
}

/// A library like the Browse mockups': an artist's own tracks, a collaboration, a remix they
/// made and one of theirs remixed, in a folder of playlists.
fn mira_vale() -> Library {
    let mut lib = library();
    let mut more = |id, artist: &str, title: &str, key: &str, bpm| {
        let mut t = track(id, artist, title);
        (t.key, t.bpm, t.duration_secs) = (key.into(), bpm, 372);
        lib.tracks.push(t);
    };
    more(10, "Mira Vale", "Glasswork", "8A", 124.0);
    more(11, "Mira Vale", "Low Tide", "9A", 122.0);
    more(12, "Mira Vale & Ossian", "Paper Moons", "7A", 125.0);
    more(13, "Kestrel x Mira Vale", "Night Bus", "11B", 128.0);
    more(14, "Juno Park", "Afterglow (Mira Vale Remix)", "8A", 124.0);
    more(15, "Mira Vale", "Glasswork (Ossian Remix)", "8A", 127.0);
    more(16, "Ossian", "Copperline", "5A", 124.0);
    lib
}

/// The sidebar opens on the menu with All tracks shown; enter on a category lists its values and
/// on a value shows its tracks, with the artist named where each credits them; esc in the sidebar
/// goes back a step at a time to the menu, and `:` browse and a click on its title go straight
/// there, on the row the list shown is under. The playlists open the same way, a folder at a time.
#[test]
fn the_sidebar_opens_on_browse_and_always_comes_back_to_it() {
    let (mut app, _dir) = app_with(mira_vale());
    let level = |app: &App| app.loaded.as_ref().unwrap().level.clone();
    let row = |app: &App| {
        let l = app.loaded.as_ref().unwrap();
        app.playlist_state.selected().map(|i| l.tree[i].id.clone())
    };
    assert_eq!((level(&app), app.loaded.as_ref().unwrap().node.clone()), (NodeId::Browse, NodeId::All));
    assert_eq!(row(&app), Some(NodeId::All), "All tracks selected");
    app.focus = Focus::Playlists;
    let s = super::super::ui::screen(&mut app, 140, 22);
    for said in ["▸ Browse", "♫ All tracks", "▸ Playlists", "▸ Artist", "▸ Date added"] {
        assert!(s.contains(said), "{said}:\n{s}");
    }

    select_tree(&mut app, NodeId::Category(Category::Artist));
    assert_eq!((level(&app), app.focus), (NodeId::Category(Category::Artist), Focus::Playlists));
    let mira = NodeId::Group(Category::Artist, "mira vale".into());
    select_tree(&mut app, mira.clone());
    assert_eq!(app.loaded.as_ref().unwrap().node, mira);
    assert_eq!(app.visible.len(), 6, "own tracks, collaborations, a remix made and one remixed");
    let s = super::super::ui::screen(&mut app, 140, 22);
    assert!(s.contains("Artist ") && s.contains("Afterglow (Mira Vale Remix)"), "{s}");
    // The name is drawn apart where it credits them: in the title of the remix they made.
    let mut terminal = ratatui::Terminal::new(ratatui::backend::TestBackend::new(140, 22)).unwrap();
    terminal.draw(|f| super::super::ui::draw(f, &mut app)).unwrap();
    let buf = terminal.backend().buffer().clone();
    let cells = |y: u16| (0..140).map(|x| buf[(x, y)].symbol().to_string()).collect::<Vec<_>>();
    let line = (0..22).find(|&y| cells(y).concat().contains("Afterglow (")).unwrap();
    let at = |word: &str| {
        let row = cells(line);
        (0..row.len()).find(|&x| row[x..].concat().starts_with(word)).unwrap() as u16
    };
    let (title, name) = (buf[(at("Afterglow"), line)].style(), buf[(at("Mira Vale Remix"), line)].style());
    assert_ne!(title, name, "Mira Vale lit in the title");

    // Esc in the artists: the menu, on Artist.
    app.focus = Focus::Playlists;
    key(&mut app, KeyCode::Esc);
    assert_eq!((level(&app), row(&app)), (NodeId::Browse, Some(NodeId::Category(Category::Artist))));
    key(&mut app, KeyCode::Esc);
    assert_eq!(level(&app), NodeId::Browse, "nothing above the menu: esc goes on to what it did");
    assert_eq!(app.loaded.as_ref().unwrap().node, mira, "the list shown stays");

    // A playlist, a folder down; `:` browse brings the menu back from anywhere.
    select_tree(&mut app, NodeId::Playlists);
    assert_eq!(level(&app), NodeId::Playlists);
    select_tree(&mut app, NodeId::Playlist(1));
    select_tree(&mut app, NodeId::Playlist(2));
    assert_eq!((level(&app), app.focus), (NodeId::Playlist(1), Focus::Tracks));
    app.set_view(View::Drives);
    app.perform(Act::BrowseMenu, None);
    assert_eq!((app.view, app.focus, level(&app)), (View::Library, Focus::Playlists, NodeId::Browse));
    assert_eq!(row(&app), Some(NodeId::Playlists), "on the row the playlist is under");

    // Over player mode, it opens Browse there.
    app.deck_layout = true;
    app.perform(Act::BrowseMenu, None);
    assert!(app.browsing && !app.deck_showing(), "the sidebar over the deck");
    app.deck_layout = false;
    app.browsing = false;

    // Into Sets again, then a click on the sidebar's title.
    select_tree(&mut app, NodeId::Playlist(1));
    super::super::ui::screen(&mut app, 140, 22);
    let title = app.areas.playlists;
    mouse(&mut app, LEFT, (title.x + 4, title.y));
    assert_eq!(level(&app), NodeId::Browse);
}

/// A list remembered from before the sidebar opened on its menu (Browse › Artist › a value, a
/// playlist in a folder) opens again in its place, with the sidebar listing what it's in.
#[test]
fn a_list_remembered_before_the_menu_opens_in_its_place() {
    let key = NodeId::Group(Category::Key, "8A".into());
    for (saved, level, row) in [
        (SavedNode::Group { category: Category::Key, key: "8A".into() }, NodeId::Category(Category::Key), key),
        (SavedNode::Playlist { path: "Sets/Friday".into() }, NodeId::Playlist(1), NodeId::Playlist(2)),
        (SavedNode::Category { category: Category::Key }, NodeId::Browse, NodeId::All),
        (SavedNode::Browse, NodeId::Browse, NodeId::All),
    ] {
        let json = serde_json::to_string(&saved).unwrap();
        let read: SavedNode = serde_json::from_str(&json).unwrap();
        let (mut app, _dir) = app_with(library());
        let root = app.loaded.as_ref().unwrap().root().to_path_buf();
        let lib = (*app.loaded.as_ref().unwrap().library).clone();
        app.restore = Some((root.clone(), read));
        let fresh = Loaded::prepare(Device::open(&root).unwrap(), lib);
        app.loaded = None;
        app.handle_msg(Msg::Library(app.load, root, Ok(Box::new(fresh))));
        let l = app.loaded.as_ref().unwrap();
        assert_eq!(l.level, level, "{json}");
        assert_eq!(app.playlist_state.selected().map(|i| &l.tree[i].id), Some(&row), "{json}");
    }
}
