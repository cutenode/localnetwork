//! History lists and play statistics.

use schemars::JsonSchema;
use serde::Deserialize;

use super::diff::{Endpoint, resolve_endpoint, snapshot};
use super::{DriveRef, resolve_drive};
use crate::error::Reason;
use crate::local_time;
use crate::plays::{self, DriveHistory, HistoryArchive, PlayStats};
use crate::progress::Ctx;
use crate::vault::{Snapshot, Vault};
use crate::{Error, Result};

/// The history lists on a drive (both databases).
pub fn drive_history(req: &DriveRef) -> Result<DriveHistory> {
    plays::drive_history(&resolve_drive(&req.drive)?)
}

#[derive(Debug, Clone, Default, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct HistoryArchiveRequest {
    /// Only this export (name or id).
    #[serde(default)]
    pub export: Option<String>,
    /// Only the export this drive is linked to (every export when it isn't linked).
    #[serde(default)]
    pub drive: Option<String>,
}

/// Every history list the vault's snapshots hold, each once, oldest first: the lists rekordbox
/// deleted from drives when it imported them, but `pull` kept.
pub fn history_archive(vault: &Vault, req: &HistoryArchiveRequest, ctx: &Ctx<'_>) -> Result<HistoryArchive> {
    let export = match (&req.export, &req.drive) {
        (Some(name), _) => {
            Some(vault.find_export(name)?.ok_or_else(|| Error::NotFound(format!("export {name:?}")))?.id)
        }
        (None, Some(drive)) => resolve_drive(drive)?.state().and_then(|s| s.export_id),
        (None, None) => None,
    };
    plays::archive(vault, export, ctx)
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PlayStatsRequest {
    /// An export (its newest drive plugged in, else its latest snapshot), a drive, or
    /// `snapshot:<id prefix>`.
    pub source: String,
    /// Also report what was played since this snapshot (a label, `snapshot:<id prefix>` or an id
    /// prefix), or since this date (`2026`, `2026-09` or `2026-09-30`: since the newest snapshot
    /// of the source's export from before it).
    #[serde(default)]
    pub since: Option<String>,
    /// How many of the most played tracks to list (default 20).
    #[serde(default)]
    pub limit: Option<usize>,
}

pub fn play_stats(vault: Option<&Vault>, req: &PlayStatsRequest) -> Result<PlayStats> {
    let source = resolve_endpoint(vault, &req.source)?;
    let current = source.databases()?;
    let mut stats = plays::stats(source.label(), &current, req.limit.unwrap_or(20));
    if let Some(since) = &req.since {
        let vault = vault
            .ok_or_else(|| Error::invalid("play counts since a snapshot need the vault").because(Reason::NoVault))?;
        let snap = since_snapshot(vault, &source, since)?;
        let before = crate::doctor::Databases::from_snapshot(vault, &snap)?;
        stats.since = Some(plays::played_since(&before, &snap, &current));
    }
    Ok(stats)
}

/// `since` as a snapshot: a label, a date (the newest snapshot of the source's export from
/// before it), or a snapshot id. A date wins over an id prefix of four digits (`snapshot:2026`
/// is the id); a longer run of digits is an id.
fn since_snapshot(vault: &Vault, source: &Endpoint<'_>, since: &str) -> Result<Snapshot> {
    let parts: Vec<&str> = since.trim().split('-').collect();
    let is_date = parts[0].len() == 4 && parts.iter().all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()));
    if !is_date || vault.find_label(since)?.is_some() {
        return snapshot(vault, since);
    }
    let day = super::parse_day(since, false)?;
    let start = day
        .and_hms_opt(0, 0, 0)
        .and_then(|d| d.and_local_timezone(chrono::Local).earliest())
        .map(|d| d.with_timezone(&chrono::Utc))
        .ok_or_else(|| Error::invalid(format!("{since:?} isn't a date")))?;
    let export_id = match source {
        Endpoint::Drive(d) => d.state().and_then(|s| s.export_id).ok_or_else(|| {
            Error::NotFound(format!("{} isn't linked to an export in the vault (pull it first)", d.name()))
        })?,
        Endpoint::Snapshot(_, s) => s.export_id,
    };
    let lib = vault.export_by_id(export_id)?.ok_or_else(|| Error::NotFound("the source's export".into()))?;
    let history = vault.history(&lib, None)?;
    let Some(before) = history.iter().find(|s| s.created < start) else {
        let oldest =
            history.last().map(|s| format!("; the oldest is {} ({})", s.short_id, local_time(s.created, "%Y-%m-%d")));
        return Err(Error::NotFound(format!(
            "a snapshot of {} from before {since}{}",
            lib.name,
            oldest.unwrap_or_default()
        )));
    };
    vault.load_snapshot(&before.id)
}
