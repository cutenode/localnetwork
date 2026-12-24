//! A write that turns a drive of one export into a drive of another (a sync from another export's
//! drive, a push of another export, `provision` onto a drive of another export): what the drive
//! loses, how to get it back, and the export it leaves with no drive. The CLI asks for the drive's
//! name typed out first, as `drive format` does.

use schemars::JsonSchema;
use serde::Serialize;
use uuid::Uuid;

use crate::Result;
use crate::device::Device;
use crate::model::Library;
use crate::op::first_few;
use crate::vault::Vault;

/// The library on a drive a write replaces with another export's.
#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema)]
pub struct Replaced {
    /// The drive, by name: typing it confirms the write.
    pub drive: String,
    /// The export it's a drive of now, by name.
    pub export: String,
    /// The export it becomes a drive of, by name.
    pub becomes: String,
    /// The playlists on it the library written lacks.
    pub loses: Vec<String>,
    /// The export's other drives, by name, plugged in or not. Empty when the write leaves the export
    /// with no drive.
    pub others: Vec<String>,
    /// The vault's latest snapshot of the export, by short id.
    pub snapshot: Option<String>,
}

impl Replaced {
    /// What the write takes from the drive and how to get it back, for the plan.
    pub fn warning(&self) -> String {
        let (drive, export) = (&self.drive, &self.export);
        let holds = match self.others.as_slice() {
            [] => format!("{drive} holds {export}, its only drive."),
            others => format!("{drive} holds {export}, also on {}.", first_few(others)),
        };
        let loses = match self.loses.as_slice() {
            [] => String::new(),
            lists => format!("lose {} and ", first_few(lists)),
        };
        let undo = crate::command_line::locallibrary(&["undo", drive]);
        let kept = match &self.snapshot {
            Some(s) => format!(", and the vault keeps {export} (snapshot {s})"),
            None => String::new(),
        };
        format!("{holds} It will {loses}become a copy of {}. `{undo}` takes it back{kept}.", self.becomes)
    }

    /// "Keychain now has no drive.": the note once the write is made, when the export it leaves has
    /// no other drive.
    pub fn left_without(&self) -> Option<String> {
        self.others.is_empty().then(|| format!("{} now has no drive.", self.export))
    }
}

/// What writing `written`, a library of export `becomes`, over `target` takes from it, when that
/// makes the drive a drive of another export. `None` when it holds no library, is a drive of no
/// export the vault knows (one being set up, or never saved), or stays in its export.
pub(crate) fn replacing(
    vault: Option<&Vault>,
    target: &Device,
    becomes: Option<Uuid>,
    written: impl FnOnce() -> Result<Library>,
) -> Result<Option<Replaced>> {
    let (Some(vault), Some(now)) = (vault, target.state().and_then(|s| s.export_id)) else { return Ok(None) };
    if !target.has_export() || Some(now) == becomes {
        return Ok(None);
    }
    let Some(export) = vault.export_by_id(now)? else { return Ok(None) };
    let becomes = match becomes.map(|id| vault.export_by_id(id)).transpose()?.flatten() {
        Some(e) => e.name,
        None => "another library".into(),
    };
    let mine = target.state().map(|s| s.id);
    let others = vault.drives()?.into_values();
    let others = others
        .filter(|r| r.export_id == Some(now) && Some(r.id) != mine && r.log.retired.is_none())
        .map(|r| r.name)
        .collect();
    let keeps = written()?.list_paths();
    let loses = target.library()?.list_paths().into_iter().filter(|p| !keeps.contains(p)).collect();
    let snapshot = export.head.map(|h| h.short());
    Ok(Some(Replaced { drive: target.name(), export: export.name, becomes, loses, others, snapshot }))
}
