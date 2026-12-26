//! Mixes: which of the drives' tracks a recorded DJ set plays.

use std::path::{Path, PathBuf};

use rustc_hash::{FxHashMap, FxHashSet};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::collection::{CollectionRef, collection_source};
use super::jobs::{group_of, known_clones};
use super::{default_drive, known_drives, lead_clone, mounted_exports, registry, resolve_drive};
use crate::device::Device;
use crate::mix::index::{Cache, IndexReport};
use crate::mix::prefs::MixPrefs;
use crate::mix::report::{self, Drive, Drives, PlayExtras, SavedReport, ShownFields};
use crate::mix::{Identifier, MixReport, MixSource, SourceLibrary};
use crate::profile::ProfilePrefs;
use crate::progress::Ctx;
use crate::vault::Vault;
use crate::{Error, Result, fleet, fsutil, op};

/// The drive whose library mixes are matched against: the one named, else the one a command
/// takes when given none (see [`default_drive`]).
pub fn mix_drive(spec: Option<&str>) -> Result<Device> {
    match spec {
        Some(spec) => resolve_drive(spec),
        None => default_drive(registry().as_ref(), "match against"),
    }
}

/// Where a mix's tracks are looked for, each with the name of the export it's a clone of: the
/// drive named (an export's name meaning its lead clone), else every mounted export (its lead
/// clone, see [`lead_clone`]; archive and retired drives left out) and then every mounted
/// rekordbox drive linked to no export. With none mounted, the error names the drives to plug in.
pub fn mix_sources(spec: Option<&str>) -> Result<Vec<(Device, Option<String>)>> {
    let vault = registry();
    let exports: FxHashMap<Uuid, String> = match &vault {
        Some(v) => v.exports()?.into_iter().map(|e| (e.id, e.name)).collect(),
        None => FxHashMap::default(),
    };
    if let Some(spec) = spec {
        let device = resolve_drive(spec)?;
        let export = device.state().and_then(|s| s.export_id).and_then(|id| exports.get(&id).cloned());
        return Ok(vec![(device, export)]);
    }
    let mounted = mounted_exports();
    if mounted.is_empty() {
        return Err(nothing_mounted(vault.as_ref()));
    }
    let (linked, unlinked): (Vec<Device>, Vec<Device>) =
        mounted.into_iter().partition(|d| d.state().is_some_and(|s| s.export_id.is_some()));
    let mut sources = Vec::new();
    for set in fleet::sets(vault.as_ref(), &linked)?.into_iter().filter(|s| !s.members.is_empty()) {
        let export = set.export.clone();
        sources.push((lead_clone(vault.as_ref(), &group_of(set), &Ctx::silent())?, export));
    }
    for device in unlinked {
        sources.push((device, None));
    }
    if sources.is_empty() {
        return Err(Error::NotFound(
            "a mounted rekordbox drive but archive and retired ones (give one's mount path to match against it)".into(),
        ));
    }
    Ok(sources)
}

/// [`mix_sources`]' drives with their exports read.
pub fn read_sources(drives: Vec<(Device, Option<String>)>) -> Result<Vec<SourceLibrary>> {
    drives.into_iter().map(|(d, export)| SourceLibrary::read(d, export)).collect()
}

/// [`mix_sources`]' drives read, then each export none of them is a drive of as the vault keeps
/// it (the export named, when none of its drives is plugged in), then rekordbox's `collection`
/// when it's asked for. With either, no drive mounted is no error.
pub fn mix_libraries(spec: Option<&str>, collection: Option<&CollectionRef>) -> Result<Vec<SourceLibrary>> {
    let (drives, unmounted) = match mix_sources(spec) {
        Ok(drives) => (drives, None),
        Err(e @ Error::NotFound(_)) => (Vec::new(), Some(e)),
        Err(e) => return Err(e),
    };
    let mut sources = read_sources(drives)?;
    if let Some(vault) = registry() {
        let exports = match spec {
            None => vault.exports()?,
            Some(spec) if unmounted.is_some() => vault.find_export(spec)?.into_iter().collect(),
            Some(_) => Vec::new(),
        };
        let plugged: FxHashSet<Uuid> = sources.iter().filter_map(|s| s.device.state()?.export_id).collect();
        for export in exports.iter().filter(|e| !plugged.contains(&e.id)) {
            sources.extend(SourceLibrary::kept(&vault, export)?);
        }
    }
    if let Some(e) = unmounted.filter(|_| sources.is_empty() && (spec.is_some() || collection.is_none())) {
        return Err(e);
    }
    if let Some(c) = collection {
        sources.push(collection_source(c)?);
    }
    Ok(sources)
}

/// Why there's nothing to match against: no rekordbox drive is mounted. Which of the vault's
/// exports' drives to plug in, when it knows some.
fn nothing_mounted(vault: Option<&Vault>) -> Error {
    let exports = vault.and_then(|v| v.exports().ok()).unwrap_or_default();
    let known = exports.iter().filter_map(|e| {
        let names = known_clones(vault?, e.id);
        (!names.is_empty()).then(|| format!("{}'s drives ({})", e.name, op::either(names.into_iter())))
    });
    match op::either(known) {
        known if known.is_empty() => {
            Error::NotFound("a mounted rekordbox drive (plug one in, or give its mount path)".into())
        }
        known => {
            Error::NotFound(format!("a mounted rekordbox drive (plug in one of {known}, or give a drive's mount path)"))
        }
    }
}

#[derive(Debug, Clone, Default, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct IndexMixLibrary {
    /// Default: every mounted export and rekordbox drive, then each export the vault keeps with
    /// none of its drives plugged in, or only archive or retired ones (see [`mix_libraries`]).
    #[serde(default)]
    pub drive: Option<String>,
    /// Also rekordbox's collection on this computer, after the drives (`{}`: rekordbox's own).
    #[serde(default)]
    pub collection: Option<CollectionRef>,
}

/// Fingerprint the tracks mixes are matched against ahead of identifying them (identifying does
/// this on demand). Fingerprints are cached in the vault, so each audio file is decoded once.
pub fn mix_index(vault: &Vault, req: &IndexMixLibrary, ctx: &Ctx<'_>) -> Result<IndexReport> {
    let sources = mix_libraries(req.drive.as_deref(), req.collection.as_ref())?;
    Ok(Identifier::of(sources, &Cache::in_vault(vault), &MixPrefs::load(vault)?, ctx)?.report)
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
pub struct IdentifyMix {
    /// Audio file or Audacity project (`.aup3`/`.aup4`).
    pub mix: PathBuf,
    /// The drive or export to look in. Default: every mounted export and rekordbox drive, then
    /// each export the vault keeps with none of its drives plugged in, or only archive or retired
    /// ones (see [`mix_libraries`]).
    #[serde(default)]
    pub drive: Option<String>,
    /// Also rekordbox's collection on this computer, after the drives (`{}`: rekordbox's own).
    #[serde(default)]
    pub collection: Option<CollectionRef>,
    /// Playback speeds to search, as a fraction: 0.16 is ±16%.
    #[serde(default)]
    pub tempo_range: Option<f64>,
    /// The mix's cover, an image file, for its report and export (instead of one embedded in
    /// the recording). Checked before identifying.
    #[serde(default)]
    pub cover: Option<PathBuf>,
}
/// `mix.identify`'s request ([`super::mix_identify_cached`]): the mix, and what to answer with
/// its report.
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct IdentifyMixRequest {
    #[serde(flatten)]
    pub identify: IdentifyMix,
    /// Also each play's overview waveform, hot cues and phrases (`extras`), for following
    /// along without asking for every track's analysis.
    #[serde(default)]
    pub extras: bool,
    /// Keep the report in the vault's reports folder (`saved` is its id; see
    /// [`mix_reports_list`]).
    #[serde(default)]
    pub save: bool,
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ExportMix {
    #[serde(flatten)]
    pub identify: IdentifyMix,
    /// Also write the document to this file.
    #[serde(default)]
    pub output: Option<PathBuf>,
    /// Replace a file already at `output` (refused otherwise).
    #[serde(default)]
    pub replace: bool,
}

/// A mix's report with what a front end needs to show it and follow along.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct IdentifiedMix {
    #[serde(flatten)]
    pub report: MixReport,
    /// Audio a browser can play for the mix: the recording, or for an Audacity project an export
    /// next to it (the file is there; `null` when there's none).
    pub audio: Option<PathBuf>,
    /// Each play's overview waveform, hot cues and phrases from the drive its track was found
    /// on, in the order of `plays` (asked for with `extras`; empty when none is mounted, and a
    /// play's own empty when its drive isn't).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub extras: Vec<PlayExtras>,
    /// The id the report is kept under in the vault's reports (`mix.reports.get`), when saved.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub saved: Option<String>,
}

impl IdentifiedMix {
    /// `report`, with its audio and the extras its sources' `drives` give (when asked for).
    pub(crate) fn of(report: MixReport, drives: &Drives<'_>, extras: bool) -> IdentifiedMix {
        let extras = match extras && drives.iter().any(Option::is_some) {
            true => report
                .plays
                .iter()
                .enumerate()
                .map(|(i, p)| report::drive_of(drives, p).map(|d| report::extras(d, p, i, false)).unwrap_or_default())
                .collect(),
            false => Vec::new(),
        };
        let audio = report::playable_audio(&report.mix.path).filter(|a| a.is_file());
        IdentifiedMix { report, audio, extras, saved: None }
    }
}

/// A kept report's sources, read, in its order: each drive mounted (found by its identity, or by
/// its name without one), each export as the vault kept it, and rekordbox's collection on this
/// computer, else `None`.
fn report_drives(r: &MixReport) -> Vec<Option<SourceLibrary>> {
    let mut mounted = known_drives(true);
    let vault = registry();
    r.sources
        .iter()
        .map(|s| match s {
            MixSource::Collection { .. } => collection_source(&CollectionRef::default()).ok(),
            MixSource::Kept { export_id, snapshot, .. } => kept_source(vault.as_ref()?, *export_id, *snapshot),
            MixSource::Drive { .. } => {
                let d = mounted.swap_remove(mounted.iter().position(|d| s.is(d))?);
                SourceLibrary::read(d, None).ok()
            }
        })
        .collect()
}

/// The export `export_id` as `snapshot` left it, though the export has moved on since.
fn kept_source(vault: &Vault, export_id: Uuid, snapshot: crate::hash::Hash) -> Option<SourceLibrary> {
    let export = vault.export_by_id(export_id).ok()??;
    SourceLibrary::kept(vault, &crate::vault::ExportRecord { head: Some(snapshot), ..export }).ok()?
}

/// [`report_drives`], as the report's pages take them, showing `fields`.
fn drives_of<'a>(held: &'a [Option<SourceLibrary>], fields: Option<ShownFields<'a>>) -> Vec<Option<Drive<'a>>> {
    let drive = |s: &'a SourceLibrary| Drive { fields, cues: s.cues.as_deref(), ..Drive::new(&s.device, &s.library) };
    held.iter().map(|h| h.as_ref().map(drive)).collect()
}

#[derive(Debug, Clone, Default, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ReportRef {
    /// The report's id (`mix.reports.list`).
    pub id: String,
    /// Also each play's waveform, hot cues and phrases, from the drive its track was found on
    /// when it's mounted.
    #[serde(default)]
    pub extras: bool,
}

/// The reports kept in the vault's reports folder, newest first.
pub fn mix_reports_list(vault_root: &Path) -> Result<Vec<SavedReport>> {
    report::list(vault_root)
}

/// A report kept in the vault's reports folder.
pub fn mix_report_get(vault_root: &Path, req: &ReportRef) -> Result<IdentifiedMix> {
    let r = report::load(vault_root, &req.id)?;
    let held = if req.extras { report_drives(&r) } else { Vec::new() };
    let mut got = IdentifiedMix::of(r, &drives_of(&held, None), req.extras);
    got.saved = Some(req.id.clone());
    Ok(got)
}

#[derive(Debug, Clone, Default, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ReportHtml {
    /// The report's id (`mix.reports.list`).
    pub id: String,
    /// Also answer the page itself (otherwise just where it is).
    #[serde(default)]
    pub inline: bool,
}

/// Where a report's interactive page was written.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct ReportPage {
    pub id: String,
    /// `<id>.html` in the vault's reports folder: open it in a browser or a webview.
    pub path: PathBuf,
    pub bytes: u64,
    /// The page, when asked for with `inline`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub html: Option<String>,
}

/// Write a kept report's interactive page into the vault's reports folder (again), with the
/// tracks' waveforms, cues, phrases, covers and the `fields` shown from the drives they were
/// found on when they're mounted, the mix's audio linked relative to the page, and the tracks the
/// profile hides unnamed.
pub fn mix_report_html(vault: &Vault, req: &ReportHtml, fields: Option<ShownFields<'_>>) -> Result<ReportPage> {
    let r = report::load(vault.root(), &req.id)?;
    let held = report_drives(&r);
    let path = report::reports_dir(vault.root()).join(format!("{}.html", req.id));
    let audio = report::playable_audio(&r.mix.path).filter(|a| a.is_file());
    let page = report::page(&r, &drives_of(&held, fields), audio.as_deref(), &path, &ProfilePrefs::load(vault)?, false);
    fsutil::write_atomic(&path, page.as_bytes())?;
    Ok(ReportPage { id: req.id.clone(), path, bytes: page.len() as u64, html: req.inline.then_some(page) })
}
