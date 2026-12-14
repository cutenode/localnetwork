//! Writing tracks' beat grids (and the BPM a grid sets) to rekordbox's collection: a grid moved by
//! hand in the player, and, through the same write, an analyzer's grid, phrases and waveform. Each
//! track's change is [`collection_analysis::save_in`]'s, made in one write under ADR 0007's rules
//! (over a fresh backup, only while rekordbox and its agent are closed and Cloud Library Sync is
//! off), its analysis files replaced in rekordbox's `share` folder once `master.db` is swapped in.
//! While rekordbox or its agent runs it's refused, saying so, rather than kept waiting as a cue edit
//! is.
//!
//! A plan holds what `master.db` said of each track's analysis when it was made
//! ([`AnalysisStamp`]): a track rekordbox analysed again since is held back and said, never written
//! over. Only tracks rekordbox has analysed can take one, since only their files are replaced.
//! [`super::undo_plan`] takes the latest write back as a new one, from the files' backups, on each
//! track still as the write left it.

use std::cell::RefCell;

use super::*;
use crate::collection_analysis::{self, CollectionAnalysis};
use loclib_rekordbox_db::masterdb::write::AnalysisStamp;

/// A track's analysis to write.
#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema)]
pub struct AnalysisTrack {
    /// Its `djmdContent.ID`.
    pub id: String,
    /// As shown (`Artist - Title`).
    pub name: String,
    /// What's written: the beat grid, and any of phrases, waveform and key.
    pub analysis: CollectionAnalysis,
    /// What `master.db` said of its analysis when planned: it's written only while it still does.
    #[serde(skip)]
    #[schemars(skip)]
    was: Option<AnalysisStamp>,
}

impl AnalysisTrack {
    pub fn new(id: String, name: String, analysis: CollectionAnalysis) -> AnalysisTrack {
        AnalysisTrack { id, name, analysis, was: None }
    }
}

/// Writing analysis to tracks of the collection.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct AnalysisPlan {
    pub db: PathBuf,
    /// What it writes, in a few words (`move the beat grid 5 ms later`).
    pub what: String,
    pub tracks: Vec<AnalysisTrack>,
    #[serde(skip)]
    key: String,
}

/// Plan writing `tracks`' analysis to the collection at `db` (read with `key`), each on what the
/// track's analysis is now. Tracks that aren't there, or that rekordbox hasn't analysed, are left
/// out and said. A no-op when none is left.
pub fn analysis_plan(
    db: &Path,
    key: &str,
    what: String,
    mut tracks: Vec<AnalysisTrack>,
) -> Result<Planned<AnalysisPlan>> {
    let db = canonical(db);
    tracks.retain(|t| !t.analysis.analysis.is_empty() || t.analysis.key.is_some());
    let ids: Vec<&str> = tracks.iter().map(|t| t.id.as_str()).collect();
    let now = match ids.is_empty() {
        true => Vec::new(),
        false => mw::analysis_stamps_at(&db, key, &ids)?,
    };
    let mut left = Vec::new();
    tracks.retain_mut(|t| match now.iter().find(|n| n.track_id == t.id) {
        Some(n) if n.files.is_empty() => {
            left.push(format!("{}: rekordbox hasn't analysed it, so it has no analysis files to write", t.name));
            false
        }
        Some(n) => {
            t.was = Some(n.clone());
            true
        }
        None => {
            left.push(format!("{} isn't in rekordbox's collection now", t.name));
            false
        }
    });
    let mut summary = vec![format!("{what}: {} track(s) of rekordbox's collection", tracks.len())];
    summary.extend(tracks.iter().map(|t| format!("{}: {}", t.name, t.analysis.analysis.describe(&t.name))));
    let noop = tracks.is_empty();
    let plan = AnalysisPlan { db: db.clone(), what, tracks, key: key.to_string() };
    let mut planned = Planned::new("collection.analysis", plan, ()).summary(summary).noop(noop).touches(Touched::path(
        &db,
        true,
        Vec::new(),
    ));
    planned.warnings.extend(left);
    Ok(planned)
}

impl Operation for AnalysisPlan {
    type Request = ();
    type Report = CollectionWrite;

    fn apply(planned: &Planned<Self>, store: Option<&Store>, ctx: &Ctx<'_>) -> Result<CollectionWrite> {
        write(&store_for(store)?, &planned.plan, ctx)
    }
}

/// Write `p` now, as the module docs say.
fn write(store: &Store, p: &AnalysisPlan, ctx: &Ctx<'_>) -> Result<CollectionWrite> {
    let db = &canonical(&p.db);
    let _lock = lock(store, ctx)?;
    recover(store, db, &p.key)?;
    ctx.check()?;
    // Read before the write starts: a waveform that doesn't read refuses it whole.
    let mut bands = Vec::with_capacity(p.tracks.len());
    for t in &p.tracks {
        bands.push(t.analysis.analysis.waveform.as_ref().map(crate::analysis_edit::given_bands).transpose()?);
    }
    let target = target(store, db, &p.key);
    if let Some(why) = wait_for(&target) {
        return Err(loclib_rekordbox_db::Error::Refused(why).into());
    }
    let said = RefCell::new(Vec::new());
    let made = mw::write(&target, |e| {
        let (mut before, mut after) = (Vec::new(), Vec::new());
        let mut said = said.borrow_mut();
        for (t, bands) in p.tracks.iter().zip(&bands) {
            let now = match e.analysis_stamp(&t.id) {
                Err(loclib_rekordbox_db::Error::NotFound(_)) => {
                    said.push(format!("{}: it isn't in rekordbox's collection now", t.name));
                    continue;
                }
                now => now?,
            };
            if t.was.as_ref() != Some(&now) {
                said.push(format!("{}: rekordbox analysed it again since, so it's left as it is", t.name));
                continue;
            }
            let (b, warned) = collection_analysis::save_in(e, &t.id, &t.analysis, bands.as_ref())?;
            said.extend(warned);
            if b.is_empty() {
                continue;
            }
            before.push(b);
            after.push(files_of(e.analysis_stamp(&t.id)?));
        }
        let mut written = Vec::new();
        if !before.is_empty() {
            let mut w = Written::new(&uuid::Uuid::new_v4().to_string(), db, p.what.clone(), Vec::new(), Vec::new());
            (w.analysis_before, w.analysis_after) = (before, after);
            written.push(w);
        }
        let writing = Writing { at: Utc::now(), db: db.to_path_buf(), written, done: Vec::new() };
        intend(store, &writing)?;
        #[cfg(test)]
        if CUT.get() == Some(Cut::BeforeSwap) {
            return Err(loclib_rekordbox_db::Error::Invalid("cut short".into()));
        }
        Ok(writing)
    });
    #[cfg(test)]
    if made.is_ok() && CUT.get() == Some(Cut::AfterSwap) {
        return Err(Error::invalid("cut short"));
    }
    finished(store, db, &p.key, made, said.into_inner())
}

/// What a write `made` of analysis came to, its store files brought up to it; `warnings` said of
/// it. One whose files are still beside theirs ([`loclib_rekordbox_db::Error::PartlyWritten`]) is in
/// `master.db` all the same: the next write puts them in first, and the error is said.
fn finished(
    store: &Store,
    db: &Path,
    key: &str,
    made: DbResult<mw::Written<Writing>>,
    mut warnings: Vec<String>,
) -> Result<CollectionWrite> {
    let made = match made {
        Ok(m) => m,
        Err(e @ loclib_rekordbox_db::Error::PartlyWritten { .. }) => {
            warnings.push(e.to_string());
            recover(store, db, key)?;
            return Ok(CollectionWrite { written: 1, warnings, ..Default::default() });
        }
        Err(e) => {
            // Cut short between the swap and here: finished, or dropped, by what master.db holds.
            recover(store, db, key)?;
            return Err(e.into());
        }
    };
    let tracks = made.value.written.first().map_or(0, |w| w.analysis_after.len());
    let written = made.value.written.len();
    finish(store, made.value, made.backup.clone().unwrap_or_default(), made.count)?;
    Ok(CollectionWrite {
        written,
        tracks,
        waiting: all_staged(store)?.iter().filter(|s| s.db == db).count(),
        count: made.backup.is_some().then_some(made.count),
        backup: made.backup,
        warnings,
        ..Default::default()
    })
}

/// Whether `master.db` at `db` holds what `written`'s analysis writes left on a track they
/// changed: a write of them that was cut short swapped.
pub(super) fn swapped(db: &Path, key: &str, written: &[Written]) -> Result<bool> {
    let after: Vec<&AnalysisStamp> = written.iter().flat_map(|w| &w.analysis_after).collect();
    if after.is_empty() {
        return Ok(false);
    }
    let ids: Vec<&str> = after.iter().map(|a| a.track_id.as_str()).collect();
    let now = mw::analysis_stamps_at(db, key, &ids)?;
    Ok(after.iter().any(|a| now.iter().any(|n| files_of(n.clone()) == **a)))
}

/// `stamp` without its `AnalysisUpdated`, which a write bumps only once its edit is made: what a
/// write leaves is told by its files' hashes, which it sets in the edit. (A collection without
/// `contentFile` rows has none, so there a write cut short after the swap can't be told and is
/// forgotten.)
fn files_of(stamp: AnalysisStamp) -> AnalysisStamp {
    AnalysisStamp { updated: None, ..stamp }
}

/// Put back what the analysis write `w` replaced, as a new write (with `target`), on each of its
/// tracks still as it left them; the others are left as they are, and said. The store's lock is
/// held, and rekordbox and its agent were found closed.
pub(super) fn undo(
    store: &Store,
    db: &Path,
    key: &str,
    target: &Target,
    w: &Written,
    ctx: &Ctx<'_>,
) -> Result<CollectionWrite> {
    ctx.check()?;
    let warnings = RefCell::new(Vec::new());
    let made = mw::write(target, |e| {
        let (mut before, mut after) = (Vec::new(), Vec::new());
        for (b, a) in w.analysis_before.iter().zip(&w.analysis_after) {
            let now = match e.analysis_stamp(&a.track_id) {
                Err(loclib_rekordbox_db::Error::NotFound(_)) => None,
                now => Some(files_of(now?)),
            };
            if now.as_ref() != Some(a) {
                warnings.borrow_mut().push(format!(
                    "undo: {}: track {}'s analysis changed since the edit was written (in rekordbox, or by another \
                     edit from here), so it's left as it is",
                    w.what, a.track_id
                ));
                continue;
            }
            before.push(collection_analysis::undo_in(e, b)?);
            after.push(files_of(e.analysis_stamp(&b.track_id)?));
        }
        let mut written = Vec::new();
        if !before.is_empty() {
            let id = uuid::Uuid::new_v4().to_string();
            let mut undo = Written::new(&id, db, format!("undo: {}", w.what), Vec::new(), Vec::new());
            (undo.analysis_before, undo.analysis_after) = (before, after);
            undo.undoes = Some(w.id.clone());
            written.push(undo);
        }
        let writing = Writing { at: Utc::now(), db: db.to_path_buf(), written, done: Vec::new() };
        intend(store, &writing)?;
        Ok(writing)
    });
    finished(store, db, key, made, warnings.into_inner())
}
