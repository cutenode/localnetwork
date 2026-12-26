//! TUI state and input handling. Drawing lives in `ui.rs`, the sidebar tree and sorting in
//! `browse.rs`, the queue in `queue_picks.rs`, and changing the drive in `edits.rs`.

mod background;
mod chrome;
mod collection_writes;
mod drives;
mod input;
mod library;
mod loaded;
mod mouse;
mod panes;
mod player;
mod playing;
mod saved;
#[cfg(feature = "account")]
mod teal;

pub(super) use background::*;
pub(super) use chrome::*;
pub(super) use collection_writes::collection_cover_items;
pub(super) use drives::*;
pub(super) use input::*;
use library::*;
pub(super) use loaded::*;
pub(super) use mouse::*;
pub(super) use playing::*;

use rustc_hash::{FxHashMap, FxHashSet};
use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::mpsc::{Receiver, Sender, channel};
use std::time::{Duration, Instant};

use locallibrary::query::{FieldName, SortKey};
use locallibrary::{DeviceInfo, api};
use loclib_waveform::analyzer::Analyzer;
use ratatui::widgets::{ListState, TableState};
use uuid::Uuid;

use super::audio::{self, Audio, Outputs};
use super::browse::SavedNode;
use super::choices::Hints;
use super::drives::{DriveKey, DriveRow};
use super::edits::{Job, Modal, Pick};
use super::queue_picks::QueuePicks;
use super::state::{self, Saved, SavedQueue};
use super::terminal::LateAnswers;
// What the test modules find through `use super::*`.
#[cfg(test)]
use {
    super::browse::{self, Category, NodeId},
    super::edits::Action,
    super::keymap::Act,
    super::keys::{Camelot, Relation},
    locallibrary::anlz::{self, PhraseKind, TrackAnalysis},
    locallibrary::fields::TrackValues,
    locallibrary::query::{Filter, SortField},
    locallibrary::vault::{ExportRecord, SnapshotInfo},
    locallibrary::watch::WatchEvent,
    locallibrary::{Ctx, Device, Error, Library, Track, Vault, paths},
    loclib_waveform::Art,
    ratatui::crossterm::event::{KeyCode, KeyEvent, KeyModifiers, MouseButton, MouseEventKind},
    ratatui::layout::Rect,
    std::path::Path,
    std::sync::{Arc, Mutex},
};

/// This build's version, which what a first run shows goes with.
pub(super) const VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum View {
    Library,
    Prepare,
    Drives,
    Mixes,
    Profile,
}

impl View {
    pub const ALL: [View; 5] = [View::Library, View::Prepare, View::Drives, View::Mixes, View::Profile];

    pub fn title(self) -> &'static str {
        match self {
            View::Library => "Library",
            View::Prepare => "Prepare",
            View::Drives => "Drives",
            View::Mixes => "Recordings",
            View::Profile => "localnetwork",
        }
    }

    /// The view a saved title names, as it was called in the run that saved it: the vault's
    /// snapshots had a view of their own, first as `History`, and these other names.
    fn from_title(s: &str) -> Option<View> {
        let s = match s {
            "History" | "Snapshots" => "Drives",
            "Mixes" => "Recordings",
            "Profile" | "Publish" => "localnetwork",
            s => s,
        };
        View::ALL.into_iter().find(|v| v.title() == s)
    }
}

/// The Drives view's panes: its list, and what the pane beside it can show.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DrivePane {
    List,
    /// The selected drive, or an export's clones.
    Info,
    Snapshots,
    /// What players recorded on the drive open in the library.
    History,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Focus {
    Drives,
    Playlists,
    Tracks,
    /// The selected track's details panel (its matches list).
    Details,
    /// The queue panel (a CDJ's TAG LIST).
    Queue,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Vis {
    Bars,
    Mirror,
    Scope,
    Deck,
}

impl Vis {
    pub fn next(self) -> Vis {
        match self {
            Vis::Bars => Vis::Mirror,
            Vis::Mirror => Vis::Scope,
            Vis::Scope => Vis::Deck,
            Vis::Deck => Vis::Bars,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Vis::Bars => "spectrum",
            Vis::Mirror => "mirror",
            Vis::Scope => "scope",
            Vis::Deck => "deck",
        }
    }

    fn from_name(s: &str) -> Option<Vis> {
        [Vis::Bars, Vis::Mirror, Vis::Scope, Vis::Deck].into_iter().find(|v| v.name() == s)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Repeat {
    Off,
    All,
    One,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Level {
    Info,
    Error,
}

/// rekordbox's collection on this computer, as the player names it.
pub const COLLECTION_NAME: &str = "rekordbox collection";

pub struct App {
    pub vault_root: PathBuf,
    pub view: View,
    pub focus: Focus,
    pub drives: Vec<DeviceInfo>,
    pub drive_state: ListState,
    pub loaded: Option<Loaded>,
    pub loading: Option<String>,
    /// Numbers library reads: only the latest one asked for is shown, however they finish.
    load: u64,
    pub playlist_state: ListState,
    pub track_state: TableState,
    pub visible: Vec<usize>,
    pub searching: bool,
    pub query: String,
    /// Search the whole drive rather than the list shown.
    pub search_all: bool,
    /// Why the filter typed in the search box doesn't read.
    pub filter_error: Option<String>,
    /// What the filter is waiting for, or did without (My Tags being read, or unreadable).
    pub filter_note: Option<String>,
    /// On a big library, the search box narrows the list once typing pauses, at this time.
    search_due: Option<Instant>,
    /// The track list's order; the list's own when `None`.
    pub sort: Option<SortKey>,
    /// Marked tracks on the open drive, by file path.
    pub marks: FxHashSet<String>,
    /// Playlists and folders marked in the tree (to pack), by path, in the order marked.
    pub list_marks: Vec<String>,
    /// Replaying edits rekordbox exported over, offered.
    pub replay_offer: Option<ReplayOffer>,
    /// Drives whose offer to replay was put away this run.
    replay_dismissed: FxHashSet<PathBuf>,
    /// The library load whose edits were last looked at for replaying.
    replay_checked: u64,
    pub queue_picks: QueuePicks,
    /// The queue panel's selected row (see [`QueuePicks::rows`]).
    pub queue_state: ListState,
    /// The played picks are shown in the queue panel, not folded into one row. For this run.
    pub queue_open: bool,
    pub show_details: bool,
    pub show_queue: bool,
    /// The track list's rating column (hidden unless asked for, or sorted by).
    pub show_ratings: bool,
    /// The track list's My Tags column.
    pub show_tags_column: bool,
    /// The track list's columns of plugins' fields (`sound.bpm`), in the order shown.
    pub field_columns: Vec<FieldName>,
    /// The fields a track's key and BPM are shown from when it has none.
    pub analyzed_roles: AnalyzedRoles,
    pub details: Option<Details>,
    pub details_state: ListState,
    /// The selected track's panels, plugins' (see `plugins::panels`).
    pub panels: super::plugins::panels::Panels,
    /// The selected track and since when, to look up its details once the selection settles.
    details_seen: Option<(u64, usize, Instant)>,
    details_asked: Option<(u64, usize)>,
    /// A details lookup that failed: not asked again while that track stays selected (one that
    /// panics on a damaged row would every tick).
    details_failed: Option<(u64, usize)>,
    pub modal: Option<Modal>,
    /// Dialogs from the background (a plan, a task's results) waiting for the one open to close.
    pub(super) waiting: VecDeque<Modal>,
    pub picking: Option<Pick>,
    /// The fixes the last check gave (plugins' and locallibrary's own), offered in the palette.
    pub fixes: Vec<super::plugins::checks::Fixing>,
    /// How the last check went (Prepare's Check and Eject steps say).
    pub checked: Option<super::drives::Checked>,
    /// What Prepare's steps say of where they stand, worked out when that changes.
    pub prepare_states: super::prepare::States,
    /// Tonight's drives as Prepare's Drives step marked them, by where they're mounted (see
    /// `tui::tonight`).
    pub tonight_marks: FxHashMap<PathBuf, bool>,
    /// A step waiting for the drives' status, which says which drives are tonight's.
    pub(super) held_step: Option<super::tonight::Held>,
    /// Where Sync stands between being asked for and its confirm.
    pub syncing: super::tonight::Syncing,
    /// Prepare's steps run as one job (`g`, `t`): each step's state, until the next job.
    pub set_run: Option<super::prepare::run::SetRun>,
    /// What the last run of Prepare's steps that went to its end did, until one of its drives is
    /// plugged in again or written to, or the next run begins (see `prepare::done`).
    pub done: Option<super::prepare::done::Done>,
    /// The exports whose player models the first run of all asked for, once each.
    pub(super) players_asked: Vec<uuid::Uuid>,
    /// The drive the last sync this run copied from, which a pack then copies from too.
    pub synced_from: Option<super::drives::DriveKey>,
    /// The keys set in `keybinds.json`, as kept (see `tui::keybinds`).
    pub keybinds: locallibrary::keybinds::Keybinds,
    /// `keybinds.json` couldn't be read: the keys are as they came, and it's never saved over.
    pub keybinds_unreadable: bool,
    /// The Keys screen, while it's open.
    pub keys: Option<super::keybinds::KeysScreen>,
    /// The feature flags on, as the vault's cache last knew them: what's behind one that's off
    /// isn't offered (see [`App::offers`]). Read again before each key's act.
    pub known: crate::gates::Known,
    /// Publishing the keys to the account.
    pub publishing: super::keybinds::Publishing,
    pub job: Option<Job>,
    /// The drive the last change that made an undo copy was made to: `u` takes it back.
    pub(super) last_undo_copy: Option<DriveKey>,
    /// Hot cues set or deleted from the pads, waiting to be written, and the one being written.
    pub(super) cue_saves: VecDeque<super::cue_saves::CueSave>,
    pub(super) cue_saving: Option<super::cue_saves::CueSave>,
    /// The playing track's beat grid while it's edited by hand (`g`), and the one being saved.
    pub(super) grid_edit: Option<super::grid_edit::GridEdit>,
    pub(super) grid_saving: Option<super::grid_edit::GridEdit>,
    /// Every mounted drive's status, role, logbook and copies (the Drives view).
    pub status: Option<Result<Vec<api::FleetDrive>, String>>,
    pub status_loading: bool,
    /// The mounted drives' exports, each with its clones (those not plugged in too): read with
    /// `status`.
    pub fleet_exports: Vec<api::FleetExport>,
    /// The vault's exports' names by id, read with the drive list (a small file) so the Drives
    /// view groups the drives under them at once.
    pub export_names: FxHashMap<Uuid, String>,
    /// The Drives view's row of a library (or of the drives of none) when that's what's selected
    /// rather than a drive.
    pub drive_header: Option<DriveRow>,
    /// rekordbox's `master.db` on this computer, when there is one: the Library view's first
    /// source, above the drives. Only the real player looks for it (see `tui::run`).
    pub collection_db: Option<PathBuf>,
    /// The collection's row is what's selected in the Library view's sources, rather than a drive.
    pub collection_row: bool,
    /// The drives holding a copy of the whole collection (`collection export`), with when it was
    /// made. The collection itself is read as it is now, so a copy is never opened in its place
    /// by default.
    pub collection_copies: FxHashMap<PathBuf, chrono::DateTime<chrono::Utc>>,
    /// `master.db` as it was when last read, and a change to it seen since, waiting for rekordbox
    /// to finish saving (see `watch_collection`).
    pub(super) collection_seen: Option<drives::CollectionStamp>,
    pub(super) collection_change: Option<(drives::CollectionStamp, Instant)>,
    last_collection_poll: Instant,
    /// Cue edits of the collection waiting to be written, and whether writes are off.
    pub collection_writes: collection_writes::CollectionWrites,
    /// How far the Library view's sources are scrolled.
    pub source_offset: usize,
    /// The Drives view's rows, scrolled.
    pub drive_rows: ListState,
    /// The Drives view's pane with focus.
    pub drive_pane: DrivePane,
    /// What's beside the Drives view's list: never `DrivePane::List`.
    pub drive_tab: DrivePane,
    /// The Drives view's details, scrolled.
    pub drive_scroll: u16,
    /// The Drives view's list of what players recorded.
    pub played: ListState,
    /// The Prepare view's list.
    pub prepare: ListState,
    pub history: Option<Result<History, String>>,
    pub history_state: TableState,
    pub profile: super::profile::ProfileTab,
    pub mix: super::mix::MixTab,
    pub audio: Option<Audio>,
    pub audio_error: Option<String>,
    /// Where it plays: the machine's outputs, or none (see `Outputs`).
    pub(super) outputs: Outputs,
    /// How loud it plays, kept while no output is open.
    pub volume: f32,
    pub now: Option<NowPlaying>,
    /// Opens the tracks played.
    opener: Opener,
    /// The next track, opened ahead of the playing one's end.
    upcoming: Option<Upcoming>,
    /// The playing track's file (for the play with this id), opened before the output it plays
    /// through: it waits for the output (see `output_ready`).
    waiting_file: Option<(u64, audio::OpenedFile)>,
    pub queue: Queue,
    /// Fill: when the queue runs out, the best match that hasn't played goes on the end of it.
    pub fill: bool,
    pub shuffle: bool,
    pub repeat: Repeat,
    pub analyzer: Analyzer,
    /// What the analyser is fed: the playing output's latest samples.
    pub tap_reader: audio::TapReader,
    /// Hot cue pads and the rest of what the deck does (see `deck.rs`).
    pub deck: super::deck::Deck,
    pub vis: Vis,
    pub deck_secs: f64,
    /// Colour of the cue the playhead last crossed, and when.
    flash: Option<([u8; 3], Instant)>,
    /// The terminal says it draws sixels.
    pub sixel: bool,
    /// What's been read of cover art.
    pub covers: super::art::Covers,
    /// What's been played since the player started, by file path: dimmed in the library.
    pub played_tracks: FxHashSet<String>,
    /// The play of the track playing, and how long it's been heard for.
    heard: Listen,
    pub transitions: super::transitions::Transitions,
    /// What's kept of the playing track's waveforms between frames.
    pub waves: super::ui::DeckWaves,
    /// Keeps the terminal's late answers out of the keys.
    late_answers: LateAnswers,
    last_pos_ms: f64,
    /// Player mode: the Library view shows the deck in place of its panes. Saved as it was.
    pub deck_layout: bool,
    /// The tab player mode was opened from, to go back to when it closes.
    pub player_from: Option<View>,
    /// Browse is open over player mode: the panes are back until a track's loaded.
    pub browsing: bool,
    /// Player mode: the pick among the tracks that mix into the playing one, to play next.
    pub next_pick: ListState,
    pub help: bool,
    /// The help's row selected, among those `help_query` leaves.
    pub help_row: usize,
    /// What's been typed in the help.
    pub help_query: String,
    /// The latest message, in the footer: an info for a few seconds (see `reading_time`), an
    /// error until esc dismisses it or another view is shown.
    pub toast: Option<(String, Level, Instant)>,
    /// An error a newer message came after before it was dismissed: still shown, above it.
    pub held: Option<String>,
    /// Every message since starting, oldest first (the last `LOG`), shown by messages (in `:`).
    pub log: VecDeque<(String, Level, Instant)>,
    pub show_log: bool,
    pub log_scroll: u16,
    /// When esc was pressed with marks to clear: a second esc soon after clears them.
    clear_marks_armed: Option<Instant>,
    /// When ctrl-c was pressed: a second ctrl-c soon after quits.
    quit_armed: Option<Instant>,
    /// How much the footer says.
    pub hints: Hints,
    /// With no hints, the footer still says `? help`.
    pub help_hint: bool,
    /// The palette's commands run lately, newest first, by name.
    pub recent_commands: Vec<String>,
    /// The first-run line is up, until a key or a click.
    pub intro: bool,
    /// The version that last showed that line. Test apps start as if theirs had.
    pub(super) intro_seen: Option<String>,
    /// The empty state's next step selected.
    pub steps: ListState,
    /// The queue's track was this far in when the last run ended: space carries on from there.
    pub resume: Option<Duration>,
    /// The queue the last run had, until its drive's export is read.
    restore_queue: Option<SavedQueue>,
    /// Where to seek to once the track being opened is playing.
    pub(super) pending_seek: Option<Duration>,
    /// The track being opened is to wait, paused, once it's open.
    start_paused: bool,
    /// Tracks in a row the queue moved past because they wouldn't play.
    failed_in_row: usize,
    /// What was saved last, and when it was last checked for changes.
    saved: Option<Saved>,
    /// The saved state couldn't be read at startup: this run leaves its file alone.
    state_unreadable: bool,
    last_save_check: Instant,
    pub areas: Areas,
    pub started: Instant,
    pub quit: bool,
    /// Asked to quit while the drive was being written: quit once the write is done.
    pub quit_after_write: bool,
    /// Said on the terminal after the screen is put back (how a write that ended the run went).
    pub exit_message: Option<String>,
    /// Drives opened by path that aren't mounted volumes (a folder holding an export).
    pub(super) extra_roots: Vec<PathBuf>,
    /// Look at no drives but those it's given: the mounted ones aren't listed, nor their status
    /// read (tests, which mustn't touch the machine's drives).
    offline: bool,
    /// Whether the drive list has been read: the first read announces nothing.
    listed: bool,
    /// Notices drives coming and going: a poll that finds any reads the list again.
    watcher: Watcher,
    /// What plugins suggested, to review from the palette, oldest first, as the vault keeps it
    /// (see [`locallibrary::plugin::keep_suggested`]).
    pub(super) suggested: Vec<locallibrary::plugin::PluginNotice>,
    /// The marks of suggestions reviewed or dismissed that the vault may still keep: what's kept
    /// is told the player after each change, and one told before the vault forgot them leaves
    /// them out.
    pub(super) forgetting: Vec<u64>,
    drives_in_flight: bool,
    /// Read the drives again when the read in flight finishes (asked for while it ran).
    drives_again: bool,
    /// A poll of the volumes is under way (a mount whose `stat` hangs mustn't pile them up).
    volumes_in_flight: bool,
    /// The last poll of the volumes failed: the next failure in a row isn't said again.
    volumes_failing: bool,
    last_volume_poll: Instant,
    last_tick: Instant,
    last_seek: Instant,
    /// A drag along player mode's zoomed waveform, under way.
    zoom_drag: Option<ZoomDrag>,
    /// When a row was last clicked, and which. Only a click on that same row soon after is a
    /// second click.
    last_click: Option<(Instant, ClickedRow)>,
    rng: u64,
    next_id: u64,
    /// The drive the last run had open: opened first when it's plugged in.
    preferred_root: Option<PathBuf>,
    /// The list the last run showed on that drive.
    restore: Option<(PathBuf, SavedNode)>,
    tx: Sender<Msg>,
    rx: Receiver<Msg>,
}

impl App {
    pub fn new(vault_root: PathBuf, drive: Option<String>) -> App {
        let read = state::load(&vault_root);
        let mut app = App::blank(vault_root, None);
        app.state_unreadable = read.is_none();
        let saved = read.unwrap_or_default();
        app.offline = false;
        app.transitions.enabled = true;
        app.outputs = Outputs::from_env();
        app.apply_saved(&saved, drive.is_none());
        // Who's signed in, for the status line: a small file.
        app.profile.account.load(&app.vault_root);
        // The output picked last time, else (unplugged, say) the default.
        app.open_output();
        app.known = crate::gates::Known::read(&app.vault_root);
        if let Some(v) =
            saved.view.as_deref().and_then(View::from_title).filter(|v| app.offers(super::keymap::Act::ShowView(*v)))
        {
            app.set_view(v);
        }
        app.saved = Some(saved);
        if let Some(spec) = drive
            && let Err(e) = app.open_drive(&spec)
        {
            app.toast(e, Level::Error);
        }
        app.refresh_drives();
        app
    }

    /// An app with nothing open, no background work started and no output devices (see
    /// `Outputs`): what the tests use.
    pub(super) fn blank(vault_root: PathBuf, audio: Option<Audio>) -> App {
        // A test's app never sends the browser of whoever runs it anywhere, or reads their drives
        // or rekordbox's collection.
        #[cfg(all(test, debug_assertions))]
        locallibrary::opener::never_open();
        #[cfg(test)]
        testing::no_drives_or_collection();
        let (tx, rx) = channel();
        let seed =
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(1, |d| d.as_nanos() as u64);
        App {
            vault_root,
            view: View::Library,
            focus: Focus::Tracks,
            drives: Vec::new(),
            drive_state: ListState::default(),
            loaded: None,
            loading: None,
            load: 0,
            playlist_state: ListState::default().with_selected(Some(0)),
            track_state: TableState::default(),
            visible: Vec::new(),
            searching: false,
            query: String::new(),
            search_all: false,
            filter_error: None,
            filter_note: None,
            search_due: None,
            sort: None,
            marks: FxHashSet::default(),
            list_marks: Vec::new(),
            replay_offer: None,
            replay_dismissed: FxHashSet::default(),
            replay_checked: 0,
            queue_picks: QueuePicks::default(),
            queue_state: ListState::default(),
            queue_open: false,
            show_details: false,
            show_queue: false,
            show_ratings: false,
            show_tags_column: false,
            field_columns: Vec::new(),
            analyzed_roles: AnalyzedRoles::default(),
            details: None,
            details_state: ListState::default(),
            panels: Default::default(),
            details_seen: None,
            details_asked: None,
            details_failed: None,
            modal: None,
            waiting: VecDeque::new(),
            picking: None,
            fixes: Vec::new(),
            checked: None,
            prepare_states: Default::default(),
            tonight_marks: Default::default(),
            held_step: None,
            syncing: Default::default(),
            set_run: None,
            done: None,
            players_asked: Vec::new(),
            synced_from: None,
            keybinds: Default::default(),
            keybinds_unreadable: false,
            keys: None,
            known: Default::default(),
            publishing: Default::default(),
            job: None,
            last_undo_copy: None,
            cue_saves: VecDeque::new(),
            cue_saving: None,
            grid_edit: None,
            grid_saving: None,
            status: None,
            status_loading: false,
            fleet_exports: Vec::new(),
            export_names: FxHashMap::default(),
            drive_header: None,
            collection_db: None,
            collection_row: false,
            collection_copies: FxHashMap::default(),
            collection_seen: None,
            collection_change: None,
            last_collection_poll: Instant::now(),
            collection_writes: Default::default(),
            source_offset: 0,
            drive_rows: ListState::default(),
            drive_pane: DrivePane::List,
            drive_tab: DrivePane::Info,
            drive_scroll: 0,
            played: ListState::default().with_selected(Some(0)),
            prepare: ListState::default().with_selected(Some(0)),
            history: None,
            history_state: TableState::default(),
            profile: super::profile::ProfileTab::new(tx.clone()),
            mix: super::mix::MixTab::new(tx.clone()),
            volume: audio.as_ref().map_or(0.8, Audio::volume),
            audio,
            audio_error: None,
            outputs: Outputs::NONE,
            now: None,
            opener: Opener::default(),
            upcoming: None,
            waiting_file: None,
            queue: Queue::default(),
            fill: false,
            shuffle: false,
            repeat: Repeat::Off,
            analyzer: Analyzer::default(),
            tap_reader: Default::default(),
            deck: Default::default(),
            vis: Vis::Bars,
            deck_secs: 8.0,
            flash: None,
            sixel: false,
            covers: Default::default(),
            played_tracks: FxHashSet::default(),
            heard: Listen::default(),
            transitions: Default::default(),
            waves: Default::default(),
            late_answers: LateAnswers::default(),
            last_pos_ms: 0.0,
            deck_layout: false,
            player_from: None,
            browsing: false,
            next_pick: ListState::default(),
            help: false,
            help_row: 0,
            help_query: String::new(),
            toast: None,
            held: None,
            log: VecDeque::new(),
            show_log: false,
            log_scroll: 0,
            clear_marks_armed: None,
            quit_armed: None,
            hints: Hints::default(),
            help_hint: true,
            recent_commands: Vec::new(),
            intro: false,
            intro_seen: Some(VERSION.to_string()),
            steps: ListState::default().with_selected(Some(0)),
            resume: None,
            restore_queue: None,
            pending_seek: None,
            start_paused: false,
            failed_in_row: 0,
            saved: None,
            state_unreadable: false,
            last_save_check: Instant::now(),
            areas: Areas::default(),
            started: Instant::now(),
            quit: false,
            quit_after_write: false,
            exit_message: None,
            extra_roots: Vec::new(),
            offline: true,
            listed: false,
            watcher: Watcher::default(),
            suggested: Vec::new(),
            forgetting: Vec::new(),
            drives_in_flight: false,
            drives_again: false,
            volumes_in_flight: false,
            volumes_failing: false,
            last_volume_poll: Instant::now(),
            last_tick: Instant::now(),
            last_seek: Instant::now(),
            zoom_drag: None,
            last_click: None,
            rng: seed | 1,
            next_id: 1,
            preferred_root: None,
            restore: None,
            tx,
            rx,
        }
    }

    /// For tests: an app showing `lib` as the drive at `root` (any folder), with no audio and
    /// no background polling.
    #[cfg(test)]
    pub(super) fn with_library(root: &Path, lib: Library) -> App {
        let mut app = App::blank(root.join("vault"), None);
        // The volumes are polled only when a test asks: a poll (once a second of the clock, as
        // the background is waited for) takes a folder with no export for an unplugged drive, so
        // a test slowed past a second by a loaded machine would find its drive gone.
        app.last_volume_poll = testing::just_now();
        let device = Device::open(root).unwrap();
        let root = device.root().to_path_buf();
        app.install(root, Loaded::prepare(device, lib));
        // Browse's menu counts each category as the background works it out: here at once, so
        // what a test draws doesn't depend on when that comes.
        let l = app.loaded.as_mut().unwrap();
        for c in crate::tui::browse::Category::ALL {
            l.ensure_groups(c);
        }
        l.rebuild_tree();
        app
    }
}

#[cfg(test)]
mod props;

#[cfg(test)]
pub(super) mod testing;

#[cfg(test)]
mod tests;
