//! Saving locallibrary's analysis of a track (beat grid, phrases, waveform, key, auto cues) to
//! rekordbox's collection on this computer, as [`crate::analysis_edit`] saves it to a drive.
//!
//! It goes through the collection's one write path ([`loclib_rekordbox_db::masterdb::write::write`]): only while
//! rekordbox and its agent are closed and Cloud Library Sync is off, over a fresh backup of
//! `master.db`, in one transaction, swapped in with one rename. In that write:
//!
//! * The grid, phrases and waveform go into the track's analysis files in rekordbox's `share`
//!   folder, as a drive's take them ([`crate::analysis_edit`]'s writers, the same checks and
//!   warnings): each file changed is backed up, its `contentFile` row given its new MD5 and size,
//!   and renamed in after `master.db` ([`loclib_rekordbox_db::masterdb::write::Edit::replace_analysis_file`]). A track
//!   rekordbox hasn't analysed has no files, and is refused.
//! * `djmdContent` gets the grid's tempo as `BPM` and the key as `KeyID`: one of `djmdKey`'s
//!   rows, the key in the spelling the track's key has (Camelot, a note name, `min`/`maj`), else in
//!   the one most of the collection has, and its `AnalysisUpdated` goes up.
//! * Auto cues ([`crate::cue_edit::auto`]) are placed on the new grid and phrases among the cues
//!   the collection has (`djmdCue`), and written as the cue writer writes a cue list
//!   ([`loclib_rekordbox_db::masterdb::write::Edit::set_cues`]): only the cues placed are written,
//!   and every other row stays as rekordbox stored it. rekordbox 7 keeps a collection's cues
//!   there, not in the analysis files.
//!
//! Each save answers what it replaced ([`AnalysisBefore`]), which [`undo`] puts back as a new
//! write with new stamps. Errors are the write path's: [`Error::Refused`] says why nothing was
//! written, and [`loclib_rekordbox_db::Refusal::waits`] which refusals pass once rekordbox quits;
//! a save whose analysis files couldn't all be put in place ([`Error::PartlyWritten`]) is saved all
//! the same, since `master.db` has it: [`Saved::pending`] names the files, which the next write puts
//! in.

use rusqlite::OptionalExtension;
use rusqlite::types::Value;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use std::cell::RefCell;
use std::path::PathBuf;

use loclib_rekordbox_db::masterdb::write::{
    self as masterdb_write, CueEntry, CuesBefore, Edit, FileBefore, Target, TrackBefore, Written,
};
use loclib_rekordbox_db::{Error, Refusal, Result};

use crate::analysis_edit::{self, NewAnalysis};
use crate::anlz::{self, CuePoint, DEFAULT_HOT_CUE_RGB};
use crate::cue_edit::{self, AutoCues};
use crate::harmony::Camelot;
use crate::model::Track;

/// What [`save`] writes to a track of the collection; what it leaves out stays as it is.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct CollectionAnalysis {
    /// The beat grid, phrases and waveform, as a drive's analysis edit gives them. The waveform is
    /// given as bands, in base64.
    #[serde(flatten)]
    pub analysis: NewAnalysis,
    /// The key, in any notation (`8A`, `Am`, `A minor`): saved as one of the collection's keys that
    /// spells it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    /// Cues placed on the track's grid and phrases (the new ones, when this gives them).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cues: Option<AutoCues>,
}

/// What a [`save`] replaced on a track: what [`undo`] puts back.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct AnalysisBefore {
    /// The track's `djmdContent.ID`.
    pub track_id: String,
    /// Its analysis files replaced, each with where its backup is.
    pub files: Vec<FileBefore>,
    /// Its `BPM` and `KeyID`, when they were set.
    pub track: Option<TrackBefore>,
    /// Its cues, when they were set.
    pub cues: Option<CuesBefore>,
    /// What the save left in place of `track` and `cues`: undo puts those back only while the
    /// track still holds these.
    pub left: Left,
}

/// What a [`save`] left on a track besides its files, for [`undo`] to check first: a tempo, key or
/// cue changed in rekordbox since would be thrown away.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Left {
    /// The `BPM` and `KeyID` written, when they were.
    pub track: Option<TrackBefore>,
    /// The `djmdCue` rows written, as [`CuesBefore::rows`] holds them, when they were.
    pub cue_rows: Option<Vec<Vec<(String, serde_json::Value)>>>,
}

impl AnalysisBefore {
    /// Whether the save changed nothing.
    pub fn is_empty(&self) -> bool {
        self.files.is_empty() && self.track.is_none() && self.cues.is_none()
    }
}

/// A save that was made.
#[derive(Debug, Clone)]
pub struct Saved {
    /// What it replaced.
    pub before: AnalysisBefore,
    /// What to warn of (cues left off a moved grid, an extended grid dropped...).
    pub warnings: Vec<String>,
    /// The backup of `master.db` as it was right before; the analysis files' backups are in
    /// `<backup>.share`. `None` when the save changed nothing, so nothing was written.
    pub backup: Option<PathBuf>,
    /// `localUpdateCount` before and after.
    pub count: (i64, i64),
    /// Analysis files whose new bytes are still beside them: `master.db` has the save, and the next
    /// write puts them in first ([`Error::PartlyWritten`], which `warnings` says too).
    pub pending: Vec<PathBuf>,
}

/// Writes `edit` to the track `track_id` (its `djmdContent.ID`) of the collection at `target`,
/// as the module docs say.
pub fn save(target: &Target, track_id: &str, edit: &CollectionAnalysis) -> Result<Saved> {
    let bands = edit.analysis.waveform.as_ref().map(analysis_edit::given_bands).transpose().map_err(invalid)?;
    let made = RefCell::new(None);
    let written = masterdb_write::write(target, |e| {
        let out = save_in(e, track_id, edit, bands.as_ref())?;
        made.replace(Some(out.clone()));
        Ok(out)
    });
    saved(written, made.into_inner())
}

/// [`save`]'s change to the track `track_id`, made in the write `e` (with `bands`, the edit's
/// waveform read): what it replaced, and what to warn of.
pub(crate) fn save_in(
    e: &mut Edit<'_>,
    track_id: &str,
    edit: &CollectionAnalysis,
    bands: Option<&anlz::Bands>,
) -> Result<(AnalysisBefore, Vec<String>)> {
    let t = track(e, track_id)?;
    let mut before = AnalysisBefore { track_id: track_id.to_string(), ..AnalysisBefore::default() };
    let exts = ["DAT", "EXT", "2EX"];
    let mut files = [None, None, None];
    for (file, ext) in files.iter_mut().zip(exts) {
        *file = e.read_analysis_file(track_id, ext)?;
    }
    let mut warnings = Vec::new();
    // The collection's cues are in djmdCue, not in its analysis files: a moved grid is
    // weighed against those.
    let have = cues(e, track_id)?;
    if edit.analysis.beats.is_some() || edit.analysis.phrases.is_some() || bands.is_some() {
        let (changed, warned) =
            analysis_edit::rewrite_files(&t, files.clone(), have.clone(), &edit.analysis, bands).map_err(invalid)?;
        warnings = warned;
        for (ext, bytes) in changed {
            let i = exts.iter().position(|x| *x == ext).expect("a file rewrite_files names");
            before.files.extend(e.replace_analysis_file(track_id, &ext, &bytes)?);
            files[i] = Some(bytes);
        }
    }

    let mut values: Vec<(&str, Value)> = Vec::new();
    if let Some(bpm) = edit.analysis.tempo() {
        values.push(("BPM", Value::Integer((bpm * 100.0).round() as i64)));
    }
    if let Some(name) = &edit.key {
        values.push(("KeyID", Value::Text(key_id(e, track_id, name)?)));
    }
    // Only what differs from what the track has: a value written again is a change all the same.
    values.retain(|(column, value)| stored(e, track_id, column).as_ref() != Some(value));
    if !values.is_empty() {
        before.track = Some(e.update_track(track_id, &values)?);
        before.left.track = Some(e.track_values(track_id, &values.iter().map(|(c, _)| *c).collect::<Vec<_>>())?);
    }

    if let Some(auto) = edit.cues {
        // Cues are placed on the grid, but the grid and key don't depend on them: cues that
        // can't be placed are left out with a warning, unless they're all the save is. Both
        // refuse before writing anything.
        match place_cues(e, track_id, &t, &have, &files, auto) {
            Ok((cues, said)) => {
                before.left.cue_rows = cues.is_some().then(|| e.cues_before(track_id)).transpose()?.map(|c| c.rows);
                before.cues = cues;
                warnings.extend(said);
            }
            Err(Error::Invalid(why)) if !(edit.analysis.is_empty() && edit.key.is_none()) => {
                warnings.push(format!("{}'s cues weren't placed ({why}): the rest is saved", t.display_name()));
            }
            Err(e) => return Err(e),
        }
    }
    Ok((before, warnings))
}

/// A write's answer as a [`Saved`], with `made` what its edit answered. One whose analysis files
/// are still beside theirs ([`Error::PartlyWritten`]) is in `master.db` all the same, so it's
/// saved, with what it replaced for undo, the error among its warnings and the files pending.
fn saved(
    written: Result<Written<(AnalysisBefore, Vec<String>)>>,
    made: Option<(AnalysisBefore, Vec<String>)>,
) -> Result<Saved> {
    match (written, made) {
        (Ok(w), _) => {
            let (before, warnings) = w.value;
            Ok(Saved { before, warnings, backup: w.backup, count: w.count, pending: Vec::new() })
        }
        (Err(Error::PartlyWritten { backup, share_backup, pending, count, source }), Some((before, mut warnings))) => {
            let (b, p) = (backup.clone(), pending.clone());
            warnings.push(
                crate::Error::from(Error::PartlyWritten { backup: b, share_backup, pending: p, count, source })
                    .to_string(),
            );
            Ok(Saved { before, warnings, backup: Some(backup), count, pending })
        }
        (Err(e), _) => Err(e),
    }
}

/// Puts back what a [`save`] (or an undo) replaced, as a new write with new stamps: the files from
/// their backups (which have to be kept), the track's `BPM` and `KeyID`, and its cues. Answers
/// what that replaced in turn, which undoes the undo. Refused, with nothing written, when the
/// track's tempo, key or cues aren't what the save left (rekordbox changed them since), as a file
/// analysed again since is.
pub fn undo(target: &Target, before: &AnalysisBefore) -> Result<Saved> {
    let made = RefCell::new(None);
    let written = masterdb_write::write(target, |e| {
        let now = undo_in(e, before)?;
        made.replace(Some((now.clone(), Vec::new())));
        Ok((now, Vec::new()))
    });
    saved(written, made.into_inner())
}

/// [`undo`]'s change, made in the write `e`: what it replaced in turn.
pub(crate) fn undo_in(e: &mut Edit<'_>, before: &AnalysisBefore) -> Result<AnalysisBefore> {
    let id = before.track_id.as_str();
    let track_now = before.left.track.as_ref().map(|t| e.track_values(id, &names(t))).transpose()?;
    let cues_now = before.left.cue_rows.as_ref().map(|_| e.cues_before(id)).transpose()?.map(|c| c.rows);
    if track_now != before.left.track || cues_now != before.left.cue_rows {
        return Err(Error::Refused(Refusal::Odd(format!(
            "track {id}'s tempo, key or cues aren't what the save left: rekordbox changed them since, and undo \
             would throw that away"
        ))));
    }
    let mut now = AnalysisBefore { track_id: id.to_string(), ..AnalysisBefore::default() };
    for file in &before.files {
        now.files.extend(e.restore_analysis_file(file)?);
    }
    if let Some(track) = &before.track {
        now.track = Some(e.restore_track(track)?);
        now.left.track = Some(e.track_values(id, &names(track))?);
    }
    if let Some(cues) = &before.cues {
        now.cues = Some(e.restore_cues(cues)?);
        now.left.cue_rows = Some(e.cues_before(id)?.rows);
    }
    Ok(now)
}

/// Places `auto`'s cues on `t` among the cues it `has`, on the grid and phrases of its analysis
/// `files` (as the save left them), and writes them if they changed: what that replaced, and what
/// to warn of. A memory cue it takes as the first cue though it's off the grid's first downbeat
/// is named, as a grid moved under rekordbox's own first cue leaves it there.
fn place_cues(
    e: &mut Edit<'_>,
    track_id: &str,
    t: &Track,
    has: &[CuePoint],
    files: &[Option<Vec<u8>>; 3],
    auto: AutoCues,
) -> Result<(Option<CuesBefore>, Vec<String>)> {
    let Some(dat) = files[0].as_deref() else {
        return Err(invalid(crate::Error::invalid(format!(
            "{} has no analysis files (rekordbox hasn't analysed it), so cues can't be placed on its beat grid",
            t.display_name()
        ))));
    };
    let placed = cue_edit::auto_placed(t, has.to_vec(), dat, files[1].as_deref(), auto).map_err(invalid)?;
    let mut warnings = Vec::new();
    let grid = anlz::beat_grid(dat).unwrap_or_default();
    if let Some(first) = grid.iter().find(|b| b.beat_number == 1).or(grid.first()) {
        // The style puts one on the downbeat unless a memory cue within a bar of it is there.
        let memory: Vec<&CuePoint> = placed.iter().filter(|c| c.hot_cue.is_none() && c.end_ms.is_none()).collect();
        let on_it = memory.iter().any(|c| c.start_ms.abs_diff(first.time_ms) <= 1);
        let nearest = memory.iter().min_by_key(|c| c.start_ms.abs_diff(first.time_ms));
        if let Some(c) = nearest.filter(|_| !on_it) {
            warnings.push(format!(
                "{}'s memory cue at {} is kept as its first cue, {} ms from the grid's first downbeat at {}",
                t.display_name(),
                cue_edit::clock(c.start_ms),
                c.start_ms.abs_diff(first.time_ms),
                cue_edit::clock(first.time_ms)
            ));
        }
    }
    let entries = |c: &[CuePoint]| {
        let mut out: Vec<CueEntry> = c.iter().map(entry).collect();
        out.sort_by_key(|c| (c.hot_cue.map_or(0, |h| u32::from(h) + 1), c.start_ms));
        out
    };
    if entries(&placed) == entries(has) {
        return Ok((None, warnings));
    }
    Ok((Some(e.set_cues(track_id, &entries(&placed))?), warnings))
}

/// The columns `t` holds.
fn names(t: &TrackBefore) -> Vec<&str> {
    t.values.iter().map(|(c, _)| c.as_str()).collect()
}

fn invalid(e: crate::Error) -> Error {
    Error::Invalid(e.to_string())
}

/// The track `id` as the analysis writers take it: its title, length, tempo and files.
fn track(e: &Edit<'_>, id: &str) -> Result<Track> {
    let sql = "SELECT IFNULL(Title, ''), IFNULL(Length, 0), IFNULL(BPM, 0), IFNULL(FolderPath, ''), \
               IFNULL(AnalysisDataPath, '') FROM djmdContent WHERE ID = ?1 AND IFNULL(rb_local_deleted, 0) = 0";
    let row = e
        .conn()
        .query_row(sql, [id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?, r.get(3)?, r.get(4)?))
        })
        .optional()
        .map_err(|e| Error::OneLibrary(e.to_string()))?;
    let Some((title, length, bpm, file_path, analyze_path)) = row else {
        return Err(Error::NotFound(format!("track {id} in master.db")));
    };
    Ok(Track {
        title: if title.is_empty() { format!("track {id}") } else { title },
        duration_secs: u32::try_from(length).unwrap_or(0),
        bpm: bpm as f64 / 100.0,
        file_path,
        analyze_path,
        ..Track::default()
    })
}

/// What track `id` holds in `column` of `djmdContent` (`BPM` or `KeyID`); `None` when that can't be
/// read, which is then written as given.
fn stored(e: &Edit<'_>, id: &str, column: &str) -> Option<Value> {
    let sql = format!("SELECT {column} FROM djmdContent WHERE ID = ?1");
    e.conn().query_row(&sql, [id], |r| r.get(0)).ok()
}

/// How a key's name is spelled: Camelot or Open Key (`8A`, `1m`), `min`/`maj` (`Amin`), or a note
/// name (`Am`, `Db`), as one collection can hold all three (from tags written by other tools).
fn spelling(name: &str) -> u8 {
    let name = name.trim().to_ascii_lowercase();
    match () {
        _ if name.starts_with(|c: char| c.is_ascii_digit()) => 0,
        _ if name.ends_with("min") || name.ends_with("maj") => 1,
        _ => 2,
    }
}

/// The `djmdKey` row for the key `name` (in any notation [`Camelot::parse`] reads) of track
/// `track`: of the rows spelling that key, the one spelled as the track's key is, else as most of
/// the collection's tracks' keys are, else the first. Refused when no row spells it.
pub(crate) fn key_id(e: &Edit<'_>, track: &str, name: &str) -> Result<String> {
    let sql_err = |e: rusqlite::Error| Error::OneLibrary(e.to_string());
    let Some(key) = Camelot::parse(name) else {
        return Err(Error::Invalid(format!("{name:?} isn't a key (8A, Am, A minor...)")));
    };
    // Each live row with how many live tracks have it, this track's first.
    let sql = "SELECT k.ID, IFNULL(k.ScaleName, ''), \
               (SELECT count(*) FROM djmdContent c WHERE c.KeyID = k.ID AND IFNULL(c.rb_local_deleted, 0) = 0), \
               EXISTS (SELECT 1 FROM djmdContent c WHERE c.ID = ?1 AND c.KeyID = k.ID) \
               FROM djmdKey k WHERE IFNULL(k.rb_local_deleted, 0) = 0 ORDER BY k.rowid";
    let mut stmt = e.conn().prepare(sql).map_err(sql_err)?;
    let rows: Vec<(String, String, i64, bool)> = stmt
        .query_map([track], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .map_err(sql_err)?
        .collect::<rusqlite::Result<_>>()
        .map_err(sql_err)?;
    let current = rows.iter().find(|r| r.3).map(|r| spelling(&r.1));
    let mut used = [0i64; 3];
    for (_, name, tracks, _) in &rows {
        used[usize::from(spelling(name))] += tracks;
    }
    rows.iter()
        .filter(|(_, name, _, _)| Camelot::parse(name) == Some(key))
        .min_by_key(|(_, name, _, _)| {
            let s = spelling(name);
            (Some(s) != current, std::cmp::Reverse(used[usize::from(s)]))
        })
        .map(|(id, _, _, _)| id.clone())
        .ok_or_else(|| {
            Error::Invalid(format!(
                "the collection has no key {name:?} ({}, {}) in any spelling, so it isn't set",
                key.code(),
                key.note()
            ))
        })
}

/// The track's cues as the collection has them (`djmdCue`), read as the cue writer reads them: a
/// cue placing leaves as it is goes back to it as its row reads, and its row isn't touched.
fn cues(e: &Edit<'_>, id: &str) -> Result<Vec<CuePoint>> {
    let point = |c: CueEntry| CuePoint {
        hot_cue: c.hot_cue,
        start_ms: c.start_ms,
        end_ms: c.end_ms,
        comment: c.comment,
        color_code: c.color.unwrap_or(0),
        color_rgb: match c.hot_cue {
            Some(_) => c.color.and_then(anlz::hot_cue_palette).unwrap_or(DEFAULT_HOT_CUE_RGB),
            None => [0; 3],
        },
        active_loop: c.active_loop,
        ..CuePoint::default()
    };
    Ok(e.cue_entries(id)?.into_iter().map(point).collect())
}

/// A cue as the cue writer takes it.
fn entry(c: &CuePoint) -> CueEntry {
    CueEntry {
        hot_cue: c.hot_cue,
        start_ms: c.start_ms,
        end_ms: c.end_ms.filter(|e| *e > c.start_ms),
        comment: c.comment.clone(),
        color: c.hot_cue.and(Some(c.color_code)).filter(|c| *c != 0),
        active_loop: c.active_loop && c.end_ms.is_some(),
    }
}

#[cfg(test)]
mod tests;
