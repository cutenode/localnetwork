//! Undo copies kept on the drive itself, taken before locallibrary changes it in place (edits, My
//! Tags, cues, merge, clean, convert, artwork, settings, the player name, the contact file,
//! orphan removal, packs, putting an undo copy back, and a sync or push that copies a library of
//! another export over the drive's, see [`crate::sync`]). They contain the database files plus every
//! existing file the change overwrites or deletes (artwork images, analysis files, settings
//! files, removed tracks' files), so restoring one undoes the change (`locallibrary undo`): files
//! that were added stay on the drive but are no longer referenced, save those it wrote in place
//! of files the drive didn't have (an image's medium copy), which go ([`UndoCopyInfo::added`]). The
//! exception is the files of tracks rekordbox's next export puts back, as `clean` removes: a
//! undo copy leaves them out, or every refresh would keep another copy of the demo samples, and
//! putting it back brings those tracks back without them ([`UndoCopyInfo::without_undo_copy`]). An undo copy
//! also carries the drive's journal of edits (see [`crate::edit::journal`]), the player name
//! and color it remembers and the export it's a drive of (`Carried`), and restoring one puts
//! those back as they were:
//! `edits replay` then makes again exactly the edits the restored library had, also after an undo
//! is redone. Restoring an undo copy an earlier version took, which carries neither, takes the edits
//! it undoes off the journal instead.
//!
//! Once its change is made, an undo copy notes what the change left in each file putting it back
//! would replace or remove ([`UndoCopyInfo::after`]), and what it wrote under names older undo copies
//! hold ([`UndoCopyInfo::wrote`]); a replay notes it after each of its steps.
//! Putting it back is refused, unless forced, while the drive holds something else there (a
//! rekordbox export, a sync or push, history lists players recorded): that would be lost with
//! the change ([`choose`]). Putting an undo copy back takes an undo copy of what it replaces first, so an
//! undo can itself be put back (a redo), and `undo` again steps back to the change before. Going
//! back to before a chosen change takes the later ones back too, each file from the undo copy nearest
//! that change (`back`).
//!
//! Undo copies are numbered in the order they're made on the drive (computers' clocks differ), and
//! the newest [`KEEP`] of each kind are kept. Kinds split two ways: undo copies that hold removed
//! tracks' audio are counted apart from those that don't, so a run of small edits never prunes
//! the only copy of a deleted track, and the ones undos take apart from the others.

use indexmap::IndexMap;
use std::collections::BTreeSet;

use rustc_hash::{FxHashMap, FxHashSet};
use std::path::{Path, PathBuf};

use chrono::{DateTime, Utc};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::commit::{self, Changes, Content, NewFile, Options};
use crate::device::{Device, LineageOp};
use crate::edit::journal::{self, JournalEntry};
use crate::error::IoContext;
use crate::error::{Action, Reason};
use crate::fsutil;
use crate::hash::{self, Hash};
use crate::local_time;
use crate::paths::{self, FileClass};
use crate::player::DbIdentity;
use crate::progress::{Ctx, Phase};
use crate::{Error, Result};

/// Undo copies kept of each kind: holding audio or not, taken by an undo or not.
pub const KEEP: usize = 10;

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct UndoCopyInfo {
    pub id: String,
    #[serde(with = "loclib_model::timestamp::Timestamp")]
    pub created: DateTime<Utc>,
    pub reason: String,
    pub files: Vec<String>,
    /// Its place among the drive's undo copies, counting up (0: made by a version that didn't number
    /// them).
    #[serde(default)]
    pub seq: u64,
    /// How many of `files` are audio (removed tracks' files, which may be their only copy).
    #[serde(default)]
    pub audio: usize,
    /// When an undo took it: the undo copy that undo put back. Putting this one back redoes what the
    /// undo took back; `undo` passes it by.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub undoes: Option<String>,
    /// Each of `files` as the undo copy holds it, by content.
    #[serde(default, skip_serializing_if = "IndexMap::is_empty")]
    pub hashes: IndexMap<String, Hash>,
    /// What its change left in each file putting it back replaces or removes, by content (`null`:
    /// absent). Missing when the change didn't finish, or an earlier version made the undo copy.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after: Option<IndexMap<String, Option<Hash>>>,
    /// Files its change was to write in place that weren't there when it was taken (an image's
    /// medium copy rekordbox didn't leave, audio going back to before its removal puts back):
    /// putting it back removes them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub added: Vec<String>,
    /// Other files its change wrote that weren't there, under names older undo copies hold (an image
    /// where a removed track's was), by content. Putting it back leaves them; they say that what's
    /// there is locallibrary's own.
    #[serde(default, skip_serializing_if = "IndexMap::is_empty")]
    pub wrote: IndexMap<String, Hash>,
    /// Files its change deleted that it doesn't hold, as rekordbox's next export puts them back
    /// (see [`crate::edit::Edit::DeleteWithoutUndoCopy`]): putting it back leaves their tracks without
    /// them until then.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub without_undo_copy: Vec<String>,
}

fn undo_copies_dir(device: &Device) -> PathBuf {
    device.state_dir().join("undo-copies")
}

/// Where an undo copy's files are, laid out like the drive (open it with [`Device::open`] to read it).
pub fn dir(device: &Device, id: &str) -> PathBuf {
    undo_copies_dir(device).join(id)
}

fn audio_files(files: &[String]) -> usize {
    files.iter().filter(|k| paths::classify(k) == Some(FileClass::Audio)).count()
}

fn write_info(dir: &Path, info: &UndoCopyInfo) -> Result<()> {
    fsutil::write_json_atomic(&dir.join("undo-copy.json"), info)
}

/// What an undo copy carries besides the drive's files, in `carried.json` beside `undo-copy.json`: the
/// player name and color the drive remembered (see [`crate::player`]), and the export it was a drive
/// of. The drive's journal, with the files its edits staged, is copied below the undo copy's own
/// state folder, as on a drive. An undo copy without it was taken by an earlier version.
#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Carried {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    player: Option<DbIdentity>,
    /// The export the drive was a drive of (`Some(None)`: of none). `None` when an earlier version
    /// took the undo copy without saying, as putting it back then leaves the drive's export as is.
    #[serde(default, deserialize_with = "said", skip_serializing_if = "Option::is_none")]
    export: Option<Option<Uuid>>,
}

/// A field that's there, `null` included, as `Some`: a missing one is `None` by its default.
fn said<'de, D: serde::Deserializer<'de>>(d: D) -> std::result::Result<Option<Option<Uuid>>, D::Error> {
    Option::<Uuid>::deserialize(d).map(Some)
}

const CARRIED: &str = "carried.json";

/// Copy into the undo copy at `dir` what it carries (see [`Carried`]). A journal this build can't
/// read isn't carried: restoring refuses that drive anyway, as it can't change its journal.
fn carry(device: &Device, dir: &Path) -> Result<()> {
    if journal::list(device).is_err() {
        return Ok(());
    }
    std::fs::create_dir_all(dir).at(dir)?;
    journal::copy(device, &Device::open(dir)?)?;
    let state = device.state();
    let carried =
        Carried { player: state.and_then(|s| s.player.clone()), export: Some(state.and_then(|s| s.export_id)) };
    fsutil::write_json_atomic(&dir.join(CARRIED), &carried)
}

fn carried(device: &Device, info: &UndoCopyInfo) -> Result<Option<Carried>> {
    fsutil::read_json_opt(&dir(device, &info.id).join(CARRIED))
}

/// The export the drive was a drive of when `info` was taken (`Some(None)`: of none), which putting
/// it back makes it a drive of again; `None` when the undo copy doesn't say.
pub(crate) fn export_of(device: &Device, info: &UndoCopyInfo) -> Result<Option<Option<Uuid>>> {
    Ok(carried(device, info)?.and_then(|c| c.export))
}

/// The journal `info` carries (`None`: an earlier version took it, without one).
pub(crate) fn carried_journal(device: &Device, info: &UndoCopyInfo) -> Result<Option<Vec<JournalEntry>>> {
    match carried(device, info)? {
        Some(_) => Ok(Some(journal::list(&Device::open(dir(device, &info.id))?)?)),
        None => Ok(None),
    }
}

/// Put back what `info` carries, now that its files are back: the journal, the player name and
/// color as the drive had them, and the export it was a drive of. For an undo copy carrying none,
/// take the edits it undoes off the journal, and remember the name and color the drive shows now
/// (`shown`: before).
fn put_back_carried(device: &mut Device, info: &UndoCopyInfo, shown: Option<DbIdentity>) -> Result<()> {
    let Some(carried) = carried(device, info)? else {
        journal::undone(device, info)?;
        return crate::player::after_undo(device, shown);
    };
    journal::copy(&Device::open(dir(device, &info.id))?, device)?;
    let state = device.state();
    let player = state.and_then(|s| s.player.as_ref()) != carried.player.as_ref();
    let export = carried.export.filter(|e| *e != state.and_then(|s| s.export_id));
    if player || export.is_some() {
        let state = device.state_mut()?;
        state.player = carried.player;
        state.export_id = export.unwrap_or(state.export_id);
        device.save_state()?;
    }
    Ok(())
}

/// Copy the database files and `extra` (keys of files the coming change overwrites or deletes)
/// into `.locallibrary/undo-copies/<id>/`, with their modification times: a track put back must
/// not look changed to the next sync. Those of `extra` not there are noted as added (see
/// [`UndoCopyInfo::added`]). `without_undo_copy`: files the change deletes that the undo copy leaves out (see
/// [`UndoCopyInfo::without_undo_copy`]). `undoes`: the undo copy the change puts back, if it's an undo.
///
/// Every older undo copy is kept: a write that fails before it changes anything takes its undo copy
/// away again and must leave the others as they were. [`seal`] it once the change is made, and
/// [`prune`] then.
pub(crate) fn create(
    device: &Device,
    reason: &str,
    extra: &[String],
    without_undo_copy: &[String],
    undoes: Option<&str>,
) -> Result<UndoCopyInfo> {
    let seq = list(device)?.iter().map(|b| b.seq).max().unwrap_or(0) + 1;
    let created = loclib_model::timestamp::now();
    let mut id = created.format("%Y%m%dT%H%M%S%.3fZ").to_string();
    let dir = unused(&undo_copies_dir(device), &mut id);
    let mut files = Vec::new();
    let mut hashes = IndexMap::new();
    let keys = paths::DATABASE_FILES.iter().map(|k| k.to_string()).chain(extra.iter().cloned());
    for key in keys {
        let src = device.checked_path(&key)?;
        if src.is_file() && !hashes.contains_key(&key) {
            let meta = std::fs::metadata(&src).at(&src)?;
            let dst = paths::to_fs(&dir, &key);
            let h = fsutil::copy_file(&src, &dst, Some(fsutil::mtime_secs(&meta)), None, true, &Ctx::silent())?;
            hashes.insert(key.clone(), h);
            files.push(key);
        }
    }
    let mut added: Vec<String> = extra.iter().filter(|k| !hashes.contains_key(k.as_str())).cloned().collect();
    added.sort();
    added.dedup();
    carry(device, &dir)?;
    let info = UndoCopyInfo {
        id,
        created,
        reason: reason.to_string(),
        audio: audio_files(&files),
        files,
        seq,
        undoes: undoes.map(str::to_string),
        hashes,
        after: None,
        added,
        wrote: IndexMap::new(),
        without_undo_copy: without_undo_copy.to_vec(),
    };
    write_info(&dir, &info)?;
    Ok(info)
}

/// Take undo copy `id` away again, its change having failed before it changed anything: with the
/// undo copies folder when that leaves it empty.
pub(crate) fn discard(device: &Device, id: &str) -> Result<()> {
    let dir = dir(device, id);
    std::fs::remove_dir_all(&dir).at(&dir)?;
    let _ = std::fs::remove_dir(undo_copies_dir(device));
    Ok(())
}

/// Space on the drive [`create`] needs for an undo copy with `extra`, each file rounded up to the
/// drive's allocation unit, so a plan can tell a drive too full for it before it starts.
pub(crate) fn needed_bytes<'a>(device: &Device, extra: impl IntoIterator<Item = &'a str>) -> u64 {
    let cluster = fsutil::cluster_size(device.root());
    let size = |key: &str| std::fs::metadata(device.path(key)).map(|m| m.len()).unwrap_or(0);
    paths::DATABASE_FILES.into_iter().chain(extra).map(|k| size(k).div_ceil(cluster) * cluster).sum()
}

/// The drive's undo copies, newest first.
pub fn list(device: &Device) -> Result<Vec<UndoCopyInfo>> {
    let dir = undo_copies_dir(device);
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for e in std::fs::read_dir(&dir).at(&dir)? {
        let e = e.at(&dir)?;
        if let Ok(Some(mut info)) = fsutil::read_json_opt::<UndoCopyInfo>(&e.path().join("undo-copy.json")) {
            // The directory name is authoritative (it's what prune and restore operate on).
            info.id = e.file_name().to_string_lossy().into_owned();
            info.audio = audio_files(&info.files);
            out.push(info);
        }
    }
    out.sort_by_key(|b| std::cmp::Reverse((b.seq, b.created)));
    Ok(out)
}

/// Remove all but the newest [`KEEP`] undo copies of each kind, by whether they hold audio and
/// whether an undo took them (a redo). Undoing many changes then doesn't prune the ones before
/// them.
pub(crate) fn prune(device: &Device) -> Result<()> {
    let undo_copies = list(device)?;
    let kind = |b: &UndoCopyInfo| (b.audio > 0, b.undoes.is_some());
    let mut kept: FxHashMap<(bool, bool), usize> = FxHashMap::default();
    for b in &undo_copies {
        let n = kept.entry(kind(b)).or_default();
        *n += 1;
        if *n > KEEP {
            let d = undo_copies_dir(device).join(&b.id);
            std::fs::remove_dir_all(&d).at(&d)?;
        }
    }
    Ok(())
}

/// The files putting `info` back replaces or removes: its own, every database file, and those its
/// change added.
fn keys(info: &UndoCopyInfo) -> BTreeSet<String> {
    let files = info.files.iter().chain(&info.added).cloned();
    paths::DATABASE_FILES.iter().map(|k| k.to_string()).chain(files).collect()
}

/// An undo copy's copy of a file.
pub(crate) struct Kept {
    pub path: PathBuf,
    /// What it held when the undo copy was made.
    pub hash: Option<Hash>,
}

/// What an undo does to the drive.
pub(crate) struct Back {
    /// The undo copy chosen.
    pub info: UndoCopyInfo,
    /// The changes since its change, newest first, taken back too.
    pub later: Vec<UndoCopyInfo>,
    /// The files put back, by key.
    pub files: IndexMap<String, Kept>,
    /// The files on the drive that go: databases not there before, and those the changes added.
    pub removed: Vec<String>,
    /// Why some of what changed since can't be put back (forced).
    pub gone: Option<String>,
}

/// What putting undo copy `id` back does (the one [`choose`] picks without one). `whole`: going back
/// to before its change, each file as the undo copies since say it was then. Otherwise only what its
/// own change took.
///
/// A file any change since touched is put back from the undo copy nearest `id`'s, which holds it as
/// it was before any of them, or goes if that undo copy didn't have it. Refused unless `force` when
/// one of those files changed since by something else, or an undo copy in between is gone. Refused
/// anyway when a copy isn't there or isn't what it was.
pub(crate) fn back(device: &Device, id: Option<&str>, whole: bool, force: bool) -> Result<Back> {
    let info = choose(device, id, force)?;
    let undo_copies = match whole {
        true => list(device)?,
        false => vec![info.clone()],
    };
    let at = undo_copies.iter().position(|b| b.id == info.id).unwrap_or(0);
    let (since, made) = (&undo_copies[..at], &undo_copies[..=at]);
    let later = standing(since, &undo_copies[at..], &info);
    let gone = match whole {
        true => gone_since(device, since, &info)?,
        false => None,
    };
    if let Some(gone) = gone.as_ref().filter(|_| !force) {
        return Err(Error::conflict(Reason::UndoCopiesGone, format!("{gone}. Force it to put back what's kept"))
            .with("drive", device.root().display().to_string())
            .with("undo_copy", &info.id)
            .action(Action::retry(serde_json::json!({ "force": true }), "Put back what's kept")));
    }
    // Every undo copy says what its files held before its change, an undone one's too: the nearest
    // to `info` holding a file has it as it was before `info`'s.
    let mut nearest: FxHashMap<String, &UndoCopyInfo> = FxHashMap::default();
    for b in made.iter().rev() {
        for key in keys(b) {
            nearest.entry(key).or_insert(b);
        }
    }
    let walk: Vec<&UndoCopyInfo> = std::iter::once(&info).chain(later.iter().rev().copied()).collect();
    if whole && !force {
        let changed = changed_under(device, &walk, since, &nearest)?;
        if !changed.is_empty() {
            return Err(changed_since(device, &info, Some(changed)));
        }
    }
    let (mut files, mut removed, mut seen) = (IndexMap::new(), Vec::new(), FxHashSet::default());
    for b in &walk {
        for key in b.files.iter().cloned().chain(keys(b)) {
            if !seen.insert(key.clone()) {
                continue;
            }
            let from = nearest[&key];
            match from.files.contains(&key) {
                true => {
                    let kept =
                        Kept { path: paths::to_fs(&dir(device, &from.id), &key), hash: from.hashes.get(&key).copied() };
                    if whole {
                        device.checked_path(&key)?;
                        still_kept(&kept, &key, from)?;
                    }
                    files.insert(key, kept);
                }
                false if device.path(&key).is_file() => removed.push(key),
                false => {}
            }
        }
    }
    let later = later.into_iter().filter(|b| b.undoes.is_none()).cloned().collect();
    Ok(Back { info, later, files, removed, gone })
}

/// Refuses a copy that's gone, or isn't what the undo copy holds.
fn still_kept(kept: &Kept, key: &str, from: &UndoCopyInfo) -> Result<()> {
    if !kept.path.is_file() {
        return Err(Error::NotFound(format!("the copy of {key} kept in undo copy {} ({})", from.id, from.reason)));
    }
    let Some(expected) = kept.hash else { return Ok(()) };
    let actual = hash::hash_file(&kept.path, &Ctx::silent(), Phase::Verify)?;
    if actual != expected {
        let (expected, actual) = (expected.to_string(), actual.to_string());
        return Err(Error::Corrupt { path: kept.path.clone(), expected, actual });
    }
    Ok(())
}

/// Those of `since` (the undo copies made after `info`'s, newest first) whose changes are still on the
/// drive: not those an undo of one of them (or of `info`'s) took back, nor that undo. `older`:
/// `info` and the undo copies made before it.
fn standing<'a>(since: &'a [UndoCopyInfo], older: &[UndoCopyInfo], info: &UndoCopyInfo) -> Vec<&'a UndoCopyInfo> {
    // What `b` undid, by its place in `since` (its length: `info`'s change, or one before). One cut
    // off may have put nothing back, and one of an undo copy gone from in between says nothing: only
    // one that's gone goes by its id, its time by the clock that made it.
    let undid = |b: &UndoCopyInfo| {
        let id = b.undoes.as_ref().filter(|_| b.after.is_some())?;
        let before = || (older.iter().any(|o| o.id == *id) || *id <= info.id).then_some(since.len());
        since.iter().position(|s| s.id == *id).or_else(before)
    };
    // Undos whose change hasn't come up yet, with its place.
    let mut undos: Vec<(usize, &UndoCopyInfo)> = Vec::new();
    let mut out = Vec::new();
    for (i, b) in since.iter().enumerate() {
        undos.retain(|(of, _)| *of >= i);
        let undoes = undid(b);
        // Taken back by an undo of it, or of an older change that wrote all its files too. An undo
        // that one went past still says its own change is gone, unless that's older still and back.
        let undone = undos.iter().any(|(of, u)| *of == i || (took_back(u, b) && undoes.is_none_or(|at| *of < at)));
        if undone {
            continue;
        }
        if let Some(of) = undoes {
            undos.push((of, b));
        }
        // An undo of none of these is a change since.
        if undoes.is_none_or(|of| of == since.len()) {
            out.push(b);
        }
    }
    out
}

/// Whether `undo` wrote or removed every file the change of `b` did.
fn took_back(undo: &UndoCopyInfo, b: &UndoCopyInfo) -> bool {
    let wrote = keys(undo);
    keys(b).iter().all(|k| wrote.contains(k))
}

/// The files the changes of `walk` (oldest first) touched that the drive holds neither as the last
/// of them left them, nor as `nearest`, which goes back, has them, nor as a change of `since` wrote
/// them. The databases are [`choose`]'s to check.
fn changed_under(
    device: &Device,
    walk: &[&UndoCopyInfo],
    since: &[UndoCopyInfo],
    nearest: &FxHashMap<String, &UndoCopyInfo>,
) -> Result<Vec<String>> {
    let cut_off = device.state().and_then(|s| s.pending.as_ref()).and_then(|p| p.undo_copy.clone());
    let (mut now, mut changed, mut seen) = (Contents::default(), Vec::new(), FxHashSet::default());
    for b in walk.iter().rev() {
        for key in keys(b) {
            let checked = paths::DATABASE_FILES.contains(&key.as_str()) || cut_off.as_deref() == Some(b.id.as_str());
            if !seen.insert(key.clone()) || checked {
                continue;
            }
            let Some(after) = &b.after else { return Err(changed_since(device, b, None)) };
            let differs = now.differs(device, &key, after.get(&key).copied().flatten());
            if differs && !now.is_as_kept(device, &key, nearest[&key]) && !now.is_as_written(device, &key, since) {
                changed.push(key);
            }
        }
    }
    changed.sort();
    Ok(changed)
}

/// What's missing among the undo copies made after `info`'s (`since` are those there), if anything:
/// one pruned leaves a gap in their numbers, and one that can't be read is none of them.
fn gone_since(device: &Device, since: &[UndoCopyInfo], info: &UndoCopyInfo) -> Result<Option<String>> {
    let dir = undo_copies_dir(device);
    let mut unreadable = Vec::new();
    for e in std::fs::read_dir(&dir).at(&dir)? {
        let e = e.at(&dir)?;
        let name = e.file_name().to_string_lossy().into_owned();
        if name > info.id
            && e.path().is_dir()
            && fsutil::read_json_opt::<UndoCopyInfo>(&e.path().join("undo-copy.json")).is_err()
        {
            unreadable.push(name);
        }
    }
    unreadable.sort();
    let newest = since.first().map_or(info.seq, |b| b.seq);
    let numbered = since.iter().filter(|b| b.seq > info.seq).count() as u64;
    let gap = newest.saturating_sub(info.seq).saturating_sub(numbered);
    let n = gap.max(unreadable.len() as u64);
    if n == 0 {
        return Ok(None);
    }
    let named =
        if unreadable.is_empty() { String::new() } else { format!(" ({} can't be read)", unreadable.join(", ")) };
    let kept: Vec<String> = since.iter().map(|b| format!("{} ({})", b.reason, b.id)).collect();
    let kept = if kept.is_empty() { String::new() } else { format!("; those kept since: {}", kept.join(", ")) };
    Ok(Some(format!(
        "{n} undo copy(s) made since {}{named} are gone, so the files their changes touched can't be put back as they \
         were{kept}",
        info.id
    )))
}

/// Files on the drive by content, each hashed once (`None`: absent or unreadable).
#[derive(Default)]
struct Contents(FxHashMap<String, Option<Hash>>);

impl Contents {
    fn of(&mut self, device: &Device, key: &str) -> Option<Hash> {
        *self.0.entry(key.to_string()).or_insert_with(|| {
            let path = device.checked_path(key).ok().filter(|p| p.is_file())?;
            hash::hash_file(&path, &Ctx::silent(), Phase::Verify).ok()
        })
    }

    /// Whether `key` holds something other than `expected` (`None`: nothing). Where the change
    /// removed the file, being there is enough, and nothing is read: undoing a big `track rm`
    /// puts all that audio back.
    fn differs(&mut self, device: &Device, key: &str, expected: Option<Hash>) -> bool {
        match expected {
            None => device.checked_path(key).is_ok_and(|p| p.is_file()),
            Some(_) => self.of(device, key) != expected,
        }
    }

    /// Whether `key` is as `info` backed it up, so putting that back changes nothing: after a redo,
    /// a file the undo before it put back may still be there.
    fn is_as_kept(&mut self, device: &Device, key: &str, info: &UndoCopyInfo) -> bool {
        match info.files.iter().any(|f| f == key) {
            true => info.hashes.get(key).is_some_and(|h| self.of(device, key) == Some(*h)),
            false => !device.path(key).is_file(),
        }
    }

    /// Whether `key` holds what the change of one of `since` wrote there (see
    /// [`UndoCopyInfo::wrote`]), undone since or not.
    fn is_as_written(&mut self, device: &Device, key: &str, since: &[UndoCopyInfo]) -> bool {
        since.iter().filter_map(|b| b.wrote.get(key)).any(|h| self.of(device, key) == Some(*h))
    }
}

thread_local! {
    /// For tests: [`seal`] on this thread fails, as a failing disk would.
    pub(crate) static FAIL_SEAL: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// Note in undo copy `id` what its change left, now that the change is made (see
/// [`UndoCopyInfo::after`]), and of `new`, the files it wrote that weren't there, those under names
/// older undo copies hold (see [`UndoCopyInfo::wrote`]).
pub(crate) fn seal(device: &Device, id: &str, new: &[String]) -> Result<()> {
    let dir = dir(device, id);
    if FAIL_SEAL.get() {
        return Err(Error::Io { path: dir, source: std::io::Error::other("failed to seal (test)") });
    }
    let mut info: UndoCopyInfo = fsutil::read_json(&dir.join("undo-copy.json"))?;
    let mut now = Contents::default();
    let own = keys(&info);
    // An undo writes what was there before, and hashing the audio it puts back takes long.
    let older = if new.is_empty() || info.undoes.is_some() { Vec::new() } else { list(device)? };
    let held: FxHashSet<String> = older.iter().filter(|b| b.seq < info.seq).flat_map(keys).collect();
    let noted = new.iter().filter(|k| held.contains(*k) && !own.contains(*k));
    // What's noted stays: an edit's undo copy is sealed again once all its steps are made, with no
    // new files, and a later step may have written one of an earlier one's again.
    let noted: BTreeSet<String> = info.wrote.keys().chain(noted).cloned().collect();
    info.wrote = noted.into_iter().filter_map(|k| now.of(device, &k).map(|h| (k, h))).collect();
    info.after = Some(own.into_iter().map(|k| (k.clone(), now.of(device, &k))).collect());
    write_info(&dir, &info)
}

/// The files that differ from what `info`'s change left, but for those a change of `since` (the
/// undo copies made after it) wrote (empty: none), or `None` when the undo copy doesn't say what that was.
fn changed(device: &Device, info: &UndoCopyInfo, since: &[UndoCopyInfo], now: &mut Contents) -> Option<Vec<String>> {
    let mut theirs = |k: &str, h: Option<Hash>| now.differs(device, k, h) && !now.is_as_written(device, k, since);
    let after = info.after.as_ref()?;
    Some(after.iter().filter(|(k, h)| theirs(k, **h)).map(|(k, _)| k.clone()).collect())
}

/// Whether putting `info` back would leave every file as its change did: the change only added
/// files (the contact file, say), which stay.
fn takes_nothing_back(info: &UndoCopyInfo) -> bool {
    !info.hashes.is_empty()
        && info.after.as_ref().is_some_and(|after| after.iter().all(|(k, h)| *h == info.hashes.get(k).copied()))
}

/// The undo copy to put back: `id`, or the one `undo` puts back when it's `None`. That's the one
/// the drive's interrupted write made, which recovers from it, or else the newest whose change the
/// drive still holds (an undo's own undo copy is a redo, and passed by), passing by those whose
/// change only added files while an older one takes something back.
///
/// Refused unless `force` when the drive changed since that change (see the module docs): a
/// rekordbox export, a sync, or history players recorded would be lost with it. A given `id` may
/// also be one before locallibrary's later changes the drive still holds: going back to before it
/// takes those back too (see `back`).
pub fn choose(device: &Device, id: Option<&str>, force: bool) -> Result<UndoCopyInfo> {
    let undo_copies = list(device)?;
    let mut now = Contents::default();
    let cut_off = device.state().and_then(|s| s.pending.as_ref()).and_then(|p| p.undo_copy.clone());
    let mut holds = |i: usize| {
        let (b, since) = (&undo_copies[i], &undo_copies[..i]);
        cut_off.as_deref() == Some(b.id.as_str()) || changed(device, b, since, &mut now).is_some_and(|c| c.is_empty())
    };
    let refused = |i: usize| {
        let files = changed(device, &undo_copies[i], &undo_copies[..i], &mut Contents::default());
        Err(changed_since(device, &undo_copies[i], files))
    };
    if let Some(id) = id {
        let i =
            undo_copies.iter().position(|b| b.id == id).ok_or_else(|| Error::NotFound(format!("undo copy {id}")))?;
        if force || (0..=i).any(&mut holds) {
            return Ok(undo_copies[i].clone());
        }
        return refused(i);
    }
    if undo_copies.is_empty() {
        return Err(Error::NotFound(format!("anything to undo on {}: it has no undo copies", device.name())));
    }
    // An interrupted write's undo copy recovers from it, even an undo's own.
    if let Some(b) = undo_copies.iter().find(|b| cut_off.as_deref() == Some(b.id.as_str())) {
        return Ok(b.clone());
    }
    let undoable = |i: &usize| undo_copies[*i].undoes.is_none();
    let all = 0..undo_copies.len();
    let pick = match force {
        true => all.clone().find(undoable),
        false => {
            let held: Vec<usize> = all.clone().filter(undoable).filter(|i| holds(*i)).collect();
            held.iter().find(|i| !takes_nothing_back(&undo_copies[**i])).or(held.first()).copied()
        }
    };
    match pick {
        Some(i) => Ok(undo_copies[i].clone()),
        None if all.clone().any(&mut holds) => Err(Error::NotFound(format!(
            "anything more to undo on {}: the changes its undo copies were taken for are undone already",
            device.name()
        ))),
        None => refused(all.clone().find(undoable).unwrap_or(0)),
    }
}

/// Why going back to before each of `undo_copies` (the drive's, as [`list`] gives them) needs
/// forcing, in a few words: the drive changed since, as [`choose`] tells it, or undo copies made
/// since are gone (see `back`). `None`: it doesn't.
pub fn needs_force(device: &Device, undo_copies: &[UndoCopyInfo]) -> Result<Vec<Option<&'static str>>> {
    let cut_off = device.state().and_then(|s| s.pending.as_ref()).and_then(|p| p.undo_copy.clone());
    let (mut now, mut held, mut out) = (Contents::default(), false, Vec::new());
    for (i, b) in undo_copies.iter().enumerate() {
        let since = &undo_copies[..i];
        // One that holds lets every older one through too ([`choose`]).
        held = held
            || cut_off.as_deref() == Some(b.id.as_str())
            || changed(device, b, since, &mut now).is_some_and(|c| c.is_empty());
        out.push(match held {
            false => Some("the drive changed since"),
            true if gone_since(device, since, b)?.is_some() => Some("changes made since are gone"),
            true => None,
        });
    }
    Ok(out)
}

/// Refusing to put `info` back over a drive that changed since its change, in `files` (`None`:
/// its undo copy doesn't say what its change left).
fn changed_since(device: &Device, info: &UndoCopyInfo, files: Option<Vec<String>>) -> Error {
    let message = match &files {
        Some(f) => {
            let more = if f.len() > 2 { format!(" and {} more file(s)", f.len() - 2) } else { String::new() };
            // Whole exports copied onto it since take no undo copy of their own, but for one of
            // another export: name them.
            let copied = device.state().and_then(|s| {
                s.lineage.iter().rev().find(|e| {
                    e.at > info.created
                        && matches!(e.op, LineageOp::Sync | LineageOp::Push | LineageOp::Pack | LineageOp::Export)
                })
            });
            let by = match copied {
                Some(e) => {
                    format!(
                        "after a {} on {}",
                        format!("{:?}", e.op).to_lowercase(),
                        local_time(e.at, "%Y-%m-%d %H:%M")
                    )
                }
                None => "perhaps by a rekordbox export, a sync or players recording history".into(),
            };
            format!(
                "{} changed since undo copy {} ({}) was taken for its change: {}{more} changed, {by}. Putting it back \
                 would take that back too",
                device.name(),
                info.id,
                info.reason,
                f.iter().take(2).cloned().collect::<Vec<_>>().join(", ")
            )
        }
        None => format!(
            "undo copy {} ({}) doesn't say what its change left on {} (the change didn't finish, or an earlier version \
             of locallibrary took the undo copy), so whether anything changed the drive since can't be told",
            info.id,
            info.reason,
            device.name()
        ),
    };
    Error::conflict(Reason::ChangedSince, format!("{message}; force it to put it back anyway"))
        .with("drive", device.root().display().to_string())
        .with("undo_copy", &info.id)
        .with("changed", files.unwrap_or_default())
        .action(Action::retry(serde_json::json!({ "force": true }), "Put it back anyway"))
}

/// Undo the last change (see [`choose`]), or go back to before the change the undo copy `id` was made for.
///
/// Refuses (unless `force`) when the drive changed since the undo copy's change, or the undo copy's
/// database references audio that is neither on the drive nor put back, e.g. because a later sync
/// or push replaced the library.
pub fn restore(device: &mut Device, id: Option<&str>, force: bool) -> Result<UndoCopyInfo> {
    restore_with(device, id, force, &Ctx::silent())
}

/// [`restore`], reporting progress to `ctx`.
pub fn restore_with(device: &mut Device, id: Option<&str>, force: bool, ctx: &Ctx<'_>) -> Result<UndoCopyInfo> {
    put_back(device, id, id.is_some(), force, ctx).map(|(info, _)| info)
}

/// Make the change [`back`] works out: the undo copy put back, and the one taken of what it
/// replaced first, which redoes it.
pub(crate) fn put_back(
    device: &mut Device,
    id: Option<&str>,
    whole: bool,
    force: bool,
    ctx: &Ctx<'_>,
) -> Result<(UndoCopyInfo, Option<String>)> {
    let _lock = commit::lock(device, None)?;
    // The journal must be one this build can change, as the edits undone come off it.
    journal::list(device)?;
    let back = back(device, id, whole, force)?;
    let info = &back.info;
    if !force {
        let missing = missing_audio(device, &back)?;
        if !missing.is_empty() {
            return Err(Error::conflict(
                Reason::MissingAudio,
                format!(
                    "{} track(s) in undo copy {} reference audio that is no longer on the drive (e.g. {}); the library was \
                     probably replaced since. Force it to restore it anyway",
                    missing.len(),
                    info.id,
                    missing[0]
                ),
            )
            .with("missing", &missing)
            .action(Action::retry(serde_json::json!({ "force": true }), "Restore it anyway")));
        }
    }
    // The undo copy's files go back through the drive's write routine as the undo copy holds them (their
    // content checked, their modification times kept): staged, then swapped in, with OneLibrary's
    // current WAL removed first (it must never sit next to the restored database; the undo copy's
    // own WAL, if any, goes in after its database). Database files the undo copy didn't have, and
    // the files its change added, didn't exist when it was taken, and go. What they replace is kept
    // in an undo copy first.
    let mut files = Vec::new();
    for (key, kept) in &back.files {
        let meta = std::fs::metadata(&kept.path).at(&kept.path)?;
        files.push(NewFile {
            key: key.clone(),
            mtime: Some(fsutil::mtime_secs(&meta)),
            size: meta.len(),
            content: Content::Copy { path: kept.path.clone(), expected: kept.hash },
            optional: false,
        });
    }
    let deletes = back.removed.clone();
    let remove_first = vec![paths::LIBRARY_PLUS_WAL.to_string(), paths::LIBRARY_PLUS_SHM.to_string()];
    let changes = Changes { files, deletes, remove_first, ..Default::default() };
    let mut opts = Options::new(LineageOp::Restore, format!("restore undo copy {}", info.id))
        .undo_copy(format!("before putting back {}", info.id));
    opts.undoes = Some(info.id.clone());
    if whole {
        // Noted as added: a redo takes them away again, and this undo is known to have put them back.
        opts.in_place = back.files.keys().filter(|k| !device.path(k).is_file()).cloned().collect();
    }
    // Read only when the drive remembers a player name and the undo copy doesn't carry it, as
    // reading it decrypts OneLibrary.
    let remembers = device.state().is_some_and(|s| s.player.is_some()) && carried(device, info)?.is_none();
    let shown = remembers.then(|| crate::player::db_identity(device.root())).flatten();
    let redo = commit::commit(device, changes, opts, ctx)?.undo_copy;
    // A merge it takes back no longer holds the other drive's state it took in.
    device.state_mut()?.lineage.retain(|e| e.op != LineageOp::MergedIn || e.at < info.created);
    device.save_state()?;
    put_back_carried(device, info, shown)?;
    Ok((back.info, redo))
}

/// Tracks an undo copy's database lists whose audio is neither on the drive nor put back, by name:
/// those a change on this drive left out of its undo copy (`left_out`), or the others.
fn audio_gone(device: &Device, back: &Back, left_out: bool) -> Result<Vec<String>> {
    let old = Device::open(dir(device, &back.info.id))?.library()?;
    let saved: FxHashSet<String> = back.files.keys().map(|f| f.to_lowercase()).collect();
    let undo_copies = list(device)?;
    let without_undo_copy: FxHashSet<String> =
        undo_copies.iter().flat_map(|b| &b.without_undo_copy).map(|f| f.to_lowercase()).collect();
    Ok(old
        .tracks
        .iter()
        .map(|t| (t, paths::key(&t.file_path)))
        .filter(|(_, k)| !saved.contains(&k.to_lowercase()))
        .filter(|(_, k)| without_undo_copy.contains(&k.to_lowercase()) == left_out)
        .filter(|(_, k)| !device.checked_path(k).is_ok_and(|p| p.exists()))
        .map(|(t, _)| t.display_name())
        .collect())
}

/// Tracks an undo copy's database lists whose audio is gone, and no undo copy left it out on purpose
/// (restoring refuses them unless forced), by name.
pub(crate) fn missing_audio(device: &Device, back: &Back) -> Result<Vec<String>> {
    audio_gone(device, back, false)
}

/// Tracks an undo copy's database lists that come back without the audio a change left out of its
/// undo copy (see [`UndoCopyInfo::without_undo_copy`]), by name. Restoring lets them through, saying so.
pub(crate) fn audio_without_undo_copy(device: &Device, back: &Back) -> Result<Vec<String>> {
    audio_gone(device, back, true)
}

/// The folder in `dir` for the undo copy `id`, with `_` added to `id` until no folder has that
/// name: two undo copies taken in the same millisecond.
fn unused(dir: &Path, id: &mut String) -> PathBuf {
    loop {
        let d = dir.join(&*id);
        if !d.exists() {
            return d;
        }
        id.push('_');
    }
}

#[cfg(test)]
mod tests;
