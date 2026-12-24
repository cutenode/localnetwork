//! Every `--json` document a test reads is checked against docs/cli.schema.json ([`check`], from
//! `Env::run`), closed: a field the schema doesn't name fails here, though a script may take one.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};

use jsonschema::error::ValidationErrorKind;
use jsonschema::{ValidationError, Validator};
use serde_json::{Value, json};

use crate::schema;

const FILE: &str = "docs/cli.schema.json";

pub(crate) static SCHEMA: LazyLock<Value> = LazyLock::new(|| {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(FILE);
    let mut doc: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    // The definitions as written, to see through a `$ref` to what it names.
    let known = json!({ "$defs": doc["$defs"].clone() });
    for (_, s) in doc["commands"].as_object_mut().unwrap() {
        close(&known, s);
    }
    close(&known, &mut doc["error"]);
    close(&known, &mut doc["version"]);
    // A plugin's command answers with whatever it likes: only the shapes inside are closed.
    close_inside(&known, &mut doc["contributed"]);
    for (_, s) in doc["$defs"].as_object_mut().unwrap() {
        close_inside(&known, s);
    }
    doc
});

/// The places the plugins every run has put their commands (see [`places`]).
static SHIPPED: LazyLock<Vec<String>> = LazyLock::new(|| {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../plugins");
    let manifests = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().path().join("locallibrary-plugin.json"));
    places(manifests.filter(|m| m.exists()))
});

/// The validators made so far, by the pointer to the document they check.
static VALIDATORS: LazyLock<Mutex<HashMap<String, Arc<Validator>>>> = LazyLock::new(Mutex::default);

/// `s`, a value's schema, takes no field it doesn't name, nor do the values inside it. An object
/// that names no fields (any JSON object, such as a plugin's params) is left to take any.
fn close(known: &Value, s: &mut Value) {
    let named = ["properties", "additionalProperties", "patternProperties", "allOf", "anyOf", "oneOf"];
    let names = named.iter().any(|k| schema::resolved(known, s).get(k).is_some());
    let Some(map) = s.as_object_mut() else { return };
    if names {
        map.entry("unevaluatedProperties").or_insert(Value::Bool(false));
    }
    close_inside(known, s);
}

/// The values `s` describes take no field their schemas don't name. `s` itself may: a definition
/// can be a part of another (a flattened struct), which names the rest.
fn close_inside(known: &Value, s: &mut Value) {
    let Some(map) = s.as_object_mut() else { return };
    for (k, v) in map.iter_mut() {
        match (k.as_str(), v) {
            ("properties", Value::Object(fields)) => fields.values_mut().for_each(|f| close(known, f)),
            ("prefixItems", Value::Array(items)) => items.iter_mut().for_each(|i| close(known, i)),
            ("items" | "additionalProperties", v) => close(known, v),
            ("allOf" | "anyOf" | "oneOf", Value::Array(parts)) => parts.iter_mut().for_each(|p| close_inside(known, p)),
            _ => {}
        }
    }
}

/// Where the plugins in `manifests` put their commands: each plugin's own group (its id), and the
/// places its commands name (`playlist import`).
fn places(manifests: impl Iterator<Item = PathBuf>) -> Vec<String> {
    let mut out = Vec::new();
    for m in manifests {
        let Ok(text) = std::fs::read_to_string(&m) else { continue };
        let Ok(manifest) = serde_json::from_str::<Value>(&text) else { continue };
        out.extend(manifest["id"].as_str().map(String::from));
        for kind in ["commands", "operations"] {
            let hooks = manifest["contributes"][kind].as_array().into_iter().flatten();
            out.extend(hooks.filter_map(|h| h["cli"].as_str().map(String::from)));
        }
    }
    out
}

/// The pointer to what the command `args` run prints: its words (`drive info` for `--json drive
/// info usb`), aliases named as the schema does, `/contributed` for one of the `plugins`', or
/// `None` for a command no one knows.
fn pointer(args: &[&str], plugins: &[String]) -> Option<String> {
    if args.contains(&"--version") {
        return Some("/version".into());
    }
    let commands = SCHEMA["commands"].as_object().unwrap();
    let aliases = SCHEMA["aliases"].as_object().unwrap();
    let named = |words: String| aliases.get(&words).and_then(Value::as_str).map_or(words, str::to_string);
    let known = |words: &str| commands.keys().any(|c| c == words || c.starts_with(&format!("{words} ")));
    let plugin = |words: &str| plugins.iter().chain(SHIPPED.iter()).any(|p| p == words);
    let contributed = Some("/contributed".to_string());
    // An option's value is passed over as any word that doesn't name a command is.
    let mut words = args.iter().filter(|a| !a.starts_with('-'));
    let first = words.find(|w| plugin(w) || known(&named(w.to_string())))?;
    if !known(&named(first.to_string())) {
        return contributed;
    }
    let mut found = named(first.to_string());
    for w in words {
        if plugin(&format!("{found} {w}")) {
            return contributed;
        }
        let longer = named(format!("{found} {w}"));
        if known(&longer) {
            found = longer;
        }
    }
    commands.contains_key(&found).then(|| format!("/commands/{found}"))
}

fn validator(pointer: &str) -> Arc<Validator> {
    let mut made = VALIDATORS.lock().unwrap();
    let v = made.entry(pointer.to_string()).or_insert_with(|| {
        let mut root = SCHEMA.clone();
        root["$ref"] = format!("#{}", pointer.replace(' ', "%20")).into();
        Arc::new(schema::options().build(&root).unwrap())
    });
    Arc::clone(v)
}

/// Each error, and for one of several shapes, why each one didn't fit, indented.
fn explained(errors: &[ValidationError<'_>], depth: usize, out: &mut String) {
    for e in errors {
        let at = e.instance_path().as_str().to_string();
        let indent = "  ".repeat(depth);
        match e.kind() {
            ValidationErrorKind::AnyOf { context } if depth < 4 => {
                out.push_str(&format!("{indent}{at}: none of {} shapes fits\n", context.len()));
                for (i, branch) in context.iter().enumerate() {
                    out.push_str(&format!("{indent}  shape {i}:\n"));
                    explained(branch, depth + 2, out);
                }
            }
            ValidationErrorKind::AnyOf { .. } => out.push_str(&format!("{indent}{at}: none of the shapes fits\n")),
            _ => out.push_str(&format!("{indent}{at}: {}\n", e.masked())),
        }
    }
}

/// Fails the test when what `args` printed on stdout (`out`) breaks the schema, if they asked for
/// `--json`, with the commands of the plugins in `manifests` too. A failed command's document is
/// checked against `error`, and a command the schema doesn't know isn't checked.
pub fn check(args: &[&str], out: &str, manifests: &[PathBuf]) {
    let help = args.iter().any(|a| matches!(*a, "help" | "--help" | "-h"));
    if !args.contains(&"--json") || help {
        return;
    }
    let dev = args.windows(2).filter(|w| w[0] == "--dev-plugin").filter_map(|w| w[1].split_once(':'));
    let manifests = manifests.iter().cloned().chain(dev.map(|(m, _)| PathBuf::from(m)));
    let pointer = pointer(args, &places(manifests));
    for doc in serde_json::Deserializer::from_str(out).into_iter::<Value>() {
        let doc = doc.unwrap_or_else(|e| panic!("{args:?} printed what isn't JSON: {e}\n{out}"));
        let failed = doc.get("error").is_some() && matches!(doc["outcome"].as_str(), Some("error" | "cancelled"));
        let Some(checked) = (if failed { Some("/error") } else { pointer.as_deref() }) else { continue };
        let v = validator(checked);
        let mut errors = String::new();
        explained(&v.iter_errors(&doc).collect::<Vec<_>>(), 0, &mut errors);
        assert!(
            errors.is_empty(),
            "{args:?} printed a document {FILE} doesn't describe at {checked}:\n{errors}{doc:#}\n\
             Say what it prints with `json_output!` (src/cli_schema.rs), then write the file again with \
             tools/regen/cli-schema.sh"
        );
    }
}

#[test]
fn a_command_is_its_words_and_aliases_are_the_names_they_stand_for() {
    let words = |args: &[&str]| pointer(args, &["echo".into(), "playlist fresh".into()]);
    assert_eq!(words(&["--json", "drive", "info", "usb"]).as_deref(), Some("/commands/drive info"));
    assert_eq!(words(&["--vault", "/v", "--json", "drive"]).as_deref(), Some("/commands/drive"));
    assert_eq!(
        words(&["--json", "collection", "--db", "/m.db", "tracks"]).as_deref(),
        Some("/commands/collection tracks")
    );
    assert_eq!(words(&["--json", "playlist", "list"]).as_deref(), Some("/commands/playlist ls"));
    assert_eq!(words(&["--json", "set", "ls"]).as_deref(), Some("/commands/sets list"));
    assert_eq!(words(&["--json", "--version"]).as_deref(), Some("/version"));
    assert_eq!(words(&["--json", "playlist", "fresh", "USB"]).as_deref(), Some("/contributed"));
    assert_eq!(words(&["--json", "echo", "playlist"]).as_deref(), Some("/contributed"));
    assert_eq!(words(&["--json", "playlist", "import", "A"]).as_deref(), Some("/contributed"), "a shipped plugin's");
    assert_eq!(words(&["--json", "not-a-command"]), None);
}

/// A document with a field the schema doesn't name fails, as one without a field it requires does.
#[test]
fn a_document_with_a_field_the_schema_does_not_name_fails() {
    let v = validator("/commands/drive ls");
    assert!(v.is_valid(&json!({ "schema": 2, "result": [] })));
    assert!(!v.is_valid(&json!({ "schema": 2, "result": [], "more": 1 })));
    assert!(!v.is_valid(&json!({ "result": [] })));
    let errors = validator("/error");
    let error = json!({ "kind": "usage", "reason": null, "fields": {}, "actions": [], "message": "no" });
    assert!(errors.is_valid(&json!({ "schema": 2, "error": error, "outcome": "error" })));
    let mut more = error.clone();
    more["more"] = 1.into();
    assert!(!errors.is_valid(&json!({ "schema": 2, "error": more, "outcome": "error" })));
}

#[test]
#[should_panic(expected = "doesn't describe")]
fn a_run_that_prints_another_shape_fails() {
    check(&["--json", "drive", "ls"], r#"{"schema": 2, "result": [], "more": 1}"#, &[]);
}

/// Of several shapes, the error says why each didn't fit.
#[test]
#[should_panic(expected = "shape 1:")]
fn a_document_of_none_of_a_commands_shapes_says_why_each_failed() {
    check(&["--json", "drive", "ls", "--known"], r#"{"schema": 2, "result": [{"more": 1}]}"#, &[]);
}
