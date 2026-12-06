//! Playlists in the personal space, in two kinds of record of one record type:
//!
//! - A smart playlist's rule, keyed by a hash of its path (rules are told apart by their path),
//!   holding the rule as `smart.json` keeps it. Pulled ones go into `smart.json`. A rule limited to
//!   some libraries names them by id, which another computer knows only if its vault came from
//!   this one: elsewhere it applies to no drive until it's edited there.
//! - A library's playlists (`export.<library id>`): each playlist's path through its folders and
//!   its tracks in order, by track identity key, never a path, as the library's latest snapshot in
//!   the vault holds them: a copy, never written to a drive (putting them on one is a plan the DJ
//!   would confirm; see [`super::libraries`]).
//!
//! The player's queue isn't here yet: it's kept with the player's state, which the TUI keys PR
//! rewrites (LOC-737).

use indexmap::IndexMap;

use serde_json::{Value, json};

use super::Saved;
use super::libraries::{self, Keys};
use crate::atmosphere::lexicon;
use crate::model::Library;
use crate::smart::SmartPlaylist;
use crate::store::{LibraryRecord, Snapshot, Store};
use crate::{Error, Result};

/// A rule's record key: the first 32 hex digits of the BLAKE3 hash of its path, since a path can
/// hold what a record key can't.
fn rkey(path: &str) -> String {
    blake3::hash(path.as_bytes()).to_hex()[..32].to_string()
}

/// The record content of `lib`'s playlists (folders left out: a path says where each is), in the
/// order rekordbox shows them, each track by its key in `keys`.
pub(super) fn library_content(name: &str, lib: &Library, keys: &Keys) -> Value {
    let mut order: Vec<_> = lib.playlists.iter().filter(|p| !p.is_folder).collect();
    order.sort_by_key(|p| (lib.playlist_path(p.id), p.sort_order, p.id));
    let playlists: Vec<Value> = order
        .into_iter()
        .map(|p| {
            let tracks: Vec<Value> =
                lib.tracks_by_id(&p.track_ids).into_iter().map(|t| keys.get(&t.id).cloned().into()).collect();
            json!({ "path": lib.playlist_path(p.id), "tracks": tracks })
        })
        .collect();
    json!({ "library": name, "playlists": playlists })
}

/// Each smart playlist rule, and each library's playlists, by record key (see the module's docs).
pub(super) fn here(store: &Store, saved: &mut Saved) -> Result<IndexMap<String, Value>> {
    let json = |rule: &SmartPlaylist| serde_json::to_value(rule).map_err(|e| Error::invalid(e.to_string()));
    let mut out: IndexMap<String, Value> = store
        .smart_playlists()?
        .playlists
        .iter()
        .map(|rule| Ok((rkey(&rule.path), json(rule)?)))
        .collect::<Result<_>>()?;
    let read = |_: &Store, library: &LibraryRecord, _: &Snapshot, lib: &Library, keys: &Keys| {
        Ok(IndexMap::from([(libraries::prefix(library), library_content(&library.name, lib, keys))]))
    };
    out.extend(libraries::records(store, saved, lexicon::SPACE_PLAYLIST, read)?);
    Ok(out)
}

/// What this version keeps of the record content `playlist` under `key`: a rule as this version
/// reads it, refused when it can't, and a library's playlists as they are.
pub(super) fn known(key: &str, playlist: &Value) -> Result<Value> {
    if key.starts_with(libraries::PREFIX) {
        return Ok(playlist.clone());
    }
    let rule: SmartPlaylist = serde_json::from_value(playlist.clone()).map_err(|e| Error::invalid(e.to_string()))?;
    serde_json::to_value(rule).map_err(|e| Error::invalid(e.to_string()))
}

/// Keeps the rules in `changes` in `smart.json`, in place of the rule of the same path, and
/// removes those that are `None`. Libraries' playlists stay as they are on the drives.
pub(super) fn keep(store: &Store, changes: &IndexMap<String, Option<Value>>) -> Result<()> {
    let rules: Vec<(&String, &Option<Value>)> =
        changes.iter().filter(|(k, _)| !k.starts_with(libraries::PREFIX)).collect();
    if rules.is_empty() {
        return Ok(());
    }
    let mut smart = store.smart_playlists()?;
    for (key, rule) in rules {
        let at = smart.playlists.iter().position(|p| rkey(&p.path) == *key);
        let rule: Option<SmartPlaylist> = rule
            .as_ref()
            .map(|r| serde_json::from_value(r.clone()))
            .transpose()
            .map_err(|e| Error::invalid(format!("a smart playlist from the personal space: {e}")))?;
        match (at, rule) {
            (Some(i), Some(rule)) => smart.playlists[i] = rule,
            (None, Some(rule)) => smart.playlists.push(rule),
            (_, None) => smart.playlists.retain(|p| rkey(&p.path) != *key),
        }
    }
    store.save_smart_playlists(&smart)
}
