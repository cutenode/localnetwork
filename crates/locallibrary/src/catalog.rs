//! What a vault holds, as one fetching from it sees it (its exports, their snapshots and labels:
//! a catalog), and fetching from it: which snapshots this vault lacks, the stored files they
//! list that it lacks, and then saving them and what becomes of each export. Another computer's
//! vault ([`crate::peers`]) and a plugin's copy of this one ([`crate::offsite::restore`]) are
//! fetched from alike.
//!
//! Manifests are saved once every file they list is here (and flushed), then exports are
//! updated: one this vault doesn't have is added with the other vault's id (renamed if the name
//! is taken here), and one it has moves to the other's latest snapshot when that descends from its
//! own. Exports that changed on both keep their own latest; the other's is saved beside it, for
//! `export push --snapshot`. Labels come along unless the name is taken.

pub(crate) mod wire;

use indexmap::IndexMap;
use rustc_hash::{FxHashMap, FxHashSet};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::hash::Hash;
use crate::vault::{ExportRecord, Snapshot, SnapshotLabel, Vault};
use crate::{Error, Result};

pub(crate) use wire::checked;

/// What a vault holds, as another sees it.
#[derive(Debug, Serialize, Deserialize)]
pub(crate) struct Catalog {
    pub(crate) vault: Uuid,
    pub(crate) exports: Vec<ExportRecord>,
    /// Every snapshot of those exports, with its export and parents.
    pub(crate) snapshots: Vec<CatalogSnapshot>,
    pub(crate) labels: Vec<SnapshotLabel>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct CatalogSnapshot {
    pub(crate) id: Hash,
    pub(crate) export: Uuid,
    pub(crate) parents: Vec<Hash>,
}

/// The snapshots of `vault`'s exports, each with its export and parents.
pub(crate) fn snapshots(vault: &Vault) -> Result<Vec<CatalogSnapshot>> {
    let ids: FxHashSet<Uuid> = vault.exports()?.iter().map(|l| l.id).collect();
    let mut out = Vec::new();
    for id in vault.snapshot_ids()? {
        let info = vault.load_info(&id)?;
        if ids.contains(&info.export_id) {
            out.push(CatalogSnapshot { id, export: info.export_id, parents: info.parents });
        }
    }
    Ok(out)
}

/// What another sees of `vault`.
#[cfg(feature = "peers")]
pub(crate) fn of(vault: &Vault) -> Result<Catalog> {
    Ok(Catalog { vault: vault.id()?, exports: vault.exports()?, snapshots: snapshots(vault)?, labels: vault.labels()? })
}

#[derive(Debug, Clone, Default, Serialize, JsonSchema)]
pub struct FetchReport {
    /// Where it was fetched from: the other computer's key, shortened, or a plugin's vault
    /// destination (`<plugin>:<destination>`).
    pub peer: String,
    pub exports: Vec<FetchedExport>,
    pub snapshots: usize,
    /// Stored files copied, and the vault had already.
    pub files: usize,
    pub bytes: u64,
    pub present: usize,
    pub dry_run: bool,
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct FetchedExport {
    /// Its name in this vault.
    pub name: String,
    /// Its name on the other computer, when that was taken here.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub was: Option<String>,
    pub id: Uuid,
    /// The other computer's latest snapshot.
    pub head: Option<Hash>,
    pub outcome: ExportOutcome,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ExportOutcome {
    /// This vault didn't have it.
    Added,
    /// It moved to the other computer's newer latest snapshot.
    Updated,
    /// This vault was as new, or newer.
    UpToDate,
    /// Both changed: this vault keeps its latest, and has the other's beside it.
    Diverged,
    /// The other computer's latest snapshot couldn't be had (removed there during the fetch, or
    /// missing from its vault): the export is left as it was.
    Unavailable,
}

/// The exports `names` choose (all when empty), by name or id.
pub(crate) fn choose(catalog: &Catalog, names: &[String]) -> Result<Vec<ExportRecord>> {
    if names.is_empty() {
        return Ok(catalog.exports.clone());
    }
    names
        .iter()
        .map(|n| {
            catalog
                .exports
                .iter()
                .find(|l| l.name.eq_ignore_ascii_case(n) || l.id.to_string() == *n)
                .cloned()
                .ok_or_else(|| {
                    let known: Vec<&str> = catalog.exports.iter().map(|l| l.name.as_str()).collect();
                    Error::NotFound(format!("export {n:?} on the other computer (it has {})", known.join(", ")))
                })
        })
        .collect()
}

/// The snapshots of `chosen` exports `vault` lacks. Ones it pruned stay pruned.
pub(crate) fn lacking(vault: &Vault, catalog: &Catalog, chosen: &[ExportRecord]) -> Result<Vec<Hash>> {
    let ids: FxHashSet<Uuid> = chosen.iter().map(|l| l.id).collect();
    let pruned = vault.pruned()?;
    let lacks = |s: &&CatalogSnapshot| {
        ids.contains(&s.export) && !vault.snapshot_path(&s.id).is_file() && !pruned.contains_key(&s.id)
    };
    Ok(catalog.snapshots.iter().filter(lacks).map(|s| s.id).collect())
}

/// The stored files `manifests` list that `vault` lacks (with their sizes), and how many it has.
pub(crate) fn needed(vault: &Vault, manifests: &[Snapshot]) -> (IndexMap<Hash, u64>, usize) {
    let mut wanted: IndexMap<Hash, u64> = IndexMap::new();
    let mut present: FxHashSet<Hash> = FxHashSet::default();
    for f in manifests.iter().flat_map(|s| &s.files) {
        let Some(h) = f.hash else { continue };
        match vault.holds(&h, f.size) {
            true => {
                present.insert(h);
            }
            false => {
                wanted.insert(h, f.size);
            }
        }
    }
    (wanted, present.len())
}

/// With every file `manifests` list in `vault` and flushed: saves them, updates the exports and
/// brings the labels (see the module docs). With `dry_run`, only says what becomes of each
/// export.
pub(crate) fn settle(
    vault: &Vault,
    catalog: &Catalog,
    chosen: &[ExportRecord],
    manifests: Vec<Snapshot>,
    dry_run: bool,
) -> Result<Vec<FetchedExport>> {
    let fetched: FxHashSet<Hash> = manifests.iter().map(|s| s.id).collect();
    if dry_run {
        return outcomes(vault, catalog, chosen, &fetched, &mut |_| Ok(()));
    }
    for snap in manifests {
        vault.save_snapshot(snap)?;
    }
    let exports = outcomes(vault, catalog, chosen, &fetched, &mut |lib| apply(vault, lib))?;
    for label in &catalog.labels {
        if vault.snapshot_path(&label.snapshot).is_file() && vault.find_label(&label.name)?.is_none() {
            vault.add_label(&label.snapshot, &label.name)?;
        }
    }
    Ok(exports)
}

/// What becomes of each export fetched, with `apply` called for those that change.
fn outcomes(
    vault: &Vault,
    catalog: &Catalog,
    chosen: &[ExportRecord],
    fetched: &FxHashSet<Hash>,
    apply: &mut dyn FnMut(&FetchedExport) -> Result<()>,
) -> Result<Vec<FetchedExport>> {
    let parents: FxHashMap<Hash, Vec<Hash>> = catalog.snapshots.iter().map(|s| (s.id, s.parents.clone())).collect();
    let mut out = Vec::new();
    for remote in chosen {
        let local = vault.export_by_id(remote.id)?;
        let had = |h: &Hash| vault.snapshot_path(h).is_file() || fetched.contains(h);
        let outcome = match (local.as_ref().and_then(|l| l.head), remote.head) {
            (_, Some(r)) if !had(&r) => ExportOutcome::Unavailable,
            _ if local.is_none() => ExportOutcome::Added,
            (_, None) => ExportOutcome::UpToDate,
            (None, Some(_)) => ExportOutcome::Updated,
            (Some(l), Some(r)) if l == r || descends(vault, &parents, l, r)? => ExportOutcome::UpToDate,
            (Some(l), Some(r)) if descends(vault, &parents, r, l)? => ExportOutcome::Updated,
            _ => ExportOutcome::Diverged,
        };
        let name = match (&local, outcome) {
            (Some(l), _) => l.name.clone(),
            (None, _) => vault.unused_export_name(&remote.name)?,
        };
        let lib = FetchedExport {
            was: (local.is_none() && name != remote.name).then(|| remote.name.clone()),
            name,
            id: remote.id,
            head: remote.head,
            outcome,
        };
        if matches!(outcome, ExportOutcome::Added | ExportOutcome::Updated) {
            apply(&lib)?;
        }
        out.push(lib);
    }
    Ok(out)
}

/// Record an export that's added, or moves to the other computer's latest snapshot.
fn apply(vault: &Vault, lib: &FetchedExport) -> Result<()> {
    match lib.outcome {
        ExportOutcome::Added => vault.add_export(lib.id, &lib.name, lib.head),
        _ => match lib.head {
            Some(head) => vault.set_head(lib.id, head),
            None => Ok(()),
        },
    }
}

/// Whether `descendant` is `ancestor` or has it among its parents, through both vaults' snapshots
/// (this vault's first, then the catalog's), and those this vault pruned.
fn descends(vault: &Vault, catalog: &FxHashMap<Hash, Vec<Hash>>, descendant: Hash, ancestor: Hash) -> Result<bool> {
    let pruned = vault.pruned()?;
    let mut seen = FxHashSet::default();
    let mut queue = vec![descendant];
    while let Some(id) = queue.pop() {
        if id == ancestor {
            return Ok(true);
        }
        if !seen.insert(id) {
            continue;
        }
        let parents = match vault.load_info(&id) {
            Ok(info) => info.parents,
            Err(Error::NotFound(_)) => match (catalog.get(&id), pruned.get(&id)) {
                (Some(p), _) => p.clone(),
                (None, Some(p)) => p.parents.clone(),
                (None, None) => Vec::new(),
            },
            Err(e) => return Err(e),
        };
        queue.extend(parents);
    }
    Ok(false)
}

#[cfg(test)]
mod tests;
