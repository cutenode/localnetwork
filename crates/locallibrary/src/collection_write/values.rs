//! Writing tracks' key and tempo (`KeyID`, `BPM`) to rekordbox's collection, from what an
//! analyzer worked out (`analyze collection --apply key,bpm`, and the player's "write keys and
//! BPMs"). A plan names each track's key and tempo and what the track held when it was made; the
//! write is one write under ADR 0007's rules (over a fresh backup, only while rekordbox and its
//! agent are closed and Cloud Library Sync is off). While rekordbox or its agent runs it's refused,
//! saying so, rather than kept waiting as a cue edit is. A track whose key or tempo changed since
//! the plan is held back and said, never written over. [`super::undo_plan`] takes the latest write
//! back as a new one, on each track still as the write left it.
//!
//! Key and tempo are columns of `djmdContent` alone, so a track rekordbox never analysed takes
//! them too: no analysis file is touched.

use std::cell::RefCell;

use rusqlite::types::Value;

use super::*;
use crate::collection_analysis;

/// The columns a track's key and tempo are in.
const COLUMNS: [&str; 2] = ["BPM", "KeyID"];

/// A track's key and tempo to write.
#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema)]
pub struct ValuesTrack {
    /// Its `djmdContent.ID`.
    pub id: String,
    /// As shown (`Artist - Title`).
    pub name: String,
    /// The key, in any notation (`8A`, `Am`): written as one of the collection's keys that spells
    /// it, as the track's key is spelled where it can be.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    /// The tempo, to hundredths.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bpm: Option<f64>,
    /// What it held when planned: it's written only while it still does.
    #[serde(skip)]
    #[schemars(skip)]
    was: Option<TrackBefore>,
}

impl ValuesTrack {
    pub fn new(id: String, name: String, key: Option<String>, bpm: Option<f64>) -> ValuesTrack {
        ValuesTrack { id, name, key, bpm, was: None }
    }

    /// As the plan shows it: `Artist - Title: key 8A, 128.00 BPM`.
    fn line(&self) -> String {
        let mut what = Vec::new();
        if let Some(k) = &self.key {
            what.push(format!("key {k}"));
        }
        if let Some(b) = self.bpm {
            what.push(format!("{b:.2} BPM"));
        }
        format!("{}: {}", self.name, what.join(", "))
    }
}

/// Writing key and tempo to tracks of the collection.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct ValuesPlan {
    pub db: PathBuf,
    /// What it writes, in a few words (`write keys and BPMs from Sound analysis`).
    pub what: String,
    pub tracks: Vec<ValuesTrack>,
    #[serde(skip)]
    key: String,
}

/// Plan writing `tracks`' keys and tempos to the collection at `db` (read with `key`), each on what
/// the track holds now. A no-op when there are none.
pub fn values_plan(db: &Path, key: &str, what: String, mut tracks: Vec<ValuesTrack>) -> Result<Planned<ValuesPlan>> {
    let db = canonical(db);
    tracks.retain(|t| t.key.is_some() || t.bpm.is_some());
    let ids: Vec<&str> = tracks.iter().map(|t| t.id.as_str()).collect();
    let now = match ids.is_empty() {
        true => Vec::new(),
        false => mw::track_values_at(&db, key, &ids, &COLUMNS)?,
    };
    let mut gone = Vec::new();
    tracks.retain_mut(|t| match now.iter().find(|n| n.track_id == t.id) {
        Some(n) => {
            t.was = Some(n.clone());
            true
        }
        None => {
            gone.push(format!("{} isn't in rekordbox's collection now", t.name));
            false
        }
    });
    let mut summary = vec![format!("{what}: {} track(s) of rekordbox's collection", tracks.len())];
    summary.extend(tracks.iter().map(ValuesTrack::line));
    let noop = tracks.is_empty();
    let plan = ValuesPlan { db: db.clone(), what, tracks, key: key.to_string() };
    let mut planned = Planned::new("collection.values", plan, ()).summary(summary).noop(noop).touches(Touched::path(
        &db,
        true,
        Vec::new(),
    ));
    planned.warnings.extend(gone);
    Ok(planned)
}

impl Operation for ValuesPlan {
    type Request = ();
    type Report = CollectionWrite;

    fn apply(planned: &Planned<Self>, store: Option<&Store>, ctx: &Ctx<'_>) -> Result<CollectionWrite> {
        write(&store_for(store)?, &planned.plan, ctx)
    }
}

/// The columns `t` holds.
fn names(t: &TrackBefore) -> Vec<&str> {
    t.values.iter().map(|(c, _)| c.as_str()).collect()
}

/// Write `p` now, as the module docs say.
fn write(store: &Store, p: &ValuesPlan, ctx: &Ctx<'_>) -> Result<CollectionWrite> {
    let db = &canonical(&p.db);
    let _lock = lock(store, ctx)?;
    recover(store, db, &p.key)?;
    ctx.check()?;
    let target = target(store, db, &p.key);
    if let Some(why) = wait_for(&target) {
        return Err(loclib_rekordbox_db::Error::Refused(why).into());
    }
    let held = RefCell::new(Vec::new());
    let made = mw::write(&target, |e| {
        let (mut before, mut after) = (Vec::new(), Vec::new());
        let mut held = held.borrow_mut();
        for t in &p.tracks {
            let now = match e.track_values(&t.id, &COLUMNS) {
                Ok(now) => now,
                Err(loclib_rekordbox_db::Error::NotFound(_)) => {
                    held.push(format!("{}: it isn't in rekordbox's collection now", t.name));
                    continue;
                }
                Err(e) => return Err(e),
            };
            if t.was.as_ref() != Some(&now) {
                held.push(format!("{}: its key or tempo changed in rekordbox since", t.name));
                continue;
            }
            let mut values: Vec<(&str, Value)> = Vec::new();
            if let Some(bpm) = t.bpm {
                values.push(("BPM", Value::Integer((bpm * 100.0).round() as i64)));
            }
            if let Some(k) = &t.key {
                match collection_analysis::key_id(e, &t.id, k) {
                    Ok(id) => values.push(("KeyID", Value::Text(id))),
                    Err(loclib_rekordbox_db::Error::Invalid(why)) => held.push(format!("{}: {why}", t.name)),
                    Err(e) => return Err(e),
                }
            }
            if values.is_empty() {
                continue;
            }
            let columns: Vec<&str> = values.iter().map(|(c, _)| *c).collect();
            before.push(e.update_track(&t.id, &values)?);
            after.push(e.track_values(&t.id, &columns)?);
        }
        let mut written = Vec::new();
        if !before.is_empty() {
            let mut w = Written::new(&uuid::Uuid::new_v4().to_string(), db, p.what.clone(), Vec::new(), Vec::new());
            (w.values_before, w.values_after) = (before, after);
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
    finished(store, db, &p.key, made, held.into_inner())
}

/// What a write `made` of key and tempo came to, its store files brought up to it; `warnings` said
/// of it.
fn finished(
    store: &Store,
    db: &Path,
    key: &str,
    made: DbResult<mw::Written<Writing>>,
    warnings: Vec<String>,
) -> Result<CollectionWrite> {
    let made = match made {
        Ok(m) => m,
        Err(e) => {
            // Cut short between the swap and here: finished, or dropped, by what master.db holds.
            recover(store, db, key)?;
            return Err(e.into());
        }
    };
    let tracks = made.value.written.first().map_or(0, |w| w.values_after.len());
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

/// Whether `master.db` at `db` holds what `written`'s key and tempo writes left, on a track they
/// changed: a write of them that was cut short swapped.
pub(super) fn swapped(db: &Path, key: &str, written: &[Written]) -> Result<bool> {
    let pairs: Vec<(&TrackBefore, &TrackBefore)> =
        written.iter().flat_map(|w| w.values_before.iter().zip(&w.values_after)).filter(|(b, a)| b != a).collect();
    if pairs.is_empty() {
        return Ok(false);
    }
    let ids: Vec<&str> = pairs.iter().map(|(_, a)| a.track_id.as_str()).collect();
    let now = mw::track_values_at(db, key, &ids, &COLUMNS)?;
    let holds = |a: &TrackBefore| {
        now.iter().find(|n| n.track_id == a.track_id).is_some_and(|n| a.values.iter().all(|v| n.values.contains(v)))
    };
    Ok(pairs.iter().any(|(_, a)| holds(a)))
}

/// Put back what the key and tempo write `w` replaced, as a new write (with `target`), on each of
/// its tracks still as it left them; the others are left as they are, and said. The store's lock
/// is held, and rekordbox and its agent were found closed.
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
        for (b, a) in w.values_before.iter().zip(&w.values_after) {
            let now = match e.track_values(&a.track_id, &names(a)) {
                Ok(now) => Some(now),
                Err(loclib_rekordbox_db::Error::NotFound(_)) => None,
                Err(e) => return Err(e),
            };
            if now.as_ref() != Some(a) {
                warnings.borrow_mut().push(format!(
                    "undo: {}: track {}'s key or tempo changed since the edit was written (in rekordbox, or by \
                     another edit from here), so it's left as it is",
                    w.what, a.track_id
                ));
                continue;
            }
            before.push(e.restore_track(b)?);
            after.push(e.track_values(&b.track_id, &names(b))?);
        }
        let mut written = Vec::new();
        if !before.is_empty() {
            let id = uuid::Uuid::new_v4().to_string();
            let mut undo = Written::new(&id, db, format!("undo: {}", w.what), Vec::new(), Vec::new());
            (undo.values_before, undo.values_after) = (before, after);
            undo.undoes = Some(w.id.clone());
            written.push(undo);
        }
        let writing = Writing { at: Utc::now(), db: db.to_path_buf(), written, done: Vec::new() };
        intend(store, &writing)?;
        Ok(writing)
    });
    finished(store, db, key, made, warnings.into_inner())
}
