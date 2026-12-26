//! Scrubbing a drive: re-read every library file and compare it with a known-good copy, then
//! rewrite only the files that are damaged.
//!
//! USB flash fails without warning, and a damaged file shows up during a set as a track that won't
//! load. A scrub reads every byte under `PIONEER/` and `Contents/` (bypassing the hash cache,
//! which would vouch for a damaged file by its size and modification time) and compares each
//! file with the best reference available for it:
//!
//! 1. a stored snapshot of exactly this export state (found by fingerprint, or named), which
//!    has a hash for every file, audio included;
//! 2. the drive's hash cache, when the file's size and modification time are what they were
//!    when locallibrary wrote it or a scrub last read it (a changed file has a new mtime; a
//!    damaged one doesn't);
//! 3. any snapshot holding the same path with the same size and modification time, taken
//!    clearly after the file's modification time (so it isn't a rewrite since);
//! 4. the hash cache again, for a file it only knows from a scan reading it (every scan reads
//!    the databases again, damage included). That can show a file changed, not that it's right.
//!
//! Players and rekordbox rewrite database and analysis files legitimately, but they also change
//! the modification time, so such files have no reference and count as unverified.
//! Files that can't be read at all are reported too, and missing ones: those the exact snapshot
//! lists, or without one (a file gone changes the state), those of a consulted snapshot whose
//! databases the drive still holds. [`repair`] rewrites damaged and missing
//! files from vault objects or another mounted drive, verifying every byte on the way, then
//! reads them back. A copy of the vault at a plugin's destination can supply them too
//! ([`offer`]): they're fetched into the vault first ([`fetch`]), each checked against its hash.
//!
//! `exportLibrary.db` and its WAL are the exception to comparing bytes: a reference holding the
//! same library vouches for them whatever their bytes (see `same_onelibrary`).

use std::collections::BTreeSet;

use rustc_hash::{FxHashMap, FxHashSet};
use std::path::{Path, PathBuf};

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::commit::{Changes, Content, NewFile, Options};
use crate::compare::snapshot_object;
use crate::device::{self, Device, LineageOp};
use crate::fsutil;
use crate::hash::{self, Hash};
use crate::model::{Library, TrackRef};
use crate::offsite::{self, Destination};
use crate::onelibrary;
use crate::paths::{self, FileClass};
use crate::player;
use crate::progress::{Ctx, Event, Phase};
use crate::schema::{Failure, Skip};
use crate::sync::is_library_plus;
use crate::tree::{FileEntry, FileTree, HashIndex};
use crate::vault::{Snapshot, Vault};
use crate::{Error, Result};

/// Where a file's expected content came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ReferenceKind {
    /// A snapshot of exactly this export state.
    Snapshot,
    /// The drive's hash cache.
    Cache,
    /// An older snapshot holding the same version of the file.
    History,
}

#[derive(Debug, Clone, Copy)]
struct Expected {
    hash: Hash,
    size: u64,
    mtime: i64,
    kind: ReferenceKind,
}

/// Where a damaged or missing file can be rewritten from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "from", rename_all = "snake_case", deny_unknown_fields)]
pub enum RepairSource {
    Vault,
    Drive {
        name: String,
        root: PathBuf,
    },
    /// The copy of the vault at a plugin's destination, from which it's fetched into the vault.
    Destination {
        plugin: String,
        destination: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct FileProblem {
    pub path: String,
    pub class: FileClass,
    pub size: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expected: Option<Hash>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub actual: Option<Hash>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reference: Option<ReferenceKind>,
    /// The modification time the good copy had (restored on repair, so syncs and caches see the
    /// file they knew).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default, with = "loclib_model::timestamp::OptionalUnixSeconds")]
    pub mtime: Option<i64>,
    /// Why it couldn't be read.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// `None`: no known-good copy is available.
    pub repair: Option<RepairSource>,
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct ScrubReport {
    pub drive: String,
    pub root: PathBuf,
    /// The snapshot of exactly this state, when there is one.
    pub snapshot: Option<Hash>,
    pub files: usize,
    pub bytes: u64,
    /// Files compared with a reference and found intact.
    pub verified: usize,
    /// Files read without error but with no reference (changed since locallibrary last saw
    /// them, or never seen).
    pub unverified: usize,
    pub damaged: Vec<FileProblem>,
    pub unreadable: Vec<FileProblem>,
    pub missing: Vec<FileProblem>,
    /// Tracks whose audio, analysis or artwork is affected.
    pub tracks: Vec<TrackRef>,
    pub playlists: Vec<String>,
}

impl ScrubReport {
    pub fn is_clean(&self) -> bool {
        self.damaged.is_empty() && self.unreadable.is_empty() && self.missing.is_empty()
    }

    pub fn problems(&self) -> impl Iterator<Item = &FileProblem> {
        self.damaged.iter().chain(&self.unreadable).chain(&self.missing)
    }

    /// One line for the drive's logbook.
    pub fn summary(&self) -> String {
        if self.is_clean() {
            format!("{} files intact ({} unverified)", self.verified, self.unverified)
        } else {
            format!(
                "{} damaged, {} unreadable, {} missing of {} files",
                self.damaged.len(),
                self.unreadable.len(),
                self.missing.len(),
                self.files
            )
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct ScrubOptions {
    /// Compare with this snapshot instead of finding one by fingerprint.
    pub snapshot: Option<Hash>,
}

/// Expected contents, per file key (folded to lower case).
struct References<'a> {
    exact: Option<FxHashMap<String, &'a FileEntry>>,
    history: Vec<&'a Snapshot>,
    /// Without an exact snapshot, the consulted one whose databases the drive still holds.
    listing: Option<&'a Snapshot>,
    /// The kind of reference holding the export the drive's `exportLibrary.db` holds, when one
    /// does (see [`same_onelibrary`]).
    onelibrary: Option<ReferenceKind>,
    index: HashIndex,
}

impl<'a> References<'a> {
    fn new(
        exact: Option<&'a Snapshot>,
        history: Vec<&'a Snapshot>,
        tree: &FileTree,
        index: HashIndex,
        same_export: impl Fn(&Snapshot) -> bool,
    ) -> Self {
        let listing = match exact {
            Some(_) => None,
            None => history.iter().copied().find(|s| same_databases(s, tree, &same_export)),
        };
        let onelibrary = match (exact, listing) {
            (Some(s), _) => same_export(s).then_some(ReferenceKind::Snapshot),
            (None, s) => s.map(|_| ReferenceKind::History),
        };
        References {
            exact: exact.map(|s| s.files.iter().map(|f| (f.path.to_lowercase(), f)).collect()),
            history,
            listing,
            onelibrary,
            index,
        }
    }

    fn expected(&self, e: &FileEntry) -> Option<Expected> {
        if let Some(kind) = self.onelibrary
            && is_library_plus(&e.path)
            && let Some(hash) = e.hash
        {
            return Some(Expected { hash, size: e.size, mtime: e.mtime, kind });
        }
        let key = e.path.to_lowercase();
        if let Some(f) = self.exact.as_ref().and_then(|exact| exact.get(&key))
            && let Some(hash) = f.hash
        {
            return Some(Expected { hash, size: f.size, mtime: f.mtime, kind: ReferenceKind::Snapshot });
        }
        // Audio smaller than the snapshot whose databases the drive still holds lists it was cut
        // short since, even where an earlier scrub cached its hash as it is now.
        if let Some(f) = self.listing.and_then(|s| s.files.iter().find(|f| f.path.to_lowercase() == key))
            && e.class == FileClass::Audio
            && e.size < f.size
            && let Some(hash) = f.hash
        {
            return Some(Expected { hash, size: f.size, mtime: f.mtime, kind: ReferenceKind::History });
        }
        let cached = self.index.lookup(e).map(|hash| Expected {
            hash,
            size: e.size,
            mtime: e.mtime,
            kind: ReferenceKind::Cache,
        });
        if cached.is_some() && !self.index.is_baseline(e) {
            return cached;
        }
        // Only files written clearly before the snapshot: a database rekordbox or a player saved
        // again moments after a pull would otherwise be taken for damage and "repaired" back.
        for s in &self.history {
            if let Some(f) = s.files.iter().find(|f| f.path.to_lowercase() == key)
                && f.size == e.size
                && fsutil::mtime_eq(f.mtime, e.mtime)
                && fsutil::settled(f.mtime, s.created.timestamp())
                && let Some(hash) = f.hash
            {
                return Some(Expected { hash, size: f.size, mtime: f.mtime, kind: ReferenceKind::History });
            }
        }
        cached
    }

    /// What a file that is gone should hold: the exact snapshot's copy, else the newest
    /// consulted snapshot listing that path.
    fn expected_missing(&self, key: &str) -> Option<Expected> {
        let key = key.to_lowercase();
        let from = |f: &FileEntry, kind| f.hash.map(|hash| Expected { hash, size: f.size, mtime: f.mtime, kind });
        if let Some(f) = self.exact.as_ref().and_then(|e| e.get(&key)) {
            return from(f, ReferenceKind::Snapshot);
        }
        self.history
            .iter()
            .find_map(|s| s.files.iter().find(|f| f.path.to_lowercase() == key))
            .and_then(|f| from(f, ReferenceKind::History))
    }

    /// Library files the exact snapshot has that `tree` lacks (by path: a snapshot an earlier
    /// version took lists what players keep for the drive as library files). Without an exact
    /// snapshot, those of the [`References::listing`]: a file gone (an analysis file only a
    /// snapshot lists) changes the state's fingerprint, so none matches it exactly.
    fn missing_from(&self, tree: &FileTree) -> Vec<(&'a FileEntry, Expected)> {
        let (files, kind): (Vec<&'a FileEntry>, _) = match (&self.exact, self.listing) {
            (Some(exact), _) => (exact.values().copied().collect(), ReferenceKind::Snapshot),
            (None, Some(s)) => (s.files.iter().collect(), ReferenceKind::History),
            (None, None) => return Vec::new(),
        };
        let mut out: Vec<_> = files
            .into_iter()
            .filter(|f| f.is_library() && tree.resolve(&f.path).is_none())
            .filter(|f| self.onelibrary.is_none() || !is_library_plus(&f.path))
            .filter_map(|f| f.hash.map(|hash| (f, Expected { hash, size: f.size, mtime: f.mtime, kind })))
            .collect();
        out.sort_by(|a, b| a.0.path.cmp(&b.0.path));
        out
    }
}

/// Whether `tree` (hashed) holds `snapshot`'s databases as it saved them: then the drive holds the
/// library that snapshot is of, and every file it lists belongs there. Anything else (a rekordbox
/// export since, a player's history list) changed what belongs. `same_export` says it of
/// `exportLibrary.db` and its WAL, whose bytes don't have to match (see [`same_onelibrary`]).
fn same_databases(snapshot: &Snapshot, tree: &FileTree, same_export: impl Fn(&Snapshot) -> bool) -> bool {
    let saved = |key: &str| snapshot.files.iter().find(|f| f.path.eq_ignore_ascii_case(key)).and_then(|f| f.hash);
    let now = |key: &str| tree.resolve(key).and_then(|e| e.hash);
    let same = |key: &&&str| saved(key) == now(key);
    let (plus, others): (Vec<&&str>, Vec<&&str>) = paths::DATABASE_FILES.iter().partition(|k| is_library_plus(k));
    paths::DATABASE_FILES.iter().any(|k| now(k).is_some())
        && others.iter().all(same)
        && (plus.iter().all(same) || same_export(snapshot))
}

/// Whether `snapshot`'s OneLibrary database holds the library the one below `root` does. Its
/// bytes can't say: a drive's name and colour, a checkpoint and re-encryption all rewrite the
/// files and leave the library as it was (see [`onelibrary::content_hash`]), so a reference
/// compared by bytes calls an intact drive damaged. Every page must authenticate, so a damaged
/// file has no such hash.
fn same_onelibrary(vault: &Vault, snapshot: &Snapshot, root: &Path) -> bool {
    let saved = || {
        let object = |key| snapshot_object(vault, snapshot, key).ok().flatten().map(|(_, bytes)| bytes);
        onelibrary::content_hash(&object(paths::LIBRARY_PLUS_DB)?, object(paths::LIBRARY_PLUS_WAL).as_deref()).ok()
    };
    let now = onelibrary::read_files(root).and_then(|(db, wal)| onelibrary::content_hash(&db, wal.as_deref())).ok();
    now.is_some_and(|now| saved() == Some(now))
}

/// Snapshots worth consulting for a drive: its export's head, and the snapshot its lineage
/// says it last held.
fn history_snapshots(vault: &Vault, device: &Device) -> Vec<Snapshot> {
    let mut ids = Vec::new();
    if let Some(state) = device.state() {
        if let Some(id) = state.export_id.and_then(|id| vault.export_by_id(id).ok().flatten()).and_then(|l| l.head) {
            ids.push(id);
        }
        if let Some(id) = state.lineage.iter().rev().find_map(|e| e.snapshot) {
            ids.push(id);
        }
    }
    ids.dedup();
    ids.into_iter().filter_map(|id| vault.load_snapshot(&id).ok()).collect()
}

/// A snapshot (in any library) whose fingerprint is `fp`.
fn snapshot_by_fingerprint(vault: &Vault, device: &Device, fp: &Hash) -> Result<Option<Snapshot>> {
    let mut libs = vault.exports()?;
    // The drive's own export first.
    let own = device.state().and_then(|s| s.export_id);
    libs.sort_by_key(|l| Some(l.id) != own);
    for lib in libs {
        if let Some(info) = vault.find_by_fingerprint(&lib, fp)? {
            return Ok(Some(vault.load_snapshot(&info.id)?));
        }
    }
    Ok(None)
}

/// Read every library file on `device` and compare it with what it should hold. `siblings` are
/// other mounted drives that may supply good copies.
pub fn scrub(
    device: &Device,
    vault: Option<&Vault>,
    siblings: &[Device],
    opts: &ScrubOptions,
    ctx: &Ctx<'_>,
) -> Result<ScrubReport> {
    let _lock = device.read_lock()?;
    let library = device.library().ok();
    let mut tree = device.scan(library.as_ref(), ctx)?;
    let keys: Vec<String> = tree.library_entries().map(|e| e.path.clone()).collect();
    let total: u64 = keys.iter().map(|k| tree.entries[k].size).sum();

    // 1. Read everything.
    let mut unreadable_errors: FxHashMap<String, String> = FxHashMap::default();
    ctx.phase_start(Phase::Verify, keys.len() as u64, total);
    for key in &keys {
        ctx.check()?;
        let path = tree.fs_path(key);
        let size = tree.entries[key].size;
        ctx.emit(Event::Item { phase: Phase::Verify, path: key.clone(), bytes: size });
        match hash::hash_file(&path, ctx, Phase::Verify) {
            Ok(h) => tree.entries.get_mut(key).expect("key from tree").hash = Some(h),
            Err(Error::Cancelled) => return Err(Error::Cancelled),
            Err(e) => {
                unreadable_errors.insert(key.clone(), e.to_string());
            }
        }
    }
    ctx.phase_end(Phase::Verify);

    // 2. Find the references.
    // The state's fingerprints, current and (for snapshots taken by earlier versions) legacy.
    let fps: Vec<Hash> = if unreadable_errors.is_empty() {
        device.fingerprints(&tree).map(|(a, b)| a.into_iter().chain(b).collect()).unwrap_or_default()
    } else {
        Vec::new()
    };
    let exact = match (vault, opts.snapshot) {
        (Some(vault), Some(id)) => Some(vault.load_snapshot(&id)?),
        (Some(vault), None) => {
            let mut found = None;
            for fp in &fps {
                found = snapshot_by_fingerprint(vault, device, fp)?;
                if found.is_some() {
                    break;
                }
            }
            found
        }
        _ => None,
    };
    let history = vault.map(|s| history_snapshots(s, device)).unwrap_or_default();
    let mut index = device.load_index();
    let same_export = |s: &Snapshot| {
        fps.contains(&s.fingerprint) || vault.is_some_and(|vault| same_onelibrary(vault, s, device.root()))
    };
    let refs = References::new(exact.as_ref(), history.iter().collect(), &tree, index.clone(), same_export);

    // 3. Compare.
    let sources = RepairSources::new(vault, siblings, ctx)?;
    let mut report = ScrubReport {
        drive: device.name(),
        root: device.root().to_path_buf(),
        snapshot: exact.as_ref().map(|s| s.id),
        files: keys.len(),
        bytes: total,
        verified: 0,
        unverified: 0,
        damaged: Vec::new(),
        unreadable: Vec::new(),
        missing: Vec::new(),
        tracks: Vec::new(),
        playlists: Vec::new(),
    };
    for key in &keys {
        let e = &tree.entries[key];
        let expected = refs.expected(e);
        let problem = |actual: Option<Hash>, error: Option<String>| FileProblem {
            path: e.path.clone(),
            class: e.class,
            size: e.size,
            expected: expected.map(|x| x.hash),
            actual,
            reference: expected.map(|x| x.kind),
            mtime: expected.map(|x| x.mtime),
            error,
            repair: expected.and_then(|x| sources.find(&e.path, &x)),
        };
        match (e.hash, unreadable_errors.remove(key)) {
            (_, Some(err)) => report.unreadable.push(problem(None, Some(err))),
            (Some(h), None) => match expected {
                Some(x) if x.hash != h => report.damaged.push(problem(Some(h), None)),
                // Unchanged since a scan read it, which can't say it was right then. Now a scrub
                // has read it, it's a reference for the next one, as any file a scrub reads.
                Some(x) if x.kind == ReferenceKind::Cache && index.is_baseline(e) => {
                    report.unverified += 1;
                    index.record(e);
                }
                Some(_) => {
                    report.verified += 1;
                    index.record(e);
                }
                None => {
                    report.unverified += 1;
                    // Now it's a reference for the next scrub.
                    index.record(e);
                }
            },
            (None, None) => unreachable!("every readable file was hashed"),
        }
    }
    for (f, x) in refs.missing_from(&tree) {
        report.missing.push(FileProblem {
            path: f.path.clone(),
            class: f.class,
            size: f.size,
            expected: Some(x.hash),
            actual: None,
            reference: Some(x.kind),
            mtime: Some(x.mtime),
            error: None,
            repair: sources.find(&f.path, &x),
        });
    }
    // Audio the database lists that isn't on the drive at all.
    if let Some(lib) = &library {
        let listed: BTreeSet<String> = report.missing.iter().map(|m| m.path.to_lowercase()).collect();
        for t in &lib.tracks {
            let key = paths::key(&t.file_path);
            if paths::is_safe_key(&key) && tree.resolve(&key).is_none() && !listed.contains(&key.to_lowercase()) {
                let x = refs.expected_missing(&key);
                report.missing.push(FileProblem {
                    size: x.map_or(t.file_size, |x| x.size),
                    class: FileClass::Audio,
                    expected: x.map(|x| x.hash),
                    actual: None,
                    reference: x.map(|x| x.kind),
                    mtime: x.map(|x| x.mtime),
                    error: None,
                    repair: x.and_then(|x| sources.find(&key, &x)),
                    path: key,
                });
            }
        }
    }
    if let Some(lib) = &library {
        let (tracks, playlists) = affected(lib, report.problems().map(|p| p.path.as_str()));
        report.tracks = tracks;
        report.playlists = playlists;
    }
    device.save_index(&index)?;
    Ok(report)
}

/// Tracks whose audio, analysis or artwork is among `keys`, and the playlists holding them.
pub fn affected<'k>(lib: &Library, keys: impl Iterator<Item = &'k str>) -> (Vec<TrackRef>, Vec<String>) {
    let keys: BTreeSet<String> = keys.map(str::to_lowercase).collect();
    let dir = |p: &str| p.rsplit_once('/').map(|(d, _)| d.to_string()).unwrap_or_default();
    let analysis_dirs: BTreeSet<String> =
        keys.iter().filter(|k| k.starts_with("pioneer/usbanlz/")).map(|k| dir(k)).collect();
    let mut ids = BTreeSet::new();
    let mut tracks = Vec::new();
    for t in &lib.tracks {
        let audio = paths::file_key(&t.file_path);
        let anlz = paths::file_key(&t.analyze_path);
        let art = t.artwork_path.as_deref().map(paths::file_key);
        let hit = keys.contains(&audio)
            || (!t.analyze_path.is_empty() && analysis_dirs.contains(&dir(&anlz)))
            || art.is_some_and(|a| keys.contains(&a));
        if hit {
            ids.insert(t.id);
            tracks.push(TrackRef { id: t.id, name: t.display_name(), file_path: t.file_path.clone() });
        }
    }
    let playlists = lib
        .playlists
        .iter()
        .filter(|p| !p.is_folder && p.track_ids.iter().any(|id| ids.contains(id)))
        .map(|p| lib.playlist_path(p.id))
        .collect();
    (tracks, playlists)
}

/// Known-good copies: vault objects, and files on sibling drives with the right size (whose
/// content is checked while copying).
struct RepairSources<'a> {
    vault: Option<&'a Vault>,
    siblings: Vec<(&'a Device, FileTree)>,
}

impl<'a> RepairSources<'a> {
    fn new(vault: Option<&'a Vault>, siblings: &'a [Device], ctx: &Ctx<'_>) -> Result<Self> {
        let mut out = Vec::new();
        for d in siblings {
            let lib = d.library().ok();
            out.push((d, d.scan(lib.as_ref(), ctx)?));
        }
        Ok(RepairSources { vault, siblings: out })
    }

    fn find(&self, key: &str, x: &Expected) -> Option<RepairSource> {
        if self.vault.is_some_and(|s| s.has_object(&x.hash)) {
            return Some(RepairSource::Vault);
        }
        self.siblings
            .iter()
            .find(|(_, tree)| tree.resolve(key).is_some_and(|e| e.size == x.size))
            .map(|(d, _)| RepairSource::Drive { name: d.name(), root: d.root().to_path_buf() })
    }
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct RepairReport {
    pub drive: String,
    pub repaired: Vec<String>,
    pub bytes: u64,
    /// Files that still differ after being rewritten: the flash itself is failing.
    pub failed: Vec<Failure>,
    /// Files that were fine by the time of the repair, or had no good copy.
    pub skipped: Vec<Skip>,
}

/// Rewrite the files a scrub found damaged or missing. Each file is checked again first (only
/// files still wrong are written), copied with every byte verified against the expected hash,
/// flushed, and read back.
pub fn repair(
    device: &mut Device,
    vault: Option<&Vault>,
    siblings: &[Device],
    problems: &[FileProblem],
    ctx: &Ctx<'_>,
) -> Result<RepairReport> {
    let _lock = crate::commit::lock(device, None)?;
    let mut report =
        RepairReport { drive: device.name(), repaired: Vec::new(), bytes: 0, failed: Vec::new(), skipped: Vec::new() };
    let library = device.library().ok();
    let tree = device.scan(library.as_ref(), ctx)?;
    let sibling_trees: Vec<(&Device, FileTree)> =
        siblings.iter().map(|d| Ok((d, d.scan(d.library().ok().as_ref(), ctx)?))).collect::<Result<_>>()?;
    let mut index = device.load_index();

    // What still needs writing, and from where.
    let mut todo: Vec<(&FileProblem, Hash, PathBuf)> = Vec::new();
    for p in problems {
        let Some(expected) = p.expected else {
            report.skipped.push(Skip::new(p.path.clone(), "no known-good copy"));
            continue;
        };
        if !paths::is_safe_key(&p.path) || paths::classify(&p.path).is_none_or(|c| !c.is_library()) {
            report.skipped.push(Skip::new(p.path.clone(), "not a library file"));
            continue;
        }
        if let Some(e) = tree.resolve(&p.path)
            && let Ok(h) = hash::hash_file(&tree.fs_path(&e.path), ctx, Phase::Verify)
            && h == expected
        {
            report.skipped.push(Skip::new(p.path.clone(), "already intact"));
            continue;
        }
        let src = match &p.repair {
            // A destination's once it's fetched (see `fetch`).
            Some(RepairSource::Vault | RepairSource::Destination { .. }) => {
                vault.filter(|s| s.has_object(&expected)).map(|s| s.object_path(&expected))
            }
            Some(RepairSource::Drive { root, .. }) => sibling_trees
                .iter()
                .find(|(d, _)| d.root() == root)
                .and_then(|(_, t)| t.resolve(&p.path).map(|e| t.fs_path(&e.path))),
            None => None,
        };
        match src {
            Some(src) => todo.push((p, expected, src)),
            None => report.skipped.push(Skip::new(p.path.clone(), "no known-good copy is available now")),
        }
    }
    if todo.is_empty() {
        return Ok(report);
    }

    // A snapshot of another state holds another drive's name and colour.
    let identity = todo
        .iter()
        .any(|(p, ..)| is_library_plus(&p.path))
        .then(|| player::db_identity(device.root()).or_else(|| device.state().and_then(|s| s.player.clone())))
        .flatten();

    // Each copy is verified against the expected hash as it's staged; one that can't be made
    // is reported and the others go in. There's no undo copy: what's written back is a good copy of
    // the same state.
    let mut expected: FxHashMap<String, (FileClass, Hash, u64)> = FxHashMap::default();
    let mut files = Vec::new();
    for (p, hash, src) in &todo {
        let dst_key = tree.resolve(&p.path).map(|e| e.path.clone()).unwrap_or_else(|| p.path.clone());
        let mtime = p.mtime.or_else(|| std::fs::metadata(src).ok().map(|m| fsutil::mtime_secs(&m)));
        expected.insert(dst_key.clone(), (p.class, *hash, p.size));
        files.push(NewFile {
            key: dst_key,
            content: Content::Copy { path: src.clone(), expected: Some(*hash) },
            mtime,
            size: p.size,
            optional: true,
        });
    }
    let mut opts = Options::new(LineageOp::Repair, format!("rewrite {} damaged file(s)", todo.len()));
    opts.lineage = false;
    let done = crate::commit::commit(device, Changes { files, ..Default::default() }, opts, ctx)?;
    for (key, e) in done.failed {
        let why = match e {
            Error::Corrupt { .. } => "the copy it would come from is damaged too".into(),
            e => e.to_string(),
        };
        report.failed.push(Failure::new(key, why));
    }

    // Read back what was written.
    for key in done.written {
        let (class, want, size) = expected[&key];
        let dst = device.checked_path(&key)?;
        match hash::hash_file(&dst, ctx, Phase::Verify) {
            Ok(h) if h == want => {
                let meta = std::fs::metadata(&dst).map_err(|e| Error::Io { path: dst.clone(), source: e })?;
                index.record(&FileEntry {
                    path: key.clone(),
                    size: meta.len(),
                    mtime: fsutil::mtime_secs(&meta),
                    class,
                    hash: Some(h),
                });
                report.repaired.push(key);
                report.bytes += size;
            }
            Ok(_) => report.failed.push(Failure::new(key, "reads back differently after being rewritten")),
            Err(e) => report.failed.push(Failure::new(key, e)),
        }
    }
    device.save_index(&index)?;
    player::preserve(device, identity.as_ref())?;
    Ok(report)
}

/// Offers the good copies a vault destination has of the files `report` found no other for:
/// their repair is from it, once they're fetched into the vault ([`fetch`]).
pub fn offer(report: &mut ScrubReport, dest: &dyn Destination, ctx: &Ctx<'_>) -> Result<()> {
    let unrepaired = |p: &FileProblem| p.repair.is_none().then_some(p.expected).flatten();
    let hashes: FxHashSet<Hash> = report.problems().filter_map(unrepaired).collect();
    let hashes: Vec<Hash> = hashes.into_iter().collect();
    let missing = offsite::missing_from(dest, &hashes, ctx)?;
    let from = RepairSource::Destination { plugin: dest.plugin().into(), destination: dest.name().into() };
    for p in report.damaged.iter_mut().chain(&mut report.unreadable).chain(&mut report.missing) {
        if unrepaired(p).is_some_and(|h| !missing.contains(&h)) {
            p.repair = Some(from.clone());
        }
    }
    Ok(())
}

/// Fetches into `vault` the good copies `dest` has of `problems` that are to be repaired from it
/// (see [`offer`]), each checked against its hash: then [`repair`] rewrites them from the vault.
pub fn fetch(vault: &Vault, dest: &dyn Destination, problems: &[FileProblem], ctx: &Ctx<'_>) -> Result<()> {
    let _lock = vault.lock()?;
    let ours = |p: &&FileProblem| {
        matches!(&p.repair, Some(RepairSource::Destination { plugin, destination })
            if plugin == dest.plugin() && destination == dest.name())
    };
    let mut fetched = Vec::new();
    let got: Result<()> = problems.iter().filter(ours).filter_map(|p| p.expected).try_for_each(|h| {
        if !vault.has_object(&h) && !fetched.contains(&h) {
            offsite::fetch_object(vault, dest, &h, ctx)?;
            fetched.push(h);
        }
        Ok(())
    });
    vault.flush_objects(&fetched)?;
    got
}

/// Whether a file a scrub flags would change the drive's fingerprint when repaired (database,
/// analysis and artwork files are fingerprinted by content).
pub fn changes_fingerprint(p: &FileProblem) -> bool {
    device::needs_content_hash(&FileEntry { path: p.path.clone(), size: p.size, mtime: 0, class: p.class, hash: None })
}

#[cfg(test)]
mod tests;
