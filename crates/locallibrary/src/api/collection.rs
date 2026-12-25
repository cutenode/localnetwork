//! rekordbox's own collection (`master.db`) on this computer: read only, what a drive lacks
//! against it, and exporting it to a drive or folder.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use super::{resolve_drive, write_estimate};
use crate::collection_export::{self, CollectionExportOptions, CollectionExportPlan, CollectionExportReport};
use crate::collection_write;
use crate::device::Device;
use crate::error::{Action, Reason};
use crate::import::{self, MatchKind, Matcher, Status};
use crate::merge::{self, MergeOptions, PlaylistMode};
use crate::mix::SourceLibrary;
use crate::model::{Library, TrackRef};
use crate::op::{AnyPlanned, Operation, Planned, Probe, Touched, bytes};
use crate::progress::Ctx;
use crate::vault::Vault;
use crate::{Error, Result};
use loclib_drive_speed::Work;
use loclib_model::diff::{self, PlaylistDiff};
use loclib_rekordbox_db::masterdb::{self, CloudFolders, Collection, CollectionInfo, TagCategory};

/// Which `master.db` to read, and how.
#[derive(Debug, Clone, Default, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct CollectionRef {
    /// Default: `$LOCALLIBRARY_MASTERDB`, else rekordbox's own (see [`masterdb::default_path`]).
    #[serde(default)]
    pub db: Option<PathBuf>,
    /// SQLCipher passphrase. Default: `$LOCALLIBRARY_MASTERDB_KEY`, else the one every rekordbox
    /// 6/7 installation uses.
    #[serde(default)]
    pub key: Option<String>,
}

/// Read the collection `req` names. Under another key, the request is offered again with the key
/// to give (`key`, where the request takes a [`CollectionRef`] flattened, as these do).
pub fn open_collection(req: &CollectionRef) -> Result<Collection> {
    masterdb::open(&collection_path(req.db.as_deref())?, &masterdb::resolve_key(req.key.as_deref()))
        .map_err(|e| ask_for_key(e.into(), serde_json::json!({ "key": null })))
}

/// `e`, when `master.db` is under another key, with the request offered again with `params` added:
/// the key to give, where that request takes it.
pub(crate) fn ask_for_key(e: Error, params: serde_json::Value) -> Error {
    match e.reason() {
        Some(Reason::WrongKey) => e.action(Action::retry(params, "Give the key")),
        _ => e,
    }
}

/// The `master.db` to read: `db`, else rekordbox's own ([`masterdb::default_path`]), once it's
/// there.
pub(crate) fn collection_path(db: Option<&Path>) -> Result<PathBuf> {
    let path = match db {
        Some(p) => p.to_path_buf(),
        None => masterdb::default_path().ok_or_else(|| {
            Error::NotFound(
                "rekordbox's collection: give the master.db to read (rekordbox runs on macOS and Windows; a debug \
                 build reads only the one given or named by LOCALLIBRARY_MASTERDB)"
                    .into(),
            )
        })?,
    };
    if !path.is_file() {
        return Err(Error::NotFound(format!(
            "rekordbox collection {} (is rekordbox 6 or 7 installed?)",
            path.display()
        )));
    }
    Ok(path)
}

/// The collection `req` names, as a place a mix's tracks are looked for: read from
/// [`crate::mix::COLLECTION_ROOT`], its audio where it is on this computer.
pub fn collection_source(req: &CollectionRef) -> Result<SourceLibrary> {
    let c = open_collection(req)?;
    let library = c.library_from_root(&CloudFolders::this_computer());
    SourceLibrary::collection(Arc::new(library), Arc::new(c.cues))
}

pub fn collection_info(req: &CollectionRef) -> Result<CollectionInfo> {
    Ok(open_collection(req)?.info())
}

/// Everything `collection.library` returns: counts, the library (tracks, playlists, history), cues
/// by track and My Tags.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct CollectionView {
    pub info: CollectionInfo,
    pub library: Library,
    pub cues: indexmap::IndexMap<u32, Vec<crate::anlz::Cue>>,
    pub tags: Vec<TagCategory>,
}

pub fn collection_library(req: &CollectionRef) -> Result<CollectionView> {
    let c = open_collection(req)?;
    Ok(CollectionView { info: c.info(), library: c.library, cues: c.cues, tags: c.tags })
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct CollectionDiffRequest {
    #[serde(flatten)]
    pub collection: CollectionRef,
    pub drive: String,
    /// Only this playlist, or the playlists in this folder (and no track-level changes).
    #[serde(default)]
    pub playlist: Option<String>,
}

/// What the drive lacks against the collection (`diff.added_*`), and what only it has.
pub fn collection_diff(req: &CollectionDiffRequest) -> Result<DriveDiff> {
    let d = resolve_drive(&req.drive)?;
    let drive = d.library()?;
    let collection = open_collection(&req.collection)?;
    diff_drive(&collection, &drive, &d.name(), req.playlist.as_deref())
}

/// [`collection_diff`]: `diff.added_*` is what the drive lacks, `diff.removed_*` what only the
/// drive has, and changed tracks are details the collection has since changed (or the drive was
/// edited).
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct DriveDiff {
    /// Collection tracks found on the drive by their file.
    pub matched_by_file: usize,
    /// Found by ISRC, or artist, title and length.
    pub matched_by_details: usize,
    /// Collection tracks only a loose match (title alone, or similar words) finds on the drive;
    /// counted as missing from it.
    pub uncertain: Vec<TrackRef>,
    pub diff: PlaylistDiff,
}

/// What `drive` (a drive's export) lacks against `collection`, and what it has that the
/// collection doesn't: tracks, playlists and their entries, through [`diff::between`] with the
/// drive on the left. Collection tracks are found on the drive by file name and the folders above
/// it, then ISRC, then artist, title and length ([`import::Matcher`]); a track only a looser match
/// finds counts as missing, and is listed in `uncertain`. A `playlist` neither has is refused.
fn diff_drive(
    collection: &Collection,
    drive: &Library,
    drive_label: &str,
    playlist: Option<&str>,
) -> Result<DriveDiff> {
    diff::check_playlist(drive, &collection.library, playlist)?;
    let matcher = Matcher::new(drive);
    let drive_track = drive.track_lookup();
    let mut translated = collection.library.clone();
    let (mut by_file, mut by_details, mut uncertain) = (0, 0, Vec::new());
    for t in &mut translated.tracks {
        let entry = import::Entry {
            title: t.title.clone(),
            artist: t.artist.clone(),
            album: (!t.album.is_empty()).then(|| t.album.clone()),
            mix: (!t.mix_name.is_empty()).then(|| t.mix_name.clone()),
            duration_secs: (t.duration_secs > 0).then_some(t.duration_secs),
            path: (!t.file_path.is_empty()).then(|| t.file_path.clone()),
            isrc: (!t.isrc.is_empty()).then(|| t.isrc.clone()),
            ..Default::default()
        };
        match matcher.find(&entry) {
            Status::Found { track_id, how } if how != MatchKind::Title && how != MatchKind::Fuzzy => {
                // The matcher finds only the drive's own tracks.
                let Some(d) = drive_track(track_id) else { continue };
                t.file_path = d.file_path.clone();
                if how == MatchKind::Path { by_file += 1 } else { by_details += 1 }
            }
            Status::Missing => {}
            _ => uncertain.push(TrackRef::from(&*t)),
        }
    }
    Ok(DriveDiff {
        matched_by_file: by_file,
        matched_by_details: by_details,
        uncertain,
        diff: diff::between(drive, &translated, (drive_label, "rekordbox collection"), playlist),
    })
}

#[cfg(test)]
mod tests;

#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct CollectionExportRequest {
    #[serde(flatten)]
    pub collection: CollectionRef,
    /// The drive or folder to export to.
    pub drive: String,
    #[serde(default, flatten)]
    pub options: CollectionExportOptions,
}

/// What exporting the collection to a drive or folder would copy and remove.
pub fn collection_export_plan(
    req: &CollectionExportRequest,
    ctx: &Ctx<'_>,
) -> Result<Planned<CollectionExportPlan, CollectionExportOptions>> {
    let collection = open_collection(&req.collection)?;
    let planned = export_planned("collection export", &req.drive, &req.options, ctx, |d, ext| {
        collection_export::plan(&collection, &CloudFolders::this_computer(), d, &req.options, ext, ctx)
    })?;
    // rekordbox saving its collection in between makes the plan stale.
    planned.touches(Touched::path(&collection.path, false, vec![Probe::Stamp(vec![String::new()])])).guard(None)
}

/// Adding the queue `req.options.queue` names to the drive `req.drive`, as rekordbox's Export
/// playlist does: its tracks the drive already has (the same file, or the same artist, title and
/// length) aren't copied again, the others are, with their analysis and artwork, and the playlist
/// goes in at its path (added to, if the drive has one there). The rest of the drive's export is
/// left as it is.
///
/// The queue is exported to a folder on this computer first (cloned from the audio files where the
/// disk can), which is then merged into the drive ([`merge`]). A drive with no library gets the
/// export itself ([`collection_export_plan`]).
pub fn collection_queue_plan(req: &CollectionExportRequest, ctx: &Ctx<'_>) -> Result<Box<dyn AnyPlanned>> {
    let Some(queue) = req.options.queue.clone() else {
        return Err(Error::invalid("there's no queue to add"));
    };
    if !req.options.playlists.is_empty() || req.options.all {
        return Err(Error::invalid("a queue is added on its own, without playlists or all"));
    }
    let target = resolve_drive(&req.drive)?;
    if !target.has_export() {
        return Ok(Box::new(collection_export_plan(req, ctx)?));
    }
    let collection = open_collection(&req.collection)?;
    Ok(Box::new(queue_planned(&collection, &CloudFolders::this_computer(), &target, queue, ctx)?))
}

/// [`collection_queue_plan`] onto `target`, which has a library: the queue exported from
/// `collection` (its files found through `cloud`) to a folder, merged into `target`.
pub(crate) fn queue_planned(
    collection: &Collection,
    cloud: &CloudFolders,
    target: &Device,
    queue: collection_export::QueueExport,
    ctx: &Ctx<'_>,
) -> Result<Planned<merge::MergePlan, MergeOptions>> {
    let staged = tempfile::Builder::new()
        .prefix("locallibrary-queue-")
        .tempdir()
        .map_err(|e| Error::Io { path: std::env::temp_dir(), source: e })?;
    let mut stage = Device::open(staged.path())?;
    let export = CollectionExportOptions { queue: Some(queue.clone()), ..Default::default() };
    // No exportExt.pdb in the folder: the merge brings the queue's My Tags in from its OneLibrary.
    let exported = collection_export::plan(collection, cloud, &stage, &export, false, ctx)?;
    collection_export::apply(&exported, &mut stage, None, ctx)?;
    let options = MergeOptions { playlists: PlaylistMode::ByName, ..Default::default() };
    let mut plan = merge::plan(&stage, target, &options, ctx)?;
    // The folder is gone once the plan is: the drive doesn't take its state in.
    plan.takes_in_source = false;
    plan.staged = Some(std::sync::Arc::new(staged));
    let mut warnings = exported.warnings.clone();
    warnings.extend(plan.warnings.iter().cloned());
    let summary = vec![
        format!("add {} to {} ({} track(s))", queue.playlist, target.name(), exported.tracks),
        format!(
            "copy {} track(s) ({}); {} already on it",
            plan.new_tracks.len(),
            bytes(plan.copy_bytes),
            plan.matched_tracks
        ),
    ];
    let noop = plan.is_noop();
    Planned::new("collection queue", plan, options)
        .summary(summary)
        .warnings(warnings)
        .noop(noop)
        .touches(Touched::library(target, true))
        .touches(Touched::library(&stage, false))
        .reaching_clones(ctx)?
        .guard(None)
}

/// An export (`operation`) to the drive or folder `drive` names, as `plan` plans it with `options`
/// and whether to write `exportExt.pdb` (the `exportExtPdb` flag: it's checked on real players
/// first): a folder that isn't there yet is made for it, and taken away again when planning
/// fails. For the caller to add what else it touches to, and guard.
pub(crate) fn export_planned(
    operation: impl Into<std::borrow::Cow<'static, str>>,
    drive: &str,
    options: &CollectionExportOptions,
    ctx: &Ctx<'_>,
    plan: impl FnOnce(&Device, bool) -> Result<CollectionExportPlan>,
) -> Result<Planned<CollectionExportPlan, CollectionExportOptions>> {
    let ext =
        super::flags_root(None).is_some_and(|root| crate::flags::check(&root, crate::flags::keys::EXPORT_EXT_PDB));
    let made = make_folder(drive)?;
    let planned = resolve_drive(drive).and_then(|d| Ok((plan(&d, ext)?, d)));
    let (mut plan, d) = match planned {
        Ok(p) => p,
        Err(e) => {
            if let Some(dir) = &made {
                let _ = std::fs::remove_dir(dir);
            }
            return Err(e);
        }
    };
    plan.made_folder = made.is_some();
    let what = match plan.playlists.as_slice() {
        [] => plan.what(),
        p => p.join(", "),
    };
    let mut summary = vec![
        format!("export {what} to {} ({} track(s), {} playlist(s))", plan.target, plan.tracks, plan.playlist_count),
        format!(
            "copy {} file(s) ({}), remove {} file(s) ({})",
            plan.copies.len(),
            bytes(plan.copy_bytes),
            plan.deletes.len(),
            bytes(plan.delete_bytes)
        ),
    ];
    if plan.downloads > 0 {
        summary.push(format!(
            "download {} online-only file(s) ({}) from cloud storage",
            plan.downloads,
            bytes(plan.download_bytes)
        ));
    }
    if !plan.smart.is_empty() {
        summary.push(format!(
            "keep a smart rule for {} intelligent playlist(s), so `smart apply` keeps them up to date",
            plan.smart.len()
        ));
    }
    let destructive = !plan.deletes.is_empty() || plan.replaces_export;
    let warnings = plan.warnings.clone();
    let work = Work::copying(d.root(), plan.copies.iter().map(|c| (c.path.as_str(), c.size)));
    let estimate = write_estimate(&d, if plan.downloads > 0 { work.plus("downloads") } else { work }, ctx)?;
    Ok(Planned::new(operation, plan, options.clone())
        .summary(summary)
        .estimated(estimate)
        .warnings(warnings)
        .destructive(destructive)
        .overwrite_archive(options.overwrite_archive)
        .touches(Touched::library(&d, true)))
}

/// A folder `spec` names that isn't there yet, made to export into; not the folders above it, as a
/// missing `/Volumes/USB` means a drive that isn't mounted.
fn make_folder(spec: &str) -> Result<Option<PathBuf>> {
    let path = Path::new(spec);
    let path_like = path.is_absolute() || spec.contains(['/', '\\']) || spec.starts_with('.');
    if !path_like || path.exists() {
        return Ok(None);
    }
    match std::fs::create_dir(path) {
        Ok(()) => Ok(Some(path.to_path_buf())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Err(Error::NotFound(format!(
            "{}, the folder to export into (is its drive mounted?)",
            path.parent().unwrap_or(path).display()
        ))),
        Err(e) => Err(Error::Io { path: path.to_path_buf(), source: e }),
    }
}

impl Operation for CollectionExportPlan {
    type Request = CollectionExportOptions;
    type Report = CollectionExportReport;

    fn apply(
        planned: &Planned<Self, CollectionExportOptions>,
        vault: Option<&Vault>,
        ctx: &Ctx<'_>,
    ) -> Result<CollectionExportReport> {
        let mut dst = planned.drive(0)?;
        crate::fleet::check_target(vault, &dst, planned.request().overwrite_archive)?;
        let report = collection_export::apply(&planned.plan, &mut dst, vault, ctx)?;
        if let Some(vault) = vault {
            crate::sync::register_drive(vault, &dst, report.fingerprint)?;
            crate::fleet::record_write(vault, &dst, report.copied_bytes)?;
            keep_smart_rules(vault, &dst, &planned.plan, ctx)?;
        }
        Ok(report)
    }
}

/// Keep the smart rules of the intelligent playlists `plan` exported to `drive` in the vault,
/// and take away those of the ones its last export had and this one doesn't.
fn keep_smart_rules(vault: &Vault, drive: &Device, plan: &CollectionExportPlan, ctx: &Ctx<'_>) -> Result<()> {
    let Some(id) = drive.id().filter(|_| !plan.smart.is_empty() || !plan.smart_gone.is_empty()) else { return Ok(()) };
    let _lock = vault.lock()?;
    let mut all = vault.smart_playlists()?;
    let left = all.keep_for_drive(id, &plan.smart, &plan.smart_gone)?;
    vault.save_smart_playlists(&all)?;
    if let Some(first) = left.first() {
        ctx.warn(format!(
            "{} intelligent playlist(s) got no smart rule, as the vault has another rule for the same path (e.g. {first})",
            left.len()
        ));
    }
    Ok(())
}

/// Plan and export in one go, for callers that don't confirm (see [`collection_export_plan`]).
pub fn collection_export_apply(
    vault: Option<&Vault>,
    req: &CollectionExportRequest,
    ctx: &Ctx<'_>,
) -> Result<CollectionExportReport> {
    collection_export_plan(req, ctx)?.apply(vault, ctx)
}

/// The collection `req` names, and its key, to write.
fn collection_target(req: &CollectionRef) -> Result<(PathBuf, String)> {
    let db = collection_write::canonical(&collection_path(req.db.as_deref())?);
    Ok((db, masterdb::resolve_key(req.key.as_deref())))
}

/// Plan making the collection's cue lists (`contentCue`) agree with its cue rows (see
/// [`collection_write::repair_plan`]).
pub fn collection_repair_plan(
    req: &CollectionRef,
    create_missing: bool,
) -> Result<Planned<collection_write::CollectionRepairPlan>> {
    let (db, key) = collection_target(req)?;
    collection_write::repair_plan(&db, &key, create_missing)
}

/// Plan writing the collection's waiting edits now.
pub fn collection_apply_plan(
    vault: &Vault,
    req: &CollectionRef,
) -> Result<Planned<collection_write::CollectionFlushPlan>> {
    let (db, key) = collection_target(req)?;
    collection_write::apply_staged_plan(vault, &db, &key)
}

/// Plan taking back the latest edit of the collection made here (see [`collection_write::undo_plan`]).
pub fn collection_undo_plan(
    vault: &Vault,
    req: &CollectionRef,
) -> Result<Planned<collection_write::CollectionUndoPlan>> {
    let (db, key) = collection_target(req)?;
    collection_write::undo_plan(vault, &db, &key)
}

/// Plan writing the beat grid `beats` (and the tempo it sets) to the track `track` (by the id the
/// collection's reader gives it, named `name`) of the collection `req` names: a grid moved by hand
/// in the player ([`collection_write::analysis_plan`]).
pub fn collection_grid_plan(
    req: &CollectionRef,
    track: u32,
    name: String,
    beats: Vec<crate::anlz::Beat>,
) -> Result<Planned<collection_write::AnalysisPlan>> {
    let c = open_collection(req)?;
    let id = c.content_ids.get(&track).cloned().unwrap_or_else(|| track.to_string());
    let edit = crate::collection_analysis::CollectionAnalysis {
        analysis: crate::analysis_edit::NewAnalysis { beats: Some(beats), ..Default::default() },
        ..Default::default()
    };
    let t = collection_write::AnalysisTrack::new(id, name, edit);
    let db = collection_path(req.db.as_deref())?;
    collection_write::analysis_plan(
        &db,
        &masterdb::resolve_key(req.key.as_deref()),
        "move the beat grid".into(),
        vec![t],
    )
}

/// Plan putting the collection back as one of its backups holds it, the latest unless `id` (or a
/// unique prefix of it) names one (see [`collection_write::restore_plan`]).
pub fn collection_restore_plan(
    vault: &Vault,
    req: &CollectionRef,
    id: Option<&str>,
) -> Result<Planned<collection_write::CollectionRestorePlan>> {
    let (db, key) = collection_target(req)?;
    collection_write::restore_plan(vault, &db, &key, id)
}

/// The cue edits waiting for the collection, held ones too (see [`collection_write::staged`]).
pub fn collection_staged(vault: &Vault, req: &CollectionRef) -> Result<Vec<collection_write::Staged>> {
    let (db, _) = collection_target(req)?;
    collection_write::staged(vault, &db)
}

/// Drop the cue edit waiting for the collection whose id is `id`, or starts with it: what it was.
pub fn collection_drop(vault: &Vault, req: &CollectionRef, id: &str, ctx: &Ctx<'_>) -> Result<String> {
    let (db, _) = collection_target(req)?;
    match collection_write::drop_staged(vault, &db, id, ctx)? {
        Some(dropped) => Ok(dropped.edit.describe()),
        None => Err(Error::NotFound(format!("a cue edit {id} waiting for rekordbox's collection"))),
    }
}
