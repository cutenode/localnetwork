//! The Settings dialog drawn, 80 and 160 columns wide.

use ratatui::crossterm::event::KeyCode;

use crate::tui::app::App;
use crate::tui::app::testing::{app_with, key, library, press};

use super::super::screen;

fn opened() -> (App, tempfile::TempDir) {
    let (mut app, dir) = app_with(library());
    press(&mut app, ":settings\n");
    (app, dir)
}

/// From 80 columns the sections run down the side, beside the section's settings; at 60 the
/// section is one line over them. Either way the keys are on the border and what's selected is told of under it.
#[test]
fn the_sections_are_beside_the_settings_or_one_line_over_them() {
    let (mut app, _dir) = opened();
    let wide = screen(&mut app, 160, 45);
    let line = wide.lines().find(|l| l.contains("Colours")).unwrap();
    assert!(line.contains("Looks"), "the side list is on the same row:\n{wide}");
    assert!(wide.contains("Players") && wide.contains("Keys"), "{wide}");
    assert!(wide.contains("as the terminal says"), "{wide}");
    assert!(wide.contains("LOCALLIBRARY_COLOR still wins"), "{wide}");
    assert!(wide.contains("esc close"), "{wide}");
    let eighty = screen(&mut app, 80, 24);
    let line = eighty.lines().find(|l| l.contains("Colours")).unwrap();
    assert!(line.contains("Looks") && line.contains("‹ as the terminal says ›"), "{eighty}");
    let narrow = screen(&mut app, 60, 24);
    assert!(narrow.contains("‹ Looks ›"), "{narrow}");
}

/// The choice selected has ‹ › round it, its value starting where every other value does.
#[test]
fn the_choice_selected_doesnt_move() {
    let (mut app, _dir) = opened();
    let drawn = screen(&mut app, 160, 45);
    let col = |line: &str, s: &str| line.find(s).map(|i| line[..i].chars().count());
    let colours = drawn.lines().find(|l| l.contains("Colours")).unwrap();
    let icons = drawn.lines().find(|l| l.contains("Icons")).unwrap();
    assert_eq!(col(colours, "as the terminal says"), col(icons, "for this terminal"), "{drawn}");
    assert!(colours.contains("‹ as the terminal says ›"), "{drawn}");
}

/// While searching, the matches are under their sections' names, and esc clears.
#[test]
fn a_search_is_under_the_sections_names() {
    let (mut app, _dir) = opened();
    press(&mut app, "lock");
    let drawn = screen(&mut app, 160, 45);
    assert!(drawn.contains("Players · Player"), "{drawn}");
    assert!(drawn.contains("Needle Lock") && drawn.contains("esc clear"), "{drawn}");
    let narrow = screen(&mut app, 60, 24);
    assert!(narrow.contains("2 found"), "at 60 columns the line over them counts what's found:\n{narrow}");
    press(&mut app, "zzqx");
    assert!(screen(&mut app, 160, 45).contains("No setting has those words."));
    key(&mut app, KeyCode::Esc);
}
