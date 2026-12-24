//! Every instant locallibrary answers with is written one way (`loclib_model::timestamp`): RFC 3339
//! in UTC to the millisecond. The check reads the schemas made from the types, so a field that
//! isn't written as a timestamp is found without a run that prints it.

use std::collections::HashSet;

use loclib_model::timestamp::{self, PATTERN, UNIX_SECONDS_FORMAT};
use serde_json::{Value, json};

use crate::schema;

/// Fields that are a file's modification time, the one exception: whole unix seconds.
const UNIX_SECONDS: &[&str] = &["mtime", "mtime_before"];

/// Where the schemas at `roots` (pointers into `doc`) give an instant another way than a
/// timestamp: a `date-time` without [`PATTERN`], or unix seconds under a name [`UNIX_SECONDS`]
/// doesn't list.
pub(crate) fn other_instants(doc: &Value, roots: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for root in roots {
        let node = doc.pointer(root).unwrap_or_else(|| panic!("no {root}"));
        walk(doc, node, root, "", &mut seen, &mut out);
    }
    out
}

fn walk(doc: &Value, node: &Value, at: &str, name: &str, seen: &mut HashSet<String>, out: &mut Vec<String>) {
    let Some(s) = node.as_object() else { return };
    if let Some(r) = s.get("$ref").and_then(Value::as_str) {
        let def = r.strip_prefix('#').unwrap_or(r);
        // A definition is checked once, under the first name it's met by: unix seconds are
        // only ever a field's own schema, never a shared one's.
        if seen.insert(def.to_string()) || def.ends_with("/UnixSeconds") {
            walk(doc, doc.pointer(def).unwrap_or_else(|| panic!("no {def}")), def, name, seen, out);
        }
    }
    match s.get("format").and_then(Value::as_str) {
        Some("date-time") if s.get("pattern").and_then(Value::as_str) != Some(PATTERN) => {
            out.push(format!("{at}: a date-time that isn't a timestamp"));
        }
        Some(f) if f == UNIX_SECONDS_FORMAT && !UNIX_SECONDS.contains(&name) => {
            out.push(format!("{at}: unix seconds for `{name}`, which isn't a file's modification time"));
        }
        _ => {}
    }
    for (k, v) in s.get("properties").and_then(Value::as_object).into_iter().flatten() {
        walk(doc, v, &format!("{at}/properties/{k}"), k, seen, out);
    }
    for k in ["items", "additionalProperties"] {
        if let Some(v) = s.get(k) {
            walk(doc, v, &format!("{at}/{k}"), name, seen, out);
        }
    }
    for k in ["anyOf", "oneOf", "allOf", "prefixItems"] {
        for (i, v) in s.get(k).and_then(Value::as_array).into_iter().flatten().enumerate() {
            walk(doc, v, &format!("{at}/{k}/{i}"), name, seen, out);
        }
    }
}

/// What the sidecar answers with: its methods' results, its notifications and its errors.
#[test]
fn every_instant_the_sidecar_answers_with_is_a_timestamp() {
    let contract = crate::props_rpc::contract();
    let methods = contract["methods"].as_array().unwrap().len();
    let mut roots: Vec<String> = (0..methods).map(|i| format!("/methods/{i}/result")).collect();
    roots.extend(["/notifications".into(), "/error".into()]);
    let found = other_instants(contract, &roots);
    assert!(found.is_empty(), "instants written another way:\n{}", found.join("\n"));
}

/// What the commands print with `--json`: each command's document, the error and the version.
#[test]
fn every_instant_a_command_prints_is_a_timestamp() {
    let doc = &*crate::cli_schema::SCHEMA;
    let mut roots: Vec<String> =
        doc["commands"].as_object().unwrap().keys().map(|c| format!("/commands/{c}")).collect();
    roots.extend(["/error".into(), "/version".into()]);
    let found = other_instants(doc, &roots);
    assert!(found.is_empty(), "instants written another way:\n{}", found.join("\n"));
}

#[test]
fn the_check_finds_an_instant_written_another_way() {
    let doc = json!({
        "result": { "$ref": "#/$defs/Seen" },
        "$defs": {
            "Seen": {
                "type": "object",
                "properties": {
                    "at": { "$ref": "#/$defs/Timestamp" },
                    "chrono": { "type": ["string", "null"], "format": "date-time" },
                    "mtime": { "$ref": "#/$defs/UnixSeconds" },
                    "created": { "anyOf": [{ "$ref": "#/$defs/UnixSeconds" }, { "type": "null" }] },
                },
            },
            "Timestamp": { "type": "string", "format": "date-time", "pattern": PATTERN },
            "UnixSeconds": { "type": "integer", "format": UNIX_SECONDS_FORMAT },
        },
    });
    let found = other_instants(&doc, &["/result".into()]);
    assert_eq!(found.len(), 2, "{found:?}");
    assert!(found[0].ends_with("/properties/chrono: a date-time that isn't a timestamp"), "{found:?}");
    assert!(found[1].contains("unix seconds for `created`"), "{found:?}");
}

/// The pattern takes the one format, and none of the others RFC 3339 allows.
#[test]
fn the_pattern_takes_only_the_one_format() {
    let validator = schema::options().build(&json!({ "type": "string", "pattern": PATTERN })).unwrap();
    assert!(validator.is_valid(&timestamp::format(timestamp::now()).into()));
    for other in ["2026-10-03T21:00:00Z", "2026-10-03T21:00:00.123456Z", "2026-10-03T21:00:00.123+00:00", "2026-10-03"]
    {
        assert!(!validator.is_valid(&other.into()), "{other}");
    }
}
