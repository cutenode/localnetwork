//! Moving the playing track's beat grid by hand (`g` in player mode), as rekordbox's grid edit
//! does: nudged a millisecond (or ten) earlier or later, bar 1 moved a beat either way or set at
//! the playhead, the tempo doubled or halved. Each change is drawn at once, phrases kept on the
//! beats nearest their times, and beats moved past the track's end dropped. Nothing is written
//! while editing: leaving it (`g` or esc) saves the grid once, on a drive as an analysis edit and on
//! rekordbox's collection as a write of its analysis files (see `locallibrary::collection_write`),
//! so it's one backup and one `u` to take back. `r` puts the grid back as it was when editing
//! began.

use std::path::PathBuf;

use locallibrary::analysis_edit::{self, NewAnalysis};
use locallibrary::anlz::{self, Beat, SongStructure};
use locallibrary::api::{self, CollectionRef, EditRequest};
use locallibrary::collection_write::CollectionWrite;
use locallibrary::edit::Edit;
use locallibrary::plugin::{AnalysisPart, ApplyAnalysis};

use super::app::{App, Level, UNDO_HINT, phrase_spans};
use super::edits::Modal;

/// The grid being edited, or being saved.
#[derive(Debug, Clone)]
pub struct GridEdit {
    /// The track's drive (or the collection's root), its audio file there and its id.
    pub root: PathBuf,
    pub file: String,
    pub id: u32,
    /// `Artist - Title`.
    pub name: String,
    /// The grid, phrases and tempo when editing began: what `r` puts back, and what a save that
    /// isn't made puts back on the deck.
    pub before: Vec<Beat>,
    pub structure: Option<SongStructure>,
    pub bpm: f64,
    /// The track's length: a beat moved past its end goes ([`analysis_edit::past_end`]).
    pub duration_secs: u32,
    /// The grid as edited.
    pub beats: Vec<Beat>,
}

impl GridEdit {
    fn changed(&self) -> bool {
        self.beats != self.before
    }
}

/// One change to the grid, as its key makes it.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Change {
    /// So many milliseconds later (earlier when negative).
    Nudge(i32),
    /// Bar 1 so many beats later (earlier when negative).
    Bar(i32),
    /// Bar 1 at the playhead.
    BarHere,
    /// Double (true) or halve the tempo.
    Tempo(bool),
}

/// `g` in player mode: start editing the playing track's grid, or stop and save it.
pub fn toggle(app: &mut App) {
    match app.grid_edit.is_some() {
        true => finish(app),
        false => start(app),
    }
}

fn start(app: &mut App) {
    let Some(now) = app.now.as_ref() else {
        app.toast("play a track to edit its beat grid", Level::Info);
        return;
    };
    if now.loading {
        app.toast("the track's analysis is still being read", Level::Info);
        return;
    }
    if now.analysis.beats.is_empty() {
        app.toast("this track has no beat grid to edit: analyse it first", Level::Info);
        return;
    }
    if now.filled.grid {
        return offer_write(app);
    }
    if app.grid_saving.is_some() {
        app.toast("wait for the grid being saved", Level::Info);
        return;
    }
    let root = now.root.clone();
    if !app.is_collection(&root) && (app.read_only(&root) || app.unplugged(&root)) {
        return;
    }
    let Some(now) = app.now.as_ref() else { return };
    app.grid_edit = Some(GridEdit {
        root,
        file: now.track.file_path.clone(),
        id: now.track.id,
        name: now.track.display_name(),
        before: now.analysis.beats.clone(),
        structure: now.analysis.structure.clone(),
        bpm: now.track.bpm,
        duration_secs: now.track.duration_secs,
        beats: now.analysis.beats.clone(),
    });
    app.toast("editing the beat grid: g or esc saves it, r puts it back", Level::Info);
}

/// `g` on a grid an analyzer worked out, not the track's own: offer to write it to the track, so
/// it can be edited. On rekordbox's collection it can't be yet: only into analysis files rekordbox
/// made, which a track shown an analyzer's grid doesn't have.
fn offer_write(app: &mut App) {
    let Some(now) = app.now.as_ref() else { return };
    let (root, id, title) = (now.root.clone(), now.track.id, now.track.title.clone());
    if app.is_collection(&root) {
        let why = "this grid is an analyzer's, and rekordbox hasn't analysed the track: its grid can't be \
                   written to the collection yet";
        return app.toast(why, Level::Info);
    }
    if app.read_only(&root) || app.unplugged(&root) {
        return;
    }
    let drive = root.display().to_string();
    let question = format!("This grid is an analyzer's, not the track's. Write it to {title} to edit it?");
    let vault_root = app.vault_root.clone();
    let yes = move |app: &mut App| {
        let Ok(plugins) = crate::plugins::host() else { return };
        let req = ApplyAnalysis {
            plugin: None,
            analyzer: None,
            drive,
            parts: vec![AnalysisPart::Grid],
            tracks: Some(vec![id]),
            overwrite: false,
        };
        app.plan(root, move |ctx| {
            Ok(Box::new(plugins.plan_apply_analysis(&req, &locallibrary::Vault::open_or_init(&vault_root)?, ctx)?))
        });
    };
    app.modal = Some(Modal::Ask(question, Box::new(yes)));
}

/// Make `change` to the grid being edited, drawn at once.
pub fn change(app: &mut App, change: Change) {
    let pos = app.pending_seek.map_or_else(|| app.position_ms(), |d| d.as_secs_f64() * 1000.0);
    let Some(edit) = app.grid_edit.as_ref() else {
        app.toast("g starts editing the beat grid", Level::Info);
        return;
    };
    let new = match change {
        Change::Nudge(ms) => anlz::shifted_grid(&edit.beats, ms),
        Change::Bar(by) => anlz::downbeat_moved(&edit.beats, by),
        Change::BarHere => anlz::bar_one_at(&edit.beats, pos.max(0.0).round() as u32),
        Change::Tempo(true) => anlz::doubled_grid(&edit.beats),
        Change::Tempo(false) => anlz::halved_grid(&edit.beats),
    };
    // Beats moved past the track's end go, as those moved before its start do: a save refuses them.
    let new: Vec<Beat> = new.into_iter().filter(|b| !analysis_edit::past_end(edit.duration_secs, b.time_ms)).collect();
    match anlz::checked_grid(&new) {
        Ok(new) => show(app, new),
        Err(e) => app.toast(format!("the grid can't go there: {e}"), Level::Info),
    }
}

/// `r`: the grid as it was when editing began.
pub fn revert(app: &mut App) {
    let Some(before) = app.grid_edit.as_ref().map(|e| e.before.clone()) else { return };
    show(app, before);
    app.toast("the beat grid is as it was", Level::Info);
}

/// `beats` as the grid being edited, on the deck too while its track plays: its phrases moved
/// onto it from the grid they were counted on, and its tempo with it.
fn show(app: &mut App, beats: Vec<Beat>) {
    let Some(edit) = app.grid_edit.as_mut() else { return };
    edit.beats = beats;
    let (before, structure) = (edit.before.clone(), edit.structure.clone());
    let edit = edit.clone();
    let Some(now) = app.now.as_mut().filter(|n| n.root == edit.root && n.track.file_path == edit.file) else {
        return;
    };
    now.analysis.beats = edit.beats.clone();
    now.analysis.structure = match edit.changed() {
        true => structure.and_then(|s| analysis_edit::phrases_moved(&s, &before, &edit.beats)),
        false => structure,
    };
    now.phrases = phrase_spans(&now.analysis, now.duration);
    now.track.bpm = match edit.changed() {
        true => tempo(&edit.beats).unwrap_or(edit.bpm),
        false => edit.bpm,
    };
}

/// The tempo a grid sets for its track, as a write of it sets it.
fn tempo(beats: &[Beat]) -> Option<f64> {
    NewAnalysis { beats: Some(beats.to_vec()), ..Default::default() }.tempo()
}

/// Stop editing, and save the grid if it changed: in the background, the deck put back as it was
/// should the save not be made.
pub fn finish(app: &mut App) {
    let Some(edit) = app.grid_edit.take() else { return };
    if !edit.changed() {
        app.toast("the beat grid is as it was: nothing to save", Level::Info);
        return;
    }
    if let Some(j) = &app.job {
        let msg = format!("wait for {} to finish, then g saves the grid", j.label.to_lowercase());
        app.toast(msg, Level::Info);
        app.grid_edit = Some(edit);
        return;
    }
    let beats = edit.beats.clone();
    let (root, file, id, name) = (edit.root.clone(), edit.file.clone(), edit.id, edit.name.clone());
    app.grid_saving = Some(edit);
    match app.is_collection(&root) {
        true => {
            let req = CollectionRef { db: app.collection_db.clone(), key: None };
            app.plan_collection(move |_| Ok(Box::new(api::collection_grid_plan(&req, id, name, beats)?)));
        }
        false => {
            let analysis = NewAnalysis { beats: Some(beats), ..Default::default() };
            let req = EditRequest {
                drive: root.display().to_string(),
                edits: vec![Edit::SetAnalysis { track: file, analysis }],
                options: Default::default(),
            };
            app.plan(root, move |ctx| Ok(Box::new(api::edit_plan(&req, ctx)?)));
        }
    }
    if app.job.is_none() {
        // Refused before it started (the drive went, or can't be written): said already.
        save_failed(app, true);
    }
}

impl App {
    /// The grid being saved was saved (`report`: what writing it came to). On rekordbox's
    /// collection a track rekordbox analysed again since is held back: then it wasn't.
    pub(super) fn grid_saved(&mut self, report: &serde_json::Value) {
        let Some(edit) = self.grid_saving.take() else { return };
        let warning = report["warnings"].as_array().and_then(|w| w.first()).and_then(|w| w.as_str());
        if self.is_collection(&edit.root) {
            let write: CollectionWrite = serde_json::from_value(report.clone()).unwrap_or_default();
            self.collection_writes.left(&write);
            self.collection_writes.changed();
            if write.written == 0 {
                let why = warning.unwrap_or("nothing was written");
                self.toast(format!("{}'s beat grid wasn't saved: {why}", edit.name), Level::Error);
                put_back(self, &edit);
                return;
            }
        }
        let mut msg = format!("saved {}'s beat grid{UNDO_HINT}", edit.name);
        if let Some(w) = warning {
            msg.push_str(&format!(" · {w}"));
        }
        self.toast(msg, Level::Info);
    }

    /// The grid being saved wasn't (`said`: why was shown already): back off the deck with it.
    pub(super) fn grid_save_failed(&mut self, said: bool) {
        save_failed(self, said);
    }

    /// Stop editing a grid whose track no longer plays, saving it: once nothing else is being
    /// planned, asked or saved, as a cue save waits (an open dialog's answer would be lost under
    /// the plan's, and a cue save's result taken for the grid's).
    pub(super) fn grid_edit_left_behind(&mut self) {
        let Some(edit) = &self.grid_edit else { return };
        let playing = self.now.as_ref().is_some_and(|n| n.root == edit.root && n.track.file_path == edit.file);
        let busy = self.job.is_some() || self.modal.is_some() || self.cue_saving.is_some();
        if !playing && !busy {
            finish(self);
        }
    }
}

fn save_failed(app: &mut App, said: bool) {
    let Some(edit) = app.grid_saving.take() else { return };
    if !said {
        app.toast("the beat grid wasn't saved", Level::Error);
    }
    put_back(app, &edit);
}

/// The deck's grid, phrases and tempo as they were before `edit`, while its track plays.
fn put_back(app: &mut App, edit: &GridEdit) {
    let Some(now) = app.now.as_mut().filter(|n| n.root == edit.root && n.track.file_path == edit.file) else {
        return;
    };
    now.analysis.beats = edit.before.clone();
    now.analysis.structure = edit.structure.clone();
    now.phrases = phrase_spans(&now.analysis, now.duration);
    now.track.bpm = edit.bpm;
}

#[cfg(test)]
mod tests;
