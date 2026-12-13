//! What locallibrary reads from a drive's records, the vault or a plugin's answer refuses a key it
//! doesn't know, naming it, as a sidecar request does: a misspelled key is never left out while the
//! rest is read. A drive's `state.json` is the exception: an older locallibrary reads a newer one's.

use std::fs;

use hegel::TestCase;
use hegel::generators as gs;
use schemars::JsonSchema;
use schemars::generate::SchemaSettings;
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::{Map, Value, json};
use uuid::Uuid;

use crate::common;
use crate::schema;
use locallibrary::device::Device;
use locallibrary::edit;
use locallibrary::hash::Hash;
use locallibrary::vault::Vault;

/// The key nothing has.
const UNKNOWN: &str = "zzUnknown";

/// The keys of parts left open because they're read as something open too: a drive's `state.json`
/// (`hardware`, `lineage`), whose newer keys an older locallibrary reads, and the plugin protocol's
/// messages (a mix's `track`, a set's `recording_record`), where a side may ignore a key a patch
/// version adds.
const OPEN_ELSEWHERE: [&str; 4] = ["hardware", "lineage", "track", "recording_record"];

/// A string for a field: a UUID, a time or a hash where the schema asks for one.
fn string(tc: &TestCase, _key: &str, s: &Map<String, Value>) -> String {
    match (s.get("format").and_then(Value::as_str), s.get("pattern")) {
        (Some("uuid"), _) => Uuid::from_u128(tc.draw(gs::integers::<u128>().max_value(3))).to_string(),
        (Some("date-time"), _) => "2026-12-10T12:00:00Z".into(),
        (_, Some(_)) => Hash::of(&[tc.draw(gs::integers::<u8>())]).to_hex(),
        _ => tc.draw(gs::sampled_from(&["", "Main", "Sets/Friday", "/Contents/a.mp3"][..])).to_string(),
    }
}

/// Where each object in `v` is, as JSON pointers.
fn objects(v: &Value, at: &str, out: &mut Vec<String>) {
    match v {
        Value::Object(m) => {
            out.push(at.to_string());
            for (k, v) in m {
                objects(v, &format!("{at}/{}", k.replace('~', "~0").replace('/', "~1")), out);
            }
        }
        Value::Array(list) => list.iter().enumerate().for_each(|(i, v)| objects(v, &format!("{at}/{i}"), out)),
        _ => {}
    }
}

/// A `T` drawn from its schema reads back as itself, and a key it doesn't have, put in any of its
/// objects, is refused naming the key, or kept (a map's entry): never left out.
fn never_left_out<T: DeserializeOwned + Serialize + JsonSchema>(tc: &TestCase) {
    let name = std::any::type_name::<T>();
    let root = SchemaSettings::draft2020_12().for_deserialize().into_generator().into_root_schema_for::<T>().to_value();
    let drawn = schema::draw(tc, &root, &root, "", 0, &string);
    let read = serde_json::from_value::<T>(drawn);
    tc.assume(read.is_ok());
    let written = serde_json::to_value(read.unwrap()).unwrap();
    let again = serde_json::from_value::<T>(written.clone()).unwrap_or_else(|e| panic!("{name}: {e}\n{written:#}"));
    assert_eq!(serde_json::to_value(again).unwrap(), written, "{name} reads back as itself");
    let mut at = Vec::new();
    objects(&written, "", &mut at);
    for p in at.into_iter().filter(|p| !p.split('/').any(|key| OPEN_ELSEWHERE.contains(&key))) {
        let mut doc = written.clone();
        doc.pointer_mut(&p).and_then(Value::as_object_mut).unwrap().insert(UNKNOWN.into(), json!(0));
        match loclib_plugin::params::<T>(doc.clone()) {
            Ok(kept) => {
                let kept = serde_json::to_string(&kept).unwrap();
                assert!(kept.contains(UNKNOWN), "{name}: {UNKNOWN} at {p:?} was left out\n{doc:#}");
            }
            // An enum given as `{"variant": ...}` takes one key, and serde can't say which is the
            // other.
            Err(e) => assert!(
                e.message.contains(UNKNOWN) || e.message.ends_with("expected map with a single key"),
                "{name} at {p:?}: {}",
                e.message
            ),
        }
    }
}

/// An edit and what it's made of, the journal of them, a provider's metadata, a drive's records
/// and the vault's files.
#[hegel::test(test_cases = 400)]
fn prop_a_key_nothing_has_is_refused_by_name_or_kept(tc: TestCase) {
    use locallibrary::*;
    let checks: &[fn(&TestCase)] = &[
        never_left_out::<edit::journal::JournalEntry>,
        never_left_out::<edit::Edit>,
        never_left_out::<query::TrackSelector>,
        never_left_out::<model::TrackFields>,
        never_left_out::<cue_edit::CueChange>,
        never_left_out::<tags::TagChange>,
        never_left_out::<analysis_edit::NewAnalysis>,
        never_left_out::<loclib_plugin::TrackMetadata>,
        never_left_out::<plugin::AccountId>,
        never_left_out::<pack::PackRecord>,
        never_left_out::<collection_export::CollectionExportRecord>,
        never_left_out::<undo_copy::UndoCopyInfo>,
        never_left_out::<offsite::CopyRecord>,
        never_left_out::<artwork::EmbedUndoCopy>,
        never_left_out::<vault::Snapshot>,
        never_left_out::<Vec<vault::ExportRecord>>,
        never_left_out::<vault::DriveRecord>,
        never_left_out::<vault::SnapshotLabel>,
        never_left_out::<vault::PrunedSnapshot>,
        never_left_out::<vault::prefs::VaultPrefs>,
        never_left_out::<settings::SettingsProfile>,
        never_left_out::<settings::transfer::SettingsExport>,
        never_left_out::<equipment::Remembered>,
        never_left_out::<smart::SmartPlaylists>,
        never_left_out::<sets::SetBook>,
        never_left_out::<mix::prefs::MixPrefs>,
        never_left_out::<mix::MixReport>,
        never_left_out::<mix::report::SavedReport>,
        never_left_out::<profile::ProfilePrefs>,
        never_left_out::<view::View>,
    ];
    tc.draw(gs::sampled_from(checks))(&tc);
}

/// A misspelled key in an edit the journal holds is refused, naming the key and the journal, rather
/// than the edit replaying without it.
#[test]
fn a_journals_misspelled_key_is_refused_naming_it_and_the_file() {
    let dir = tempfile::tempdir().unwrap();
    let root = common::bigger_drive(dir.path(), "Main");
    let d = Device::open_export(&root).unwrap();
    let file = d.state_dir().join("edits.json");
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    let edit = json!({ "op": "delete_playlist", "playlist": "Old", "with_trakcs": true });
    let entry = json!({ "at": "2026-12-10T12:00:00Z", "edits": [edit], "changes": ["delete playlist Old"] });
    fs::write(&file, json!({ "version": 2, "entries": [entry] }).to_string()).unwrap();
    let e = edit::journal::list(&d).unwrap_err().to_string();
    assert!(e.contains("unknown field `with_trakcs`") && e.contains(&file.display().to_string()), "{e}");
}

/// A key the vault's files or a drive's records don't have is refused, naming it and the file. A
/// drive's identity, which goes between computers, still reads a newer locallibrary's.
#[test]
fn a_vault_or_drive_record_with_a_key_it_doesnt_have_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
    let file = vault.root().join("labels.json");
    let label = json!({ "name": "Friday", "snapshot": Hash::of(b"x"), "created": "2026-12-10T12:00:00Z" });
    fs::write(&file, json!([label]).to_string()).unwrap();
    assert_eq!(vault.labels().unwrap().len(), 1);
    let mut unknown = label;
    unknown["snapshot_hash"] = json!(true);
    fs::write(&file, json!([unknown]).to_string()).unwrap();
    let e = vault.labels().unwrap_err().to_string();
    assert!(e.contains("unknown field `snapshot_hash`") && e.contains("labels.json"), "{e}");

    let root = common::bigger_drive(dir.path(), "Main");
    let mut d = Device::open_export(&root).unwrap();
    d.adopt(None).unwrap();
    let pack = d.state_dir().join("pack.json");
    fs::write(&pack, r#"{"packed": [], "source_name": "Main"}"#).unwrap();
    let e = locallibrary::pack::record(&d).unwrap_err().to_string();
    assert!(e.contains("unknown field `packed`") && e.contains("pack.json"), "{e}");

    let state = d.state_dir().join("state.json");
    let mut newer: Value = serde_json::from_slice(&fs::read(&state).unwrap()).unwrap();
    newer["from_a_newer_version"] = json!(1);
    fs::write(&state, newer.to_string()).unwrap();
    assert_eq!(Device::open_export(&root).unwrap().state().unwrap().id, d.state().unwrap().id);
}

/// A request for art takes one track or several, not both or neither, and names a key it doesn't
/// take, as a request of one shape does.
#[test]
fn a_request_for_art_names_a_key_it_doesnt_take() {
    use locallibrary::api::ArtworkRequest;
    let read = loclib_plugin::params::<ArtworkRequest>;
    assert!(matches!(read(json!({ "drive": "A", "track": 1 })), Ok(ArtworkRequest::One { track: 1, .. })));
    assert!(matches!(read(json!({ "drive": "A", "tracks": [1, 2] })), Ok(ArtworkRequest::Many { .. })));
    let e = read(json!({ "drive": "A", "trak": 1 })).unwrap_err();
    assert_eq!(e.data.unwrap().fields["path"], "trak");
    for neither in [json!({ "drive": "A" }), json!({ "drive": "A", "track": 1, "tracks": [1] })] {
        let e = read(neither).unwrap_err();
        assert!(e.message.ends_with("give `track` or `tracks`, one of them"), "{}", e.message);
    }
}
