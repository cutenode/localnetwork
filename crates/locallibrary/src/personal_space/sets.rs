//! Sets in the personal space: one record per set, under its id, holding the set as the vault's
//! `sets.json` keeps it, notes and all, published or not. Where its recording is on this computer
//! stays here: a set from the space keeps this computer's, if it had one.
//!
//! Sessions the DJ said weren't a set aren't here: that's part of each History's record
//! ([`super::history`]).

use indexmap::IndexMap;

use serde_json::Value;

use crate::sets::{Set, SetBook};
use crate::vault::Vault;
use crate::{Error, Result};

/// A set's content, without its recording's place on this computer.
fn content(s: &Set) -> Result<Value> {
    let mut set = serde_json::to_value(s).map_err(|e| Error::invalid(e.to_string()))?;
    if let Some(fields) = set.as_object_mut() {
        fields.remove("recording");
    }
    Ok(set)
}

/// Each set's content, by id.
pub(super) fn here(vault: &Vault) -> Result<IndexMap<String, Value>> {
    let book = SetBook::load(vault)?;
    book.sets.iter().map(|s| Ok((s.id.clone(), content(s)?))).collect()
}

/// What this version keeps of a set's content, refused when it isn't a set this version reads.
pub(super) fn known(set: &Value) -> Result<Value> {
    content(&serde_json::from_value(set.clone()).map_err(|e| Error::invalid(e.to_string()))?)
}

/// Keeps the sets in `changes` (by id) in `sets.json`, and removes those that are `None`.
pub(super) fn keep(vault: &Vault, changes: &IndexMap<String, Option<Value>>) -> Result<()> {
    if changes.is_empty() {
        return Ok(());
    }
    let mut book = SetBook::load(vault)?;
    for (id, content) in changes {
        let at = book.sets.iter().position(|s| s.id == *id);
        let Some(content) = content else {
            if let Some(i) = at {
                book.sets.remove(i);
            }
            continue;
        };
        let mut set: Set = serde_json::from_value(content.clone())
            .map_err(|e| Error::invalid(format!("the set {id} from the personal space: {e}")))?;
        set.id = id.clone();
        match at {
            Some(i) => {
                set.recording = book.sets[i].recording.take();
                book.sets[i] = set;
            }
            None => book.sets.push(set),
        }
    }
    book.save(vault)
}
