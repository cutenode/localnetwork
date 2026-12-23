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

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Saved;
use crate::atmosphere::lexicon::HISTORY;
use crate::progress::Ctx;
use crate::sets::session::gather;
use crate::sets::{Session, SetBook, build};
use crate::vault::Vault;
use crate::{Error, Result};

/// A History's record content.
#[derive(Serialize, Deserialize)]
struct Record {
    name: String,
    source: String,
    exact: bool,
    plays: Vec<Play>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    after: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    before: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    dismissed: bool,
}

#[derive(Serialize, Deserialize)]
struct Play {
    /// `null` when nothing identifies it.
    track: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    at: Option<u32>,
}

/// Can't fail: serde_json only refuses a map key that isn't a string or a value whose own
/// `Serialize` errors, and a Record holds strings, numbers, bools and lists of them.
fn json(record: &Record) -> Value {
    serde_json::to_value(record).unwrap_or_default()
}

fn content(s: &Session) -> Value {
    let plays = s.tracks.iter().map(|e| Play { track: e.track_key(), at: e.start_seconds }).collect();
    json(&Record {
        name: s.name.clone(),
        source: s.source.clone(),
        exact: s.window.exact,
        plays,
        after: s.window.after.map(loclib_model::timestamp::format),
        before: s.window.before.map(loclib_model::timestamp::format),
        dismissed: s.dismissed,
    })
}

/// What this version keeps of a History's record content, refused when it can't read it.
pub(super) fn known(history: &Value) -> Result<Value> {
    Ok(json(&serde_json::from_value(history.clone()).map_err(|e| Error::invalid(e.to_string()))?))
}

/// Each History the vault has, by fingerprint, with those it no longer has as they were last
/// synced.
pub(super) fn here(vault: &Vault, saved: &Saved) -> Result<IndexMap<String, Value>> {
    let book = SetBook::load(vault)?;
    let mut out = saved.synced.get(HISTORY).cloned().unwrap_or_default();
    let mut sessions = gather(Some(vault), &[], &book, &Ctx::silent())?.sessions;
    let drives = crate::api::mounted_exports();
    build::read_musicbrainz(vault, sessions.iter_mut().flat_map(|s| s.tracks.iter_mut()), &drives);
    for s in sessions {
        out.insert(s.id.clone(), content(&s));
    }
    Ok(out)
}

/// Keeps what the space says of each History in `changes`: whether the DJ dismissed it.
pub(super) fn keep(vault: &Vault, changes: &IndexMap<String, Option<Value>>) -> Result<()> {
    if changes.is_empty() {
        return Ok(());
    }
    let mut book = SetBook::load(vault)?;
    for (id, content) in changes {
        if content.as_ref().is_some_and(|c| c["dismissed"] == true) {
            book.dismissed.insert(id.clone());
        } else {
            book.dismissed.remove(id);
        }
    }
    book.save(vault)
}
