use std::time::Duration;

use locallibrary::Device;
use locallibrary::anlz::{self, TrackAnalysis};
use locallibrary::api::{self, EditRequest};
use ratatui::Terminal;
use ratatui::backend::TestBackend;
use ratatui::crossterm::event::KeyCode;

use super::super::app::testing::*;
use super::super::app::{App, NowPlaying, View};
use super::super::edits::Modal;
use super::super::keymap::{self, Act};
use super::super::ui::draw;

/// An app on the demo drive with its first track playing from `at_ms` in player mode, the deck
/// showing the grid its analysis files hold.
fn playing_on_drive(root: &std::path::Path, at_ms: u64) -> App {
    let mut app = app_on(root);
    let track = app.loaded.as_ref().unwrap().library.tracks[0].clone();
    let beats = anlz::load_grid(&Device::open_export(root).unwrap(), &track).beats;
    assert!(!beats.is_empty(), "the demo track has a grid");
    app.now = Some(NowPlaying {
        id: 1,
        key: None,
        root: root.to_path_buf(),
        analysis: TrackAnalysis { beats, ..Default::default() },
        waves: Default::default(),
        filled: Default::default(),
        art: None,
        duration: Duration::from_secs(200),
        phrases: Vec::new(),
        matches: None,
        playlists: Vec::new(),
        loading: false,
        opening: true,
        advancing: false,
        track,
    });
    app.pending_seek = Some(Duration::from_millis(at_ms));
    app.view = View::Library;
    app.deck_layout = true;
    app
}

/// The grid the drive's analysis files hold for the playing track.
fn on_drive(app: &App) -> Vec<anlz::Beat> {
    let now = app.now.as_ref().unwrap();
    anlz::load_grid(&Device::open_export(&now.root).unwrap(), &now.track).beats
}

fn on_deck(app: &App) -> Vec<anlz::Beat> {
    app.now.as_ref().unwrap().analysis.beats.clone()
}

fn saved(app: &App) -> bool {
    app.job.is_none() && app.grid_saving.is_none() && app.modal.is_none()
}

/// Wait for the grid's save, saying yes where it's asked (a drive's extended grid, which a new grid
/// replaces, is said and asked about).
fn save(app: &mut App) {
    wait(app, |a| a.job.is_none());
    if matches!(app.modal, Some(super::super::edits::Modal::Confirm(_))) {
        say_yes(app);
    }
    wait(app, saved);
}

/// `g` starts editing; `>` nudges the grid on the deck at once, and nothing is written
/// until `g` again saves it, once, as an analysis edit `u` takes back.
#[test]
fn a_nudged_grid_is_drawn_at_once_and_saved_once() {
    let (_dir, root) = demo_drive();
    let mut app = playing_on_drive(&root, 0);
    let before = on_drive(&app);

    press(&mut app, "g");
    assert!(app.grid_edit.is_some());
    press(&mut app, ">");
    press(&mut app, ">");
    let nudged = anlz::shifted_grid(&before, 2);
    assert_eq!(on_deck(&app), nudged, "drawn at once");
    assert_eq!(on_drive(&app), before, "nothing written while editing");

    press(&mut app, "g");
    assert!(app.grid_edit.is_none());
    save(&mut app);
    assert_eq!(on_drive(&app), nudged);
    assert!(last_message(&app).contains("beat grid"), "{}", last_message(&app));
    assert!(app.last_backup.is_some(), "u takes it back");
}

/// The zoomed waveform's ruler follows each change to the grid: it's drawn as it would be afresh,
/// not kept from before.
#[test]
fn the_zoomed_ruler_follows_the_grid() {
    let (_dir, root) = demo_drive();
    let mut app = playing_on_drive(&root, 0);
    app.now.as_mut().unwrap().analysis.detail = Some(wave(30_000));
    let zoom = |app: &mut App| {
        let mut terminal = Terminal::new(TestBackend::new(120, 40)).unwrap();
        terminal.draw(|f| draw(f, app)).unwrap();
        let (buf, r) = (terminal.backend().buffer().clone(), app.areas.zoom);
        assert!(r.height > 0, "the deck shows the zoomed waveform");
        (r.y..r.bottom()).map(|y| (r.x..r.right()).map(|x| buf[(x, y)].clone()).collect()).collect::<Vec<Vec<_>>>()
    };
    let before = zoom(&mut app);
    press(&mut app, "g");
    for key in ["x", ">", "}", "r"] {
        press(&mut app, key);
        let kept = zoom(&mut app);
        app.waves = Default::default();
        assert_eq!(kept, zoom(&mut app), "after {key}, as drawn afresh");
    }
    assert_eq!(zoom(&mut app), before, "r puts the ruler back too");
}

/// Bar 1 moves a beat either way, and `|` puts it at the playhead; `x` and `z` double and halve the
/// tempo, the track's BPM with it; `r` puts it all back, and `g` then saves nothing.
#[test]
fn bar_one_and_the_tempo_move_and_r_puts_them_back() {
    let (_dir, root) = demo_drive();
    let mut app = playing_on_drive(&root, 0);
    let before = on_deck(&app);
    let bpm = app.now.as_ref().unwrap().track.bpm;
    press(&mut app, "g");

    press(&mut app, "}");
    assert_eq!(on_deck(&app), anlz::downbeat_moved(&before, 1));
    press(&mut app, "{");
    assert_eq!(on_deck(&app), before);

    let at = before[5].time_ms + 40;
    app.pending_seek = Some(Duration::from_millis(u64::from(at)));
    press(&mut app, "|");
    let here = on_deck(&app);
    assert_eq!(here.iter().find(|b| b.time_ms == at).map(|b| b.beat_number), Some(1), "a downbeat at the playhead");

    press(&mut app, "x");
    let doubled = app.now.as_ref().unwrap().track.bpm;
    assert!((doubled - 2.0 * here[0].bpm).abs() < 0.01, "{doubled}");
    press(&mut app, "z");
    assert_eq!(app.now.as_ref().unwrap().track.bpm, here[0].bpm, "halved back");

    press(&mut app, "r");
    assert_eq!(on_deck(&app), before);
    assert_eq!(app.now.as_ref().unwrap().track.bpm, bpm);
    press(&mut app, "g");
    assert!(app.grid_edit.is_none() && app.job.is_none() && app.grid_saving.is_none());
    assert_eq!(last_message(&app), "the beat grid is as it was: nothing to save");
}

/// Esc saves the grid as `g` does, before it closes or leaves anything (player mode stays).
#[test]
fn esc_saves_the_grid() {
    let (_dir, root) = demo_drive();
    let mut app = playing_on_drive(&root, 0);
    let before = on_drive(&app);
    press(&mut app, "g");
    press(&mut app, "<");
    key(&mut app, KeyCode::Esc);
    assert!(app.grid_edit.is_none() && app.deck_layout, "esc saved the grid and stayed in player mode");
    save(&mut app);
    assert_eq!(on_drive(&app), anlz::shifted_grid(&before, -1));
}

/// A grid that can't be saved comes back off the deck, as it was.
#[test]
fn a_grid_that_cant_be_saved_comes_back() {
    // The test library's folder isn't a rekordbox export.
    let beats = grid(100, 120.0, 400);
    let (mut app, _dir) = playing(TrackAnalysis { beats: beats.clone(), ..Default::default() });
    app.deck_layout = true;
    press(&mut app, "g");
    press(&mut app, ">");
    assert_ne!(on_deck(&app), beats);
    press(&mut app, "g");
    save(&mut app);
    assert_eq!(on_deck(&app), beats, "taken back");
}

/// A track with no grid, or one an analyzer drew, has nothing to edit, and says so.
#[test]
fn no_grid_no_edit() {
    let (mut app, _dir) = playing(TrackAnalysis::default());
    app.deck_layout = true;
    press(&mut app, "g");
    assert!(app.grid_edit.is_none());
    assert!(last_message(&app).contains("no beat grid"), "{}", last_message(&app));
}

/// Cancelled while it plans, the save lets the grid go: the deck is put back, and `g` edits again.
#[test]
fn a_save_cancelled_while_it_plans_puts_the_grid_back() {
    let (_dir, root) = demo_drive();
    let mut app = playing_on_drive(&root, 0);
    let before = on_deck(&app);
    press(&mut app, "g>g");
    assert!(app.job.is_some() && app.grid_saving.is_some(), "planning the save");
    app.cancel_job();
    assert!(app.grid_saving.is_none());
    assert_eq!(on_deck(&app), before, "put back");
    press(&mut app, "g");
    assert!(app.grid_edit.is_some(), "{}", last_message(&app));
}

/// A grid whose track stopped playing is saved, but not while a dialog is up (its answer would be
/// lost under the plan's): once it closes.
#[test]
fn a_grid_left_behind_waits_for_an_open_dialog() {
    let (_dir, root) = demo_drive();
    let mut app = playing_on_drive(&root, 0);
    press(&mut app, "g>");
    app.modal = Some(Modal::Ask("stop it?".into(), Box::new(|_: &mut App| {})));
    app.now.as_mut().unwrap().track.file_path = "another track".into();
    app.grid_edit_left_behind();
    assert!(app.grid_edit.is_some() && app.job.is_none(), "held while the dialog is up");
    app.modal = None;
    app.grid_edit_left_behind();
    assert!(app.grid_edit.is_none() && app.grid_saving.is_some(), "saved once it's closed");
    save(&mut app);
}

/// Waiting to quit after a write, esc stays first, as everywhere, and the grid is still edited;
/// esc again saves it.
#[test]
fn esc_stays_before_it_saves_the_grid() {
    let (_dir, root) = demo_drive();
    let mut app = playing_on_drive(&root, 0);
    press(&mut app, "g<");
    app.quit_after_write = true;
    key(&mut app, KeyCode::Esc);
    assert!(!app.quit_after_write && app.grid_edit.is_some(), "{}", last_message(&app));
    key(&mut app, KeyCode::Esc);
    assert!(app.grid_edit.is_none());
    save(&mut app);
}

/// "nudge 10" in `:` moves the grid being edited 10 ms.
#[test]
fn the_palette_nudges_the_grid_ten_ms() {
    let (_dir, root) = demo_drive();
    let mut app = playing_on_drive(&root, 0);
    let before = on_deck(&app);
    press(&mut app, "g");
    app.open_palette_with("nudge the grid 10 ms later");
    key(&mut app, KeyCode::Enter);
    assert_eq!(on_deck(&app), anlz::shifted_grid(&before, 10), "{}", last_message(&app));
}

/// While the grid is edited in player mode, the footer hints its keys.
#[test]
fn the_footer_hints_the_grid_keys_while_editing() {
    let (_dir, root) = demo_drive();
    let mut app = playing_on_drive(&root, 0);
    let hinted = |app: &App| keymap::hints(app, 200).iter().any(|h| h.act == Act::GridNudge(1));
    assert!(!hinted(&app));
    press(&mut app, "g");
    assert!(hinted(&app));
}

/// `g` says why it can't edit: the analysis still being read, an analyzer's grid, a grid still
/// being saved, the drive unplugged.
#[test]
fn g_says_why_it_cant_edit() {
    let (_dir, root) = demo_drive();
    let mut app = playing_on_drive(&root, 0);
    let refused = |app: &mut App, said: &str| {
        press(app, "g");
        assert!(app.grid_edit.is_none(), "{said}");
        assert!(last_message(app).contains(said), "{}", last_message(app));
    };
    app.now.as_mut().unwrap().loading = true;
    refused(&mut app, "still being read");
    app.now.as_mut().unwrap().loading = false;
    app.now.as_mut().unwrap().filled.grid = true;
    refused(&mut app, "an analyzer's");
    app.now.as_mut().unwrap().filled.grid = false;
    press(&mut app, "g");
    app.grid_saving = app.grid_edit.take();
    refused(&mut app, "wait for the grid being saved");
    app.grid_saving = None;
    app.loaded.as_mut().unwrap().stale = true;
    refused(&mut app, "unplugged");
}

/// The grid's keys in the palette need `g` first, and a change the grid can't take (a tempo past
/// 655.35 BPM) is said and left out.
#[test]
fn a_change_needs_g_and_a_grid_that_can_take_it() {
    let beats = grid(100, 400.0, 64);
    let (mut app, _dir) = playing(TrackAnalysis { beats: beats.clone(), ..Default::default() });
    app.deck_layout = true;
    app.open_palette_with("nudge the grid 10 ms later");
    key(&mut app, KeyCode::Enter);
    assert_eq!(last_message(&app), "g starts editing the beat grid");
    press(&mut app, "gx");
    assert!(last_message(&app).starts_with("the grid can't go there"), "{}", last_message(&app));
    assert_eq!(on_deck(&app), beats);
}

/// Another track on the deck keeps its own grid: an edit or a failed save of the one left isn't
/// drawn on it.
#[test]
fn another_track_on_the_deck_keeps_its_grid() {
    let (_dir, root) = demo_drive();
    let mut app = playing_on_drive(&root, 0);
    let before = on_deck(&app);
    press(&mut app, "g");
    app.now.as_mut().unwrap().track.file_path = "another track".into();
    press(&mut app, ">");
    assert_eq!(on_deck(&app), before, "not drawn on another track");
    app.grid_saving = app.grid_edit.take();
    app.grid_save_failed(false);
    assert_eq!(last_message(&app), "the beat grid wasn't saved");
    assert_eq!(on_deck(&app), before, "nor put back on it");
}

/// `g` waits for a job that's running, and keeps the grid edited.
#[test]
fn g_waits_for_a_running_job() {
    let (_dir, root) = demo_drive();
    let mut app = playing_on_drive(&root, 0);
    press(&mut app, "g>");
    app.job = Some(job(false, false));
    press(&mut app, "g");
    assert_eq!(last_message(&app), "wait for planning to finish, then g saves the grid");
    assert!(app.grid_edit.is_some() && app.grid_saving.is_none());
}

/// A save refused as it starts (the drive unplugged), cancelled while it plans, or failed while it
/// writes puts the deck's grid back.
#[test]
fn a_save_that_isnt_made_puts_the_grid_back() {
    let (_dir, root) = demo_drive();
    let mut app = playing_on_drive(&root, 0);
    let before = on_deck(&app);

    press(&mut app, "g>");
    app.loaded.as_mut().unwrap().stale = true;
    press(&mut app, "g");
    assert!(app.job.is_none() && app.grid_saving.is_none());
    assert_eq!((on_deck(&app), last_message(&app)), (before.clone(), "the drive was unplugged"));
    app.loaded.as_mut().unwrap().stale = false;

    press(&mut app, "g>g");
    let id = app.job.as_ref().expect("planning").id;
    app.on_planned(id, root.clone(), Err(locallibrary::Error::Cancelled));
    assert_eq!((on_deck(&app), last_message(&app)), (before.clone(), "the beat grid wasn't saved"));

    press(&mut app, "g>g");
    app.job = Some(job(true, false));
    app.on_applied(99, root, Err(locallibrary::Error::Invalid("the drive is full".into())));
    assert_eq!(on_deck(&app), before);
    assert!(last_message(&app).contains("the drive is full"), "{}", last_message(&app));
}

/// A save planned to nothing (the drive having it already) is said, and not taken for saved.
#[test]
fn a_save_planned_to_nothing_is_said() {
    let (_dir, root) = demo_drive();
    let mut app = playing_on_drive(&root, 0);
    let before = on_deck(&app);
    press(&mut app, "g>g");
    let id = app.job.as_ref().expect("planning").id;
    let req = EditRequest { drive: root.display().to_string(), edits: Vec::new(), options: Default::default() };
    let nothing = api::edit_plan(&req, &locallibrary::Ctx::silent()).unwrap();
    assert!(nothing.noop);
    app.on_planned(id, root, Ok(Box::new(nothing)));
    assert!(last_message(&app).starts_with("the beat grid wasn't saved: "), "{}", last_message(&app));
    assert!(app.grid_saving.is_none());
    assert_eq!(on_deck(&app), before);
}
