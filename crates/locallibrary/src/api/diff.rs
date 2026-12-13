//! Playlist diffs between drives and snapshots, and what putting an undo copy back would change.

use schemars::JsonSchema;
use serde::Deserialize;

use super::resolve_drive;
use crate::device::Device;
use crate::doctor::Databases;
use crate::vault::{Snapshot, Vault};
use crate::{Error, Result};
use loclib_model::diff::{self, PlaylistDiff};

/// A library to read: a drive, or a snapshot in the vault.
pub(super) enum Endpoint<'s> {
    Drive(Device),
    Snapshot(&'s Vault, Snapshot),
}

impl Endpoint<'_> {
    pub(super) fn label(&self) -> String {
        match self {
            Endpoint::Drive(d) => d.name(),
            Endpoint::Snapshot(_, s) => format!("snapshot {}", s.id.short()),
        }
    }

    /// Both databases' libraries.
    pub(super) fn databases(&self) -> Result<Databases> {
        match self {
            Endpoint::Drive(d) => Databases::read(d),
            Endpoint::Snapshot(vault, s) => Databases::from_snapshot(vault, s),
        }
    }
}

/// A snapshot by id prefix, with or without `snapshot:` in front.
pub(super) fn snapshot(vault: &Vault, spec: &str) -> Result<Snapshot> {
    let prefix = spec.strip_prefix("snapshot:").unwrap_or(spec);
    vault.load_snapshot(&vault.resolve_snapshot(prefix)?)
}

/// `snapshot:<id prefix>`, a drive (path, name or id), or an export in the vault: its lead clone
/// when one of its drives is plugged in (see [`resolve_drive`]), else its latest snapshot.
pub(super) fn resolve_endpoint<'s>(vault: Option<&'s Vault>, spec: &str) -> Result<Endpoint<'s>> {
    let need_vault = || Error::invalid(format!("{spec:?} is in the vault, but there is no vault"));
    if spec.starts_with("snapshot:") {
        let vault = vault.ok_or_else(need_vault)?;
        return Ok(Endpoint::Snapshot(vault, snapshot(vault, spec)?));
    }
    match resolve_drive(spec) {
        Ok(d) => Ok(Endpoint::Drive(d)),
        Err(e @ Error::NotFound(_)) => {
            let Some((vault, lib)) = vault.and_then(|s| s.find_export(spec).ok().flatten().map(|l| (s, l))) else {
                return Err(e);
            };
            let head = lib.head.ok_or_else(|| Error::NotFound(format!("export {:?} has no snapshots", lib.name)))?;
            Ok(Endpoint::Snapshot(vault, vault.load_snapshot(&head)?))
        }
        Err(e) => Err(e),
    }
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct DiffRequest {
    /// An export (its newest drive plugged in, else its latest snapshot), a drive, or
    /// `snapshot:<id prefix>`.
    pub left: String,
    pub right: String,
    /// Only this playlist, or the playlists in this folder.
    #[serde(default)]
    pub playlist: Option<String>,
}

/// How the playlists of `right` differ from `left`'s.
pub fn diff(vault: Option<&Vault>, req: &DiffRequest) -> Result<PlaylistDiff> {
    let left = resolve_endpoint(vault, &req.left)?;
    let right = resolve_endpoint(vault, &req.right)?;
    let (l, r) = (left.databases()?, right.databases()?);
    let playlist = req.playlist.as_deref();
    // A playlist only OneLibrary has (a CDJ-3000X makes them there) is found there.
    let in_onelibrary = l.beside().zip(r.beside()).is_some_and(|(a, b)| diff::check_playlist(a, b, playlist).is_ok());
    if !in_onelibrary {
        diff::check_playlist(l.primary(), r.primary(), playlist)?;
    }
    Ok(both_between(&l, &r, (&left.label(), &right.label()), playlist))
}

/// [`diff::between`] the exports players see, with the differences of the OneLibrary databases
/// beside them added where both sides have one (a CDJ-3000X writes only to OneLibrary).
fn both_between(left: &Databases, right: &Databases, labels: (&str, &str), playlist: Option<&str>) -> PlaylistDiff {
    let mut out = diff::between(left.primary(), right.primary(), labels, playlist);
    if let (Some(a), Some(b)) = (left.beside(), right.beside()) {
        out.add(diff::between(a, b, labels, playlist));
    }
    out
}

/// How `d` would differ with the undo copy `backed_up` put back (a database that can't be read
/// counts as empty).
pub(super) fn to_undo_copy(d: &Device, backed_up: &Device, label: &str) -> PlaylistDiff {
    match (Databases::read(d), Databases::read(backed_up)) {
        (Ok(now), Ok(then)) => both_between(&now, &then, (&d.name(), label), None),
        (now, then) => {
            let library = |dbs: Result<Databases>| dbs.map(|d| d.primary().clone()).unwrap_or_default();
            diff::between(&library(now), &library(then), (&d.name(), label), None)
        }
    }
}
