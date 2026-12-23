use std::sync::Arc;

#[cfg(feature = "account")]
use chrono::TimeDelta;
use serde_json::{Value, json};

use super::*;
#[cfg(feature = "account")]
use crate::error::Reason;
use crate::flags::keys;
use crate::plugin::{Launch, Options, PluginSpec, Reads};
use crate::progress::Ctx;

struct NoReads;

impl Reads for NoReads {
    fn read(&self, _: &str, _: Value, _: &Ctx<'_>) -> Result<Value, crate::api::RpcFailure> {
        unreachable!("never started")
    }
}

/// A host for one plugin naming `key` as its `which` (`flag` or `kill_switch`), and a vault.
fn host(which: &str, key: &str) -> (Plugins, tempfile::TempDir, Vault) {
    let manifest = json!({ "id": "held", "name": "Held", "version": "0.1.0", "protocol": "^0.3", which: key });
    let launch = Launch { program: "nothing".into(), args: Vec::new(), env_remove: Vec::new() };
    let spec = PluginSpec::built_in(&manifest.to_string(), launch).unwrap();
    let plugins = Plugins::new(vec![spec], Arc::new(NoReads), Options::default()).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path()).unwrap();
    (plugins, dir, vault)
}

/// The website's answer in `vault`, given at `at`: `key` on for everyone, or off.
#[cfg(feature = "account")]
fn answered(vault: &Vault, key: &str, on: bool, at: DateTime<Utc>) {
    let flags =
        json!([{ "key": key, "enabled": true, "signedOut": on, "everyone": on, "percentage": 0, "targeted": false }]);
    let cache = json!({ "did": null, "fetched_at": at, "last_attempt_at": at, "flags": flags });
    std::fs::write(vault.root().join(flags::CACHE_FILE), cache.to_string()).unwrap();
}

/// A plugin's flags are asked when a command first reaches it, and that answer stands until the
/// flags cache's is due again, an hour on: a flag turned on (or a kill switch turned off) lets the
/// plugin in from then, as a host that runs for days asks again, and not before. A refusal says
/// which flag, as every other flag's does.
#[cfg(feature = "account")]
#[test]
fn a_plugins_flags_are_asked_again_once_their_answer_is_due() {
    let t0 = loclib_model::timestamp::now();
    for (which, key, holding) in
        [("flag", keys::YOUTUBE_DESTINATION, false), ("kill_switch", keys::PAUSE_MUSICBRAINZ_LOOKUPS, true)]
    {
        let (plugins, _dir, vault) = host(which, key);
        let plugin = &plugins.slot("held").unwrap().plugin;
        answered(&vault, key, holding, t0);
        let refused = plugin.held_back_at(Some(&vault), t0).unwrap_err().detail();
        assert_eq!((refused.reason, refused.fields.get("flag")), (Some(Reason::Unavailable), Some(&json!(key))));
        // The website changes its mind, and the next answer says so.
        answered(&vault, key, !holding, t0 + flags::FRESH);
        let kept = t0 + flags::FRESH - TimeDelta::seconds(1);
        assert!(plugin.held_back_at(Some(&vault), kept).is_err(), "{which}: asked again before it was due");
        assert!(plugin.held_back_at(Some(&vault), t0 + flags::FRESH).is_ok(), "{which}: never asked again");
    }
}

/// What would only fail later (a schedule turned on) asks the host by the plugin's id: refused while
/// its flag is off, saying which, let through while it's on, and an id no plugin has isn't found.
#[cfg(feature = "account")]
#[test]
fn the_host_says_by_id_whether_a_plugin_is_held_back() {
    let key = keys::YOUTUBE_DESTINATION;
    let (plugins, _dir, vault) = host("flag", key);
    answered(&vault, key, false, loclib_model::timestamp::now());
    let refused = plugins.held_back("held", &vault).unwrap_err().detail();
    assert_eq!((refused.reason, refused.fields.get("flag")), (Some(Reason::Unavailable), Some(&json!(key))));
    let (plugins, _dir, vault) = host("flag", key);
    answered(&vault, key, true, loclib_model::timestamp::now());
    assert!(plugins.held_back("held", &vault).is_ok());
    let unknown = plugins.held_back("nobody", &vault);
    assert!(matches!(&unknown, Err(crate::Error::NotFound(what)) if what == "plugin \"nobody\""), "{unknown:?}");
}

/// Without a vault every flag is off: a plugin naming a `flag` is left out, one naming only a kill
/// switch isn't, and neither answer is kept, as there's no cache to say when it's due.
#[test]
fn without_a_vault_every_flag_is_off() {
    let (plugins, _dir, _) = host("flag", keys::YOUTUBE_DESTINATION);
    let plugin = &plugins.slot("held").unwrap().plugin;
    assert!(plugin.held_back_at(None, loclib_model::timestamp::now()).is_err());
    assert!(lock(&plugin.held.0).is_none());
    let (plugins, _dir, _) = host("kill_switch", keys::PAUSE_MUSICBRAINZ_LOOKUPS);
    assert!(plugins.slot("held").unwrap().plugin.held_back_at(None, loclib_model::timestamp::now()).is_ok());
}
