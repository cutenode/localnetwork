//! Track lists the DJ picks one by one: their Picks ([`picks_record`]) and the playlists they
//! share ([`playlist_record`]). Each track goes out as a set's does, without where it starts or
//! how it came in, and one the profile hides (`profile hide`) goes out unidentified.

use chrono::{DateTime, Utc};
use serde_json::{Map, Value};

use super::{put, set_track, timestamp};
use crate::atmosphere::lexicon;
use crate::model::Track;
use crate::profile::ProfilePrefs;
use crate::sets::{EntryOrigin, SetEntry};
use crate::{Error, Result};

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

/// The record key a playlist is shared under: the first 16 hex digits of the BLAKE3 hash of its
/// path in the library (`Sets/Friday`), so sharing it again replaces it. Anyone who guesses the
/// path can hash it and check it against the key, so the key can give away the folders it's in.
pub fn playlist_key(path: &str) -> String {
    blake3::hash(path.as_bytes()).to_hex()[..16].to_string()
}

#[cfg(test)]
mod tests;
