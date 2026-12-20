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

use serde::de::DeserializeOwned;
use serde_json::{Map, Value};
use serde_path_to_error::Segment;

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

/// `ours` with what `base` has that this version doesn't keep put back, so a field a newer
/// version added isn't lost by a sync on an older one. `known` is what this version keeps of
/// `base`. A field `base` has and `known` doesn't is put back where `ours` hasn't one. An item of
/// a list is put back whole where `ours` has it as `known` does, so a list's order and the items
/// changed here stay as they are here.
pub fn restore(ours: &Value, base: &Value, known: &Value) -> Value {
    if ours == known {
        return base.clone();
    }
    match (ours, base, known) {
        (Value::Object(o), Value::Object(b), Value::Object(k)) => {
            let mut out = o.clone();
            for (key, b) in b {
                match (o.get(key), k.get(key)) {
                    (None, None) => drop(out.insert(key.clone(), b.clone())),
                    (Some(o), Some(k)) => drop(out.insert(key.clone(), restore(o, b, k))),
                    _ => {}
                }
            }
            Value::Object(out)
        }
        (Value::Array(o), Value::Array(b), Value::Array(k)) if b.len() == k.len() => {
            let mut unused = vec![true; k.len()];
            let item = |o: &Value| {
                let Some(i) = (0..k.len()).find(|&i| unused[i] && k[i] == *o) else { return o.clone() };
                unused[i] = false;
                b[i].clone()
            };
            Value::Array(o.iter().map(item).collect())
        }
        _ => ours.clone(),
    }
}

/// A record's content as this version reads it, leaving out each key it has no name for, at any
/// depth: a newer version's record may have them, and the vault's types refuse them, as the vault's
/// own files must. [`restore`] puts them back in the record.
pub fn read<T: DeserializeOwned>(content: &Value) -> serde_json::Result<T> {
    let mut content = content.clone();
    loop {
        let e = match serde_path_to_error::deserialize::<_, T>(&content) {
            Ok(read) => return Ok(read),
            Err(e) => e,
        };
        let is_unknown_key = e.inner().to_string().starts_with("unknown field `");
        let mut path: Vec<_> = e.path().iter().collect();
        let Some(Segment::Map { key }) = path.pop().filter(|_| is_unknown_key) else { return Err(e.into_inner()) };
        let parent = path.iter().try_fold(&mut content, |v, at| match at {
            Segment::Map { key } | Segment::Enum { variant: key } => v.get_mut(key.as_str()),
            Segment::Seq { index } => v.get_mut(*index),
            Segment::Unknown => None,
        });
        if parent.and_then(Value::as_object_mut).and_then(|fields| fields.remove(key)).is_none() {
            return Err(e.into_inner());
        }
    }
}

#[cfg(test)]
mod tests;
