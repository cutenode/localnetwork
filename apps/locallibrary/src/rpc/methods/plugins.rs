//! `plugins.*`: the plugins locallibrary has and their settings, and what each family of hooks adds
//! (see loclib-plugin's `hooks`), registered from a module of its own. Their plans are kept apart
//! from locallibrary's own (see [`super::super::Plans::plugins`]).

mod analysis;
mod analyzers;
mod checks;
mod commands;
mod destinations;
mod exporters;
mod importers;
mod operations;
mod panels;
mod providers;
mod roles;
mod sources;

use loclib_plugin::Context;
use schemars::JsonSchema;
use serde::Deserialize;
use serde_json::Value;

use super::Registry;
use crate::plugins::{Described, Listed, Secrets, Settings, host, left_out};

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct PluginRef {
    /// The plugin's id.
    pub(super) plugin: String,
}

/// Where the user is, for a plugin's command or operation.
#[derive(Default, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct PluginContext {
    /// A library's name, or a drive's mount path, name or id prefix. An operation needs one.
    #[serde(default)]
    drive: Option<String>,
    /// The playlist they're on, as `playlists.tree` names it.
    #[serde(default)]
    playlist: Option<String>,
    /// The tracks they chose, by id.
    #[serde(default)]
    tracks: Vec<u32>,
    /// The set they're on, by id (`sets.list`).
    #[serde(default)]
    set: Option<String>,
}

impl From<PluginContext> for Context {
    fn from(c: PluginContext) -> Context {
        Context { drive: c.drive, playlist: c.playlist, tracks: c.tracks, set: c.set, ..Context::default() }
    }
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct SetPluginSetting {
    plugin: String,
    key: String,
    /// Of the setting's type (a secret's, text: kept in the system's keychain and never
    /// answered; a service's switch, `services.<name>`, true or false); `null` (or left out)
    /// puts it back to its default, or forgets a secret.
    #[serde(default)]
    value: Option<Value>,
}

pub(super) fn register(r: &mut Registry) {
    r.read("plugins.list", |c, _: locallibrary::api::NoParams| {
        let plugins = host()?;
        let store = c.existing()?;
        let listed = |m| Listed::of(m, plugins, store.as_ref());
        let left_out = left_out().iter().map(|(m, why)| Listed { left_out: Some(why.clone()), ..listed(m) });
        Ok(plugins.manifests().map(listed).chain(left_out).collect::<Vec<_>>())
    })
    .quick();
    r.read("plugins.describe", |c, req: PluginRef| Ok(Described::of(&req.plugin, host()?, c.existing()?.as_ref())?))
        .quick();
    r.read("plugins.settings", |c, req: PluginRef| {
        let store = c.existing()?;
        let settings = host()?.settings(&req.plugin, store.as_ref())?;
        let secrets = Secrets::of(host()?, &req.plugin, store.as_ref())?;
        Ok(Settings { plugin: req.plugin, settings, secrets })
    })
    .quick();
    r.immediate("plugins.settings.set", |c, req: SetPluginSetting| {
        let store = c.store()?;
        let value = req.value.filter(|v| !v.is_null());
        let settings = crate::plugins::schedules::set_setting(host()?, &req.plugin, &store, &req.key, value)?;
        // A service turned on starts now, one turned off stops.
        if req.key.starts_with(locallibrary::plugin::SERVICES) {
            host()?.run_services(Some(&store));
        }
        let secrets = Secrets::of(host()?, &req.plugin, Some(&store))?;
        Ok(Settings { plugin: req.plugin, settings, secrets })
    })
    .keeps_cache();
    // Each family's, in the order the contract lists them (a family's placed as loclib-plugin's
    // `hooks` says).
    analysis::register(r);
    commands::register(r);
    destinations::register(r);
    operations::register(r);
    panels::register(r);
    exporters::register(r);
    importers::register(r);
    analyzers::register(r);
    checks::register(r);
    providers::register(r);
    roles::register(r);
    sources::register(r);
}
