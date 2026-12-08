//! Noticing drives come and go, and change, cheaply.
//!
//! [`VolumeWatcher`] polls the mounted volumes the way a GUI or the player would, but only
//! looks at file metadata: which volumes are mounted (and on which device), the size,
//! modification time and file id of each drive's database files, and its `.locallibrary`
//! state. No database is parsed, so polling every second costs a few `stat` calls per drive.
//! Each poll reports what happened since the last one as [`WatchEvent`]s: a drive attached,
//! detached or changed, and, when it watches a store, the store changed.
//!
//! [`LibraryStamp`] is the same metadata for one drive's databases: equal stamps mean the
//! library hasn't been rewritten, which is what keeps a parsed library valid for a cache.

use indexmap::IndexMap;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{fsutil, paths};

/// A mounted volume and the device it's on. The device matters because a mount point can show
/// up before its drive is mounted on it (macOS and udisks make the folder first): the path
/// alone wouldn't change again when the drive lands.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Mount {
    pub path: PathBuf,
    /// The device id (`st_dev` on Unix, the volume serial number on Windows).
    pub dev: u64,
}

/// The mounted volumes (see [`crate::device::mounted_volumes`]), each with its device.
pub fn mounts() -> Vec<Mount> {
    crate::device::mounted_volumes().into_iter().map(mount).collect()
}

fn mount(path: PathBuf) -> Mount {
    let dev = std::fs::metadata(&path).map_or(0, |m| fsutil::ids(&path, &m).0);
    Mount { path, dev }
}

/// One file's metadata, enough to tell that it was rewritten.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct FileStamp {
    pub len: u64,
    pub modified: Option<SystemTime>,
    /// The file's id on its file system (the inode on Unix, the file index on Windows). Files are
    /// replaced by renaming a new one into place, which changes it even within FAT's 2-second
    /// timestamps.
    pub ino: u64,
}

impl FileStamp {
    /// The file at `path`, if it is one. Taken between this process's renames: on Windows the
    /// handles it opens would fail one over the file (see [`crate::fsutil::replace`]).
    pub fn of(path: &Path) -> Option<FileStamp> {
        crate::fsutil::unreplaced(|| {
            let m = std::fs::metadata(path).ok().filter(std::fs::Metadata::is_file)?;
            Some(FileStamp { len: m.len(), modified: m.modified().ok(), ino: fsutil::ids(path, &m).1 })
        })
    }
}

/// The metadata of a drive's database files ([`paths::DATABASE_FILES`]: `export.pdb`,
/// `exportExt.pdb`, OneLibrary and its WAL). Equal stamps mean none of them was rewritten.
#[derive(Debug, Clone, Default, PartialEq, Eq, Hash)]
pub struct LibraryStamp([Option<FileStamp>; 4]);

impl LibraryStamp {
    pub fn of(root: &Path) -> LibraryStamp {
        LibraryStamp(paths::DATABASE_FILES.map(|key| FileStamp::of(&paths::to_fs(root, key))))
    }

    /// Whether the drive holds a rekordbox export (either database).
    pub fn has_export(&self) -> bool {
        let [pdb, _, plus, _] = &self.0;
        pdb.is_some() || plus.is_some()
    }
}

/// A mounted drive, as cheaply as it can be described: no database is read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct MountedDrive {
    pub root: PathBuf,
    /// The identity locallibrary gave it (`.locallibrary/state.json`), if any.
    pub id: Option<Uuid>,
    /// Its adopted name, else the volume's name.
    pub name: String,
    /// Whether it holds a rekordbox export (either database).
    pub has_export: bool,
}

/// The part of `state.json` a listing needs.
#[derive(Deserialize, JsonSchema)]
struct Identity {
    id: Uuid,
    name: String,
}

fn state_path(root: &Path) -> PathBuf {
    root.join(paths::STATE_DIR).join("state.json")
}

fn describe(root: PathBuf, library: &LibraryStamp) -> MountedDrive {
    let identity: Option<Identity> = crate::fsutil::read_json_opt(&state_path(&root)).ok().flatten();
    let volume =
        root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| root.display().to_string());
    MountedDrive {
        id: identity.as_ref().map(|i| i.id),
        name: identity.map_or(volume, |i| i.name),
        has_export: library.has_export(),
        root,
    }
}

/// Every mounted volume (blank ones too: a blank drive is a sync target), described without
/// reading a database.
pub fn mounted_drives() -> Vec<MountedDrive> {
    mounts()
        .into_iter()
        .map(|m| {
            let root = crate::device::dunce_canonicalize(&m.path);
            let stamp = LibraryStamp::of(&root);
            describe(root, &stamp)
        })
        .collect()
}

/// What changed on a drive (see [`WatchEvent::Changed`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
#[non_exhaustive]
pub enum DriveChange {
    /// Its database files: an export, an edit, a sync, or a player recording history.
    Databases,
    /// Its `.locallibrary` state: its identity, name, library or lineage.
    State,
}

/// What a poll noticed.
#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema)]
#[serde(tag = "event")]
#[non_exhaustive]
pub enum WatchEvent {
    /// A volume was mounted (or a different one mounted where another was).
    #[serde(rename = "drive.attached")]
    Attached(MountedDrive),
    /// A volume went away; the drive as it was last seen.
    #[serde(rename = "drive.detached")]
    Detached(MountedDrive),
    /// A mounted drive's databases or state changed.
    #[serde(rename = "drive.changed")]
    Changed {
        #[serde(flatten)]
        drive: MountedDrive,
        changed: Vec<DriveChange>,
    },
    /// The store's libraries, snapshots, labels, drive registry, settings, smart playlists or
    /// sets changed.
    #[serde(rename = "store.changed")]
    StoreChanged { root: PathBuf, changed: Vec<&'static str> },
    /// rekordbox's library on this computer changed: its `master.db` (or the log rekordbox
    /// writes beside it) was written.
    #[serde(rename = "collection.changed")]
    CollectionChanged,
    /// rekordbox started on this computer.
    #[serde(rename = "rekordbox.started")]
    RekordboxStarted,
    /// rekordbox quit on this computer.
    #[serde(rename = "rekordbox.quit")]
    RekordboxQuit,
}

impl WatchEvent {
    /// The `event` name, e.g. `drive.attached`.
    pub fn kind(&self) -> &'static str {
        match self {
            WatchEvent::Attached(_) => "drive.attached",
            WatchEvent::Detached(_) => "drive.detached",
            WatchEvent::Changed { .. } => "drive.changed",
            WatchEvent::StoreChanged { .. } => "store.changed",
            WatchEvent::CollectionChanged => "collection.changed",
            WatchEvent::RekordboxStarted => "rekordbox.started",
            WatchEvent::RekordboxQuit => "rekordbox.quit",
        }
    }

    /// The drive it's about, if it's about one.
    pub fn drive(&self) -> Option<&MountedDrive> {
        match self {
            WatchEvent::Attached(d) | WatchEvent::Detached(d) | WatchEvent::Changed { drive: d, .. } => Some(d),
            WatchEvent::StoreChanged { .. }
            | WatchEvent::CollectionChanged
            | WatchEvent::RekordboxStarted
            | WatchEvent::RekordboxQuit => None,
        }
    }
}

/// The store's files a [`WatchEvent::StoreChanged`] names, by what they hold.
const STORE_FILES: [(&str, &str); 7] = [
    ("libraries", "libraries.json"),
    ("labels", "labels.json"),
    ("pruned", "pruned.json"),
    ("drives", "drives.json"),
    ("settings", "settings.json"),
    ("smart", "smart.json"),
    ("sets", crate::sets::SETS_FILE),
];

/// The store's metadata: its small JSON files, and the snapshots folder (whose modification
/// time changes when a snapshot is added or removed).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct StoreStamp {
    files: [Option<FileStamp>; STORE_FILES.len()],
    snapshots: Option<(Option<SystemTime>, u64)>,
}

impl StoreStamp {
    fn of(root: &Path) -> StoreStamp {
        let dir = root.join("snapshots");
        let snapshots = std::fs::metadata(&dir).ok().map(|m| (m.modified().ok(), fsutil::ids(&dir, &m).1));
        StoreStamp { files: STORE_FILES.map(|(_, f)| FileStamp::of(&root.join(f))), snapshots }
    }

    /// What differs from `other`.
    fn changes(&self, other: &StoreStamp) -> Vec<&'static str> {
        let mut out: Vec<&'static str> =
            (0..STORE_FILES.len()).filter(|&i| self.files[i] != other.files[i]).map(|i| STORE_FILES[i].0).collect();
        if self.snapshots != other.snapshots {
            out.push("snapshots");
        }
        out
    }
}

/// How often [`VolumeWatcher::with_collection`] looks for rekordbox's process.
pub const RUNNING_EVERY: std::time::Duration = std::time::Duration::from_secs(5);

/// rekordbox's library on this computer as last seen: `master.db` and the write-ahead log
/// rekordbox writes beside it (`master.db-wal`), and whether rekordbox was running.
#[derive(Debug, Clone)]
struct Collection {
    master_db: Option<PathBuf>,
    files: [Option<FileStamp>; 2],
    running: fn() -> bool,
    was_running: bool,
    /// When the process was last looked for.
    looked: std::time::Instant,
}

impl Collection {
    /// From what's there now: nothing is reported for it.
    fn new(master_db: Option<PathBuf>, running: fn() -> bool, now: std::time::Instant) -> Collection {
        let files = Collection::stamps(master_db.as_deref());
        Collection { master_db, files, running, was_running: running(), looked: now }
    }

    fn stamps(master_db: Option<&Path>) -> [Option<FileStamp>; 2] {
        let wal = |db: &Path| {
            let mut name = db.as_os_str().to_os_string();
            name.push("-wal");
            PathBuf::from(name)
        };
        [master_db.and_then(FileStamp::of), master_db.map(wal).as_deref().and_then(FileStamp::of)]
    }

    /// What changed since the last poll, at `now`: the library written, rekordbox started or
    /// quit (looked for once [`RUNNING_EVERY`] has passed).
    fn poll(&mut self, now: std::time::Instant) -> Vec<WatchEvent> {
        let mut out = Vec::new();
        let files = Collection::stamps(self.master_db.as_deref());
        if files != self.files {
            self.files = files;
            out.push(WatchEvent::CollectionChanged);
        }
        if now.duration_since(self.looked) >= RUNNING_EVERY {
            self.looked = now;
            let running = (self.running)();
            if running != self.was_running {
                self.was_running = running;
                out.push(if running { WatchEvent::RekordboxStarted } else { WatchEvent::RekordboxQuit });
            }
        }
        out
    }
}

/// Where the volumes come from.
#[derive(Debug, Clone)]
enum Volumes {
    /// The OS's mounted volumes (or `$LOCALLIBRARY_VOLUMES`).
    Mounted,
    /// The subfolders of these folders.
    Folders(Vec<PathBuf>),
}

/// A mounted volume as last seen.
#[derive(Debug, Clone)]
struct Seen {
    dev: u64,
    library: LibraryStamp,
    state: Option<FileStamp>,
    drive: MountedDrive,
}

impl Seen {
    fn new(m: &Mount) -> Seen {
        let root = crate::device::dunce_canonicalize(&m.path);
        let library = LibraryStamp::of(&root);
        let state = FileStamp::of(&state_path(&root));
        Seen { dev: m.dev, drive: describe(root, &library), library, state }
    }
}

/// Polls the mounted volumes (and optionally a store) and says what changed since the last
/// poll. It starts from what's there when it's made: drives already mounted aren't reported.
#[derive(Debug, Clone)]
pub struct VolumeWatcher {
    volumes: Volumes,
    /// By mount path.
    seen: IndexMap<PathBuf, Seen>,
    store: Option<(PathBuf, StoreStamp)>,
    collection: Option<Collection>,
}

impl Default for VolumeWatcher {
    fn default() -> Self {
        VolumeWatcher::new()
    }
}

impl VolumeWatcher {
    /// Watches the mounted volumes ([`mounts`]).
    pub fn new() -> VolumeWatcher {
        VolumeWatcher::start(Volumes::Mounted)
    }

    /// Watches the subfolders of `folders` as if they were mounted volumes (as
    /// `$LOCALLIBRARY_VOLUMES` does, without changing the environment).
    pub fn in_folders(folders: Vec<PathBuf>) -> VolumeWatcher {
        VolumeWatcher::start(Volumes::Folders(folders))
    }

    fn start(volumes: Volumes) -> VolumeWatcher {
        let mut w = VolumeWatcher { volumes, seen: IndexMap::new(), store: None, collection: None };
        w.seen = w.list().iter().map(|m| (m.path.clone(), Seen::new(m))).collect();
        w
    }

    /// Also watch rekordbox's library on this computer, its `master.db` where
    /// [`loclib_rekordbox_db::masterdb::default_path`] finds it ([`WatchEvent::CollectionChanged`]), and whether
    /// rekordbox is running ([`WatchEvent::RekordboxStarted`], [`WatchEvent::RekordboxQuit`]). For
    /// plugins listening for them: looking for rekordbox's process costs more than a `stat`, so
    /// it's done only every [`RUNNING_EVERY`].
    pub fn with_collection(self) -> VolumeWatcher {
        let master_db = loclib_rekordbox_db::masterdb::default_path();
        self.watching_collection(master_db, loclib_rekordbox_db::masterdb::files::rekordbox_running)
    }

    /// [`VolumeWatcher::with_collection`] of the `master.db` at `master_db`, with `running` saying
    /// whether rekordbox is: tests give their own.
    pub(crate) fn watching_collection(mut self, master_db: Option<PathBuf>, running: fn() -> bool) -> VolumeWatcher {
        self.collection = Some(Collection::new(master_db, running, std::time::Instant::now()));
        self
    }

    /// Also watch the store at `root` ([`WatchEvent::StoreChanged`]).
    pub fn with_store(mut self, root: &Path) -> VolumeWatcher {
        self.store = Some((root.to_path_buf(), StoreStamp::of(root)));
        self
    }

    fn list(&self) -> Vec<Mount> {
        match &self.volumes {
            Volumes::Mounted => mounts(),
            Volumes::Folders(folders) => crate::device::volumes_in(folders).into_iter().map(mount).collect(),
        }
    }

    /// The drives mounted at the last poll.
    pub fn drives(&self) -> Vec<MountedDrive> {
        self.seen.values().map(|s| s.drive.clone()).collect()
    }

    /// Looks again, and says what changed since the last look: detachments first, then
    /// attachments, then changes, each in mount path order, then the store.
    pub fn poll(&mut self) -> Vec<WatchEvent> {
        let now = self.list();
        let mut detached = Vec::new();
        let mut attached = Vec::new();
        let mut changed = Vec::new();
        let gone: Vec<PathBuf> = self
            .seen
            .iter()
            .filter(|(path, seen)| !now.iter().any(|m| m.path == **path && m.dev == seen.dev))
            .map(|(path, _)| path.clone())
            .collect();
        for path in gone {
            if let Some(seen) = self.seen.shift_remove(&path) {
                detached.push(WatchEvent::Detached(seen.drive));
            }
        }
        for m in &now {
            let Some(seen) = self.seen.get_mut(&m.path) else {
                let seen = Seen::new(m);
                attached.push(WatchEvent::Attached(seen.drive.clone()));
                self.seen.insert_sorted(m.path.clone(), seen);
                continue;
            };
            let root = seen.drive.root.clone();
            let (library, state) = (LibraryStamp::of(&root), FileStamp::of(&state_path(&root)));
            let mut what = Vec::new();
            if library != seen.library {
                what.push(DriveChange::Databases);
            }
            if state != seen.state {
                what.push(DriveChange::State);
            }
            if !what.is_empty() {
                seen.drive = describe(root, &library);
                (seen.library, seen.state) = (library, state);
                changed.push(WatchEvent::Changed { drive: seen.drive.clone(), changed: what });
            }
        }
        let mut out = detached;
        out.append(&mut attached);
        out.append(&mut changed);
        if let Some((root, stamp)) = &mut self.store {
            let now = StoreStamp::of(root);
            let what = now.changes(stamp);
            if !what.is_empty() {
                *stamp = now;
                out.push(WatchEvent::StoreChanged { root: root.clone(), changed: what });
            }
        }
        if let Some(c) = &mut self.collection {
            out.extend(c.poll(std::time::Instant::now()));
        }
        out
    }
}

#[cfg(test)]
mod tests;
