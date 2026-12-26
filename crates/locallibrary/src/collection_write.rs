//! Writes of rekordbox's collection (`master.db`) made from here, and what the vault keeps of them
//! (ADR 0007):
//!
//! ```text
//! <vault>/collection/
//!   staged.json    edits waiting to be written, oldest first: rekordbox or its agent was running
//!   written.json   the latest writes, each with what it replaced, for undo
//!   backups/       master.db as it was right before each write (the latest BACKUPS_KEPT)
//!   lock           held while a write is made and these files are read and written back
//! ```
//!
//! Every edit is staged first and then written with whatever else is waiting, in the order made,
//! as one write ([`flush`]): over a fresh backup, only while rekordbox and its agent are closed
//! (see [`masterdb::write`]). While either runs the edits wait. Cloud Library Sync being on (or
//! looking so) refuses the write and drops the edit: what a synced write has to change hasn't been
//! worked out.
//!
//! What's written is what each edit's plan showed, and only onto the cues it was planned on: a
//! track whose rows rekordbox changed since (or whose grid it analysed again, for an edit placed by
//! beat) is held back with what changed, and never written over. The rest of the edit is written.
//! A held track stays so until its edit is dropped ([`undo_plan`] drops the latest).
//!
//! Undo moves forward ([`undo_plan`]): it writes what an edit replaced as a new change with new
//! stamps, so `localUpdateCount` only rises. A track whose rows changed since (every column
//! compared) is left as it is, with a warning, and when that leaves nothing to put back nothing is
//! written. An edit still waiting is just dropped. Restoring a backup whole ([`restore_plan`]) is for
//! a write that went wrong: it takes back whatever rekordbox changed since too.

use std::path::{Path, PathBuf};

use chrono::{DateTime, Utc};
use rustc_hash::{FxHashMap, FxHashSet};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::cue_edit::collection::{
    Base, CollectionCueEdit, CollectionTrack, Row, changes, grid_of, list_changes, same_rows,
};
use crate::fsutil;
use crate::op::{Operation, Planned, Touched};
use crate::progress::{Ctx, Event};
use crate::vault::Vault;
use crate::{Error, Result};
use loclib_rekordbox_db::masterdb;
#[cfg(test)]
use loclib_rekordbox_db::masterdb::files::Running;
use loclib_rekordbox_db::masterdb::write::{self as mw, CuesBefore, Edit, Target, TrackBefore};
use loclib_rekordbox_db::{Refusal, Result as DbResult};

/// How many backups of `master.db` the vault keeps: each write makes one.
pub const BACKUPS_KEPT: usize = 10;

/// How many writes `written.json` remembers, for undo.
const WRITTEN_KEPT: usize = 50;

/// An edit waiting to be written.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Staged {
    pub id: String,
    #[serde(with = "loclib_model::timestamp::Timestamp")]
    pub at: DateTime<Utc>,
    /// The `master.db` it's for (its canonical path).
    pub db: PathBuf,
    /// The key it's written with, as [`key_id`] gives it: an edit made with another key waits for it.
    #[serde(default)]
    pub key: String,
    pub edit: CollectionCueEdit,
}

/// A write that was made.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Written {
    pub id: String,
    #[serde(with = "loclib_model::timestamp::Timestamp")]
    pub at: DateTime<Utc>,
    pub db: PathBuf,
    /// What it did, in a few words.
    pub what: String,
    /// The backup of `master.db` taken right before it.
    pub backup: PathBuf,
    /// `localUpdateCount` before and after.
    pub count: (i64, i64),
    /// What each track's cues were before it.
    pub before: Vec<CuesBefore>,
    /// Each track's cues right after it: an undo leaves a track whose rows differ from these
    /// alone (rekordbox changed them since).
    pub after: Vec<CuesBefore>,
    /// What each track's key and tempo (`KeyID`, `BPM`) were before it, for a write of those
    /// ([`ValuesPlan`]).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub values_before: Vec<TrackBefore>,
    /// What they were right after it: an undo leaves a track whose values differ from these alone.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub values_after: Vec<TrackBefore>,
    /// What each track's analysis was before it, for a write of a beat grid, phrases or waveform
    /// ([`AnalysisPlan`]): its files' backups, and its tempo and key.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub analysis_before: Vec<crate::collection_analysis::AnalysisBefore>,
    /// What `master.db` said of each track's analysis right after it: an undo leaves a track whose
    /// analysis differs from this alone.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub analysis_after: Vec<mw::AnalysisStamp>,
    /// The write this one undid.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub undoes: Option<String>,
    /// It was undone since.
    #[serde(default)]
    pub undone: bool,
    /// A repair of the cue lists, which has nothing to undo.
    #[serde(default)]
    pub repair: bool,
}

/// What came of writing the collection.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct CollectionWrite {
    /// Edits written now, whole or in part (see `held`).
    pub written: usize,
    /// Tracks whose cues were written now.
    pub tracks: usize,
    /// Edits still waiting to be written, held ones included.
    pub waiting: usize,
    /// Why they're waiting.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub why: Option<String>,
    /// Each track held back and not written, as `edit on track: why`.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub held: Vec<String>,
    /// `localUpdateCount` before and after the write.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub count: Option<(i64, i64)>,
    /// The backup taken right before it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub backup: Option<PathBuf>,
    /// Tracks an undo left as they are.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<String>,
}

fn folder(vault: &Vault) -> PathBuf {
    vault.root().join("collection")
}

fn staged_path(vault: &Vault) -> PathBuf {
    folder(vault).join("staged.json")
}

fn written_path(vault: &Vault) -> PathBuf {
    folder(vault).join("written.json")
}

/// Where the backups of the `master.db` at `db` go: a folder of each collection's own, so a write
/// of one never prunes another's.
fn backups_of(vault: &Vault, db: &Path) -> PathBuf {
    let id = blake3::hash(db.to_string_lossy().as_bytes()).to_hex();
    folder(vault).join("backups").join(&id[..12])
}

/// `db` as the vault keeps it: its canonical path, so the same file named another way (relative,
/// through a link) is the same collection. As it is when it doesn't exist.
pub fn canonical(db: &Path) -> PathBuf {
    std::fs::canonicalize(db).unwrap_or_else(|_| db.to_path_buf())
}

/// A key as an edit keeps it: never the key, only enough to tell it from another.
pub fn key_id(key: &str) -> String {
    blake3::keyed_hash(blake3::hash(b"locallibrary collection key").as_bytes(), key.as_bytes()).to_hex()[..16]
        .to_string()
}

/// The vault's lock on its collection files, waited for (saying so) while another write holds it.
fn lock(vault: &Vault, ctx: &Ctx<'_>) -> Result<fsutil::FileLock> {
    let dir = folder(vault);
    std::fs::create_dir_all(&dir).map_err(|e| Error::Io { path: dir.clone(), source: e })?;
    let path = dir.join("lock");
    if let Some(held) = fsutil::FileLock::try_take(&path)? {
        return Ok(held);
    }
    ctx.emit(Event::Warning { message: "waiting for another write of rekordbox's collection".into() });
    fsutil::FileLock::wait(&path)
}

/// Write one of the vault's collection files: readable by its owner only, as it names tracks, cues
/// and the cues they replaced.
fn save<T: Serialize>(path: &Path, value: &T) -> Result<()> {
    let mut bytes = serde_json::to_vec_pretty(value).map_err(|e| Error::invalid(e.to_string()))?;
    bytes.push(b'\n');
    fsutil::write_private(path, &bytes)
}

fn all_staged(vault: &Vault) -> Result<Vec<Staged>> {
    Ok(fsutil::read_json_opt(&staged_path(vault))?.unwrap_or_default())
}

fn all_written(vault: &Vault) -> Result<Vec<Written>> {
    Ok(fsutil::read_json_opt(&written_path(vault))?.unwrap_or_default())
}

/// The edits of the `master.db` at `db` waiting to be written, oldest first.
pub fn staged(vault: &Vault, db: &Path) -> Result<Vec<Staged>> {
    let db = canonical(db);
    Ok(all_staged(vault)?.into_iter().filter(|s| s.db == db).collect())
}

/// The writes of the `master.db` at `db` made from here, oldest first (the latest few).
pub fn written(vault: &Vault, db: &Path) -> Result<Vec<Written>> {
    let db = canonical(db);
    Ok(all_written(vault)?.into_iter().filter(|w| w.db == db).collect())
}

/// The vault a collection write keeps its backups and staged edits in: `vault`, else the one the
/// CLI named ([`crate::api::vault_root`]).
pub(crate) fn vault_for(vault: Option<&Vault>) -> Result<Vault> {
    match vault {
        Some(s) => Ok(s.clone()),
        None => {
            let root = crate::api::vault_root().ok_or_else(|| {
                Error::invalid("writing rekordbox's collection needs locallibrary's vault, for its backups")
            })?;
            Vault::open_or_init(root)
        }
    }
}

/// What a test says of rekordbox running, and its agent's log.
#[cfg(test)]
type TestTarget = (fn() -> Option<Running>, Option<PathBuf>);

#[cfg(test)]
thread_local! {
    pub(crate) static TEST_TARGET: std::cell::RefCell<Option<TestTarget>> =
        const { std::cell::RefCell::new(None) };
}

/// The write target for the `master.db` at `db`: backed up into the vault, rekordbox and its agent
/// as they run on this computer, the agent's log where rekordbox keeps it.
fn target(vault: &Vault, db: &Path, key: &str) -> Target {
    let here = Target::this_computer(PathBuf::new());
    #[allow(unused_mut, reason = "tests change it")]
    let mut t = Target {
        master_db: db.to_path_buf(),
        key: key.to_string(),
        backups: backups_of(vault, db),
        agent_log: here.and_then(|h| h.agent_log),
        work: None,
        running: masterdb::files::running_now,
        version: masterdb::files::rekordbox_version,
    };
    #[cfg(test)]
    {
        TEST_TARGET.with(|o| {
            if let Some((running, log)) = o.borrow().clone() {
                t.running = running;
                t.agent_log = log;
                t.version = || Some(mw::VERSIONS[0].to_string());
            }
        });
        // No test of this crate writes into rekordbox's own folder. The write path itself refuses
        // rekordbox's own master.db under test, wherever it is.
        let home = directories::BaseDirs::new().map(|b| b.home_dir().join("Library/Pioneer"));
        assert!(!home.is_some_and(|h| db.starts_with(h)), "a test tried to write {}", db.display());
    }
    t
}

/// Why a write of `target` has to wait now, if it does: rekordbox or its agent runs. Told before
/// the collection is read, which takes a while; the write itself looks again.
fn wait_for(target: &Target) -> Option<Refusal> {
    let running = (target.running)()?;
    match () {
        _ if running.rekordbox => Some(Refusal::RekordboxRunning),
        _ if running.agent => Some(Refusal::AgentRunning),
        _ => None,
    }
}

/// Keep `edit` to be written to `db` with `key`, after those waiting already. Answers its id.
fn stage(vault: &Vault, db: &Path, key: &str, edit: CollectionCueEdit, ctx: &Ctx<'_>) -> Result<String> {
    let _lock = lock(vault, ctx)?;
    let mut all = all_staged(vault)?;
    let id = uuid::Uuid::new_v4().to_string();
    all.push(Staged {
        id: id.clone(),
        at: loclib_model::timestamp::now(),
        db: db.to_path_buf(),
        key: key_id(key),
        edit,
    });
    save(&staged_path(vault), &all)?;
    Ok(id)
}

/// Drop the edit waiting for the collection at `db` whose id is `id`, or starts with it: what it
/// was, or `None` when no edit waiting has that id. Refused when several start with it.
pub fn drop_staged(vault: &Vault, db: &Path, id: &str, ctx: &Ctx<'_>) -> Result<Option<Staged>> {
    let db = canonical(db);
    let _lock = lock(vault, ctx)?;
    let mut all = all_staged(vault)?;
    let found: Vec<usize> = (0..all.len()).filter(|i| all[*i].db == db && all[*i].id.starts_with(id)).collect();
    let i = match found[..] {
        [] => return Ok(None),
        [i] => i,
        _ => return Err(Error::invalid(format!("{} waiting cue edits start with {id}: give more of it", found.len()))),
    };
    let dropped = all.remove(i);
    save(&staged_path(vault), &all)?;
    Ok(Some(dropped))
}

/// What a write knows of the tracks of the edits waiting, for [`why_not`].
struct Now<'a> {
    /// Each track's rows in `master.db`.
    rows: &'a FxHashMap<String, Vec<Row>>,
    /// Which waiting edit leaves each track, so far in this write.
    planned: FxHashMap<String, String>,
    /// The waiting edits held back on each track.
    held: FxHashMap<String, FxHashSet<String>>,
    /// Each track's grid now ([`grid_of`]).
    grid: &'a dyn Fn(&str) -> Option<String>,
}

/// Why `base` (and `grid`) no longer hold for track `id`, if they don't.
fn why_not(id: &str, base: &Base, grid: Option<&str>, now: &Now<'_>) -> Option<String> {
    let why = match base {
        Base::Waiting { edit } if now.planned.get(id) == Some(edit) => None,
        Base::Waiting { edit } if now.held.get(id).is_some_and(|h| h.contains(edit)) => {
            Some("the edit it was planned after is held back".to_string())
        }
        Base::Waiting { .. } => Some("the edit it was planned after isn't waiting any more".into()),
        Base::Rows { .. } if now.planned.contains_key(id) => Some("an edit of it made before waits too".into()),
        // Every track asked for is read: one missing has no rows.
        Base::Rows { rows: was } => {
            let rows = now.rows.get(id).map_or(&[][..], Vec::as_slice);
            changes(was, rows).map(|c| format!("changed in rekordbox since: {c}"))
        }
    };
    why.or_else(|| {
        let analysed_again = grid.is_some_and(|g| (now.grid)(id).as_deref() != Some(g));
        analysed_again.then(|| "its beat grid was analysed again since".into())
    })
}

/// Hold back each track of `waiting` (in the order made) that can't be written as planned now,
/// saying why (see [`why_not`]); a copy whose source changed is held whole.
fn hold_back(waiting: &mut [Staged], now: &mut Now<'_>) {
    for s in waiting.iter_mut() {
        let source = s.edit.from.as_ref().and_then(|f| {
            why_not(&f.id, &f.base, f.grid.as_deref(), now).map(|w| format!("the track it copies from: {w}"))
        });
        for t in &mut s.edit.tracks {
            if t.held.is_none() {
                t.held = why_not(&t.id, &t.base, t.grid.as_deref(), now).or_else(|| source.clone());
            }
            if t.held.is_none() {
                now.planned.insert(t.id.clone(), s.id.clone());
            } else {
                now.held.entry(t.id.clone()).or_default().insert(s.id.clone());
            }
        }
    }
}

/// [`hold_back`] the edits `waiting` for the collection at `db` (all made with `key`) on what it
/// holds now: each track's rows, and its grid only when an edit placed by beat needs it.
fn hold_back_now(db: &Path, key: &str, waiting: &mut [Staged]) -> Result<()> {
    let mut ids: Vec<&str> = Vec::new();
    let mut grids = false;
    for s in waiting.iter() {
        for t in s.edit.tracks.iter().filter(|t| t.held.is_none()) {
            ids.push(&t.id);
            grids |= t.grid.is_some();
        }
        if let Some(f) = &s.edit.from {
            ids.push(&f.id);
            grids |= f.grid.is_some();
        }
    }
    if ids.is_empty() {
        return Ok(());
    }
    ids.sort_unstable();
    ids.dedup();
    let rows: FxHashMap<String, Vec<Row>> =
        mw::cue_rows_at(db, key, &ids)?.into_iter().map(|c| (c.track_id, c.rows)).collect();
    let collection = grids.then(|| masterdb::open(db, key)).transpose()?;
    let grid_now = |id: &str| {
        let c = collection.as_ref()?;
        let (n, _) = c.content_ids.iter().find(|(_, content)| content.as_str() == id)?;
        grid_of(c, c.library.track(*n)?)
    };
    let mut now = Now { rows: &rows, planned: FxHashMap::default(), held: FxHashMap::default(), grid: &grid_now };
    hold_back(waiting, &mut now);
    Ok(())
}

/// What a track written left: what it replaced, and its cues after.
type Pair = (CuesBefore, CuesBefore);

/// Write `t`'s cues as planned, inside a write, or say why they couldn't be (its rows changed in
/// between, or the write refused them), nothing of the track changed then.
fn write_track(e: &mut Edit<'_>, t: &CollectionTrack) -> DbResult<std::result::Result<Pair, String>> {
    let sql = |e: rusqlite::Error| loclib_rekordbox_db::Error::OneLibrary(e.to_string());
    e.conn().execute_batch("SAVEPOINT track").map_err(sql)?;
    let made = (|| {
        if let Base::Rows { rows: was } = &t.base
            && let Some(c) = changes(was, &e.cues_before(&t.id)?.rows)
        {
            return Ok(Err(format!("changed in rekordbox since: {c}")));
        }
        let before = e.set_cues(&t.id, &t.after)?;
        Ok(Ok((before, e.cues_before(&t.id)?)))
    })();
    let made = made.unwrap_or_else(|err: loclib_rekordbox_db::Error| Err(err.to_string()));
    if made.is_err() {
        e.conn().execute_batch("ROLLBACK TO track").map_err(sql)?;
    }
    e.conn().execute_batch("RELEASE track").map_err(sql)?;
    Ok(made)
}

/// Each held track of the edits of `db` in `all`, as [`CollectionWrite::held`] says them.
fn held_lines(all: &[Staged], db: &Path) -> Vec<String> {
    let mut out = Vec::new();
    for s in all.iter().filter(|s| s.db == db) {
        for t in &s.edit.tracks {
            if let Some(why) = &t.held {
                out.push(format!("{} on {}: {why}", s.edit.describe(), t.name));
            }
        }
    }
    out
}

/// What's waiting for the collection at `db`, and why it can't be written now if it can't: for
/// showing, never writing (nothing's decrypted).
pub fn look(vault: &Vault, db: &Path) -> Result<CollectionWrite> {
    let db = &canonical(db);
    let all = all_staged(vault)?;
    let open = all.iter().any(|s| &s.db == db && s.edit.tracks.iter().any(|t| t.held.is_none()));
    let why = open.then(|| wait_for(&target(vault, db, ""))).flatten().map(|r| r.to_string());
    Ok(CollectionWrite {
        waiting: all.iter().filter(|s| &s.db == db).count(),
        why,
        held: held_lines(&all, db),
        ..Default::default()
    })
}

/// Write every edit of `db` waiting in the vault, in the order made, as one write. While rekordbox
/// or its agent runs (or `master.db` changed meanwhile) they stay waiting, and the answer says
/// why; any other refusal (Cloud Library Sync) is an error, and they stay too. Tracks that can't be
/// written as planned are held back (see the module docs).
pub fn flush(vault: &Vault, db: &Path, key: &str, ctx: &Ctx<'_>) -> Result<CollectionWrite> {
    write_waiting(vault, &canonical(db), key, Expect::Any, ctx)
}

/// What a write of what's waiting expects to find, beyond the cues each edit was planned on.
#[derive(Debug, Clone, Copy)]
enum Expect<'a> {
    /// Nothing more: whatever waits is written.
    Any,
    /// The edit just made (by its id): refused as stale if its tracks changed, rather than held.
    Fresh(&'a str),
    /// Exactly these edits waiting, as a plan listed them: stale otherwise.
    These(&'a [String]),
}

/// [`flush`], with what it `expect`s.
fn write_waiting(vault: &Vault, db: &Path, key: &str, expect: Expect<'_>, ctx: &Ctx<'_>) -> Result<CollectionWrite> {
    let _lock = lock(vault, ctx)?;
    recover(vault, db, key)?;
    let all = all_staged(vault)?;
    // Edits for a collection that isn't there now stay waiting: its volume may only be unmounted.
    // They're written once it's back, or dropped with `collection drop`.
    let mut notes = Vec::new();
    let mut away: Vec<&Path> = all.iter().map(|s| s.db.as_path()).filter(|d| !d.exists()).collect();
    away.sort();
    away.dedup();
    for a in away {
        let n = all.iter().filter(|s| s.db == a).count();
        notes.push(format!("{n} cue edit(s) wait for {}, which isn't there now", a.display()));
    }
    let id = key_id(key);
    let ours = |s: &Staged| s.db == db && s.key == id;
    let other_key = all.iter().filter(|s| s.db == db && s.key != id).count();
    if other_key > 0 {
        notes.push(format!("{other_key} cue edit(s) made with another key wait to be written with it"));
    }
    let waiting = |all: &[Staged]| all.iter().filter(|s| s.db == db).count();
    let open = |s: &Staged| ours(s) && s.edit.tracks.iter().any(|t| t.held.is_none());
    if let Expect::These(ids) = expect
        && !all.iter().filter(|s| ours(s)).map(|s| &s.id).eq(ids)
    {
        return Err(Error::stale("rekordbox's collection", "the edits waiting for it changed"));
    }
    let left = |all: &[Staged], why: Option<String>| CollectionWrite {
        waiting: waiting(all),
        why,
        held: held_lines(all, db),
        warnings: notes.clone(),
        ..Default::default()
    };
    if !all.iter().any(open) {
        return Ok(left(&all, None));
    }
    ctx.check()?;
    let target = target(vault, db, key);
    if let Some(why) = wait_for(&target) {
        return Ok(left(&all, Some(why.to_string())));
    }
    let mut mine: Vec<Staged> = all.iter().filter(|s| ours(s)).cloned().collect();
    hold_back_now(db, key, &mut mine)?;
    if let Expect::Fresh(f) = expect
        && let Some(why) = mine.iter().filter(|s| s.id == f).flat_map(|s| &s.edit.tracks).find_map(|t| t.held.as_ref())
    {
        return Err(Error::stale("rekordbox's collection", &format!("changed ({why})")));
    }
    #[cfg(test)]
    if let Some(meanwhile) = MEANWHILE.take() {
        meanwhile(db);
    }
    let writable = mine.iter().any(|s| s.edit.tracks.iter().any(|t| t.held.is_none()));
    let result = writable.then(|| {
        mw::write(&target, |e| {
            // Per edit, the tracks written.
            let mut made: Vec<Vec<Pair>> = Vec::new();
            let mut failed: FxHashSet<String> = FxHashSet::default();
            for s in &mut mine {
                let mut done = Vec::new();
                for t in s.edit.tracks.iter_mut().filter(|t| t.held.is_none()) {
                    // An edit stacked on one that just failed would land on other cues than planned.
                    if failed.contains(&t.id) {
                        t.held = Some("an edit of it made before couldn't be written".into());
                        continue;
                    }
                    match write_track(e, t)? {
                        Ok(pair) => done.push(pair),
                        Err(why) => {
                            failed.insert(t.id.clone());
                            t.held = Some(why);
                        }
                    }
                }
                made.push(done);
            }
            let mut writing = Writing::new(e, db, Vec::new());
            for (s, done) in mine.iter().zip(made) {
                if done.is_empty() {
                    continue;
                }
                writing.done.push((s.id.clone(), done.iter().map(|(b, _)| b.track_id.clone()).collect()));
                let (before, after) = done.into_iter().unzip();
                writing.written.push(Written::new(&s.id, db, s.edit.describe(), before, after));
            }
            intend(vault, &writing)?;
            #[cfg(test)]
            if CUT.get() == Some(Cut::BeforeSwap) {
                return Err(loclib_rekordbox_db::Error::Invalid("cut short".into()));
            }
            Ok(writing)
        })
    });
    let w = match result {
        None => None,
        Some(Ok(w)) => Some(w),
        Some(Err(loclib_rekordbox_db::Error::Refused(r))) if r.waits() => {
            forget_intent(vault, db)?;
            return Ok(left(&all, Some(r.to_string())));
        }
        Some(Err(e)) => {
            #[cfg(test)]
            if CUT.get().is_some() {
                return Err(e.into());
            }
            // Cut short somewhere between the swap and here: finished, or dropped, by what master.db holds.
            recover(vault, db, key)?;
            return Err(e.into());
        }
    };
    #[cfg(test)]
    if CUT.get() == Some(Cut::AfterSwap) {
        return Err(Error::invalid("cut short"));
    }
    let (mut edits, mut tracks, mut backup, mut count) = (0, 0, None, None);
    if let Some(w) = w {
        edits = w.value.written.len();
        tracks = w.value.done.iter().map(|(_, t)| t.len()).sum();
        backup = w.backup.clone();
        count = w.backup.is_some().then_some(w.count);
        finish(vault, w.value, w.backup.unwrap_or_default(), w.count)?;
    }
    // Each held track kept, with why.
    let mut all = all_staged(vault)?;
    for s in all.iter_mut().filter(|s| s.db == db) {
        let Some(m) = mine.iter().find(|m| m.id == s.id) else { continue };
        for t in &mut s.edit.tracks {
            t.held = m.edit.tracks.iter().find(|h| h.id == t.id).and_then(|h| h.held.clone());
        }
    }
    save(&staged_path(vault), &all)?;
    Ok(CollectionWrite { written: edits, tracks, count, backup, ..left(&all, None) })
}

/// What's left to do once a write has swapped `master.db` (see [`intend`]).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Writing {
    #[serde(with = "loclib_model::timestamp::Timestamp")]
    at: DateTime<Utc>,
    db: PathBuf,
    /// The writes to remember, their backup and count given once known.
    written: Vec<Written>,
    /// Each staged edit it writes, by id, and the tracks of it written.
    done: Vec<(String, Vec<String>)>,
    /// `localUpdateCount` as the write found it, and the time it stamps with ([`Edit::counted_from`]).
    counted_from: i64,
    stamped: String,
}

impl Writing {
    /// What's left to do once the write `e` of `db` has swapped, remembering `written`.
    fn new(e: &Edit<'_>, db: &Path, written: Vec<Written>) -> Writing {
        Writing {
            at: loclib_model::timestamp::now(),
            db: db.to_path_buf(),
            written,
            done: Vec::new(),
            counted_from: e.counted_from(),
            stamped: e.now().to_string(),
        }
    }
}

impl Written {
    fn new(id: &str, db: &Path, what: String, before: Vec<CuesBefore>, after: Vec<CuesBefore>) -> Written {
        Written {
            id: id.to_string(),
            at: loclib_model::timestamp::now(),
            db: db.to_path_buf(),
            what,
            backup: PathBuf::new(),
            count: (0, 0),
            before,
            after,
            values_before: Vec::new(),
            values_after: Vec::new(),
            analysis_before: Vec::new(),
            analysis_after: Vec::new(),
            undoes: None,
            undone: false,
            repair: false,
        }
    }
}

/// Where a write of the collection at `db` keeps what's left to do: beside its backups.
fn writing_path(vault: &Vault, db: &Path) -> PathBuf {
    backups_of(vault, db).with_extension("writing.json")
}

/// Keep `writing` before the swap: a write cut short after it (killed, a power cut) is finished by
/// the next one ([`recover`]), so what it replaced is never lost and nothing is written twice.
fn intend(vault: &Vault, writing: &Writing) -> DbResult<()> {
    save(&writing_path(vault, &writing.db), writing).map_err(|e| loclib_rekordbox_db::Error::Invalid(e.to_string()))
}

fn forget_intent(vault: &Vault, db: &Path) -> Result<()> {
    let path = writing_path(vault, db);
    match std::fs::remove_file(&path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(Error::Io { path, source: e }),
        _ => Ok(()),
    }
}

/// The vault's files once `writing` swapped `master.db` (over `backup`): its writes remembered,
/// what they undid marked so, the tracks written no longer waiting. Each step is skipped when done,
/// so it can be run again.
fn finish(vault: &Vault, writing: Writing, backup: PathBuf, count: (i64, i64)) -> Result<()> {
    let mut earlier = all_written(vault)?;
    for mut w in writing.written {
        if earlier.iter().any(|e| e.id == w.id) {
            continue;
        }
        if let Some(u) = &w.undoes
            && let Some(old) = earlier.iter_mut().find(|e| &e.id == u)
        {
            old.undone = true;
        }
        w.backup = backup.clone();
        w.count = count;
        earlier.push(w);
    }
    remember(vault, earlier)?;
    let mut all = all_staged(vault)?;
    for s in &mut all {
        if let Some((_, ids)) = writing.done.iter().find(|(id, _)| *id == s.id) {
            s.edit.tracks.retain(|t| !ids.contains(&t.id));
        }
    }
    all.retain(|s| !s.edit.tracks.is_empty());
    save(&staged_path(vault), &all)?;
    forget_intent(vault, &writing.db)?;
    prune_backups(vault, &writing.db)?;
    Ok(())
}

/// Finish a write of `db` that was cut short, if one was. It swapped when `master.db`'s
/// `localUpdateCount` has risen past where the write found it and carries the write's time, or
/// when `master.db` holds what the write wrote; then the vault's files are brought up to it (over
/// the latest backup). Otherwise it never swapped, and nothing's left of it. The count catches a
/// write whose rows read as they did before (a key the track already had). The rows catch one that
/// rekordbox has counted past since.
fn recover(vault: &Vault, db: &Path, key: &str) -> Result<()> {
    let Some(writing) = fsutil::read_json_opt::<Writing>(&writing_path(vault, db))? else { return Ok(()) };
    let counted =
        mw::counted_at(db, key)?.is_some_and(|(count, at)| count > writing.counted_from && at == writing.stamped);
    // Each track's cues before the write's first edit of it, and after its last: its rows, and its
    // list, which is all a repair changes.
    let mut tracks: Vec<(&str, &CuesBefore, &CuesBefore)> = Vec::new();
    for w in &writing.written {
        for (b, a) in w.before.iter().zip(&w.after) {
            match tracks.iter_mut().find(|(id, ..)| *id == b.track_id) {
                Some(t) => t.2 = a,
                None => tracks.push((&b.track_id, b, a)),
            }
        }
    }
    let ids: Vec<&str> = tracks.iter().map(|(id, ..)| *id).collect();
    let now: FxHashMap<String, CuesBefore> = match ids.is_empty() {
        true => FxHashMap::default(),
        false => mw::cue_rows_at(db, key, &ids)?.into_iter().map(|c| (c.track_id.clone(), c)).collect(),
    };
    let same = |a: &CuesBefore, b: &CuesBefore| same_rows(&a.rows, &b.rows) && a.content_cue == b.content_cue;
    let swapped =
        tracks.iter().any(|(id, before, after)| !same(before, after) && now.get(*id).is_some_and(|n| same(n, after)))
            || values::swapped(db, key, &writing.written)?
            || analysis::swapped(db, key, &writing.written)?;
    if !counted && !swapped {
        return forget_intent(vault, db);
    }
    let backups = backups_of(vault, db);
    let latest = std::fs::read_dir(&backups)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.starts_with("master.") && n.ends_with(".db"))
        .max();
    finish(vault, writing, latest.map(|n| backups.join(n)).unwrap_or_default(), (0, 0))
}

/// Where a test cuts a write short, as a kill would.
#[cfg(test)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Cut {
    BeforeSwap,
    AfterSwap,
}

#[cfg(test)]
thread_local! {
    pub(crate) static CUT: std::cell::Cell<Option<Cut>> = const { std::cell::Cell::new(None) };
}

#[cfg(test)]
thread_local! {
    /// What a test has rekordbox do to `master.db` between the look at its rows and the write.
    pub(crate) static MEANWHILE: std::cell::Cell<Option<fn(&Path)>> = const { std::cell::Cell::new(None) };
}

fn remember(vault: &Vault, mut written: Vec<Written>) -> Result<()> {
    let extra = written.len().saturating_sub(WRITTEN_KEPT);
    written.drain(..extra);
    save(&written_path(vault), &written)
}

/// How long the backup of a repair, which nothing else puts back, is kept beyond the latest
/// [`BACKUPS_KEPT`].
const REPAIR_BACKUP_DAYS: i64 = 30;

/// Keeps the latest [`BACKUPS_KEPT`] backups of the collection at `db` (their names sort by time),
/// and the backup of its latest repair not undone for [`REPAIR_BACKUP_DAYS`]. A backup's
/// `.share` folder (its analysis files) goes with it.
fn prune_backups(vault: &Vault, db: &Path) -> Result<()> {
    let dir = backups_of(vault, db);
    let Ok(entries) = std::fs::read_dir(&dir) else { return Ok(()) };
    let mut names: Vec<String> = entries
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.starts_with("master.") && n.ends_with(".db"))
        .collect();
    names.sort();
    let since = loclib_model::timestamp::now() - chrono::Duration::days(REPAIR_BACKUP_DAYS);
    let pinned =
        written(vault, db)?.into_iter().rev().find(|w| w.repair && !w.undone && w.at > since).map(|w| w.backup);
    let extra = names.len().saturating_sub(BACKUPS_KEPT);
    for n in &names[..extra] {
        let path = dir.join(n);
        if pinned.as_ref() == Some(&path) {
            continue;
        }
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_dir_all(dir.join(format!("{n}.share")));
    }
    Ok(())
}

/// Stage `edit` and write what's waiting: the edit (and any waiting before it) is written now,
/// or waits for rekordbox and its agent to quit. Refused otherwise (Cloud Library Sync, a damaged
/// file), the edit is dropped; a track of it rekordbox changed since it was planned is held back,
/// still waiting, and said in `held`.
pub(crate) fn make_now(
    vault: &Vault,
    db: &Path,
    key: &str,
    edit: CollectionCueEdit,
    ctx: &Ctx<'_>,
) -> Result<CollectionWrite> {
    let db = &canonical(db);
    // An edit that would wait for rekordbox to quit is refused now if Cloud Library Sync is on:
    // the write would be refused then anyway, and the deck would show it as made meanwhile.
    let t = target(vault, db, key);
    if wait_for(&t).is_some()
        && let Some(why) = mw::sync_on_at(db, key, t.agent_log.as_deref())?
    {
        return Err(loclib_rekordbox_db::Error::Refused(Refusal::CloudSync(why)).into());
    }
    let id = stage(vault, db, key, edit, ctx)?;
    match write_waiting(vault, db, key, Expect::Fresh(&id), ctx) {
        Ok(w) => Ok(w),
        Err(e) => {
            drop_staged(vault, db, &id, ctx)?;
            Err(e)
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Undo
// ---------------------------------------------------------------------------------------------

/// Taking back the latest edit of the collection: a waiting one is dropped, a written one put
/// back as a new write.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct CollectionUndoPlan {
    pub db: PathBuf,
    /// What's taken back.
    pub what: String,
    /// It's waiting, not written: it's only dropped.
    pub waiting: bool,
    /// The staged edit or write it takes back.
    pub id: String,
    #[serde(skip)]
    key: String,
}

/// What undoing came to.
#[derive(Debug, Clone, Default, Serialize, JsonSchema)]
pub struct CollectionUndoReport {
    /// A waiting edit was dropped.
    pub dropped: bool,
    pub write: CollectionWrite,
}

/// Plan taking back the latest edit of the collection at `db` made from here (see the module
/// docs); a no-op when there's none.
pub fn undo_plan(vault: &Vault, db: &Path, key: &str) -> Result<Planned<CollectionUndoPlan>> {
    let db = &canonical(db);
    let last_staged = staged(vault, db)?.pop();
    let target = match &last_staged {
        Some(s) => Some((s.id.clone(), s.edit.describe(), true)),
        None => written(vault, db)?
            .into_iter()
            .rev()
            .find(|w| !w.undone && w.undoes.is_none())
            .map(|w| (w.id, w.what, false)),
    };
    let noop = target.is_none();
    let (id, what, waiting) = target.unwrap_or_default();
    let summary = match (noop, waiting) {
        (true, _) => "nothing to undo in rekordbox's collection".to_string(),
        (false, true) => format!("drop {what} (waiting, not written yet)"),
        (false, false) => format!("put back what {what} replaced, as a new change"),
    };
    let plan = CollectionUndoPlan { db: db.to_path_buf(), what, waiting, id, key: key.to_string() };
    Ok(Planned::new("collection.undo", plan, ()).line(summary).noop(noop).touches(Touched::path(
        db,
        !waiting,
        Vec::new(),
    )))
}

impl Operation for CollectionUndoPlan {
    type Request = ();
    type Report = CollectionUndoReport;

    fn apply(planned: &Planned<Self>, vault: Option<&Vault>, ctx: &Ctx<'_>) -> Result<CollectionUndoReport> {
        let p = &planned.plan;
        let vault = vault_for(vault)?;
        if p.id.is_empty() {
            return Ok(CollectionUndoReport::default());
        }
        if p.waiting {
            if drop_staged(&vault, &p.db, &p.id, ctx)?.is_none() {
                return Err(Error::stale("rekordbox's collection", "the edit was written meanwhile"));
            }
            let waiting = staged(&vault, &p.db)?.len();
            let write = CollectionWrite { waiting, ..Default::default() };
            return Ok(CollectionUndoReport { dropped: true, write });
        }
        Ok(CollectionUndoReport { dropped: false, write: undo_written(&vault, &p.db, &p.key, &p.id, ctx)? })
    }
}

/// Put back what the write `id` replaced, as a new write, on each of its tracks whose rows are
/// still as it left them (every column); written now or refused, never kept waiting.
fn undo_written(vault: &Vault, db: &Path, key: &str, id: &str, ctx: &Ctx<'_>) -> Result<CollectionWrite> {
    let _lock = lock(vault, ctx)?;
    recover(vault, db, key)?;
    let Some(w) = all_written(vault)?.into_iter().find(|w| w.id == id && w.db == db && !w.undone) else {
        return Err(Error::stale("rekordbox's collection", "the edit was undone meanwhile"));
    };
    ctx.check()?;
    let target = target(vault, db, key);
    if let Some(why) = wait_for(&target) {
        return Err(loclib_rekordbox_db::Error::Refused(why).into());
    }
    if !w.values_before.is_empty() {
        return values::undo(vault, db, key, &target, &w, ctx);
    }
    if !w.analysis_before.is_empty() {
        return analysis::undo(vault, db, key, &target, &w, ctx);
    }
    let ids: Vec<&str> = w.before.iter().map(|b| b.track_id.as_str()).collect();
    let now: FxHashMap<String, CuesBefore> =
        mw::cue_rows_at(db, key, &ids)?.into_iter().map(|c| (c.track_id.clone(), c)).collect();
    let mut warnings = Vec::new();
    let mut back = Vec::new();
    for b in &w.before {
        // A repair changed only the list, so the list counts too.
        let left = w.after.iter().find(|a| a.track_id == b.track_id);
        let same = |n: &CuesBefore| {
            let rows = left.map_or(&[][..], |a| a.rows.as_slice());
            same_rows(rows, &n.rows) && (!w.repair || left.is_some_and(|a| a.content_cue == n.content_cue))
        };
        match now.get(&b.track_id).is_some_and(same) {
            true => back.push(b),
            false => warnings.push(format!(
                "undo: {}: track {}'s cues changed since the edit was written (in rekordbox, or by another edit \
                 from here), so they're left as they are",
                w.what, b.track_id
            )),
        }
    }
    if back.is_empty() {
        return Ok(CollectionWrite { warnings, ..Default::default() });
    }
    let made = mw::write(&target, |e| {
        let mut out: Vec<Pair> = Vec::new();
        for b in &back {
            let before = match w.repair {
                true => e.restore_cue_list(b)?,
                false => e.restore_cues(b)?,
            };
            out.push((before, e.cues_before(&b.track_id)?));
        }
        let (before, after) = out.into_iter().unzip();
        let mut undo = Written::new(&uuid::Uuid::new_v4().to_string(), db, format!("undo: {}", w.what), before, after);
        undo.undoes = Some(id.to_string());
        let writing = Writing::new(e, db, vec![undo]);
        intend(vault, &writing)?;
        Ok(writing)
    });
    let made = match made {
        Ok(m) => m,
        Err(e) => {
            recover(vault, db, key)?;
            return Err(e.into());
        }
    };
    let tracks = made.value.written[0].after.len();
    finish(vault, made.value, made.backup.clone().unwrap_or_default(), made.count)?;
    Ok(CollectionWrite {
        written: 1,
        tracks,
        waiting: all_staged(vault)?.iter().filter(|s| s.db == db).count(),
        count: made.backup.is_some().then_some(made.count),
        backup: made.backup,
        warnings,
        ..Default::default()
    })
}

// ---------------------------------------------------------------------------------------------
// Repair
// ---------------------------------------------------------------------------------------------

/// Making the tracks' `contentCue` lists the ones their `djmdCue` rows make (see
/// [`Edit::repair_cue_lists`]). Lists rekordbox left stale are normal and harmless: rekordbox
/// shows the rows. So it's only ever asked for, and can be undone.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct CollectionRepairPlan {
    pub db: PathBuf,
    /// The tracks whose lists are rewritten, each with what changes in its list.
    pub tracks: Vec<RepairTrack>,
    /// Tracks with cues and no list get one too.
    pub create_missing: bool,
    /// Each track's rows and list as planned: a track changed since makes the plan stale.
    #[serde(skip)]
    read: Vec<CuesBefore>,
    #[serde(skip)]
    key: String,
}

/// A track a repair rewrites the list of.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct RepairTrack {
    /// Its `djmdContent.ID`.
    pub id: String,
    /// `Artist - Title`.
    pub name: String,
    /// What changes in its list, cue by cue.
    pub changes: Vec<String>,
}

/// Plan the repair of the collection at `db`.
pub fn repair_plan(db: &Path, key: &str, create_missing: bool) -> Result<Planned<CollectionRepairPlan>> {
    let db = &canonical(db);
    let ids = mw::cue_list_mismatches(db, key, create_missing)?;
    let mut tracks = Vec::new();
    let mut read = Vec::new();
    if !ids.is_empty() {
        let c = masterdb::open(db, key)?;
        let by_content: FxHashMap<&str, u32> = c.content_ids.iter().map(|(n, id)| (id.as_str(), *n)).collect();
        read = mw::cue_rows_at(db, key, &ids.iter().map(String::as_str).collect::<Vec<_>>())?;
        for b in &read {
            let name = by_content.get(b.track_id.as_str()).and_then(|n| c.library.track(*n)).map(|t| t.display_name());
            let changes = list_changes(&b.rows, b.content_cue.as_ref());
            tracks.push(RepairTrack { id: b.track_id.clone(), name: name.unwrap_or_default(), changes });
        }
    }
    let noop = tracks.is_empty();
    let line = format!(
        "rewrite the cue lists (contentCue) of {} track(s) from their cue rows (rekordbox shows the rows, so \
         lists it left stale are harmless; `collection undo` puts these back)",
        tracks.len()
    );
    let plan = CollectionRepairPlan { db: db.to_path_buf(), tracks, create_missing, read, key: key.to_string() };
    Ok(Planned::new("collection.repair", plan, ()).line(line).noop(noop).touches(Touched::path(db, true, Vec::new())))
}

impl Operation for CollectionRepairPlan {
    type Request = ();
    type Report = CollectionWrite;

    /// Written now or not at all: refused while rekordbox or its agent runs, and stale when a
    /// listed track's rows or list changed since the plan.
    fn apply(planned: &Planned<Self>, vault: Option<&Vault>, ctx: &Ctx<'_>) -> Result<CollectionWrite> {
        let p = &planned.plan;
        let (db, key) = (p.db.as_path(), p.key.as_str());
        let vault = vault_for(vault)?;
        let _lock = lock(&vault, ctx)?;
        recover(&vault, db, key)?;
        let target = target(&vault, db, key);
        if let Some(why) = wait_for(&target) {
            return Err(loclib_rekordbox_db::Error::Refused(why).into());
        }
        let ids: Vec<&str> = p.read.iter().map(|b| b.track_id.as_str()).collect();
        if mw::cue_rows_at(db, key, &ids)? != p.read {
            return Err(Error::stale("rekordbox's collection", "changed"));
        }
        let made = mw::write(&target, |e| {
            let before = e.repair_cue_lists_of(&ids)?;
            let after = ids.iter().map(|id| e.cues_before(id)).collect::<DbResult<Vec<_>>>()?;
            let what = format!("repair the cue lists of {} track(s)", ids.len());
            let mut repair = Written::new(&uuid::Uuid::new_v4().to_string(), db, what, before, after);
            repair.repair = true;
            let writing = Writing::new(e, db, vec![repair]);
            intend(&vault, &writing)?;
            Ok(writing)
        });
        let made = match made {
            Ok(m) => m,
            Err(e) => {
                recover(&vault, db, key)?;
                return Err(e.into());
            }
        };
        #[cfg(test)]
        if CUT.get() == Some(Cut::AfterSwap) {
            return Err(Error::invalid("cut short"));
        }
        finish(&vault, made.value, made.backup.clone().unwrap_or_default(), made.count)?;
        Ok(CollectionWrite {
            written: 1,
            tracks: ids.len(),
            count: made.backup.is_some().then_some(made.count),
            backup: made.backup,
            ..Default::default()
        })
    }
}

// ---------------------------------------------------------------------------------------------
// Writing what waits
// ---------------------------------------------------------------------------------------------

/// Plan writing what's waiting for the collection at `db` now: every edit it writes, and each
/// track it would hold back as `master.db` is now.
pub fn apply_staged_plan(vault: &Vault, db: &Path, key: &str) -> Result<Planned<CollectionFlushPlan>> {
    let db = canonical(db);
    let id = key_id(key);
    let mut mine: Vec<Staged> = staged(vault, &db)?.into_iter().filter(|s| s.key == id).collect();
    hold_back_now(&db, key, &mut mine)?;
    let edits: Vec<String> = mine.iter().map(|s| s.edit.describe()).collect();
    let held = held_lines(&mine, &db);
    let noop = mine.iter().all(|s| s.edit.tracks.iter().all(|t| t.held.is_some()));
    let mut summary: Vec<String> =
        mine.iter().map(|s| format!("{} (made {})", s.edit.describe(), s.at.format("%Y-%m-%d %H:%M"))).collect();
    summary.extend(held.iter().map(|h| format!("not written: {h}")));
    let ids = mine.into_iter().map(|s| s.id).collect();
    let plan = CollectionFlushPlan { db: db.clone(), edits, held, ids, key: key.to_string() };
    Ok(Planned::new("collection.apply", plan, ()).summary(summary).noop(noop).touches(Touched::path(
        &db,
        true,
        Vec::new(),
    )))
}

/// Writing the edits waiting for the collection.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct CollectionFlushPlan {
    pub db: PathBuf,
    /// The edits waiting, oldest first.
    pub edits: Vec<String>,
    /// Each track it holds back, and why (see [`CollectionWrite::held`]).
    pub held: Vec<String>,
    /// The edits' ids: another made or dropped since makes the plan stale.
    #[serde(skip)]
    ids: Vec<String>,
    #[serde(skip)]
    key: String,
}

impl Operation for CollectionFlushPlan {
    type Request = ();
    type Report = CollectionWrite;

    fn apply(planned: &Planned<Self>, vault: Option<&Vault>, ctx: &Ctx<'_>) -> Result<CollectionWrite> {
        let p = &planned.plan;
        write_waiting(&vault_for(vault)?, &p.db, &p.key, Expect::These(&p.ids), ctx)
    }
}

mod analysis;
mod cover;
mod restore;
pub(crate) use restore::restore_command;
pub use restore::{CollectionRestorePlan, CollectionRestoreReport, restore_plan};
mod values;
pub use analysis::{AnalysisPlan, AnalysisTrack, analysis_plan};
pub use cover::save_cover;
pub use values::{ValuesPlan, ValuesTrack, values_plan};

#[cfg(test)]
mod tests;
