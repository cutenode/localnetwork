//! What the player remembers between runs.

use std::path::Path;
use std::time::{Duration, Instant};

use locallibrary::Track;
use locallibrary::query::FieldName;

use crate::tui::choices::Hints;
use crate::tui::deck::{BandMode, END_WARNING};
use crate::tui::icons::IconSet;
use crate::tui::keys::{KeyPalette, Notation};
use crate::tui::queue_picks::QueuePick;
use crate::tui::state::{self, Saved, SavedPlay, SavedQueue, SavedQueuePick};
use crate::tui::terminal::Answers;
use crate::tui::theme::Tier;

use super::*;

impl App {
    pub(in crate::tui) fn apply_saved(&mut self, s: &Saved, open_last_drive: bool) {
        self.sort = s.sort;
        self.search_all = s.search_all;
        self.show_details = s.details;
        self.show_queue = s.queue_panel;
        self.show_ratings = s.ratings;
        self.show_tags_column = s.tags_column;
        self.field_columns = s.field_columns.iter().map(|f| FieldName::new(f)).collect();
        // Before the first frame: drawn in it from the start.
        crate::tui::theme::select(s.theme.as_deref());
        crate::tui::theme::choose_tier(s.color.as_deref().and_then(Tier::parse));
        crate::tui::icons::choose(s.icons.as_deref().and_then(IconSet::parse));
        self.shuffle = s.shuffle;
        self.repeat = match s.repeat.as_deref() {
            Some("all") => Repeat::All,
            Some("one") => Repeat::One,
            _ => Repeat::Off,
        };
        self.mix.set_recent(&s.mixes);
        self.mix.folders = s.mix_folders.clone();
        self.queue_picks.items = s.queue_picks.iter().map(queue_pick).collect();
        self.select_queue_start();
        self.fill = s.fill;
        self.restore_queue = s.queue.clone();
        // The pick it was on carries on with space, from where it was.
        if let Some(p) = s.queue_playing.as_ref().filter(|_| self.now.is_none()) {
            self.queue_picks.playing = Some(queue_pick(p));
            self.resume = Some(Duration::from_millis(s.queue_at_ms));
        }
        if let Some(p) = &s.play {
            self.heard = Listen { file: p.file.clone(), started: p.started, ..Listen::default() };
        }
        if let Some(v) = s.vis.as_deref().and_then(Vis::from_name) {
            self.vis = v;
        }
        self.deck.quantize = s.quantize.unwrap_or(true);
        self.deck.output = s.output.clone();
        self.deck.single = s.single;
        self.deck.auto_cue = s.auto_cue;
        self.deck_layout = s.deck_layout;
        self.deck.notation = s.notation.as_deref().and_then(Notation::parse).unwrap_or_default();
        self.deck.key_palette = s.key_palette.as_deref().and_then(KeyPalette::parse).unwrap_or_default();
        self.deck.bands = s.bands.as_deref().and_then(BandMode::parse);
        self.deck.end_warning = s.end_warning.unwrap_or(END_WARNING);
        self.deck.art = s.art.unwrap_or(true);
        self.deck.art_halfblocks = s.art_halfblocks;
        self.hints = s.hints.as_deref().and_then(Hints::parse).unwrap_or_default();
        self.help_hint = s.help_hint.unwrap_or(true);
        self.recent_commands = s.recent_commands.clone();
        self.intro_seen = s.intro_seen.clone();
        if let Some(v) = s.volume {
            self.set_volume(v);
        }
        if open_last_drive {
            self.preferred_root = s.root.clone();
        }
        if let (Some(root), Some(node)) = (&s.root, &s.node) {
            self.restore = Some((root.clone(), node.clone()));
        }
    }

    /// What to remember for next time: the drive, list, view, sort, volume, visualiser, panels,
    /// queue's picks and the list it plays on with.
    pub(in crate::tui) fn saved_state(&self) -> Saved {
        let l = self.loaded.as_ref();
        Saved {
            root: l.map(|l| l.root().to_path_buf()),
            node: l.map(|l| l.save_node(&l.node)),
            view: Some(self.view.title().to_string()),
            sort: self.sort,
            search_all: self.search_all,
            volume: Some(self.volume),
            vis: Some(self.vis.name().to_string()),
            details: self.show_details,
            queue_panel: self.show_queue,
            ratings: self.show_ratings,
            tags_column: self.show_tags_column,
            field_columns: self.field_columns.iter().map(|f| f.as_str().to_string()).collect(),
            theme: crate::tui::theme::chosen().map(String::from),
            color: crate::tui::theme::chosen_tier().map(|t| t.name().to_string()),
            icons: crate::tui::icons::chosen().map(|s| s.name().to_string()),
            shuffle: self.shuffle,
            repeat: Some(format!("{:?}", self.repeat).to_lowercase()),
            quantize: Some(self.deck.quantize),
            output: self.deck.output.clone(),
            single: self.deck.single,
            auto_cue: self.deck.auto_cue,
            deck_layout: self.deck_layout,
            notation: Some(self.deck.notation.name().to_string()),
            key_palette: Some(self.deck.key_palette.name().to_string()),
            bands: self.deck.bands.map(|b| b.name().to_string()),
            end_warning: Some(self.deck.end_warning),
            art: Some(self.deck.art),
            art_halfblocks: self.deck.art_halfblocks,
            hints: (self.hints != Hints::default()).then(|| self.hints.name().to_string()),
            help_hint: (!self.help_hint).then_some(false),
            recent_commands: self.recent_commands.clone(),
            intro_seen: self.intro_seen.clone(),
            mixes: self.mix.recent.clone(),
            mix_folders: self.mix.folders.clone(),
            queue_picks: self.queue_picks.items.iter().map(saved_queue_pick).collect(),
            queue_playing: self.queue_picks.playing.as_ref().map(saved_queue_pick),
            queue_at_ms: match &self.queue_picks.playing {
                Some(_) => self.current_at().as_millis() as u64 / 15_000 * 15_000,
                None => 0,
            },
            fill: self.fill,
            queue: self.saved_queue().or_else(|| self.restore_queue.clone()),
            play: (!self.heard.file.is_empty())
                .then(|| SavedPlay { file: self.heard.file.clone(), started: self.heard.started }),
        }
    }

    /// How far into the queue's current track it is: where it plays, or waits to play on from.
    fn current_at(&self) -> Duration {
        match &self.now {
            Some(_) if self.playing_queue() => self.position(),
            _ => self.resume.unwrap_or_default(),
        }
    }

    /// The queue as it's remembered: in the order it plays, at most `QUEUE_KEPT` tracks around
    /// the one it's on, and how far into that one (to the last 15 seconds, so playing along
    /// doesn't count as a change every moment).
    fn saved_queue(&self) -> Option<SavedQueue> {
        let q = &self.queue;
        if q.is_empty() || q.root.as_os_str().is_empty() {
            return None;
        }
        let len = q.order.len();
        let start = q.pos.saturating_sub(state::QUEUE_KEPT / 10).min(len.saturating_sub(state::QUEUE_KEPT));
        let end = (start + state::QUEUE_KEPT).min(len);
        // (While a pick plays, the list waits at the start of its next.)
        let at = if self.queue_picks.playing.is_some() { Duration::ZERO } else { self.current_at() };
        Some(SavedQueue {
            root: q.root.clone(),
            drive: q.drive.clone(),
            name: q.name.clone(),
            tracks: q.order[start..end].iter().map(|&i| q.track(i).file_path.clone()).collect(),
            pos: q.pos - start,
            at_ms: at.as_millis() as u64 / 15_000 * 15_000,
        })
    }

    /// Save what to remember, now (on the way out).
    pub fn save_state(&mut self) {
        if self.state_unreadable {
            return;
        }
        let saved = self.saved_state();
        state::save(&self.vault_root, &saved);
        self.saved = Some(saved);
    }

    /// Save what to remember when it has changed (checked every couple of seconds), so a crash
    /// or a killed terminal loses little.
    pub(super) fn autosave(&mut self) {
        #[cfg(feature = "account")]
        self.publish_keys();
        if self.state_unreadable || self.last_save_check.elapsed() < Duration::from_secs(2) {
            return;
        }
        self.last_save_check = Instant::now();
        let saved = self.saved_state();
        if self.saved.as_ref() != Some(&saved) {
            state::save(&self.vault_root, &saved);
            self.saved = Some(saved);
        }
    }

    /// The terminal's answers can still come after the player stopped waiting for them.
    pub(in crate::tui) fn expect_late(&mut self, answers: &Answers) {
        self.late_answers = LateAnswers::after(answers, Instant::now());
    }

    /// The queue the last run had, on the drive just read: ready to carry on with space.
    pub(super) fn restore_queue(&mut self, root: &Path) {
        let Some(q) = self.restore_queue.take_if(|q| q.root == root) else { return };
        let Some(l) = self.loaded.as_ref().filter(|_| self.now.is_none() && self.queue.is_empty()) else {
            return;
        };
        let mut pos = 0;
        let mut items = Vec::new();
        for (i, path) in q.tracks.iter().enumerate() {
            if i == q.pos {
                pos = items.len();
            }
            items.extend(l.index_of(path));
        }
        if items.is_empty() {
            return;
        }
        let pos = pos.min(items.len() - 1);
        let (library, order) = (l.library.clone(), (0..items.len()).collect());
        self.queue = Queue { order, library, items, root: q.root, drive: q.drive, pos, name: q.name };
        // (A pick to carry on with has its own place.)
        if self.queue_picks.playing.is_none() {
            self.resume = Some(Duration::from_millis(q.at_ms));
        }
    }

    /// The track space would carry on with, and from where, when nothing's playing.
    pub fn resumable(&self) -> Option<(&Track, Duration)> {
        let at = self.resume.filter(|_| self.now.is_none())?;
        Some((self.current()?.0, at))
    }
}

fn queue_pick(t: &SavedQueuePick) -> QueuePick {
    let mut c = QueuePick::new(&t.root, &t.drive, t.track.clone());
    (c.played, c.filled) = (t.played, t.filled);
    c
}

fn saved_queue_pick(t: &QueuePick) -> SavedQueuePick {
    let (root, drive, track) = (t.root.clone(), t.drive.clone(), t.track.clone());
    SavedQueuePick { root, drive, track, played: t.played, filled: t.filled }
}
