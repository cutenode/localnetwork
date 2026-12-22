//! Putting the collection back as it was before a write, from that write's backups: `master.db`
//! from its backup, and each analysis file it or a later write (or restore) replaced from the copy
//! the first of them kept beside its own backup (`<backup>.share`). ADR 0007 keeps this for a write
//! that went wrong, as it takes back whatever rekordbox changed since too, and `localUpdateCount`
//! with it; undo otherwise moves forward.
//!
//! It goes as a [`write`](super::write) does: only while rekordbox and its agent are closed and Cloud
//! Library Sync is off, over a
//! fresh backup of what it replaces (so it can be put back too), the backup it puts back read and
//! checked first, swapped in with one rename, and the analysis files renamed in after. What an
//! earlier write left half done (its new analysis files beside theirs, listed beside `master.db`)
//! is cleared then, as the collection no longer lists them.

use std::path::{Path, PathBuf};

use indexmap::IndexMap;
use loclib_model::paths;

use super::share::{self, RemovedDir};
use super::{
    Fingerprint, Removed, Target, alone, backup, beside, closed, filesystem, integrity, lock, rename,
    replaced_in_one_step, sync_dir, unchanged,
};
use crate::error::IoContext;
use crate::masterdb::{open_copy, share_dir};
use crate::{Error, Refusal, Result};

/// What putting a backup back did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Restored {
    /// The backup of the collection as it was just before, which puts this back in turn.
    pub backup: PathBuf,
    /// The analysis files put back, where they are.
    pub files: Vec<PathBuf>,
}

/// Put the collection at `target` back as `from` (a backup a write took) holds it, with the
/// analysis files kept beside it. See the module docs.
pub fn restore(target: &Target, from: &Path) -> Result<Restored> {
    #[cfg(test)]
    super::tests::not_rekordboxs_own(&target.master_db);
    if crate::masterdb::under_test() {
        crate::masterdb::refuse_unnamed(&target.master_db, &crate::masterdb::own_collections());
    }
    let master = target.master_db.as_path();
    closed(target)?;
    alone(master)?;
    replaced_in_one_step(master, filesystem(master).at(master)?)?;
    let _lock = lock(master, &target.backups)?;
    let before = Fingerprint::of(master)?;
    let work = match &target.work {
        Some(dir) => crate::scratch::folder_in(dir)?,
        None => crate::scratch::folder()?,
    };
    // What goes back is read and checked whole first, as a write's backup is.
    let (db, _) = open_copy(from, &target.key, &work, false)?;
    let at = |e: rusqlite::Error| Error::parse(from, e);
    integrity(&db.conn).map_err(at)?.map_or(Ok(()), |why| Err(Error::parse(from, why)))?;
    // Not while Cloud Library Sync is on, or might be, as for any write.
    if let Some(why) = super::sync_on(&db.conn, target.agent_log.as_deref(), master)? {
        return Err(Error::Refused(Refusal::CloudSync(why)));
    }

    let share = share_dir(master);
    let kept = kept_files(&target.backups, from)?;
    let backup = Removed(backup(master, &target.backups, &before)?);
    // What the analysis files hold now is kept beside the new backup, so this can be put back too.
    let share_backup = RemovedDir::new(PathBuf::from(format!("{}.share", backup.0.display())));
    let mut staged = Vec::new();
    for (key, was) in &kept {
        let file = paths::to_fs(&share, key);
        if file.is_file() {
            copy(&file, &paths::to_fs(&share_backup.0, key))?;
        }
        let new = beside(&file, "locallibrary-restore");
        copy(was, &new)?;
        staged.push((Removed(new), file));
    }
    let new = beside(master, "locallibrary-new");
    copy(from, &new)?;
    let new = Removed(new);

    unchanged(master, &before)?;
    closed(target)?;
    alone(master)?;
    let backup = backup.keep();
    share_backup.keep();
    rename(&new.0, master).at(master)?;
    new.keep();
    sync_dir(master);
    super::sync::own_write(master, &before);
    let mut files = Vec::new();
    for (new, file) in staged {
        std::fs::rename(&new.0, &file).at(&file)?;
        new.keep();
        sync_dir(&file);
        files.push(file);
    }
    // An earlier write's analysis files left half in: the collection put back lists what they hold.
    share::resume(&db.conn, &beside(master, "locallibrary-pending"), &share, || closed(target))?;
    if closed(target).and_then(|()| alone(master)).is_err() {
        return Err(Error::OpenedDuringSwap(backup));
    }
    Ok(Restored { backup, files })
}

/// The analysis files putting `from` back puts back, by their path below the share folder, each
/// with the copy that holds it as it was when `from` was taken: `from`'s own, else that of the
/// first backup in `backups` taken after it that kept one, as every write and restore keeps what
/// it replaces.
pub fn kept_files(backups: &Path, from: &Path) -> Result<IndexMap<String, PathBuf>> {
    let name = |p: &Path| p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let taken = name(from);
    // Named for the time they were taken, so in name order they're oldest first.
    let mut since: Vec<PathBuf> = std::fs::read_dir(backups)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            let n = name(p);
            n.starts_with("master.") && n.ends_with(".db") && n > taken
        })
        .collect();
    since.sort();
    let mut kept = IndexMap::new();
    for b in std::iter::once(from.to_path_buf()).chain(since) {
        let dir = PathBuf::from(format!("{}.share", b.display()));
        for key in files_under(&dir)? {
            let was = paths::to_fs(&dir, &key);
            kept.entry(key).or_insert(was);
        }
    }
    kept.sort_unstable_keys();
    Ok(kept)
}

/// Copy `from` to `to` (its folders made) with `from`'s permissions, flushed.
fn copy(from: &Path, to: &Path) -> Result<()> {
    let dir = to.parent().unwrap_or(to);
    std::fs::create_dir_all(dir).at(dir)?;
    // Written and flushed through one handle open to write: Windows refuses to flush a file
    // through a handle open only to read ("Access is denied").
    let mut out = std::fs::File::create(to).at(to)?;
    std::io::copy(&mut std::fs::File::open(from).at(from)?, &mut out).at(to)?;
    out.sync_all().at(to)?;
    drop(out);
    std::fs::set_permissions(to, std::fs::metadata(from).at(from)?.permissions()).at(to)
}

/// The files under `dir` (none when it isn't there), each by its path below it, `/` between names.
fn files_under(dir: &Path) -> Result<Vec<String>> {
    let mut out = Vec::new();
    let mut walk = vec![(dir.to_path_buf(), String::new())];
    while let Some((at, key)) = walk.pop() {
        let Ok(entries) = std::fs::read_dir(&at) else { continue };
        for e in entries {
            let e = e.at(&at)?;
            let name = e.file_name().to_string_lossy().into_owned();
            let key = if key.is_empty() { name } else { format!("{key}/{name}") };
            match e.file_type().at(e.path())?.is_dir() {
                true => walk.push((e.path(), key)),
                false => out.push(key),
            }
        }
    }
    out.sort();
    Ok(out)
}
