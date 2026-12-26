use std::path::Path;
use std::sync::LazyLock;

use clap::CommandFactory;
use schemars::generate::SchemaSettings;
use serde_json::{Map, Value, json};

use super::Declared;
use crate::output::{Failed, SCHEMA};

const FILE: &str = "docs/cli.schema.json";
const RERUN: &str = "LOCALLIBRARY_BLESS=1 cargo nextest run -p locallibrary -E 'test(/cli_schema::tests::/)'";

/// The file: each command's document by its words, the error any of them prints, what
/// `--json --version` prints, what a plugin's command prints, the other names commands go by, and
/// the types they use.
fn made() -> Value {
    let mut g = SchemaSettings::draft2020_12().for_serialize().into_generator();
    let mut declared: Vec<&Declared> = inventory::iter::<Declared>().collect();
    declared.sort_by_key(|d| d.command);
    let outputs: Vec<(&str, Vec<Value>)> =
        declared.iter().map(|d| (d.command, d.outputs.iter().map(|f| f(&mut g).to_value()).collect())).collect();
    let error = g.subschema_for::<Failed>().to_value();
    let version = g.subschema_for::<crate::VersionJson>().to_value();
    let contributed = g.subschema_for::<crate::plugin_cmd::Printed>().to_value();
    let mut defs = g.take_definitions(true);
    defs.sort_keys();
    let mut commands = Map::new();
    for (command, outputs) in outputs {
        let mut documents: Vec<Value> = outputs.iter().map(|s| document(&defs, s)).collect();
        let one = if documents.len() == 1 { documents.remove(0) } else { json!({ "anyOf": documents }) };
        commands.insert(command.into(), one);
    }
    let mut made = json!({
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "$id": "cli.schema.json",
        "title": "locallibrary --json",
        "description": "What each locallibrary command prints with --json, by its words (`drive info`): one \
            JSON document on stdout (one a line for `watch`), or `error` when it fails. Every document has \
            `schema`, the version of these shapes, raised only by a change that would break a script; a field \
            may be added without raising it. `contributed` is what a plugin's command prints, and `aliases` gives \
            the other names of commands.",
        "schema": SCHEMA,
        "commands": commands,
        "error": document(&defs, &error),
        "version": document(&defs, &version),
        "contributed": document(&defs, &contributed),
        "aliases": aliases(),
        "$defs": defs,
    });
    open(&mut made);
    made
}

/// `schema`, and the schemas in it, taking fields they don't name: `deny_unknown_fields` is about
/// what a type reads, and a document has `schema` beside a type's fields.
fn open(schema: &mut Value) {
    match schema {
        Value::Object(map) => {
            if map.get("additionalProperties") == Some(&Value::Bool(false)) {
                map.remove("additionalProperties");
            }
            map.values_mut().for_each(open);
        }
        Value::Array(items) => items.iter_mut().for_each(open),
        _ => {}
    }
}

/// The document printed for a value `schema` describes (see [`crate::output::with_schema`]): an
/// object with `schema` added, anything else under `result` beside it. A value that's one of
/// several (an untagged enum, such as a read of one drive or of each) is each as it's printed.
fn document(defs: &Map<String, Value>, schema: &Value) -> Value {
    let found = resolved(defs, schema);
    if let Some(branches) = found.get("anyOf").or_else(|| found.get("oneOf")).and_then(Value::as_array) {
        return json!({ "anyOf": branches.iter().map(|b| document(defs, b)).collect::<Vec<_>>() });
    }
    let version = json!({ "const": SCHEMA });
    if found == &Value::Bool(false) {
        return Value::Bool(false);
    }
    // Any value (a plugin's answer, a schema saying only what it is): an object, or anything else
    // under `result`.
    let notes = ["description", "title", "default", "examples", "$comment"];
    let any = found.as_object().is_some_and(|m| m.keys().all(|k| notes.contains(&k.as_str())));
    if found == &Value::Bool(true) || any {
        let object = json!({ "type": "object", "properties": { "schema": version }, "required": ["schema"] });
        return json!({ "anyOf": [object, document(defs, &json!({ "not": { "type": "object" } }))] });
    }
    if is_object(found) {
        return json!({ "allOf": [schema], "properties": { "schema": version }, "required": ["schema"] });
    }
    json!({
        "type": "object",
        "properties": { "schema": version, "result": schema },
        "required": ["schema", "result"],
    })
}

/// `schema`, or the definition its `$ref` names (and so on).
fn resolved<'a>(defs: &'a Map<String, Value>, schema: &'a Value) -> &'a Value {
    match schema.get("$ref").and_then(Value::as_str).and_then(|r| r.strip_prefix("#/$defs/")) {
        Some(name) => resolved(defs, &defs[name]),
        None => schema,
    }
}

fn is_object(schema: &Value) -> bool {
    schema.get("type").and_then(Value::as_str) == Some("object") || schema.get("properties").is_some()
}

/// Each name a command goes by other than its own (`set` for `sets`), with the command's words.
fn aliases() -> Map<String, Value> {
    let mut out = Map::new();
    walk(&crate::Cli::command(), "", &mut |words, c| {
        let parent = words.rsplit_once(' ').map_or("", |(p, _)| p);
        for alias in c.get_all_aliases() {
            let alias = if parent.is_empty() { alias.to_string() } else { format!("{parent} {alias}") };
            out.insert(alias, words.into());
        }
    });
    out.sort_keys();
    out
}

/// Every command below `c`, with its words, parents first.
fn walk(c: &clap::Command, words: &str, each: &mut impl FnMut(&str, &clap::Command)) {
    for sub in c.get_subcommands().filter(|s| s.get_name() != "help") {
        let words = if words.is_empty() { sub.get_name().to_string() } else { format!("{words} {}", sub.get_name()) };
        each(&words, sub);
        walk(sub, &words, each);
    }
}

/// The commands that print something of their own: those with no subcommands, and those that run
/// without one (`art`, `sets`).
fn commands() -> Vec<String> {
    let mut out = Vec::new();
    walk(&crate::Cli::command(), "", &mut |words, c| {
        if !c.has_subcommands() || !c.is_subcommand_required_set() {
            out.push(words.to_string());
        }
    });
    out.sort();
    out
}

/// Every command says what it prints with `--json`, once, and no command that's gone does.
#[test]
fn every_command_says_what_it_prints() {
    let commands = commands();
    let declared: Vec<&str> = inventory::iter::<Declared>().map(|d| d.command).collect();
    let mut missing: Vec<&str> = commands.iter().map(String::as_str).filter(|c| !declared.contains(c)).collect();
    missing.sort();
    let gone: Vec<&str> = declared.iter().copied().filter(|d| !commands.iter().any(|c| c == d)).collect();
    let mut twice: Vec<&str> = declared.clone();
    twice.sort();
    twice.dedup();
    let repeated = declared.len() - twice.len();
    assert!(
        missing.is_empty() && gone.is_empty() && repeated == 0,
        "say what a command prints with `json_output!` beside it. Missing: {missing:?}. Gone: {gone:?}. \
         Declared twice: {repeated}"
    );
}

/// docs/cli.schema.json is what the commands' types make. When one changes, write it again.
#[test]
#[cfg_attr(
    not(all(feature = "account", feature = "peers")),
    ignore = "docs/cli.schema.json describes the default build, which has the account and peers commands"
)]
fn the_cli_schema_in_docs_is_current() {
    let mut text = serde_json::to_string_pretty(&made()).unwrap();
    text.push('\n');
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(FILE);
    if std::env::var_os("LOCALLIBRARY_BLESS").is_some_and(|v| v == "1") {
        return std::fs::write(&path, text).unwrap();
    }
    let kept = std::fs::read_to_string(&path).unwrap_or_default();
    assert!(kept == text, "{FILE} is out of date: a command's --json output changed. Write it again with\n  {RERUN}");
}

/// The file is a schema the validator takes, its definitions all named once, and each command's
/// document checks what it prints.
#[test]
fn the_cli_schema_checks_documents() {
    let schema = made();
    let defs = schema["$defs"].as_object().unwrap();
    let numbered: Vec<&String> = defs.keys().filter(|k| k.ends_with(|c: char| c.is_ascii_digit())).collect();
    assert!(numbered.is_empty(), "types sharing a schema name: {numbered:?}");
    let check = |pointer: &str, v: Value| {
        let s = json!({ "$ref": format!("#{}", pointer.replace(' ', "%20")), "$defs": defs, "commands": schema["commands"] });
        jsonschema::validator_for(&s).unwrap().is_valid(&v)
    };
    let error = json!({
        "schema": SCHEMA,
        "error": { "kind": "usage", "reason": null, "fields": {}, "actions": [], "message": "no" },
        "outcome": "error",
    });
    let s = json!({ "$ref": "#/error", "$defs": defs, "error": schema["error"] });
    let errors = jsonschema::validator_for(&s).unwrap();
    assert!(errors.is_valid(&error));
    assert!(!errors.is_valid(&json!({ "error": error["error"], "outcome": "error" })), "without schema");
    assert!(!errors.is_valid(&json!({ "schema": SCHEMA, "error": {}, "outcome": "error" })), "without kind");
    assert!(check("/commands/drive ls", json!({ "schema": SCHEMA, "result": [] })));
    assert!(!check("/commands/drive ls", json!({ "result": [] })));
    assert!(!check("/commands/tui", json!({ "schema": SCHEMA })), "the player prints only errors");
}

/// No command's document takes a value without the current `schema`, whatever else it holds: a
/// bare value, `result` alone, or an older version beside it.
#[hegel::test(test_cases = 300)]
fn prop_documents_take_only_the_current_schema(tc: hegel::TestCase) {
    use hegel::generators as gs;
    static MADE: LazyLock<Value> = LazyLock::new(made);
    let commands: Vec<&String> = MADE["commands"].as_object().unwrap().keys().collect();
    let command = tc.draw(gs::sampled_from(&commands[..]));
    let s = json!({ "$ref": format!("#/commands/{}", command.replace(' ', "%20")), "$defs": MADE["$defs"], "commands": MADE["commands"] });
    let documents = jsonschema::validator_for(&s).unwrap();
    let results = [json!([]), json!({}), Value::Null, json!("")];
    for result in &results {
        let older = json!({ "schema": SCHEMA - 1, "result": result });
        for value in [result.clone(), json!({ "result": result }), older] {
            assert!(!documents.is_valid(&value), "{command} took {value}");
        }
    }
}

/// A value of an object type gets `schema` beside its fields, a list goes under `result`, and
/// one of several is each as it's printed.
#[test]
fn documents_are_values_as_printed() {
    let defs: Map<String, Value> = serde_json::from_value(json!({
        "Info": { "type": "object", "properties": { "name": { "type": "string" } } },
        "Reads": { "anyOf": [{ "$ref": "#/$defs/Info" }, { "type": "array", "items": { "$ref": "#/$defs/Info" } }] },
    }))
    .unwrap();
    let info = json!({ "$ref": "#/$defs/Info" });
    assert_eq!(
        document(&defs, &info),
        json!({ "allOf": [info], "properties": { "schema": { "const": SCHEMA } }, "required": ["schema"] })
    );
    let list = json!({ "type": "array" });
    assert_eq!(document(&defs, &list)["properties"]["result"], list);
    let reads = document(&defs, &json!({ "$ref": "#/$defs/Reads" }));
    assert_eq!(reads["anyOf"][0], document(&defs, &info));
    assert_eq!(reads["anyOf"][1]["required"], json!(["schema", "result"]));
    assert_eq!(document(&defs, &Value::Bool(false)), Value::Bool(false));
    let any = document(&defs, &Value::Bool(true));
    assert_eq!(any["anyOf"][0]["required"], json!(["schema"]));
    assert_eq!(any["anyOf"][1]["required"], json!(["schema", "result"]));
    assert_eq!(document(&defs, &json!({ "description": "Anything." })), any);
}

/// A type that reads only the fields it names still takes `schema` beside them when printed.
#[test]
fn documents_take_fields_their_types_do_not_read() {
    let mut defs = json!({ "Set": { "type": "object", "properties": { "a": { "additionalProperties": false } }, "additionalProperties": false } });
    open(&mut defs);
    assert_eq!(defs, json!({ "Set": { "type": "object", "properties": { "a": {} } } }));
}
