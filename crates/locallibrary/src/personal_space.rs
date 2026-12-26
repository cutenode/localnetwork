//! The personal space: the DJ's private space on their Atmosphere account, where locallibrary
//! keeps what follows them between computers. It's one space under the DJ's own DID that only
//! they read and write ([`crate::atmosphere::personal_space`]), granted with publishing.
//!
//! Nothing goes there until the DJ turns it on ([`turn`]), and only while the
//! `atmospherePersonalSpace` release flag is on. Each [`Kind`] can be turned off by itself. A
//! [`sync`] reads each kind's records here and in the space and compares them with the copy both
//! had at the last sync, kept in [`FILE`] ([`merge`]): what changed on one side goes to the other,
//! and a record both changed differently is a conflict, listed and left as it is on both sides
//! until a sync is told which side to keep ([`Side`]). A record a newer version wrote that this
//! one can't read is left as it is on both sides and listed, and the fields a newer version added
//! to a record this one reads stay in it. A data server without spaces keeps it all on this
//! computer, and the sync says so.
//!
//! Each kind turns what the vault keeps into records and back: [`sets`] (each set, notes and all),
//! [`preferences`] (the private settings, an area per record), [`history`] (each History, its
//! plays by track identity) and [`playlists`] (smart playlists' rules, and each library's
//! playlists by track identity) and [`prep`] (each track's cues, loops, rating, colour and
//! comment, by track identity). [`share`] copies a set
//! into the DJ's backstage for their managers, outside the personal space.

pub mod exports;
pub mod history;
pub mod merge;
pub mod playlists;
pub mod preferences;
pub mod prep;
pub mod sets;
pub mod share;

use indexmap::IndexMap;
use std::collections::BTreeSet;

use chrono::{DateTime, Utc};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use uuid::Uuid;

use crate::atmosphere::personal_space::{self as remote, Host, Write};
use crate::atmosphere::{self, lexicon};
use crate::flags;
use crate::plugin;
use crate::vault::Vault;
use crate::{Error, Result, fsutil};
use merge::Merged;

/// The vault file with what the DJ chose and the copies of the last sync.
pub const FILE: &str = "personal_space.json";

/// What the sync says when the account's data server doesn't support spaces.
pub const NO_SPACES: &str =
    "Your Atmosphere account's server doesn't support personal spaces yet, so this stays on this computer.";

/// A kind of data the personal space keeps, which the DJ can turn off by itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, JsonSchema)]
#[schemars(rename = "PersonalSpaceKind")]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    /// Sets, published or not, with their notes.
    Sets,
    /// The private settings: per-drive My Settings, the profile's choices, plugins' settings and
    /// Automatically Restore Access.
    Settings,
    /// Each History players recorded, or a log imported from another tool, with its plays.
    History,
    /// Smart playlists' rules, and each library's playlists by track identity.
    Playlists,
    /// Each track's cues, loops, rating, colour and comment, by track identity.
    Prep,
}

impl Kind {
    pub const ALL: [Kind; 5] = [Kind::Sets, Kind::Settings, Kind::History, Kind::Playlists, Kind::Prep];

    pub fn name(self) -> &'static str {
        match self {
            Kind::Sets => "sets",
            Kind::Settings => "settings",
            Kind::History => "history",
            Kind::Playlists => "playlists",
            Kind::Prep => "prep",
        }
    }

    pub fn parse(s: &str) -> Result<Kind> {
        Kind::ALL.into_iter().find(|k| k.name() == s.trim().to_ascii_lowercase()).ok_or_else(|| {
            let names: Vec<&str> = Kind::ALL.iter().map(|k| k.name()).collect();
            Error::invalid(format!("{s:?} isn't something the personal space keeps ({})", names.join(", ")))
        })
    }

    fn collection(self) -> &'static str {
        match self {
            Kind::Sets => lexicon::DRAFT,
            Kind::Settings => lexicon::PREFERENCES,
            Kind::History => lexicon::HISTORY,
            Kind::Playlists => lexicon::SPACE_PLAYLIST,
            Kind::Prep => lexicon::PREP,
        }
    }

    /// The field of its records that holds what the vault keeps, as JSON text.
    fn field(self) -> &'static str {
        match self {
            Kind::Sets => "set",
            Kind::Settings => "values",
            Kind::History => "history",
            Kind::Playlists => "playlist",
            Kind::Prep => "prep",
        }
    }

    /// What the vault keeps of this kind, each record's content by its key.
    fn here(self, vault: &Vault, saved: &mut Saved) -> Result<IndexMap<String, Value>> {
        match self {
            Kind::Sets => sets::here(vault),
            Kind::Settings => preferences::here(vault, saved),
            Kind::History => history::here(vault, saved),
            Kind::Playlists => playlists::here(vault, saved),
            Kind::Prep => prep::here(vault, saved),
        }
    }

    /// Keeps `changes` (by record key, `None` to remove it) in the vault.
    fn keep(self, vault: &Vault, saved: &mut Saved, changes: &IndexMap<String, Option<Value>>) -> Result<()> {
        match self {
            Kind::Sets => sets::keep(vault, changes),
            Kind::Settings => preferences::keep(vault, saved, changes),
            Kind::History => history::keep(vault, changes),
            Kind::Playlists => playlists::keep(vault, changes),
            // A copy: nothing on this computer changes.
            Kind::Prep => Ok(()),
        }
    }

    /// The record of `content`.
    fn record(self, content: &Value) -> Value {
        json!({ "$type": self.collection(), self.field(): content.to_string() })
    }

    /// What this version keeps of the record content `content` under `key`, refused when this
    /// version can't read it (a newer one wrote it). What it doesn't keep is put back before a sync
    /// writes the record ([`merge::restore`]).
    fn known(self, key: &str, content: &Value) -> Result<Value> {
        match self {
            Kind::Sets => sets::known(content),
            Kind::Settings => preferences::known(key, content),
            Kind::History => history::known(content),
            Kind::Playlists => playlists::known(key, content),
            Kind::Prep => Ok(content.clone()),
        }
    }

    /// The content of the record in the space under `key`, or why it can't be read.
    fn content(self, key: &str, record: &Value) -> std::result::Result<Value, String> {
        let text = record[self.field()].as_str().ok_or_else(|| format!("it has no {}", self.field()))?;
        let content = serde_json::from_str(text).map_err(|e| e.to_string())?;
        self.known(key, &content).map_err(|e| e.to_string())?;
        Ok(content)
    }
}

/// [`FILE`].
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Saved {
    /// The DJ turned it on.
    #[serde(default)]
    pub on: bool,
    /// The kinds turned off by themselves.
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub off: BTreeSet<Kind>,
    /// The account the copies below are of: another account's space starts afresh.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub did: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[serde(with = "loclib_model::timestamp::OptionalTimestamp")]
    pub synced_at: Option<DateTime<Utc>>,
    /// Each record's content as this computer and the space last agreed on it, by record type,
    /// then record key.
    #[serde(default, skip_serializing_if = "IndexMap::is_empty")]
    pub synced: IndexMap<String, IndexMap<String, Value>>,
    /// My Settings overrides from the space for drives this computer doesn't know yet, by the
    /// drive's id. They go to the drive once it's known here.
    #[serde(default, skip_serializing_if = "IndexMap::is_empty")]
    pub waiting: IndexMap<Uuid, Value>,
    /// Plugins' settings from the space that this computer can't tell are theirs (a plugin it
    /// doesn't have, or a setting its version doesn't declare), by the plugin's id. They go to the
    /// plugin once it says what they are.
    #[serde(default, skip_serializing_if = "IndexMap::is_empty")]
    pub waiting_plugins: plugin::ByPlugin,
    /// By record type, each export's latest snapshot when it was last read for the space: while
    /// it's the same, the space's copy stands (see [`playlists`] and [`prep`]).
    #[serde(default, skip_serializing_if = "IndexMap::is_empty")]
    pub heads: IndexMap<String, IndexMap<uuid::Uuid, crate::hash::Hash>>,
    /// What one sync works out on its way, never kept.
    #[serde(skip)]
    pub(crate) run: Run,
}

/// What a sync works out once for every kind, and what it couldn't read here.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct Run {
    /// Each library's tracks' identity keys, by the export's id ([`exports`]).
    keys: rustc_hash::FxHashMap<uuid::Uuid, std::sync::Arc<exports::Keys>>,
    /// What this computer couldn't read for the space, the space's copy standing for it.
    left_out: Vec<String>,
}

impl Saved {
    pub fn load(vault: &Vault) -> Result<Saved> {
        Ok(fsutil::read_json_opt(&vault.root().join(FILE))?.unwrap_or_default())
    }

    fn save(&self, vault: &Vault) -> Result<()> {
        fsutil::write_json_atomic(&vault.root().join(FILE), self)
    }

    /// Whether `kind` goes to the space.
    pub fn keeps(&self, kind: Kind) -> bool {
        self.on && !self.off.contains(&kind)
    }
}

/// Turns the personal space on or off (`kinds` empty), or one kind at a time. Turning a kind on
/// turns the personal space on too.
pub fn turn(vault: &Vault, on: bool, kinds: &[Kind]) -> Result<Saved> {
    let mut saved = Saved::load(vault)?;
    match (kinds.is_empty(), on) {
        (true, _) => saved.on = on,
        (false, true) => {
            saved.on = true;
            kinds.iter().for_each(|k| {
                saved.off.remove(k);
            });
        }
        (false, false) => saved.off.extend(kinds),
    }
    saved.save(vault)?;
    Ok(saved)
}

/// Which side a sync keeps where both changed a record.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Side {
    /// This computer's.
    Here,
    /// The personal space's.
    PersonalSpace,
}

/// Why a sync had nothing to do with the personal space.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Skipped {
    /// The DJ hasn't turned it on.
    Off,
    /// The account's data server doesn't support spaces ([`NO_SPACES`]).
    NoSpaces,
}

/// A record that went one way.
#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema)]
pub struct Moved {
    pub kind: Kind,
    pub key: String,
    pub removed: bool,
}

/// A record both sides changed differently.
#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema)]
pub struct Conflict {
    pub kind: Kind,
    pub key: String,
    /// The fields both changed, as dotted paths (empty: the whole record).
    pub fields: Vec<String>,
}

/// What a sync did.
#[derive(Debug, Clone, Default, PartialEq, Serialize, JsonSchema)]
pub struct SyncReport {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skipped: Option<Skipped>,
    /// From the space to this computer.
    pub pulled: Vec<Moved>,
    /// From this computer to the space.
    pub pushed: Vec<Moved>,
    pub conflicts: Vec<Conflict>,
    /// Records in the space this version can't read, left as they are: `kind/key: why`.
    pub unreadable: Vec<String>,
    /// What this computer couldn't read for the space (an export's snapshot missing an object
    /// from the vault, say), so the space's copy stands until a sync can: `what of library: why`.
    pub left_out: Vec<String>,
}

/// Syncs every kind the DJ keeps in the personal space (see the module's docs), keeping `prefer`'s
/// side of a record both changed. Refused without the release flag or an account; without the DJ's
/// say-so or a data server with spaces, it does nothing and says why.
pub fn sync(vault: &Vault, prefer: Option<Side>) -> Result<SyncReport> {
    let root = vault.root();
    let skipped = |why| Ok(SyncReport { skipped: Some(why), ..SyncReport::default() });
    flags::require(root, flags::keys::ATMOSPHERE_PERSONAL_SPACE, "your personal space")?;
    let mut saved = Saved::load(vault)?;
    if !saved.on {
        return skipped(Skipped::Off);
    }
    let account = atmosphere::status(root)?.ok_or_else(atmosphere::not_signed_in)?;
    if remote::ensure(root, &account.did)? == Host::NoSpaces {
        return skipped(Skipped::NoSpaces);
    }
    if saved.did.as_deref() != Some(&account.did) {
        saved.synced.clear();
        saved.waiting_plugins.clear();
        saved.did = Some(account.did.clone());
    }
    let mut report = SyncReport::default();
    let kinds: Vec<Kind> = Kind::ALL.into_iter().filter(|k| saved.keeps(*k)).collect();
    for kind in kinds {
        sync_kind(vault, &account.did, kind, prefer, &mut saved, &mut report)?;
    }
    report.left_out = std::mem::take(&mut saved.run.left_out);
    saved.synced_at = Some(loclib_model::timestamp::now());
    saved.save(vault)?;
    Ok(report)
}

fn sync_kind(
    vault: &Vault,
    did: &str,
    kind: Kind,
    prefer: Option<Side>,
    saved: &mut Saved,
    report: &mut SyncReport,
) -> Result<()> {
    let collection = kind.collection();
    let here = kind.here(vault, saved)?;
    let records = remote::list(vault.root(), did, collection)?;
    let mut there = IndexMap::new();
    for (key, record) in &records {
        match kind.content(key, record) {
            Ok(content) => drop(there.insert(key.clone(), content)),
            Err(why) => report.unreadable.push(format!("{}/{key}: {why}", kind.name())),
        }
    }
    let base = saved.synced.get(collection).cloned().unwrap_or_default();
    let keys: BTreeSet<&String> = here.keys().chain(there.keys()).chain(base.keys()).collect();
    let (mut writes, mut kept, mut agreed) = (Vec::new(), IndexMap::new(), base.clone());
    for key in keys {
        // A record this version can't read stays as it is, on both sides.
        if records.contains_key(key) && !there.contains_key(key) {
            continue;
        }
        let (b, theirs) = (base.get(key), there.get(key));
        // What this version doesn't keep of the last sync's copy stays in it.
        let known = b.and_then(|b| kind.known(key, b).ok());
        let ours = here.get(key).map(|o| match (b, &known) {
            (Some(b), Some(k)) => merge::restore(o, b, k),
            _ => o.clone(),
        });
        let ours = ours.as_ref();
        let merged = match merge::merge(b, ours, theirs) {
            Merged::Agreed(m) => m,
            Merged::Conflict(_) if prefer == Some(Side::Here) => ours.cloned(),
            Merged::Conflict(_) if prefer == Some(Side::PersonalSpace) => theirs.cloned(),
            Merged::Conflict(fields) => {
                let fields = fields.into_iter().filter(|f| !f.is_empty()).collect();
                report.conflicts.push(Conflict { kind, key: key.clone(), fields });
                continue;
            }
        };
        if merged.as_ref() != theirs {
            let (collection, rkey) = (collection, key.clone());
            writes.push(match (&merged, theirs) {
                (Some(m), None) => Write::Create { collection, rkey, record: kind.record(m) },
                (Some(m), Some(_)) => Write::Update { collection, rkey, record: kind.record(m) },
                (None, _) => Write::Delete { collection, rkey },
            });
            report.pushed.push(Moved { kind, key: key.clone(), removed: merged.is_none() });
        }
        if merged.as_ref() != ours {
            kept.insert(key.clone(), merged.clone());
            report.pulled.push(Moved { kind, key: key.clone(), removed: merged.is_none() });
        }
        match merged {
            Some(m) => drop(agreed.insert(key.clone(), m)),
            None => drop(agreed.shift_remove(key)),
        }
    }
    // The space first: if that fails, this computer is as it was, and the next sync tries again.
    remote::apply(vault.root(), did, &writes)?;
    kind.keep(vault, saved, &kept)?;
    saved.synced.insert(collection.to_string(), agreed);
    Ok(())
}

#[cfg(test)]
mod tests;
