//! `snapshots.idx`: each snapshot's details (its [`SnapshotInfo`] without labels), so a walk over
//! history doesn't read manifests that list every file of an export (about 3.8 MB at 20,000
//! files). Each line keeps the size and modified time of the manifest it was read from, and a
//! manifest written since (the same snapshot saved over it, or a change behind the vault's back)
//! is a miss, as is a snapshot the index hasn't seen: a miss reads the manifest once and adds the
//! line. A line read moments after its manifest was written never answers, since a rewrite in the
//! same tick of the file system's clock can leave the same size and time ("racy", as git calls it;
//! see [`crate::fsutil::settled`]). So a line can't go stale, and deleting the file loses nothing;
//! it's rebuilt as snapshots are read.
//!
//! The first line is `{"format":N}`, then one `[stamp, details]` line per snapshot, appended (the
//! last line for a snapshot counts). A file of another format, or with a line that won't read, is
//! dropped and rebuilt. A last line without its newline is an append still being written (or one a
//! crash cut off), and doesn't count.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use rustc_hash::FxHashMap;
use serde::{Deserialize, Serialize};

use super::SnapshotInfo;
use crate::fsutil;
use crate::hash::Hash;

pub(crate) const FILE: &str = "snapshots.idx";

/// Bump it when what a line holds, or how a detail is worked out from a manifest, changes: files
/// of another format are rebuilt.
const FORMAT: u32 = 2;

#[derive(Serialize, Deserialize, PartialEq)]
struct Header {
    format: u32,
}

/// Which write of a manifest a line was read from: its size, when it was modified (in
/// nanoseconds since the Unix epoch), and whether that was clearly before now, so that any
/// rewrite since shows as another time ([`fsutil::settled`]).
#[derive(Clone, Copy, PartialEq, Serialize, Deserialize)]
pub(super) struct Stamp {
    size: u64,
    modified: Option<u64>,
    settled: bool,
}

impl Stamp {
    pub fn of(m: &fs::Metadata) -> Stamp {
        let since_epoch = m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok());
        let now = loclib_model::timestamp::now().timestamp();
        let settled =
            since_epoch.and_then(|d| i64::try_from(d.as_secs()).ok()).is_some_and(|s| fsutil::settled(s, now));
        Stamp { size: m.len(), modified: since_epoch.and_then(|d| u64::try_from(d.as_nanos()).ok()), settled }
    }
}

/// A snapshot's details, and the manifest they were read from.
type Line = (Stamp, SnapshotInfo);

type Lines = FxHashMap<Hash, Line>;

/// Each vault's index as this process has read it, by the vault's root. It's kept here rather than
/// in each [`super::Vault`], whose every copy would then carry it; opening a vault [`forget`]s its
/// lines, so an open reads the file afresh.
static READ: Mutex<Vec<(PathBuf, Lines)>> = Mutex::new(Vec::new());

/// `f` on the lines of the vault at `root`, read from its file the first time.
fn with<R>(root: &Path, f: impl FnOnce(&mut Lines) -> R) -> R {
    let mut all = READ.lock().unwrap_or_else(|e| e.into_inner());
    let i = all.iter().position(|(r, _)| r == root).unwrap_or_else(|| {
        all.push((root.to_path_buf(), read(&root.join(FILE))));
        all.len() - 1
    });
    f(&mut all[i].1)
}

/// Snapshot `id`'s details, when they were read from its manifest as `stamp` says it is, and
/// clearly after it was written.
pub(super) fn get(root: &Path, id: &Hash, stamp: Stamp) -> Option<SnapshotInfo> {
    with(root, |lines| {
        let (read_from, info) = lines.get(id)?;
        (read_from.settled && *read_from == stamp).then(|| info.clone())
    })
}

/// Adds `info`, read from its manifest as `stamp` says it was. A line that can't be written is only
/// a miss next time.
pub(super) fn add(root: &Path, stamp: Stamp, info: &SnapshotInfo) {
    let line = (stamp, info.clone());
    with(root, |lines| {
        if lines.insert(info.id, line.clone()).is_none_or(|(was, _)| was != stamp) {
            let _ = append(&root.join(FILE), &line);
        }
    });
}

/// Lets go of what this process read of the index at `root`: the next lookup reads its file.
pub(super) fn forget(root: &Path) {
    READ.lock().unwrap_or_else(|e| e.into_inner()).retain(|(r, _)| r != root);
}

/// Drops every line, after snapshots were removed, so the file doesn't keep theirs. Left in place
/// when it can't be removed: a line of a removed snapshot is never read (its manifest is looked for
/// first).
pub(super) fn clear(root: &Path) {
    forget(root);
    let _ = crate::fsutil::remove_if_exists(&root.join(FILE));
}

/// The lines of the file at `path`; none when it's missing, and none (with the file removed) when
/// it's of another format or a line won't read.
fn read(path: &Path) -> Lines {
    let Ok(bytes) = fs::read(path) else { return Lines::default() };
    let Some(end) = bytes.iter().rposition(|&b| b == b'\n') else { return Lines::default() };
    let mut lines = bytes[..end].split(|&b| b == b'\n');
    let header = lines.next().and_then(|l| serde_json::from_slice::<Header>(l).ok());
    let read = (header == Some(Header { format: FORMAT }))
        .then(|| lines.map(|l| serde_json::from_slice::<Line>(l).ok().map(|l| (l.1.id, l))).collect::<Option<Lines>>())
        .flatten();
    read.unwrap_or_else(|| {
        let _ = fs::remove_file(path);
        Lines::default()
    })
}

/// Appends `line`, with the header first in a new file, in one write so that another process's
/// line isn't spliced into it.
fn append(path: &Path, line: &Line) -> std::io::Result<()> {
    let mut file = fs::OpenOptions::new().create(true).append(true).open(path)?;
    let mut bytes = Vec::new();
    if file.metadata()?.len() == 0 {
        serde_json::to_writer(&mut bytes, &Header { format: FORMAT })?;
        bytes.push(b'\n');
    }
    serde_json::to_writer(&mut bytes, line)?;
    bytes.push(b'\n');
    file.write_all(&bytes)
}
