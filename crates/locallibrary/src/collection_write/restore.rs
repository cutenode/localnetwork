//! Taking a write of the collection back whole (`locallibrary collection restore`): `master.db` and
//! the analysis files as the backups a write took hold them ([`mw::restore`]). Undo moves forward;
//! this is ADR 0007's whole restore, for a write that went wrong (one stopped part way, or one
//! rekordbox started during). It takes back whatever rekordbox changed since too, and the
//! collection's change counter, so the plan says so first. It takes a backup of its own, so it can
//! be put back the same way.

use std::path::{Path, PathBuf};

use schemars::JsonSchema;
use serde::Serialize;

use super::{all_written, backups_of, canonical, lock, prune_backups, recover, remember, store_for, target, written};
use crate::error::Reason;
use crate::op::{Operation, Planned, Touched};
use crate::prefix::by_prefix;
use crate::progress::Ctx;
use crate::store::Store;
use crate::{Error, Result};
use loclib_rekordbox_db::masterdb::write as mw;

/// Putting the collection back as one of its backups holds it.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct CollectionRestorePlan {
    pub db: PathBuf,
    /// The backup, by its id (the time it was taken).
    pub id: String,
    pub backup: PathBuf,
    /// The writes made from here it takes back, newest first.
    pub writes: Vec<String>,
    /// How many analysis files go back with it.
    pub files: usize,
    #[serde(skip)]
    key: String,
}

/// What putting a backup back did.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct CollectionRestoreReport {
    /// The id of the backup taken first, which puts this back in turn.
    pub redo: String,
    /// The analysis files put back.
    pub files: Vec<PathBuf>,
}

/// A backup's id: its file's name, `master.<id>.db`.
fn backup_id(backup: &Path) -> Option<&str> {
    backup.file_name()?.to_str()?.strip_prefix("master.")?.strip_suffix(".db")
}

/// The command that puts `backup` back, for an error that names it.
pub(crate) fn restore_command(backup: &Path) -> String {
    let id = backup_id(backup).unwrap_or_default();
    crate::command_line::locallibrary(&["collection", "restore", id])
}

/// The backups of the collection at `db`, newest first, by id.
pub(super) fn backups(store: &Store, db: &Path) -> Vec<(String, PathBuf)> {
    let dir = backups_of(store, db);
    let mut out: Vec<(String, PathBuf)> = std::fs::read_dir(&dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter_map(|p| Some((backup_id(&p)?.to_string(), p)))
        .collect();
    out.sort_by(|a, b| b.0.cmp(&a.0));
    out
}

/// Plan putting the collection at `db` back as backup `id` (or a unique prefix of it) holds it,
/// else as the latest does.
pub fn restore_plan(store: &Store, db: &Path, key: &str, id: Option<&str>) -> Result<Planned<CollectionRestorePlan>> {
    let db = &canonical(db);
    let all = backups(store, db);
    let found = match id {
        Some(given) => by_prefix(all, given, |(id, _)| id.as_str()),
        None => all.into_iter().take(1).collect(),
    };
    let (id, backup) = match <[_; 1]>::try_from(found) {
        Ok([one]) => one,
        Err(found) if found.len() > 1 => {
            let ids: Vec<&str> = found.iter().map(|(id, _)| id.as_str()).collect();
            let message = format!(
                "{} backups start with {}: {}. Give more of the id",
                ids.len(),
                id.unwrap_or_default(),
                ids.join(", ")
            );
            return Err(Error::invalid(message).because(Reason::ChooseChange).with("changes", &ids));
        }
        Err(_) => {
            let what = id.map_or("a backup of rekordbox's collection".into(), |id| {
                format!("backup {id} of rekordbox's collection")
            });
            let dir = backups_of(store, db);
            return Err(Error::NotFound(format!("{what} in {} (a write made here keeps one)", dir.display())));
        }
    };
    let taken_back = written(store, db)?.into_iter().rev().filter(|w| w.backup >= backup && !w.undone);
    let writes: Vec<String> = taken_back.map(|w| w.what).collect();
    let files = walk_count(&PathBuf::from(format!("{}.share", backup.display())));
    let mut summary = vec![format!("put back rekordbox's collection as backup {id} holds it")];
    if !writes.is_empty() {
        summary.push(format!("takes back {} write(s) made here: {}", writes.len(), writes.join(", ")));
    }
    if files > 0 {
        summary.push(format!("and {files} analysis file(s)"));
    }
    let warning = "whatever rekordbox changed in the collection since goes too, and its change counter goes back: \
                   Cloud Library Sync would take the collection as older";
    let plan = CollectionRestorePlan { db: db.clone(), id, backup, writes, files, key: key.to_string() };
    Ok(Planned::new("collection.restore", plan, ())
        .summary(summary)
        .warnings(vec![warning.to_string()])
        .destructive(true)
        .touches(Touched::path(db, true, Vec::new())))
}

/// How many files are under `dir`.
fn walk_count(dir: &Path) -> usize {
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| if e.path().is_dir() { walk_count(&e.path()) } else { 1 })
        .sum()
}

impl Operation for CollectionRestorePlan {
    type Request = ();
    type Report = CollectionRestoreReport;

    fn apply(planned: &Planned<Self>, store: Option<&Store>, ctx: &Ctx<'_>) -> Result<CollectionRestoreReport> {
        let p = &planned.plan;
        let store = store_for(store)?;
        let _lock = lock(&store, ctx)?;
        recover(&store, &p.db, &p.key)?;
        let restored = mw::restore(&target(&store, &p.db, &p.key), &p.backup)?;
        // The writes it took back are no one's to undo now.
        let mut all = all_written(&store)?;
        for w in all.iter_mut().filter(|w| w.db == p.db && w.backup >= p.backup) {
            w.undone = true;
        }
        remember(&store, all)?;
        prune_backups(&store, &p.db)?;
        let redo = backup_id(&restored.backup).unwrap_or_default().to_string();
        Ok(CollectionRestoreReport { redo, files: restored.files })
    }
}
