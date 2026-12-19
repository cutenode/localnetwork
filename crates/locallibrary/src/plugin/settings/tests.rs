use std::sync::Arc;

use serde_json::json;

use super::*;
use crate::plugin::{Launch, Options, PluginSpec, Reads};
use crate::progress::Ctx;

struct NoReads;

impl Reads for NoReads {
    fn read(&self, _: &str, _: Value, _: &Ctx<'_>) -> Result<Value, crate::api::RpcFailure> {
        unreachable!("never started")
    }
}

/// A host for the plugin `manifest` (`id`, `name`, `version` and `protocol` filled in), never
/// started.
fn host(manifest: Value) -> Plugins {
    let mut m = json!({ "id": "sender", "name": "Sender", "version": "0.1.0", "protocol": "^0.3" });
    m.as_object_mut().unwrap().extend(manifest.as_object().unwrap().clone());
    let launch = Launch { program: "nothing".into(), args: Vec::new(), env_remove: Vec::new() };
    let spec = PluginSpec::built_in(&m.to_string(), launch).unwrap();
    Plugins::new(vec![spec], Arc::new(NoReads), Options::default()).unwrap()
}

/// Only a folder the user saved in one of a plugin's `directory` settings is one it may send files
/// from: never a manifest's default (which `Manifest::validate` refuses, but a manifest built in
/// isn't checked as it runs), nor a relative path, nor anything without a store.
#[test]
fn only_a_folder_the_user_saved_is_chosen() {
    let plugins = host(json!({ "contributes": { "settings": [
        { "key": "to", "title": "To", "type": "directory", "default": "/" },
        { "key": "near", "title": "Near", "type": "directory" },
    ] } }));
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open_or_init(dir.path().join("store")).unwrap();
    let plugin = &plugins.slot("sender").unwrap().plugin;
    assert_eq!(plugin.chosen_folders(Some(&store)), Vec::<PathBuf>::new(), "the manifest's default was chosen");
    let to = dir.path().join("chosen");
    plugins.set_setting("sender", &store, "to", Some(json!(to))).unwrap();
    plugins.set_setting("sender", &store, "near", Some(json!("chosen"))).unwrap();
    assert_eq!(plugin.chosen_folders(Some(&store)), [to]);
    assert_eq!(plugin.chosen_folders(None), Vec::<PathBuf>::new());
}
