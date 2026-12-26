//! The Settings dialog's stories (`settings`, by name in `:`): its first section, My Settings with a
//! value changed, the sections given the arrows, a search and one that finds nothing, each 80 and
//! 160 columns wide, over the demo fixture (see `screens::fixture`).

use std::cell::RefCell;

use ratatui::Frame;
use ratatui::crossterm::event::KeyCode;

use super::Story;
use super::chrome::put;
use crate::tui::app::App;
use crate::tui::app::testing::{key, press};
use crate::tui::screens::Fixture;
use crate::tui::ui::draw;

type State = (&'static str, fn(&mut App));

/// Players, three rows down, Quantize stepped to off.
fn players(app: &mut App) {
    app.open_settings();
    press(app, "\t");
    key(app, KeyCode::Down);
    key(app, KeyCode::Down);
    press(app, "\t");
    key(app, KeyCode::Down);
    press(app, "\n");
}

const STATES: &[State] = &[
    ("defaults", |app| app.open_settings()),
    ("players", players),
    ("sections", |app| {
        app.open_settings();
        press(app, "\t");
        key(app, KeyCode::Down);
    }),
    ("search", |app| {
        app.open_settings();
        press(app, "lock");
    }),
    ("no-match", |app| {
        app.open_settings();
        press(app, "zzqx");
    }),
];

fn story(id: String, (cols, rows): (u16, u16), state: fn(&mut App)) -> Story<'static> {
    let at: RefCell<Fixture> = put(state);
    Story::still(Box::leak(id.into_boxed_str()), "SettingsDialog", (cols, rows), move |f: &mut Frame| {
        draw(f, &mut at.borrow_mut().app);
    })
}

/// Every state, narrow and wide.
pub(super) fn stories() -> Vec<Story<'static>> {
    let sizes = [("narrow", (80, 24)), ("wide", (160, 45))];
    let all = STATES.iter().flat_map(|&(name, state)| sizes.map(move |(size, at)| (name, size, at, state)));
    all.map(|(name, size, at, state)| story(format!("settings/{name}-{size}"), at, state)).collect()
}
