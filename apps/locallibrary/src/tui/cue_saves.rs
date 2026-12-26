//! Hot cues set and deleted from the pads, written to the drive in the background one after
//! another. Each is drawn at once (see `deck::set_hot_cue`); one that can't be written is taken
//! back off the deck. On rekordbox's collection, each is a cue edit of `master.db` (see
//! `locallibrary::collection_write`): written at once with rekordbox and its agent closed, else
//! kept in the vault to write later, as the CLI's `cues set collection` is.

use std::path::PathBuf;

use locallibrary::anlz::Cue;
use locallibrary::api::{self, CollectionRef, CueOp, EditCues};
use locallibrary::collection_write::CollectionWrite;
use locallibrary::query::TrackSelector;

use super::app::{App, Level, UNDO_HINT, collection_root};

/// A change to a track's hot cues, waiting to be written or being written.
#[derive(Debug, Clone)]
pub struct CueSave {
    /// The drive, and the track by its audio file there and by its id.
    pub root: PathBuf,
    pub file: String,
    pub id: u32,
    pub op: CueOp,
    /// `hot cue B`
    pub what: String,
    /// What it did to the deck's cues, to take back if it isn't written.
    pub undo: Undo,
}

#[derive(Debug, Clone)]
pub enum Undo {
    /// The cue it added.
    Added(Cue),
    /// The cue it took away.
    Removed(Cue),
}

impl App {
    /// Write `save` once the ones before it are written.
    pub(super) fn save_cue(&mut self, save: CueSave) {
        self.cue_saves.push_back(save);
        self.next_cue_save();
    }

    /// Start writing the next cue change, if nothing else is being planned or written, no grid is
    /// being saved (its result would be taken for the cue's) and no dialog is up (its answer would
    /// be lost under the plan's). The tick tries again.
    pub(super) fn next_cue_save(&mut self) {
        if self.job.is_some() || self.cue_saving.is_some() || self.grid_saving.is_some() || self.modal.is_some() {
            return;
        }
        let Some(save) = self.cue_saves.pop_front() else { return };
        let collection = self.is_collection(&save.root);
        let req = EditCues {
            drive: if collection { String::new() } else { save.root.display().to_string() },
            tracks: TrackSelector::paths([save.file.clone()]),
            edit: save.op.clone(),
            collection: collection.then(|| CollectionRef { db: self.collection_db.clone(), key: None }),
        };
        let root = save.root.clone();
        self.cue_saving = Some(save);
        match collection {
            true => self.plan_collection(move |ctx| Ok(Box::new(api::cues_plan(&req, ctx)?))),
            false => self.plan(root, move |ctx| Ok(Box::new(api::cues_plan(&req, ctx)?))),
        }
        if self.job.is_none() {
            // Refused before it started (the drive went, or can't be written): said already.
            self.cue_save_failed(true);
        }
    }

    /// Whether `root` is rekordbox's collection, open in the player.
    pub(super) fn is_collection(&self, root: &std::path::Path) -> bool {
        self.collection_db.is_some() && root == collection_root()
    }

    /// The cue change being written was written (`report`: what writing it came to). On the
    /// collection it may only wait in the vault: said so, and the collection's cues kept as the
    /// deck has them, for the track to show them when it's played again.
    pub(super) fn cue_saved(&mut self, report: &serde_json::Value) {
        let Some(save) = self.cue_saving.take() else { return };
        let msg = match serde_json::from_value::<CollectionWrite>(report["collection"].clone()) {
            Ok(w) if self.is_collection(&save.root) => {
                self.collection_writes.left(&w);
                self.collection_writes.changed();
                self.last_undo_copy = Some(self.drive_at(save.root.clone()));
                self.keep_collection_cues(&save);
                match (w.written, &w.why) {
                    (0, Some(_)) => format!("{}: waiting for rekordbox and its agent to quit{UNDO_HINT}", save.what),
                    _ => format!("{}{UNDO_HINT}", save.what),
                }
            }
            _ => format!("{}{UNDO_HINT}", save.what),
        };
        self.toast(msg, Level::Info);
        self.next_cue_save();
    }

    /// `save`'s change kept in the open collection's cues for its track, by its id, whatever plays
    /// now. A set takes the place of the slot's cue, which a read of the collection since may have.
    fn keep_collection_cues(&mut self, save: &CueSave) {
        let open = self.loaded.as_mut().filter(|l| l.is_collection());
        let Some(all) = open.and_then(|l| l.collection_cues.as_mut()) else { return };
        let cues = std::sync::Arc::make_mut(all).entry(save.id).or_default();
        let (Undo::Added(c) | Undo::Removed(c)) = &save.undo;
        cues.retain(|x| x.hot_cue != c.hot_cue);
        if let Undo::Added(c) = &save.undo {
            cues.push(c.clone());
        }
    }

    /// The collection was read again (`u`, a write, `f5`, or rekordbox saving): the playing track's
    /// cues as it now has them. Not while a cue change is being written or waits to be, so the deck
    /// keeps a pad it shows before the collection does. A read begun before a cue change was
    /// written can't land after it: writing it reads the collection again (see `on_applied`), and
    /// the earlier read is dropped.
    pub(super) fn collection_cues_to_deck(&mut self) {
        if self.cue_saving.is_some() || !self.cue_saves.is_empty() {
            return;
        }
        let open = self.loaded.as_ref().filter(|l| l.is_collection());
        let Some((root, all)) = open.and_then(|l| Some((l.root().to_path_buf(), l.collection_cues.clone()?))) else {
            return;
        };
        let Some(now) = self.now.as_mut().filter(|n| n.root == root) else { return };
        let mut cues = all.get(&now.track.id).cloned().unwrap_or_default();
        cues.sort_by_key(|c| c.start_ms);
        now.analysis.cues = cues;
    }

    /// The cue change being written wasn't: back off the deck with it (`said`: why was shown
    /// already), and on to the next.
    pub(super) fn cue_save_failed(&mut self, said: bool) {
        let Some(save) = self.cue_saving.take() else { return };
        let playing = self.now.as_mut().filter(|n| n.root == save.root && n.track.file_path == save.file);
        if let Some(now) = playing {
            let cues = &mut now.analysis.cues;
            match save.undo {
                Undo::Added(c) => cues.retain(|x| x.hot_cue != c.hot_cue),
                Undo::Removed(c) => {
                    cues.push(c);
                    cues.sort_by_key(|c| c.start_ms);
                }
            }
        }
        if !said {
            self.toast(format!("{}: not saved", save.what), Level::Error);
        }
        self.next_cue_save();
    }
}

#[cfg(test)]
mod tests;
