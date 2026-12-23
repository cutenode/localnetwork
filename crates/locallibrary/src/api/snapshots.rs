//! The vault's exports, snapshot labels and pruning.

use chrono::{DateTime, Utc};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::LibraryPage;
use crate::doctor::Databases;
use crate::hash::Hash;
use crate::op::{Operation, Planned, Probe, Touched, bytes};
use crate::progress::Ctx;
use crate::vault::{ExportRecord, GcReport, SnapshotInfo, SnapshotLabel, Vault};
use crate::{Error, Result};

/// An export in the vault, for listings.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct ExportListing {
    pub id: Uuid,
    pub name: String,
    #[serde(with = "loclib_model::timestamp::Timestamp")]
    pub created: DateTime<Utc>,
    #[serde(with = "loclib_model::timestamp::Timestamp")]
    pub updated: DateTime<Utc>,
    /// Its snapshots, back from the latest through first parents.
    pub snapshots: usize,
    /// The latest snapshot.
    pub head: Option<SnapshotInfo>,
    /// Drives linked to it, by name.
    pub drives: Vec<String>,
}

/// Every export, by name.
pub fn exports_list(vault: &Vault) -> Result<Vec<ExportListing>> {
    let drives = vault.drives()?;
    let mut out = Vec::new();
    for lib in vault.exports()? {
        let history = vault.history(&lib, None)?;
        let mut names: Vec<String> =
            drives.values().filter(|d| d.export_id == Some(lib.id)).map(|d| d.name.clone()).collect();
        names.sort_by_key(|n| n.to_lowercase());
        out.push(ExportListing {
            id: lib.id,
            name: lib.name,
            created: lib.created,
            updated: lib.updated,
            snapshots: history.len(),
            head: history.into_iter().next(),
            drives: names,
        });
    }
    out.sort_by_key(|l| l.name.to_lowercase());
    Ok(out)
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct RenameExport {
    /// The export's name (any case) or id.
    pub export: String,
    pub name: String,
}

/// Rename an export. Drives and snapshots refer to it by id, so nothing else changes.
pub fn export_rename(vault: &Vault, req: &RenameExport) -> Result<ExportRecord> {
    let _lock = vault.lock()?;
    let lib = find_export(vault, &req.export)?;
    vault.rename_export(lib.id, &req.name)?;
    vault.export_by_id(lib.id)?.ok_or_else(|| Error::NotFound(format!("export {}", lib.id)))
}

/// An export by name or id, or an error naming the exports there are.
pub(super) fn find_export(vault: &Vault, spec: &str) -> Result<ExportRecord> {
    match vault.find_export(spec.trim())? {
        Some(l) => Ok(l),
        None => Err(Error::NotFound(format!("export {:?} in the vault ({})", spec.trim(), known_exports(vault)?))),
    }
}

/// "it has Main, Backup", for errors about an export name.
pub(super) fn known_exports(vault: &Vault) -> Result<String> {
    let mut names: Vec<String> = vault.exports()?.into_iter().map(|l| format!("{:?}", l.name)).collect();
    names.sort_by_key(|n| n.to_lowercase());
    Ok(match names.is_empty() {
        true => "it has no exports yet".into(),
        false => format!("it has {}", names.join(", ")),
    })
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct LabelRequest {
    pub label: String,
    /// The snapshot to label: an id prefix or another label. Not needed with `remove`.
    #[serde(default)]
    pub snapshot: Option<String>,
    /// Take the label off instead.
    #[serde(default)]
    pub remove: bool,
}

/// Label a snapshot, or take a label off: the label added or removed.
pub fn snapshot_label(vault: &Vault, req: &LabelRequest) -> Result<SnapshotLabel> {
    let _lock = vault.lock()?;
    if req.remove {
        return vault.remove_label(&req.label);
    }
    let spec = req.snapshot.as_deref().ok_or_else(|| Error::invalid("say which snapshot to label"))?;
    let id: Hash = vault.resolve_snapshot(spec.strip_prefix("snapshot:").unwrap_or(spec))?;
    vault.add_label(&id, &req.label)
}

/// `snapshot.contents`, optionally paged as `drive.contents` is.
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SnapshotContentsRequest {
    /// A label, or an id or its first 4 or more characters, with or without `snapshot:` in front.
    pub snapshot: String,
    #[serde(default)]
    pub offset: Option<usize>,
    #[serde(default)]
    pub limit: Option<usize>,
}

/// The export players saw on the drive a snapshot was taken of (`export.pdb`'s, or OneLibrary's
/// without it), its tracks paged when asked: what a playlist is restored from.
pub fn snapshot_contents(vault: &Vault, req: &SnapshotContentsRequest) -> Result<LibraryPage> {
    let snapshot = super::diff::snapshot(vault, &req.snapshot)?;
    let databases = Databases::from_snapshot(vault, &snapshot)?;
    Ok(super::reads::library_page(databases.primary(), req.offset, req.limit))
}

pub use crate::offsite::{CopyOptions, CopyRecord, CopyReport, CopyStatus};
pub use crate::retention::{ExportPrune, KeepReason, KeptSnapshot, PruneOptions, PruneReport};

#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct VaultCopyRequest {
    /// Where the copy goes: a folder on a NAS, another disk, a cloud-synced folder.
    pub path: std::path::PathBuf,
    #[serde(default, flatten)]
    pub options: CopyOptions,
}

/// Copy the vault to another folder, or bring a copy up to date (see [`crate::offsite`]).
pub fn vault_copy(vault: &Vault, req: &VaultCopyRequest, ctx: &Ctx<'_>) -> Result<CopyReport> {
    crate::offsite::copy(vault, &req.path, &req.options, ctx)
}

/// Where the vault has been copied, and whether each copy is there and up to date.
pub fn vault_copies(vault: &Vault) -> Result<Vec<CopyStatus>> {
    crate::offsite::copies(vault)
}

/// What removing the snapshots a retention policy doesn't keep would do (see
/// [`crate::retention`]): which go, why the others stay, and the files that frees. Applying it
/// removes exactly the snapshots it lists, and is refused once an export, label, drive or
/// snapshot changed since.
pub fn vault_prune_plan(vault: &Vault, req: &PruneOptions, ctx: &Ctx<'_>) -> Result<Planned<PruneReport>> {
    // Measured first, so whatever changes while the plan is made makes it stale.
    let files = ["exports.json", "labels.json", "drives.json", "pruned.json"].map(String::from).to_vec();
    let touched = Touched::path(vault.root(), true, vec![Probe::Content(files), Probe::Listing("snapshots".into())]);
    let report = crate::retention::plan(vault, req, ctx)?;
    let line = format!(
        "remove {} snapshot(s), freeing {} in {} file(s)",
        report.removed_snapshots,
        bytes(report.freed_bytes),
        report.removed_objects
    );
    let noop = report.removed_snapshots == 0;
    let warnings = report.warnings.clone();
    Ok(Planned::new("vault.prune", report, ())
        .line(line)
        .warnings(warnings)
        .destructive(!noop)
        .noop(noop)
        .touches(touched))
}

impl Operation for PruneReport {
    type Request = ();
    type Report = PruneReport;

    fn apply(planned: &Planned<Self>, vault: Option<&Vault>, _: &Ctx<'_>) -> Result<PruneReport> {
        let vault = vault.ok_or_else(|| Error::invalid("pruning needs the vault"))?;
        crate::retention::apply(vault, &planned.plan)
    }
}

/// Plan and prune in one go (with `dry_run`, only plan), for callers that don't confirm (see
/// [`vault_prune_plan`]).
pub fn vault_prune(vault: &Vault, req: &PruneOptions, ctx: &Ctx<'_>) -> Result<PruneReport> {
    let planned = vault_prune_plan(vault, req, ctx)?;
    match req.dry_run {
        true => Ok(planned.plan),
        false => planned.apply(Some(vault), ctx),
    }
}

/// What collecting the vault's garbage would free: snapshots of no export (see [`Vault::gc`]),
/// and the files nothing uses.
pub fn vault_gc_plan(vault: &Vault) -> Result<Planned<GcReport>> {
    let report = vault.gc(true)?;
    let line = format!(
        "delete {} snapshot(s) and {} file(s) nothing uses ({})",
        report.removed_snapshots,
        report.removed_objects,
        bytes(report.freed_bytes)
    );
    let noop = report.removed_objects == 0 && report.removed_snapshots == 0;
    let probes = ["exports.json", "labels.json", "pruned.json"].iter().map(|s| s.to_string()).collect();
    Ok(Planned::new("vault.gc", report, ()).line(line).destructive(!noop).noop(noop).touches(Touched::path(
        vault.root(),
        true,
        vec![Probe::Content(probes), Probe::Listing("snapshots".into())],
    )))
}

impl Operation for GcReport {
    type Request = ();
    type Report = GcReport;

    fn apply(_: &Planned<Self>, vault: Option<&Vault>, _: &Ctx<'_>) -> Result<GcReport> {
        let vault = vault.ok_or_else(|| Error::invalid("collecting garbage needs the vault"))?;
        let _lock = vault.lock()?;
        vault.gc(false)
    }
}
