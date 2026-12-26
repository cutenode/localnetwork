//! The Settings dialog's rows and keys, driven as anyone would: by name in `:`, then typed into.

use ratatui::crossterm::event::{KeyCode, MouseEventKind};
use serde_json::json;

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

/// The wheel moves three rows at a time, and a click closes it, as on the Keys screen.
#[test]
fn the_wheel_moves_and_a_click_closes_it() {
    let (mut app, _dir) = opened();
    press(&mut app, "\t");
    mouse(&mut app, MouseEventKind::ScrollDown, (1, 1));
    assert_eq!(app.settings.as_ref().unwrap().section, 3, "three sections down, past Looks, Keys and Players");
    mouse(&mut app, MouseEventKind::ScrollUp, (1, 1));
    assert_eq!(app.settings.as_ref().unwrap().section, 0);
    mouse(&mut app, MouseEventKind::Moved, (1, 1));
    assert!(app.settings.is_some(), "only a click closes it");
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

/// ←→ step the icons too.
#[test]
fn the_arrows_step_the_icons() {
    let (mut app, _dir) = opened();
    let before = icons::chosen();
    key(&mut app, KeyCode::Down);
    let was = selected(&app).value;
    key(&mut app, KeyCode::Right);
    assert_ne!(selected(&app).value, was);
    icons::choose(before);
}

/// Keys that change nothing leave it as it was: → on a row that opens something, enter with nothing
/// found, and a key that isn't typed.
#[test]
fn keys_with_nothing_to_do_change_nothing() {
    let (mut app, _dir) = opened();
    press(&mut app, "change the keys");
    key(&mut app, KeyCode::Right);
    assert_eq!(selected(&app).label, "Change the keys…");
    press(&mut app, "zzqx\n");
    key(&mut app, KeyCode::F(5));
    let screen = app.settings.as_ref().unwrap();
    assert_eq!((screen.query.as_str(), app.keys.is_none()), ("change the keyszzqx", true));
}

/// A plugin's setting opens that plugin's settings form.
#[test]
fn enter_on_a_plugins_setting_opens_its_form() {
    let (mut app, _dir) = opened();
    let plugins = super::super::keybinds::manifests();
    let at = sections(&plugins).iter().position(|s| matches!(s, Section::Plugin(_))).expect("a plugin with settings");
    app.settings.as_mut().unwrap().section = at;
    assert!(matches!(selected(&app).kind, Kind::Form(_)));
    press(&mut app, "\n");
    assert!(app.settings.is_none());
    assert!(matches!(app.modal, Some(super::super::edits::Modal::Form(_))), "the plugin's settings form");
}

/// A My Settings value the vault can't keep stays as it was, and says why.
#[test]
fn a_setting_the_vault_cant_keep_says_so() {
    let (mut app, dir) = opened();
    let file = dir.path().join("not-a-folder");
    std::fs::write(&file, "").unwrap();
    app.vault_root = file;
    press(&mut app, "quantize\n");
    assert_eq!(selected(&app).value, "On");
    assert!(
        app.toast
            .as_ref()
            .is_some_and(|(m, level, _)| *level == Level::Error && m.contains("Quantize stays as it was")),
        "{:?}",
        app.toast
    );
}

/// A plugin setting's value: a secret says only whether it's set.
#[test]
fn a_secret_is_told_only_as_set() {
    assert_eq!(told(SettingType::Secret, Some(&json!("hunter2"))), "set");
    assert_eq!(told(SettingType::Secret, None), "not set");
    assert_eq!(told(SettingType::String, Some(&json!("hi"))), "hi");
    assert_eq!(told(SettingType::Boolean, Some(&json!(true))), "yes");
    assert_eq!(told(SettingType::Boolean, Some(&json!(false))), "no");
    assert_eq!(told(SettingType::Number, Some(&json!(3))), "3");
    assert_eq!(told(SettingType::String, None), "");
}
