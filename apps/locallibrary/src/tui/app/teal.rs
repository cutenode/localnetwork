//! teal.fm plays of what's heard in the player: the library writes one once a listen counts, if
//! the DJ turned plays on (see `locallibrary::atmosphere::teal`). In the background, so playback
//! never waits on the account's server, and what goes wrong goes to the messages (in `:`).

use std::time::Duration;

use locallibrary::api;
use locallibrary::atmosphere::teal;
use locallibrary::sets::{EntryOrigin, SetEntry};

use super::*;

impl App {
    /// The play of the track playing, heard for `before` until this tick: once that's long
    /// enough for teal.fm, write it there. That happens once per play, and a play carried on (see
    /// `same_play`) keeps the key it's written under.
    pub(super) fn teal_listened(&self, before: Duration) {
        let Some(now) = &self.now else { return };
        let counts = |heard: Duration| teal::counts(now.track.duration_secs, heard.as_secs() as u32);
        if counts(before) || !counts(self.heard.heard) {
            return;
        }
        let name = now.track.display_name();
        let listen = api::TealListen {
            track: SetEntry::from_track(&now.track, EntryOrigin::Added, None),
            started: self.heard.started,
            listened_secs: self.heard.heard.as_secs() as u32,
        };
        let root = self.vault_root.clone();
        self.spawn(move || {
            Msg::Teal(name, api::teal_listened(&root, &listen).map(|w| w.is_some()).map_err(|e| e.to_string()))
        });
    }

    /// What became of the teal.fm play of `name`.
    pub(super) fn teal_written(&mut self, name: String, written: Result<bool, String>) {
        match written {
            Ok(true) => self.remember(format!("wrote a teal.fm play of {name}"), Level::Info),
            Ok(false) => {}
            Err(e) => self.remember(format!("couldn't write the teal.fm play of {name}: {e}"), Level::Error),
        }
    }
}

#[cfg(test)]
mod tests;
