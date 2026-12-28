use std::time::Duration;

use locallibrary::Device;
use locallibrary::analysis_edit;
use locallibrary::anlz::{self, Mood, Phrase, PhraseKind, SongStructure, TrackAnalysis};
use locallibrary::api::{self, EditRequest};
use ratatui::Terminal;
use ratatui::backend::TestBackend;
use ratatui::crossterm::event::KeyCode;

use super::super::app::testing::*;
use super::super::app::{App, NowPlaying, View};
use super::super::edits::{Applied, Modal};
use super::super::keymap::{self, Act};
use super::super::ui::draw;
use locallibrary::collection_write::CollectionWrite;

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
/// `g` on an analyzer's grid: not edited, but asked whether to write it to the track first,
/// which esc leaves.
fn offered_write(app: &mut App) {
    press(app, "g");
    let asked = matches!(&app.modal, Some(Modal::Ask(q, _)) if q.contains("an analyzer's, not the track's"));
    assert!(app.grid_edit.is_none() && asked, "{}", last_message(app));
    press(app, "\x1b");
    assert!(app.modal.is_none());
}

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
    assert!(app.last_undo_copy.is_some(), "u takes it back");
}

/// Bar 1 set where it moves the grid's last beat past the track's end (2:52 long, its last beat at
/// 2:52.056) drops that beat, so the grid drawn is the one saved, not refused once it's left.
#[test]
fn a_beat_moved_past_the_end_goes_and_the_grid_still_saves() {
    let (_dir, root) = demo_drive();
    let mut app = playing_on_drive(&root, 0);
    let before = on_drive(&app);
    press(&mut app, "g");
    app.pending_seek = Some(Duration::from_millis(173_000));
    press(&mut app, "|");
    let moved = anlz::bar_one_at(&before, 173_000);
    assert_eq!(moved.last().map(|b| b.time_ms), Some(173_000));
    assert_eq!(on_deck(&app), moved[..moved.len() - 1], "drawn without it");
    press(&mut app, "g");
    save(&mut app);
    assert!(last_message(&app).starts_with("saved "), "{}", last_message(&app));
    assert_eq!(on_drive(&app), on_deck(&app));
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

/// `g` says why it can't edit: the analysis still being read, a grid still being saved, the drive
/// unplugged; on an analyzer's grid it offers to write it to the track first.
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
    offered_write(&mut app);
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

/// How leaving an edited grid ends.
#[derive(Debug, Clone, Copy, PartialEq)]
enum End {
    Saved,
    /// The drive goes before it's left.
    Unplugged,
    /// Cancelled while it plans.
    Cancelled,
    /// Failed while it writes.
    Failed,
    /// Let go before it's planned, with nothing said yet.
    Dropped,
    /// Left while a job runs: it waits, and is saved once the job is done.
    Waits,
    /// Its track stops playing: saved once nothing else is going on.
    Behind,
    /// Planned to nothing (the drive having it already).
    Nothing,
}

/// Any run of the grid's keys (nudges of 1 and 10 ms, bar 1 moved or set at any playhead, the
/// tempo doubled or halved, `r`) is drawn on the deck at once, each change the grid can't take left
/// out, the track's BPM following the grid; nothing is written until it's left with `g` or esc. A
/// grid left as it was saves nothing; otherwise it's saved once as edited, or, when the drive goes,
/// the save is cancelled, let go or the write fails, the deck is put back as it was. Before `g`, a
/// change is refused, and so is `g` while the analysis loads or the grid is an analyzer's.
#[hegel::test(test_cases = 30)]
fn prop_grid_changes_are_drawn_at_once_and_saved_once_or_put_back(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let (_dir, root) = demo_drive();
    let mut app = playing_on_drive(&root, 0);
    let (before, bpm) = (on_deck(&app), app.now.as_ref().unwrap().track.bpm);
    let secs = app.now.as_ref().unwrap().track.duration_secs;
    // Phrased or not: phrases follow the grid while it's edited, and come back with it.
    let phrase = |kind, start_beat, end_beat| Phrase { kind, start_beat, end_beat, fill_beat: None };
    let phrases = vec![phrase(PhraseKind::Intro, 1, 33), phrase(PhraseKind::Up, 33, 65)];
    let structure = tc.draw(gs::booleans()).then_some(SongStructure { mood: Mood::High, phrases });
    app.now.as_mut().unwrap().analysis.structure = structure.clone();
    let phrased = |app: &App| app.now.as_ref().unwrap().analysis.structure.clone();
    // `g` refused, said why, and nothing changed: then the same playing track as before.
    let refused = |app: &mut App, said: &str| {
        press(app, "g");
        assert!(app.grid_edit.is_none() && last_message(app).contains(said), "{}", last_message(app));
    };
    match tc.draw(gs::integers::<u8>().max_value(7)) {
        0 => {
            super::change(&mut app, super::Change::Nudge(1));
            assert_eq!(last_message(&app), "g starts editing the beat grid");
        }
        1 => {
            app.now.as_mut().unwrap().loading = true;
            refused(&mut app, "still being read");
            app.now.as_mut().unwrap().loading = false;
        }
        2 => {
            app.now.as_mut().unwrap().filled.grid = true;
            offered_write(&mut app);
            app.now.as_mut().unwrap().filled.grid = false;
        }
        3 => {
            let now = app.now.take();
            refused(&mut app, "play a track");
            app.now = now;
        }
        4 => {
            app.now.as_mut().unwrap().analysis.beats.clear();
            refused(&mut app, "no beat grid");
            app.now.as_mut().unwrap().analysis.beats = before.clone();
        }
        5 => {
            press(&mut app, "g");
            app.grid_saving = app.grid_edit.take();
            refused(&mut app, "wait for the grid being saved");
            app.grid_saving = None;
        }
        6 => {
            app.loaded.as_mut().unwrap().stale = true;
            refused(&mut app, "unplugged");
            app.loaded.as_mut().unwrap().stale = false;
        }
        _ => {}
    }
    assert!(app.grid_edit.is_none() && on_deck(&app) == before);
    press(&mut app, "g");
    assert!(app.grid_edit.is_some(), "{}", last_message(&app));
    let mut want = before.clone();
    // Doubled a few times over, the tempo passes what a grid can hold.
    let mut steps = if tc.draw(gs::weighted_booleans(0.3)) { vec![7; 4] } else { Vec::new() };
    steps.extend(tc.draw(gs::vecs(gs::integers::<u8>().max_value(9)).max_size(8)));
    for step in steps {
        let new = match step {
            0 => {
                press(&mut app, ">");
                anlz::shifted_grid(&want, 1)
            }
            1 => {
                press(&mut app, "<");
                anlz::shifted_grid(&want, -1)
            }
            // As "nudge 10" in the palette makes them.
            2 | 3 => {
                let ms = if step == 2 { 10 } else { -10 };
                super::change(&mut app, super::Change::Nudge(ms));
                anlz::shifted_grid(&want, ms)
            }
            4 => {
                press(&mut app, "}");
                anlz::downbeat_moved(&want, 1)
            }
            5 => {
                press(&mut app, "{");
                anlz::downbeat_moved(&want, -1)
            }
            6 => {
                let at = tc.draw(gs::integers::<u32>().max_value(200_000));
                app.pending_seek = Some(Duration::from_millis(u64::from(at)));
                press(&mut app, "|");
                anlz::bar_one_at(&want, at)
            }
            7 => {
                press(&mut app, "x");
                anlz::doubled_grid(&want)
            }
            8 => {
                press(&mut app, "z");
                anlz::halved_grid(&want)
            }
            _ => {
                press(&mut app, "r");
                before.clone()
            }
        };
        let new: Vec<_> = new.into_iter().filter(|b| !analysis_edit::past_end(secs, b.time_ms)).collect();
        match anlz::checked_grid(&new) {
            Ok(new) => want = new,
            Err(_) => assert!(last_message(&app).starts_with("the grid can't go there"), "{}", last_message(&app)),
        }
        assert_eq!(on_deck(&app), want, "drawn at once after step {step}");
        let moved = match want == before {
            true => structure.clone(),
            false => structure.as_ref().and_then(|s| analysis_edit::phrases_moved(s, &before, &want)),
        };
        assert_eq!(phrased(&app), moved);
        let tempo = if want == before { bpm } else { super::tempo(&want).unwrap_or(bpm) };
        assert_eq!(app.now.as_ref().unwrap().track.bpm, tempo);
    }
    assert_eq!(on_drive(&app), before, "nothing written while editing");

    let ends =
        [End::Saved, End::Unplugged, End::Cancelled, End::Failed, End::Dropped, End::Waits, End::Behind, End::Nothing];
    let end = tc.draw(gs::sampled_from(ends.to_vec()));
    if end == End::Behind && want != before {
        app.now.as_mut().unwrap().track.file_path = "another track".into();
        app.grid_edit_left_behind();
        assert!(app.grid_edit.is_none() && app.grid_saving.is_some(), "saved once it's left behind");
        save(&mut app);
        return;
    }
    if end == End::Unplugged {
        app.loaded.as_mut().unwrap().stale = true;
    }
    let esc = tc.draw(gs::booleans());
    let leave = |app: &mut App| match esc {
        true => key(app, KeyCode::Esc),
        false => press(app, "g"),
    };
    if end == End::Waits && want != before {
        app.job = Some(job(false, false));
        leave(&mut app);
        assert_eq!(last_message(&app), "wait for planning to finish, then g saves the grid");
        assert!(app.grid_edit.is_some() && app.grid_saving.is_none());
        app.job = None;
    }
    leave(&mut app);
    assert!(app.grid_edit.is_none(), "{}", last_message(&app));
    if want == before {
        assert_eq!(last_message(&app), "the beat grid is as it was: nothing to save");
        assert!(app.job.is_none() && app.grid_saving.is_none());
        return;
    }
    match end {
        End::Saved | End::Waits | End::Behind => {
            save(&mut app);
            assert_eq!(on_drive(&app), want);
            assert!(last_message(&app).starts_with("saved "), "{}", last_message(&app));
            assert!(app.last_undo_copy.is_some(), "u takes it back");
            return;
        }
        End::Unplugged => {
            assert!(app.job.is_none() && app.grid_saving.is_none());
            assert_eq!(last_message(&app), "the drive was unplugged");
        }
        End::Cancelled => {
            assert!(app.job.is_some() && app.grid_saving.is_some(), "planning the save");
            app.cancel_job();
            assert!(app.grid_saving.is_none());
        }
        End::Failed => {
            app.job = Some(job(true, false));
            app.on_applied(99, root, Err(locallibrary::Error::Invalid("the drive is full".into())));
            assert!(last_message(&app).contains("the drive is full"), "{}", last_message(&app));
        }
        End::Nothing => {
            let id = app.job.as_ref().expect("planning").id;
            let req = EditRequest { drive: root.display().to_string(), edits: Vec::new(), options: Default::default() };
            let nothing = api::edit_plan(&req, &locallibrary::Ctx::silent()).unwrap();
            app.on_planned(id, root, Ok(Box::new(nothing)));
            assert!(last_message(&app).starts_with("the beat grid wasn't saved: "), "{}", last_message(&app));
        }
        End::Dropped => {
            app.job = None;
            app.grid_save_failed(false);
            assert_eq!(last_message(&app), "the beat grid wasn't saved");
        }
    }
    assert_eq!(on_deck(&app), before, "put back");
    assert_eq!(app.now.as_ref().unwrap().track.bpm, bpm);
    assert_eq!(phrased(&app), structure);
}

/// `g` on an analyzer's grid: on a drive, yes plans writing it to the track (here it has its own,
/// so nothing changes, saying why); on rekordbox's collection it says it can't be written yet.
#[test]
fn g_offers_to_write_an_analyzers_grid() {
    let (_dir, root) = demo_drive();
    let mut app = playing_on_drive(&root, 0);
    app.now.as_mut().unwrap().filled.grid = true;
    press(&mut app, "g");
    assert!(matches!(app.modal, Some(Modal::Ask(..))));
    press(&mut app, "y");
    assert_eq!(app.job.as_ref().map(|j| j.label.as_str()), Some("Planning"));
    wait(&mut app, |a| a.job.is_none());
    assert!(app.grid_edit.is_none() && app.modal.is_none(), "{}", last_message(&app));
    let db = root.join("rekordbox/master.db");
    std::fs::create_dir_all(db.parent().unwrap()).unwrap();
    std::fs::write(&db, loclib_rekordbox_db::test_util::writable().plain()).unwrap();
    app.collection_db = Some(db);
    app.now.as_mut().unwrap().root = super::super::app::collection_root();
    press(&mut app, "g");
    assert!(app.modal.is_none() && app.grid_edit.is_none());
    assert!(last_message(&app).contains("can't be written to the collection yet"), "{}", last_message(&app));
}

/// A grid edited on rekordbox's collection is planned as a write of its analysis, and what the
/// write came to is said: saved (with what it warned of), or, when nothing was written (the track
/// analysed again since, say), why, the deck put back as it was.
#[hegel::test(test_cases = 10)]
fn prop_a_grid_saved_on_the_collection_is_said_or_put_back(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let (_dir, root) = demo_drive();
    let mut app = playing_on_drive(&root, 0);
    let db = root.join("rekordbox/master.db");
    std::fs::create_dir_all(db.parent().unwrap()).unwrap();
    std::fs::write(&db, loclib_rekordbox_db::test_util::writable().plain()).unwrap();
    app.collection_db = Some(db);
    app.now.as_mut().unwrap().root = super::super::app::collection_root();
    let (before, name) = (on_deck(&app), app.now.as_ref().unwrap().track.display_name());
    press(&mut app, "g>g");
    assert!(app.job.is_some() && app.grid_saving.is_some(), "planning the write: {}", last_message(&app));

    let written = tc.draw(gs::integers::<usize>().max_value(1));
    let warning = tc.draw(gs::optional(gs::sampled_from(vec![
        "rekordbox analysed it again since, so it's left as it is".to_string(),
        "1 cue(s) sat on beats of its old grid".to_string(),
    ])));
    let w =
        CollectionWrite { written, tracks: written, warnings: warning.iter().cloned().collect(), ..Default::default() };
    app.job = Some(job(true, false));
    let report = serde_json::to_value(&w).unwrap();
    app.on_applied(
        99,
        super::super::app::collection_root(),
        Ok(Box::new(Applied { operation: "collection.analysis".into(), report, job: None })),
    );
    assert!(app.grid_saving.is_none());
    let said = last_message(&app).to_string();
    match written {
        0 => {
            let why = warning.as_deref().unwrap_or("nothing was written");
            assert_eq!(said, format!("{name}'s beat grid wasn't saved: {why}"));
            assert_eq!(on_deck(&app), before, "put back");
        }
        _ => {
            assert!(said.starts_with(&format!("saved {name}'s beat grid")), "{said}");
            let tail = warning.as_ref().map(|w| format!(" · {w}"));
            assert_eq!(tail.as_ref().is_some_and(|t| said.ends_with(t.as_str())), tail.is_some(), "{said}");
            assert_eq!(on_deck(&app), anlz::shifted_grid(&before, 1), "kept");
        }
    }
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
