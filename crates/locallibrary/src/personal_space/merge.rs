//! Merging two copies of a record that changed apart: this computer's and the personal space's,
//! against the copy both had when they last agreed.
//!
//! A side that changed wins over one that didn't. When both changed a record, its fields merge
//! one by one, objects inside objects too, so two computers that each changed a different
//! setting both keep theirs. A field both changed to different values is a conflict: the record
//! is left as it is on both sides, and the conflict names the field. A record made on both sides
//! before they ever agreed merges as if it had been empty, so a second computer's first sync keeps
//! what only one side has. Lists are compared whole, since the order of a set's tracks is part of
//! it.

use serde_json::{Map, Value};

/// What two copies of a record come to.
#[derive(Debug, Clone, PartialEq)]
pub enum Merged {
    /// The record both sides should have (`None`: deleted on both).
    Agreed(Option<Value>),
    /// The fields both sides changed differently, as dotted paths (`""`: the whole record).
    Conflict(Vec<String>),
}

/// `ours` and `theirs` merged against `base`, the copy both had when they last agreed (`None` for
/// each when there's no record).
pub fn merge(base: Option<&Value>, ours: Option<&Value>, theirs: Option<&Value>) -> Merged {
    let mut conflicts = Vec::new();
    let merged = value(base, ours, theirs, "", &mut conflicts);
    match conflicts.is_empty() {
        true => Merged::Agreed(merged),
        false => Merged::Conflict(conflicts),
    }
}

fn value(
    base: Option<&Value>,
    ours: Option<&Value>,
    theirs: Option<&Value>,
    path: &str,
    conflicts: &mut Vec<String>,
) -> Option<Value> {
    if ours == theirs || theirs == base {
        return ours.cloned();
    }
    if ours == base {
        return theirs.cloned();
    }
    let empty = Map::new();
    let base = match base {
        Some(Value::Object(b)) => Some(b),
        None => Some(&empty),
        Some(_) => None,
    };
    match (base, ours, theirs) {
        (Some(b), Some(Value::Object(o)), Some(Value::Object(t))) => {
            Some(Value::Object(fields(b, o, t, path, conflicts)))
        }
        _ => {
            conflicts.push(path.to_string());
            ours.cloned()
        }
    }
}

fn fields(
    base: &Map<String, Value>,
    ours: &Map<String, Value>,
    theirs: &Map<String, Value>,
    path: &str,
    conflicts: &mut Vec<String>,
) -> Map<String, Value> {
    let keys = ours.keys().chain(theirs.keys().filter(|k| !ours.contains_key(*k)));
    let mut out = Map::new();
    for key in keys.cloned().collect::<Vec<_>>() {
        let at = if path.is_empty() { key.clone() } else { format!("{path}.{key}") };
        if let Some(v) = value(base.get(&key), ours.get(&key), theirs.get(&key), &at, conflicts) {
            out.insert(key, v);
        }
    }
    out
}

#[cfg(test)]
mod tests;
