//! Drives and exports: finding what's mounted, reading a drive, and showing what's read.

use std::path::{Path, PathBuf};
use std::sync::PoisonError;
use std::time::{Duration, Instant, SystemTime};

use locallibrary::tags::TagsByTrack;
use locallibrary::vault::{ExportRecord, SnapshotInfo};
use locallibrary::{Ctx, Device, Vault, paths};
use locallibrary::{api, collection_export};
use loclib_rekordbox_db::masterdb::{self, CloudFolders};
use ratatui::widgets::TableState;

use crate::tui::browse::{self, Category, NodeId, Problems, SavedNode};
use crate::tui::keymap::{self, Act, Scope};

use super::*;

/// Every export in the vault with its snapshots, newest first.
pub type History = Vec<(ExportRecord, Vec<SnapshotInfo>)>;

/// rekordbox exported over edits made to the open drive: replaying them is offered (`y`).
pub struct ReplayOffer {
    pub root: PathBuf,
    pub drive: String,
    /// The recorded edits (journal entries).
    pub edits: usize,
}

/// Where the player opens rekordbox's collection: the files it names are full paths, so the
/// collection reads as the library of a drive at `/`, as a mix's tracks are looked for in it.
pub(in crate::tui) fn collection_root() -> PathBuf {
    PathBuf::from(locallibrary::mix::COLLECTION_ROOT)
}

/// How often the open collection's `master.db` is looked at for changes.
const COLLECTION_POLL: Duration = Duration::from_secs(1);
/// How long a change to `master.db` is left alone before it's read: a save in rekordbox is
/// several writes, to the database and its WAL.
const COLLECTION_SETTLE: Duration = Duration::from_secs(2);

/// What a change to rekordbox's collection shows in: `master.db`'s and its WAL's modification
/// times and sizes (rekordbox writes the WAL, and the database only as it checkpoints).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(in crate::tui) struct CollectionStamp([Option<(SystemTime, u64)>; 2]);

impl CollectionStamp {
    pub(in crate::tui) fn of(db: &Path) -> Self {
        let stat = |p: &Path| std::fs::metadata(p).ok().and_then(|m| Some((m.modified().ok()?, m.len())));
        CollectionStamp([stat(db), stat(&PathBuf::from(format!("{}-wal", db.display())))])
    }
}

/// A drive holds a copy of the whole of the collection at `db` (written by `collection export`),
/// made when this says.
fn copy_of_collection(root: &Path, db: &Path) -> Option<chrono::DateTime<chrono::Utc>> {
    let rec = collection_export::record(&Device::open(root).ok()?).ok()??;
    let same = |a: &Path, b: &Path| {
        a == b || std::fs::canonicalize(a).is_ok_and(|a| std::fs::canonicalize(b).is_ok_and(|b| a == b))
    };
    (rec.source.is_none() && rec.playlists.is_empty() && same(&rec.collection, db)).then_some(rec.at)
}

/// The view to come back to when the open drive is read again (after an edit, say).
struct ViewKeep {
    node: SavedNode,
    level: SavedNode,
    tree_row: Option<SavedNode>,
    track: Option<String>,
    row: usize,
    offset: usize,
}

impl App {
    /// Full drive details (this reads every drive's database).
    /// Open the drive a path or name means, straight away: from the command line, or typed.
    pub(in crate::tui) fn open_drive(&mut self, spec: &str) -> Result<(), String> {
        let root = api::resolve_drive(spec).map_err(|e| e.to_string())?.root().to_path_buf();
        if !api::drives_mounted().iter().any(|m| m.root == root) {
            self.extra_roots.push(root.clone());
        }
        self.load_library(root);
        Ok(())
    }

    /// The first read of the drive list is under way: until it answers, nothing can be said about
    /// what's plugged in.
    pub fn scanning(&self) -> bool {
        self.drives_in_flight && !self.listed
    }

    pub(in crate::tui) fn refresh_drives(&mut self) {
        if self.offline {
            return;
        }
        if self.drives_in_flight {
            self.drives_again = true;
            return;
        }
        self.drives_in_flight = true;
        let extra = self.extra_roots.clone();
        let watcher = self.watcher.clone();
        let job = move || {
            // Watching starts before the list is read: a drive mounted while it's read shows
            // as a change at the next poll.
            watcher
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .get_or_insert_with(crate::plugins::events::volume_watcher);
            let mut list = api::list_drives(&api::ListDrives { all: false });
            for root in extra {
                if !list.iter().any(|d| d.root == root)
                    && let Ok(info) = api::drive_info(&api::DriveRef { drive: root.display().to_string() })
                {
                    list.push(info);
                }
            }
            Msg::Drives(list)
        };
        self.spawn_or(job, |e| Msg::Failed(Work::Drives, e));
    }

    pub(in crate::tui) fn refresh_status(&mut self) {
        if self.status_loading || self.offline {
            return;
        }
        self.status_loading = true;
        self.prepare_states.forget();
        let root = self.vault_root.clone();
        // Saving a snapshot is in the drive's actions menu.
        let menu = keymap::key_name(&[Scope::Drives, Scope::Global], Act::DriveActions)
            .map_or_else(String::new, |k| format!(" ({k})"));
        let job = move || {
            let r = Vault::open(&root)
                .map_err(|_| format!("no vault yet: saving a snapshot of a drive{menu} makes one"))
                .and_then(|s| {
                    let req = api::FleetRequest::default();
                    api::fleet_status(Some(&s), &req, &Ctx::silent()).map_err(|e| e.to_string())
                });
            Msg::Status(r)
        };
        self.spawn_or(job, |e| Msg::Status(Err(e)));
    }

    pub(super) fn refresh_history(&mut self) {
        let root = self.vault_root.clone();
        let job = move || {
            let r = (|| -> Result<_, String> {
                let vault = Vault::open(&root)
                    .map_err(|_| "no vault yet: `locallibrary pull <drive>` creates one".to_string())?;
                let mut out = Vec::new();
                for lib in vault.exports().map_err(|e| e.to_string())? {
                    let req = api::HistoryRequest { export: lib.name.clone(), limit: Some(200) };
                    let snaps = api::history(&vault, &req).map_err(|e| e.to_string())?;
                    out.push((lib, snaps));
                }
                Ok(out)
            })();
            Msg::History(r)
        };
        self.spawn_or(job, |e| Msg::History(Err(e)));
    }

    /// Read a drive's export in the background. Reading the open drive again keeps the view.
    /// Opening one drive and then another shows the other, even if the first takes longer.
    pub(in crate::tui) fn load_library(&mut self, root: PathBuf) {
        if root == collection_root() && self.collection_db.is_some() {
            return self.load_collection();
        }
        let name = root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        self.read_from(name, root.clone(), move || root);
    }

    /// The Library view's sources: rekordbox's collection (when it's on this computer), then the
    /// drives.
    pub(in crate::tui) fn source_rows(&self) -> usize {
        usize::from(self.collection_db.is_some()) + self.drives.len()
    }

    /// The source selected, as a row of [`Self::source_rows`].
    pub(in crate::tui) fn source_row(&self) -> Option<usize> {
        let first = usize::from(self.collection_db.is_some());
        match self.collection_row && first == 1 {
            true => Some(0),
            false => self.drive_state.selected().map(|i| i + first),
        }
    }

    /// Select the source at `row`: the collection's is its own, a drive's selects the drive.
    pub(in crate::tui) fn select_source_row(&mut self, row: usize) {
        let first = usize::from(self.collection_db.is_some());
        if row < first {
            self.collection_row = true;
        } else if let Some(i) = Some(row - first).filter(|&i| i < self.drives.len()) {
            self.collection_row = false;
            self.drive_state.select(Some(i));
        }
    }

    /// Move the Library view's source selection `delta` rows.
    pub(in crate::tui) fn move_source_row(&mut self, delta: isize) {
        let Some(last) = self.source_rows().checked_sub(1) else { return };
        let at = self.source_row().unwrap_or(0) as isize;
        self.select_source_row((at + delta).clamp(0, last as isize) as usize);
    }

    /// Read rekordbox's collection in the background and show it, from `/`: its files are full
    /// paths on this computer. Reading it again (it's asked for while open) keeps the view.
    pub(in crate::tui) fn load_collection(&mut self) {
        let Some(db) = self.collection_db.clone() else {
            self.toast("rekordbox's collection isn't on this computer", Level::Info);
            return;
        };
        self.collection_row = true;
        // Taken before the read: a save while it reads shows as a change, and is read next.
        self.collection_seen = Some(CollectionStamp::of(&db));
        self.collection_change = None;
        self.loading = Some("Reading rekordbox's collection…".into());
        self.load += 1;
        let load = self.load;
        let root = collection_root();
        let failed = root.clone();
        let vault_root = self.vault_root.clone();
        let job = move || {
            let read = || -> Result<Box<Loaded>, locallibrary::Error> {
                let mut c = masterdb::open(&db, &masterdb::resolve_key(None))?;
                // Cue edits waiting to be written show as if they were.
                super::collection_writes::with_waiting(&mut c, &vault_root);
                let library = c.library_from_root(&CloudFolders::this_computer());
                let tags = TagsByTrack::from_collection(&c.tags, &library);
                let mut l = Loaded::prepare(Device::open(&root)?, library);
                l.my_tags = MyTags::Read(std::sync::Arc::new(tags));
                l.collection = Some(db);
                l.collection_cues = Some(std::sync::Arc::new(c.cues));
                l.collection_ids = c.content_ids;
                Ok(Box::new(l))
            };
            let r = read().map_err(|e| e.to_string());
            Msg::Library(load, root, r)
        };
        self.spawn_or(job, move |e| Msg::Library(load, failed, Err(e)));
    }

    /// rekordbox saves `master.db` as you work in it: the open collection is read again once a
    /// change has been left alone for [`COLLECTION_SETTLE`], keeping the view, so what the
    /// player shows is the collection as it is now. Called every tick; looks once a second.
    pub(in crate::tui) fn watch_collection(&mut self) {
        if self.last_collection_poll.elapsed() < COLLECTION_POLL {
            return;
        }
        self.last_collection_poll = Instant::now();
        let Some(db) = self.loaded.as_ref().and_then(|l| l.collection.clone()) else { return };
        if self.loading.is_some() {
            return;
        }
        let now = CollectionStamp::of(&db);
        match self.collection_change {
            _ if self.collection_seen == Some(now) => self.collection_change = None,
            Some((seen, since)) if seen == now => {
                if since.elapsed() >= COLLECTION_SETTLE {
                    self.load_collection();
                }
            }
            _ => self.collection_change = Some((now, Instant::now())),
        }
    }

    /// The drives in the list holding a copy of the whole collection that's on this computer.
    pub(in crate::tui) fn find_collection_copies(&mut self) {
        let Some(db) = self.collection_db.clone() else {
            self.collection_copies.clear();
            return;
        };
        self.collection_copies = (self.drives.iter().filter(|d| d.has_export))
            .filter_map(|d| Some((d.root.clone(), copy_of_collection(&d.root, &db)?)))
            .collect();
    }

    /// Read `name` in the background from the drive `pick` answers (`first` when picking fails),
    /// and show it.
    pub(in crate::tui) fn read_from(
        &mut self,
        name: String,
        first: PathBuf,
        pick: impl FnOnce() -> PathBuf + Send + 'static,
    ) {
        self.collection_row = false;
        self.loading = Some(format!("Reading {name}…"));
        self.load += 1;
        let load = self.load;
        let job = move || {
            let root = pick();
            let drive = api::DriveRef { drive: root.display().to_string() };
            let r = api::drive_library(&drive)
                .and_then(|view| Ok(Box::new(Loaded::prepare(Device::open_export(&root)?, view.library))));
            Msg::Library(load, root, r.map_err(|e| e.to_string()))
        };
        self.spawn_or(job, move |e| Msg::Library(load, first, Err(e)));
    }

    /// Look for tracks whose audio file is missing, in the background.
    fn check_files(&mut self) {
        let Some(l) = &self.loaded else { return };
        let (lib, root, generation) = (l.library.clone(), l.root().to_path_buf(), l.generation);
        self.spawn(move || {
            let missing = match Device::open(&root) {
                Ok(d) => lib
                    .tracks
                    .iter()
                    .map(|t| !d.checked_path(&paths::key(&t.file_path)).is_ok_and(|p| p.is_file()))
                    .collect(),
                Err(_) => Vec::new(),
            };
            Msg::Missing(generation, missing)
        });
    }

    /// The open drive went away, or came back.
    pub(super) fn check_present(&mut self, present: Option<(PathBuf, bool)>) {
        let Some((root, here)) = present else { return };
        let Some(l) = self.loaded.as_mut().filter(|l| l.root() == root) else { return };
        if !here && !l.stale {
            l.stale = true;
            self.picking = None;
            let name = self.drive_label(&root);
            self.toast(format!("{name} was unplugged: what's shown may be out of date"), Level::Error);
        } else if here && l.stale && self.loading.is_none() {
            self.load_library(root);
        }
    }

    /// Show a freshly read library. The drive that was already open keeps its view (list,
    /// folders, selection, marks); another drive starts at All tracks, or where the last run
    /// left it.
    pub(super) fn install(&mut self, root: PathBuf, mut new: Loaded) {
        let keep = self.loaded.as_ref().filter(|l| l.root() == new.root()).map(|l| self.view_keep(l));
        // The vault's sets go with every drive: the ones read last stand in until they're read
        // again, so a set shown doesn't empty meanwhile.
        new.sets = self.loaded.as_mut().and_then(|l| l.sets.take());
        new.collabs = browse::Collabs::load(&self.vault_root);
        self.keep_queue_pick(|list| list.refresh(new.root(), &new.library));
        self.queue_changed();
        self.loaded = Some(new);
        self.playing_from_library();
        self.collection_cues_to_deck();
        self.first_open();
        self.details = None;
        self.details_asked = None;
        match keep {
            Some(k) => self.restore_view(k),
            None => {
                self.query.clear();
                self.marks.clear();
                let restore = self.restore.take().filter(|(r, _)| *r == root).map(|(_, n)| n);
                let Some(l) = &mut self.loaded else { return };
                // A list remembered from before the menu (Browse › Artist › …) opens in its place
                // the same: the sidebar lists what it's in.
                if let Some(id) = restore
                    .and_then(|n| l.find_node(&n))
                    .filter(|id| !matches!(id, NodeId::Browse | NodeId::Playlists | NodeId::Category(_)))
                {
                    l.reveal(&id);
                    l.node = id;
                }
                self.playlist_state.select(l.tree_position(&l.node).or(Some(0)));
                self.track_state = TableState::default().with_selected(Some(0));
                self.visible.clear();
                self.refresh_visible();
                if let Some(i) = self.drives.iter().position(|d| d.root == root) {
                    self.drive_state.select(Some(i));
                }
            }
        }
        self.restore_queue(&root);
        self.check_files();
        self.index_library();
        self.read_sets();
        self.check_replay();
        if self.show_tags_column {
            self.read_my_tags();
        }
        self.read_fields_shown();
    }

    /// The playing track's key and BPM as the drive just read has them: written since it was
    /// opened (what analysing it worked out, say). Not while its grid is being edited, whose
    /// tempo the deck shows.
    fn playing_from_library(&mut self) {
        let Some(l) = &self.loaded else { return };
        let Some(now) = self.now.as_mut().filter(|n| n.root == l.root() && self.grid_edit.is_none()) else { return };
        let read = l.index_of(&now.track.file_path).map(|i| &l.library.tracks[i]);
        if let Some(t) = read.filter(|t| t.id == now.track.id) {
            now.track.bpm = t.bpm;
            now.track.key.clone_from(&t.key);
        }
    }

    /// Whether rekordbox exported over edits recorded on the open drive, in the background: it
    /// exported after locallibrary last wrote to the drive (or saw it; see `Device::exported_at`),
    /// and replaying the recorded edits would change something. Then replaying them is offered.
    fn check_replay(&mut self) {
        if self.replay_offer.as_ref().is_some_and(|o| self.loaded.as_ref().is_none_or(|l| l.root() != o.root)) {
            self.replay_offer = None;
        }
        let Some(l) = self.loaded.as_ref() else { return };
        let (root, generation) = (l.root().to_path_buf(), l.generation);
        if l.stale || l.is_collection() || self.replay_dismissed.contains(&root) {
            self.replay_checked = generation;
            return;
        }
        self.spawn(move || {
            let drive = api::DriveRef { drive: root.display().to_string() };
            let edits = api::edits_list(&drive).map_or(0, |e| e.len());
            // Written since: later than the state locallibrary recorded last (allowing for FAT's
            // two-second times).
            let written_since = || {
                api::drive_info(&drive).is_ok_and(|i| match (i.exported_at, &i.last_known) {
                    (Some(at), Some(known)) => at > known.at + chrono::Duration::seconds(3),
                    (Some(_), None) => true,
                    (None, _) => false,
                })
            };
            let changes =
                edits > 0 && written_since() && api::edits_replay_plan(&drive, &Ctx::silent()).is_ok_and(|p| !p.noop);
            Msg::Replay(generation, if changes { edits } else { 0 })
        });
    }

    /// `y` with the offer up: replay the edits (shows the plan first).
    pub(super) fn take_replay_offer(&mut self) {
        let Some(o) = self.replay_offer.take() else { return };
        let drive = o.root.display().to_string();
        self.plan(o.root, move |ctx| Ok(Box::new(api::edits_replay_plan(&api::DriveRef { drive }, ctx)?)));
    }

    /// Work out every sort's ranks and Browse's groups in the background.
    fn index_library(&mut self) {
        let Some(l) = &self.loaded else { return };
        let (lib, generation, by_id) = (l.library.clone(), l.generation, l.by_id.clone());
        let collabs = l.collabs.clone();
        self.spawn(move || {
            let ranks = browse::SORT_FIELDS.iter().map(|&f| (f, browse::ranks(&lib, f))).collect();
            // Problems waits for the file check, and is quick; My Tags and Sets wait for their reads.
            let later = |c: &Category| matches!(c, Category::Problems | Category::MyTags | Category::Sets);
            let groups = (Category::ALL.into_iter().filter(|c| !later(c)))
                .map(|c| (c, browse::groups(&lib, c, &by_id, &Problems::default(), None, &[], &collabs)))
                .collect();
            Msg::Indexed(generation, Box::new(Index { ranks, groups, collabs }))
        });
    }

    fn view_keep(&self, l: &Loaded) -> ViewKeep {
        let selected = self.track_state.selected();
        ViewKeep {
            node: l.save_node(&l.node),
            level: l.save_node(&l.level),
            tree_row: self.playlist_state.selected().and_then(|i| l.tree.get(i)).map(|n| l.save_node(&n.id)),
            track: selected.and_then(|s| self.visible.get(s)).map(|&i| l.library.tracks[i].file_path.clone()),
            row: selected.unwrap_or(0),
            offset: self.track_state.offset(),
        }
    }

    fn restore_view(&mut self, k: ViewKeep) {
        let Some(l) = &mut self.loaded else { return };
        l.node = l.find_node(&k.node).unwrap_or(NodeId::All);
        // A folder or category that's gone lists the menu.
        let lists = |id: &NodeId| match id {
            NodeId::Playlist(id) => l.library.playlist(*id).is_some_and(|p| p.is_folder),
            other => matches!(other, NodeId::Browse | NodeId::Playlists | NodeId::Category(_)),
        };
        l.level = l.find_node(&k.level).filter(lists).unwrap_or(NodeId::Browse);
        l.rebuild_tree();
        let row = k.tree_row.and_then(|s| l.find_node(&s)).and_then(|id| l.tree_position(&id));
        let rows = l.tree.len();
        let row = row.or_else(|| (rows > 0).then(|| self.playlist_state.selected().unwrap_or(0).min(rows - 1)));
        self.playlist_state.select(row);
        self.marks.retain(|p| l.index_of(p).is_some());
        let target = k.track.and_then(|p| l.index_of(&p));
        self.visible.clear();
        self.refresh_visible();
        let pos = target.and_then(|i| self.visible.iter().position(|&v| v == i));
        if !self.visible.is_empty() {
            self.track_state.select(Some(pos.unwrap_or(k.row.min(self.visible.len() - 1))));
            *self.track_state.offset_mut() = k.offset;
        }
    }
}

#[cfg(test)]
mod tests;
