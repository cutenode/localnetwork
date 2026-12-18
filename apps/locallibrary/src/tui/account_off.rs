//! The Profile view without the Atmosphere account: this locallibrary was built without the
//! `account` feature. The bar at the top says so, and so does signing in.

use std::path::Path;

use ratatui::crossterm::event::KeyEvent;
use ratatui::text::Line;

use super::app::{App, Level};
use super::icons;
use super::theme::dim;

const NONE: &str = "this locallibrary was built without the Atmosphere account";

#[derive(Default)]
pub struct Account {}

impl Account {
    pub fn load(&mut self, _store_root: &Path) {}

    pub fn signed_in(&self) -> bool {
        false
    }

    pub fn handle(&self) -> Option<&str> {
        None
    }

    pub fn busy(&self) -> bool {
        false
    }

    /// Nothing's ever under way.
    pub fn stop(&mut self) -> bool {
        false
    }

    /// What signing in is called: what the actions menu offers.
    pub fn action(&self) -> String {
        "sign in…".into()
    }

    /// No session ever nears its end.
    pub fn sign_out_too(&self) -> Option<String> {
        None
    }

    /// No handle is ever typed.
    pub fn typing(&self) -> bool {
        false
    }

    pub fn stop_typing(&mut self) {}

    /// The bar at the top of the view.
    pub fn line(&self, _width: u16) -> Line<'static> {
        Line::styled(
            format!(" {} No Atmosphere account: this locallibrary was built without it", icons::RING.get()),
            dim(),
        )
    }
}

/// No key goes to signing in.
pub fn on_input(_app: &mut App, _key: KeyEvent) -> bool {
    false
}

/// Signing in: there's no account to sign in to.
pub fn press(app: &mut App) {
    app.toast(NONE, Level::Info);
}

/// Never offered: no account is ever signed in.
pub fn sign_out(_app: &mut App) {}
