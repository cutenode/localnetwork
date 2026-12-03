//! The player's side of writing rekordbox's collection (see `locallibrary::collection_write`):
//! cue edits made while rekordbox or its agent runs wait in the store, shown on the deck as if
//! written. The player never writes them by itself: every few seconds while the collection is
//! open it looks at what's waiting and whether rekordbox has quit, and the status line says so.
//! Writing them, from the palette (`:`), shows everything waiting first, and writes it once
//! that's confirmed. `u` takes the latest edit
//! back, as a new change.

use std::path::Path;
use std::time::{Duration, Instant};

use crate::output::plural;
use locallibrary::Store;
use locallibrary::collection_write::{self, CollectionWrite};
use locallibrary::cue_edit::collection::overlay;
use loclib_rekordbox_db::masterdb::Collection;

use super::*;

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

/// The collection's cues with the edits waiting in the store over them: what the player shows.
pub(in crate::tui) fn with_waiting(c: &mut Collection, store_root: &Path) {
    let Ok(Some(store)) = Store::open_existing(store_root) else { return };
    let Ok(waiting) = collection_write::staged(&store, &c.path) else { return };
    overlay(&mut c.cues, &c.content_ids, waiting.iter().map(|s| &s.edit));
}

impl App {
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
        let store_root = self.store_root.clone();
        let job = move || {
            let write = Store::open_existing(&store_root)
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
        let store_root = self.store_root.clone();
        self.plan_collection(move |_| {
            let store = Store::open_or_init(&store_root)?;
            let req = locallibrary::api::CollectionRef { db: Some(db), key: None };
            Ok(Box::new(locallibrary::api::collection_apply_plan(&store, &req)?))
        });
    }

    /// `u` on the collection: take back the latest cue edit made here, after showing what that does.
    pub(in crate::tui) fn undo_collection(&mut self) {
        let Some(db) = self.collection_db.clone() else { return };
        let store_root = self.store_root.clone();
        self.plan_collection(move |_| {
            let store = Store::open_or_init(&store_root)?;
            let req = locallibrary::api::CollectionRef { db: Some(db), key: None };
            Ok(Box::new(locallibrary::api::collection_undo_plan(&store, &req)?))
        });
    }
}

#[cfg(test)]
mod tests;
