//! Editing cues in rekordbox's collection on this computer (`master.db`), not a drive's: the same
//! edits ([`CueEdit`]), worked out on the cues `master.db` holds and written through
//! [`loclib_rekordbox_db::masterdb::write`] (only while rekordbox and its agent are closed, over a fresh backup). Where a
//! drive's cues live in analysis files, the collection's live in `djmdCue` and `contentCue`;
//! rekordbox's analysis files in its `share` folder give only the beat grid and phrases.
//!
//! An edit is planned on the cues as they're read, and what's written is what the plan showed:
//! each track's cues as planned (`after`). So it's written only while the track's rows are still
//! the ones it was planned on (`base`, every column), and its grid too when it places cues by
//! beat. A track rekordbox changed since is held back, never written over (see
//! [`crate::collection_write`]).

use rustc_hash::FxHashMap;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use super::{CueChange, CueEdit, CuePlan, Draft, Loaded, TrackCueChange, TrackState, edited, info, sibling_key};
use crate::anlz::{self, CuePoint, DEFAULT_HOT_CUE_RGB, HOT_CUE_PALETTE};
use crate::model::{Library, Track};
use crate::{Error, Result};
use loclib_model::analysis::{Cue, hot_cue_palette};
use loclib_rekordbox_db::masterdb::Collection;
use loclib_rekordbox_db::masterdb::write::CueEntry;

/// A `djmdCue` row, every column, as [`loclib_rekordbox_db::masterdb::write::CuesBefore`] holds
/// them.
pub type Row = Vec<(String, serde_json::Value)>;

/// What a track's cues were when an edit was planned on them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "on", rename_all = "snake_case", deny_unknown_fields)]
pub enum Base {
    /// Its rows in `master.db`, as read.
    Rows { rows: Vec<Row> },
    /// The cues an edit still waiting (by its id) leaves it with.
    Waiting { edit: String },
}

/// A cue edit of the collection's, as it's kept until it's written (see
/// [`crate::collection_write`]): its tracks by `djmdContent.ID`, which stays put, and the edit.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct CollectionCueEdit {
    pub tracks: Vec<CollectionTrack>,
    pub change: CueChange,
    /// The track a copy or carry is from: what it copies is planned on its cues too.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<Source>,
}

/// The track a copy is from, by `djmdContent.ID`, and its cues and grid as the copy was planned.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[schemars(rename = "CueCopySource")]
#[serde(deny_unknown_fields)]
pub struct Source {
    pub id: String,
    pub base: Base,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grid: Option<String>,
}

/// A track a collection cue edit changes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct CollectionTrack {
    /// Its `djmdContent.ID`.
    pub id: String,
    /// Its name, to show.
    pub name: String,
    /// Its cues after the edit, as planned: what's written, and what the player shows until then.
    pub after: Vec<CueEntry>,
    /// Its cues when the edit was planned.
    pub base: Base,
    /// A hash of its beat grid file when the edit places cues by beat (`grid_of`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grid: Option<String>,
    /// Why it isn't written: rekordbox changed its cues since, say. It stays so until the edit is
    /// dropped.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub held: Option<String>,
}

impl CollectionCueEdit {
    /// `set hot cue A on 1 track(s)`.
    pub fn describe(&self) -> String {
        self.change.describe(self.tracks.len())
    }
}

/// A cue as the collection's reader would read it back, for showing a cue that isn't written yet.
pub fn entry_cue(e: &CueEntry) -> Cue {
    Cue {
        hot_cue: e.hot_cue,
        start_ms: e.start_ms,
        end_ms: e.end_ms,
        comment: e.comment.clone(),
        color: e.hot_cue.and(e.color).and_then(hot_cue_palette),
        color_id: 0,
        loop_beats: None,
        active_loop: e.active_loop,
    }
}

/// A cue the collection has, as the analysis files' writer takes it.
pub(crate) fn point(e: &CueEntry) -> CuePoint {
    let code = e.color.unwrap_or(0);
    let rgb = match e.hot_cue {
        Some(_) => anlz::hot_cue_palette(code).unwrap_or(DEFAULT_HOT_CUE_RGB),
        None => [0; 3],
    };
    CuePoint {
        hot_cue: e.hot_cue,
        start_ms: e.start_ms,
        end_ms: e.end_ms,
        comment: e.comment.clone(),
        color_code: code,
        color_rgb: rgb,
        active_loop: e.active_loop,
        ..Default::default()
    }
}

fn entry(c: &CuePoint) -> CueEntry {
    let code = Some(c.color_code).filter(|n| c.hot_cue.is_some() && (1..=HOT_CUE_PALETTE.len() as u8).contains(n));
    CueEntry {
        hot_cue: c.hot_cue,
        start_ms: c.start_ms,
        end_ms: c.end_ms.filter(|e| *e > c.start_ms),
        comment: c.comment.clone(),
        color: code,
        active_loop: c.active_loop && c.end_ms.is_some(),
    }
}

/// Whether two cue lists hold the same cues, in any order.
fn same(a: &[CueEntry], b: &[CueEntry]) -> bool {
    let key = |l: &[CueEntry]| {
        let mut k: Vec<_> =
            l.iter().map(|c| (c.hot_cue, c.start_ms, c.end_ms, c.comment.clone(), c.color, c.active_loop)).collect();
        k.sort();
        k
    };
    key(a) == key(b)
}

/// `track`'s beat grid and phrases, from its analysis files in rekordbox's `share` folder, with
/// `cues` as its cues. A track rekordbox hasn't analysed has no grid: times still work, beats don't.
fn loaded(collection: &Collection, track: &Track, cues: &[CueEntry]) -> Loaded {
    let dat = (!track.analyze_path.is_empty()).then(|| collection.share_file(&track.analyze_path));
    let read = |p: std::path::PathBuf| std::fs::read(p).ok();
    let dat_bytes = dat.clone().and_then(read).unwrap_or_default();
    let ext_bytes = match track.analyze_path.is_empty() {
        true => None,
        false => sibling_key(&track.analyze_path, "EXT").map(|k| collection.share_file(&k)).and_then(read),
    };
    Loaded {
        dat: String::new(),
        ext: None,
        beats: anlz::beat_grid(&dat_bytes).unwrap_or_default(),
        dat_bytes: Vec::new(),
        ext_bytes,
        cues: cues.iter().map(point).collect(),
    }
}

/// Why `track`'s beat grid can't be read though rekordbox analysed it: its analysis is still
/// downloading, or its file is missing or damaged. An edit by beat can't be placed on it then,
/// as on a track with no grid, but it's said why.
fn grid_problem(collection: &Collection, track: &Track) -> Option<String> {
    if track.analyze_path.is_empty() {
        return None;
    }
    let name = track.display_name();
    if collection.still_syncing(&track.analyze_path) {
        return Some(format!("{name}'s analysis is still downloading, so its beat grid can't be read yet"));
    }
    let path = collection.share_file(&track.analyze_path);
    let why = match std::fs::read(&path) {
        Err(e) => e.to_string(),
        Ok(bytes) => anlz::beat_grid(&bytes).err()?.to_string(),
    };
    Some(format!("{name}'s beat grid can't be read from {}: {why}", path.display()))
}

/// The cues `edit` leaves `track` with, from `cues`; `source`: a copy's track and its cues. With
/// what a copy should say ([`super::copy_note`]).
fn after(
    collection: &Collection,
    track: &Track,
    cues: &[CueEntry],
    edit: &CueEdit,
    source: Option<(&Track, &[CueEntry])>,
) -> Result<(Loaded, Vec<CueEntry>, Option<String>)> {
    let l = loaded(collection, track, cues);
    let source = source.map(|(t, c)| loaded(collection, t, c));
    let drafts: Vec<Draft> = edited(track, &l, edit, source.as_ref())?;
    let note = match (edit, &source) {
        (CueEdit::Copy { .. }, Some(s)) => super::copy_note(track, &l, s),
        _ => None,
    };
    Ok((l, drafts.iter().map(|d| entry(&d.cue)).collect(), note))
}

fn content_id(collection: &Collection, id: u32) -> Result<String> {
    collection.content_ids.get(&id).cloned().ok_or_else(|| Error::no_track(id))
}

/// Plan `edit` on the collection's tracks `ids` (ids of `collection.library`), as a [`CuePlan`]
/// whose `drive` is the collection and whose `root` its `master.db`. Tracks the edit leaves as
/// they are aren't in it. `bases`: each track's cues as the plan reads them, by `djmdContent.ID`
/// (the selected tracks', and a copy's source's).
pub(crate) fn plan(
    collection: &Collection,
    ids: &[u32],
    edit: &CueEdit,
    bases: &FxHashMap<String, Base>,
) -> Result<CuePlan> {
    if ids.is_empty() {
        return Err(Error::invalid("no tracks selected"));
    }
    let one_track = !matches!(edit, CueEdit::Copy { .. } | CueEdit::Carry { .. } | CueEdit::Delete(super::CueRef::All))
        && !matches!(edit, CueEdit::Auto(_));
    if one_track && ids.len() > 1 {
        return Err(Error::invalid(format!("{} tracks selected; pick one", ids.len())));
    }
    // Refused before anything else: a colour-only edit would otherwise come out as no change.
    if memory_colour(edit) {
        return Err(Error::invalid("a memory cue's colour isn't written to rekordbox's collection yet"));
    }
    let library: &Library = &collection.library;
    let change = CueChange::of(edit, library);
    let track = |id: u32| library.track(id).ok_or_else(|| Error::no_track(id));
    let cues_of = |id: u32| -> Vec<CueEntry> {
        collection.cues.get(&id).map(|l| l.iter().map(CueEntry::from).collect()).unwrap_or_default()
    };
    let base_of = |content: &str| {
        bases.get(content).cloned().ok_or_else(|| Error::NotFound(format!("track {content}'s cues in master.db")))
    };
    let grid = |t: &Track| by_beat(&change).then(|| grid_of(collection, t)).flatten();
    let source = match edit {
        CueEdit::Copy { from } | CueEdit::Carry { from, .. } => Some((track(*from)?, cues_of(*from))),
        _ => None,
    };
    let mut warnings = Vec::new();
    let mut tracks = Vec::new();
    let mut kept = Vec::new();
    for &id in ids {
        let t = track(id)?;
        if source.as_ref().is_some_and(|(s, _)| s.id == id) {
            continue;
        }
        let problem = by_beat(&change).then(|| grid_problem(collection, t)).flatten();
        let problem = problem
            .or_else(|| source.as_ref().filter(|_| by_beat(&change)).and_then(|(s, _)| grid_problem(collection, s)));
        match problem {
            Some(p) if matches!(edit, CueEdit::Auto(_)) => {
                warnings.push(p);
                continue;
            }
            Some(p) => return Err(Error::invalid(p)),
            None => {}
        }
        let before = cues_of(id);
        let (l, now, note) = match after(collection, t, &before, edit, source.as_ref().map(|(s, c)| (*s, c.as_slice())))
        {
            Ok(r) => r,
            Err(e) if matches!(edit, CueEdit::Auto(_)) => {
                warnings.push(e.to_string());
                continue;
            }
            Err(e) => return Err(e),
        };
        if matches!(edit, CueEdit::Auto(_)) && l.beats.is_empty() {
            warnings.push(format!("{} has no beat grid, so no cues were placed on it", t.display_name()));
            continue;
        }
        if same(&before, &now) {
            continue;
        }
        warnings.extend(note);
        let points: Vec<CuePoint> = now.iter().map(point).collect();
        tracks.push(TrackCueChange {
            track: t.into(),
            before: l.cues.iter().map(|c| info(c, &l.beats)).collect(),
            after: points.iter().map(|c| info(c, &l.beats)).collect(),
            files: Vec::new(),
            onelibrary: false,
            state: TrackState { dat: String::new(), ext: None, before: l.cues, after: points, plus: None },
        });
        let content = content_id(collection, id)?;
        kept.push(CollectionTrack {
            base: base_of(&content)?,
            id: content,
            name: t.display_name(),
            after: now,
            grid: grid(t),
            held: None,
        });
    }
    warnings.dedup();
    let from = match &source {
        Some((t, _)) if !kept.is_empty() => {
            let id = content_id(collection, t.id)?;
            Some(Source { base: base_of(&id)?, id, grid: grid(t) })
        }
        _ => None,
    };
    let needed_bytes = std::fs::metadata(&collection.path).map_or(0, |m| m.len());
    Ok(CuePlan {
        drive: "rekordbox's collection".into(),
        root: collection.path.clone(),
        tracks,
        needed_bytes,
        free_space: None,
        fits: true,
        warnings,
        recorded: None,
        collection: Some(CollectionCueEdit { tracks: kept, change, from }),
        collection_key: String::new(),
    })
}

/// Whether `edit` gives a memory cue a colour, which the collection's cues don't keep yet.
fn memory_colour(edit: &CueEdit) -> bool {
    let set = |s: &super::SetCue| s.hot_cue.is_none() && s.color.as_deref().is_some_and(|c| c != "none");
    match edit {
        CueEdit::Set(s) => set(s),
        CueEdit::SetMany(l) => l.iter().any(set),
        CueEdit::Update(u) => {
            !matches!(u.cue, super::CueRef::Hot(_)) && u.color.as_deref().is_some_and(|c| c != "none")
        }
        _ => false,
    }
}

/// Whether two tracks' `djmdCue` rows are the same, every column, in any order.
pub(crate) fn same_rows(a: &[Row], b: &[Row]) -> bool {
    let key = |l: &[Row]| {
        let mut k: Vec<String> = l.iter().map(|r| serde_json::to_string(r).unwrap_or_default()).collect();
        k.sort();
        k
    };
    key(a) == key(b)
}

/// A row's column `name`.
fn column<'a>(row: &'a Row, name: &str) -> Option<&'a serde_json::Value> {
    row.iter().find(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, v)| v)
}

/// `hot cue A at 0:01.000`, `memory cue at 0:15.000`: a row as a DJ knows it.
fn row_name(row: &Row) -> String {
    let int = |n| column(row, n).and_then(serde_json::Value::as_i64).unwrap_or(0);
    let at = super::clock(int("InMsec").clamp(0, i64::from(u32::MAX)) as u32);
    match loclib_rekordbox_db::onelibrary::hot_cue_from_kind(int("Kind")) {
        Some(h) => format!("hot cue {} at {at}", super::HotCue(h)),
        None if int("OutMsec") > int("InMsec") => format!("memory loop at {at}"),
        None => format!("memory cue at {at}"),
    }
}

/// What changed between `was` (a track's rows when an edit was planned) and `now`, as a DJ would
/// say it; `None` when nothing did.
pub(crate) fn changes(was: &[Row], now: &[Row]) -> Option<String> {
    if same_rows(was, now) {
        return None;
    }
    let id = |r: &Row| column(r, "ID").map(|v| v.to_string()).unwrap_or_default();
    let mut said = Vec::new();
    for w in was {
        match now.iter().find(|n| id(n) == id(w)) {
            None => said.push(format!("{} deleted", row_name(w))),
            Some(n) if n != w => {
                let differs = w.iter().filter(|(c, v)| column(n, c) != Some(v));
                let added = n.iter().filter(|(c, _)| column(w, c).is_none());
                let cols: Vec<&str> = differs.chain(added).map(|(c, _)| c.as_str()).collect();
                said.push(format!("{} changed ({})", row_name(w), cols.join(", ")));
            }
            Some(_) => {}
        }
    }
    for n in now.iter().filter(|n| !was.iter().any(|w| id(w) == id(n))) {
        said.push(format!("{} added", row_name(n)));
    }
    if said.is_empty() {
        said.push("its cue rows were stored again".into());
    }
    Some(said.join("; "))
}

/// What a repair changes in a track's cue list (`list`, its `contentCue` row; none yet when
/// absent), made again from its live `rows`, as a DJ would say it.
pub(crate) fn list_changes(rows: &[Row], list: Option<&Row>) -> Vec<String> {
    let live: Vec<&Row> = rows
        .iter()
        .filter(|r| column(r, "rb_local_deleted").and_then(serde_json::Value::as_i64).unwrap_or(0) == 0)
        .collect();
    let Some(list) = list else { return vec![format!("no list yet: one of {} cue(s) is made", live.len())] };
    let entries: Vec<Row> = column(list, "Cues")
        .and_then(serde_json::Value::as_str)
        .and_then(|s| serde_json::from_str::<Vec<serde_json::Map<String, serde_json::Value>>>(s).ok())
        .unwrap_or_default()
        .into_iter()
        .map(|m| m.into_iter().collect())
        .collect();
    let id = |r: &Row| column(r, "ID").map(|v| v.to_string()).unwrap_or_default();
    let mut said = Vec::new();
    for r in &live {
        match entries.iter().find(|e| id(e) == id(r)) {
            None => said.push(format!("{}: added to the list", row_name(r))),
            Some(e) => {
                // When the list or the row was stamped is no change to the cue.
                let stamp = |c: &str| c.eq_ignore_ascii_case("created_at") || c.eq_ignore_ascii_case("updated_at");
                let differ: Vec<&str> = e
                    .iter()
                    .filter(|(c, v)| !stamp(c) && column(r, c).is_some_and(|x| x != v))
                    .map(|(c, _)| c.as_str())
                    .collect();
                if !differ.is_empty() {
                    said.push(format!("{}: {} as the row has it", row_name(r), differ.join(", ")));
                }
            }
        }
    }
    for e in entries.iter().filter(|e| !live.iter().any(|r| id(r) == id(e))) {
        said.push(format!("{}: taken off the list (no cue row has it)", row_name(e)));
    }
    if said.is_empty() {
        said.push("the same cues, written again as the rows make them".into());
    }
    said
}

/// A hash of `track`'s beat grid file, when it has one: an edit placed by beat is written only
/// while the grid it was planned on is the track's.
pub(crate) fn grid_of(collection: &Collection, track: &Track) -> Option<String> {
    if track.analyze_path.is_empty() {
        return None;
    }
    let bytes = std::fs::read(collection.share_file(&track.analyze_path)).ok()?;
    Some(blake3::hash(&bytes).to_hex().to_string())
}

/// Whether `change` places cues by the beat grid, so a grid analysed again since makes it wrong.
pub(crate) fn by_beat(change: &CueChange) -> bool {
    use super::{CuePosition, CueRef};
    let set = |s: &super::SetCue| s.snap || s.loop_beats.is_some() || matches!(s.at, CuePosition::Beat(_));
    match change {
        CueChange::Set(s) => set(s),
        CueChange::SetMany(l) => l.iter().any(set),
        CueChange::Update(u) => matches!(u.cue, CueRef::Memory(CuePosition::Beat(_))),
        CueChange::Delete(r) => matches!(r, CueRef::Memory(CuePosition::Beat(_))),
        CueChange::Auto(_) | CueChange::Copy { .. } => true,
        CueChange::Carry { .. } => false,
    }
}

/// Each staged edit's tracks' cues as they'll be once written, over `cues` (the collection's, by
/// track id): what the player shows meanwhile. `edits` in the order they were made. A track held
/// back keeps the collection's cues: they're what rekordbox has.
pub fn overlay<'a>(
    cues: &mut indexmap::IndexMap<u32, Vec<Cue>>,
    content_ids: &FxHashMap<u32, String>,
    edits: impl IntoIterator<Item = &'a CollectionCueEdit>,
) {
    let ids: FxHashMap<&str, u32> = content_ids.iter().map(|(n, c)| (c.as_str(), *n)).collect();
    for edit in edits {
        for t in edit.tracks.iter().filter(|t| t.held.is_none()) {
            if let Some(id) = ids.get(t.id.as_str()) {
                let mut list: Vec<Cue> = t.after.iter().map(entry_cue).collect();
                list.sort_by_key(|c| (c.hot_cue.map_or(0, |h| u32::from(h) + 1), c.start_ms));
                cues.insert(*id, list);
            }
        }
    }
}
