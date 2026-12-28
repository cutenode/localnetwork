//! Changing the drive from the player, always opt-in: an actions menu (`e`, or right-click) for
//! the marked or selected tracks, the playlist in view and the queue (plugins' commands and
//! operations for tracks or a playlist last);
//! the prompts and playlist picking some actions need; and the job every write goes through: plan
//! it in the background, show the plan and wait for a yes (a change `u` takes back whole needs none:
//! see [`Confirm::reversible`]), apply exactly that plan (the library backs the drive up first, and
//! refuses if the drive changed since), then read the drive again, keeping the view. Any kind of
//! plan goes through the same dialog ([`AnyPlanned`]); playlist and track edits show in detail.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Sender;
use std::time::{Duration, Instant};

use locallibrary::api::{self, EditRequest, JobPlan, JobReport};
use locallibrary::collection_export::{CollectionExportOptions, CollectionExportPlan};
use locallibrary::collection_write::CollectionWrite;
use locallibrary::cue_edit::CuePlan;
use locallibrary::edit::{Edit, EditOptions, EditPlan};
use locallibrary::model::TrackColor;
use locallibrary::model::TrackFields;
use locallibrary::op::{AnyPlanned, Planned};
use locallibrary::pack::PackOptions;
use locallibrary::plugin::{PluginCommand, PluginExport, WRITE_ANALYZED};
use locallibrary::progress::{Event, Phase, Progress, Scope as Within};
use locallibrary::query::{SortKey, TrackSelector};
use locallibrary::{CancelToken, Ctx, Error};
use loclib_plugin::Where;
use ratatui::crossterm::event::{KeyCode, KeyEvent};
use ratatui::widgets::ListState;

use super::app::{App, Focus, Level, Msg, UNDO_HINT, View, edit_line, scrolled, step_list};
use super::browse::{self, COLOURS, Category, NodeId, colour_name, sort_label, sort_spec};
use super::drives::{After, Report};
use super::keymap::{self, Act, Scope, dialogs};
use crate::output::plural;

// ---------------------------------------------------------------------------------------------
// Edits
// ---------------------------------------------------------------------------------------------

/// Tracks by their audio files, which stay put when the drive is read again (ids don't).
fn selector(paths: &[String]) -> TrackSelector {
    TrackSelector::paths(paths.iter().cloned())
}

pub fn set_rating(paths: &[String], stars: u8) -> Edit {
    Edit::EditTracks { tracks: selector(paths), fields: TrackFields { rating: Some(stars), ..Default::default() } }
}

pub fn set_colour(paths: &[String], colour: Option<TrackColor>) -> Edit {
    let name = colour.map_or("none", colour_name).to_string();
    Edit::EditTracks { tracks: selector(paths), fields: TrackFields { color: Some(name), ..Default::default() } }
}

pub fn add_to(playlist: &str, paths: &[String]) -> Edit {
    Edit::AddTracks {
        playlist: playlist.to_string(),
        tracks: selector(paths),
        position: None,
        sort: None,
        allow_repeats: false,
    }
}

pub fn remove_from(playlist: &str, paths: &[String]) -> Edit {
    Edit::RemoveTracks { playlist: playlist.to_string(), tracks: Some(selector(paths)), positions: Vec::new() }
}

/// A new playlist (or folder) at `path`, filled with `with`.
pub fn create(path: &str, folder: bool, with: &[String]) -> Vec<Edit> {
    let mut edits = vec![Edit::CreatePlaylist { path: path.to_string(), folder }];
    if !with.is_empty() {
        edits.push(add_to(path, with));
    }
    edits
}

pub fn rename(playlist: &str, name: &str) -> Edit {
    Edit::RenamePlaylist { playlist: playlist.to_string(), name: name.to_string() }
}

pub fn delete(playlist: &str) -> Edit {
    Edit::DeletePlaylist { playlist: playlist.to_string(), with_tracks: false }
}

pub fn sort(playlist: &str, by: SortKey) -> Edit {
    Edit::SortPlaylist { playlist: playlist.to_string(), by: sort_spec(by) }
}

/// A playlist path as typed (`Sets/2026/Friday`): trimmed, with no empty parts.
pub fn clean_path(s: &str) -> Option<String> {
    let parts: Vec<&str> = s.trim().trim_start_matches('/').split('/').map(str::trim).collect();
    parts.iter().all(|p| !p.is_empty()).then(|| parts.join("/"))
}

/// The last part of a playlist path, for short labels.
fn leaf(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

// ---------------------------------------------------------------------------------------------
// The actions menu
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    QueueAdd,
    RatingMenu,
    Rate(u8),
    ColourMenu,
    Colour(Option<TrackColor>),
    AddToPlaylist,
    NewPlaylistWith,
    RemoveFromList,
    SortList,
    NewPlaylist,
    NewFolder,
    Rename,
    Delete,
    SaveQueue,
    ClearQueue,
    /// Replay the edits rekordbox exported over.
    Replay,
    /// Bring back a playlist from a snapshot.
    Restore,
    /// Give the tracks a My Tag, or take one off.
    Tag,
    /// Play the tracks next, before the queue's other picks.
    PlayNext,
    /// A plugin's command or operation, by the plugin's id and its name.
    Plugin(&'static str, &'static str),
    /// Fetch what plugins' providers of a kind find for the tracks.
    Fetch(loclib_plugin::ProviderKind),
    /// Keep the track's collaboration together as one artist, or count it for each (the DJ's
    /// choice, in the vault: tags aren't changed).
    Collab,
}

/// What had focus when a menu opened, whose actions come first.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Selected {
    #[default]
    Tracks,
    /// A playlist or folder in the sidebar.
    List,
    Queue,
}

/// What an action works on, captured when the menu opens so moving about afterwards (picking a
/// playlist, say) doesn't change it.
#[derive(Debug, Clone, Default)]
pub struct Target {
    pub root: PathBuf,
    /// Device paths of the tracks: the marked ones, else the selected one, in list order.
    pub tracks: Vec<String>,
    /// "3 marked tracks", or the track's name.
    pub what: String,
    /// The playlist shown in the track list, by path.
    pub list: Option<String>,
    /// The playlist or folder selected in the sidebar (the one shown, from elsewhere), by path.
    pub node: Option<(String, bool)>,
    /// The folder new playlists go in, by path ("" for the top level).
    pub folder: String,
    pub sort: Option<SortKey>,
    /// The queue's tracks on this drive, for saving it as a playlist.
    pub in_queue: Vec<String>,
    /// How many tracks the queue holds in all.
    pub queue_total: usize,
    /// The drive was unplugged.
    pub stale: bool,
    /// It's rekordbox's collection, which isn't written.
    pub collection: bool,
    pub selected: Selected,
    /// The one track's collaboration (`A & B`), and whether it counts for each act now.
    pub collab: Option<(String, bool)>,
}

pub struct MenuItem {
    /// Its letter (see [`keymap::letters`]).
    pub key: String,
    pub label: String,
    pub action: Action,
    /// Why it can't be done here, if it can't.
    pub unavailable: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Sub {
    Rating,
    Colour,
}

pub struct Menu {
    pub items: Vec<MenuItem>,
    pub state: ListState,
    pub target: Target,
    /// Picking a rating or colour.
    pub sub: Option<Sub>,
    pub sub_state: ListState,
    /// Opened with the mouse here, rather than in the middle.
    pub at: Option<(u16, u16)>,
    /// What's typed after `/`, narrowing the items to those it matches.
    pub query: Option<String>,
}

impl Menu {
    pub fn new(target: Target, at: Option<(u16, u16)>) -> Menu {
        let items = menu_items(&target);
        let first = items.iter().position(|i| i.unavailable.is_none()).unwrap_or(0);
        Menu {
            items,
            state: ListState::default().with_selected(Some(first)),
            target,
            sub: None,
            sub_state: ListState::default(),
            at,
            query: None,
        }
    }

    /// The choices of the rating or colour picker.
    pub fn sub_items(sub: Sub) -> Vec<Action> {
        match sub {
            Sub::Rating => (0..=5).rev().map(Action::Rate).collect(),
            Sub::Colour => std::iter::once(None).chain(COLOURS.map(Some)).map(Action::Colour).collect(),
        }
    }

    /// The items shown (indexes into `items`): all of them, or those the filter matches, best first.
    pub fn visible(&self) -> Vec<usize> {
        let Some(query) = &self.query else { return (0..self.items.len()).collect() };
        let mut scored: Vec<(i32, usize)> = (self.items.iter().enumerate())
            .filter_map(|(i, it)| super::palette::fuzzy(query, &it.label).map(|s| (s, i)))
            .collect();
        scored.sort_by_key(|&(s, i)| (std::cmp::Reverse(s), i));
        scored.into_iter().map(|(_, i)| i).collect()
    }

    /// Narrow the items to `query` (`None`: show them all again), selecting the first.
    pub fn filter(&mut self, query: Option<String>) {
        self.query = query;
        let any = !self.visible().is_empty();
        self.state.select(any.then_some(0));
    }
}

/// Why nothing but cues is changed in rekordbox's collection from here.
pub const COLLECTION_READ_ONLY: &str =
    "rekordbox's collection takes only cue edits here: export it to a drive to edit the rest";

pub fn menu_items(t: &Target) -> Vec<MenuItem> {
    let item = |key: &str, label: String, action, unavailable: Option<String>| MenuItem {
        key: key.to_string(),
        label,
        action,
        unavailable,
    };
    let because = |cond: bool, why: &str| cond.then(|| why.to_string());
    let stale = because(t.collection, COLLECTION_READ_ONLY).or(because(t.stale, "the drive was unplugged"));
    let no_tracks = because(t.tracks.is_empty(), "no track selected");
    let tracks = stale.clone().or(no_tracks.clone());
    let list = t.list.as_deref();
    let not_list = because(list.is_none(), "the list shown isn't a playlist");
    let node_name =
        t.node.as_ref().map(|(p, folder)| format!("{} {}", if *folder { "folder" } else { "playlist" }, leaf(p)));
    let no_node = because(t.node.is_none(), "select a playlist or folder");
    let into = if t.folder.is_empty() { String::new() } else { format!(" in {}", leaf(&t.folder)) };
    let items: Vec<MenuItem> = vec![
        item("a", "add to the queue".into(), Action::QueueAdd, no_tracks.clone()),
        item("q", keymap::name(Act::QueueNext).into(), Action::PlayNext, no_tracks),
        item("0-5", "set the rating…".into(), Action::RatingMenu, tracks.clone()),
        item("c", "set the colour…".into(), Action::ColourMenu, tracks.clone()),
        item("t", "give them a My Tag (or take one off)…".into(), Action::Tag, tracks.clone()),
        item("p", "add to a playlist…".into(), Action::AddToPlaylist, tracks.clone()),
        item("n", "new playlist with them…".into(), Action::NewPlaylistWith, tracks.clone()),
        item(
            "x",
            format!("remove from {}", list.map_or("this playlist", leaf)),
            Action::RemoveFromList,
            tracks.or(not_list.clone()),
        ),
        item(
            "s",
            match (list, t.sort) {
                (Some(p), Some(k)) => {
                    format!(
                        "sort {} by {} {} on the drive",
                        leaf(p),
                        sort_label(k.field),
                        if k.descending { "↓" } else { "↑" }
                    )
                }
                _ => "sort this playlist on the drive".into(),
            },
            Action::SortList,
            stale
                .clone()
                .or(not_list)
                .or(because(t.sort.is_none(), "sort the list first (click a column, or sort in :)")),
        ),
        item("l", format!("new playlist{into}…"), Action::NewPlaylist, stale.clone()),
        item("f", format!("new folder{into}…"), Action::NewFolder, stale.clone()),
        item(
            "r",
            format!("rename {}…", node_name.as_deref().unwrap_or("playlist")),
            Action::Rename,
            stale.clone().or(no_node.clone()),
        ),
        item(
            "d",
            format!("delete {}…", node_name.as_deref().unwrap_or("playlist")),
            Action::Delete,
            stale.clone().or(no_node),
        ),
        item(
            "w",
            "save the queue as a playlist…".into(),
            Action::SaveQueue,
            stale.clone().or(because(t.in_queue.is_empty(), "the queue has nothing from this drive")),
        ),
        item("z", "clear the queue".into(), Action::ClearQueue, because(t.queue_total == 0, "the queue is empty")),
        item(
            "b",
            format!("bring back {} from a snapshot…", node_name.as_deref().unwrap_or("a playlist")),
            Action::Restore,
            stale.clone(),
        ),
        item("y", keymap::name(Act::Replay).into(), Action::Replay, stale.clone()),
        // The vault's choice, not the drive's: it works on rekordbox's collection and unplugged.
        match &t.collab {
            Some((c, true)) => item("&", format!("keep {c} together as one artist"), Action::Collab, None),
            Some((c, false)) => item("&", format!("count {c} for each artist"), Action::Collab, None),
            None => item(
                "&",
                "count a collaboration for each artist…".into(),
                Action::Collab,
                Some(match t.tracks.len() {
                    1 => "its artist isn't a collaboration (A & B, A x B)".into(),
                    _ => "select one track".into(),
                }),
            ),
        },
    ]
    .into_iter()
    .chain(super::plugins::offered(true, &[Where::Track, Where::Playlist]).into_iter().map(|o| {
        // What it works on here: the tracks, or the playlist (not a folder).
        let on_tracks = o.offered.contains(&Where::Track) && !t.tracks.is_empty();
        let on_list = o.offered.contains(&Where::Playlist) && t.node.as_ref().is_some_and(|(_, folder)| !folder);
        let nothing = match o.offered.contains(&Where::Track) {
            true => "no track selected",
            false => "select a playlist",
        };
        let unavailable = stale.clone().or(o.unavailable).or(because(!on_tracks && !on_list, nothing));
        item("", o.label, Action::Plugin(o.plugin, o.name), unavailable)
    }))
    .chain(super::plugins::providers::fetches(true).into_iter().map(|(kind, label, _, why)| {
        let unavailable = stale.clone().or(why).or(because(t.tracks.is_empty(), "no track selected"));
        item("", label, Action::Fetch(kind), unavailable)
    }))
    .collect();
    // What the selection is comes first, so enter on the menu as it opens does the likeliest thing.
    let first: &[Action] = match t.selected {
        Selected::Tracks => &[],
        Selected::List => &[Action::Rename, Action::NewPlaylist, Action::NewFolder, Action::Delete, Action::Restore],
        Selected::Queue => &[Action::SaveQueue, Action::ClearQueue],
    };
    let mut items = items;
    items.sort_by_key(|i| first.iter().position(|a| *a == i.action).unwrap_or(first.len()));
    let came: Vec<(Act, String)> = items.iter().map(|i| (act_of(i.action), i.key.clone())).collect();
    for (item, letter) in items.iter_mut().zip(keymap::letters(&came)) {
        item.key = letter;
    }
    items
}

/// The keymap's act for one of the library's actions: the one it duplicates, where it does.
fn act_of(a: Action) -> Act {
    match a {
        Action::QueueAdd => Act::QueueAdd,
        Action::PlayNext => Act::QueueNext,
        Action::SaveQueue => Act::QueueSave,
        Action::ClearQueue => Act::QueueClear,
        Action::Replay => Act::Replay,
        Action::Restore => Act::RestorePlaylist,
        Action::Tag => Act::Tag,
        Action::Plugin(plugin, name) => Act::Plugin(plugin, name),
        a => Act::Edit(a),
    }
}

// ---------------------------------------------------------------------------------------------
// Prompts, confirmations, picking
// ---------------------------------------------------------------------------------------------

pub enum PromptFor {
    NewPlaylist {
        with: Vec<String>,
    },
    NewFolder,
    Rename {
        playlist: String,
    },
    SaveQueue {
        tracks: Vec<String>,
    },
    /// The queue's tracks, saved as the playlist typed and then packed onto `target`.
    QueuePicksForPack {
        tracks: Vec<String>,
        target: PathBuf,
    },
    /// The queue's tracks from rekordbox's collection (their ids), packed onto the prompt's drive
    /// as the playlist typed.
    QueueForPack {
        tracks: Vec<u32>,
    },
    /// A folder holding an export, to open.
    OpenFolder,
    /// Whose keys to import, by handle or DID.
    #[cfg(feature = "account")]
    KeysFrom,
    /// The folder to look in for tracks' missing files (none: the drive alone), or with `upgrade`
    /// for lossless files of lossy tracks (see `tui::cli`).
    LookIn {
        upgrade: bool,
    },
    /// A new My Tag (`Category/Tag`) for these tracks.
    NewTag {
        tracks: Vec<String>,
    },
    /// Where to write the list shown.
    ExportList {
        list: super::drives::ExportOf,
    },
    /// Where the playlist a rule fills goes.
    SmartRule {
        filter: String,
        sort: Option<String>,
    },
}

/// A line of text typed in the footer, like the search box.
pub struct Prompt {
    pub label: String,
    pub text: String,
    pub purpose: PromptFor,
    pub root: PathBuf,
}

/// A plan waiting for a yes.
pub struct Confirm {
    pub root: PathBuf,
    pub drive: String,
    pub plan: Box<dyn AnyPlanned>,
    pub scroll: u16,
    /// When it appeared: the plan arrives in the background, so keys pressed just then (enter to
    /// play a track, a y typed in the search box) weren't meant for it.
    pub shown: Instant,
    /// What comes next once it's made.
    pub after: Option<After>,
}

impl Confirm {
    /// The plan, when it's a playlist and track edit (shown in detail).
    pub fn edit(&self) -> Option<&EditPlan> {
        self.plan.as_any().downcast_ref::<Planned<EditPlan>>().map(|p| &p.plan)
    }

    /// The plan, when it's a plugin's export (shown in detail).
    pub fn export(&self) -> Option<&Planned<PluginExport>> {
        self.plan.as_any().downcast_ref::<Planned<PluginExport>>()
    }

    /// The plan, when it's a plugin's command planned first (its files shown).
    pub fn command(&self) -> Option<&Planned<PluginCommand>> {
        self.plan.as_any().downcast_ref::<Planned<PluginCommand>>()
    }

    /// The plan, when it's undoing (shown in detail).
    pub fn undo(&self) -> Option<&api::UndoPlan> {
        self.plan.as_any().downcast_ref::<Planned<api::UndoPlan, bool>>().map(|p| &p.plan)
    }

    /// Whether `u` takes all of it back, so asking first would add nothing: the player's own
    /// track and playlist edits (the library backs the drive up before them or fails) on the one
    /// drive, with nothing in the plan to read. Tracks, files or history lists going, a warning, a
    /// guard, other clones, and what a plugin plans are all still asked about.
    pub fn reversible(&self) -> bool {
        if let Some(p) = self.plan.as_any().downcast_ref::<Planned<CuePlan>>() {
            // A cue set or deleted from the pads: undone from its undo copy, as a CDJ asks nothing.
            return p.plan.fits
                && self.after.is_none()
                && p.blocked.is_none()
                && p.warnings.is_empty()
                && p.clones.is_empty();
        }
        let Some(p) = self.plan.as_any().downcast_ref::<Planned<EditPlan>>() else { return false };
        let plan = &p.plan;
        let loses = !plan.files.is_empty() || !plan.tracks_removed.is_empty() || plan.history_removed > 0;
        // Writing what an analyzer worked out, as analysing was asked to: where tracks have none.
        (p.operation == "edit" || p.operation == WRITE_ANALYZED)
            && !loses
            && plan.fits
            && self.after.is_none()
            && p.blocked.is_none()
            && p.warnings.is_empty()
            && p.clones.is_empty()
    }
}

/// What applying a plan came to.
pub struct Applied {
    /// The plan's operation: `edit`, `pack`...
    pub operation: String,
    /// Its report, as `*.apply` answers over RPC (a set's job: null, and `job` holds it).
    pub report: serde_json::Value,
    pub job: Option<JobReport>,
}

/// How long a confirmation ignores keys after appearing.
const SETTLE: Duration = Duration::from_millis(400);

pub enum Modal {
    Menu(Menu),
    Prompt(Prompt),
    Confirm(Confirm),
    /// A yes/no question about something that doesn't touch the drive, and what a yes does.
    Ask(String, Box<dyn FnOnce(&mut App)>),
    /// A question both of whose answers do something (see [`Either`]).
    Either(Either),
    /// A list to choose from by typing: the command palette, or an answer an action needs.
    Pick(super::palette::Picker),
    /// Results to read (a check's, a plugin's command's).
    Report(Report),
    /// A plugin's params to fill in.
    Form(super::form::Form),
    /// What's running (see `jobs`).
    Jobs(ListState),
}

/// A question whose no is an answer too, not only a way out: analyse and write what it works
/// out, or only analyse. Esc does neither.
pub struct Either {
    pub question: String,
    /// What y and n are hinted as doing.
    pub yes: &'static str,
    pub no: &'static str,
    /// What the answer does: y's (true) or n's.
    pub then: Answered,
}

/// What an [`Either`]'s answer does, told which it was.
pub type Answered = Box<dyn FnOnce(&mut App, bool)>;

/// Choosing the playlist to add tracks to, in the sidebar.
pub struct Pick {
    pub target: Target,
    /// Where focus goes back to afterwards.
    pub focus: Focus,
    /// What the sidebar listed and the row selected there, to go back to afterwards (none:
    /// leave it where the pick ends).
    pub sidebar: Option<(NodeId, Option<usize>)>,
}

// ---------------------------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------------------------

/// Planning or applying an edit, in the background.
pub struct Job {
    pub id: u64,
    pub label: String,
    pub detail: String,
    pub cancel: CancelToken,
    /// Applying (rather than planning).
    pub writing: bool,
    /// The databases are being written: too late to stop.
    pub committed: bool,
    /// What a cancel is told then.
    pub too_late: &'static str,
    pub started: Instant,
    /// The drives a write changes, read again once it's done.
    pub touched: Vec<PathBuf>,
    /// What comes next once the change is made.
    pub after: Option<After>,
}

const TOO_LATE: &str = "writing the drive: too late to stop";

/// What a background task hands back, to finish on the UI thread.
pub type Done = Box<dyn FnOnce(&mut App) + Send>;

/// Turns the library's progress events into a line for the header, and passes a cancel on to the
/// job only until it starts writing, so a cancelled edit never stops halfway.
struct Reporter {
    tx: Sender<Msg>,
    job: u64,
    outer: CancelToken,
    inner: CancelToken,
    committed: AtomicBool,
    /// The phase under way, and when the status line was last told.
    state: Mutex<(String, Option<Instant>)>,
}

impl Reporter {
    fn new(tx: Sender<Msg>, job: u64, outer: CancelToken, inner: CancelToken) -> Reporter {
        Reporter { tx, job, outer, inner, committed: AtomicBool::new(false), state: Mutex::new((String::new(), None)) }
    }
}

fn phase_name(p: Phase) -> &'static str {
    match p {
        Phase::Scan => "scanning",
        Phase::Hash => "hashing",
        Phase::Copy => "copying",
        Phase::Write => "writing the databases",
        Phase::Delete => "deleting files",
        Phase::Verify => "verifying",
        Phase::Format => "formatting",
        Phase::Analyze => "analyzing",
        Phase::Upload => "uploading",
        Phase::Measure => "timing the drive",
        // Mix identification's phases (edits don't run them), and any newer.
        _ => "working",
    }
}

impl Progress for Reporter {
    fn on_event(&self, e: &Event) {
        let mut state = self.state.lock().unwrap_or_else(|p| p.into_inner());
        let (detail, now) = match e {
            Event::PhaseStart { phase, .. } => {
                if matches!(phase, Phase::Write | Phase::Delete) {
                    self.committed.store(true, Ordering::SeqCst);
                }
                state.0 = phase_name(*phase).to_string();
                (state.0.clone(), true)
            }
            Event::Item { path, .. } => (format!("{} · {}", state.0, leaf(path)), false),
            _ => (String::new(), false),
        };
        let committed = self.committed.load(Ordering::SeqCst);
        if !committed && self.outer.is_cancelled() {
            self.inner.cancel();
        }
        if detail.is_empty() || !(now || state.1.is_none_or(|t| t.elapsed() > Duration::from_millis(80))) {
            return;
        }
        state.1 = Some(Instant::now());
        let _ = self.tx.send(Msg::Progress { job: self.job, detail, committed });
    }

    /// Between a job's steps nothing is half written: a cancel asked for during the last step
    /// stops the next.
    fn on_step(&self, scope: &Within) {
        let Some(step) = scope.step else { return };
        self.committed.store(false, Ordering::SeqCst);
        if self.outer.is_cancelled() {
            self.inner.cancel();
        }
        let _ = self.tx.send(Msg::Step { job: self.job, step: step.id });
    }
}

/// How the player puts a plan: the confirmation's question and its yes, the drives it changes
/// and what it does to them (for plans that aren't edits or an undo, which show in detail), and
/// the status line's label while it's made. `drive` names the drive it was planned for.
pub struct Wording {
    pub ask: String,
    pub yes: &'static str,
    pub who: String,
    pub what: String,
    pub doing: String,
}

/// A sync's plan: the drive it copies from, for a pack to copy from next.
fn synced_from(plan: &dyn AnyPlanned) -> Option<After> {
    let sync = plan.as_any().downcast_ref::<Planned<api::SyncManyPreview, api::SyncManyRequest>>()?;
    Some(After::Synced(sync.plan.source.clone()))
}

pub fn wording(plan: &dyn AnyPlanned, drive: &str) -> Wording {
    // A plugin's export writes files on this computer: overwriting any is the question.
    if let Some(e) = plan.as_any().downcast_ref::<Planned<PluginExport>>() {
        let (ask, yes) = match e.plan.files.iter().filter(|f| f.exists).count() {
            0 => (format!("Write {}?", plural(e.plan.files.len(), "file")), "write"),
            n => (format!("Overwrite {}?", plural(n, "file")), "overwrite"),
        };
        let who = e.plan.output.display().to_string();
        return Wording { ask, yes, who, what: "export".into(), doing: "Exporting".into() };
    }
    // A plugin's command planned first: it does what it says, on this computer.
    if let Some(c) = plan.as_any().downcast_ref::<Planned<PluginCommand>>() {
        let named = super::plugins::planned_command(plan.operation());
        let (by, title) =
            named.map_or((c.plan.plugin.clone(), c.plan.command.clone()), |(by, x)| (by.into(), x.title.clone()));
        let what = super::plugins::named(&title);
        return Wording { ask: format!("{title}?"), yes: "run", who: by, what, doing: title };
    }
    let written: Vec<&str> = (plan.drives().iter()).filter(|t| t.writes && t.drive).map(|t| t.name.as_str()).collect();
    let who = if written.is_empty() { drive.to_string() } else { written.join(", ") };
    // rekordbox's collection packed onto a drive: what's chosen of it, exported.
    if let Some(b) = plan.as_any().downcast_ref::<Planned<CollectionExportPlan, CollectionExportOptions>>()
        && b.plan.source.is_none()
    {
        let set = match b.plan.playlists.as_slice() {
            [] => b.plan.what(),
            p => p.join(", "),
        };
        let ask = format!("Pack {set} onto {drive}?");
        let what = "pack a set from rekordbox's collection onto it".into();
        return Wording { ask, yes: "pack", who, what, doing: format!("Packing onto {drive}") };
    }
    // Building a drive from a plugin's library source.
    if let Some(b) = plan.as_any().downcast_ref::<Planned<CollectionExportPlan, CollectionExportOptions>>() {
        let ask = match b.plan.replaces_export {
            true => format!("Replace the export on {drive} with {}?", b.plan.what()),
            false => format!("Build {drive} from {}?", b.plan.what()),
        };
        let what = "build it from a library source".into();
        return Wording { ask, yes: "build", who, what, doing: format!("Building {drive}") };
    }
    // The queue from rekordbox's collection added to a drive, as rekordbox's Export playlist does.
    if plan.operation() == "collection queue" {
        let what = "add the queue as a playlist, copying only the tracks it lacks".into();
        let ask = format!("Add the queue to {drive}?");
        return Wording { ask, yes: "add", who, what, doing: format!("Adding the queue to {drive}") };
    }
    let w =
        |ask: String, yes, what: &str, doing: String| Wording { ask, yes, who: who.clone(), what: what.into(), doing };
    match plan.operation() {
        "pull" => w(
            format!("Save {drive} in the vault?"),
            "save",
            "save it in the vault",
            format!("Saving {drive} in the vault"),
        ),
        "eject" => w(format!("Eject {drive}?"), "eject", "unmount it and power it off", format!("Ejecting {drive}")),
        "sync.many" => {
            let from = (plan.drives().iter()).find(|t| !t.writes && t.drive).map_or(drive, |t| t.name.as_str());
            let ask = format!("Sync {} from {from}?", written.join(", "));
            w(ask, "sync", "bring up to date from the newest drive", "Syncing".into())
        }
        "pack" => w(format!("Pack a set onto {drive}?"), "pack", "pack a set onto it", format!("Packing onto {drive}")),
        "undo" => w(format!("Undo the last change on {drive}?"), "undo", "undo", format!("Undoing on {drive}")),
        "set" => {
            let names: Vec<&str> = (plan.drives().iter()).filter(|t| t.drive).map(|t| t.name.as_str()).collect();
            let ask = format!("Get {} ready for a set?", names.join(", "));
            w(ask, "run", "get it ready for a set", "Getting ready for a set".into())
        }
        op => {
            let what = match op {
                "playlist.restore" => "bring back a playlist",
                "dedupe" => "replace duplicates",
                "relocate" => "point tracks at their missing files",
                "upgrade" => "upgrade tracks to lossless files",
                "refresh" => "put back what rekordbox's export replaced",
                "tags" => "change My Tags",
                op => op,
            };
            w(format!("Write to {drive}?"), "write", what, format!("Writing {drive}"))
        }
    }
}

/// An error as the player says it: without the "not found:" a terminal leads with.
pub fn describe(e: &Error, drive: &str) -> String {
    match e {
        Error::NotFound(what) => what.clone(),
        Error::Locked(_) => {
            format!("{drive} is busy: another locallibrary command is changing it. Try again when it's done.")
        }
        Error::NoSpace { .. } => format!("not enough free space on {drive} for this change"),
        e => e.to_string(),
    }
}

impl App {
    // -----------------------------------------------------------------------------------------
    // Opening the menu
    // -----------------------------------------------------------------------------------------

    /// What the actions menu would work on now.
    pub(super) fn target(&self) -> Option<Target> {
        let l = self.loaded.as_ref()?;
        let lib = &l.library;
        let root = l.root().to_path_buf();
        let tracks: Vec<usize> = match self.focus {
            Focus::Details => self.selected_match().into_iter().collect(),
            Focus::Queue => self
                .queue_pick()
                .and_then(|i| self.queue_picks.items.get(i))
                .filter(|t| t.root == root)
                .and_then(|t| l.index_of(&t.track.file_path))
                .into_iter()
                .collect(),
            _ => self.targets(),
        };
        let what = match tracks.as_slice() {
            [] => "nothing selected".to_string(),
            [i] if self.marks.is_empty() || self.focus != Focus::Tracks => lib.tracks[*i].display_name(),
            many => format!("{} marked track{}", many.len(), if many.len() == 1 { "" } else { "s" }),
        };
        let playlist = |id: &NodeId| match id {
            NodeId::Playlist(pid) => lib.playlist(*pid).map(|p| (lib.playlist_path(p.id), p.is_folder)),
            _ => None,
        };
        let list = playlist(&l.node).filter(|(_, folder)| !folder).map(|(p, _)| p);
        let node = match self.focus {
            Focus::Playlists => {
                self.playlist_state.selected().and_then(|i| l.tree.get(i)).and_then(|n| playlist(&n.id))
            }
            _ => playlist(&l.node),
        };
        let folder = match &node {
            Some((p, true)) => p.clone(),
            Some((p, false)) => p.rsplit_once('/').map(|(f, _)| f.to_string()).unwrap_or_default(),
            None => String::new(),
        };
        let in_queue =
            self.queue_picks.items.iter().filter(|t| t.root == root).map(|t| t.track.file_path.clone()).collect();
        // In an artist's folder, the collaboration crediting them; else the track's first.
        let artist = match &l.node {
            NodeId::Group(Category::Artist, key) => Some(key.as_str()),
            _ => None,
        };
        let collab = match tracks.as_slice() {
            [i] => browse::collab_of(&lib.tracks[*i], artist, &l.collabs.rule(lib)),
            _ => None,
        };
        Some(Target {
            collab,
            root,
            tracks: tracks.iter().map(|&i| lib.tracks[i].file_path.clone()).collect(),
            what,
            list,
            node,
            folder,
            sort: self.sort,
            in_queue,
            queue_total: self.queue_picks.len(),
            stale: l.stale,
            collection: l.is_collection(),
            selected: match self.focus {
                Focus::Playlists => Selected::List,
                Focus::Queue => Selected::Queue,
                _ => Selected::Tracks,
            },
        })
    }

    pub(super) fn open_menu(&mut self, at: Option<(u16, u16)>) {
        match self.target() {
            Some(t) => self.modal = Some(Modal::Menu(Menu::new(t, at))),
            None => self.toast("open a drive first", Level::Info),
        }
    }

    // -----------------------------------------------------------------------------------------
    // Dialogs from the background
    // -----------------------------------------------------------------------------------------

    /// Whether keys go somewhere other than the view: to a dialog, or a line being typed.
    pub(super) fn input_taken(&self) -> bool {
        self.modal.is_some()
            || self.searching
            || self.picking.is_some()
            || self.deck.outputs.is_some()
            || self.help
            || self.show_log
            || self.mix.input.is_some()
            || self.profile.account.typing()
            || self.keys.is_some()
    }

    /// Open a dialog that comes from the background (a plan, a task's results). While another
    /// dialog or a line being typed has the keys, it waits for that to close (see
    /// [`Self::show_waiting`]), so nothing typed for one answers the other.
    pub(super) fn show(&mut self, m: Modal) {
        if self.input_taken() {
            self.waiting.push_back(m);
            self.toast("done in the background: it shows once this is closed", Level::Info);
        } else {
            self.present(m);
        }
    }

    /// Show the next dialog waiting, once nothing else has the keys.
    pub(super) fn show_waiting(&mut self) {
        if !self.input_taken()
            && let Some(m) = self.waiting.pop_front()
        {
            self.present(m);
        }
    }

    fn present(&mut self, mut m: Modal) {
        // A confirmation ignores keys for a moment from when it's shown (see `SETTLE`).
        if let Modal::Confirm(c) = &mut m {
            c.shown = Instant::now();
        }
        self.modal = Some(m);
    }

    // -----------------------------------------------------------------------------------------
    // Keys while a dialog is open
    // -----------------------------------------------------------------------------------------

    pub(super) fn on_modal_key(&mut self, key: KeyEvent) {
        let Some(modal) = self.modal.take() else { return };
        match modal {
            Modal::Menu(m) => self.on_menu_key(m, key),
            Modal::Prompt(mut p) => match keymap::dialog_act(&dialogs::PROMPT, &key) {
                Some(Act::Escape) => {}
                Some(Act::Activate) => self.submit(p),
                _ => {
                    edit_line(&mut p.text, key);
                    self.modal = Some(Modal::Prompt(p));
                }
            },
            // Only y writes, and only once the dialog has been up long enough to be read.
            Modal::Confirm(c)
                if c.shown.elapsed() < SETTLE && keymap::dialog_act(&dialogs::CONFIRM, &key) != Some(Act::Escape) =>
            {
                self.modal = Some(Modal::Confirm(c));
            }
            Modal::Confirm(mut c) => match keymap::dialog_act(&dialogs::CONFIRM, &key) {
                Some(Act::Answer(true)) => self.apply(c),
                Some(Act::Answer(false) | Act::Escape) => {
                    self.toast("nothing written", Level::Info);
                    self.cue_save_failed(true);
                    self.grid_save_failed(true);
                }
                act => {
                    c.scroll = act.map_or(c.scroll, |act| scrolled(c.scroll, act));
                    self.modal = Some(Modal::Confirm(c));
                }
            },
            Modal::Pick(p) => self.on_picker_key(p, key),
            Modal::Form(f) => self.on_form_key(f, key),
            Modal::Jobs(list) => self.on_jobs_key(list, key),
            Modal::Report(mut r) => match keymap::dialog_act(&dialogs::REPORT, &key) {
                Some(Act::Escape) => {}
                act => {
                    r.scroll = act.map_or(r.scroll, |act| scrolled(r.scroll, act));
                    self.modal = Some(Modal::Report(r));
                }
            },
            Modal::Ask(question, yes) => match keymap::dialog_act(&dialogs::ASK, &key) {
                Some(Act::Answer(true)) => yes(self),
                Some(Act::Answer(false) | Act::Escape) => {}
                _ => self.modal = Some(Modal::Ask(question, yes)),
            },
            Modal::Either(e) => match keymap::dialog_act(&dialogs::ASK, &key) {
                Some(Act::Answer(yes)) => (e.then)(self, yes),
                Some(Act::Escape) => {}
                _ => self.modal = Some(Modal::Either(e)),
            },
        }
    }

    fn on_menu_key(&mut self, mut m: Menu, key: KeyEvent) {
        if let Some(sub) = m.sub {
            let choices = Menu::sub_items(sub);
            let pick = match keymap::dialog_act(&dialogs::SUB_MENU, &key) {
                Some(Act::Escape) => {
                    m.sub = None;
                    None
                }
                Some(Act::Activate) => m.sub_state.selected().and_then(|i| choices.get(i)).copied(),
                Some(act) => {
                    step_list(&mut m.sub_state, choices.len(), act);
                    None
                }
                None => match key.code {
                    KeyCode::Char(d @ '0'..='9') => {
                        let n = d as u8 - b'0';
                        match sub {
                            Sub::Rating if n <= 5 => Some(Action::Rate(n)),
                            Sub::Colour if n <= 8 => {
                                Some(Action::Colour(n.checked_sub(1).map(|c| COLOURS[c as usize])))
                            }
                            _ => None,
                        }
                    }
                    _ => None,
                },
            };
            match pick {
                Some(action) => self.run_action(action, m.target),
                None => self.modal = Some(Modal::Menu(m)),
            }
            return;
        }
        // Filtering, letters are typed; else they're the items' own.
        let scopes: &[Scope] = if m.query.is_some() { &dialogs::FILTERING } else { &dialogs::ACTIONS };
        let shown = m.visible();
        let pick = match keymap::dialog_act(scopes, &key) {
            Some(Act::Escape) if m.query.is_some() => {
                m.filter(None);
                None
            }
            Some(Act::Escape) => return,
            Some(Act::Search) => {
                m.filter(Some(String::new()));
                None
            }
            Some(Act::Activate) => m.state.selected().and_then(|i| shown.get(i)).copied(),
            Some(act @ (Act::Move(_) | Act::Page(_) | Act::End(_))) => {
                step_list(&mut m.state, shown.len(), act);
                None
            }
            _ if m.query.is_some() => {
                let mut query = m.query.take().unwrap_or_default();
                edit_line(&mut query, key);
                m.filter(Some(query));
                None
            }
            _ => match key.code {
                KeyCode::Right => m.state.selected(),
                KeyCode::Char(d @ '0'..='5') => {
                    let i = m.items.iter().position(|i| i.action == Action::RatingMenu);
                    if i.is_some_and(|i| m.items[i].unavailable.is_none()) {
                        self.run_action(Action::Rate(d as u8 - b'0'), m.target);
                        return;
                    }
                    i
                }
                KeyCode::Char(c) => m.items.iter().position(|i| i.key.chars().count() == 1 && i.key.starts_with(c)),
                _ => None,
            },
        };
        match pick {
            Some(i) => self.choose(m, i),
            None => self.modal = Some(Modal::Menu(m)),
        }
    }

    /// Choose menu item `i` (by key, click or enter).
    pub(super) fn choose(&mut self, mut m: Menu, i: usize) {
        m.filter(None);
        m.state.select(Some(i));

        let Some(item) = m.items.get(i) else { return };
        if let Some(why) = &item.unavailable {
            self.toast(why.clone(), Level::Info);
            self.modal = Some(Modal::Menu(m));
            return;
        }
        match item.action {
            Action::RatingMenu => {
                m.sub = Some(Sub::Rating);
                m.sub_state.select(Some(0));
                self.modal = Some(Modal::Menu(m));
            }
            Action::ColourMenu => {
                m.sub = Some(Sub::Colour);
                m.sub_state.select(Some(0));
                self.modal = Some(Modal::Menu(m));
            }
            action => self.run_action(action, m.target),
        }
    }

    pub(super) fn run_action(&mut self, action: Action, t: Target) {
        let prompt =
            |label: String, text: String, purpose| Modal::Prompt(Prompt { label, text, purpose, root: t.root.clone() });
        let in_folder = if t.folder.is_empty() { String::new() } else { format!("{}/", t.folder) };
        match action {
            Action::QueueAdd => self.add_to_queue(&t.root, &t.tracks),
            Action::Rate(n) => self.plan_edits(t.root.clone(), vec![set_rating(&t.tracks, n)]),
            Action::Colour(c) => self.plan_edits(t.root.clone(), vec![set_colour(&t.tracks, c)]),
            Action::AddToPlaylist => {
                let sidebar = self.loaded.as_ref().map(|l| (l.level.clone(), self.playlist_state.selected()));
                self.picking = Some(Pick { focus: self.focus, target: t, sidebar });
                self.focus = Focus::Playlists;
                // Picked from the playlists: the sidebar lists them, or the folder it's in.
                if self.loaded.as_ref().is_some_and(|l| !matches!(l.level, NodeId::Playlists | NodeId::Playlist(_))) {
                    self.open_level(&NodeId::Playlists);
                }
            }
            Action::NewPlaylistWith => {
                let label = format!("New playlist with {}", t.what);
                self.modal = Some(prompt(label, in_folder, PromptFor::NewPlaylist { with: t.tracks.clone() }));
            }
            Action::RemoveFromList => {
                if let Some(list) = &t.list {
                    self.plan_edits(t.root.clone(), vec![remove_from(list, &t.tracks)]);
                }
            }
            Action::SortList => {
                if let (Some(list), Some(k)) = (&t.list, t.sort) {
                    self.plan_edits(t.root.clone(), vec![sort(list, k)]);
                }
            }
            Action::NewPlaylist => {
                self.modal = Some(prompt("New playlist".into(), in_folder, PromptFor::NewPlaylist { with: Vec::new() }))
            }
            Action::NewFolder => self.modal = Some(prompt("New folder".into(), in_folder, PromptFor::NewFolder)),
            Action::Rename => {
                if let Some((path, _)) = &t.node {
                    let label = format!("Rename {} to", leaf(path));
                    self.modal =
                        Some(prompt(label, leaf(path).to_string(), PromptFor::Rename { playlist: path.clone() }));
                }
            }
            Action::Delete => {
                if let Some((path, _)) = &t.node {
                    self.plan_edits(t.root.clone(), vec![delete(path)]);
                }
            }
            Action::SaveQueue => {
                let label = format!(
                    "Save the queue's {} track{} as",
                    t.in_queue.len(),
                    if t.in_queue.len() == 1 { "" } else { "s" }
                );
                let text = format!("{in_folder}Queue");
                self.modal = Some(prompt(label, text, PromptFor::SaveQueue { tracks: t.in_queue.clone() }));
            }
            Action::ClearQueue => {
                let q = format!("Clear the queue ({} tracks)? The drive isn't touched.", t.queue_total);
                self.modal = Some(Modal::Ask(
                    q,
                    Box::new(|app: &mut App| {
                        app.queue_picks.clear();
                        app.queue_state.select(None);
                        app.queue_changed();
                        app.toast("queue cleared", Level::Info);
                    }),
                ));
            }
            Action::Replay => self.replay(t.root.clone()),
            Action::Tag => self.tag_tracks(),
            Action::Collab => {
                if let Some((credit, split)) = &t.collab {
                    super::profile::collab(self, credit, *split);
                }
            }
            Action::PlayNext => self.queue_picked(true),
            Action::Restore => self.restore_playlist(t.root.clone()),
            Action::Plugin(plugin, name) => self.plugin_act(plugin, name, Some(t.root.clone()), Some(&t)),
            Action::Fetch(kind) => self.fetch_form(kind, Some(t.root.clone()), Some(&t)),
            // From a key or the palette: the menu, at its rating or colour.
            Action::RatingMenu | Action::ColourMenu => {
                let mut m = Menu::new(t, None);
                m.sub = Some(if action == Action::RatingMenu { Sub::Rating } else { Sub::Colour });
                m.sub_state.select(Some(0));
                self.modal = Some(Modal::Menu(m));
            }
        }
    }

    fn submit(&mut self, p: Prompt) {
        let edits = match &p.purpose {
            PromptFor::NewPlaylist { with } => clean_path(&p.text).map(|path| create(&path, false, with)),
            PromptFor::NewFolder => clean_path(&p.text).map(|path| create(&path, true, &[])),
            PromptFor::SaveQueue { tracks } => clean_path(&p.text).map(|path| create(&path, false, tracks)),
            PromptFor::Rename { playlist } => {
                let name = p.text.trim();
                (!name.is_empty() && !name.contains('/')).then(|| vec![rename(playlist, name)])
            }
            PromptFor::QueuePicksForPack { tracks, target } => match clean_path(&p.text) {
                Some(path) => {
                    let after = After::Pack { source: p.root.clone(), target: target.clone(), playlist: path.clone() };
                    let drive = p.root.display().to_string();
                    let edits = create(&path, false, tracks);
                    self.plan_then(p.root.clone(), Some(after), move |ctx| {
                        let req = EditRequest { drive, edits, options: EditOptions::default() };
                        Ok(Box::new(api::edit_plan(&req, ctx)?))
                    });
                    return;
                }
                None => None,
            },
            PromptFor::QueueForPack { tracks } => match clean_path(&p.text) {
                Some(path) => {
                    self.plan_queue_pack(p.root.clone(), path, tracks.clone());
                    return;
                }
                None => None,
            },
            PromptFor::ExportList { list } => {
                self.write_export(p.root, &p.text, list.clone());
                return;
            }
            PromptFor::LookIn { upgrade } => {
                let upgrade = *upgrade;
                self.looked_in(p, upgrade);
                return;
            }
            #[cfg(feature = "account")]
            PromptFor::KeysFrom => {
                match p.text.trim() {
                    "" => {
                        self.toast("type their handle (alice.bsky.social) or DID", Level::Info);
                        self.modal = Some(Modal::Prompt(p));
                    }
                    who => self.fetch_keys(who.to_string()),
                }
                return;
            }
            PromptFor::OpenFolder => {
                if let Err(e) = self.open_drive(p.text.trim()) {
                    self.toast(e, Level::Error);
                    self.modal = Some(Modal::Prompt(p));
                }
                return;
            }
            PromptFor::NewTag { tracks } => {
                let tag = p.text.trim().trim_matches('/').to_string();
                match tag.split_once('/') {
                    Some((c, t)) if !c.trim().is_empty() && !t.trim().is_empty() && !t.contains('/') => {
                        let tracks = tracks.clone();
                        self.plan_tag(p.root, tracks, tag, true);
                    }
                    _ => {
                        self.toast("a My Tag is Category/Tag: Genre/Deep House, Situation/Warmup", Level::Info);
                        self.modal = Some(Modal::Prompt(p));
                    }
                }
                return;
            }
            PromptFor::SmartRule { filter, sort } => {
                match clean_path(&p.text) {
                    Some(path) => {
                        let (filter, sort) = (filter.clone(), sort.clone());
                        self.save_smart_rule(p.root, path, filter, sort);
                    }
                    None => {
                        self.toast("give it a path, with any folders before it: Smart/Peak time", Level::Info);
                        self.modal = Some(Modal::Prompt(p));
                    }
                }
                return;
            }
        };
        match edits {
            Some(edits) => self.plan_edits(p.root.clone(), edits),
            None => {
                let why = match p.purpose {
                    PromptFor::Rename { .. } => "give it a name (without /)",
                    _ => "give it a name, with any folders before it: Sets/2026/Friday",
                };
                self.toast(why, Level::Info);
                self.modal = Some(Modal::Prompt(p));
            }
        }
    }

    /// Keys while picking a playlist in the sidebar. Returns whether the key was used up: moving
    /// about, pause, the volume, seeking and the help still work (the help runs nothing from
    /// here), nothing else does until the pick is made or dropped.
    pub(super) fn on_pick_key(&mut self, key: KeyEvent) -> bool {
        match keymap::dialog_act(&dialogs::PICKING, &key) {
            // In a folder, esc goes up to the one it's in; at the top it stops picking.
            Some(Act::Escape) if self.loaded.as_ref().is_some_and(|l| matches!(l.level, NodeId::Playlist(_))) => {
                self.tree_up();
                true
            }
            Some(Act::Escape) => {
                self.end_pick();
                self.toast("nothing added", Level::Info);
                true
            }
            Some(Act::Activate) => {
                self.pick();
                true
            }
            _ => !matches!(
                key.code,
                KeyCode::Up
                    | KeyCode::Down
                    | KeyCode::PageUp
                    | KeyCode::PageDown
                    | KeyCode::Home
                    | KeyCode::End
                    | KeyCode::Left
                    | KeyCode::Right
                    | KeyCode::Char('j' | 'k' | ' ' | '+' | '=' | '-' | '_' | '?')
            ),
        }
    }

    /// Enter in the sidebar while picking: a playlist is the pick; a folder lists what's in it.
    pub(super) fn pick(&mut self) {
        let Some(l) = &self.loaded else { return };
        let Some(node) = self.playlist_state.selected().and_then(|i| l.tree.get(i)) else { return };
        let id = node.id.clone();
        if node.folder {
            self.open_level(&id);
            return;
        }
        let NodeId::Playlist(pid) = id else {
            self.toast("pick a playlist (esc to cancel)", Level::Info);
            return;
        };
        let path = l.library.playlist_path(pid);
        let Some(p) = self.end_pick() else { return };
        self.plan_edits(p.target.root.clone(), vec![add_to(&path, &p.target.tracks)]);
    }

    /// Stop picking, with focus and the sidebar back where they were before it.
    fn end_pick(&mut self) -> Option<Pick> {
        let p = self.picking.take()?;
        self.focus = p.focus;
        if let Some((level, row)) = &p.sidebar
            && let Some(l) = &mut self.loaded
        {
            l.open(level);
            self.select_in_sidebar(row.unwrap_or(0));
        }
        Some(p)
    }

    // -----------------------------------------------------------------------------------------
    // Plan, confirm, apply
    // -----------------------------------------------------------------------------------------

    /// The drive actions work on in the view shown: the open one in the library, the selected
    /// one in the Drives view (none while an export's row is).
    pub(super) fn action_drive(&self) -> Option<PathBuf> {
        match self.view {
            View::Drives if self.drive_header.is_some() => None,
            View::Drives => self.drive_state.selected().and_then(|i| self.drives.get(i)).map(|d| d.root.clone()),
            _ => self.loaded.as_ref().map(|l| l.root().to_path_buf()),
        }
    }

    /// `u`: take back the last change made, on the drive it was made to (before any this run,
    /// the drive actions work on), after showing what that puts back (see [`Self::undo_on`]).
    pub(super) fn undo(&mut self) {
        match self.undo_drive() {
            Some(root) => self.undo_on(root),
            None => self.toast("open a drive first", Level::Info),
        }
    }

    /// The drive `u` undoes on: the one changed last this run, else the drive actions work on.
    pub(super) fn undo_drive(&self) -> Option<PathBuf> {
        self.last_undo_copy.as_ref().map(|k| k.root.clone()).or_else(|| self.action_drive())
    }

    /// Take back the last change made to the drive at `root`, after showing what that puts back
    /// (the files, how the playlists and tracks change, the recorded edits it takes off the
    /// journal).
    pub(super) fn undo_on(&mut self, root: PathBuf) {
        if root == super::app::collection_root() && self.collection_db.is_some() {
            return self.undo_collection();
        }
        let drive = root.display().to_string();
        self.plan(root, move |_| {
            Ok(Box::new(api::undo_plan(&api::UndoRequest { drive: Some(drive), ..Default::default() })?))
        });
    }

    /// Work out what `edits` would do to the drive at `root`, in the background; the plan comes
    /// back as a confirmation.
    pub(super) fn plan_edits(&mut self, root: PathBuf, edits: Vec<Edit>) {
        let drive = root.display().to_string();
        self.plan(root, move |ctx| {
            let req = EditRequest { drive, edits, options: EditOptions::default() };
            Ok(Box::new(api::edit_plan(&req, ctx)?))
        });
    }

    /// Plan a change to the drive at `root` in the background with `make`; the plan comes back as
    /// a confirmation, and a yes applies exactly it.
    pub(super) fn plan(
        &mut self,
        root: PathBuf,
        make: impl FnOnce(&Ctx<'_>) -> Result<Box<dyn AnyPlanned>, Error> + Send + 'static,
    ) {
        self.plan_then(root, None, make);
    }

    /// [`Self::plan`], with `after` to do once the change is made.
    pub(super) fn plan_then(
        &mut self,
        root: PathBuf,
        after: Option<After>,
        make: impl FnOnce(&Ctx<'_>) -> Result<Box<dyn AnyPlanned>, Error> + Send + 'static,
    ) {
        if self.read_only(&root) {
            return;
        }
        self.plan_on(root, after, make);
    }

    /// Plan a cue edit (or its undo) of rekordbox's collection, which takes those (see
    /// `locallibrary::collection_write`): as [`Self::plan`] does a drive's.
    pub(in crate::tui) fn plan_collection(
        &mut self,
        make: impl FnOnce(&Ctx<'_>) -> Result<Box<dyn AnyPlanned>, Error> + Send + 'static,
    ) {
        self.plan_on(super::app::collection_root(), None, make);
    }

    fn plan_on(
        &mut self,
        root: PathBuf,
        after: Option<After>,
        make: impl FnOnce(&Ctx<'_>) -> Result<Box<dyn AnyPlanned>, Error> + Send + 'static,
    ) {
        if let Some(j) = &self.job {
            let msg = format!("wait for {} to finish", j.label.to_lowercase());
            self.toast(msg, Level::Info);
            return;
        }
        if self.unplugged(&root) {
            return;
        }
        let id = self.next_id();
        let cancel = CancelToken::new();
        // A run of Prepare's steps shows until the next job.
        self.set_run = None;
        self.job = Some(Job {
            id,
            label: "Planning".into(),
            detail: String::new(),
            cancel: cancel.clone(),
            writing: false,
            committed: false,
            too_late: TOO_LATE,
            started: Instant::now(),
            touched: Vec::new(),
            after,
        });
        let tx = self.sender();
        // `--overwrite-archive` holds for plans made on the worker thread too.
        let archive = locallibrary::op::archive_writes_allowed();
        let failed_root = root.clone();
        let job = move || {
            locallibrary::op::allow_archive_writes(archive);
            // The dialog shows the plan next.
            locallibrary::op::allow_measuring(true);
            let reporter = Reporter::new(tx, id, cancel.clone(), cancel.clone());
            let ctx = Ctx::new(&reporter, cancel);
            let result = make(&ctx);
            Msg::Planned { job: id, root, result }
        };
        self.spawn_or(job, move |e| Msg::Planned { job: id, root: failed_root, result: Err(Error::Invalid(e)) });
    }
    /// Whether `root` is rekordbox's collection, which the player never writes: said, as
    /// nothing's planned on it then.
    pub(super) fn read_only(&mut self, root: &Path) -> bool {
        let collection = self.loaded.as_ref().is_some_and(|l| l.is_collection() && l.root() == root);
        if collection {
            self.toast(COLLECTION_READ_ONLY, Level::Info);
        }
        collection
    }

    /// Whether the drive at `root` was unplugged since it was opened: said, as nothing's planned
    /// on it then.
    pub(super) fn unplugged(&mut self, root: &Path) -> bool {
        let gone = self.loaded.as_ref().is_some_and(|l| l.stale && l.root() == root);
        if gone {
            self.toast("the drive was unplugged", Level::Error);
        }
        gone
    }

    /// Run `make` in the background (something that changes nothing, like a check), with its
    /// progress in the status line and esc to stop it; what it hands back finishes on the UI thread.
    pub(super) fn task(&mut self, label: String, make: impl FnOnce(&Ctx<'_>) -> Result<Done, Error> + Send + 'static) {
        self.task_showing(label, |ctx, _| make(ctx));
    }

    /// [`App::task`], `make` handing the UI thread what to show as it goes (rows as they come),
    /// while the task is still the one running.
    pub(super) fn task_showing(
        &mut self,
        label: String,
        make: impl FnOnce(&Ctx<'_>, &dyn Fn(Done)) -> Result<Done, Error> + Send + 'static,
    ) {
        if let Some(j) = &self.job {
            let msg = format!("wait for {} to finish", j.label.to_lowercase());
            self.toast(msg, Level::Info);
            return;
        }
        let id = self.next_id();
        let cancel = CancelToken::new();
        // A run of Prepare's steps shows until the next job.
        self.set_run = None;
        self.job = Some(Job {
            id,
            label,
            detail: String::new(),
            cancel: cancel.clone(),
            writing: false,
            committed: false,
            too_late: TOO_LATE,
            started: Instant::now(),
            touched: Vec::new(),
            after: None,
        });
        let tx = self.sender();
        let job = move || {
            let shown = tx.clone();
            let show = move |update| {
                let _ = shown.send(Msg::Shown { job: id, update });
            };
            let reporter = Reporter::new(tx, id, cancel.clone(), cancel.clone());
            let ctx = Ctx::new(&reporter, cancel);
            Msg::Done { job: id, result: make(&ctx, &show) }
        };
        self.spawn_or(job, move |e| Msg::Done { job: id, result: Err(Error::Invalid(e)) });
    }

    pub(super) fn on_done(&mut self, job: u64, result: Result<Done, Error>) {
        let Some(j) = self.job.take_if(|j| j.id == job) else { return }; // cancelled
        match result {
            Ok(finish) => {
                // A dialog it opens (results, a list to choose from) waits its turn.
                let open = self.modal.take();
                finish(self);
                if let Some(new) = std::mem::replace(&mut self.modal, open) {
                    self.show(new);
                }
            }
            Err(Error::Cancelled) => {}
            Err(e) => {
                let what = j.label.to_lowercase();
                let drive = j.touched.first().map_or_else(|| "the drive".into(), |r| self.drive_label(r));
                self.toast(format!("{what}: {}", describe(&e, &drive)), Level::Error)
            }
        }
    }

    pub(super) fn on_planned(&mut self, job: u64, root: PathBuf, result: Result<Box<dyn AnyPlanned>, Error>) {
        if self.job.as_ref().is_none_or(|j| j.id != job) {
            return; // cancelled
        }
        let after = self.job.take().and_then(|j| j.after);
        if let Some(result) = self.sync_planned(job, &root, result) {
            self.planned(root, after, result);
        }
    }

    /// A plan made for the drive at `root` (`after`: what comes once it's applied): confirmed, or
    /// said when there's nothing to do or it failed.
    pub(super) fn planned(&mut self, root: PathBuf, after: Option<After>, result: Result<Box<dyn AnyPlanned>, Error>) {
        let drive = self.drive_label(&root);
        let saving_cue = self.cue_saving.is_some();
        match result {
            Ok(plan) if plan.is_noop() && saving_cue => {
                self.cue_saving = None;
            }
            Ok(plan) if plan.is_noop() && self.grid_saving.is_some() => {
                let why = plan.warnings().first().cloned().unwrap_or_else(|| "nothing to change".into());
                self.toast(format!("the beat grid wasn't saved: {why}"), Level::Info);
                self.grid_save_failed(true);
            }
            Ok(plan) if plan.is_noop() => {
                let msg = match (plan.operation(), plan.warnings().first()) {
                    ("undo", _) => format!("nothing to undo on {drive}: it's as its last undo copy left it"),
                    ("pull", _) => plan.summary().first().cloned().unwrap_or_else(|| "saved already".into()),
                    _ if plan.as_any().is::<Planned<PluginExport>>() => "nothing to write".into(),
                    (op, _) if op == WRITE_ANALYZED => "nothing to write: the tracks have what it worked out".into(),
                    (_, Some(w)) => format!("nothing to change: {w}"),
                    (_, None) => "nothing to change".into(),
                };
                self.toast(msg, Level::Info);
            }
            Ok(plan) => {
                let c = Confirm { root, drive, plan, scroll: 0, shown: Instant::now(), after };
                match c.reversible() {
                    true => self.apply(c),
                    false => self.show(Modal::Confirm(c)),
                }
            }
            Err(Error::Cancelled) => {
                self.cue_save_failed(false);
                self.grid_save_failed(false);
            }
            Err(e) => {
                self.toast(describe(&e, &drive), Level::Error);
                self.cue_save_failed(true);
                self.grid_save_failed(true);
            }
        }
    }

    /// Apply the confirmed plan. The library refuses if the drive changed since it was planned.
    fn apply(&mut self, c: Confirm) {
        if let Some(j) = &self.job {
            let msg = format!("wait for {} to finish", j.label.to_lowercase());
            self.toast(msg, Level::Info);
            return;
        }
        let id = self.next_id();
        let outer = CancelToken::new();
        let touched: Vec<PathBuf> = c.plan.drives().iter().filter(|t| t.writes).map(|t| t.root.clone()).collect();
        let label = wording(&*c.plan, &c.drive).doing;
        // Ejecting waits for a track being opened, and for files the player read ahead to close,
        // since either would keep the drive busy. It reports no phases, so a cancel would have
        // nothing to stop it at.
        let eject = c.plan.operation() == "eject";
        let run = super::prepare::run::SetRun::of(id, &*c.plan);
        let opening = (eject || run.as_ref().is_some_and(super::prepare::run::SetRun::ejects))
            .then(|| (self.opener_idle(), c.plan.drives().iter().map(|t| t.root.clone()).collect::<Vec<_>>()));
        if let Some((_, roots)) = &opening {
            for root in roots {
                self.let_go_of(root);
            }
        }
        self.job = Some(Job {
            id,
            label,
            detail: String::new(),
            cancel: outer.clone(),
            writing: true,
            committed: eject,
            too_late: if eject { "ejecting: too late to stop" } else { TOO_LATE },
            started: Instant::now(),
            touched,
            after: c.after.clone().or_else(|| synced_from(&*c.plan)),
        });
        self.set_run = run;
        let tx = self.sender();
        let plugin_command = c.command().is_some();
        let Confirm { root, plan, .. } = c;
        let vault_root = self.vault_root.clone();
        let failed_root = root.clone();
        let job = move || {
            let _opened = opening.as_ref().map(|(o, roots)| {
                let opened = o.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
                for root in roots {
                    super::audio::wait_closed(root);
                }
                opened
            });
            // A plugin's command stops when the plugin can, so esc asks it at once, not only as
            // its progress comes in.
            let inner = if plugin_command { outer.clone() } else { CancelToken::new() };
            let reporter = Reporter::new(tx, id, outer.clone(), inner.clone());
            let ctx = Ctx::new(&reporter, inner);
            let result = if outer.is_cancelled() {
                Err(Error::Cancelled)
            } else {
                let vault = locallibrary::Vault::open(&vault_root).ok();
                let operation = plan.operation().to_string();
                // A set's job reports to the player as itself: its check's report shows in full.
                match plan.as_any().downcast_ref::<Planned<JobPlan>>().filter(|p| p.operation == "set") {
                    Some(set) => set.apply(vault.as_ref(), &ctx).map(|r| Applied {
                        operation,
                        report: serde_json::Value::Null,
                        job: Some(r),
                    }),
                    None => {
                        plan.apply_json(vault.as_ref(), &ctx).map(|report| Applied { operation, report, job: None })
                    }
                }
                .map(Box::new)
            };
            Msg::Applied { job: id, root, result }
        };
        self.spawn_or(job, move |e| Msg::Applied { job: id, root: failed_root, result: Err(Error::Invalid(e)) });
    }

    pub(super) fn on_applied(&mut self, job: u64, root: PathBuf, result: Result<Box<Applied>, Error>) {
        let (touched, after, asked_to_stop) = match self.job.take_if(|j| j.id == job) {
            Some(j) => (j.touched, j.after, j.cancel.is_cancelled()),
            None => (Vec::new(), None, false),
        };
        let drive = self.drive_label(&root);
        let done = result.is_ok();
        // What a check found may not hold for a drive written to since: Eject asks for another.
        if done && let Some(c) = self.checked.as_mut().filter(|c| c.drives.iter().any(|d| touched.contains(d))) {
            c.changed = true;
            self.prepare_states.forget();
        }
        // Nor does the last run's Done line (a run that ends now says its own).
        if done && self.done.as_ref().is_some_and(|d| d.drives.iter().any(|r| touched.contains(r))) {
            self.done = None;
        }
        if let Ok(a) = &result
            && (a.report["undo_copy"].is_string() || a.operation == "undo")
        {
            self.last_undo_copy = Some(self.drive_at(root.clone()));
            self.prepare_states.forget();
        }
        let saving_cue = self.cue_saving.is_some();
        let saving_grid = self.grid_saving.is_some();
        let set = self.set_run.as_ref().is_some_and(|r| r.job == job);
        match result.map(|a| *a) {
            Ok(Applied { job: Some(report), .. }) => self.set_done(&report),
            Err(e) if set => self.set_failed(&e, &drive),
            Ok(a) if saving_cue => self.cue_saved(&a.report),
            Ok(a) if saving_grid => self.grid_saved(&a.report),
            Err(e) if saving_grid => {
                let cancelled = matches!(e, Error::Cancelled);
                if !cancelled {
                    self.toast(describe(&e, &drive), Level::Error);
                }
                self.grid_save_failed(!cancelled);
            }
            Err(e) if saving_cue => {
                let cancelled = matches!(e, Error::Cancelled);
                if !cancelled {
                    self.toast(describe(&e, &drive), Level::Error);
                }
                self.cue_save_failed(!cancelled);
            }
            Ok(Applied { operation, report, .. }) if operation == "pull" => {
                let lib = report["export"].as_str().unwrap_or("its export");
                let snap = report["snapshot"]["short_id"].as_str().map(|s| &s[..8.min(s.len())]).unwrap_or("");
                let msg = if report["up_to_date"].as_bool() == Some(true) {
                    format!("{drive} was saved in the vault already ({lib}, {snap})")
                } else {
                    let files = report["imported_files"].as_u64().unwrap_or(0);
                    let bytes = report["imported_bytes"].as_u64().unwrap_or(0);
                    format!(
                        "saved {drive} in the vault: snapshot {snap} of {lib} ({files} new file{}, {})",
                        if files == 1 { "" } else { "s" },
                        locallibrary::op::bytes(bytes)
                    )
                };
                self.toast(msg, Level::Info);
                self.refresh_status();
                self.history = None;
            }
            Ok(Applied { operation, report, .. }) if operation == "eject" => {
                let off = report.as_array().is_some_and(|r| r.iter().all(|e| e["powered_off"].as_bool() == Some(true)));
                let msg =
                    if off { format!("ejected {drive}: it can be unplugged") } else { format!("unmounted {drive}") };
                self.toast(msg, Level::Info);
                self.refresh_drives();
            }
            Ok(Applied { operation, report, .. }) if operation == "sync.many" => {
                let results = report.as_array().cloned().unwrap_or_default();
                let failed: Vec<String> = (results.iter())
                    .filter(|r| !r["error"].is_null())
                    .map(|r| {
                        format!(
                            "{}: {}",
                            r["name"].as_str().unwrap_or("?"),
                            r["error"]["message"].as_str().unwrap_or("")
                        )
                    })
                    .collect();
                if failed.is_empty() {
                    self.toast(
                        format!("synced {} drive{}", results.len(), if results.len() == 1 { "" } else { "s" }),
                        Level::Info,
                    );
                } else {
                    self.toast(format!("sync: {}", failed.join("; ")), Level::Error);
                }
                self.refresh_status();
            }
            Ok(Applied { operation, report, .. }) if operation == "tags" => {
                let n = report["tracks_changed"].as_u64().unwrap_or(0);
                let mut msg = format!("My Tags changed on {n} track{} on {drive}", if n == 1 { "" } else { "s" });
                if report["undo_copy"].is_string() {
                    msg.push_str(UNDO_HINT);
                }
                self.toast(msg, Level::Info);
            }
            Ok(Applied { operation, report, .. }) if operation == "collection queue" => {
                let added = report["tracks_added"].as_u64().unwrap_or(0) as usize;
                let had = report["tracks_matched"].as_u64().unwrap_or(0) as usize;
                let mut msg =
                    format!("added the queue to {drive}: {} copied, {had} already there", plural(added, "track"));
                if report["undo_copy"].is_string() {
                    msg.push_str(UNDO_HINT);
                }
                self.toast(msg, Level::Info);
                self.refresh_status();
            }
            Ok(Applied { operation, report, .. }) if operation == "pack" || operation == "collection export" => {
                let copied = report["copied"].as_u64().unwrap_or(0);
                let bytes = report["copied_bytes"].as_u64().unwrap_or(0);
                let mut msg = format!(
                    "packed onto {drive}: {copied} file{} copied ({})",
                    if copied == 1 { "" } else { "s" },
                    locallibrary::op::bytes(bytes)
                );
                if report["undo_copy"].is_string() {
                    msg.push_str(UNDO_HINT);
                }
                self.toast(msg, Level::Info);
                // The set drive goes tonight: Check and Eject take it.
                self.tonight_marks.insert(root.clone(), true);
                self.prepare_states.forget();
                self.refresh_status();
            }
            Ok(Applied { operation, report, .. }) if super::plugins::planned_by(&operation, true).is_some() => {
                let by = super::plugins::planned_by(&operation, true).unwrap_or_default();
                let n = report["files"].as_array().map_or(0, Vec::len);
                let mut msg = format!("{by}: {} written", plural(n, "file"));
                if let Some(w) = report["warnings"].as_array().and_then(|w| w.first()).and_then(|w| w.as_str()) {
                    msg.push_str(&format!(" · {w}"));
                }
                self.toast(msg, Level::Info);
            }
            Ok(Applied { operation, report, .. }) if super::plugins::importers::imported_by(&operation).is_some() => {
                let by = super::plugins::importers::imported_by(&operation).unwrap_or_default();
                let changes = report["edits"]["changes"].as_u64().unwrap_or(0) as usize;
                let sessions = report["sessions"].as_array().map_or(0, Vec::len);
                let mut msg =
                    format!("{by}: {} written, {} kept", plural(changes, "change"), plural(sessions, "history list"));
                if report["edits"]["undo_copy"].is_string() {
                    self.last_undo_copy = Some(self.drive_at(root.clone()));
                    self.prepare_states.forget();
                    msg.push_str(UNDO_HINT);
                }
                self.toast(msg, Level::Info);
            }
            Ok(Applied { operation, report, .. }) if super::plugins::planned_command(&operation).is_some() => {
                let (_, command) = super::plugins::planned_command(&operation).expect("checked above");
                self.show_planned_answer(command, report);
            }
            Ok(Applied { operation, report, .. })
                if matches!(operation.as_str(), "collection.undo" | "collection.apply" | "collection.values")
                    || !report["collection"].is_null() =>
            {
                let write = match operation.as_str() {
                    "collection.undo" => &report["write"],
                    "collection.apply" | "collection.values" => &report,
                    _ => &report["collection"],
                };
                let write: CollectionWrite = serde_json::from_value(write.clone()).unwrap_or_default();
                self.collection_writes.left(&write);
                self.collection_writes.changed();
                let undo = operation == "collection.undo";
                let mut msg = match (report["dropped"].as_bool() == Some(true), write.written) {
                    (true, _) => "dropped the waiting cue edit: it was never written".to_string(),
                    (false, 0) if write.why.is_some() => format!(
                        "kept: {} waiting for rekordbox and its agent to quit, then write them from the palette",
                        plural(write.waiting, "cue edit")
                    ),
                    (false, 0) if undo => "nothing put back in rekordbox's collection".into(),
                    (false, 0) => "nothing written to rekordbox's collection".into(),
                    (false, _) if undo => "undone in rekordbox's collection: as it was, written as a new change".into(),
                    (false, _) if operation == "collection.values" => format!(
                        "wrote the keys and BPMs of {} to rekordbox's collection{UNDO_HINT}",
                        plural(write.tracks, "track")
                    ),
                    (false, n) => format!("wrote {} to rekordbox's collection{UNDO_HINT}", plural(n, "cue edit")),
                };
                if !write.held.is_empty() {
                    msg.push_str(&format!(
                        " · {} not written: changed in rekordbox",
                        plural(write.held.len(), "track")
                    ));
                }
                if let Some(w) = write.warnings.first() {
                    msg.push_str(&format!(" · {w}"));
                    if write.warnings.len() > 1 {
                        msg.push_str(&format!(" (and {} more)", write.warnings.len() - 1));
                    }
                }
                self.toast(msg, Level::Info);
                // A dropped edit was never written, but the collection showed it as if it were.
                let changed = write.written > 0 || report["dropped"].as_bool() == Some(true);
                if changed && self.loaded.as_ref().is_some_and(|l| l.is_collection()) {
                    self.load_collection();
                }
            }
            Ok(Applied { operation, report, .. }) if operation == WRITE_ANALYZED => {
                let n = report["changes"].as_u64().unwrap_or(0) as usize;
                let mut msg = format!("wrote what it worked out to the tracks on {drive}: {}", plural(n, "change"));
                if report["undo_copy"].is_string() {
                    msg.push_str(UNDO_HINT);
                }
                self.toast(msg, Level::Info);
                // The playing track's grid is its own now, to move with g.
                self.read_playing_again();
            }
            Ok(Applied { operation, report, .. }) if operation == "undo" => {
                let when = report["created"].as_str().and_then(|t| t.get(..16)).unwrap_or("").replace('T', " ");
                let why = report["reason"].as_str().unwrap_or("a change");
                self.toast(format!("undone on {drive}: put back the undo copy ({why}, {when})"), Level::Info);
            }
            Ok(Applied { operation, report, .. }) => {
                let databases: Vec<&str> =
                    report["databases"].as_array().into_iter().flatten().filter_map(|d| d.as_str()).collect();
                let mut msg = match report["changes"].as_u64() {
                    Some(n) if !databases.is_empty() => format!(
                        "{n} change{} written to {} on {drive}",
                        if n == 1 { "" } else { "s" },
                        databases.join(" and ")
                    ),
                    _ => format!("{operation}: done on {drive}"),
                };
                if report["undo_copy"].is_string() {
                    msg.push_str(UNDO_HINT);
                }
                if let Some(w) = report["warnings"].as_array().and_then(|w| w.first()).and_then(|w| w.as_str()) {
                    msg.push_str(&format!(" · {w}"));
                }
                self.toast(msg, Level::Info);
            }
            Err(Error::Cancelled) => self.toast("cancelled: nothing was written", Level::Info),
            Err(e) => self.toast(describe(&e, &drive), Level::Error),
        }
        // A cancel that came after the point of no return: it was all made.
        if let Some((m, ..)) = self.toast.as_mut().filter(|_| done && asked_to_stop) {
            m.insert_str(0, "too late to stop: ");
        }
        // Read the drive again (keeping the view), whatever happened: it's the truth now.
        let open = self.loaded.as_ref().map(|l| l.root().to_path_buf());
        if let Some(open) = open.filter(|o| *o == root || touched.contains(o)) {
            self.load_library(open);
        }
        if self.view == View::Drives {
            self.refresh_drives();
        }
        match after {
            Some(After::Pack { source, target, playlist }) if done => {
                let options = PackOptions { playlists: vec![playlist], ..Default::default() };
                self.plan_pack(source, target, options)
            }
            Some(After::Synced(source)) if done => self.synced_from = Some(self.drive_at(source)),
            _ => {}
        }
        if self.quit_after_write && self.job.is_none() {
            self.quit = true;
            self.exit_message = self.toast.as_ref().map(|(m, ..)| m.clone());
        }
    }

    pub(super) fn on_progress(&mut self, job: u64, detail: String, committed: bool) {
        if let Some(j) = self.job.as_mut().filter(|j| j.id == job) {
            if !j.cancel.is_cancelled() {
                j.detail = detail;
            }
            j.committed |= committed;
        }
    }

    /// Esc while a job runs, or a cancel in the job list: planning stops at once; writing only until
    /// the databases are being written.
    pub(super) fn cancel_job(&mut self) {
        let too_late = self.too_late_to_stop();
        let Some(j) = &mut self.job else { return };
        if too_late {
            let said = j.too_late;
            self.toast(said, Level::Info);
        } else if j.writing {
            j.cancel.cancel();
            j.detail = if j.committed { "stopping once this step is done…" } else { "cancelling…" }.into();
        } else {
            j.cancel.cancel();
            self.job = None;
            self.toast("cancelled", Level::Info);
            // Its plan never arrives (`on_planned` drops it), so a cue or grid it was saving is let
            // go here: else the next save of either would be taken for this one.
            self.cue_save_failed(true);
            self.grid_save_failed(true);
        }
    }
}

#[cfg(test)]
mod tests;
