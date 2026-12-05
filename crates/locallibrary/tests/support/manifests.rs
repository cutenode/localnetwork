//! Plugin manifests for tests, as JSON: the echo example's, a bare one, and edits of them by JSON
//! pointer, so a test says what it changes rather than matching the manifest's text.
#![allow(dead_code)]

use serde_json::{Map, Value, json};

/// The echo example's manifest, as written.
pub const ECHO: &str = include_str!("../../../loclib-plugin/examples/echo/locallibrary-plugin.json");

/// The echo example's manifest.
pub fn echo() -> Value {
    serde_json::from_str(ECHO).expect("the echo manifest is JSON")
}

/// The echo manifest, its `playlist` operation's name not required: a param a hook asks for is
/// one its schema doesn't require, or the host would refuse its params before asking it.
pub fn echo_name_optional() -> String {
    let mut m = echo();
    let params = m["contributes"]["operations"][0]["params"].as_object_mut().unwrap();
    assert!(params.remove("required").is_some(), "the echo operation requires its name");
    text(&m)
}

/// A manifest with nothing but who the plugin is: `id`, a name, a version and the protocol.
pub fn head(id: &str) -> Value {
    let protocol = format!("^{}", minor());
    json!({ "id": id, "name": "Test", "version": "0.1.0", "protocol": protocol })
}

/// The protocol's version up to its minor (`0.3`), as a manifest's `protocol` takes it.
pub fn minor() -> String {
    let parts: Vec<&str> = loclib_plugin::PROTOCOL_VERSION.split('.').take(2).collect();
    parts.join(".")
}

/// `capabilities` as a manifest asks for them, each with a reason.
pub fn asking(capabilities: &[&str]) -> Value {
    capabilities.iter().map(|c| json!({ "capability": c, "reason": "Tests need it." })).collect()
}

/// `m` with the value at `pointer` (`/contributes/commands/0/cli`) set to `value`, the objects on
/// the way made as needed.
pub fn set(mut m: Value, pointer: &str, value: Value) -> Value {
    let mut at = &mut m;
    for key in pointer.split('/').skip(1) {
        at = match at {
            Value::Array(list) => &mut list[key.parse::<usize>().expect("an index")],
            other => {
                if !other.is_object() {
                    *other = Value::Object(Map::new());
                }
                other.as_object_mut().unwrap().entry(key).or_insert(Value::Null)
            }
        };
    }
    *at = value;
    m
}

/// `m` with `item` added to the end of the list at `pointer` (`/contributes/exporters`), made if
/// it isn't there.
pub fn push(m: Value, pointer: &str, item: Value) -> Value {
    let mut list = m.pointer(pointer).and_then(Value::as_array).cloned().unwrap_or_default();
    list.push(item);
    set(m, pointer, Value::Array(list))
}

/// `m` with the capabilities `more` asked for besides its own.
pub fn also_asking(m: Value, more: &[&str]) -> Value {
    let mut capabilities = m["capabilities"].as_array().cloned().unwrap_or_default();
    capabilities.extend(asking(more).as_array().unwrap().iter().cloned());
    set(m, "/capabilities", Value::Array(capabilities))
}

/// The manifest `text_of` with `item` added to the end of the list at `pointer`.
pub fn adding(text_of: &str, pointer: &str, item: Value) -> String {
    let m: Value = serde_json::from_str(text_of).expect("a manifest is JSON");
    text(&push(m, pointer, item))
}

/// The manifest `text_of` with a setting for each of `settings` (its key and type) after its own.
pub fn with_settings(text_of: &str, settings: &[(&str, &str)]) -> String {
    let mut m: Value = serde_json::from_str(text_of).expect("a manifest is JSON");
    for (key, kind) in settings {
        m = push(m, "/contributes/settings", json!({ "key": key, "title": key, "type": kind }));
    }
    text(&m)
}

/// The manifest `text`, changed as `change` says.
pub fn edited(text_of: &str, change: impl FnOnce(&mut Value)) -> String {
    let mut m: Value = serde_json::from_str(text_of).expect("a manifest is JSON");
    change(&mut m);
    text(&m)
}

/// The manifest `text_of` asking for the capabilities `more` besides its own.
pub fn asking_also(text_of: &str, more: &[&str]) -> String {
    edited(text_of, |m| *m = also_asking(m.take(), more))
}

/// `m` as a manifest file holds it.
pub fn text(m: &Value) -> String {
    serde_json::to_string_pretty(m).unwrap()
}
