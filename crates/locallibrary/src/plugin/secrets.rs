//! Plugins' secret settings: in the system's keychain, an item for each plugin, key and vault
//! (service `locallibrary-plugin-<id>`, account `<key>@<vault id>`), or with [`Storage::File`] in
//! `<vault>/secrets/plugins/<id>.json`, readable only by the user. Never in `settings.json`, a
//! hook's context, `plugins.describe`, what `plugin settings` shows or a log: the host only fills
//! them into the plugin's `net/fetch` requests. A plugin runs as the user and isn't sandboxed, so
//! this is what the host does with them, not a wall the system keeps: their file is kept apart
//! from the plugin's own folder (where it runs, and its requests' scratch folders are) and from
//! everything the host sends it, but nothing stops the plugin reading it as the user could.
//!
//! Where a secret is kept is a [`Place`], so that other secrets a vault keeps can be kept the same
//! way.

use std::path::{Path, PathBuf};

use indexmap::IndexMap;
use loclib_plugin::SettingType;

use super::Plugins;
use super::process::Plugin;
use crate::error::IoContext;
use crate::keychain::{self, Storage};
use crate::vault::Vault;
use crate::{Error, Result, fsutil};

/// Where a secret is kept in `vault`: the keychain item `<key>@<vault id>` of `service`, or with
/// [`Storage::File`] `key` in the JSON object in `file`, readable only by the user.
pub(super) struct Place<'a> {
    pub vault: &'a Vault,
    pub service: String,
    pub file: PathBuf,
    pub key: String,
}

/// `dir`, and the folders above it it needs, made for the user alone.
fn private_dir(dir: &Path) -> Result<()> {
    let mut builder = std::fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(dir).at(dir)
}

/// The keychain failing, and the way round it.
fn keychain_error(e: keyring::Error) -> Error {
    Error::External {
        command: "the system keychain".into(),
        message: format!(
            "{e}; start locallibrary with LOCALLIBRARY_SESSION_STORE=file to keep secrets in files only you can read"
        ),
    }
}

/// `place`'s keychain item.
fn entry(place: &Place) -> Result<keyring_core::Entry> {
    keychain::entry(&place.service, &format!("{}@{}", place.key, place.vault.id()?)).map_err(keychain_error)
}

/// The secrets in `place`'s file, by key.
fn secrets_file(place: &Place) -> Result<IndexMap<String, String>> {
    Ok(fsutil::read_json_opt(&place.file)?.unwrap_or_default())
}

/// The secret kept at `place`, if there's one.
pub(super) fn secret(storage: Storage, place: &Place) -> Result<Option<String>> {
    match storage {
        Storage::Keychain => match entry(place)?.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(keychain_error(e)),
        },
        Storage::File => Ok(secrets_file(place)?.shift_remove(&place.key)),
    }
}

/// Keeps `secret` at `place`, or with `None` forgets it.
pub(super) fn set_secret(storage: Storage, place: &Place, secret: Option<&str>) -> Result<()> {
    if let Storage::Keychain = storage {
        let entry = entry(place)?;
        return match secret {
            Some(secret) => entry.set_password(secret),
            None => keychain::delete(&entry),
        }
        .map_err(keychain_error);
    }
    let mut all = fsutil::unless_damaged(secrets_file(place))?;
    match secret {
        Some(secret) => all.insert(place.key.clone(), secret.into()),
        None => all.shift_remove(&place.key),
    };
    if all.is_empty() {
        return fsutil::remove_if_exists(&place.file).map(drop);
    }
    let mut bytes = serde_json::to_vec_pretty(&all).map_err(|e| Error::invalid(e.to_string()))?;
    bytes.push(b'\n');
    private_dir(place.file.parent().expect("in a folder"))?;
    fsutil::write_private(&place.file, &bytes)
}

impl Plugin {
    /// Where its secret setting `key` is kept in `vault`.
    fn place<'a>(&self, vault: &'a Vault, key: &str) -> Place<'a> {
        let id = &self.manifest.id;
        Place {
            vault,
            service: format!("locallibrary-plugin-{id}"),
            file: vault.root().join("secrets").join("plugins").join(format!("{id}.json")),
            key: key.into(),
        }
    }

    /// The plugin's secret setting `key`, if it's set.
    pub(crate) fn secret(&self, vault: &Vault, key: &str) -> Result<Option<String>> {
        secret(self.host.options.secrets, &self.place(vault, key))
    }

    /// Keeps `secret` as the plugin's secret setting `key`, or with `None` forgets it.
    pub(crate) fn set_secret(&self, vault: &Vault, key: &str, secret: Option<&str>) -> Result<()> {
        set_secret(self.host.options.secrets, &self.place(vault, key), secret)
    }
}

impl Plugins {
    /// Whether each of a plugin's secret settings is set (never what it is). Without a vault,
    /// none is.
    pub fn secrets(&self, plugin: &str, vault: Option<&Vault>) -> Result<IndexMap<String, bool>> {
        let slot = self.slot(plugin)?;
        let secrets = slot.manifest.contributes.settings.iter().filter(|s| s.kind == SettingType::Secret);
        secrets
            .map(|s| {
                let set = vault.map(|vault| slot.secret(vault, &s.key)).transpose()?.flatten().is_some();
                Ok((s.key.clone(), set))
            })
            .collect()
    }
}

#[cfg(test)]
mod tests;
