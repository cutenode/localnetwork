//! The vault: where this computer keeps export snapshots.
//!
//! ```text
//! <vault>/
//!   vault.json            format marker + vault id
//!   objects/ab/cdef...    file contents, addressed by BLAKE3 hash (deduplicated across
//!                         snapshots, exports and drives), read-only since a write through
//!                         a link to one would leave it under the wrong name (see crate::view;
//!                         older objects stay as they were until a view links them)
//!   snapshots/<id>.json   one manifest per snapshot: every file's path/size/mtime/hash, the
//!                         parent snapshot(s), export summary and drive lineage
//!   snapshots.idx         each snapshot's details without its file list, rebuilt as snapshots
//!                         are read (see index)
//!   exports.json        named exports and their head snapshot
//!   labels.json           names given to snapshots (`pull --label`)
//!   pruned.json           what's left of snapshots `vault prune` removed (their parents), so
//!                         history still walks through them
//!   views.json            the folders of links `vault browse` has open (see crate::view)
//!   views.lock            held while views.json is read and written back
//!   drives.json           drives seen so far (id -> name, last mount point, export)
//!   drives.lock           held while drives.json is read and written back (see
//!                         Vault::update_drives)
//!   settings.json         the settings profile (see crate::settings)
//!   players.json          the player models `check` uses when none are given (see
//!                         crate::equipment::Remembered)
//!   vault-prefs.json      what's set for the vault on this computer (see prefs)
//!   lock                  advisory lock so a CLI and a GUI can't write concurrently, and
//!                         two can't make the vault at once (see Vault::open_or_init)
//! ```
//!
//! Snapshots form a DAG through `parents`, so "is X newer than Y" can be answered from
//! history, and any previous state of an export can be restored onto a drive.

use indexmap::IndexMap;
use std::collections::VecDeque;

use rustc_hash::FxHashSet;
use std::fs;
use std::path::{Path, PathBuf};

use chrono::{DateTime, Utc};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::device::LineageEntry;
use crate::error::IoContext;
use crate::error::{Action, Reason};
use crate::fsutil;
use crate::hash::{self, Hash};
use crate::local_time;
use crate::model::LibrarySummary;
use crate::progress::{Ctx, Event, Phase};
use crate::settings::SettingsProfile;
use crate::tree::FileEntry;
use crate::{Error, Result};

pub const VAULT_FORMAT: u32 = 1;

/// The newest manifest format this version reads. A manifest says the oldest reader it needs in
/// its `min_reader`, and one that needs a newer reader is refused (see "Changing what the vault
/// keeps" in apps/locallibrary/CONTRIBUTING.md).
pub const MANIFEST_READER: u32 = 1;

/// What the player remembers between runs, in the vault once there is one.
pub const PLAYER_FILE: &str = "tui.json";

/// The keys set in the player, beside [`PLAYER_FILE`] (see [`crate::keybinds`]).
pub const KEYBINDS_FILE: &str = "keybinds.json";

/// Marks the keys as taken down, beside [`KEYBINDS_FILE`] (see [`crate::keybinds::kept_off`]).
pub const KEYBINDS_OFF_FILE: &str = "keybinds.unpublished";

/// Where the player keeps [`PLAYER_FILE`] while there's no vault at `vault_root`: a folder beside
/// it (`locallibrary-player` next to `locallibrary`), since the vault refuses to be set up in a
/// folder that holds anything else.
pub fn player_fallback(vault_root: &Path) -> Option<PathBuf> {
    let name = vault_root.file_name()?.to_string_lossy();
    Some(vault_root.with_file_name(format!("{name}-player")))
}

/// Where the player writes its files ([`PLAYER_FILE`], [`KEYBINDS_FILE`]): the vault once there is
/// one, else [`player_fallback`]. The player mustn't be the first to make the vault's folder.
pub fn player_dir(vault_root: &Path) -> Option<PathBuf> {
    match vault_root.join("vault.json").is_file() {
        true => Some(vault_root.to_path_buf()),
        false => player_fallback(vault_root),
    }
}

/// Where the player reads its file `name` from: the vault's when the vault has it, else the one
/// beside the vault, written before there was a vault (the player's next write moves it in).
pub fn player_file(vault_root: &Path, name: &str) -> Option<PathBuf> {
    let file = vault_root.join(name);
    match vault_root.join("vault.json").is_file() && file.is_file() {
        true => Some(file),
        false => player_fallback(vault_root).map(|d| d.join(name)),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
struct VaultMeta {
    format: u32,
    id: Uuid,
    #[serde(with = "loclib_model::timestamp::Timestamp")]
    created: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ExportRecord {
    pub id: Uuid,
    pub name: String,
    pub head: Option<Hash>,
    #[serde(with = "loclib_model::timestamp::Timestamp")]
    pub created: DateTime<Utc>,
    #[serde(with = "loclib_model::timestamp::Timestamp")]
    pub updated: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct DriveRecord {
    pub id: Uuid,
    pub name: String,
    #[serde(default)]
    pub export_id: Option<Uuid>,
    pub last_mount: PathBuf,
    #[serde(with = "loclib_model::timestamp::Timestamp")]
    pub last_seen: DateTime<Utc>,
    #[serde(default)]
    pub last_fingerprint: Option<Hash>,
    /// What the drive is for (see [`crate::fleet`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<crate::fleet::Role>,
    /// The disk it was last seen on: hints for spotting copies and drives erased elsewhere.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hardware: Option<crate::fleet::Hardware>,
    /// Size of its volume when last seen.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub capacity: Option<u64>,
    #[serde(default)]
    pub log: crate::fleet::DriveLog,
}

impl DriveRecord {
    pub fn new(id: Uuid, name: impl Into<String>, last_mount: PathBuf) -> Self {
        DriveRecord {
            id,
            name: name.into(),
            export_id: None,
            last_mount,
            last_seen: loclib_model::timestamp::now(),
            last_fingerprint: None,
            role: None,
            hardware: None,
            capacity: None,
            log: Default::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SnapshotSource {
    pub drive_id: Option<Uuid>,
    pub drive_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Snapshot {
    pub id: Hash,
    pub export_id: Uuid,
    pub parents: Vec<Hash>,
    #[serde(with = "loclib_model::timestamp::Timestamp")]
    pub created: DateTime<Utc>,
    #[serde(default)]
    pub message: Option<String>,
    #[serde(default)]
    pub source: Option<SnapshotSource>,
    pub fingerprint: Hash,
    pub summary: LibrarySummary,
    /// Lineage of the drive this snapshot was taken from, ending with this state. Pushing the
    /// snapshot to a drive hands the drive this history.
    #[serde(default)]
    pub lineage: Vec<LineageEntry>,
    /// Every library file, all hashed.
    pub files: Vec<FileEntry>,
    /// The oldest manifest reader ([`MANIFEST_READER`]) that can read it. Not part of its id.
    pub min_reader: u32,
}

/// Snapshot without its file list, for listings.
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct SnapshotInfo {
    pub id: Hash,
    pub short_id: String,
    pub export_id: Uuid,
    pub parents: Vec<Hash>,
    #[serde(with = "loclib_model::timestamp::Timestamp")]
    pub created: DateTime<Utc>,
    pub message: Option<String>,
    pub source: Option<SnapshotSource>,
    pub fingerprint: Hash,
    pub summary: LibrarySummary,
    pub files: usize,
    pub bytes: u64,
    /// Its labels (see [`Vault::add_label`]). Empty from [`Snapshot::info`]; the vault's
    /// listings fill them in.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub labels: Vec<String>,
    /// Off the line back from the export's latest: saved beside it (a drive back from a set, see
    /// [`crate::sync::pull_beside`]). False from [`Snapshot::info`]; [`crate::api::history`]
    /// fills it in.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub beside: bool,
}

/// A name given to a snapshot (`pull --label "before NYE"`). Labels are unique in a vault (any
/// case), stand in for the snapshot's id wherever one is asked for, and keep the snapshot from
/// being pruned or collected.
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SnapshotLabel {
    pub name: String,
    pub snapshot: Hash,
    #[serde(with = "loclib_model::timestamp::Timestamp")]
    pub created: DateTime<Utc>,
}

impl Snapshot {
    pub fn info(&self) -> SnapshotInfo {
        SnapshotHead {
            id: self.id,
            export_id: self.export_id,
            parents: self.parents.clone(),
            created: self.created,
            message: self.message.clone(),
            source: self.source.clone(),
            fingerprint: self.fingerprint,
            summary: self.summary.clone(),
            files: self.files.iter().map(|f| FileSize { size: f.size }).collect(),
            min_reader: self.min_reader,
        }
        .info()
    }

    pub(crate) fn compute_id(&self) -> Hash {
        #[derive(Serialize)]
        struct Content<'a> {
            export_id: &'a Uuid,
            parents: &'a [Hash],
            created: &'a DateTime<Utc>,
            message: &'a Option<String>,
            fingerprint: &'a Hash,
            files: &'a [FileEntry],
        }
        let bytes = serde_json::to_vec(&Content {
            export_id: &self.export_id,
            parents: &self.parents,
            created: &self.created,
            message: &self.message,
            fingerprint: &self.fingerprint,
            files: &self.files,
        })
        .expect("snapshot serialises");
        Hash::of(&bytes)
    }
}

/// A manifest as [`Vault::load_info`] reads it: each file's size, and nothing else of the file
/// list. [`Snapshot::info`] goes through it too, so a [`SnapshotInfo`] is made in one place.
#[derive(Deserialize)]
struct SnapshotHead {
    id: Hash,
    export_id: Uuid,
    parents: Vec<Hash>,
    #[serde(with = "loclib_model::timestamp::Timestamp")]
    created: DateTime<Utc>,
    #[serde(default)]
    message: Option<String>,
    #[serde(default)]
    source: Option<SnapshotSource>,
    fingerprint: Hash,
    summary: LibrarySummary,
    files: Vec<FileSize>,
    min_reader: u32,
}

#[derive(Deserialize)]
struct FileSize {
    size: u64,
}

/// A manifest's `min_reader` alone, read when the manifest won't read as this version knows it:
/// one a newer version wrote is then refused as that, not by the first key this one doesn't know.
#[derive(Deserialize)]
struct MinReader {
    min_reader: u32,
}

impl SnapshotHead {
    fn info(self) -> SnapshotInfo {
        SnapshotInfo {
            id: self.id,
            short_id: self.id.short(),
            export_id: self.export_id,
            parents: self.parents,
            created: self.created,
            message: self.message,
            source: self.source,
            fingerprint: self.fingerprint,
            summary: self.summary,
            files: self.files.len(),
            bytes: self.files.iter().map(|f| f.size).sum(),
            labels: Vec::new(),
            beside: false,
        }
    }
}

/// What's left of a snapshot `vault prune` removed: enough to walk history through it.
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PrunedSnapshot {
    pub export_id: Uuid,
    pub parents: Vec<Hash>,
    #[serde(with = "loclib_model::timestamp::Timestamp")]
    pub created: DateTime<Utc>,
    pub fingerprint: Hash,
    /// When it was pruned.
    #[serde(with = "loclib_model::timestamp::Timestamp")]
    pub pruned: DateTime<Utc>,
}

#[derive(Debug, Clone, Default, Serialize, JsonSchema)]
pub struct VaultStats {
    pub exports: usize,
    pub snapshots: usize,
    pub objects: usize,
    pub object_bytes: u64,
    pub drives: usize,
}

#[derive(Debug, Clone, Default, Serialize, JsonSchema)]
pub struct GcReport {
    pub removed_objects: usize,
    pub freed_bytes: u64,
    pub removed_snapshots: usize,
    pub dry_run: bool,
}

/// What collecting garbage deletes (see [`Vault::garbage`]).
pub(crate) struct Garbage {
    pub snapshots: Vec<Hash>,
    /// Stored files and their sizes.
    pub objects: Vec<(Hash, u64)>,
    /// `pruned.json` without what nothing reaches, when that's less.
    pub pruned: Option<IndexMap<Hash, PrunedSnapshot>>,
}

#[derive(Debug, Clone, Default, Serialize, JsonSchema)]
pub struct VerifyReport {
    pub checked: usize,
    pub corrupt: Vec<String>,
    pub missing: Vec<String>,
    /// Snapshots whose manifest no longer hashes to its id.
    pub damaged_snapshots: Vec<Hash>,
}

#[derive(Debug, Clone)]
pub struct Vault {
    root: PathBuf,
}

/// A vault in a temporary folder, which is removed on drop (see [`Vault::temporary`]).
pub struct TemporaryVault {
    pub vault: Vault,
    _dir: tempfile::TempDir,
}

/// Held while modifying the vault. Released on drop.
pub struct VaultLock {
    _lock: fsutil::FileLock,
}

impl Vault {
    /// `$LOCALLIBRARY_VAULT`, else the platform data directory (e.g.
    /// `~/Library/Application Support/locallibrary` on macOS).
    pub fn default_root() -> PathBuf {
        if let Some(p) = std::env::var_os("LOCALLIBRARY_VAULT") {
            return PathBuf::from(p);
        }
        directories::ProjectDirs::from("", "", "locallibrary")
            .map(|d| d.data_dir().to_path_buf())
            .unwrap_or_else(|| PathBuf::from(".locallibrary-vault"))
    }

    /// Open a vault, creating it if the directory is empty or missing, or holds only what
    /// locallibrary itself keeps beside a vault (an older version wrote some of it before the
    /// vault was made: fingerprints, mix reports, the profile document), or what a make cut off
    /// before `vault.json` left, which it finishes. Two making it at once (the sidecar's workers,
    /// a CLI beside them) make one vault: one makes it under its lock while the others wait, then
    /// open it.
    pub fn open_or_init(root: impl AsRef<Path>) -> Result<Vault> {
        let root = root.as_ref().to_path_buf();
        let meta_path = root.join("vault.json");
        if meta_path.exists() {
            return Vault::open(root);
        }
        // Before the lock file is written into it, so a folder that's someone else's is left
        // as it was; what another process making the vault has made so far doesn't count.
        Vault::holds_only_ours(&root, true)?;
        fs::create_dir_all(&root).at(&root)?;
        let _lock = fsutil::FileLock::wait(&root.join("lock"))?;
        if !meta_path.exists() {
            Vault::holds_only_ours(&root, false)?;
            for d in ["objects", "snapshots"] {
                fs::create_dir_all(root.join(d)).at(root.join(d))?;
            }
            fsutil::write_json_atomic(
                &meta_path,
                &VaultMeta { format: VAULT_FORMAT, id: Uuid::new_v4(), created: loclib_model::timestamp::now() },
            )?;
        }
        Vault::open(root)
    }

    /// A new vault in a temporary folder.
    pub fn temporary() -> Result<TemporaryVault> {
        let dir = tempfile::tempdir().at(std::env::temp_dir())?;
        Ok(TemporaryVault { vault: Vault::open_or_init(dir.path().join("vault"))?, _dir: dir })
    }

    /// Refuses `root` unless it holds only what locallibrary keeps beside a vault, the lock for
    /// making one, and what a make cut off before `vault.json` left. With `making` (before the
    /// lock, while another process may be making it), also whatever making the vault writes, as
    /// far as it got.
    fn holds_only_ours(root: &Path, making: bool) -> Result<()> {
        const OURS: [&str; 7] = [
            crate::audio_cache::CACHE_DIR,
            crate::mix::report::REPORTS_DIR,
            "profile-document.json",
            PLAYER_FILE,
            KEYBINDS_FILE,
            KEYBINDS_OFF_FILE,
            "lock",
        ];
        const MAKING: [&str; 3] = ["objects", "snapshots", "vault.json"];
        for e in fs::read_dir(root).into_iter().flatten() {
            let ours = e.as_ref().is_ok_and(|e| {
                let name = e.file_name();
                let name = name.to_string_lossy();
                OURS.contains(&&*name) || Vault::left_by_making(e) || (making && MAKING.contains(&&*name))
            });
            if !ours {
                return Err(Error::invalid(format!(
                    "{} is not empty and is not an locallibrary vault",
                    root.display()
                )));
            }
        }
        Ok(())
    }

    /// Whether `entry`, in a folder with no `vault.json`, is what making a vault there (or a copy,
    /// see [`crate::offsite::copy`]) left when it was cut off: `objects/` or `snapshots/` still
    /// empty, or a temp file (such as the one `vault.json` was being written through). A vault is
    /// made under its lock, so to whoever holds it they're leftovers: nobody else is making it.
    pub(crate) fn left_by_making(entry: &fs::DirEntry) -> bool {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        let is_empty_dir = || {
            entry.file_type().is_ok_and(|t| t.is_dir())
                && fs::read_dir(entry.path()).is_ok_and(|mut d| d.next().is_none())
        };
        name.starts_with(crate::paths::TEMP_PREFIX) || (["objects", "snapshots"].contains(&&*name) && is_empty_dir())
    }

    /// The vault at `root` if there is one (never made here); one that's there but can't be read
    /// (newer, or its `vault.json` broken) is an error, not "none".
    pub fn open_existing(root: impl AsRef<Path>) -> Result<Option<Vault>> {
        let root = root.as_ref();
        if !root.join("vault.json").exists() {
            return Ok(None);
        }
        Vault::open(root).map(Some)
    }

    pub fn open(root: impl AsRef<Path>) -> Result<Vault> {
        let root = root.as_ref().to_path_buf();
        let meta: VaultMeta = fsutil::read_json(&root.join("vault.json"))
            .map_err(|_| Error::NotFound(format!("no locallibrary vault at {}", root.display())))?;
        if meta.format > VAULT_FORMAT {
            return Err(Error::invalid(format!(
                "vault format {} is newer than this version of locallibrary supports ({VAULT_FORMAT})",
                meta.format
            )));
        }
        index::forget(&root);
        Ok(Vault { root })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// The vault's id (its copies share it).
    pub fn id(&self) -> Result<Uuid> {
        Ok(fsutil::read_json::<VaultMeta>(&self.root.join("vault.json"))?.id)
    }

    /// Take the vault's write lock (fails fast if another process holds it).
    pub fn lock(&self) -> Result<VaultLock> {
        match fsutil::FileLock::try_take(&self.root.join("lock"))? {
            Some(lock) => Ok(VaultLock { _lock: lock }),
            None => Err(Error::Locked(self.root.clone())),
        }
    }

    // -- objects ----------------------------------------------------------------------------

    pub fn object_path(&self, h: &Hash) -> PathBuf {
        let hex = h.to_hex();
        self.root.join("objects").join(&hex[..2]).join(&hex[2..])
    }

    pub fn has_object(&self, h: &Hash) -> bool {
        self.object_path(h).is_file()
    }

    /// Whether the vault holds the object `h` at its full `size`. New objects are renamed into
    /// place before they're flushed (see [`Vault::import_file`]), so a crash can leave one cut
    /// short under its right name: imports check the size before trusting it.
    pub(crate) fn holds(&self, h: &Hash, size: u64) -> bool {
        fs::metadata(self.object_path(h)).is_ok_and(|m| m.is_file() && m.len() == size)
    }

    /// Import a file. If `known` (a hash from a trusted cache) is given and the object already
    /// exists at the file's size, the file is not read at all. New objects (and ones a crash cut
    /// short, which are replaced) are not fsynced individually; call [`Vault::flush_objects`]
    /// before recording a snapshot that references them.
    pub fn import_file(&self, src: &Path, known: Option<Hash>, ctx: &Ctx<'_>) -> Result<(Hash, bool)> {
        if let Some(h) = known
            && self.holds(&h, fs::metadata(src).at(src)?.len())
        {
            return Ok((h, false));
        }
        self.writing(|| {
            let tmp_dir = self.root.join("objects").join("tmp");
            fs::create_dir_all(&tmp_dir).at(&tmp_dir)?;
            let tmp = fsutil::temp_in(tempfile::Builder::new().prefix("import-"), &tmp_dir)?;
            let tmp_path = tmp.path().to_path_buf();
            let (tmp, h) = fsutil::copy_into(src, tmp, &tmp_path, ctx)?;
            let size = tmp.as_file().metadata().at(&tmp_path)?.len();
            if self.holds(&h, size) {
                return Ok((h, false));
            }
            self.keep_object(tmp.into_temp_path(), &h)?;
            Ok((h, true))
        })
    }

    /// Keep the finished temp file `tmp` as the object `h`, read-only before it's there to be
    /// linked to. Best effort: FAT keeps no permissions and Linux refuses to set them there, and
    /// `vault browse`, the one thing that relies on them, checks for itself.
    pub(crate) fn keep_object(&self, tmp: tempfile::TempPath, h: &Hash) -> Result<()> {
        let _ = fsutil::seal(&tmp);
        let dst = self.object_path(h);
        let parent = dst.parent().expect("object path has parent");
        fs::create_dir_all(parent).at(parent)?;
        fsutil::replace(tmp, &dst)
    }

    /// Make imported objects durable.
    pub fn flush_objects(&self, hashes: &[Hash]) -> Result<()> {
        fsutil::flush(&hashes.iter().map(|h| self.object_path(h)).collect::<Vec<_>>())
    }

    pub fn import_bytes(&self, bytes: &[u8]) -> Result<Hash> {
        let h = Hash::of(bytes);
        if !self.holds(&h, bytes.len() as u64) {
            self.writing(|| self.keep_object(fsutil::stage_bytes(&self.object_path(&h), bytes)?.into_temp_path(), &h))?;
        }
        Ok(h)
    }

    /// `write`, with a write the vault refuses (a read-only folder, or one this user can't write)
    /// said of the vault, not of the file or folder in it: which one fails first follows the new
    /// objects' hashes (a fan-out folder in `objects`, or `snapshots` when that one's there), and
    /// a drive's encrypted `exportLibrary.db` hashes differently each time it's written.
    fn writing<T>(&self, write: impl FnOnce() -> Result<T>) -> Result<T> {
        write().map_err(|e| self.refusing(e))
    }

    /// `e`, said of the vault if it's a write the vault refused (see [`Vault::writing`]).
    pub(crate) fn refusing(&self, e: Error) -> Error {
        use std::io::ErrorKind::{PermissionDenied, ReadOnlyFilesystem};
        match e {
            Error::Io { path, source }
                if path.starts_with(&self.root) && matches!(source.kind(), PermissionDenied | ReadOnlyFilesystem) =>
            {
                Error::Io { path: self.root.clone(), source }
            }
            e => e,
        }
    }

    // -- exports --------------------------------------------------------------------------

    pub fn exports(&self) -> Result<Vec<ExportRecord>> {
        Ok(fsutil::read_json_opt(&self.root.join("exports.json"))?.unwrap_or_default())
    }

    pub(crate) fn save_exports(&self, libs: &[ExportRecord]) -> Result<()> {
        fsutil::write_json_atomic(&self.root.join("exports.json"), &libs)
    }

    /// Find an export by name (case-insensitive) or id.
    pub fn find_export(&self, name_or_id: &str) -> Result<Option<ExportRecord>> {
        Ok(self
            .exports()?
            .into_iter()
            .find(|l| l.name.eq_ignore_ascii_case(name_or_id) || l.id.to_string() == name_or_id))
    }

    /// `base`, or `base 2`, `base 3`... when the vault has an export of that name.
    pub fn unused_export_name(&self, base: &str) -> Result<String> {
        let mut name = base.to_string();
        for n in 2.. {
            if self.find_export(&name)?.is_none() {
                break;
            }
            name = format!("{base} {n}");
        }
        Ok(name)
    }

    pub fn export_by_id(&self, id: Uuid) -> Result<Option<ExportRecord>> {
        Ok(self.exports()?.into_iter().find(|l| l.id == id))
    }

    pub fn create_export(&self, name: &str) -> Result<ExportRecord> {
        let mut libs = self.exports()?;
        if libs.iter().any(|l| l.name.eq_ignore_ascii_case(name)) {
            return Err(
                Error::conflict(Reason::Exists, format!("an export named {name:?} already exists")).with("name", name)
            );
        }
        let rec = ExportRecord {
            id: Uuid::new_v4(),
            name: name.to_string(),
            head: None,
            created: loclib_model::timestamp::now(),
            updated: loclib_model::timestamp::now(),
        };
        libs.push(rec.clone());
        self.save_exports(&libs)?;
        Ok(rec)
    }

    /// Add an export another vault has, keeping its id (see `crate::catalog`). Refused when this
    /// vault has an export of that id or name.
    pub(crate) fn add_export(&self, id: Uuid, name: &str, head: Option<Hash>) -> Result<()> {
        let mut libs = self.exports()?;
        if libs.iter().any(|l| l.id == id || l.name.eq_ignore_ascii_case(name)) {
            return Err(
                Error::conflict(Reason::Exists, format!("an export named {name:?} already exists")).with("name", name)
            );
        }
        libs.push(ExportRecord {
            id,
            name: name.to_string(),
            head,
            created: loclib_model::timestamp::now(),
            updated: loclib_model::timestamp::now(),
        });
        self.save_exports(&libs)
    }

    pub fn set_head(&self, export: Uuid, head: Hash) -> Result<()> {
        let mut libs = self.exports()?;
        let lib =
            libs.iter_mut().find(|l| l.id == export).ok_or_else(|| Error::NotFound(format!("export {export}")))?;
        lib.head = Some(head);
        lib.updated = loclib_model::timestamp::now();
        self.save_exports(&libs)
    }

    pub fn rename_export(&self, export: Uuid, name: &str) -> Result<()> {
        let name = name.trim();
        if name.is_empty() {
            return Err(Error::invalid("an export needs a name"));
        }
        let mut libs = self.exports()?;
        if libs.iter().any(|l| l.id != export && l.name.eq_ignore_ascii_case(name)) {
            return Err(
                Error::conflict(Reason::Exists, format!("an export named {name:?} already exists")).with("name", name)
            );
        }
        let lib =
            libs.iter_mut().find(|l| l.id == export).ok_or_else(|| Error::NotFound(format!("export {export}")))?;
        lib.name = name.to_string();
        self.save_exports(&libs)
    }

    // -- snapshots --------------------------------------------------------------------------

    pub(crate) fn snapshot_path(&self, id: &Hash) -> PathBuf {
        self.root.join("snapshots").join(format!("{}.json", id.to_hex()))
    }

    /// Persist a snapshot (its id is computed from content). All referenced objects must exist.
    pub fn save_snapshot(&self, mut snap: Snapshot) -> Result<Snapshot> {
        for f in &snap.files {
            let h = f.hash.ok_or_else(|| Error::invalid(format!("{} has no hash", f.path)))?;
            if !self.has_object(&h) {
                return Err(Error::NotFound(format!("object for {} ({})", f.path, h.short())));
            }
        }
        snap.id = snap.compute_id();
        let p = self.snapshot_path(&snap.id);
        self.writing(|| fsutil::write_json_atomic(&p, &snap))?;
        index::add(&self.root, index::Stamp::of(&fs::metadata(&p).at(&p)?), &snap.info());
        Ok(snap)
    }

    pub fn load_snapshot(&self, id: &Hash) -> Result<Snapshot> {
        self.read_manifest(id, |s: &Snapshot| s.min_reader).map(|(s, _)| s)
    }

    /// A snapshot's [`SnapshotInfo`] (without its labels), from `snapshots.idx` when it has it,
    /// else from its manifest without keeping the file list (and then added to the index): for
    /// walks over many snapshots, whose manifests list every file of an export.
    pub fn load_info(&self, id: &Hash) -> Result<SnapshotInfo> {
        if let Ok(m) = fs::metadata(self.snapshot_path(id))
            && let Some(info) = index::get(&self.root, id, index::Stamp::of(&m))
        {
            return Ok(info);
        }
        let (head, stamp) = self.read_manifest(id, |h: &SnapshotHead| h.min_reader)?;
        let info = head.info();
        index::add(&self.root, stamp, &info);
        Ok(info)
    }

    /// Snapshot `id`'s manifest, read as `T`, and which write of it was read (taken before the
    /// read, so a write in between makes the next lookup miss). One that needs a newer reader than
    /// this version ([`MANIFEST_READER`]) is refused with a message to update, whether or not it
    /// reads as `T`.
    fn read_manifest<T: serde::de::DeserializeOwned>(
        &self,
        id: &Hash,
        min_reader: impl Fn(&T) -> u32,
    ) -> Result<(T, index::Stamp)> {
        let p = self.snapshot_path(id);
        let stamp = match fs::metadata(&p) {
            Ok(m) if m.is_file() => index::Stamp::of(&m),
            _ => return Err(Error::NotFound(format!("snapshot {}", id.short()))),
        };
        let bytes = fsutil::read(&p).at(&p)?;
        let read = serde_json::from_slice::<T>(&bytes).map_err(|e| Error::parse(&p, e));
        match too_new(id, &bytes, read.as_ref().ok().map(min_reader)) {
            Some(why) => Err(Error::invalid(why)),
            None => read.map(|t| (t, stamp)),
        }
    }

    /// Resolve a snapshot label (any case), or a full or abbreviated (>= 4 hex chars) id.
    pub fn resolve_snapshot(&self, prefix: &str) -> Result<Hash> {
        if let Some(l) = self.find_label(prefix)? {
            return Ok(l.snapshot);
        }
        let prefix = prefix.trim().to_ascii_lowercase();
        if prefix.len() < 4 {
            return Err(Error::invalid("snapshot id prefix must be at least 4 characters"));
        }
        let ids = self.snapshot_ids()?.into_iter().map(|id| (id.to_hex(), id));
        let found: Vec<Hash> =
            crate::prefix::by_prefix(ids, &prefix, |(hex, _)| hex).into_iter().map(|(_, id)| id).collect();
        if found.is_empty()
            && let Some((_, p)) = self.pruned()?.into_iter().find(|(id, _)| id.to_hex().starts_with(&prefix))
        {
            return Err(Error::NotFound(format!(
                "snapshot {prefix}: it was pruned on {}",
                local_time(p.pruned, "%Y-%m-%d %H:%M")
            )));
        }
        match found.len() {
            0 => Err(Error::NotFound(format!("snapshot {prefix}"))),
            1 => Ok(found[0]),
            n => Err(Error::invalid(format!("snapshot id {prefix} is ambiguous ({n} matches)"))),
        }
    }

    pub fn snapshot_ids(&self) -> Result<Vec<Hash>> {
        let dir = self.root.join("snapshots");
        let mut ids = Vec::new();
        for e in fs::read_dir(&dir).at(&dir)? {
            let e = e.at(&dir)?;
            if let Some(stem) = e.file_name().to_str().and_then(|n| n.strip_suffix(".json"))
                && let Ok(h) = stem.parse()
            {
                ids.push(h);
            }
        }
        ids.sort_unstable();
        Ok(ids)
    }

    /// Snapshots of an export from head back through first parents (and through pruned ones,
    /// which aren't listed).
    pub fn history(&self, export: &ExportRecord, limit: Option<usize>) -> Result<Vec<SnapshotInfo>> {
        let labels = self.labels_by_snapshot()?;
        let pruned = self.pruned()?;
        let mut out = Vec::new();
        let mut cur = export.head;
        while let Some(id) = cur {
            if limit.is_some_and(|l| out.len() >= l) {
                break;
            }
            let mut info = match self.load_info(&id) {
                Ok(info) => info,
                Err(Error::NotFound(_)) if pruned.contains_key(&id) => {
                    cur = pruned[&id].parents.first().copied();
                    continue;
                }
                Err(e) => return Err(e),
            };
            cur = info.parents.first().copied();
            info.labels = labels.get(&id).cloned().unwrap_or_default();
            out.push(info);
        }
        Ok(out)
    }

    /// A snapshot's [`SnapshotInfo`], with its labels.
    pub fn snapshot_info(&self, snapshot: &Snapshot) -> Result<SnapshotInfo> {
        let mut info = snapshot.info();
        info.labels = self.labels_by_snapshot()?.shift_remove(&snapshot.id).unwrap_or_default();
        Ok(info)
    }

    // -- labels -----------------------------------------------------------------------------

    /// Every label, oldest first.
    pub fn labels(&self) -> Result<Vec<SnapshotLabel>> {
        Ok(fsutil::read_json_opt(&self.root.join("labels.json"))?.unwrap_or_default())
    }

    pub(crate) fn save_labels(&self, labels: &[SnapshotLabel]) -> Result<()> {
        fsutil::write_json_atomic(&self.root.join("labels.json"), &labels)
    }

    /// Label names by snapshot.
    pub fn labels_by_snapshot(&self) -> Result<IndexMap<Hash, Vec<String>>> {
        let mut out: IndexMap<Hash, Vec<String>> = IndexMap::new();
        for l in self.labels()? {
            out.entry(l.snapshot).or_default().push(l.name);
        }
        Ok(out)
    }

    /// A label by name, ignoring ASCII case.
    pub fn find_label(&self, name: &str) -> Result<Option<SnapshotLabel>> {
        let name = name.trim();
        Ok(self.labels()?.into_iter().find(|l| l.name.eq_ignore_ascii_case(name)))
    }

    /// Give a snapshot a label. Labelling a snapshot with a label it has already does nothing; a
    /// label on another snapshot is a conflict (take it off first).
    pub fn add_label(&self, snapshot: &Hash, name: &str) -> Result<SnapshotLabel> {
        let name = name.trim();
        if name.is_empty() {
            return Err(Error::invalid("a label can't be empty"));
        }
        if !self.snapshot_path(snapshot).is_file() {
            return Err(Error::NotFound(format!("snapshot {}", snapshot.short())));
        }
        let mut labels = self.labels()?;
        if let Some(l) = labels.iter().find(|l| l.name.eq_ignore_ascii_case(name)) {
            if l.snapshot == *snapshot {
                return Ok(l.clone());
            }
            return Err(label_taken(l));
        }
        let label =
            SnapshotLabel { name: name.to_string(), snapshot: *snapshot, created: loclib_model::timestamp::now() };
        labels.push(label.clone());
        self.save_labels(&labels)?;
        Ok(label)
    }

    /// Take a label off its snapshot.
    pub fn remove_label(&self, name: &str) -> Result<SnapshotLabel> {
        let mut labels = self.labels()?;
        let name = name.trim();
        let i = labels
            .iter()
            .position(|l| l.name.eq_ignore_ascii_case(name))
            .ok_or_else(|| Error::NotFound(format!("label {name:?}")))?;
        let removed = labels.remove(i);
        self.save_labels(&labels)?;
        Ok(removed)
    }

    /// Whether `ancestor` is reachable from `descendant` through parents (inclusive).
    pub fn is_ancestor(&self, ancestor: &Hash, descendant: &Hash) -> Result<bool> {
        let pruned = self.pruned()?;
        let mut seen = FxHashSet::default();
        let mut queue = VecDeque::from([*descendant]);
        while let Some(id) = queue.pop_front() {
            if &id == ancestor {
                return Ok(true);
            }
            if seen.insert(id) {
                match self.load_info(&id) {
                    Ok(s) => queue.extend(s.parents),
                    Err(_) => queue.extend(pruned.get(&id).into_iter().flat_map(|p| p.parents.iter().copied())),
                }
            }
        }
        Ok(false)
    }

    // -- pruning ----------------------------------------------------------------------------

    /// Snapshots `vault prune` removed, by id.
    pub fn pruned(&self) -> Result<IndexMap<Hash, PrunedSnapshot>> {
        Ok(fsutil::read_json_opt(&self.root.join("pruned.json"))?.unwrap_or_default())
    }

    /// Remove snapshots, keeping their parents so history walks through them (see
    /// [`crate::retention`], which decides which). An export's latest snapshot and labelled ones
    /// are refused. Their files stay until [`Vault::gc`].
    pub fn forget_snapshots(&self, ids: &[Hash]) -> Result<()> {
        let heads: FxHashSet<Hash> = self.exports()?.iter().filter_map(|l| l.head).collect();
        let labelled: FxHashSet<Hash> = self.labels()?.iter().map(|l| l.snapshot).collect();
        let mut pruned = self.pruned()?;
        let mut doomed = Vec::new();
        for id in ids {
            if heads.contains(id) || labelled.contains(id) {
                return Err(Error::conflict(
                    Reason::SnapshotKept,
                    format!("snapshot {} is an export's latest or labelled, and stays", id.short()),
                )
                .with("snapshot", id));
            }
            let s = self.load_info(id)?;
            let p = PrunedSnapshot {
                export_id: s.export_id,
                parents: s.parents,
                created: s.created,
                fingerprint: s.fingerprint,
                pruned: loclib_model::timestamp::now(),
            };
            pruned.insert(*id, p);
            doomed.push(self.snapshot_path(id));
        }
        // The parents first: a prune stopped halfway leaves history whole.
        fsutil::write_json_atomic(&self.root.join("pruned.json"), &pruned)?;
        for p in doomed {
            fs::remove_file(&p).at(&p)?;
        }
        index::clear(&self.root);
        Ok(())
    }

    /// Find the snapshot of `export` whose content fingerprint is `fp`, if any.
    pub fn find_by_fingerprint(&self, export: &ExportRecord, fp: &Hash) -> Result<Option<SnapshotInfo>> {
        Ok(self.history(export, None)?.into_iter().find(|s| &s.fingerprint == fp))
    }

    // -- drives -----------------------------------------------------------------------------

    pub fn drives(&self) -> Result<IndexMap<Uuid, DriveRecord>> {
        Ok(fsutil::read_json_opt(&self.root.join("drives.json"))?.unwrap_or_default())
    }

    /// Change the drive registry: `f` gets every record, and what it leaves is written back (when
    /// it changed anything). The read and the write happen under a lock of their own
    /// (`drives.lock`, waited for, and taken whether or not the caller holds the vault's), so a
    /// CLI and the sidecar recording at once don't drop each other's changes. `f` mustn't
    /// change the registry itself.
    pub fn update_drives<T>(&self, f: impl FnOnce(&mut IndexMap<Uuid, DriveRecord>) -> Result<T>) -> Result<T> {
        let _lock = fsutil::FileLock::wait(&self.root.join("drives.lock"))?;
        let mut drives = self.drives()?;
        let before = serde_json::to_value(&drives).map_err(|e| Error::invalid(e.to_string()))?;
        let out = f(&mut drives)?;
        if serde_json::to_value(&drives).map_err(|e| Error::invalid(e.to_string()))? != before {
            fsutil::write_json_atomic(&self.root.join("drives.json"), &drives)?;
        }
        Ok(out)
    }

    pub fn forget_drive(&self, id: Uuid) -> Result<bool> {
        self.update_drives(|drives| Ok(drives.shift_remove(&id).is_some()))
    }

    // -- settings ---------------------------------------------------------------------------

    pub fn settings_profile(&self) -> Result<SettingsProfile> {
        Ok(fsutil::read_json_opt(&self.root.join("settings.json"))?.unwrap_or_default())
    }

    pub fn save_settings_profile(&self, p: &SettingsProfile) -> Result<()> {
        fsutil::write_json_atomic(&self.root.join("settings.json"), p)
    }

    /// The player models remembered for `check`.
    pub fn player_models(&self) -> Result<crate::equipment::Remembered> {
        Ok(fsutil::read_json_opt(&self.root.join("players.json"))?.unwrap_or_default())
    }

    pub fn save_player_models(&self, r: &crate::equipment::Remembered) -> Result<()> {
        fsutil::write_json_atomic(&self.root.join("players.json"), r)
    }

    /// Rule-based playlists (see [`crate::smart`]).
    pub fn smart_playlists(&self) -> Result<crate::smart::SmartPlaylists> {
        Ok(fsutil::read_json_opt(&self.root.join("smart.json"))?.unwrap_or_default())
    }

    pub fn save_smart_playlists(&self, p: &crate::smart::SmartPlaylists) -> Result<()> {
        fsutil::write_json_atomic(&self.root.join("smart.json"), p)
    }

    // -- maintenance ------------------------------------------------------------------------

    pub fn stats(&self) -> Result<VaultStats> {
        let mut stats = VaultStats {
            exports: self.exports()?.len(),
            snapshots: self.snapshot_ids()?.len(),
            drives: self.drives()?.len(),
            ..Default::default()
        };
        for (_, size) in self.objects()? {
            stats.objects += 1;
            stats.object_bytes += size;
        }
        Ok(stats)
    }

    /// Every stored object and its size.
    pub(crate) fn objects(&self) -> Result<Vec<(Hash, u64)>> {
        let dir = self.root.join("objects");
        let mut out = Vec::new();
        for shard in fs::read_dir(&dir).at(&dir)? {
            let shard = shard.at(&dir)?;
            let name = shard.file_name().to_string_lossy().into_owned();
            if name.len() != 2 || !shard.path().is_dir() {
                continue;
            }
            for obj in fs::read_dir(shard.path()).at(shard.path())? {
                let obj = obj.at(shard.path())?;
                let hex = format!("{name}{}", obj.file_name().to_string_lossy());
                if let Ok(h) = hex.parse::<Hash>() {
                    out.push((h, obj.metadata().map(|m| m.len()).unwrap_or(0)));
                }
            }
        }
        Ok(out)
    }

    /// What writes cut off by a crash or a pulled plug (a pull, a copy of the vault) left among
    /// stored files and snapshots, and their sizes: everything in `objects/tmp/`, and temp files.
    /// Those writes run under the vault's lock, so to whoever holds it, all of them are leftovers.
    pub(crate) fn leftovers(&self) -> Result<Vec<(PathBuf, u64)>> {
        let staging = self.root.join("objects").join("tmp");
        let mut out = Vec::new();
        for top in ["objects", "snapshots"].map(|d| self.root.join(d)) {
            let Ok(entries) = fs::read_dir(&top) else { continue };
            let mut dirs = vec![(top.clone(), false)];
            for e in entries.flatten() {
                if e.file_type().is_ok_and(|t| t.is_dir()) {
                    dirs.push((e.path(), e.path() == staging));
                }
            }
            for (dir, all) in dirs {
                for e in fs::read_dir(&dir).at(&dir)?.flatten() {
                    if all || e.file_name().to_string_lossy().starts_with(crate::paths::TEMP_PREFIX) {
                        out.push((e.path(), e.metadata().map(|m| m.len()).unwrap_or(0)));
                    }
                }
            }
        }
        Ok(out)
    }

    /// Delete what nothing uses: snapshots of no export the vault has (unless labelled, an
    /// export's latest, or a parent of a snapshot that stays), then the stored files no
    /// remaining snapshot lists, what writes cut off by a crash left among them, caches no
    /// version of locallibrary reads any more (see `audio_cache::unread`), and plugins' scratch
    /// folders a stopped host left (see `plugin::abandoned_scratch`). Every
    /// snapshot of an export stays, whether its latest reaches it or not (a drive back from a set
    /// is saved beside it, see [`crate::sync::pull_beside`]): which of them go is `vault prune`'s
    /// choice ([`crate::retention`]). A manifest that can't be read hides which export it
    /// belongs to and which files it uses, so then nothing is deleted. Unless `dry_run`, the
    /// caller holds the vault's lock.
    pub fn gc(&self, dry_run: bool) -> Result<GcReport> {
        let g = self.garbage(&FxHashSet::default())?;
        let leftovers = self.leftovers()?;
        let scratch = crate::plugin::abandoned_scratch(self);
        // Their files count as files nothing uses, as do those of plugins' scratch folders.
        let unread: Vec<(PathBuf, (usize, u64, usize))> = (crate::audio_cache::unread(self).iter().chain(&scratch))
            .map(|d| (d.clone(), crate::space::dir_size(d)))
            .collect();
        let report = GcReport {
            removed_snapshots: g.snapshots.len(),
            removed_objects: g.objects.len() + leftovers.len() + unread.iter().map(|(_, (n, ..))| n).sum::<usize>(),
            freed_bytes: (g.objects.iter().map(|(_, size)| size).chain(leftovers.iter().map(|(_, size)| size)))
                .chain(unread.iter().map(|(_, (_, size, _))| size))
                .sum(),
            dry_run,
        };
        if dry_run {
            return Ok(report);
        }
        for id in &g.snapshots {
            let p = self.snapshot_path(id);
            fs::remove_file(&p).at(&p)?;
        }
        if !g.snapshots.is_empty() {
            index::clear(&self.root);
        }
        for (h, _) in &g.objects {
            let p = self.object_path(h);
            fs::remove_file(&p).at(&p)?;
        }
        for (p, _) in &leftovers {
            fsutil::remove_if_exists(p)?;
        }
        for (d, _) in &unread {
            match d.is_dir() {
                true => fs::remove_dir_all(d).at(d)?,
                false => _ = fsutil::remove_if_exists(d)?,
            }
        }
        for d in &scratch {
            fsutil::remove_if_exists(&d.with_extension("lock"))?;
        }
        if let Some(pruned) = g.pruned {
            fsutil::write_json_atomic(&self.root.join("pruned.json"), &pruned)?;
        }
        Ok(report)
    }

    /// What [`Vault::gc`] would delete once the `forgotten` snapshots are gone as well (what
    /// `vault prune` plans to remove: it says what that frees this way). Every manifest is read
    /// first, and nothing is planned if one can't be.
    pub(crate) fn garbage(&self, forgotten: &FxHashSet<Hash>) -> Result<Garbage> {
        let libs = self.exports()?;
        let exports: FxHashSet<Uuid> = libs.iter().map(|l| l.id).collect();
        let mut roots: FxHashSet<Hash> = self.labels()?.iter().map(|l| l.snapshot).collect();
        roots.extend(libs.iter().filter_map(|l| l.head));
        let mut pruned = self.pruned()?;
        let mut live = FxHashSet::default();
        let mut queue = VecDeque::new();
        // Snapshots of no export, until a snapshot that stays turns out to descend from one:
        // their parents and files.
        let mut orphans: IndexMap<Hash, (Vec<Hash>, Vec<Hash>)> = IndexMap::new();
        // Forgotten snapshots walk on to their parents, as pruned ones do.
        let mut gone: IndexMap<Hash, Vec<Hash>> = IndexMap::new();
        for id in self.snapshot_ids()? {
            let s = self.load_snapshot(&id)?;
            let files = s.files.iter().filter_map(|f| f.hash);
            if forgotten.contains(&id) {
                gone.insert(id, s.parents);
            } else if exports.contains(&s.export_id) || roots.contains(&id) {
                live.extend(files);
                queue.extend(s.parents);
            } else {
                orphans.insert(id, (s.parents, files.collect()));
            }
        }
        let mut reached = FxHashSet::default();
        while let Some(id) = queue.pop_front() {
            if !reached.insert(id) {
                continue;
            }
            if let Some((parents, files)) = orphans.shift_remove(&id) {
                live.extend(files);
                queue.extend(parents);
            } else if let Some(parents) = gone.get(&id) {
                queue.extend(parents.iter().copied());
            } else if let Some(p) = pruned.get(&id) {
                queue.extend(p.parents.iter().copied());
            }
        }
        let objects = self.objects()?.into_iter().filter(|(h, _)| !live.contains(h)).collect();
        // What's left of pruned snapshots nothing reaches any more can go too.
        let before = pruned.len();
        pruned.retain(|id, _| reached.contains(id));
        let pruned = (pruned.len() != before).then_some(pruned);
        Ok(Garbage { snapshots: orphans.into_keys().collect(), objects, pruned })
    }

    /// Re-hash every object referenced by any snapshot, and check every snapshot's manifest.
    pub fn verify(&self, ctx: &Ctx<'_>) -> Result<VerifyReport> {
        let mut report = VerifyReport::default();
        let mut wanted: IndexMap<Hash, String> = IndexMap::new();
        for id in self.snapshot_ids()? {
            let snapshot = self.load_snapshot(&id)?;
            if snapshot.id != id || snapshot.compute_id() != id {
                report.damaged_snapshots.push(id);
            }
            for f in snapshot.files {
                if let Some(h) = f.hash {
                    wanted.entry(h).or_insert(f.path);
                }
            }
        }
        ctx.phase_start(Phase::Verify, wanted.len() as u64, 0);
        for (h, path) in wanted {
            ctx.check()?;
            let p = self.object_path(&h);
            ctx.emit(Event::Item { phase: Phase::Verify, path: path.clone(), bytes: 0 });
            if !p.is_file() {
                report.missing.push(path);
                continue;
            }
            report.checked += 1;
            if hash::hash_file(&p, ctx, Phase::Verify)? != h {
                report.corrupt.push(path);
            }
        }
        ctx.phase_end(Phase::Verify);
        Ok(report)
    }
}

/// Why this version can't read snapshot `id`'s manifest `bytes`: it needs a newer manifest reader
/// than [`MANIFEST_READER`]. `read` is the `min_reader` of the manifest as it read, none when it
/// didn't: then it's probed for its `min_reader` alone, so that it's refused as newer rather than by
/// a key this version doesn't know.
pub(crate) fn too_new(id: &Hash, bytes: &[u8], read: Option<u32>) -> Option<String> {
    let needs = read.unwrap_or_else(|| serde_json::from_slice::<MinReader>(bytes).map_or(0, |m| m.min_reader));
    (needs > MANIFEST_READER).then(|| {
        format!(
            "snapshot {} needs manifest reader {needs}, newer than this version of locallibrary reads ({MANIFEST_READER}): update locallibrary",
            id.short()
        )
    })
}

/// A label that's on another snapshot already: it has to come off first.
pub(crate) fn label_taken(l: &SnapshotLabel) -> Error {
    Error::conflict(
        Reason::LabelTaken,
        format!("the label {:?} is on snapshot {} already; take it off first", l.name, l.snapshot.short()),
    )
    .with("label", &l.name)
    .with("snapshot", l.snapshot)
    .action(Action::call(
        "snapshot.label",
        serde_json::json!({ "label": l.name, "remove": true }),
        format!("Take {:?} off", l.name),
    ))
}

mod index;
pub mod prefs;

#[cfg(test)]
mod tests;
