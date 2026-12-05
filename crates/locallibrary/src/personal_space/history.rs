//! Play history in the personal space: one record per History (a history list a player recorded,
//! or a log imported from another tool), under its fingerprint, so there's a copy off this
//! computer without making where the DJ played public. Rekordbox deletes history lists from a
//! drive when it imports them, and until now the vault's snapshots were the only copy left.
//!
//! A record holds what's needed to know what was played and when, and no paths: the list's name,
//! where it came from, the window it was recorded in, whether the DJ said it wasn't a set, and
//! each play's track by its identity key, as a published set keys it
//! ([`crate::sets::SetEntry::track_key`], with the MusicBrainz IDs making a set reads), with its
//! start time when the log has one. A play whose track nothing identifies has no key, but keeps
//! its place.
//!
//! Only the vault's histories count here, never a drive's alone: those are recorded "before now",
//! a window that changes on every read. A History this vault no longer has (its snapshots pruned)
//! stays in the space: the copy both had at the last sync stands in for it. The DJ dismissing a
//! History on one computer dismisses it on the others.

use indexmap::IndexMap;

use serde_json::{Map, Value, json};

use super::Saved;
use crate::Result;
use crate::atmosphere::lexicon::HISTORY;
use crate::progress::Ctx;
use crate::sets::session::gather;
use crate::sets::{Session, SetBook, build};
use crate::store::Store;

/// A History's record content.
fn content(s: &Session) -> Value {
    let plays: Vec<Value> = s
        .tracks
        .iter()
        .map(|e| {
            let mut play = Map::new();
            play.insert("track".into(), e.track_key().map_or(Value::Null, Value::from));
            if let Some(at) = e.start_seconds {
                play.insert("at".into(), at.into());
            }
            Value::Object(play)
        })
        .collect();
    let mut out = json!({ "name": s.name, "source": s.source, "exact": s.window.exact, "plays": plays });
    if let Some(after) = s.window.after {
        out["after"] = after.to_rfc3339().into();
    }
    if let Some(before) = s.window.before {
        out["before"] = before.to_rfc3339().into();
    }
    if s.dismissed {
        out["dismissed"] = true.into();
    }
    out
}

/// Each History the vault has, by fingerprint, with those it no longer has as they were last
/// synced.
pub(super) fn here(store: &Store, saved: &Saved) -> Result<IndexMap<String, Value>> {
    let book = SetBook::load(store)?;
    let mut out = saved.synced.get(HISTORY).cloned().unwrap_or_default();
    let mut sessions = gather(Some(store), &[], &book, &Ctx::silent())?.sessions;
    let drives = crate::api::mounted_exports();
    build::read_musicbrainz(store, sessions.iter_mut().flat_map(|s| s.tracks.iter_mut()), &drives);
    for s in sessions {
        out.insert(s.id.clone(), content(&s));
    }
    Ok(out)
}

/// Keeps what the space says of each History in `changes`: whether the DJ dismissed it.
pub(super) fn keep(store: &Store, changes: &IndexMap<String, Option<Value>>) -> Result<()> {
    if changes.is_empty() {
        return Ok(());
    }
    let mut book = SetBook::load(store)?;
    for (id, content) in changes {
        if content.as_ref().is_some_and(|c| c["dismissed"] == true) {
            book.dismissed.insert(id.clone());
        } else {
            book.dismissed.remove(id);
        }
    }
    book.save(store)
}
