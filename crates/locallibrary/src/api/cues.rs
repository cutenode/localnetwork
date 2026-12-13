//! Cue points: list a track's hot cues, memory cues and loops, and edit them
//! (see [`crate::cue_edit`]).

use schemars::JsonSchema;
use serde::Deserialize;

use super::{LibraryCache, LibraryRef, TrackSelector, resolve_drive};
use crate::collection_write;
use crate::cue_edit::collection::Base;
use crate::cue_edit::{self, AutoCues, CueEdit, CuePlan, CueRef, CueReport, SetCue, TrackCues, UpdateCue};
use crate::device::Device;
use crate::op::{Operation, Planned, Probe, Touched};
use crate::progress::Ctx;
use crate::vault::Vault;
use crate::{Error, Result};
use loclib_rekordbox_db::masterdb::{self, write as mw};
use rustc_hash::FxHashMap;

#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ListCues {
    #[serde(flatten)]
    pub library: LibraryRef,
    #[serde(flatten)]
    pub tracks: TrackSelector,
}

pub fn cues_list(req: &ListCues) -> Result<Vec<TrackCues>> {
    super::cues_list_cached(LibraryCache::none(), req)
}

/// What to do to the selected tracks' cues, tagged by `op`:
/// `{"op": "set", "hot_cue": "B", "at": {"ms": 62500}, "loop_beats": 8, "name": "Drop", "color": "red"}`,
/// `{"op": "update", "cue": {"hot": "B"}, "name": "Drop"}`, `{"op": "delete", "cue": "all"}`,
/// `{"op": "copy", "from": {"ids": [12]}}`, `{"op": "auto", "style": "rekordbox"}`.
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum CueOp {
    Set(SetCue),
    Update(UpdateCue),
    Delete {
        cue: CueRef,
    },
    /// Replace the selected tracks' cues with a copy of one other track's.
    Copy {
        from: TrackSelector,
    },
    /// Place the cues a style puts on each track, from its own beat grid and phrases.
    Auto(AutoCues),
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct EditCues {
    /// The drive or library whose cues to edit; left out with `collection`.
    #[serde(default)]
    pub drive: String,
    /// Edit rekordbox's collection on this computer instead of a drive (`{}` for rekordbox's own
    /// `master.db`). It's written only while rekordbox and its agent are closed, over a fresh
    /// backup in the vault; an edit made while either runs waits in the vault until both have quit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub collection: Option<super::CollectionRef>,
    /// The tracks to edit.
    #[serde(flatten)]
    pub tracks: TrackSelector,
    pub edit: CueOp,
}

fn edit_of(req: &EditCues) -> Result<(Device, Vec<u32>, CueEdit)> {
    let d = resolve_drive(&req.drive)?;
    let lib = d.library()?;
    let ids = req.tracks.select_on(&d, &lib)?;
    let edit = match &req.edit {
        CueOp::Set(s) => CueEdit::Set(s.clone()),
        CueOp::Update(u) => CueEdit::Update(u.clone()),
        CueOp::Delete { cue } => CueEdit::Delete(cue.clone()),
        CueOp::Copy { from } => match from.select_on(&d, &lib)?[..] {
            [one] => CueEdit::Copy { from: one },
            ref many => return Err(Error::invalid(format!("copy from one track ({} selected)", many.len()))),
        },
        CueOp::Auto(a) => CueEdit::Auto(*a),
    };
    Ok((d, ids, edit))
}

/// A cue edit of rekordbox's collection: the selected tracks among its own (selected by their
/// paths on this computer, as the player has them). The plan reads master.db twice (its cues,
/// then the rows they're written over), so both have to be of one collection: planned again
/// should rekordbox have written it in between.
fn collection_plan(req: &EditCues, c: &super::CollectionRef) -> Result<Planned<CuePlan>> {
    let path = collection_write::canonical(&super::collection_path(c.db.as_deref())?);
    let key = masterdb::resolve_key(c.key.as_deref());
    for _ in 0..3 {
        let before = on_disk(&path);
        let planned = collection_plan_once(req, &path, &key).map_err(|e| super::ask_for_key(e, key_at(c)))?;
        if on_disk(&path) == before {
            return Ok(planned);
        }
    }
    Err(Error::Conflict(format!(
        "rekordbox kept writing {} while the cue edit was planned: try again once it's idle",
        path.display()
    )))
}

/// Where an edit of the collection `c` names takes the key: `collection.key`, with the `db` given.
fn key_at(c: &super::CollectionRef) -> serde_json::Value {
    let mut collection = serde_json::json!({ "key": null });
    if let Some(db) = &c.db {
        collection["db"] = serde_json::json!(db);
    }
    serde_json::json!({ "collection": collection })
}

/// `master.db` and its WAL as they are on disk: their sizes and when each was last written.
fn on_disk(path: &std::path::Path) -> [Option<(u64, Option<std::time::SystemTime>)>; 2] {
    let wal = std::path::PathBuf::from(format!("{}-wal", path.display()));
    [path, wal.as_path()].map(|p| std::fs::metadata(p).ok().map(|m| (m.len(), m.modified().ok())))
}

#[cfg(test)]
thread_local! {
    /// Run between [`collection_plan_once`]'s two reads of master.db, for a test on this thread.
    pub(crate) static BETWEEN_READS: std::cell::Cell<Option<fn(&std::path::Path)>> = const { std::cell::Cell::new(None) };
}

/// One try at [`collection_plan`].
fn collection_plan_once(req: &EditCues, path: &std::path::Path, key: &str) -> Result<Planned<CuePlan>> {
    let (path, key) = (path.to_path_buf(), key.to_string());
    let mut collection = masterdb::open(&path, &key)?;
    // Planned on the cues as they'll be once what's waiting is written (its held tracks aside).
    let vault = super::vault_root().and_then(|r| Vault::open_existing(r).ok().flatten());
    let waiting = match &vault {
        Some(s) => collection_write::staged(s, &path)?,
        None => Vec::new(),
    };
    let mut left_by: FxHashMap<String, String> = FxHashMap::default();
    for s in &waiting {
        for t in s.edit.tracks.iter().filter(|t| t.held.is_none()) {
            left_by.insert(t.id.clone(), s.id.clone());
        }
    }
    cue_edit::collection::overlay(&mut collection.cues, &collection.content_ids, waiting.iter().map(|s| &s.edit));
    let library = collection.library_from_root(&masterdb::CloudFolders::this_computer());
    let query = crate::query::QueryContext::new(&library);
    let ids = req.tracks.select_with(&query)?;
    let edit = match &req.edit {
        CueOp::Set(s) => CueEdit::Set(s.clone()),
        CueOp::Update(u) => CueEdit::Update(u.clone()),
        CueOp::Delete { cue } => CueEdit::Delete(cue.clone()),
        CueOp::Copy { from } => match from.select_with(&query)?[..] {
            [one] => CueEdit::Copy { from: one },
            ref many => return Err(Error::invalid(format!("copy from one track ({} selected)", many.len()))),
        },
        CueOp::Auto(a) => CueEdit::Auto(*a),
    };
    // What each track's cues are planned on: a waiting edit's, else its rows in master.db.
    let source = match edit {
        CueEdit::Copy { from } | CueEdit::Carry { from, .. } => Some(from),
        _ => None,
    };
    let content: Vec<&str> = ids
        .iter()
        .chain(&source)
        .filter_map(|id| collection.content_ids.get(id).map(String::as_str))
        .filter(|id| !left_by.contains_key(*id))
        .collect();
    #[cfg(test)]
    if let Some(hook) = BETWEEN_READS.take() {
        hook(&path);
    }
    let mut bases: FxHashMap<String, Base> = mw::cue_rows_at(&path, &key, &content)?
        .into_iter()
        .map(|c| (c.track_id, Base::Rows { rows: c.rows }))
        .collect();
    bases.extend(left_by.into_iter().map(|(id, edit)| (id, Base::Waiting { edit })));
    let mut plan = cue_edit::collection::plan(&collection, &ids, &edit, &bases)?;
    plan.collection_key = key;
    let mut summary = plan
        .tracks
        .iter()
        .map(|t| format!("{}: {} cue(s) -> {}", t.track.name, t.before.len(), t.after.len()))
        .collect::<Vec<_>>();
    // Written now, it goes with every edit waiting before it: they're said too.
    for s in waiting.iter().filter(|s| s.edit.tracks.iter().any(|t| t.held.is_none())) {
        summary.push(format!("also written with it: {} (made {})", s.edit.describe(), s.at.format("%Y-%m-%d %H:%M")));
    }
    let destructive = plan.tracks.iter().any(|t| t.after.len() < t.before.len());
    let (noop, warnings) = (plan.is_noop(), plan.warnings.clone());
    Ok(Planned::new("cues", plan, ())
        .summary(summary)
        .warnings(warnings)
        .destructive(destructive)
        .noop(noop)
        .touches(Touched::path(&path, true, Vec::new())))
}

/// What a cue edit would change on the selected tracks, with what plugins' guards make of it.
pub fn cues_plan(req: &EditCues, ctx: &Ctx<'_>) -> Result<Planned<CuePlan>> {
    if let Some(c) = &req.collection {
        return collection_plan(req, c);
    }
    let (d, ids, edit) = edit_of(req)?;
    let plan = cue_edit::plan(&d, &ids, &edit, ctx)?;
    let summary = plan
        .tracks
        .iter()
        .map(|t| format!("{}: {} cue(s) -> {}", t.track.name, t.before.len(), t.after.len()))
        .collect::<Vec<_>>();
    let destructive = plan.tracks.iter().any(|t| t.after.len() < t.before.len());
    let files = plan.tracks.iter().flat_map(|t| t.files.iter().cloned()).collect();
    let (noop, warnings) = (plan.is_noop(), plan.warnings.clone());
    Planned::new("cues", plan, ())
        .summary(summary)
        .warnings(warnings)
        .destructive(destructive)
        .noop(noop)
        .touches(Touched::drive(&d, true, vec![Probe::Databases, Probe::Identity, Probe::Content(files)]))
        .reaching_clones(ctx)?
        .guard(None)?
        .guarded(|p| p.recorded.iter().cloned().collect(), ctx)
}

impl Operation for CuePlan {
    type Request = ();
    type Report = CueReport;

    fn apply(planned: &Planned<Self>, vault: Option<&Vault>, ctx: &Ctx<'_>) -> Result<CueReport> {
        let plan = &planned.plan;
        if let Some(edit) = &plan.collection {
            if plan.is_noop() {
                return Ok(CueReport::default());
            }
            let vault = collection_write::vault_for(vault)?;
            let write = collection_write::make_now(&vault, &plan.root, &plan.collection_key, edit.clone(), ctx)?;
            return Ok(CueReport {
                // Every track written now, a waiting edit's too; none of this edit's held ones.
                tracks_changed: write.tracks,
                undo_copy: write.backup.as_ref().map(|b| b.display().to_string()),
                collection: Some(write),
                ..Default::default()
            });
        }
        cue_edit::apply(plan, &mut planned.drive(0)?, ctx)
    }
}

/// Plan and edit cues in one go, for callers that don't confirm (see [`cues_plan`]).
pub fn cues_apply(req: &EditCues, ctx: &Ctx<'_>) -> Result<CueReport> {
    cues_plan(req, ctx)?.apply(None, ctx)
}
