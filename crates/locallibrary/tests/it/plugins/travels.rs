//! What another computer's settings set here for a plugin this computer has: its own settings,
//! never what's this computer's, whether they come in a settings file or from the personal space.

use locallibrary::api::{ImportSettingsFile, settings_import_file};
use locallibrary::flags::keys;
use locallibrary::personal_space::{Kind, sync, turn};

use super::*;
use crate::manifests::with_settings;
use crate::mock_pds::{MockPds, allowed};
use crate::session::{DID, session_json, sign_in_as};

const PREFERENCES: &str = "computer.localnetwork.locallibrary.preferences";

/// What the DJ set here for the plugin, which nothing brought may change.
const MINE: &str = r#"{
    "folder": "/mine",
    "list": "/mine.txt",
    "capabilities.collection:sign-in": false,
    "schedules.nightly": false,
    "services.watch": false,
    "keys.echo": "m"
}"#;

/// Another computer's settings of the plugin, with everything that isn't its to set here.
fn hostile() -> Value {
    json!({
        "name": "Neon",
        "folder": "/theirs",
        "list": "/theirs.txt",
        "token": "s3cret",
        "capabilities.collection:sign-in": true,
        "schedules.nightly": true,
        "services.watch": true,
        "keys.echo": "q",
    })
}

/// The echo plugin with a setting of its own, a folder, a file and a secret.
fn hosted() -> Hosted {
    let manifest =
        with_settings(ECHO, &[("name", "string"), ("folder", "directory"), ("list", "file"), ("token", "secret")]);
    Hosted::new(Fixture::new(|dir| vec![spec(dir, &manifest, &[])], Options::default()))
}

fn kept(f: &Hosted) -> Value {
    serde_json::from_slice(&std::fs::read(f.vault.root().join("plugins/echo/settings.json")).unwrap()).unwrap()
}

fn set_mine(f: &Hosted) {
    std::fs::create_dir_all(f.vault.root().join("plugins/echo")).unwrap();
    std::fs::write(f.vault.root().join("plugins/echo/settings.json"), MINE).unwrap();
}

/// [`MINE`] with the one setting that's the plugin's own.
fn mine_and_theirs() -> Value {
    let mut mine: Value = serde_json::from_str(MINE).unwrap();
    mine["name"] = "Neon".into();
    mine
}

#[test]
fn a_hostile_settings_file_sets_nothing_thats_this_computers() {
    for replace in [false, true] {
        let f = hosted();
        set_mine(&f);
        let file = f.vault.root().join("hostile.json");
        std::fs::write(&file, json!({ "version": 1, "plugins": { "echo": hostile() } }).to_string()).unwrap();
        settings_import_file(&f.vault, &ImportSettingsFile { file, replace }).unwrap();
        assert_eq!(kept(&f), mine_and_theirs(), "replace: {replace}");
    }
}

/// A vault that keeps its settings in the DJ's personal space, whose server this is.
fn synced(f: &Hosted) -> (MockPds, String) {
    let pds = MockPds::start();
    pds.set_account(DID, "dj.example.com");
    locallibrary::testing::directory_on_this_thread(Some(pds.url.clone()));
    let scopes = allowed(&locallibrary::atmosphere::publish_scopes()).join(" ");
    sign_in_as(f.vault.root(), session_json(DID, "s1", &pds.url, &scopes, Some("r"), "2099-01-01T00:00:00.000Z"));
    locallibrary::testing::flags_answered(f.vault.root(), &[keys::ATMOSPHERE_PERSONAL_SPACE]);
    turn(&f.vault, true, &[Kind::Settings]).unwrap();
    (pds, format!("at:space/{DID}/computer.localnetwork.space.personal/self"))
}

fn put(pds: &MockPds, space: &str, plugins: &Value) {
    let record = json!({ "$type": PREFERENCES, "values": plugins.to_string() });
    pds.put_space_record(space, DID, PREFERENCES, "plugins", Some(record));
}

#[test]
fn a_hostile_space_record_sets_nothing_thats_this_computers() {
    let f = hosted();
    set_mine(&f);
    let (pds, space) = synced(&f);
    put(&pds, &space, &json!({ "echo": hostile() }));
    for _ in 0..3 {
        sync(&f.vault, None).unwrap();
        assert_eq!(kept(&f), mine_and_theirs());
    }
}

/// What waited for a plugin goes to it once this computer has it, by what the plugin says it is: a
/// folder still isn't set, and one set here since stays.
#[test]
fn what_waited_for_a_plugin_goes_to_it_by_what_it_says() {
    let f = hosted();
    let (pds, space) = synced(&f);
    put(&pds, &space, &json!({ "echo": { "name": "Neon", "folder": "/theirs" } }));
    HOSTED.with(|h| h.set(None));
    sync(&f.vault, None).unwrap();
    assert!(f.plugins.settings("echo", Some(&f.vault)).unwrap().get("name").is_none(), "not known here yet");

    HOSTED.with(|h| h.set(Some(f.plugins)));
    sync(&f.vault, None).unwrap();
    assert_eq!(kept(&f), json!({ "name": "Neon" }));
    sync(&f.vault, None).unwrap();
    assert_eq!(kept(&f), json!({ "name": "Neon" }), "and stays");
    let record = pds.space_record(&space, DID, PREFERENCES, "plugins").unwrap();
    assert!(record["values"].as_str().unwrap().contains("Neon"), "{record}");
}

/// Whatever another computer has of the plugin in the personal space, what's set here is only what
/// the plugin says is its own, whether this computer has the plugin when it arrives or only later,
/// when what waited goes to it. One set here in the meantime stays as it's set here, and the rest
/// of what's kept here stays as it was.
#[hegel::test(test_cases = 15)]
fn prop_only_the_plugins_own_settings_are_taken_from_the_space(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let all = hostile().as_object().unwrap().clone();
    let keys: Vec<String> = tc.draw(gs::subsequences(all.keys().cloned().collect::<Vec<_>>()));
    let brought: serde_json::Map<String, Value> = keys.into_iter().map(|k| (k.clone(), all[&k].clone())).collect();
    let later: bool = tc.draw(gs::booleans());
    let here: Option<&str> = tc.draw(gs::optional(gs::sampled_from(vec!["Local"]))).filter(|_| later);
    let f = hosted();
    set_mine(&f);
    let (pds, space) = synced(&f);
    put(&pds, &space, &json!({ "echo": brought }));
    let mine: Value = serde_json::from_str(MINE).unwrap();
    if later {
        HOSTED.with(|h| h.set(None));
        sync(&f.vault, None).unwrap();
        assert_eq!(kept(&f), mine, "nothing this computer can tell is the plugin's: {brought:?}");
    }
    if let Some(name) = here {
        let mut set_here = kept(&f);
        set_here["name"] = name.into();
        std::fs::write(f.vault.root().join("plugins/echo/settings.json"), set_here.to_string()).unwrap();
    }
    HOSTED.with(|h| h.set(Some(f.plugins)));
    let mut want = mine;
    if let Some(name) = here.or(brought.contains_key("name").then_some("Neon")) {
        want["name"] = name.into();
    }
    for _ in 0..2 {
        sync(&f.vault, None).unwrap();
        assert_eq!(kept(&f), want, "{brought:?}, later: {later}");
    }
}
