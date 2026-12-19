//! Plugins' settings, kept in the store (`<store>/plugins/<id>/settings.json`) and handed to
//! each hook in its context; secret ones are kept apart (see [`super::secrets`]). Beside them, a
//! switch for each of a plugin's services (`services.<name>`), which no hook is given. And the
//! host's own settings for plugins, beside their folders.

use std::path::{Path, PathBuf};

use indexmap::IndexMap;
use loclib_plugin::{Capability, Setting, SettingType};
use serde_json::Value;

use super::process::Plugin;
use super::{AGREED, Plugins, SCHEDULES, SERVICES};
use crate::error::IoContext;
use crate::store::Store;
use crate::{Error, Result, fsutil};

fn file(store: &Store, plugin: &str) -> PathBuf {
    store.root().join("plugins").join(plugin).join("settings.json")
}

/// The host's own settings for plugins (which analyzer each field role is read from, when a
/// provider's candidate is picked for the user): `<store>/plugins/settings.json`.
fn host_file(store: &Store) -> PathBuf {
    store.root().join("plugins").join("settings.json")
}

/// The host's settings for plugins as they're kept: none when they can't be read.
pub(crate) fn host_settings(store: Option<&Store>) -> IndexMap<String, Value> {
    store.and_then(|s| fsutil::read_json_opt(&host_file(s)).ok().flatten()).unwrap_or_default()
}

/// The host's settings for plugins, for something that writes them back: none when they're
/// damaged, an error when they can't be read right now.
pub(crate) fn host_settings_to_change(store: &Store) -> Result<IndexMap<String, Value>> {
    Ok(fsutil::unless_damaged(fsutil::read_json_opt(&host_file(store)))?.unwrap_or_default())
}

/// Keeps one of the host's settings for plugins as `value`, or with `None` forgets it. Damaged
/// settings are written anew.
pub(crate) fn set_host_setting(store: &Store, key: &str, value: Option<Value>) -> Result<()> {
    let mut kept = host_settings_to_change(store)?;
    match value {
        Some(v) => kept.insert(key.into(), v),
        None => kept.shift_remove(key),
    };
    write(&host_file(store), &kept)
}

/// Writes settings to `path`, its folder made first.
fn write(path: &Path, settings: &IndexMap<String, Value>) -> Result<()> {
    let dir = path.parent().expect("in a folder");
    std::fs::create_dir_all(dir).at(dir)?;
    fsutil::write_json_atomic(path, settings)
}

/// Every plugin's settings the store keeps, by its id (in order), as they were written: whether
/// or not the plugin is here. An error when they can't be listed: importing writes them back.
pub(crate) fn all_saved_settings(store: &Store) -> Result<IndexMap<String, IndexMap<String, Value>>> {
    let folder = store.root().join("plugins");
    let dirs = match std::fs::read_dir(&folder) {
        Ok(dirs) => dirs,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(IndexMap::new()),
        Err(e) => return Err(Error::Io { path: folder, source: e }),
    };
    let entries = dirs.collect::<std::io::Result<Vec<_>>>().at(&folder)?;
    let mut ids: Vec<String> = entries.iter().filter_map(|e| e.file_name().into_string().ok()).collect();
    ids.retain(|id| crate::fields::is_name(id) && file(store, id).is_file());
    ids.sort();
    ids.into_iter().map(|id| Ok((id.clone(), fsutil::read_json_opt(&file(store, &id))?.unwrap_or_default()))).collect()
}

/// Keeps `settings` as the plugin `plugin`'s, whether or not it's here.
pub(crate) fn save_settings(store: &Store, plugin: &str, settings: &IndexMap<String, Value>) -> Result<()> {
    write(&file(store, plugin), settings)
}

/// Keeps `settings` as the host's settings for plugins.
pub(crate) fn save_host_settings(store: &Store, settings: &IndexMap<String, Value>) -> Result<()> {
    write(&host_file(store), settings)
}

impl Plugin {
    /// What's kept for the plugin, as it was written.
    pub(super) fn saved(&self, store: &Store) -> Result<IndexMap<String, Value>> {
        Ok(fsutil::read_json_opt(&file(store, &self.manifest.id))?.unwrap_or_default())
    }

    /// The plugin's settings, as its hooks get them (see [`Plugin::values`]).
    pub(crate) fn settings(&self, store: Option<&Store>) -> IndexMap<String, Value> {
        self.values(store, &self.manifest.contributes.settings)
    }

    /// Whether the user agreed to `capability`, one agreed to on its own
    /// ([`Capability::agreed_apart`]): its manifest asks for it and its switch,
    /// `capabilities.<name>`, is on. Why not, otherwise, saying how to agree: only the calls that
    /// need it fail.
    pub(crate) fn agreed(&self, store: Option<&Store>, capability: &Capability) -> std::result::Result<(), String> {
        let id = &self.manifest.id;
        if !self.manifest.capabilities.contains(capability) {
            return Err(format!("this needs the {capability} capability, which the {id} plugin doesn't have"));
        }
        match self.agreed_list(store).contains(capability) {
            true => Ok(()),
            false => Err(format!(
                "this needs the {capability} capability, which you haven't agreed to: \
                 `locallibrary plugin settings {id} {AGREED}{capability} true` agrees to it"
            )),
        }
    }

    /// The folders the user chose in its `directory` settings (absolute), below which a hook's
    /// `net/fetch` may send a file however big, as `body_blob`: a collection backup too big for
    /// the scratch folder is written there. Only what the user saved: a manifest's default would
    /// be the plugin choosing.
    pub(crate) fn chosen_folders(&self, store: Option<&Store>) -> Vec<PathBuf> {
        let saved = store.map(|s| self.saved(s).unwrap_or_default()).unwrap_or_default();
        let folders = self.manifest.contributes.settings.iter().filter(|s| s.kind == SettingType::Directory);
        let chosen = folders.filter_map(|s| saved.get(&s.key).filter(|v| s.accepts(v))?.as_str().map(PathBuf::from));
        chosen.filter(|p| p.is_absolute()).collect()
    }

    /// The capabilities agreed to on their own that its manifest asks for and the user agreed to
    /// (see [`Plugin::agreed`]), as its hooks are told them.
    pub(crate) fn agreed_list(&self, store: Option<&Store>) -> Vec<Capability> {
        let saved = store.map(|s| self.saved(s).unwrap_or_default()).unwrap_or_default();
        let on = |c: &&Capability| saved.get(&format!("{AGREED}{c}")) == Some(&Value::Bool(true));
        self.manifest.capabilities.iter().filter(|c| c.agreed_apart()).filter(on).cloned().collect()
    }

    /// Its settings, then a switch for each service, `services.<name>`, and each schedule,
    /// `schedules.<name>` (each off until it's turned on), then one for each capability agreed
    /// to on its own, `capabilities.<name>` (off until it's agreed to): what a user sets.
    fn listed(&self) -> Vec<Setting> {
        let c = &self.manifest.contributes;
        let switch = |key: String, title: String| Setting {
            key,
            title,
            kind: SettingType::Boolean,
            default: Some(Value::Bool(false)),
            choices: Vec::new(),
        };
        let services =
            c.services.iter().map(|s| switch(format!("{SERVICES}{}", s.name), format!("{}: keep it running", s.title)));
        let agreed = self.manifest.capabilities.iter().filter_map(|c| {
            let title = match c {
                Capability::CollectionSignIn => "Keep rekordbox's sign-in tokens in copies of its collection",
                Capability::LibraryDeleteWithoutUndoCopy => "Delete tracks without keeping an undo copy of their files",
                _ => return None,
            };
            Some(switch(format!("{AGREED}{c}"), title.into()))
        });
        let schedules = c.schedules.iter().map(|s| {
            switch(format!("{SCHEDULES}{}", s.name), format!("{}: run it {} on this computer", s.title, s.every()))
        });
        let services = services.chain(schedules).chain(agreed);
        c.settings.iter().cloned().chain(services).collect()
    }

    /// The values of `settings`, by key: each one set (when what's kept still fits it), else
    /// its default; one with neither is left out, and so is every secret. What's kept that can't
    /// be read is logged, and the defaults are used.
    fn values(&self, store: Option<&Store>, settings: &[Setting]) -> IndexMap<String, Value> {
        let saved = store.map(|s| self.saved(s)).transpose().unwrap_or_else(|e| {
            self.host.log(&self.manifest.id, &format!("its settings are its defaults: {e}"));
            None
        });
        let saved = saved.unwrap_or_default();
        let plain = settings.iter().filter(|s| s.kind != SettingType::Secret);
        let settings = plain.filter_map(|s| {
            let value = saved.get(&s.key).filter(|v| s.accepts(v)).or(s.default.as_ref())?;
            Some((s.key.clone(), value.clone()))
        });
        settings.collect()
    }
}

impl Plugins {
    /// A plugin's settings, as its hooks get them, then whether each of its services is on
    /// (`services.<name>`): each one set (when what's kept still fits it), else its default, and
    /// never a secret (see [`Plugins::secrets`]). Without a store, or one whose file for them
    /// can't be read, the defaults.
    pub fn settings(&self, plugin: &str, store: Option<&Store>) -> Result<IndexMap<String, Value>> {
        let slot = self.slot(plugin)?;
        Ok(slot.values(store, &slot.listed()))
    }

    /// What a user sets of a plugin's: its settings, then a switch for each of its services
    /// (`services.<name>`, a boolean, off unless they turn it on).
    pub fn setting_list(&self, plugin: &str) -> Result<Vec<Setting>> {
        Ok(self.slot(plugin)?.listed())
    }

    /// Sets one of a plugin's settings (or turns one of its services on or off,
    /// `services.<name>`) to `value`, which must be of its type, or with `None` puts it back to
    /// its default (a secret, forgets it). Answers its settings then (see [`Plugins::settings`]).
    /// A damaged file for them is written anew. A running host starts or stops the
    /// services with [`Plugins::run_services`].
    pub fn set_setting(
        &self,
        plugin: &str,
        store: &Store,
        key: &str,
        value: Option<Value>,
    ) -> Result<IndexMap<String, Value>> {
        let slot = self.slot(plugin)?;
        let (manifest, listed) = (&slot.manifest, slot.listed());
        let setting = listed.iter().find(|s| s.key == key);
        let setting =
            setting.ok_or_else(|| Error::NotFound(format!("the {} plugin's setting {key:?}", manifest.id)))?;
        match value {
            // Never said back, even when it's wrong.
            Some(v) if !setting.accepts(&v) && setting.kind == SettingType::Secret => {
                return Err(Error::invalid(format!("{key} is a secret: some text")));
            }
            Some(v) if !setting.accepts(&v) => {
                let kind = serde_json::to_value(setting.kind).unwrap_or_default();
                return Err(Error::invalid(match setting.choices.is_empty() {
                    true => format!("{key} is a {}, not {v}", kind.as_str().unwrap_or("?")),
                    false => format!("{key} is one of {}, not {v}", setting.choices.join(", ")),
                }));
            }
            _ if setting.kind == SettingType::Secret => {
                slot.set_secret(store, key, value.as_ref().and_then(Value::as_str))?;
                return Ok(slot.values(Some(store), &listed));
            }
            _ => {}
        }
        let mut saved = fsutil::unless_damaged(slot.saved(store))?;
        match value {
            Some(v) => saved.insert(key.into(), v),
            None => saved.shift_remove(key),
        };
        write(&file(store, &manifest.id), &saved)?;
        Ok(slot.values(Some(store), &listed))
    }
}

#[cfg(test)]
mod tests;
