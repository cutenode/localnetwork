//! Writing rekordbox's collection (`master.db` on this computer, see [`loclib_rekordbox_db::masterdb`]) to a
//! drive or a folder, as rekordbox's Export does, so a library can be had from this computer
//! without a drive rekordbox exported to. A folder written this way is a drive like any other:
//! `pull` saves it in the vault, and `export push` writes it to any drive. A plugin's library
//! source is written the same way (a `Collected` library, filled by [`crate::plugin`]'s host): its
//! audio files hashed before they're copied, and checked as they are, and analysis files made for
//! tracks that come with cues, beat grids or waveforms.
//!
//! The export holds every track (or those of the chosen playlists), the playlists and folders,
//! cues and My Tags. An intelligent playlist holds the tracks its rules match (see
//! [`loclib_rekordbox_db::masterdb::smartlist`]); one a filter can say gets a smart rule for the target too
//! ([`crate::smart`], kept in the vault), which `smart apply` keeps up to date, and the plan says
//! which are only their tracks as they are now. One whose rules can't be read stays behind. Audio goes in
//! `Contents/<artist>/<album>/`, and each track's analysis files (`.DAT`, `.EXT`, `.2EX`) are
//! rekordbox's own from its `share` folder, in the `PIONEER/USBANLZ` folder rekordbox gives that
//! audio path ([`crate::anlz::AnalysisFolder`]), with the path written into them. Artwork keeps
//! rekordbox's export layout (`PIONEER/Artwork/00001/a1.jpg`, with its `_m` copy), shared by both
//! databases.
//!
//! Tracks Cloud Library Sync keeps in Dropbox or Google Drive are read from the service's folder
//! (see [`loclib_rekordbox_db::masterdb::CloudFolders`]). An online-only file downloads when it's read, a few
//! at a time ahead of the copy; the plan says how many there are, and how big. Analysis or artwork
//! that hasn't finished syncing is
//! copied as it is, with a warning, and a track whose audio isn't on this computer is left out.
//!
//! Writing goes through [`crate::export_write`], as [`crate::pack`] does: only files that
//! differ are copied, so exporting again is quick, and a run stopped part way finishes when it's
//! run again. The databases are built on the target from what was copied (see
//! `convert::build_databases`), with `exportExt.pdb` beside `export.pdb` for players that read
//! that (`tags::new_ext` builds it), so both show My Tags, while the `exportExtPdb` flag is on
//! until real players have read it. The target remembers what it was
//! exported from (`.locallibrary/collection.json`) and which image got which key, so images keep
//! theirs. A library it held that wasn't exported from the collection (or loose files the export
//! would remove) is only replaced when asked, and what only it has (history lists players
//! recorded, changes since the last export) is saved in the vault first, as [`crate::pack`] does.

use indexmap::IndexMap;
use rustc_hash::{FxHashMap, FxHashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use chrono::{DateTime, Utc};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::analysis_edit::{self, NewAnalysis};
use crate::anlz::{self, AnalysisFolder, Bands, Beat, CueFile, CuePoint, PathSlot};
use crate::artwork::{image_key, medium_variant};
use crate::device::{Device, LineageEntry, LineageOp};
use crate::error::IoContext;
use crate::error::{Action, Reason};
use crate::export_write::{self, FileCopy, Planned, Source, Written};
use crate::hash::Hash;
use crate::model::{Library, Track};
use crate::pack::Unsaved;
use crate::paths;
use crate::progress::{Ctx, Event, Phase};
use crate::smart::SmartPlaylist;
use crate::sync::PullOptions;
use crate::tags::{DbTags, TagsByTrack};
use crate::vault::{SnapshotInfo, Vault};
use crate::{Error, Result, convert, cue_edit, edit, fsutil, hash, merge, undo_copy, workers};
use loclib_rekordbox_db::masterdb::{CloudFolders, Collection, SmartList, TagCategory};

const RECORD_FILE: &str = "collection.json";

/// The analysis files a track's `.DAT` comes with, in rekordbox's export (its `.3EX`, which only
/// rekordbox reads, stays behind).
const ANALYSIS_EXTENSIONS: [&str; 3] = ["DAT", "EXT", "2EX"];

#[derive(Debug, Clone, Default, Deserialize, JsonSchema)]
pub struct CollectionExportOptions {
    /// Playlists or folders (paths) to export, with the tracks they use. Empty: every track and
    /// playlist, or the selection the target was last exported with.
    #[serde(default)]
    pub playlists: Vec<String>,
    /// Export every track and playlist, whatever the target was exported with last.
    #[serde(default)]
    pub all: bool,
    /// Replace a library the target holds that wasn't exported from the collection, or the
    /// files on a target with no library.
    #[serde(default)]
    pub replace: bool,
    /// Write to an archive or retired drive (see [`crate::fleet::check_target`]).
    #[serde(default)]
    pub overwrite_archive: bool,
    /// Export these tracks as one playlist instead of the collection's playlists (a queue
    /// arranged in the player). Not with `playlists` or `all`.
    #[serde(default)]
    pub queue: Option<QueueExport>,
}

/// Tracks of the collection to export as one playlist of their own, in their order: a queue
/// arranged in the player, which the collection has no playlist for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct QueueExport {
    /// The playlist's path on the target, like `Sets/2026-11-27`: the folders above it are made.
    pub playlist: String,
    /// The collection's track ids, in playlist order (a track queued twice is listed once).
    pub tracks: Vec<u32>,
}

/// What a target was exported from, kept on the target.
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct CollectionExportRecord {
    /// The `master.db` it was exported from (empty for a plugin's library source).
    pub collection: PathBuf,
    /// The plugin's library source it was built from, `<plugin>:<source>`, instead.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    /// The playlists chosen; empty for the whole collection.
    pub playlists: Vec<String>,
    #[serde(with = "loclib_model::timestamp::Timestamp")]
    pub at: DateTime<Utc>,
    /// The key each image got, by its path in rekordbox's `share` folder (lower-cased), so an
    /// image keeps its key from one export to the next.
    #[serde(default)]
    pub artwork: IndexMap<String, String>,
    /// The paths of the intelligent playlists exported with a smart rule, so the next export
    /// takes away the rules of those it no longer has.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub smart: Vec<String>,
    /// The queue exported instead of playlists, so exporting again writes it again.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub queue: Option<QueueExport>,
}

pub fn record(device: &Device) -> Result<Option<CollectionExportRecord>> {
    fsutil::read_json_opt(&device.state_dir().join(RECORD_FILE))
}

/// The drive no longer holds an export of the collection: a sync, push or pack wrote another
/// library over it.
pub fn forget(device: &Device) -> Result<()> {
    fsutil::remove_if_exists(&device.state_dir().join(RECORD_FILE)).map(|_| ())
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct CollectionExportPlan {
    /// The `master.db` exported (empty for a plugin's library source).
    pub collection: PathBuf,
    /// The plugin's library source written instead, `<plugin>:<source>`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    pub target: String,
    pub target_root: PathBuf,
    /// The playlists chosen (a queue's: the playlist it's written as); empty for the whole
    /// collection.
    pub playlists: Vec<String>,
    /// The queue exported instead of the collection's playlists.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub queue: Option<QueueExport>,
    pub tracks: usize,
    /// Playlists exported (not counting folders).
    pub playlist_count: usize,
    /// Size of the exported library's files.
    pub library_bytes: u64,
    pub copies: Vec<FileCopy>,
    pub copy_bytes: u64,
    /// Files on the target the exported library doesn't use.
    pub deletes: Vec<FileCopy>,
    pub delete_bytes: u64,
    pub unchanged: usize,
    /// Audio files to copy that are online only in Dropbox or Google Drive: copying downloads
    /// them.
    pub downloads: usize,
    pub download_bytes: u64,
    /// Tracks left out because their audio isn't on this computer ("Artist - Title").
    pub missing: Vec<String>,
    /// Tracks whose analysis or artwork Cloud Library Sync hasn't finished bringing to this
    /// computer.
    pub syncing: Vec<String>,
    /// Tracks with an analysis file that can't be read, or (from a plugin's source) whose cues,
    /// beat grid or waveform can't be written: exported without it.
    pub unreadable: Vec<String>,
    /// The target holds a library that wasn't exported from the collection, or files the export
    /// removes though it holds no export.
    pub replaces_export: bool,
    /// The folder exported to was made for this export (see
    /// [`crate::api::collection_export_plan`]): a caller that doesn't apply the plan takes it away.
    pub made_folder: bool,
    /// What the target holds that the export replaces and only it has (history lists players
    /// recorded, changes since the last export): saved in the vault first.
    pub unsaved: Option<Unsaved>,
    /// Space the export needs on the target: the files it copies, its new databases, the undo copy
    /// of what it replaces, and the online-only files it downloads when their cloud folder is on
    /// the same disk.
    pub needed_bytes: u64,
    pub free_space: Option<u64>,
    pub fits: bool,
    pub warnings: Vec<String>,
    /// Intelligent playlists exported with a smart rule for the target (see [`crate::smart`]),
    /// which `smart apply` keeps up to date: kept in the vault once the export is applied.
    pub smart: Vec<SmartPlaylist>,
    /// The paths of the smart rules the target's last export kept that this one doesn't.
    #[serde(skip)]
    pub(crate) smart_gone: Vec<String>,
    /// The exported library: its paths are the target's.
    #[serde(skip)]
    library: Library,
    #[serde(skip)]
    tags: Vec<TagCategory>,
    /// Whether `exportExt.pdb` is written (see [`crate::api::collection_export_plan`]): otherwise
    /// one the target has goes, with a warning, as it no longer matches `export.pdb`.
    #[serde(skip)]
    ext: bool,
    #[serde(skip)]
    artwork: IndexMap<String, String>,
    #[serde(skip)]
    written: Planned,
    /// The analysis files made for the export, until they're copied.
    #[serde(skip)]
    _made: Option<Arc<tempfile::TempDir>>,
}

impl CollectionExportPlan {
    pub fn is_noop(&self) -> bool {
        false // the databases are always rebuilt
    }

    /// What's exported, as messages name it: `rekordbox's collection`, or the source.
    pub fn what(&self) -> String {
        match &self.source {
            None => "rekordbox's collection".into(),
            Some(source) => format!("the library source {source}"),
        }
    }
}

/// A library a drive is built from, whichever program it's read from: rekordbox's collection
/// ([`Collected::rekordbox`]), or a plugin's library source ([`Collected::checked`]). Its tracks'
/// paths are their audio files' on this computer.
pub(crate) struct Collected<'a> {
    /// The plugin's library source it's from (`<plugin>:<source>`), if it's from one.
    source: Option<String>,
    /// Tracks, playlists and folders.
    library: Library,
    /// My Tags: categories in order, each with its tags and their tracks.
    tags: Vec<TagCategory>,
    /// Ids of intelligent playlists, and the rules of those whose rules could be read.
    smart_playlists: Vec<u32>,
    smart_lists: FxHashMap<u32, SmartList>,
    files: Files<'a>,
}

/// Where a [`Collected`] library's tracks' files are.
enum Files<'a> {
    /// rekordbox's: audio where its paths say (or in Cloud Library Sync's folders), analysis and
    /// artwork in its `share` folder.
    Rekordbox { collection: &'a Collection, cloud: &'a CloudFolders },
    /// Audio files the plugin host checked, by track id.
    Checked(FxHashMap<u32, Checked>),
}

/// A track's audio file as the plugin host checked it (in a folder the user chose, a file
/// players play), and what its analysis files are made with.
pub(crate) struct Checked {
    /// Its size and modification time then: the export copies it as it was, hashed before it's
    /// copied and checked as it is.
    pub(crate) size: u64,
    pub(crate) mtime: i64,
    pub(crate) cues: Vec<CuePoint>,
    pub(crate) beats: Option<Vec<Beat>>,
    /// At 150 columns a second.
    pub(crate) waveform: Option<Bands>,
}

impl Checked {
    /// Whether it makes analysis files for its track.
    fn analysed(&self) -> bool {
        !self.cues.is_empty() || self.beats.is_some() || self.waveform.is_some()
    }
}

impl<'a> Collected<'a> {
    /// rekordbox's collection, its tracks' files found through `cloud`.
    pub(crate) fn rekordbox(collection: &'a Collection, cloud: &'a CloudFolders) -> Collected<'a> {
        Collected {
            source: None,
            library: collection.library.clone(),
            tags: collection.tags.clone(),
            smart_playlists: collection.smart_playlists.clone(),
            smart_lists: collection.smart_lists.clone(),
            files: Files::Rekordbox { collection, cloud },
        }
    }

    /// A plugin's library source (`<plugin>:<source>`): `library`'s tracks each at its audio file
    /// (absolute) as `checked` has it, by id.
    pub(crate) fn checked(
        source: String,
        library: Library,
        tags: Vec<TagCategory>,
        checked: FxHashMap<u32, Checked>,
    ) -> Collected<'static> {
        Collected {
            source: Some(source),
            library,
            tags,
            smart_playlists: Vec::new(),
            smart_lists: FxHashMap::default(),
            files: Files::Checked(checked),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, JsonSchema)]
pub struct CollectionExportReport {
    pub tracks: usize,
    pub playlists: usize,
    pub copied: usize,
    pub copied_bytes: u64,
    pub deleted: usize,
    pub deleted_bytes: u64,
    /// OneLibrary cue rows made from the analysis files.
    pub cues: usize,
    /// Tracks with My Tags.
    pub tagged_tracks: usize,
    pub fingerprint: Option<Hash>,
    /// The target's state, saved in the vault before the export (see
    /// [`CollectionExportPlan::unsaved`]).
    pub saved: Option<SnapshotInfo>,
    /// The undo copy of what the export replaced (its databases, analysis and artwork).
    pub undo_copy: Option<String>,
}

/// Plan writing `collection` (its tracks' files found through `cloud`) to `target`.
pub fn plan(
    collection: &Collection,
    cloud: &CloudFolders,
    target: &Device,
    opts: &CollectionExportOptions,
    ext: bool,
    ctx: &Ctx<'_>,
) -> Result<CollectionExportPlan> {
    plan_from(&Collected::rekordbox(collection, cloud), target, opts, ext, ctx)
}

/// Plan writing `from` to `target`. An export from somewhere else than the target's last one
/// counts as none: the selection isn't carried over, and a library on the target is only replaced
/// when asked.
pub(crate) fn plan_from(
    from: &Collected<'_>,
    target: &Device,
    opts: &CollectionExportOptions,
    ext: bool,
    ctx: &Ctx<'_>,
) -> Result<CollectionExportPlan> {
    let previous = record(target)?.filter(|r| r.source == from.source);
    // An export cut off before it recorded itself counts as one.
    let interrupted = target.state().and_then(|s| s.pending.as_ref()).is_some_and(|p| p.op == LineageOp::Export);
    let exported = previous.is_some() || interrupted;
    if opts.queue.is_some() && (opts.all || !opts.playlists.is_empty()) {
        return Err(Error::invalid("a queue is exported on its own, without playlists or all"));
    }
    // The last export's queue, when nothing else is asked for.
    let queue = match (&opts.queue, &previous) {
        (Some(q), _) => Some(q.clone()),
        (None, Some(r)) if !opts.all && opts.playlists.is_empty() => r.queue.clone(),
        _ => None,
    };
    let playlists = match (&queue, &opts.playlists[..], &previous) {
        (Some(q), ..) => vec![q.playlist.clone()],
        _ if opts.all => Vec::new(),
        (None, [], Some(r)) => r.playlists.clone(),
        (None, p, _) => p.to_vec(),
    };
    let mut warnings = Vec::new();
    let (chosen, smart) = match &queue {
        Some(q) => (queued(&from.library, q, &mut warnings)?, Vec::new()),
        None => choose(from, &playlists, chrono::Local::now().date_naive(), &mut warnings)?,
    };
    let smart_gone = previous
        .as_ref()
        .map(|r| r.smart.iter().filter(|p| !smart.iter().any(|s| &s.path == *p)).cloned().collect())
        .unwrap_or_default();
    // Each track's analysis files are read to write its path into them, which takes a while.
    let slots = analysis_slots(from, &chosen);
    let mut layout = Layout { artwork: previous.map(|r| r.artwork).unwrap_or_default(), slots, ..Default::default() };
    layout.used_keys = layout.artwork.values().map(|k| k.to_lowercase()).collect();
    ctx.phase_start(Phase::Scan, chosen.tracks.len() as u64, 0);
    for t in &chosen.tracks {
        ctx.check()?;
        ctx.emit(Event::Item { phase: Phase::Scan, path: t.file_path.clone(), bytes: 0 });
        layout.add(from, t, target)?;
    }
    ctx.phase_end(Phase::Scan);
    let mut library = chosen;
    let kept: FxHashSet<u32> = layout.tracks.iter().map(|t| t.id).collect();
    library.tracks = std::mem::take(&mut layout.tracks);
    for p in &mut library.playlists {
        p.track_ids.retain(|id| kept.contains(id));
    }
    convert::check_device_library(&library)?;
    if let Some(first) = layout.missing.first() {
        warnings.push(format!(
            "{} track(s) aren't exported: their audio isn't on this computer (e.g. {first})",
            layout.missing.len()
        ));
    }
    if let Some(first) = layout.syncing.first() {
        warnings.push(format!(
            "Cloud Library Sync hasn't finished bringing the analysis or artwork of {} track(s) to this computer \
             (e.g. {first}); they're exported as they are",
            layout.syncing.len()
        ));
    }
    if let Some(first) = layout.unreadable.first() {
        let what = match from.files {
            Files::Rekordbox { .. } => "have analysis files that can't be read",
            Files::Checked(_) => "have cues, beat grids or waveforms that can't be written",
        };
        warnings
            .push(format!("{} track(s) {what} (e.g. {first}); they're exported without them", layout.unreadable.len()));
    }
    if let Some(first) = layout.analysis_warnings.first() {
        let more = layout.analysis_warnings.len() - 1;
        warnings.push(if more > 0 { format!("{first} (and {more} more like it)") } else { first.clone() });
    }
    let tags = from.tags.clone();

    let target_lib = target.library().ok();
    let scanned = target.scan_fingerprinted(target_lib.as_ref(), ctx)?;
    let unsaved = crate::pack::unsaved(target, &scanned, exported, LineageOp::Export, &[&library])?;
    // Rows take well under 1 KiB per track or entry, including lookups and page slack.
    let entries: usize = library.playlists.iter().map(|p| p.track_ids.len()).sum();
    let database = 256 * 1024 + (library.tracks.len() + entries) as u64 * 1024;
    let databases = Written { pdb: Some(database), ext: ext.then_some(database), plus: Some(database) };
    let mut written = export_write::plan(target, &scanned.tree, &layout.files, &[], databases, false);
    hash_checked(&mut written, &layout.checked, ctx)?;
    let downloads: Vec<&FileCopy> = written.copies.iter().filter(|c| layout.online_only.contains(&c.path)).collect();
    let (downloaded_here, needed_bytes, fits) = space(&written, &downloads, target.root());
    // Without a record of an earlier export, whatever the target holds (a library, or loose audio
    // the export would remove) is only replaced when asked.
    let replaces_export = !exported && (target.has_export() || !written.deletes.is_empty());
    if replaces_export && !opts.replace {
        let what = match (target.has_export(), &from.source) {
            (true, None) => "a library that wasn't exported from rekordbox's collection".to_string(),
            (true, Some(source)) => format!("a library that wasn't built from {source}"),
            (false, _) => "files the export would remove".to_string(),
        };
        return Err(Error::conflict(
            Reason::Exists,
            format!(
                "{} holds {what}; replace it to export over it (pull it into the vault first to keep a library)",
                target.name()
            ),
        )
        .with("drive", target.root().display().to_string())
        .action(Action::retry(serde_json::json!({ "replace": true }), "Replace it")));
    }
    if replaces_export {
        warnings.push(format!("{} holds a library or files the export replaces", target.name()));
    }
    if let Some(u) = &unsaved {
        warnings.push(format!(
            "{} holds {} that the export replaces; it's saved in the vault first",
            target.name(),
            u.describe()
        ));
    }
    let exporting = match &from.source {
        None => "exporting the collection".to_string(),
        Some(source) => format!("writing {source}"),
    };
    warnings.extend(edit::journal::forget_warning(target, None, &exporting));
    // Without the flag, the target's exportExt.pdb goes, as it no longer matches export.pdb.
    if !ext && target.path(paths::EXPORT_EXT_PDB).is_file() {
        warnings
            .push("the drive's exportExt.pdb is removed: players that read export.pdb won't show My Tags".to_string());
    }
    if !fits {
        let downloads = match downloaded_here {
            0 => String::new(),
            n => format!(", and {n} bytes of online-only files downloading onto the same disk"),
        };
        warnings.push(format!(
            "the export needs about {needed_bytes} bytes (its files, databases and undo copy{downloads}) but only {} are \
             free on {}",
            written.free_space.unwrap_or(0),
            target.name()
        ));
    }
    let collection = match &from.files {
        Files::Rekordbox { collection, .. } => collection.path.clone(),
        Files::Checked(_) => PathBuf::new(),
    };
    Ok(CollectionExportPlan {
        collection,
        source: from.source.clone(),
        target: target.name(),
        target_root: target.root().to_path_buf(),
        playlists,
        queue,
        tracks: library.tracks.len(),
        playlist_count: library.playlists.iter().filter(|p| !p.is_folder).count(),
        library_bytes: written.library_bytes,
        copies: written.copies.clone(),
        copy_bytes: written.copy_bytes,
        deletes: written.deletes.clone(),
        delete_bytes: written.delete_bytes,
        unchanged: written.unchanged,
        downloads: downloads.len(),
        download_bytes: downloads.iter().map(|c| c.size).sum(),
        missing: layout.missing,
        syncing: layout.syncing,
        unreadable: layout.unreadable,
        replaces_export,
        made_folder: false,
        unsaved,
        needed_bytes,
        free_space: written.free_space,
        fits,
        warnings,
        smart,
        smart_gone,
        library,
        tags,
        ext,
        artwork: layout.artwork,
        written,
        _made: layout.made.map(Arc::new),
    })
}

/// The online-only `downloads` that download onto the target's disk (their cloud folder is on
/// it), the space the export needs with them, and whether that fits: the copies' space alone
/// leaves an export to a folder on the boot disk filling it as the cloud files come down.
fn space(written: &Planned, downloads: &[&FileCopy], target: &Path) -> (u64, u64, bool) {
    let here: u64 = downloads
        .iter()
        .filter(|c| written.sources.get(&c.path).is_some_and(|s| fsutil::same_volume(&s.path, target)))
        .map(|c| c.size)
        .sum();
    let needed = written.needed_bytes + here;
    (here, needed, written.free_space.is_none_or(|f| needed <= f))
}

/// Hashes each audio file `written` copies that the plugin host checked (by key, `checked`), as
/// it is now, for the copy to be checked against: one whose size changed since is refused.
fn hash_checked(written: &mut Planned, checked: &FxHashSet<String>, ctx: &Ctx<'_>) -> Result<()> {
    let hashed: Vec<&FileCopy> = written.copies.iter().filter(|c| checked.contains(&c.path)).collect();
    if hashed.is_empty() {
        return Ok(());
    }
    ctx.phase_start(Phase::Hash, hashed.len() as u64, hashed.iter().map(|c| c.size).sum());
    let sources = &written.sources;
    let hashes: Vec<Result<(String, Hash)>> = workers::map(hashed, |c| {
        let src = &sources[&c.path];
        ctx.emit(Event::Item { phase: Phase::Hash, path: c.path.clone(), bytes: 0 });
        let hash = hash::hash_file(&src.path, ctx, Phase::Hash)?;
        // After the hash: a size that changed while the others were read counts too.
        let now = std::fs::metadata(&src.path).at(&src.path)?.len();
        if now != src.size {
            let changed = format!("{} changed while the export was planned; plan it again", src.path.display());
            return Err(Error::invalid(changed));
        }
        Ok((c.path.clone(), hash))
    });
    ctx.phase_end(Phase::Hash);
    for hash in hashes {
        let (key, h) = hash?;
        written.sources.get_mut(&key).expect("one of its copies").hash = Some(h);
    }
    Ok(())
}

/// The library's tracks and playlists to export: those of `playlists` (with the folders above
/// them), or everything, and the smart rules of the intelligent playlists among them (see
/// [`fill_smart`]). History lists are left out.
fn choose(
    from: &Collected<'_>,
    playlists: &[String],
    today: chrono::NaiveDate,
    warnings: &mut Vec<String>,
) -> Result<(Library, Vec<SmartPlaylist>)> {
    let lib = &from.library;
    let keep = match playlists {
        [] => lib.playlists.iter().map(|p| p.id).collect(),
        specs => edit::chosen_nodes(lib, specs)?,
    };
    let (filled, smart) = fill_smart(from, &keep, today, warnings);
    let smart_ids: FxHashSet<u32> = from.smart_playlists.iter().copied().collect();
    let chosen: Vec<_> = lib
        .playlists
        .iter()
        .filter(|p| keep.contains(&p.id) && (!smart_ids.contains(&p.id) || filled.contains_key(&p.id)))
        .map(|p| match filled.get(&p.id) {
            Some(tracks) => crate::model::Playlist { track_ids: tracks.clone(), ..p.clone() },
            None => p.clone(),
        })
        .collect();
    let tracks = match playlists {
        [] => lib.tracks.clone(),
        _ => {
            let used: FxHashSet<u32> = chosen.iter().flat_map(|p| p.track_ids.iter().copied()).collect();
            lib.tracks.iter().filter(|t| used.contains(&t.id)).cloned().collect()
        }
    };
    Ok((Library { tracks, playlists: chosen, ..Default::default() }, smart))
}

/// The queue `q` as a library of its own: its tracks (those still in the collection `lib`, said
/// of the others), in one playlist at its path, in the folders that path names.
fn queued(lib: &Library, q: &QueueExport, warnings: &mut Vec<String>) -> Result<Library> {
    let names: Vec<&str> = q.playlist.split('/').map(str::trim).filter(|n| !n.is_empty()).collect();
    let Some((name, folders)) = names.split_last() else {
        return Err(Error::invalid("the queue's playlist needs a name"));
    };
    let by_id: FxHashMap<u32, &Track> = lib.tracks.iter().map(|t| (t.id, t)).collect();
    let mut seen = FxHashSet::default();
    let ids: Vec<u32> = q.tracks.iter().copied().filter(|id| seen.insert(*id)).collect();
    let (track_ids, gone): (Vec<u32>, Vec<u32>) = ids.into_iter().partition(|id| by_id.contains_key(id));
    if track_ids.is_empty() {
        return Err(Error::invalid("none of the queue's tracks are in rekordbox's collection"));
    }
    if !gone.is_empty() {
        warnings.push(format!("{} queued track(s) aren't in rekordbox's collection any more", gone.len()));
    }
    let node = |id: u32, name: &str, is_folder: bool, track_ids: Vec<u32>| crate::model::Playlist {
        id,
        parent_id: id.checked_sub(1).filter(|&p| p > 0),
        name: name.to_string(),
        is_folder,
        sort_order: 0,
        track_ids,
    };
    let mut playlists: Vec<_> =
        (folders.iter().enumerate()).map(|(i, f)| node(i as u32 + 1, f, true, Vec::new())).collect();
    let tracks = track_ids.iter().map(|id| by_id[id].clone()).collect();
    playlists.push(node(folders.len() as u32 + 1, name, false, track_ids));
    Ok(Library { tracks, playlists, ..Default::default() })
}

/// The tracks each intelligent playlist in `keep` holds on `today`, by id, as its rules match
/// them, and the smart rules of those a filter can say. The plan warns of the others, and of
/// those left out because their rules can't be read or evaluated.
fn fill_smart(
    from: &Collected<'_>,
    keep: &FxHashSet<u32>,
    today: chrono::NaiveDate,
    warnings: &mut Vec<String>,
) -> (FxHashMap<u32, Vec<u32>>, Vec<SmartPlaylist>) {
    let lib = &from.library;
    let tags = TagsByTrack::from_collection(&from.tags, lib);
    let (mut filled, mut rules, mut plain, mut left_out) = (FxHashMap::default(), Vec::new(), Vec::new(), Vec::new());
    for &id in from.smart_playlists.iter().filter(|id| keep.contains(id)) {
        let path = lib.playlist_path(id);
        let Some(list) = from.smart_lists.get(&id) else {
            left_out.push(format!("{path}: its rules can't be read"));
            continue;
        };
        if let Some(why) = list.unevaluable() {
            left_out.push(format!("{path}: {why}"));
            continue;
        }
        let of = |t: &Track| tags.of(t);
        filled.insert(id, lib.tracks.iter().filter(|t| list.matches(t, of(t), today)).map(|t| t.id).collect());
        match list.filter() {
            Ok(filter) => rules.push(SmartPlaylist { path, filter, sort: None, limit: None, drives: Vec::new() }),
            Err(why) => plain.push(format!("{path}: {why}")),
        }
    }
    if let Some(first) = left_out.first() {
        warnings.push(format!(
            "{} intelligent playlist(s) aren't exported, as their rules can't be evaluated (e.g. {first})",
            left_out.len()
        ));
    }
    if let Some(first) = plain.first() {
        warnings.push(format!(
            "{} intelligent playlist(s) are exported as the tracks they hold now, with no smart rule to keep them \
             up to date: a filter can't say a condition of theirs (e.g. {first})",
            plain.len()
        ));
    }
    (filled, rules)
}

/// Every analysis file of rekordbox's that `library`'s tracks name, read at once: planning waits
/// on reading these and little else.
fn analysis_slots(from: &Collected<'_>, library: &Library) -> FxHashMap<PathBuf, Option<PathSlot>> {
    let Files::Rekordbox { collection, .. } = &from.files else { return FxHashMap::default() };
    let share = |t: &Track| {
        let stem = t.analyze_path.rsplit_once('.').filter(|_| !t.analyze_path.is_empty()).map(|(stem, _)| stem);
        let files = stem.into_iter().flat_map(|stem| ANALYSIS_EXTENSIONS.map(|ext| format!("{stem}.{ext}")));
        files.map(|f| collection.share_file(&f)).collect::<Vec<_>>()
    };
    let paths: Vec<PathBuf> = library.tracks.iter().flat_map(share).collect();
    workers::map(paths, |p| (export_write::path_slot(&p), p)).into_iter().map(|(slot, p)| (p, slot)).collect()
}

/// rekordbox's analysis file at `path` (which one, `file` says) holding `cues`, for the audio at
/// `audio_path` on the target.
fn with_cues(path: &Path, file: CueFile, cues: &[CuePoint], audio_path: &str) -> Result<Vec<u8>> {
    let bytes = std::fs::read(path).at(path)?;
    // What's wrong is said with the track's name, so the file's path isn't needed in it.
    Ok(anlz::write_cue_points(&bytes, file, cues).and_then(|b| anlz::rewrite_path(&b, audio_path))?)
}

/// Where the exported library's files go on the target, and where they come from.
#[derive(Default)]
struct Layout {
    /// The exported tracks, their paths the target's.
    tracks: Vec<Track>,
    files: IndexMap<String, Source>,
    /// Audio keys (lower-cased) taken on the target.
    taken: FxHashSet<String>,
    /// The places tracks' analysis files went.
    stems: FxHashSet<paths::AnalysisStem>,
    /// Artwork key on the target by image path in the `share` folder (lower-cased): the last
    /// export's, then new ones.
    artwork: IndexMap<String, String>,
    /// Artwork keys (lower-cased) given out, the last export's included.
    used_keys: FxHashSet<String>,
    /// Audio keys whose source is online only.
    online_only: FxHashSet<String>,
    missing: Vec<String>,
    syncing: Vec<String>,
    unreadable: Vec<String>,
    /// What making analysis files warned of, a line each.
    analysis_warnings: Vec<String>,
    /// Keys of the audio files the plugin host checked.
    checked: FxHashSet<String>,
    /// The analysis files made, until they're copied.
    made: Option<tempfile::TempDir>,
    /// What each of rekordbox's analysis files needs to be sized, `None` for one that can't be
    /// read (see [`analysis_slots`]).
    slots: FxHashMap<PathBuf, Option<PathSlot>>,
}

impl Layout {
    fn add(&mut self, from: &Collected<'_>, t: &Track, target: &Device) -> Result<()> {
        match &from.files {
            Files::Rekordbox { collection, cloud } => self.add_rekordbox(collection, cloud, t, target),
            Files::Checked(checked) => {
                let c = checked.get(&t.id).ok_or_else(|| Error::invalid(format!("{} wasn't checked", t.file_path)))?;
                self.add_checked(t, c, target)
            }
        }
    }

    /// The audio file `audio` of `t` placed in `Contents/<artist>/<album>/`, copied from
    /// `source`: its key on the target.
    fn place(&mut self, t: &Track, audio: &Path, source: Source) -> String {
        let folder = |s: &str, unknown: &str| match s.trim() {
            "" => unknown.to_string(),
            s => paths::sanitize_component(s),
        };
        let name = audio.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let wanted = format!(
            "Contents/{}/{}/{}",
            folder(&t.artist, "UnknownArtist"),
            folder(&t.album, "UnknownAlbum"),
            paths::sanitize_component(&name)
        );
        let key = merge::unique_key(&wanted, &mut self.taken, &|_| false);
        self.files.insert(key.clone(), source);
        key
    }

    /// Where the analysis files of the track at `device_path` go, without their extension:
    /// rekordbox's place for them, one no other track's files have ([`paths::analysis_stem`]).
    fn analysis_stem(&self, device_path: &str) -> paths::AnalysisStem {
        paths::analysis_stem(AnalysisFolder::of(device_path), |s| self.stems.contains(&s))
    }

    /// `t` as it goes on the target, its audio at `device_path`: no analysis or artwork yet.
    fn placed(t: &Track, device_path: &str) -> Track {
        Track { file_path: device_path.into(), analyze_path: String::new(), artwork_path: None, ..t.clone() }
    }

    /// rekordbox's track `t`: its audio, its analysis files from the `share` folder, the cues the
    /// collection has for it written into their `.DAT` and `.EXT` (rekordbox's own leave their
    /// cue lists empty, keeping cues in `master.db` until it exports), and its artwork.
    fn add_rekordbox(
        &mut self,
        collection: &Collection,
        cloud: &CloudFolders,
        t: &Track,
        target: &Device,
    ) -> Result<()> {
        let audio = collection.audio_file(t, cloud).and_then(|p| std::fs::metadata(&p).ok().map(|m| (p, m)));
        let Some((audio, meta)) = audio.filter(|(_, m)| m.is_file()) else {
            self.missing.push(t.display_name());
            return Ok(());
        };
        let key = self.place(t, &audio, Source::file(audio.clone(), meta.len(), fsutil::mtime_secs(&meta)));
        let device_path = format!("/{key}");
        if fsutil::is_online_only(&meta) {
            self.online_only.insert(key);
        }

        let mut track = Layout::placed(t, &device_path);
        let (mut syncing, mut unreadable) = (false, false);
        let cues = collection.cues.get(&t.id).filter(|c| !c.is_empty());
        let cues: Option<Vec<CuePoint>> =
            cues.map(|c| c.iter().map(|c| cue_edit::collection::point(&c.into())).collect());
        let mut cues_error = None;
        if let Some((stem, _)) = t.analyze_path.rsplit_once('.').filter(|_| !t.analyze_path.is_empty()) {
            let to_stem = self.analysis_stem(&device_path);
            // Without an `.EXT` that goes too, the `.DAT` has to hold hot cues D-H as well.
            let ext_goes = self.slots.get(&collection.share_file(&format!("{stem}.EXT"))).copied().flatten().is_some();
            for ext in ANALYSIS_EXTENSIONS {
                let share = format!("{stem}.{ext}");
                syncing |= collection.still_syncing(&share);
                let path = collection.share_file(&share);
                let Ok(meta) = std::fs::metadata(&path) else { continue };
                let to = format!("{to_stem}.{ext}");
                let Some(slot) = self.slots.get(&path).copied().flatten() else {
                    unreadable = true;
                    continue;
                };
                let file = match ext {
                    "DAT" if ext_goes => Some(CueFile::Dat),
                    "DAT" => Some(CueFile::DatAlone),
                    "EXT" => Some(CueFile::Ext),
                    _ => None,
                };
                let source = match (file, &cues) {
                    (Some(file), Some(cues)) => match with_cues(&path, file, cues, &device_path) {
                        Ok(bytes) => self.made(&to, &bytes, target)?,
                        Err(e) => {
                            cues_error.get_or_insert(e);
                            Source::analysed(path, fsutil::mtime_secs(&meta), &device_path, slot)
                        }
                    },
                    _ => Source::analysed(path, fsutil::mtime_secs(&meta), &device_path, slot),
                };
                self.stems.insert(to_stem);
                self.files.insert(to.clone(), source);
                if ext == "DAT" {
                    track.analyze_path = format!("/{to}");
                }
            }
        }
        // Its `.DAT` and `.EXT` usually fail for the same reason (a cue name too long for them), so
        // the track gets one line.
        if let Some(e) = cues_error {
            self.analysis_warnings.push(format!("{}: its cues aren't exported: {e}", t.display_name()));
        }
        if let Some(image) = &t.artwork_path {
            syncing |= collection.still_syncing(image);
            track.artwork_path = self.artwork(collection, image).map(|k| format!("/{k}"));
        }
        if syncing {
            self.syncing.push(t.display_name());
        }
        if unreadable {
            self.unreadable.push(t.display_name());
        }
        self.tracks.push(track);
        Ok(())
    }

    /// A plugin's track, its audio file checked as `c` says (`t.file_path`), with analysis files
    /// made for it when it brings cues, a beat grid or a waveform.
    fn add_checked(&mut self, t: &Track, c: &Checked, target: &Device) -> Result<()> {
        let audio = PathBuf::from(&t.file_path);
        let key = self.place(t, &audio, Source::file(audio.clone(), c.size, c.mtime));
        let device_path = format!("/{key}");
        self.checked.insert(key);
        let mut track = Layout::placed(t, &device_path);
        if c.analysed() {
            let a = NewAnalysis { beats: c.beats.clone(), ..NewAnalysis::default() };
            match analysis_edit::new_files(&track, &c.cues, &a, c.waveform.as_ref()) {
                Ok((made, warnings)) => {
                    let stem = self.analysis_stem(&device_path);
                    for (ext, bytes) in ["DAT", "EXT"].into_iter().zip(made) {
                        let to = format!("{stem}.{ext}");
                        let source = self.made(&to, &bytes, target)?;
                        self.stems.insert(stem);
                        self.files.insert(to, source);
                    }
                    track.analyze_path = format!("/{stem}.DAT");
                    self.analysis_warnings.extend(warnings);
                }
                Err(e) => self.unreadable.push(format!("{}: {e}", t.display_name())),
            }
        }
        self.tracks.push(track);
        Ok(())
    }

    /// An analysis file made for the export (`bytes`, to go at `key`), kept in a temporary folder
    /// until it's copied: as current as the target's when that holds the same, else copied.
    fn made(&mut self, key: &str, bytes: &[u8], target: &Device) -> Result<Source> {
        let dir = match &self.made {
            Some(dir) => dir.path().to_path_buf(),
            None => {
                let made = tempfile::tempdir().map_err(|e| Error::Io { path: std::env::temp_dir(), source: e })?;
                self.made.insert(made).path().to_path_buf()
            }
        };
        let file = dir.join(format!("{}.{}", self.files.len(), key.rsplit_once('.').map_or("DAT", |(_, e)| e)));
        std::fs::write(&file, bytes).at(&file)?;
        let there = target.checked_path(key)?;
        let same = fsutil::read(&there).is_ok_and(|b| b == bytes);
        let at = match std::fs::metadata(&there) {
            Ok(m) if same => fsutil::mtime_secs(&m),
            _ => loclib_model::timestamp::now().timestamp(),
        };
        Ok(Source { force: !same, ..Source::file(file, bytes.len() as u64, at) })
    }

    /// The key of the image at `image` in the `share` folder on the target (with its `_m` copy,
    /// when rekordbox made one), or `None` if it isn't there.
    fn artwork(&mut self, collection: &Collection, image: &str) -> Option<String> {
        let src = collection.share_file(image);
        let meta = std::fs::metadata(&src).ok().filter(|m| m.is_file())?;
        let key = match self.artwork.get(&image.to_lowercase()) {
            Some(key) => key.clone(),
            None => {
                let ext = image.rsplit_once('.').map(|(_, e)| e.to_lowercase()).unwrap_or_else(|| "jpg".into());
                let key = (1..)
                    .map(|n| image_key('a', n, &ext))
                    .find(|k| !self.used_keys.contains(&k.to_lowercase()))
                    .expect("unbounded");
                self.used_keys.insert(key.to_lowercase());
                self.artwork.insert(image.to_lowercase(), key.clone());
                key
            }
        };
        if self.files.contains_key(&key) {
            return Some(key);
        }
        self.files.insert(key.clone(), Source::file(src, meta.len(), fsutil::mtime_secs(&meta)));
        let medium = collection.share_file(&medium_variant(image));
        if let Ok(m) = std::fs::metadata(&medium) {
            self.files.insert(medium_variant(&key), Source::file(medium, m.len(), fsutil::mtime_secs(&m)));
        }
        Some(key)
    }
}

/// Write the export: the target's history lists saved in the vault first when it has some
/// (refused without a vault) and its databases kept in an undo copy, then the files, then the databases built
/// from them, then removal of what the exported library doesn't use.
pub fn apply(
    plan: &CollectionExportPlan,
    target: &mut Device,
    vault: Option<&Vault>,
    ctx: &Ctx<'_>,
) -> Result<CollectionExportReport> {
    if !plan.fits {
        return Err(Error::NoSpace {
            path: plan.target_root.clone(),
            needed: plan.needed_bytes,
            available: plan.free_space.unwrap_or(0),
        });
    }
    let mut report = CollectionExportReport::default();
    if let Some(u) = &plan.unsaved {
        let drive = plan.target_root.display().to_string();
        let vault =
            vault.ok_or_else(|| {
                Error::conflict(
                Reason::NotSaved,
                format!(
                    "{} holds {} that the export would replace; keeping it needs the vault, so pull the drive first",
                    plan.target,
                    u.describe()
                ),
            )
            .with("drive", &drive)
            .action(Action::call("pull.apply", serde_json::json!({ "drive": drive }), format!("Pull {}", plan.target)))
            })?;
        let opts = PullOptions {
            export: None,
            message: Some(format!("{} before exporting {} to it: {}", plan.target, plan.what(), u.describe())),
            force: true,
        };
        report.saved = crate::sync::pull(vault, target, &opts, ctx)?.snapshot;
    }
    let _lock = crate::commit::lock(target, None)?;
    if target.has_export() {
        let reason = format!("before exporting {}", plan.what());
        report.undo_copy = Some(undo_copy::create(target, &reason, &plan.written.backed_up, &[], None)?.id);
    }
    target.begin(LineageOp::Export, format!("export {}", plan.what()), report.undo_copy.clone())?;
    let identity = crate::player::stash(target, true)?;
    ctx.phase_start(Phase::Copy, plan.written.copies.len() as u64, plan.written.copy_bytes);
    (report.copied, report.copied_bytes) = export_write::copy(target, &plan.written, ctx)?;
    ctx.phase_end(Phase::Copy);

    // The databases, built from the files now on the target and checked before they're swapped
    // in. From the swap on, the export is made: recording it isn't cancellable.
    let tags = DbTags::collection(&plan.tags, &plan.library);
    let (plus, pdb, built) = convert::build_databases(target, &plan.library, Some(&tags), ctx)?;
    // exportExt.pdb, for players that read export.pdb, links its tags to export.pdb's track ids.
    let ext = match plan.ext {
        true => {
            let written = crate::pdb::parse_database(pdb.clone(), Path::new(paths::EXPORT_PDB))?;
            let listed = crate::pdb::library_from_database(&written);
            let (ext, carried) = crate::tags::new_ext(&tags, &listed)?;
            if let Some(w) = carried.warning("exportExt.pdb") {
                ctx.warn(w);
            }
            Some(ext)
        }
        false => None,
    };
    let ctx = &ctx.uncancellable();
    let databases = export_write::Databases { pdb: Some(pdb), ext, plus: Some(plus) };
    export_write::swap_databases(target, &databases)?;
    crate::player::preserve(target, identity.as_ref())?;
    (report.deleted, report.deleted_bytes) = export_write::delete(target, &plan.written, ctx)?;

    if let Some(id) = &report.undo_copy {
        undo_copy::seal(target, id, &[])?;
    }
    let library = target.library()?;
    let scanned = target.scan_fingerprinted(Some(&library), ctx)?;
    report.fingerprint = scanned.fingerprint;
    target.finish(
        scanned.fingerprint.map(|fp| LineageEntry {
            fingerprint: fp,
            at: loclib_model::timestamp::now(),
            op: LineageOp::Export,
            snapshot: None,
            source: None,
            tracks: library.tracks.len(),
        }),
        ctx,
    )?;
    let rec = CollectionExportRecord {
        collection: plan.collection.clone(),
        source: plan.source.clone(),
        playlists: plan.playlists.clone(),
        at: loclib_model::timestamp::now(),
        artwork: plan.artwork.clone(),
        smart: plan.smart.iter().map(|s| s.path.clone()).collect(),
        queue: plan.queue.clone(),
    };
    fsutil::write_json_atomic(&target.state_dir().join(RECORD_FILE), &rec)?;
    crate::pack::forget(target)?;
    edit::journal::forget(target)?;
    if report.undo_copy.is_some() {
        undo_copy::prune(target)?;
    }
    report.tracks = library.tracks.len();
    report.playlists = plan.playlist_count;
    report.cues = built.cues;
    report.tagged_tracks = built.tagged_tracks;
    Ok(report)
}

#[cfg(test)]
mod tests;
