//! `snapshots.idx`: each snapshot's details (its [`SnapshotInfo`] without labels), so a walk over
//! history doesn't read manifests that list every file of an export (about 3.8 MB at 20,000
//! files). Each line keeps the size and modified time of the manifest it was read from, and a
//! manifest written since (the same snapshot saved over it, or a change behind the vault's back)
//! is a miss, as is a snapshot the index hasn't seen: a miss reads the manifest once and adds the
//! line. So a line can't go stale, and deleting the file loses nothing; it's rebuilt as snapshots
//! are read.
//!
//! The first line is `{"format":N}`, then one `[stamp, details]` line per snapshot, appended (the
//! last line for a snapshot counts). A file of another format, or with a line that won't read, is
//! dropped and rebuilt. A last line without its newline is an append still being written (or one a
//! crash cut off), and doesn't count.

use std::fs;
use std::io::Write;
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::SystemTime;

use rustc_hash::FxHashMap;
use serde::{Deserialize, Serialize};

use super::SnapshotInfo;
use crate::hash::Hash;

pub(crate) const FILE: &str = "snapshots.idx";

/// Bump it when what a line holds, or how a detail is worked out from a manifest, changes: files
/// of another format are rebuilt.
const FORMAT: u32 = 1;

#[derive(Serialize, Deserialize, PartialEq)]
struct Header {
    format: u32,
}

/// Which write of a manifest a line was read from.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub(super) struct Stamp {
    size: u64,
    modified: Option<SystemTime>,
}

impl Stamp {
    pub fn of(m: &fs::Metadata) -> Stamp {
        Stamp { size: m.len(), modified: m.modified().ok() }
    }
}

/// A snapshot's details, and the manifest they were read from.
type Line = (Stamp, SnapshotInfo);

type Lines = FxHashMap<Hash, Line>;

/// The index as this process has read it, shared by a vault's clones.
#[derive(Debug, Clone, Default)]
pub(super) struct Index(Arc<Mutex<Option<Lines>>>);

impl Index {
    fn lines(&self) -> MutexGuard<'_, Option<Lines>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Snapshot `id`'s details, when they were read from its manifest as `stamp` says it is.
    pub fn get(&self, root: &Path, id: &Hash, stamp: Stamp) -> Option<SnapshotInfo> {
        let mut lines = self.lines();
        let (read_from, info) = lines.get_or_insert_with(|| read(&root.join(FILE))).get(id)?;
        (*read_from == stamp).then(|| info.clone())
    }

    /// Adds `info`, read from its manifest as `stamp` says it was. A line that can't be written is
    /// only a miss next time.
    pub fn add(&self, root: &Path, stamp: Stamp, info: &SnapshotInfo) {
        let path = root.join(FILE);
        let mut lines = self.lines();
        let lines = lines.get_or_insert_with(|| read(&path));
        let line = (stamp, info.clone());
        if lines.insert(info.id, line.clone()).is_none_or(|(was, _)| was != stamp) {
            let _ = append(&path, &line);
        }
    }

    /// Drops every line, after snapshots were removed, so the file doesn't keep theirs. Left in
    /// place when it can't be removed: a line of a removed snapshot is never read (its manifest is
    /// looked for first).
    pub fn clear(&self, root: &Path) {
        *self.lines() = None;
        let _ = crate::fsutil::remove_if_exists(&root.join(FILE));
    }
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
