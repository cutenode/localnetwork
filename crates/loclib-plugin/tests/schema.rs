//! manifest.schema.json beside the crate: the JSON Schema of `locallibrary-plugin.json`, made from
//! [`Manifest`] as it's read (a field with a default may be left out).

use std::path::{Path, PathBuf};

use loclib_plugin::Manifest;
use schemars::generate::SchemaSettings;
use serde_json::{Value, json};

const ECHO: &str = include_str!("../examples/echo/locallibrary-plugin.json");

fn path() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("manifest.schema.json")
}

/// A manifest saying who it is, with `rest`'s keys besides.
fn with(rest: Value) -> Value {
    let mut m = json!({ "id": "demo", "name": "Demo", "version": "0.1.0", "protocol": "^0.3" });
    m.as_object_mut().unwrap().extend(rest.as_object().unwrap().clone());
    m
}

/// Capabilities as a manifest asks for them, each with a reason.
fn asking(names: &[&str]) -> Value {
    names.iter().map(|name| json!({ "capability": name, "reason": "R" })).collect()
}

/// manifest.schema.json is what `Manifest` makes. When the manifest changes, regenerate it: run
/// this test with `LOCALLIBRARY_BLESS=1`.
#[test]
fn the_manifest_schema_beside_the_crate_is_current() {
    let mut schema =
        SchemaSettings::draft2020_12().for_deserialize().into_generator().into_root_schema_for::<Manifest>();
    schema.insert("$id".into(), "manifest.schema.json".into());
    schema.insert("title".into(), "locallibrary-plugin.json".into());
    schema.insert(
        "description".into(),
        "A locallibrary plugin's manifest as its author writes it: who the plugin is, what it may call back \
         for and why, and what it adds. Keys it doesn't list are allowed, so an older locallibrary reads a \
         newer plugin's manifest. `Manifest::validate` in loclib-plugin checks the rest: names, versions, \
         schemas that compile, reasons that aren't blank and what needs a capability."
            .into(),
    );
    let mut made = serde_json::to_string_pretty(&schema).expect("serialisable");
    made.push('\n');
    let kept = std::fs::read_to_string(path()).unwrap_or_default();
    if made != kept && std::env::var_os("LOCALLIBRARY_BLESS").is_some_and(|v| v == "1") {
        std::fs::write(path(), made).unwrap();
        return;
    }
    assert!(
        made == kept,
        "crates/loclib-plugin/manifest.schema.json is out of date: the manifest changed. Regenerate it with \
         `LOCALLIBRARY_BLESS=1 cargo test -p loclib-plugin --test schema`"
    );
}

/// The schema takes manifests as their authors write them: the example (with its `$schema`), a
/// newer plugin's with keys this locallibrary doesn't know (which `Manifest::parse` leaves out),
/// flags, `net:` and `exec:` capabilities and an `atmosphere:write:` one with its Lexicon. It refuses
/// a capability that isn't one, one without a reason, a program's name longer than
/// `Manifest::validate` takes, a record type given as a pattern, and a manifest without its id.
#[test]
fn the_schema_takes_manifests_as_written() {
    let schema: Value = serde_json::from_str(&std::fs::read_to_string(path()).unwrap()).unwrap();
    let validator = jsonschema::validator_for(&schema).unwrap();
    let problems = |json: &Value| -> Vec<String> { validator.iter_errors(json).map(|e| e.to_string()).collect() };
    assert_eq!(problems(&serde_json::from_str(ECHO).unwrap()), Vec::<String>::new());
    let newer = with(json!({
        "colour": "red",
        "contributes": {
            "commands": [{ "name": "c", "title": "C", "mode": "headless", "icon": "star" }],
            "widgets": [{ "name": "w" }],
        },
    }));
    Manifest::parse(&newer.to_string()).unwrap().validate().unwrap();
    assert_eq!(problems(&newer), Vec::<String>::new());
    let flagged = with(json!({ "flag": "youtubeDestination", "kill_switch": "pauseMusicbrainzLookups" }));
    assert_eq!(problems(&flagged), Vec::<String>::new());
    let net = with(json!({ "capabilities": asking(&["net:example.com", "net:*.archive.org", "exec:ffmpeg"]) }));
    assert_eq!(problems(&net), Vec::<String>::new());
    for (length, takes) in [(64, true), (65, false)] {
        let exec = with(json!({ "capabilities": asking(&[&format!("exec:{}", "f".repeat(length))]) }));
        let valid = Manifest::parse(&exec.to_string()).is_ok_and(|m| m.validate().is_ok());
        assert_eq!((valid, problems(&exec).is_empty()), (takes, takes), "a program's name {length} long");
    }
    assert!(!problems(&with(json!({ "capabilities": asking(&["library:write"]) }))).is_empty());
    assert!(!problems(&with(json!({ "capabilities": ["library:read"] }))).is_empty());
    assert!(!problems(&with(json!({ "capabilities": [{ "capability": "library:read" }] }))).is_empty());
    let atmosphere = with(json!({
        "capabilities": asking(&["atmosphere:write:fm.plyr.track"]),
        "lexicons": [{ "lexicon": 1, "id": "fm.plyr.track", "defs": {} }],
    }));
    assert_eq!(problems(&atmosphere), Vec::<String>::new());
    assert!(!problems(&with(json!({ "capabilities": asking(&["atmosphere:write:*"]) }))).is_empty());
    let mut nameless = with(json!({}));
    nameless.as_object_mut().unwrap().remove("id");
    assert!(!problems(&nameless).is_empty());
}
