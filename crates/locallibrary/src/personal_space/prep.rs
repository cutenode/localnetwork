//! Each track's prep in the personal space, so it outlives a drive: its cues and loops, rating,
//! colour, comment and My Tags, by the track's identity key, as the latest snapshot of its
//! library in the vault holds them (see [`super::libraries`]: a copy, never written to a drive).
//!
//! Prep grows with the library, so a library's tracks are batched into records,
//! `export.<library id>.<batch>`, each track in the batch its key's hash picks: one track's change
//! rewrites one record. There are [`BATCHES`] of them, or twice as many as often as one would be
//! bigger than [`RECORD_BYTES`], so each fits a request to the data server (`batched`). A track
//! nothing identifies, or with no prep, isn't kept.

use indexmap::IndexMap;

use serde_json::{Map, Value, json};

use super::Saved;
use super::libraries::{self, Keys};
use crate::anlz::track_cues;
use crate::atmosphere::lexicon;
use crate::atmosphere::personal_space::RECORD_BYTES;
use crate::compare::snapshot_object;
use crate::model::{Library, Track};
use crate::store::{LibraryRecord, Snapshot, Store};
use crate::tags::{self, TagsByTrack};
use crate::{Result, paths};

/// How many records a library's prep is spread over at least.
pub const BATCHES: usize = 64;

/// The most it's spread over: a track's prep alone is far smaller than a record takes.
const MOST_BATCHES: usize = 1 << 16;

/// The batch of `batches` the track `key` is kept in.
fn batch(key: &str, batches: usize) -> usize {
    let hash = blake3::hash(key.as_bytes());
    usize::from(u16::from_le_bytes([hash.as_bytes()[0], hash.as_bytes()[1]])) % batches
}

/// How many bytes `value` takes in a record's text in a request: its JSON, whose quotes and
/// backslashes are escaped again there (JSON has no other character to escape).
fn sent_bytes(value: &Value) -> usize {
    let text = value.to_string();
    text.len() + text.bytes().filter(|b| matches!(b, b'"' | b'\\')).count()
}

/// `tracks`' prep (by key) as `library`'s records, by key (`prefix` and the batch): spread over
/// [`BATCHES`], doubled until each record's text takes at most [`RECORD_BYTES`] in a request.
pub(super) fn batched(prefix: &str, library: &str, tracks: IndexMap<String, Value>) -> IndexMap<String, Value> {
    let record = |tracks| json!({ "library": library, "tracks": Value::Object(tracks) });
    // A track's share of a record: its key and prep, the colon between them and the comma after.
    let sizes: Vec<usize> = tracks.iter().map(|(k, prep)| sent_bytes(&json!(k)) + sent_bytes(prep) + 2).collect();
    // The text's own quotes, and the record with no tracks.
    let header = 2 + sent_bytes(&record(Map::new()));
    let mut batches = BATCHES;
    while batches < MOST_BATCHES {
        let mut used = vec![header; batches];
        for (k, size) in tracks.keys().zip(&sizes) {
            used[batch(k, batches)] += size;
        }
        if used.iter().all(|&u| u <= RECORD_BYTES) {
            break;
        }
        batches *= 2;
    }
    let mut out: IndexMap<usize, Map<String, Value>> = IndexMap::new();
    for (k, prep) in tracks {
        out.entry(batch(&k, batches)).or_default().insert(k, prep);
    }
    out.sort_keys();
    out.into_iter().map(|(n, tracks)| (format!("{prefix}.{n}"), record(tracks))).collect()
}

/// `track`'s prep, `None` when it has none. Its cues come from its analysis files in `snapshot`,
/// and its My Tags (`Category/Tag`) from `tags`.
fn prep_of(store: &Store, snapshot: &Snapshot, tags: &TagsByTrack, track: &Track) -> Result<Option<Value>> {
    let mut out = Map::new();
    let stem = paths::key(&track.analyze_path);
    if let Some(stem) = stem.strip_suffix(".DAT") {
        let read = |ext: &str| snapshot_object(store, snapshot, &format!("{stem}.{ext}"));
        let (dat, ext) = (read("DAT")?, read("EXT")?);
        let cues = track_cues(dat.as_ref().map(|d| d.1.as_slice()), ext.as_ref().map(|e| e.1.as_slice()));
        if !cues.is_empty() {
            out.insert("cues".into(), serde_json::to_value(cues).map_err(|e| crate::Error::invalid(e.to_string()))?);
        }
    }
    if track.rating > 0 {
        out.insert("rating".into(), track.rating.into());
    }
    if let Some(color) = track.color {
        out.insert("colour".into(), color.id().into());
    }
    if !track.comment.trim().is_empty() {
        out.insert("comment".into(), track.comment.clone().into());
    }
    let tags = tags.of(track);
    if !tags.is_empty() {
        out.insert("tags".into(), tags.into());
    }
    Ok((!out.is_empty()).then_some(Value::Object(out)))
}

/// The prep records of one library's latest snapshot.
fn read(
    store: &Store,
    library: &LibraryRecord,
    snapshot: &Snapshot,
    lib: &Library,
    keys: &Keys,
) -> Result<IndexMap<String, Value>> {
    let tags = tags::by_track_in_snapshot(store, snapshot)?;
    let mut tracks = IndexMap::new();
    for track in &lib.tracks {
        let Some(k) = keys.get(&track.id) else { continue };
        if let Some(prep) = prep_of(store, snapshot, &tags, track)? {
            tracks.insert(k.clone(), prep);
        }
    }
    Ok(batched(&libraries::prefix(library), &library.name, tracks))
}

/// Every library's prep records, by key.
pub(super) fn here(store: &Store, saved: &mut Saved) -> Result<IndexMap<String, Value>> {
    libraries::records(store, saved, lexicon::PREP, read)
}
