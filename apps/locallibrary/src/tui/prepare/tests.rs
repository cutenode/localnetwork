use std::path::{Path, PathBuf};

use chrono::{TimeZone, Utc};
use hegel::generators as gs;
use locallibrary::api::{FleetExport, FleetStatus};
use locallibrary::compare::Relation;
use ratatui::crossterm::event::KeyCode;
use uuid::Uuid;

use super::super::app::testing::*;
use super::super::app::{Msg, View};
use super::super::drives::{Checked, DriveKey};
use super::super::edits::{Action, Modal};
use super::super::ui::screen;
use super::*;

/// The lines of `s` that are a step's row: its label where the list starts it (after the frame,
/// the selection's mark and the groups' column), and the line after it.
fn row<'a>(s: &'a str, label: &str) -> (&'a str, &'a str) {
    let lines: Vec<&str> = s.lines().collect();
    let at = |l: &str| l.chars().skip(2 + GROUP).collect::<String>().starts_with(&format!("{label} "));
    let i = lines.iter().position(|l| at(l)).unwrap_or_else(|| panic!("no {label} row:\n{s}"));
    (lines[i], lines.get(i + 1).copied().unwrap_or_default())
}

/// Tonight's steps in the order they're run, then Fix's, each group named once on its first row;
/// the jobs that moved to the palette aren't rows, and the footer says where they are.
#[test]
fn the_steps_are_listed_in_checklist_order() {
    let (mut app, _dir) = blank(View::Prepare);
    let s = screen(&mut app, 160, 45);
    assert!(s.contains("▸ Prepare") && s.contains("no drive open"), "{s}");
    let at = |label: &str| s.find(row(&s, label).0).unwrap();
    let order: Vec<usize> = STEPS.iter().map(|step| at(step.label)).collect();
    assert!(order.is_sorted(), "{s}");
    assert_eq!(
        STEPS.iter().map(|s| s.label).collect::<Vec<_>>(),
        [
            "drives",
            "players",
            "save",
            "sync",
            "pack",
            "check",
            "eject",
            "bring back a playlist",
            "replay edits rekordbox overwrote",
            "fill the smart playlists",
            "undo the last change"
        ]
    );
    assert!(row(&s, "drives").0.contains("Tonight:") && row(&s, "bring back a playlist").0.contains("Fix:"), "{s}");
    assert_eq!((s.matches("Tonight").count(), s.matches(" Fix: ").count()), (1, 1), "{s}");
    for gone in [Act::SmartList, Act::SmartNew, Act::ExportList, Act::Refresh, Act::Check] {
        assert!(!super::holds(gone), "{gone:?}");
        assert!(!s.contains(keymap::about(gone)), "{gone:?}: {s}");
    }
    assert!(s.contains(" more in : "), "{s}");
    let footer = s.lines().last().unwrap();
    for hint in ["enter run", "e actions", "u undo", "& jobs", ": commands", "? help"] {
        assert!(footer.contains(hint), "{hint}: {footer}");
    }
}

/// A row that can't run says why, dimmed, before what it does, until a drive is open.
#[test]
fn a_step_that_cant_run_says_why() {
    let (mut app, _dir) = blank(View::Prepare);
    let s = screen(&mut app, 160, 45);
    assert!(row(&s, "players").0.contains("open a drive first · the player models"), "{s}");
    assert!(row(&s, "save").0.contains("open a drive first · save"), "{s}");
    let (mut app, _dir) = app_with(library());
    press(&mut app, "2");
    let s = screen(&mut app, 160, 45);
    let drives = row(&s, "drives").0;
    assert!(drives.contains("which drives go tonight") && !drives.contains("first"), "{s}");
    assert!(row(&s, "save").0.contains(&clip(keymap::about(Act::Pull), 40)[..20]), "{s}");
    assert!(!row(&s, "save").0.contains("open a drive first"), "{s}");
}

/// Two drives of one library, as the vault has them.
fn two_drives(app: &mut App) -> PathBuf {
    let root = app.loaded.as_ref().unwrap().root().to_path_buf();
    let sd = root.join("SD");
    std::fs::create_dir_all(&sd).unwrap();
    let home = Uuid::from_u128(7);
    let info = |r: &Path, name: &str| locallibrary::DeviceInfo {
        name: Some(name.into()),
        export_id: Some(home),
        has_export: true,
        ..locallibrary::Device::open(r).unwrap().info()
    };
    app.drives = vec![info(&root, "DEMO"), info(&sd, "SD")];
    app.export_names = [(home, "Home".to_string())].into_iter().collect();
    let mut demo = fleet(app.drives[0].clone(), Some("Home"));
    demo.status.relation = Some(Relation::Identical);
    app.status = Some(Ok(vec![demo, fleet(app.drives[1].clone(), Some("Home"))]));
    app.fleet_exports = vec![FleetExport {
        id: home,
        name: "Home".into(),
        head: None,
        mounted: vec![root.clone(), sd],
        offline: Vec::new(),
        identical: Some(true),
        unsaved: false,
    }];
    app.prepare_states.forget();
    root
}

/// The screen at 160x45 with Prepare's states worked out again: these tests set what they're made
/// from directly, past the updates that say it changed.
fn fresh(app: &mut App) -> String {
    app.prepare_states.forget();
    screen(app, 160, 45)
}

/// Each step says where it stands from what the player has read: the drives it acts on, how the
/// drive stands against the vault, whether its library's drives match, and the last check, which
/// Eject waits on. Before the drives' status is read, the steps that need it say so.
#[test]
fn the_state_column_says_where_each_step_stands() {
    let (mut app, _dir) = app_with(library());
    press(&mut app, "2");
    let root = app.loaded.as_ref().unwrap().root().to_path_buf();
    app.status_loading = true;
    let s = fresh(&mut app);
    for step in ["save", "sync"] {
        assert!(row(&s, step).0.contains("reading…"), "{step}: {s}");
    }
    assert!(row(&s, "check").0.contains("not yet") && row(&s, "eject").0.contains("check it first"), "{s}");
    assert!(row(&s, "pack").0.contains("optional"), "{s}");

    two_drives(&mut app);
    let s = fresh(&mut app);
    assert!(row(&s, "drives").0.contains("DEMO, SD"), "{s}");
    assert!(row(&s, "save").0.contains(&format!("up to date {}", icons::CHECK.get())), "{s}");
    assert!(row(&s, "sync").0.contains(&format!("identical {}", icons::CHECK.get())), "{s}");
    assert!(!row(&s, "undo the last change").0.contains("on DEMO"), "nothing changed yet: {s}");

    let at = Utc.with_ymd_and_hms(2026, 12, 9, 20, 12, 0).unwrap();
    let both = vec![root.clone(), root.join("SD")];
    app.checked = Some(Checked { drives: both.clone(), problems: 1, warnings: 2, players: true, changed: false, at });
    app.last_undo_copy = Some(DriveKey { root: root.clone(), id: None });
    let s = fresh(&mut app);
    let check = row(&s, "check").0;
    assert!(check.contains("1 problem ") && check.contains("2 warnings"), "{s}");
    assert!(row(&s, "eject").0.contains("the check found problems"), "{s}");
    assert!(row(&s, "undo the last change").0.contains("on DEMO"), "{s}");
    // Eject takes the library's drives plugged in, so a check of the open one alone doesn't do.
    app.checked =
        Some(Checked { drives: vec![root.clone()], problems: 0, warnings: 0, players: true, changed: false, at });
    assert!(row(&fresh(&mut app), "eject").0.contains("check it first"));
    // Without player models the check only warns: no problems, but not ready.
    app.checked = Some(Checked { drives: both.clone(), problems: 0, warnings: 1, players: false, changed: false, at });
    let s = fresh(&mut app);
    assert!(row(&s, "check").0.contains("no problems · players not set"), "{s}");
    assert!(row(&s, "eject").0.contains("set the players first"), "{s}");
    app.checked = Some(Checked { drives: both, problems: 0, warnings: 0, players: true, changed: false, at });
    let s = fresh(&mut app);
    assert!(row(&s, "check").0.contains(&format!("passed {} · at ", icons::CHECK.get())), "{s}");
    let eject = row(&s, "eject").0;
    assert!(eject.contains(" ready ") && !eject.contains("check"), "{s}");

    // They differ; then the vault hasn't compared them.
    app.fleet_exports[0].identical = Some(false);
    assert!(row(&fresh(&mut app), "sync").0.contains(&format!("not identical {}", icons::WARNING.get())));
    app.fleet_exports[0].identical = None;
    let sync = row(&fresh(&mut app), "sync").0.to_string();
    assert!(!sync.contains("identical") && !sync.contains("only DEMO"), "{sync}");

    // One of the library's drives plugged in: nothing to sync.
    app.status = Some(Ok(vec![fleet(app.drives[0].clone(), Some("Home"))]));
    assert!(row(&fresh(&mut app), "sync").0.contains("only DEMO plugged in"));
}

/// A frame draws the states as they were until what they're made from says it changed: a new
/// status read does, and so does the drive opened.
#[test]
fn the_states_are_worked_out_when_what_they_say_changes() {
    let (mut app, _dir) = app_with(library());
    press(&mut app, "2");
    two_drives(&mut app);
    let synced = format!("identical {}", icons::CHECK.get());
    assert!(row(&fresh(&mut app), "sync").0.contains(&synced));
    // Changed behind the player's back: the frame keeps what it worked out.
    app.fleet_exports[0].identical = Some(false);
    assert!(row(&screen(&mut app, 160, 45), "sync").0.contains(&synced));
    // A status read says so.
    let mounted = match app.status.take() {
        Some(Ok(m)) => m,
        _ => unreachable!(),
    };
    let exports = app.fleet_exports.clone();
    app.handle_msg(Msg::Status(Ok(FleetStatus { mounted, exports, ..Default::default() })));
    let s = screen(&mut app, 160, 45);
    assert!(row(&s, "sync").0.contains(&format!("not identical {}", icons::WARNING.get())), "{s}");
    // Another drive open: worked out for it.
    app.loaded = None;
    assert!(!row(&screen(&mut app, 160, 45), "sync").0.contains("identical"));
}

/// From 100 columns what a step does is beside it, cut to fit; below that it's under it, all of it.
#[test]
fn what_a_step_does_wraps_under_100_columns() {
    let (mut app, _dir) = app_with(library());
    press(&mut app, "2");
    two_drives(&mut app);
    let about = keymap::about(Act::Pull);
    let end = &about[about.len() - 12..];
    let s = screen(&mut app, 100, 60);
    let (save, under) = row(&s, "save");
    assert!(save.contains(&about[..12]) && !s.contains(end) && !under.contains(&about[..12]), "{s}");
    let s = screen(&mut app, 99, 60);
    let (save, under) = row(&s, "save");
    assert!(save.contains("up to date") && !save.contains(&about[..12]), "{s}");
    assert!(under.trim_start_matches(['│', '┃']).trim_start().starts_with(&about[..12]), "{s}");
    let words = |s: &str| s.split_whitespace().filter(|w| !w.contains(['│', '┃'])).collect::<Vec<_>>().join(" ");
    assert!(words(&s).contains(&words(about)), "all of it: {s}");
}

/// What a step does is cut again when its room changes (the width, the state column), as a first
/// draw cuts it.
#[test]
fn a_cut_follows_the_room() {
    let (mut app, _dir) = app_with(library());
    press(&mut app, "2");
    let first_draw = |app: &mut App, width: u16| {
        let kept = screen(app, width, 45);
        app.prepare_states.clipped.clear();
        assert_eq!(kept, screen(app, width, 45), "{width}");
        kept
    };
    let cut = |s: &str| row(s, "drives").0.trim_end_matches(['│', ' ']).to_string();
    let narrow = cut(&first_draw(&mut app, 120));
    assert!(narrow.ends_with('…'), "{narrow}");
    assert_ne!(cut(&first_draw(&mut app, 130)), narrow);
    first_draw(&mut app, 120);
    two_drives(&mut app);
    first_draw(&mut app, 120);
}

/// A write to a drive after its check (here a rating, made at once) means what the check found may
/// no longer hold: Check says so and Eject asks for another check.
#[test]
fn a_write_after_the_check_asks_for_another() {
    let (_dir, root) = demo_drive();
    let mut app = app_on(&root);
    press(&mut app, "2");
    let at = Utc.with_ymd_and_hms(2026, 12, 9, 20, 12, 0).unwrap();
    app.checked =
        Some(Checked { drives: vec![root.clone()], problems: 0, warnings: 0, players: true, changed: false, at });
    let s = fresh(&mut app);
    assert!(row(&s, "eject").0.contains(" ready "), "{s}");
    app.track_state.select(Some(0));
    app.perform(Act::Edit(Action::Rate(3)), None);
    let said = written(&mut app);
    let s = screen(&mut app, 160, 45);
    assert!(row(&s, "check").0.contains("changed since the check"), "{said}\n{s}");
    assert!(row(&s, "eject").0.contains("check it first"), "{s}");
}

/// A step's key is looked up once, and again when the keys change.
#[test]
fn a_steps_key_follows_the_keys() {
    let (mut app, _dir) = blank(View::Prepare);
    let undo = |s: &str| row(s, "undo the last change").0.to_string();
    assert!(undo(&screen(&mut app, 160, 45)).contains(" u "));
    let mut binds = locallibrary::keybinds::Keybinds::default();
    binds.keys.insert("drive.undo".into(), vec!["f7".into()]);
    app.set_keybinds(binds);
    let s = undo(&screen(&mut app, 160, 45));
    assert!(s.contains(" f7 ") && !s.contains(" u "), "{s}");
}

/// Tab goes to the next group's first step and round again, shift-tab back.
#[test]
fn tab_moves_between_the_groups() {
    let (mut app, _dir) = blank(View::Prepare);
    let fix = STEPS.iter().position(|s| s.group == Group::Fix).unwrap();
    press(&mut app, "jj");
    key(&mut app, KeyCode::Tab);
    assert_eq!(app.prepare.selected(), Some(fix));
    key(&mut app, KeyCode::Tab);
    assert_eq!(app.prepare.selected(), Some(0));
    key(&mut app, KeyCode::BackTab);
    assert_eq!(app.prepare.selected(), Some(fix));
}

/// Eject in Prepare takes every drive the Check step checked, the library's drives plugged in, not
/// only the one open (that one last). The test's drives are folders, so the plan stops at the
/// first with nothing to eject, and says which.
#[test]
fn prepares_eject_takes_every_drive_it_checked() {
    let (mut app, _dir) = app_with(library());
    press(&mut app, "2");
    two_drives(&mut app);
    let eject = STEPS.iter().position(|s| s.act == Some(Act::Eject)).unwrap();
    app.prepare.select(Some(eject));
    press(&mut app, "\n");
    wait(&mut app, |a| a.job.is_none());
    assert!(last_message(&app).starts_with("SD isn't the root of a volume"), "{}", last_message(&app));
}

/// Enter runs the step selected, as the palette would, and says why when it can't. The list stops
/// at its ends.
#[test]
fn enter_runs_the_step_selected() {
    let (mut app, _dir) = blank(View::Prepare);
    press(&mut app, "\n");
    assert_eq!(last_message(&app), "no drive: plug one in, or open one in the library");
    app.toast = None;
    // Players opens the player models picker, which needs a drive.
    press(&mut app, "j\n");
    assert_eq!(last_message(&app), "no drive: plug one in, or open one in the library");
    app.toast = None;
    press(&mut app, "jj\n");
    assert_eq!(last_message(&app), "no drive: plug one in, or open one in the library");
    key(&mut app, KeyCode::End);
    assert_eq!(app.prepare.selected(), Some(STEPS.len() - 1));
    press(&mut app, "j");
    assert_eq!(app.prepare.selected(), Some(STEPS.len() - 1));
    key(&mut app, KeyCode::Home);
    assert_eq!(app.prepare.selected(), Some(0));
    app.prepare.select(None);
    app.toast = None;
    run(&mut app);
    assert!(app.toast.is_none(), "nothing selected, nothing run");
}

/// A click on any line of a step selects it, a second runs it, and under the last is nothing.
#[test]
fn a_step_is_clicked() {
    let (mut app, _dir) = blank(View::Prepare);
    let s = screen(&mut app, 80, 60);
    let r = app.areas.prepare;
    let (sync, under) = row(&s, "sync");
    let y = |line: &str| s.lines().position(|l| l == line).unwrap() as u16;
    mouse(&mut app, LEFT, (r.x + 4, y(under)));
    let sync_at = STEPS.iter().position(|s| s.label == "sync");
    assert_eq!(app.prepare.selected(), sync_at, "{s}");
    assert!(app.toast.is_none());
    quick_again(&mut app);
    mouse(&mut app, LEFT, (r.x + 4, y(sync)));
    assert!(app.toast.is_some(), "run");
    mouse(&mut app, LEFT, (r.x + 4, r.bottom() - 2));
    assert_eq!(app.prepare.selected(), sync_at, "under the last, nothing");
}

/// After every frame the terminal's cursor, still hidden, is at the start of the step selected,
/// as the list scrolls: a screen reader reads the line the cursor is on. A dialog over the view
/// keeps it off the rows.
#[test]
fn the_cursor_is_on_the_step_selected() {
    for (w, h) in [(80, 24), (160, 45)] {
        let (mut app, _dir) = blank(View::Prepare);
        let mut terminal = ratatui::Terminal::new(ratatui::backend::TestBackend::new(w, h)).unwrap();
        // Where the status row's last change left it.
        terminal.set_cursor_position((w - 1, h - 2)).unwrap();
        for (i, step) in STEPS.iter().enumerate() {
            if i > 0 {
                press(&mut app, "j");
            }
            super::super::draw_frame(&mut terminal, &mut app).unwrap();
            let (backend, r) = (terminal.backend(), app.areas.prepare);
            let at = backend.cursor_position();
            let line: String = (at.x..w).map(|x| backend.buffer()[(x, at.y)].symbol()).collect();
            assert!(!backend.cursor_visible(), "{w}x{h}");
            assert!(
                (at.x, r.contains(at)) == (r.x + 1, true),
                "{w}x{h} {}: off the list, {at:?} in {r:?}\n{backend}",
                step.label
            );
            assert!(
                line.starts_with(icons::SELECTED.get()),
                "{w}x{h} {}: not on the selected row, {line}\n{backend}",
                step.label
            );
            let label: String = line.chars().skip(1 + GROUP).collect();
            assert!(label.starts_with(step.label), "{w}x{h} {}: not on its step, {line}\n{backend}", step.label);
        }
        press(&mut app, "?");
        super::super::draw_frame(&mut terminal, &mut app).unwrap();
        assert_eq!(app.areas.focus, None, "{w}x{h}: under help");
    }
}

/// Each step selected, down the list and back up where it scrolls, moves the terminal's cursor
/// and leaves text on the line it left: VoiceOver in Terminal reads a line when the cursor moves to
/// it, and says nothing when it stays, or reads out what was wiped from under it (the last page).
#[test]
fn each_step_selected_moves_the_cursor() {
    for h in 20..=30 {
        let (mut app, _dir) = blank(View::Prepare);
        let mut terminal = ratatui::Terminal::new(ratatui::backend::TestBackend::new(80, h)).unwrap();
        super::super::draw_frame(&mut terminal, &mut app).unwrap();
        let mut at = terminal.backend().cursor_position();
        let mut scrolled = false;
        let down = std::iter::repeat_n("j", STEPS.len() - 1);
        for key in down.chain(std::iter::repeat_n("k", STEPS.len() - 1)) {
            let (from, offset) = (app.prepare.selected(), app.prepare.offset());
            press(&mut app, key);
            super::super::draw_frame(&mut terminal, &mut app).unwrap();
            scrolled |= app.prepare.offset() != offset;
            let (backend, r) = (terminal.backend(), app.areas.prepare);
            let to = app.prepare.selected();
            let now = backend.cursor_position();
            assert_ne!(now, at, "80x{h} {key} from {from:?} to {to:?}: the cursor stayed\n{backend}");
            let left: String = (r.x + 1..r.right() - 1).map(|x| backend.buffer()[(x, at.y)].symbol()).collect();
            assert!(
                !left.trim().is_empty(),
                "80x{h} {key} from {from:?} to {to:?}: emptied the line it left\n{backend}"
            );
            at = now;
        }
        assert!(scrolled, "80x{h}: the list never scrolled");
    }
}

/// Every line of every step, at any width and scrolled anywhere, is that step's to a click.
#[hegel::test(test_cases = 60)]
fn prop_each_line_belongs_to_its_step(tc: hegel::TestCase) {
    let (mut app, _dir) = blank(View::Prepare);
    let width = tc.draw(gs::integers::<u16>().min_value(60).max_value(200));
    let selected = tc.draw(gs::integers::<usize>().max_value(STEPS.len() - 1));
    app.prepare.select(Some(selected));
    screen(&mut app, width, 20);
    let offset = app.prepare.offset();
    let heights: Vec<usize> =
        rows(&app, &app.prepare_states.spans, &mut Vec::new(), &keys(), width).iter().map(Text::height).collect();
    assert_eq!(heights.len(), STEPS.len());
    assert!(heights.iter().all(|&h| h == 1) == (width >= WIDE), "{width}: {heights:?}");
    let mut line = 0;
    for (i, h) in heights.iter().enumerate().skip(offset) {
        for _ in 0..*h {
            assert_eq!(row_at(&app, line), Some(i), "{width}, line {line}");
            line += 1;
        }
    }
    assert_eq!(row_at(&app, line), None);
}

/// One letter per step in every menu that offers the steps, the label's first where it's free.
/// The Drives view's menu offers Prepare's jobs in its order by those letters, so the two can't
/// drift apart.
#[test]
fn the_drives_menu_and_prepare_share_the_steps_and_letters() {
    let mut taken = Vec::new();
    for step in STEPS.iter() {
        let first = step.label.chars().next().unwrap();
        assert!(!taken.contains(&step.letter), "{} takes {} twice", step.label, step.letter);
        assert!(step.letter == first || taken.contains(&first), "{}: {} is free", step.label, first);
        taken.push(step.letter);
    }
    let steps: Vec<(String, String)> =
        STEPS.iter().filter_map(|s| s.act.map(|a| (keymap::name(a).to_string(), s.letter.to_string()))).collect();
    let menu = |app: &App| match &app.modal {
        Some(Modal::Pick(p)) => p.items.iter().map(|i| (i.label.clone(), i.detail.clone())).collect::<Vec<_>>(),
        _ => panic!("no menu: {}", last_message(app)),
    };

    let (mut app, _dir) = app_with(library());
    press(&mut app, "2e");
    assert_eq!(menu(&app)[1..], steps[..], "Prepare's");
    // `e` there is eject's letter, not a second `e` closing the menu.
    press(&mut app, "e");
    assert!(app.job.is_some() && !matches!(app.modal, Some(Modal::Pick(_))), "eject: {}", last_message(&app));
    let (mut app, dir) = blank(View::Drives);
    let root = dir.path().join("DNA");
    std::fs::create_dir_all(&root).unwrap();
    let info = locallibrary::Device::open(&root).unwrap().info();
    app.drives = vec![locallibrary::DeviceInfo { has_export: true, ..info }];
    app.drive_state.select(Some(0));
    app.last_undo_copy = Some(app.drive_at(app.drives[0].root.clone()));
    app.drive_menu();
    assert_eq!(menu(&app)[..steps.len()], steps[..], "the Drives view's");
    // A letter runs its step there too.
    press(&mut app, "c");
    assert!(app.modal.is_none() && app.job.is_some(), "check: {}", last_message(&app));
}

/// Everything a row can say, in each state the tests here set up: what its step does, why it
/// can't run and where it stands. None of it is a flag, a command or a word the player doesn't use.
#[test]
fn a_rows_words_are_the_players_own() {
    let said = |app: &mut App| -> Vec<String> {
        let root = app.loaded.as_ref().map(|l| l.root().to_path_buf());
        let row = |s: &Step| {
            let state = root.as_deref().map(|r| (s.state)(app, r)).unwrap_or_default();
            [
                s.act.map_or(s.about, keymap::about).to_string(),
                s.act.and_then(|a| app.unavailable(a)).unwrap_or_default(),
                state.iter().map(|span| span.content.as_ref()).collect(),
            ]
        };
        STEPS.iter().flat_map(row).collect()
    };
    let (mut app, _dir) = blank(View::Prepare);
    let mut all = said(&mut app);
    let (mut app, _dir) = app_with(library());
    press(&mut app, "2");
    all.extend(said(&mut app));
    app.status_loading = true;
    all.extend(said(&mut app));
    let root = two_drives(&mut app);
    all.extend(said(&mut app));
    let at = Utc.with_ymd_and_hms(2026, 12, 9, 20, 12, 0).unwrap();
    let drives = vec![root.clone(), root.join("SD")];
    for (problems, players, changed) in [(1, true, false), (0, false, false), (0, true, false), (0, true, true)] {
        app.checked = Some(Checked { drives: drives.clone(), problems, warnings: 1, players, changed, at });
        all.extend(said(&mut app));
    }
    app.last_undo_copy = Some(DriveKey { root: root.clone(), id: None });
    app.syncing = super::super::tonight::Syncing::Failed;
    all.extend(said(&mut app));
    app.job = Some(super::super::edits::Job { id: 5, ..job(false, false) });
    all.extend(said(&mut app));
    for line in &all {
        let flag_or_command = line.contains("--") || line.contains('`');
        assert!(!flag_or_command && !line.to_lowercase().contains("backup"), "{line:?}");
    }
    // What a drive changes is among them: why a row can't run, and where it stands.
    let has = |start: &str| all.iter().any(|l| l.starts_with(start));
    assert!(has("open a drive first") && has("wait for planning") && has("failed") && has("on DEMO"), "{all:?}");
}
