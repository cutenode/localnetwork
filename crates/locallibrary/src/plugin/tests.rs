use super::*;
use loclib_model::test_util::track;

/// Tracks found through one map are the ones finding each in the library finds, a repeated id
/// its first track, and an id no track has fails it, naming the first such.
#[hegel::test(test_cases = 200)]
fn prop_tracks_named_are_those_the_library_finds(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let tracks: Vec<u32> = tc.draw(gs::vecs(gs::integers::<u32>().min_value(1).max_value(6)).max_size(8));
    let library = Library {
        tracks: tracks
            .iter()
            .enumerate()
            .map(|(i, &id)| track(id, "A", &i.to_string(), &format!("/{i}.mp3")))
            .collect(),
        ..Library::default()
    };
    let ids: Vec<u32> = tc.draw(gs::vecs(gs::integers::<u32>().min_value(1).max_value(7)).max_size(6));
    let each: Result<Vec<&Track>> =
        ids.iter().map(|&id| library.track(id).ok_or_else(|| Error::no_track(id))).collect();
    let text = |r: Result<Vec<&Track>>| {
        r.map(|t| t.iter().map(|t| t.title.clone()).collect::<Vec<_>>()).map_err(|e| e.to_string())
    };
    assert_eq!(text(tracks_named(&library, &ids)), text(each));
}

/// For any settings kept for the host and for plugins (as a settings import keeps them), they're
/// read back as they were kept, each plugin's by its id in order; one plugin's that can't be read
/// fails reading them all, naming its file, and the host's can't be kept where a file is in the
/// plugins' folder's place.
#[hegel::test(test_cases = 30)]
fn prop_settings_kept_are_read_back_or_fail_naming_the_file(tc: hegel::TestCase) {
    use crate::vault::Vault;
    use hegel::generators::{self as gs, Generator};
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path()).unwrap();
    let value = || gs::integers::<i64>().map(Value::from);
    let host: IndexMap<String, Value> = tc
        .draw(gs::vecs(gs::tuples!(gs::from_regex("[a-z]{1,4}").fullmatch(true), value())).max_size(3))
        .into_iter()
        .collect();
    save_host_settings(&vault, &host).unwrap();
    assert_eq!(host_settings(Some(&vault)), host);
    let ids: Vec<String> =
        tc.draw(gs::vecs(gs::sampled_from(vec!["a".to_string(), "b".into(), "c".into()])).max_size(3));
    let mut expected: IndexMap<String, IndexMap<String, Value>> = IndexMap::new();
    for id in &ids {
        let kept: IndexMap<String, Value> = [("n".to_string(), Value::from(id.len()))].into_iter().collect();
        save_settings(&vault, id, &kept).unwrap();
        expected.insert(id.clone(), kept);
    }
    expected.sort_keys();
    assert_eq!(all_saved_settings(&vault).unwrap(), expected);
    if let Some(id) = ids.first() {
        let file = vault.root().join("plugins").join(id).join("settings.json");
        std::fs::write(&file, "damaged").unwrap();
        let e = all_saved_settings(&vault).unwrap_err();
        assert!(e.to_string().contains(&file.display().to_string()), "{e}");
    }
    std::fs::remove_dir_all(vault.root().join("plugins")).unwrap();
    std::fs::write(vault.root().join("plugins"), "").unwrap();
    assert!(save_host_settings(&vault, &host).is_err());
}

/// For any text in a record a plugin writes, the record as it's shown to the user has no control
/// character but its line breaks and no bidirectional text mark, each written as an escape
/// instead, and is the record's JSON as it is when there's none.
#[hegel::test(test_cases = 200)]
fn prop_a_record_is_shown_without_what_could_hide_it(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let tricky = gs::sampled_from(vec!['\u{1b}', '\u{9b}', '\u{7f}', '\u{202e}', '\u{2066}', '\u{200f}', 'a', '\n']);
    let mut title: String = tc.draw(gs::text().max_size(8));
    title.extend(tc.draw(gs::vecs(tricky).max_size(4)));
    let record = serde_json::json!({ "$type": "fm.plyr.track", "title": title });
    let write = RecordWrite {
        plugin: "Echo".into(),
        account: "@dj.example.com".into(),
        collection: "fm.plyr.track".into(),
        rkey: None,
        swap: None,
        record: record.clone(),
    };
    let shown = write.shown();
    let hiding = |c: char| {
        (c.is_control() && c != '\n')
            || matches!(c, '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
    };
    assert!(!shown.chars().any(hiding), "{shown:?}");
    let pretty = serde_json::to_string_pretty(&record).unwrap();
    if !pretty.chars().any(hiding) {
        assert_eq!(shown, pretty);
    }
    for c in pretty.chars().filter(|c| hiding(*c)) {
        assert!(shown.contains(&format!("\\u{:04x}", c as u32)), "{c:?} in {shown:?}");
    }
}

/// Of a plugin's settings, its own follow the user to another computer, by its manifest: not a
/// folder, a file or a secret, nor ever its schedules' and services' switches, the capabilities
/// agreed to here, even one declared under such a name. One it doesn't
/// declare, and text of a plugin that isn't here (which could be a folder), can't be told.
#[test]
fn only_a_plugins_own_settings_travel() {
    use super::settings::{Travels, travels};
    let undo_copy = include_str!("../../../../plugins/rekordbox-backup/locallibrary-plugin.json");
    let mut manifest = Manifest::parse(undo_copy).unwrap();
    let kinds = ["string", "number", "boolean", "enum", "file", "directory", "secret"];
    let declared = |key: &str, kind: &str| {
        serde_json::from_value(serde_json::json!({ "key": key, "title": key, "type": kind })).unwrap()
    };
    manifest.contributes.settings = kinds.map(|kind| declared(kind, kind)).into();
    manifest.contributes.settings.push(declared("schedules.backup", "boolean"));
    let of = |key: &str, manifest| travels(key, &true.into(), manifest);
    for key in ["string", "number", "boolean", "enum"] {
        assert_eq!(of(key, Some(&manifest)), Travels::Yes, "{key}");
    }
    for key in ["file", "directory", "secret"] {
        assert_eq!(of(key, Some(&manifest)), Travels::No, "{key}");
    }
    assert_eq!(of("gone", Some(&manifest)), Travels::Unknown);
    for m in [Some(&manifest), None] {
        for key in ["schedules.backup", "services.watch", "capabilities.collection:sign-in"] {
            assert_eq!(of(key, m), Travels::No, "{key}");
        }
    }
    for (value, want) in [
        (true.into(), Travels::Yes),
        (3.into(), Travels::Yes),
        ("/Volumes/Backups".into(), Travels::Unknown),
        (serde_json::json!(["/"]), Travels::Unknown),
        (serde_json::json!({ "to": "/" }), Travels::Unknown),
    ] {
        assert_eq!(travels("destination", &value, None), want, "{value}");
    }
}

/// Whether one of a plugin's settings follows the user to another computer is what its manifest
/// says of it: its own settings do, but not a folder, a file or a secret, nor ever its schedules'
/// and services' switches or the capabilities agreed to here, whatever it declares them as. One it
/// doesn't declare can't be told, nor can anything but a switch or a number of a plugin that isn't
/// here. Of a plugin's settings, those that follow are exactly the ones that go.
#[hegel::test(test_cases = 300)]
fn prop_a_setting_follows_the_user_as_its_manifest_says(tc: hegel::TestCase) {
    use super::settings::{Travels, travels};
    use hegel::generators as gs;
    let backup = include_str!("../../../../plugins/rekordbox-backup/locallibrary-plugin.json");
    let mut manifest = Manifest::parse(backup).unwrap();
    // Each setting is named for its type, so its key says how it's declared.
    let kinds = ["string", "number", "boolean", "enum", "file", "directory", "secret"];
    let this_computers = ["schedules.backup", "services.watch", "capabilities.collection:sign-in"];
    let declared: Vec<&str> =
        tc.draw(gs::subsequences(kinds.iter().chain(&this_computers).copied().collect::<Vec<_>>()));
    let declare = |key: &str| {
        let kind = if kinds.contains(&key) { key } else { "boolean" };
        serde_json::from_value(serde_json::json!({ "key": key, "title": key, "type": kind })).unwrap()
    };
    manifest.contributes.settings = declared.iter().map(|k| declare(k)).collect();
    let keys: Vec<&str> = kinds.iter().chain(&this_computers).chain(&["gone"]).copied().collect();
    let values: Vec<Value> = vec![
        true.into(),
        3.into(),
        "/Volumes/Backups".into(),
        serde_json::json!(["/"]),
        serde_json::json!({ "to": "/" }),
    ];
    let settings: Vec<(&str, Value)> =
        tc.draw(gs::vecs(gs::tuples!(gs::sampled_from(keys), gs::sampled_from(values))).max_size(6));
    for (key, value) in &settings {
        let is_this_computers = this_computers.contains(key);
        let with = match *key {
            _ if is_this_computers => Travels::No,
            k if !declared.contains(&k) => Travels::Unknown,
            "file" | "directory" | "secret" => Travels::No,
            _ => Travels::Yes,
        };
        assert_eq!(travels(key, value, Some(&manifest)), with, "{key} {value} declared {declared:?}");
        let without = match is_this_computers {
            true => Travels::No,
            false if value.is_boolean() || value.is_number() => Travels::Yes,
            false => Travels::Unknown,
        };
        assert_eq!(travels(key, value, None), without, "{key} {value}");
    }
    // The app hosts no plugin here, so it goes by what a plugin that isn't here may take.
    let all: IndexMap<String, Value> = settings.into_iter().map(|(k, v)| (k.to_string(), v)).collect();
    let portable = portable_of("rekordbox-backup", &all);
    let going: IndexMap<String, Value> =
        all.iter().filter(|(k, v)| travels(k, v, None) == Travels::Yes).map(|(k, v)| (k.clone(), v.clone())).collect();
    assert_eq!(portable, going, "{all:?}");
}
