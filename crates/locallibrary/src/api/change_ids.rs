//! Kept changes by any unique prefix of their ids, as snapshots go by theirs: `undo 2026100416`,
//! `drive restore --from` and `art unembed --from` take as much of an id as tells it apart. A
//! prefix several changes share changes nothing: it's refused, listing them.

use chrono::{DateTime, Utc};
use schemars::JsonSchema;
use serde::Serialize;

use super::{known_drives, resolve_drive};
use crate::artwork::{self, EmbedUndoCopy};
use crate::device::Device;
use crate::error::Reason;
use crate::local_time;
use crate::prefix::by_prefix;
use crate::undo_copy::{self, UndoCopyInfo};
use crate::vault::Vault;
use crate::{Error, Result};

/// A kept change an id's prefix matched.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct ChangeMatch {
    pub id: String,
    pub created: DateTime<Utc>,
    /// What the change was.
    pub what: String,
    /// Art embedded on this computer, not a drive's change.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub art: bool,
}

impl ChangeMatch {
    fn drive(b: UndoCopyInfo) -> ChangeMatch {
        ChangeMatch { id: b.id, created: b.created, what: b.reason, art: false }
    }

    fn art(e: &EmbedUndoCopy) -> ChangeMatch {
        ChangeMatch { id: e.id.clone(), created: e.created, what: "art embedded".into(), art: true }
    }
}

/// The one of `kept` that `given` names, by its id or a prefix of it no other shares. Copies of a
/// drive hold the same change: it counts once. `None`: no id starts with `given`.
fn one(kept: Vec<ChangeMatch>, given: &str) -> Result<Option<ChangeMatch>> {
    let mut found = by_prefix(kept, given, |c| c.id.as_str());
    found.sort_by(|a, b| b.created.cmp(&a.created).then_with(|| a.id.cmp(&b.id)));
    found.dedup_by(|a, b| a.id == b.id);
    if found.len() < 2 {
        return Ok(found.pop());
    }
    let each: Vec<String> =
        found.iter().map(|c| format!("{} ({}, {})", c.id, c.what, local_time(c.created, "%Y-%m-%d %H:%M"))).collect();
    Err(Error::invalid(format!("{} changes start with {given}: {}. Give more of the id", found.len(), each.join("; ")))
        .because(Reason::ChooseChange)
        .with("changes", &found))
}

fn on_drives(devices: &[Device]) -> Vec<ChangeMatch> {
    devices.iter().flat_map(|d| undo_copy::list(d).unwrap_or_default()).map(ChangeMatch::drive).collect()
}

/// The change on `device` that `given` names (see [`one`]).
pub(crate) fn change_on(device: &Device, given: &str) -> Result<Option<UndoCopyInfo>> {
    let undo_copies = undo_copy::list(device)?;
    let Some(id) = one(undo_copies.iter().cloned().map(ChangeMatch::drive).collect(), given)?.map(|c| c.id) else {
        return Ok(None);
    };
    Ok(undo_copies.into_iter().find(|b| b.id == id))
}

/// The id of the drive change `given` names on the drive `spec` (else every mounted drive), or
/// `given` itself when none starts with it, for the lookup by id to say so.
pub(crate) fn drive_change_id(spec: Option<&str>, given: &str) -> Result<String> {
    let devices = match spec {
        Some(spec) => vec![resolve_drive(spec)?],
        None => known_drives(false),
    };
    Ok(one(on_drives(&devices), given)?.map_or_else(|| given.to_string(), |c| c.id))
}

/// The id of the embed `given` names, or `given` itself when none starts with it.
pub(crate) fn embed_id(vault: &Vault, given: &str) -> Result<String> {
    let kept = artwork::readable_embeds(vault).0.iter().map(ChangeMatch::art).collect();
    Ok(one(kept, given)?.map_or_else(|| given.to_string(), |c| c.id))
}

/// The change `undo ID` takes back for `given`, among the mounted drives' changes and `embeds`
/// (art embedded on this computer). `None`: no id starts with `given`, so it names a drive.
pub fn change_named(embeds: &[EmbedUndoCopy], given: &str) -> Result<Option<ChangeMatch>> {
    let mut kept = on_drives(&known_drives(false));
    kept.extend(embeds.iter().map(ChangeMatch::art));
    one(kept, given)
}
