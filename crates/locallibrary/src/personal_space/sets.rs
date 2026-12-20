//! Sets in the personal space: one record per set, under its id, holding the set as the vault's
//! `sets.json` keeps it, notes and all, published or not. Where its recording is on this computer
//! stays here: a set from the space keeps this computer's, if it had one.
//!
//! Sessions the DJ said weren't a set aren't here: that's part of each History's record
//! ([`super::history`]).

use indexmap::IndexMap;

use serde_json::Value;
use serde_path_to_error::Segment;

use crate::sets::{Set, SetBook};
use crate::store::Store;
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
pub(super) fn here(store: &Store) -> Result<IndexMap<String, Value>> {
    let book = SetBook::load(store)?;
    book.sets.iter().map(|s| Ok((s.id.clone(), content(s)?))).collect()
}

/// A set's content as this version reads it, leaving out each key it has no name for: a newer
/// version's record may have them, and [`Set`] refuses them, as `sets.json` must.
/// [`super::merge::restore`] puts them back in the record.
fn read(set: &Value) -> serde_json::Result<Set> {
    let mut set = set.clone();
    loop {
        let e = match serde_path_to_error::deserialize::<_, Set>(&set) {
            Ok(set) => return Ok(set),
            Err(e) => e,
        };
        let is_unknown_key = e.inner().to_string().starts_with("unknown field `");
        let mut path: Vec<_> = e.path().iter().collect();
        let Some(Segment::Map { key }) = path.pop().filter(|_| is_unknown_key) else { return Err(e.into_inner()) };
        // A map or enum segment shows as its key, so it indexes the object it came from. Reading a
        // Value, every key is a string, so no segment is `Unknown`.
        let parent = path.iter().try_fold(&mut set, |v, at| match at {
            Segment::Seq { index } => v.get_mut(*index),
            at => v.get_mut(at.to_string()),
        });
        let removed = parent.and_then(Value::as_object_mut).and_then(|fields| fields.remove(key));
        let Some(_) = removed else { return Err(e.into_inner()) };
    }
}

/// What this version keeps of a set's content, refused when it isn't a set this version reads.
pub(super) fn known(set: &Value) -> Result<Value> {
    content(&read(set).map_err(|e| Error::invalid(e.to_string()))?)
}

/// Keeps the sets in `changes` (by id) in `sets.json`, and removes those that are `None`.
pub(super) fn keep(store: &Store, changes: &IndexMap<String, Option<Value>>) -> Result<()> {
    if changes.is_empty() {
        return Ok(());
    }
    let mut book = SetBook::load(store)?;
    for (id, content) in changes {
        let at = book.sets.iter().position(|s| s.id == *id);
        let Some(content) = content else {
            if let Some(i) = at {
                book.sets.remove(i);
            }
            continue;
        };
        let mut set =
            read(content).map_err(|e| Error::invalid(format!("the set {id} from the personal space: {e}")))?;
        set.id = id.clone();
        match at {
            Some(i) => {
                set.recording = book.sets[i].recording.take();
                book.sets[i] = set;
            }
            None => book.sets.push(set),
        }
    }
    book.save(store)
}
