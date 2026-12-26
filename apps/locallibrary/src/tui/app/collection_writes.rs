//! The player's side of writing rekordbox's collection (see `locallibrary::collection_write`):
//! cue edits made while rekordbox or its agent runs wait in the vault, shown on the deck as if
//! written. The player never writes them by itself: every few seconds while the collection is
//! open it looks at what's waiting and whether rekordbox has quit, and the status line says so.
//! Writing them, from the palette (`:`), shows everything waiting first, and writes it once
//! that's confirmed. `u` takes the latest edit
//! back, as a new change.
//!
//! A track opened from the collection with no cover listed there, whose file embeds one, has that
//! cover saved into the collection as rekordbox saves one (see `collection_write::save_cover`):
//! tried once a run for each track, and refused while rekordbox or its agent runs. The vault's
//! `collection_covers` turns it off (in the palette, or `vault collection-covers off`).

use std::path::Path;
use std::time::{Duration, Instant};

use crate::output::plural;
use locallibrary::collection_write::{self, CollectionWrite};
use locallibrary::cue_edit::collection::overlay;
use locallibrary::progress::Ctx;
use locallibrary::vault::prefs::VaultPrefs;
use locallibrary::{Track, Vault};
use loclib_rekordbox_db::masterdb::Collection;

use super::*;
use crate::tui::keymap::Act;
use crate::tui::palette::Item;

/// How often the collection's waiting edits are looked at.
const LOOK_EVERY: Duration = Duration::from_secs(5);

/// What the player knows of writing the open collection.
#[derive(Debug, Default)]
pub struct CollectionWrites {
    last: Option<Instant>,
    /// A look is under way (or, in tests, none is wanted).
    pub(in crate::tui) in_flight: bool,
    /// Cue edits waiting to be written, held ones included.
    pub waiting: usize,
    /// Why they can't be written now (rekordbox or its agent runs).
    pub why: Option<String>,
    /// Each track held back, not written, and why.
    pub held: Vec<String>,
    /// The tracks whose covers saving was tried for, this run: each is tried once.
    covers_tried: FxHashSet<u32>,
}

impl CollectionWrites {
    /// A new edit or undo was made: what's waiting is looked at again at once.
    pub(in crate::tui) fn changed(&mut self) {
        self.last = None;
    }

    /// What `write` says is left waiting.
    pub(in crate::tui) fn left(&mut self, write: &CollectionWrite) {
        self.waiting = write.waiting;
        self.why = write.why.clone();
        self.held = write.held.clone();
    }
}

/// What a look at the collection's waiting edits came to.
pub struct Looked {
    pub(in crate::tui) write: Result<CollectionWrite, String>,
}

/// The collection's cues with the edits waiting in the vault over them: what the player shows.
pub(in crate::tui) fn with_waiting(c: &mut Collection, vault_root: &Path) {
    let Ok(Some(vault)) = Vault::open_existing(vault_root) else { return };
    let Ok(waiting) = collection_write::staged(&vault, &c.path) else { return };
    overlay(&mut c.cues, &c.content_ids, waiting.iter().map(|s| &s.edit));
}

/// What the palette calls saving covers into the collection, on and off.
fn covers_label(on: bool) -> &'static str {
    if on {
        "save files' covers in rekordbox's collection"
    } else {
        "don't save files' covers in rekordbox's collection"
    }
}

/// Saving covers into the collection, on and off, as the palette lists them.
pub(in crate::tui) fn collection_cover_items() -> [(Act, Item); 2] {
    [true, false].map(|on| (Act::CollectionCovers(on), Item::new(covers_label(on), COLLECTION_NAME)))
}

impl App {
    /// Save covers into the collection, or don't, from now on: kept in the vault, as
    /// `vault collection-covers` keeps it.
    pub(in crate::tui) fn use_collection_covers(&mut self, on: bool) {
        let vault_root = self.vault_root.clone();
        self.spawn(move || {
            let kept = Vault::open_or_init(&vault_root).and_then(|v| {
                let mut prefs = VaultPrefs::load(&v)?;
                prefs.collection_covers = Some(on);
                prefs.save(&v)
            });
            match kept {
                Ok(()) => Msg::Note(covers_label(on).into(), Level::Info),
                Err(e) => Msg::Note(format!("couldn't keep that in the vault: {e}"), Level::Error),
            }
        });
    }

    /// Every tick: while the collection is open, every [`LOOK_EVERY`] (and at once when it's
    /// opened), in the background, count its waiting edits and whether they could be written.
    pub(in crate::tui) fn watch_collection_writes(&mut self) {
        let Some(db) = self.loaded.as_ref().and_then(|l| l.collection.clone()) else { return };
        let w = &mut self.collection_writes;
        if w.in_flight || w.last.is_some_and(|at| at.elapsed() < LOOK_EVERY) {
            return;
        }
        w.last = Some(Instant::now());
        w.in_flight = true;
        let vault_root = self.vault_root.clone();
        let job = move || {
            let write = Vault::open_existing(&vault_root)
                .and_then(|s| match s {
                    Some(s) => collection_write::look(&s, &db),
                    None => Ok(CollectionWrite::default()),
                })
                .map_err(|e| e.to_string());
            Msg::CollectionWrites(Box::new(Looked { write }))
        };
        self.spawn_or(job, |e| Msg::Note(e, Level::Error));
    }

    /// What [`Self::watch_collection_writes`] found.
    pub(in crate::tui) fn looked_at_collection(&mut self, looked: Looked) {
        self.collection_writes.in_flight = false;
        match looked.write {
            Ok(write) => self.collection_writes.left(&write),
            Err(e) => self.remember(format!("the cue edits waiting for rekordbox's collection: {e}"), Level::Error),
        }
    }

    /// Save `cover`, the one `track`'s file embeds, as its cover in the open collection, in the
    /// background, unless that was tried already this run.
    pub(in crate::tui) fn save_cover(&mut self, track: &Track, cover: Vec<u8>) {
        let Some(l) = self.loaded.as_ref() else { return };
        let Some(db) = l.collection.clone() else { return };
        if !self.collection_writes.covers_tried.insert(track.id) {
            return;
        }
        let id = l.collection_ids.get(&track.id).cloned().unwrap_or_else(|| track.id.to_string());
        let (name, vault_root) = (track.display_name(), self.vault_root.clone());
        self.spawn(move || {
            let key = loclib_rekordbox_db::masterdb::resolve_key(None);
            let saved = Vault::open_or_init(&vault_root)
                .and_then(|v| collection_write::save_cover(&v, &db, &key, &id, &cover, &Ctx::silent()));
            Msg::CoverSaved(name, saved.map_err(|e| e.to_string()))
        });
    }

    /// What [`Self::save_cover`] came to, for the track named `name`: in the messages (in `:`).
    pub(in crate::tui) fn cover_saved(&mut self, name: String, saved: Result<bool, String>) {
        match saved {
            Ok(true) => self.remember(format!("{name}: its file's cover saved in rekordbox's collection"), Level::Info),
            Ok(false) => {}
            Err(e) => self.remember(
                format!("{name}: its file's cover wasn't saved in rekordbox's collection ({e}). It's tried again the next time the player starts."),
                Level::Error,
            ),
        }
    }

    /// The line the status bar shows while cue edits wait, if any do.
    pub fn collection_waiting(&self) -> Option<String> {
        let w = &self.collection_writes;
        if w.waiting == 0 || !self.loaded.as_ref().is_some_and(Loaded::is_collection) {
            return None;
        }
        let held = match w.held.len() {
            0 => String::new(),
            n => format!(" ({} not written: changed in rekordbox)", plural(n, "track")),
        };
        let when = match &w.why {
            Some(y) if y.starts_with("rekordbox's agent") => "waiting for rekordbox's agent to quit",
            Some(_) => "waiting for rekordbox to quit",
            None if w.held.is_empty() => "waiting: write them from the palette",
            None => "waiting",
        };
        Some(format!("{} {when}{held}", plural(w.waiting, "cue edit")))
    }

    /// Writing the collection (from the palette): show every cue edit waiting, and write them once
    /// that's confirmed.
    pub(in crate::tui) fn write_collection(&mut self) {
        let Some(db) = self.collection_db.clone() else { return };
        let vault_root = self.vault_root.clone();
        self.plan_collection(move |_| {
            let vault = Vault::open_or_init(&vault_root)?;
            let req = locallibrary::api::CollectionRef { db: Some(db), key: None };
            Ok(Box::new(locallibrary::api::collection_apply_plan(&vault, &req)?))
        });
    }

    /// `u` on the collection: take back the latest cue edit made here, after showing what that does.
    pub(in crate::tui) fn undo_collection(&mut self) {
        let Some(db) = self.collection_db.clone() else { return };
        let vault_root = self.vault_root.clone();
        self.plan_collection(move |_| {
            let vault = Vault::open_or_init(&vault_root)?;
            let req = locallibrary::api::CollectionRef { db: Some(db), key: None };
            Ok(Box::new(locallibrary::api::collection_undo_plan(&vault, &req)?))
        });
    }
}

#[cfg(test)]
mod tests;
