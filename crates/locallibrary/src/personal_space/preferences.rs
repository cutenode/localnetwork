//! The private settings in the personal space: one record per area, keyed by its name, holding
//! what the vault keeps for it. Only what's the DJ's own and private goes: My Settings themselves
//! and the player's keys are public records of their own, sign-in tokens and keys never leave the
//! vault, and which analyzer each field role is read from stays on this computer for now.
//!
//! - `driveOverrides`: the My Settings that differ on a drive, by the drive's id, which the drive
//!   carries (`.locallibrary/state.json`), so it's the same on every computer. Overrides for a
//!   drive this computer hasn't seen wait in [`Saved::waiting`], and go to the drive at the first
//!   sync after it has.
//! - `profile`: the profile's choices (`profile.json`): the tracks and artists it hides, genre
//!   spellings, pinned tracks and the rest.
//! - `plugins`: each plugin's own settings, by its id: what's this computer's (a folder or a file,
//!   its services' and schedules' switches, the capabilities agreed to here, the player's keys)
//!   neither goes nor is taken from a record that has it (`crate::plugin`'s `portable_of`). One
//!   this computer can't tell about waits in [`Saved::waiting_plugins`].
//! - `accounts`: Automatically Restore Access.
//! - `vault`: snapshot labels (by name, each naming its snapshot) and library names (by the
//!   library's id). These name the vault's own snapshots and libraries, which another computer has
//!   only when its vault was copied from this one, so each applies where the same snapshot or
//!   library is there and is skipped otherwise. A skipped one stays in the space: the copy of the
//!   last sync stands in for it here.
//!
//! An area only a newer version knows stays in the space as it is, the same way, and so does one
//! this version can't read ([`known`]: overrides with a My Setting it doesn't know, say).

use indexmap::IndexMap;

use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::{Map, Value};
use uuid::Uuid;

use super::Saved;
use crate::atmosphere::lexicon;
use crate::hash::Hash;
use crate::plugin::{self, AutoRestore, ByPlugin};
use crate::profile::{PREFS_FILE, ProfilePrefs};
use crate::settings::DriveOverrides;
use crate::store::{SnapshotLabel, Store};
use crate::{Error, Result, fsutil};

const DRIVE_OVERRIDES: &str = "driveOverrides";
const PROFILE: &str = "profile";
const PLUGINS: &str = "plugins";
const ACCOUNTS: &str = "accounts";
const VAULT: &str = "vault";
/// Every area this version keeps.
const AREAS: [&str; 5] = [DRIVE_OVERRIDES, PROFILE, PLUGINS, ACCOUNTS, VAULT];

/// The `driveOverrides` area: each drive's overrides, by its id.
type ByDrive = IndexMap<Uuid, IndexMap<String, String>>;

fn json<T: Serialize>(value: &T) -> Result<Value> {
    serde_json::to_value(value).map_err(|e| Error::invalid(e.to_string()))
}

fn typed<T: DeserializeOwned>(area: &str, value: &Value) -> Result<T> {
    serde_json::from_value(value.clone()).map_err(|e| Error::invalid(format!("{area} from the personal space: {e}")))
}

/// Each area's settings, by name. An area with nothing set has no record. Overrides waiting for a
/// drive this computer now knows go to it first.
pub(super) fn here(store: &Store, saved: &mut Saved) -> Result<IndexMap<String, Value>> {
    let found: Vec<Option<String>> = saved.waiting.keys().map(|id| drive_name(store, *id)).collect::<Result<_>>()?;
    if found.iter().any(Option::is_some) {
        let waiting: ByDrive = typed(DRIVE_OVERRIDES, &json(&saved.waiting)?)?;
        let mut all = overrides(store)?;
        all.extend(waiting);
        keep_overrides(store, saved, all)?;
    }
    let mut out = IndexMap::new();
    // The overrides for drives known here, and those still waiting for a drive, as one object.
    let mut by_drive: Map<String, Value> = typed(DRIVE_OVERRIDES, &json(&overrides(store)?)?)?;
    by_drive.extend(saved.waiting.iter().map(|(id, values)| (id.to_string(), values.clone())));
    if !by_drive.is_empty() {
        out.insert(DRIVE_OVERRIDES.into(), Value::Object(by_drive));
    }
    if let Some(prefs) = fsutil::read_json_opt::<ProfilePrefs>(&store.root().join(PREFS_FILE))? {
        out.insert(PROFILE.into(), json(&prefs)?);
    }
    let plugins = plugins(store, saved)?;
    if !plugins.is_empty() {
        out.insert(PLUGINS.into(), json(&plugins)?);
    }
    let restore = plugin::auto_restore(store)?;
    if !restore.is_empty() {
        out.insert(ACCOUNTS.into(), json(&restore)?);
    }
    if let Some(vault) = vault(store, saved)? {
        out.insert(VAULT.into(), vault);
    }
    // An area only a newer version knows: the copy of the last sync stands in for it, so it stays
    // in the space.
    let last = saved.synced.get(lexicon::PREFERENCES).into_iter().flatten();
    out.extend(last.filter(|(area, _)| !AREAS.contains(&area.as_str())).map(|(a, v)| (a.clone(), v.clone())));
    Ok(out)
}

/// The `plugins` area `values`, refused when it names a folder that isn't a plugin's
/// ([`plugin::brought`]).
fn plugins_in(values: &Value) -> Result<ByPlugin> {
    plugin::brought(&typed(PLUGINS, values)?)
}

/// What this version keeps of `area`'s `values`, refused when it can't keep them: a My Setting or
/// a choice it doesn't know, a list or labels of another shape, or a folder that isn't a plugin's.
/// An area it doesn't know is kept as it is.
pub(super) fn known(area: &str, values: &Value) -> Result<Value> {
    match area {
        DRIVE_OVERRIDES => {
            let by_drive: ByDrive = typed(area, values)?;
            validate(&by_drive)?;
            json(&by_drive)
        }
        PROFILE => json(&typed::<ProfilePrefs>(area, values)?),
        PLUGINS => plugins_in(values).map(|_| values.clone()),
        ACCOUNTS => json(&typed::<Vec<AutoRestore>>(area, &values_or_list(values))?),
        VAULT => {
            let (labels, names) = vault_in(values)?;
            Ok(serde_json::json!({ "labels": json(&labels)?, "libraries": json(&names)? }))
        }
        _ => Ok(values.clone()),
    }
}

/// Refuses overrides with a My Setting or a choice this version doesn't know.
fn validate(by_drive: &ByDrive) -> Result<()> {
    for values in by_drive.values() {
        for (key, value) in values {
            crate::settings::validate(key, value)?;
        }
    }
    Ok(())
}

/// What of `brought` (each plugin's settings, from the space) this computer can't tell is theirs.
fn unknown(brought: &ByPlugin) -> ByPlugin {
    let unknown = brought.iter().map(|(id, settings)| (id.clone(), plugin::unknown_of(id, settings)));
    unknown.filter(|(_, settings)| !settings.is_empty()).collect()
}

/// Each plugin's settings that follow the DJ. Those waiting for a plugin that now says what they
/// are go to it first, unless it has its own. What this computer still can't tell about counts as
/// the last sync's copy, so it stays in the space.
fn plugins(store: &Store, saved: &mut Saved) -> Result<ByPlugin> {
    for (id, waiting) in std::mem::take(&mut saved.waiting_plugins) {
        let mut settings = plugin::portable_of(&id, &waiting);
        if !settings.is_empty() {
            settings.extend(plugin::portable_settings(store)?.shift_remove(&id).unwrap_or_default());
            plugin::keep_portable(store, &id, &settings)?;
        }
    }
    let last = saved.synced.get(lexicon::PREFERENCES).and_then(|areas| areas.get(PLUGINS));
    saved.waiting_plugins = unknown(&last.map(plugins_in).transpose()?.unwrap_or_default());
    let mut out = plugin::portable_settings(store)?;
    for (id, waiting) in &saved.waiting_plugins {
        out.entry(id.clone()).or_default().extend(waiting.clone());
    }
    Ok(out)
}

/// Whether the vault has the snapshot `id` names (a hash, as JSON).
fn has_snapshot(store: &Store, id: &Value) -> bool {
    serde_json::from_value::<Hash>(id.clone()).is_ok_and(|h| store.snapshot_path(&h).is_file())
}

/// The `vault` area: this vault's labels and library names, and those the last sync had for
/// snapshots and libraries it doesn't have. `None` when there are none.
fn vault(store: &Store, saved: &Saved) -> Result<Option<Value>> {
    let last = saved.synced.get(lexicon::PREFERENCES).and_then(|areas| areas.get(VAULT));
    let section = |name: &str| last.and_then(|v| v[name].as_object()).cloned().unwrap_or_default();
    let ids: Vec<String> = store.libraries()?.iter().map(|l| l.id.to_string()).collect();
    let mut labels: Map<String, Value> =
        section("labels").into_iter().filter(|(_, id)| !has_snapshot(store, id)).collect();
    let mut libraries: Map<String, Value> =
        section("libraries").into_iter().filter(|(id, _)| !ids.contains(id)).collect();
    for label in store.labels()? {
        labels.insert(label.name, json(&label.snapshot)?);
    }
    for library in store.libraries()? {
        libraries.insert(library.id.to_string(), library.name.into());
    }
    if labels.is_empty() && libraries.is_empty() {
        return Ok(None);
    }
    Ok(Some(serde_json::json!({ "labels": labels, "libraries": libraries })))
}

/// The `vault` area `values`: its labels, each naming its snapshot, and its library names.
fn vault_in(values: &Value) -> Result<(IndexMap<String, Hash>, IndexMap<Uuid, String>)> {
    let section = |name: &str| values.get(name).cloned().unwrap_or_else(|| Value::Object(Map::new()));
    Ok((typed(VAULT, &section("labels"))?, typed(VAULT, &section("libraries"))?))
}

/// Gives the vault the labels in `values` for snapshots it has, in place of its own, and the
/// names in it to libraries it has. The rest is for other vaults.
fn keep_vault(store: &Store, values: &Value) -> Result<()> {
    let (labels, names) = vault_in(values)?;
    let before = store.labels()?;
    let mut kept: Vec<SnapshotLabel> = Vec::new();
    for (name, snapshot) in labels {
        let taken = kept.iter().any(|l| l.name.eq_ignore_ascii_case(&name));
        if taken || !store.snapshot_path(&snapshot).is_file() {
            continue;
        }
        let same = before.iter().find(|l| l.name == name && l.snapshot == snapshot);
        let created = same.map_or_else(chrono::Utc::now, |l| l.created);
        kept.push(SnapshotLabel { name, snapshot, created });
    }
    store.save_labels(&kept)?;
    let mut libraries = store.libraries()?;
    for library in &mut libraries {
        if let Some(name) = names.get(&library.id) {
            library.name = name.clone();
        }
    }
    store.save_libraries(&libraries)
}

/// The name of the drive `id` as the vault knows it: in its registry, or (one it has forgotten)
/// the name its overrides were set under. `None` for a drive it hasn't seen.
fn drive_name(store: &Store, id: Uuid) -> Result<Option<String>> {
    if let Some(drive) = store.drives()?.get(&id) {
        return Ok(Some(drive.name.clone()));
    }
    Ok(store.settings_profile()?.drives.get(&id).map(|o| o.name.clone()))
}

/// Every drive's overrides, by its id.
fn overrides(store: &Store) -> Result<ByDrive> {
    let drives = store.settings_profile()?.drives.into_iter().filter(|(_, o)| !o.values.is_empty());
    Ok(drives.map(|(id, o)| (id, o.values)).collect())
}

/// Keeps each area in `changes` in the vault (`None`: nothing set).
pub(super) fn keep(store: &Store, saved: &mut Saved, changes: &IndexMap<String, Option<Value>>) -> Result<()> {
    let empty = Value::Object(Map::new());
    for (area, values) in changes {
        let values = values.as_ref().unwrap_or(&empty);
        match area.as_str() {
            DRIVE_OVERRIDES => keep_overrides(store, saved, typed(area, values)?)?,
            PROFILE if values == &empty => {
                fsutil::remove_if_exists(&store.root().join(PREFS_FILE))?;
            }
            PROFILE => typed::<ProfilePrefs>(area, values)?.save(store)?,
            PLUGINS => {
                let wanted = plugins_in(values)?;
                saved.waiting_plugins = unknown(&wanted);
                for id in plugin::portable_settings(store)?.keys().filter(|id| !wanted.contains_key(*id)) {
                    plugin::keep_portable(store, id, &IndexMap::new())?;
                }
                for (id, settings) in &wanted {
                    plugin::keep_portable(store, id, settings)?;
                }
            }
            ACCOUNTS => plugin::set_auto_restore(store, typed(area, &values_or_list(values))?)?,
            VAULT => keep_vault(store, values)?,
            // A newer version's area: left in the space as it is.
            _ => {}
        }
    }
    Ok(())
}

/// An area that's a list, which `None` leaves empty.
fn values_or_list(values: &Value) -> Value {
    match values {
        Value::Object(m) if m.is_empty() => Value::Array(Vec::new()),
        v => v.clone(),
    }
}

/// Puts the overrides `by_drive` on the drives the vault knows, in place of every override before,
/// and keeps the rest waiting for their drive.
fn keep_overrides(store: &Store, saved: &mut Saved, by_drive: ByDrive) -> Result<()> {
    validate(&by_drive)?;
    let mut placed = Vec::new();
    saved.waiting.clear();
    for (id, values) in by_drive {
        let Some(name) = drive_name(store, id)? else {
            saved.waiting.insert(id, json(&values)?);
            continue;
        };
        placed.push((id, DriveOverrides { name, values }));
    }
    let mut profile = store.settings_profile()?;
    profile.drives.retain(|_, o| o.values.is_empty());
    profile.drives.extend(placed);
    store.save_settings_profile(&profile)
}
