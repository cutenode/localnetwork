//! Writing a whole library onto a drive, for the writers that replace a drive's export with one
//! made elsewhere ([`crate::pack`] from another drive, [`crate::collection_export`] from
//! rekordbox's collection): the files it needs, copied when the drive's copy differs in size or
//! modification time, its databases swapped in back to back, then the library files it no longer
//! uses removed. Each writer keeps an undo copy, records and reports around these steps itself.
//!
//! Files are flushed before they get their source's modification time, which tells the next run
//! they're complete (see [`fsutil::copy_for_drive`]); a run stopped part way still does both for
//! what it copied, so running it again copies only the rest.

use indexmap::IndexMap;
use rustc_hash::{FxHashMap, FxHashSet};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use schemars::JsonSchema;
use serde::Serialize;

use crate::anlz;
use crate::commit::Swap;
use crate::device::Device;
use crate::error::IoContext;
use crate::hash::Hash;
use crate::paths::{self, FileClass, fold};
use crate::progress::{Ctx, Event, Phase};
use crate::sync::{Copied, settle};
use crate::tree::FileTree;
use crate::{Error, Result, fsutil, undo_copy, workers, writing};

/// A file a write copies or removes.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct FileCopy {
    pub path: String,
    pub size: u64,
}

/// A file the library needs on the drive, and where it comes from.
#[derive(Debug, Clone)]
pub(crate) struct Source {
    pub(crate) path: PathBuf,
    /// Its size on the drive (an analysis file whose path is rewritten changes size).
    pub(crate) size: u64,
    pub(crate) mtime: i64,
    /// For an analysis file: the audio path to write into it (its `PPTH` tag).
    pub(crate) audio_path: Option<String>,
    /// For an analysis file given `audio_path`: how much later its times are (see
    /// [`anlz::shift_times`]).
    pub(crate) shift_ms: i32,
    /// Copied even when the drive's file looks current (same size and time): what's written into
    /// it changed in a way neither shows.
    pub(crate) force: bool,
    /// What it holds, for a file copied as it is: the copy is refused when it doesn't (the file
    /// changed since it was checked).
    pub(crate) hash: Option<Hash>,
}

impl Source {
    /// A file copied as it is.
    pub(crate) fn file(path: PathBuf, size: u64, mtime: i64) -> Source {
        Source { path, size, mtime, audio_path: None, shift_ms: 0, force: false, hash: None }
    }

    /// An analysis file copied with `audio_path` written into it and its times `shift_ms` later:
    /// its size on the drive is worked out from its contents.
    pub(crate) fn analysis(path: PathBuf, mtime: i64, audio_path: &str, shift_ms: i32) -> Result<Source> {
        let size = analysis_bytes(&path, audio_path, shift_ms)?.len() as u64;
        Ok(Source::analysis_of(path, size, mtime, audio_path, shift_ms))
    }

    /// [`Source::analysis`] with its times as they are, of a file already read for its `slot`.
    pub(crate) fn analysed(path: PathBuf, mtime: i64, audio_path: &str, slot: anlz::PathSlot) -> Source {
        Source::analysis_of(path, slot.len_with(audio_path) as u64, mtime, audio_path, 0)
    }

    fn analysis_of(path: PathBuf, size: u64, mtime: i64, audio_path: &str, shift_ms: i32) -> Source {
        Source { path, size, mtime, audio_path: Some(audio_path.to_string()), shift_ms, force: false, hash: None }
    }
}

/// What [`Source::analysed`] takes of the analysis file at `path`: `None` if it can't be read.
pub(crate) fn path_slot(path: &Path) -> Option<anlz::PathSlot> {
    anlz::PathSlot::of(&std::fs::read(path).ok()?).ok()
}

fn analysis_bytes(path: &Path, audio_path: &str, shift_ms: i32) -> Result<Vec<u8>> {
    let bytes = std::fs::read(path).at(path)?;
    // Only pack's copies of decoded lossy files move their times; the rest are left as they are.
    let rewritten = anlz::rewrite_path(&bytes, audio_path).and_then(|b| match shift_ms {
        0 => Ok(b),
        ms => anlz::shift_times(&b, ms),
    });
    rewritten.map_err(|e| match e {
        anlz::Error::Malformed(message) => Error::parse(path, message),
        e => e.into(),
    })
}

/// The new databases. Without `pdb` or `plus`, the drive's is removed; without `ext`, the drive's
/// is left to the files the library needs (a writer copies it, or it's removed with the rest).
#[derive(Debug, Clone, Default)]
pub(crate) struct Databases {
    pub(crate) pdb: Option<Vec<u8>>,
    pub(crate) ext: Option<Vec<u8>>,
    pub(crate) plus: Option<Vec<u8>>,
}

impl Databases {
    /// What [`plan`] takes of them: which are written, and their size.
    pub(crate) fn written(&self) -> Written {
        let size = |b: &Option<Vec<u8>>| b.as_ref().map(|b| b.len() as u64);
        Written { pdb: size(&self.pdb), ext: size(&self.ext), plus: size(&self.plus) }
    }
}

/// The databases a write makes, by size (an estimate, when they're built after the files are
/// copied); `None` for one it doesn't make.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct Written {
    pub(crate) pdb: Option<u64>,
    pub(crate) ext: Option<u64>,
    pub(crate) plus: Option<u64>,
}

impl Written {
    /// Their files (lower-cased keys), which the drive keeps.
    fn keys(&self) -> FxHashSet<String> {
        [
            self.pdb.map(|_| fold(paths::EXPORT_PDB)),
            self.ext.map(|_| fold(paths::EXPORT_EXT_PDB)),
            self.plus.map(|_| fold(paths::LIBRARY_PLUS_DB)),
            self.plus.map(|_| fold(paths::LIBRARY_PLUS_WAL)),
        ]
        .into_iter()
        .flatten()
        .collect()
    }
}

/// A file a writer makes on the drive itself rather than copies (pack's player-safe copies): the
/// drive keeps it, and it counts towards the library's size and, unless it's there already
/// (`current`), the space the write needs.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Made<'a> {
    pub(crate) path: &'a str,
    pub(crate) size: u64,
    pub(crate) current: bool,
}

/// What writing a library to a drive copies, keeps and removes.
#[derive(Debug, Clone, Default)]
pub(crate) struct Planned {
    pub(crate) copies: Vec<FileCopy>,
    pub(crate) copy_bytes: u64,
    pub(crate) deletes: Vec<FileCopy>,
    pub(crate) delete_bytes: u64,
    pub(crate) unchanged: usize,
    /// Size of the library's files, its databases included.
    pub(crate) library_bytes: u64,
    /// Space the write needs on the drive: the files it copies or makes, its new databases and the
    /// undo copy of what it replaces.
    pub(crate) needed_bytes: u64,
    pub(crate) free_space: Option<u64>,
    pub(crate) fits: bool,
    /// Source of each file to copy.
    pub(crate) sources: IndexMap<String, Source>,
    /// Files on the drive the write overwrites or removes that its undo copy keeps: analysis and
    /// artwork (not audio).
    pub(crate) backed_up: Vec<String>,
}

/// Plan writing `wanted` (the library's files by key), the files the writer makes (`made`) and the
/// `databases` to `target`, whose files are `tree`. Library files the target has that neither
/// `wanted` nor `made` names are removed unless `keep_extra`.
pub(crate) fn plan(
    target: &Device,
    tree: &FileTree,
    wanted: &IndexMap<String, Source>,
    made: &[Made<'_>],
    databases: Written,
    keep_extra: bool,
) -> Planned {
    let by_fold: FxHashMap<String, &crate::tree::FileEntry> =
        tree.library_entries().map(|e| (fold(&e.path), e)).collect();
    let backs_up = |class: FileClass| matches!(class, FileClass::Analysis | FileClass::Artwork);
    // After a write cut off on the target, a file modified since it started may be torn.
    let cut_off = crate::sync::cut_off_since(target);
    let unfinished: FxHashSet<String> = writing::unfinished(target).iter().map(|key| fold(key)).collect();
    // A file copied moments after its source was written may have missed a rewrite of it that
    // kept the size and mtime (see `fsutil::settled`): it's compared by content.
    let index = target.load_index();
    let holds = |e: &crate::tree::FileEntry, src: &Source| {
        let hash = |p: &Path| crate::hash::hash_file(p, &Ctx::silent(), Phase::Hash);
        let wanted = match &src.audio_path {
            Some(audio) => analysis_bytes(&src.path, audio, src.shift_ms).map(|b| Hash::of(&b)),
            None => src.hash.map_or_else(|| hash(&src.path), Ok),
        };
        matches!((wanted, hash(&tree.fs_path(&e.path))), (Ok(a), Ok(b)) if a == b)
    };
    let mut out = Planned::default();
    for (key, src) in wanted {
        match by_fold.get(&fold(key)) {
            Some(e)
                if !unfinished.contains(&fold(key))
                    && e.size == src.size
                    && fsutil::mtime_eq(e.mtime, src.mtime)
                    && cut_off.is_none_or(|since| e.mtime < since)
                    && (!index.racy(e) || holds(e, src))
                    && !src.force =>
            {
                out.unchanged += 1
            }
            existing => {
                if let Some(e) = existing.filter(|e| backs_up(e.class)) {
                    out.backed_up.push(e.path.clone());
                }
                out.copies.push(FileCopy { path: key.clone(), size: src.size });
                out.sources.insert(key.clone(), src.clone());
            }
        }
    }
    let written = databases.keys();
    let wanted_folds: FxHashSet<String> =
        wanted.keys().map(String::as_str).chain(made.iter().map(|m| m.path)).map(fold).collect();
    if !keep_extra {
        out.deletes = tree
            .library_entries()
            .filter(|e| !wanted_folds.contains(&fold(&e.path)) && !written.contains(&fold(&e.path)))
            // Library files only, and of those not what's under PIONEER/ besides the library's
            // databases, analysis and artwork. (Settings, and what players and rekordbox keep for
            // the drive, aren't library files.)
            .filter(|e| {
                matches!(
                    paths::classify(&e.path),
                    Some(FileClass::Audio | FileClass::Analysis | FileClass::Artwork | FileClass::Database)
                )
            })
            .map(|e| FileCopy { path: e.path.clone(), size: e.size })
            .collect();
    }
    out.backed_up
        .extend(out.deletes.iter().filter(|d| paths::classify(&d.path).is_some_and(backs_up)).map(|d| d.path.clone()));
    let cluster = fsutil::cluster_size(target.root());
    let round = |n: u64| n.div_ceil(cluster) * cluster;
    let db_bytes = [databases.pdb, databases.ext, databases.plus].into_iter().flatten().map(round).sum::<u64>();
    out.copy_bytes = out.copies.iter().map(|c| c.size).sum();
    out.delete_bytes = out.deletes.iter().map(|d| d.size).sum();
    out.library_bytes =
        wanted.values().map(|s| s.size).sum::<u64>() + made.iter().map(|m| m.size).sum::<u64>() + db_bytes;
    // The undo copy a write takes of a target that holds a library is on the target too.
    let undo_copy_bytes =
        if target.has_export() { undo_copy::needed_bytes(target, out.backed_up.iter().map(String::as_str)) } else { 0 };
    out.needed_bytes = out.copies.iter().map(|c| round(c.size)).sum::<u64>()
        + made.iter().filter(|m| !m.current).map(|m| round(m.size)).sum::<u64>()
        + db_bytes
        + undo_copy_bytes;
    out.free_space = fsutil::available_space(target.root());
    out.fits = out.free_space.is_none_or(|f| out.needed_bytes <= f);
    out
}

/// Files up to this size (analysis files, artwork) are written at once by [`copy_each`].
const SMALL_FILE: u64 = 1 << 20;

/// How many small files [`copy_each`] writes at a time. A file's own creation is most of what it
/// costs a FAT or exFAT drive, and they take several at once: a third to a half less time per
/// file on a USB stick and an SD card, with no more to gain past this.
const SMALL_FILE_WRITERS: usize = 8;

/// `copy` of each of `items` (`size` being what it writes): the small ones several at a time, then
/// the others one by one, so a drive that's being written nothing else keeps each audio file in
/// one piece for the player to read. An error stops the large ones; the small ones are all still
/// made. Gives back what it copied, and the first error in the order of `items`.
pub(crate) fn copy_each<I: Sync, T: Send>(
    items: &[I],
    size: impl Fn(&I) -> u64,
    copy: impl Fn(&I) -> Result<T> + Sync,
) -> (Vec<T>, Option<Error>) {
    let (small, large): (Vec<&I>, Vec<&I>) = items.iter().partition(|i| size(i) <= SMALL_FILE);
    // The small copies all run, an error or not: several at once, the ones after an error that had
    // started already would finish and the others not, so a run stopped part way would leave
    // whichever files the quickest threads had (and plan the next run from those). A large copy
    // after an error doesn't start.
    let failed = AtomicBool::new(false);
    let copy_one = |item: &I| copy(item).inspect_err(|_| failed.store(true, Ordering::Relaxed));
    let copied = workers::each(small, SMALL_FILE_WRITERS, copy_one);
    let mut copied: Vec<_> =
        copied.into_iter().map(|c| Some(c.unwrap_or_else(|panic| std::panic::resume_unwind(panic)))).collect();
    copied.extend(large.into_iter().map(|item| (!failed.load(Ordering::Relaxed)).then(|| copy_one(item))));
    let (mut done, mut stopped) = (Vec::with_capacity(items.len()), None);
    for outcome in copied.into_iter().flatten() {
        match outcome {
            Ok(c) => done.push(c),
            Err(e) => {
                stopped.get_or_insert(e);
            }
        }
    }
    (done, stopped)
}

type PendingDownloads = Mutex<std::vec::IntoIter<PathBuf>>;

/// Read the start of each queued file, a few at a time and until `finished`: that's what brings
/// one down, so they download side by side and ahead of the copy, not one by one as it reaches each.
fn download_ahead(files: &PendingDownloads, finished: &AtomicBool) {
    workers::each(vec![(); DOWNLOADS_AT_ONCE], DOWNLOADS_AT_ONCE, |()| {
        while !finished.load(Ordering::Relaxed) {
            let next = files.lock().unwrap_or_else(PoisonError::into_inner).next();
            let Some(file) = next else { break };
            let _ = std::fs::File::open(file).and_then(|mut f| f.read(&mut [0; 1]));
        }
    });
}

/// Owns only source paths: a stopped copy can settle without joining a cloud read that the OS
/// cannot cancel. Dropping this frees queued paths; at most four in-flight reads keep their own.
struct Downloads {
    finished: Arc<AtomicBool>,
    pending: Arc<PendingDownloads>,
    worker: Option<std::thread::JoinHandle<()>>,
}

impl Downloads {
    fn start(files: Vec<PathBuf>) -> Self {
        let has_files = !files.is_empty();
        let finished = Arc::new(AtomicBool::new(false));
        let pending = Arc::new(Mutex::new(files.into_iter()));
        let stop = finished.clone();
        let queue = pending.clone();
        let worker = has_files.then(|| {
            std::thread::spawn(move || {
                // One blocked read can suppress later batches, even with spare slots. This bounds
                // abandoned reads across retries; each copy can still read its own sources.
                static ACTIVE: Mutex<()> = Mutex::new(());
                let Ok(_active) = ACTIVE.try_lock() else { return };
                download_ahead(&queue, &stop);
            })
        });
        Self { finished, pending, worker }
    }
}

impl Drop for Downloads {
    fn drop(&mut self) {
        self.finished.store(true, Ordering::Relaxed);
        // Replacing the iterator releases both queued paths and the vector's allocation.
        *self.pending.lock().unwrap_or_else(PoisonError::into_inner) = Vec::new().into_iter();
        // A JoinHandle detaches when dropped. The worker never owns a destination or write state.
        drop(self.worker.take());
    }
}

/// How many online-only files [`download_ahead`] waits for at a time.
const DOWNLOADS_AT_ONCE: usize = 4;

/// How long reading an online-only file may take before [`copy`] says it's waiting for it.
const DOWNLOAD_NOTICE: std::time::Duration = std::time::Duration::from_secs(10);

/// Copy what `planned` copies to `target`, flushed and then given their sources' modification
/// times, and recorded in its hash cache (which tells a copy made moments after its source was
/// written, see [`crate::tree::HashIndex::racy`]); returns how many files and bytes were copied
/// (what was copied before an error too). The caller starts and ends the copy phase, so a writer
/// can make files of its own in it.
pub(crate) fn copy(target: &Device, planned: &Planned, ctx: &Ctx<'_>) -> Result<(usize, u64)> {
    copy_with_downloads(target, planned, ctx, || {
        let is_online = |p: &&PathBuf| std::fs::metadata(p).is_ok_and(|m| fsutil::is_online_only(&m));
        let online = planned.sources.values().map(|s| &s.path).filter(is_online).cloned().collect();
        Downloads::start(online)
    })
}

fn copy_with_downloads(
    target: &Device,
    planned: &Planned,
    ctx: &Ctx<'_>,
    start_downloads: impl FnOnce() -> Downloads,
) -> Result<(usize, u64)> {
    let copies: Vec<&FileCopy> = planned.copies.iter().collect();
    let source = |c: &FileCopy| planned.sources.get(&c.path).map(|s| (c.path.clone(), s.size, s.mtime));
    writing::note(target, copies.iter().filter_map(|c| source(c)))?;
    let downloads = start_downloads();
    let (written, stopped) = copy_each(
        &copies,
        |c| c.size,
        |&c| {
            ctx.check()?;
            let src = planned.sources.get(&c.path).ok_or_else(|| Error::NotFound(c.path.clone()))?;
            let dst = target.checked_path(&c.path)?;
            ctx.emit(Event::Item { phase: Phase::Copy, path: c.path.clone(), bytes: c.size });
            // The copy makes the folders it goes in, which would make the drive's own again once it's gone.
            target.present()?;
            let hash = match &src.audio_path {
                Some(audio) => {
                    let bytes = analysis_bytes(&src.path, audio, src.shift_ms)?;
                    fsutil::write_for_drive(&dst, &bytes)?;
                    ctx.emit(Event::Bytes { phase: Phase::Copy, bytes: c.size });
                    Hash::of(&bytes)
                }
                // An online-only file (Dropbox, Google Drive) downloads as it's read, which can
                // take minutes: past a few seconds, say which file it's waiting on.
                None if std::fs::metadata(&src.path).is_ok_and(|m| fsutil::is_online_only(&m)) => {
                    let waiting = format!("waiting for {} to download from the cloud", src.path.display());
                    fsutil::warn_if_slow(ctx, DOWNLOAD_NOTICE, waiting, || {
                        fsutil::copy_for_drive(&src.path, &dst, src.hash, ctx)
                    })?
                }
                None => fsutil::copy_for_drive(&src.path, &dst, src.hash, ctx)?,
            };
            let class = paths::classify(&c.path).unwrap_or(FileClass::Audio);
            Ok((Copied { path: dst, key: c.path.clone(), class, hash, mtime: src.mtime }, c.size))
        },
    );
    drop(downloads);
    let bytes = written.iter().map(|(_, size)| size).sum();
    let written: Vec<Copied> = written.into_iter().map(|(copied, _)| copied).collect();
    let mut index = target.load_index();
    settle(&written, &mut index)?;
    writing::forget(target)?;
    target.save_index(&index)?;
    if let Some(e) = stopped {
        return Err(e);
    }
    Ok((written.len(), bytes))
}

/// Swap `databases` in, back to back (see [`crate::commit::swap`]); OneLibrary's old WAL goes
/// before its new database (see `onelibrary::write`), and a database that's `None` is removed.
pub(crate) fn swap_databases(target: &Device, databases: &Databases) -> Result<()> {
    let at = |key: &str| target.checked_path(key);
    let mut steps = Vec::new();
    if let Some(bytes) = &databases.pdb {
        steps.push(Swap::bytes(at(paths::EXPORT_PDB)?, bytes)?);
    }
    if let Some(bytes) = &databases.ext {
        steps.push(Swap::bytes(at(paths::EXPORT_EXT_PDB)?, bytes)?);
    }
    for key in [paths::LIBRARY_PLUS_WAL, paths::LIBRARY_PLUS_SHM] {
        steps.push(Swap::Remove(at(key)?));
    }
    steps.push(match &databases.plus {
        Some(bytes) => Swap::bytes(at(paths::LIBRARY_PLUS_DB)?, bytes)?,
        None => Swap::Remove(at(paths::LIBRARY_PLUS_DB)?),
    });
    if databases.pdb.is_none() {
        steps.push(Swap::Remove(at(paths::EXPORT_PDB)?));
    }
    crate::commit::swap(steps)
}

/// Remove what `planned` removes from `target` (and folders left empty); returns how many files
/// and bytes went.
pub(crate) fn delete(target: &Device, planned: &Planned, ctx: &Ctx<'_>) -> Result<(usize, u64)> {
    if planned.deletes.is_empty() {
        return Ok((0, 0));
    }
    let (mut n, mut bytes) = (0, 0);
    ctx.phase_start(Phase::Delete, planned.deletes.len() as u64, planned.delete_bytes);
    for d in &planned.deletes {
        let p = target.checked_path(&d.path)?;
        ctx.emit(Event::Item { phase: Phase::Delete, path: d.path.clone(), bytes: d.size });
        match std::fs::remove_file(&p) {
            Ok(()) => {
                n += 1;
                bytes += d.size;
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(Error::Io { path: p, source: e }),
        }
        if let Some(parent) = p.parent() {
            fsutil::prune_empty_dirs(parent, target.root());
        }
    }
    ctx.phase_end(Phase::Delete);
    Ok((n, bytes))
}

#[cfg(test)]
mod tests;
