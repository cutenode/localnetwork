//! The Settings dialog's rows and keys, driven as anyone would: by name in `:`, then typed into.

use ratatui::crossterm::event::KeyCode;

use super::*;
use crate::tui::app::testing::{LEFT, app_with, key, library, mouse, press};

/// The dialog, opened by name in `:`.
fn opened() -> (App, tempfile::TempDir) {
    let (mut app, dir) = app_with(library());
    press(&mut app, ":settings\n");
    assert!(app.settings.is_some(), "`settings` in : opens the dialog");
    (app, dir)
}

fn shown(app: &App) -> Vec<Row> {
    rows(app.settings.as_ref().unwrap(), &super::super::keybinds::manifests())
}

fn selected(app: &App) -> Row {
    shown(app)[app.settings.as_ref().unwrap().row].clone()
}

/// What the vault's profile holds for `key`.
fn kept(app: &App, key: &str) -> Option<String> {
    Vault::open(&app.vault_root).ok()?.settings_profile().unwrap().base.get(key).cloned()
}

/// It opens on Looks, and esc closes it.
#[test]
fn opens_on_the_first_section_and_esc_closes_it() {
    let (mut app, _dir) = opened();
    assert_eq!(shown(&app).iter().map(|r| r.label.as_str()).collect::<Vec<_>>(), ["Colours", "Icons"]);
    press(&mut app, "\u{1b}");
    assert!(app.settings.is_none());
}

/// Typing searches every section: `quantize` finds My Settings' row, and enter steps it from its
/// default (on) to off, which goes into the vault's profile as `settings set` puts it.
#[test]
fn a_search_finds_my_settings_and_enter_sets_it_in_the_profile() {
    let (mut app, _dir) = opened();
    press(&mut app, "quantize");
    let r = selected(&app);
    assert_eq!((r.label.as_str(), r.value.as_str(), r.heading), ("Quantize", "On", Some("Player")));
    assert_eq!(kept(&app, "quantize"), None, "not in the profile until it's changed");
    assert_eq!(r.about, NOT_SET);
    press(&mut app, "\n");
    assert_eq!(kept(&app, "quantize").as_deref(), Some("off"));
    let r = selected(&app);
    assert_eq!((r.value.as_str(), r.about.as_str()), ("Off", MY_SETTINGS));
    key(&mut app, KeyCode::Left);
    assert_eq!(kept(&app, "quantize").as_deref(), Some("on"), "← steps back");
}

/// Esc clears what's typed first, then closes.
#[test]
fn esc_clears_the_search_before_it_closes() {
    let (mut app, _dir) = opened();
    press(&mut app, "zzqx");
    assert!(shown(&app).is_empty(), "nothing has those words");
    press(&mut app, "\u{1b}");
    assert_eq!(app.settings.as_ref().unwrap().query, "");
    assert_eq!(shown(&app).len(), 2);
    press(&mut app, "\u{1b}");
    assert!(app.settings.is_none());
}

/// Tab gives the arrows to the sections: down goes to Keys, and its rows are shown; tab gives them
/// back. ← from a row that isn't a choice goes to the sections too, and → back.
#[test]
fn tab_and_the_arrows_go_between_the_sections_and_their_settings() {
    let (mut app, _dir) = opened();
    press(&mut app, "\t");
    assert!(app.settings.as_ref().unwrap().on_sections);
    key(&mut app, KeyCode::Down);
    assert_eq!(selected(&app).label, "Change the keys…");
    key(&mut app, KeyCode::Down);
    assert_eq!(selected(&app).heading, Some("Player"), "Players' first row");
    press(&mut app, "\t");
    assert!(!app.settings.as_ref().unwrap().on_sections);
    key(&mut app, KeyCode::Up);
    key(&mut app, KeyCode::Up);
    press(&mut app, "\t");
    key(&mut app, KeyCode::Up);
    key(&mut app, KeyCode::Right);
    assert!(!app.settings.as_ref().unwrap().on_sections, "→ gives the settings the arrows");
    key(&mut app, KeyCode::Left);
    assert!(app.settings.as_ref().unwrap().on_sections, "← from a row that opens something");
}

/// A row that opens something closes the dialog and opens it: the Keys screen.
#[test]
fn enter_on_change_the_keys_opens_the_keys_screen() {
    let (mut app, _dir) = opened();
    press(&mut app, "change the keys\n");
    assert!(app.settings.is_none());
    assert!(app.keys.is_some());
}

/// ←→ step the colours through every tier and back round.
#[test]
fn the_arrows_step_the_colours_round() {
    let (mut app, _dir) = opened();
    let before = theme::chosen_tier();
    for _ in 0..TIERS.len() {
        key(&mut app, KeyCode::Right);
    }
    assert_eq!(theme::chosen_tier(), before, "round to where it began");
    key(&mut app, KeyCode::Right);
    assert_ne!(selected(&app).value, TIERS[0].1);
    key(&mut app, KeyCode::Left);
    assert_eq!(selected(&app).value, TIERS[0].1);
    theme::choose_tier(before);
}

/// The wheel moves, and a click closes it, as on the Keys screen.
#[test]
fn a_click_closes_it() {
    let (mut app, _dir) = opened();
    mouse(&mut app, LEFT, (1, 1));
    assert!(app.settings.is_none());
}

/// Every My Settings row starts at the setting's default or the profile's value, and each choice
/// it lists is the schema's.
#[test]
fn players_lists_the_whole_schema() {
    let (mut app, _dir) = opened();
    press(&mut app, "\t");
    key(&mut app, KeyCode::Down);
    key(&mut app, KeyCode::Down);
    let players = shown(&app);
    assert_eq!(players.len(), SCHEMA.len());
    for (r, d) in players.iter().zip(SCHEMA.iter().filter(|d| d.category == Category::Player)) {
        let Kind::Choice { choices, at, set } = &r.kind else { panic!("{r:?}") };
        assert_eq!(*set, Set::MySetting(d.key));
        assert_eq!(choices[*at], d.choices.iter().find(|c| c.id == d.default).unwrap().label);
    }
}

/// It has the keys, so a dialog from the background waits for it to close.
#[test]
fn a_dialog_from_the_background_waits_for_it() {
    let (mut app, _dir) = opened();
    assert!(app.input_taken());
    press(&mut app, "\u{1b}");
    assert!(!app.input_taken());
}
