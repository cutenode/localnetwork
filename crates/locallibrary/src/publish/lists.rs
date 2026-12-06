//! Track lists the DJ picks one by one: their Picks ([`picks_record`]) and the playlists they
//! share ([`playlist_record`]). Each track goes out as a set's does, without where it starts or
//! how it came in, and one the profile hides (`profile hide`) goes out unidentified.

use std::path::Path;

use chrono::{DateTime, Utc};
use indexmap::IndexMap;
use serde_json::{Map, Value};

use super::{put, set_track, timestamp};
use crate::atmosphere::lexicon;
use crate::error::IoContext;
use crate::model::Track;
use crate::profile::ProfilePrefs;
use crate::sets::{EntryOrigin, SetEntry};
use crate::{Error, Result, fsutil};

/// The most tracks Picks hold (their Lexicon's limit).
pub const PICKS_LIMIT: usize = 50;

/// The most tracks a shared playlist holds (its Lexicon's limit, a set's).
pub const PLAYLIST_LIMIT: usize = super::SET_TRACK_LIMIT;

/// `tracks` as a record's, refused when there are more than `limit` (a record cut short would
/// say the list is something it isn't).
fn list_tracks(what: &str, tracks: &[Track], prefs: &ProfilePrefs, limit: usize) -> Result<Vec<Value>> {
    if tracks.len() > limit {
        return Err(Error::invalid(format!(
            "{what} has {} tracks, more than its record holds ({limit}): take some out first",
            tracks.len()
        )));
    }
    let entry = |t: &Track| SetEntry::from_track(t, EntryOrigin::Added, None);
    Ok(tracks.iter().map(entry).map(|e| set_track(&e, !e.may_name(prefs), None)).collect())
}

/// The DJ's Picks record: `tracks`, in their order.
pub fn picks_record(tracks: &[Track], prefs: &ProfilePrefs, now: DateTime<Utc>) -> Result<Value> {
    let mut r = Map::new();
    r.insert("$type".into(), lexicon::PICKS.into());
    r.insert("tracks".into(), list_tracks("the playlist", tracks, prefs, PICKS_LIMIT)?.into());
    r.insert("updatedAt".into(), timestamp(now).into());
    Ok(Value::Object(r))
}

/// The record of a playlist the DJ shares: its `name` (not the folders above it) and `tracks`.
pub fn playlist_record(name: &str, tracks: &[Track], prefs: &ProfilePrefs, now: DateTime<Utc>) -> Result<Value> {
    let mut r = Map::new();
    r.insert("$type".into(), lexicon::PLAYLIST.into());
    put(&mut r, "name", Some(name.trim()).filter(|n| !n.is_empty()));
    r.insert("tracks".into(), list_tracks("the playlist", tracks, prefs, PLAYLIST_LIMIT)?.into());
    r.insert("createdAt".into(), timestamp(now).into());
    Ok(Value::Object(r))
}

/// The file in the store folder that keeps the record key each shared playlist went out under, by
/// its path in the library (`Sets/Friday`).
pub const SHARED_FILE: &str = "shared-playlists.json";

/// The record key [`SHARED_FILE`] keeps for the playlist at `path`, if it was shared from this
/// store.
pub fn kept_key(store_root: &Path, path: &str) -> Result<Option<String>> {
    let keys: Option<IndexMap<String, String>> = fsutil::read_json_opt(&store_root.join(SHARED_FILE))?;
    Ok(keys.and_then(|mut k| k.swap_remove(path)))
}

/// The record key a playlist is shared under: the one [`SHARED_FILE`] keeps for its `path` in the
/// library, so sharing it again replaces it, else a new random one, kept there. Random, so the key
/// gives nothing away about the folders the playlist is in.
pub fn playlist_key(store_root: &Path, path: &str) -> Result<String> {
    let file = store_root.join(SHARED_FILE);
    let mut keys: IndexMap<String, String> = fsutil::read_json_opt(&file)?.unwrap_or_default();
    if let Some(key) = keys.get(path) {
        return Ok(key.clone());
    }
    let mut bytes = [0u8; 8];
    getrandom::fill(&mut bytes).map_err(|e| Error::invalid(format!("no randomness available: {e}")))?;
    let key: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    keys.insert(path.to_string(), key.clone());
    std::fs::create_dir_all(store_root).at(store_root)?;
    fsutil::write_json_atomic(&file, &keys)?;
    Ok(key)
}

#[cfg(test)]
mod tests;
