//! Reading a drive's export a piece at a time, for a GUI or a plugin: pages of tracks, the
//! playlist tree, tracks by id, artwork as files or in batches, analysis with compact waveforms
//! (for one track or several), and the fields analyzer plugins worked out. Each takes a
//! [`LibraryCache`], so a long-running caller parses a library once rather than per request.

use rustc_hash::FxHashMap;
use std::path::PathBuf;

use base64::prelude::*;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use super::{ArtworkImage, DriveRef, IdentifiedMix, IdentifyMixRequest, LibraryCache, LibraryRef, ListCues};
use crate::anlz::{self, Beat, Cue, SongStructure, TrackAnalysis, Waveform, WaveformStyle};
use crate::artwork;
use crate::cue_edit::{self, TrackCues};
use crate::device::{Device, dunce_canonicalize, without_verbatim_prefix};
use crate::fields::{Analyzer, FieldStore, PluginsFields};
use crate::mix::export::{self, MixExport};
use crate::mix::index::Cache;
use crate::mix::prefs::MixPrefs;
use crate::mix::report;
use crate::mix::{self, Identifier, MixReport, SourceLibrary};
use crate::model::{Library, LibrarySummary, Playlist, Track};
use crate::paths;
use crate::profile::ProfilePrefs;
use crate::progress::Ctx;
use crate::tags::MyTags;
use crate::vault::Vault;
use crate::{Error, Result, fsutil};

// ---------------------------------------------------------------------------------------------
// The library, in pieces
// ---------------------------------------------------------------------------------------------

/// `drive.contents`, optionally paged: without `offset` or `limit` every track comes, as before.
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct DriveContentsRequest {
    #[serde(flatten)]
    pub library: LibraryRef,
    #[serde(default)]
    pub offset: Option<usize>,
    #[serde(default)]
    pub limit: Option<usize>,
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct LibraryPage {
    pub summary: LibrarySummary,
    /// Its tracks are the page asked for (every track when unpaged).
    pub library: Library,
    /// Set when paged.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page: Option<Page>,
}

#[derive(Debug, Clone, Copy, Serialize, JsonSchema)]
pub struct Page {
    pub offset: usize,
    /// How many tracks the page holds.
    pub count: usize,
    /// How many tracks the library has.
    pub total: usize,
}

/// The drive's export ([`super::drive_library`]), its tracks paged when asked.
pub fn drive_contents_cached(cache: &LibraryCache, req: &DriveContentsRequest) -> Result<LibraryPage> {
    let (_, _, lib) = cache.read(&req.library)?;
    Ok(library_page(&lib, req.offset, req.limit))
}

/// `lib` with its tracks from `offset`, at most `limit` of them; every track when neither is given.
pub(super) fn library_page(lib: &Library, offset: Option<usize>, limit: Option<usize>) -> LibraryPage {
    let summary = lib.summary();
    if offset.is_none() && limit.is_none() {
        return LibraryPage { summary, library: lib.clone(), page: None };
    }
    let offset = offset.unwrap_or(0);
    let tracks: Vec<Track> = lib.tracks.iter().skip(offset).take(limit.unwrap_or(usize::MAX)).cloned().collect();
    let page = Page { offset, count: tracks.len(), total: lib.tracks.len() };
    let library = Library {
        tracks,
        playlists: lib.playlists.clone(),
        history_playlists: lib.history_playlists,
        history: lib.history.clone(),
    };
    LibraryPage { summary, library, page: Some(page) }
}

/// A playlist or folder in [`PlaylistTree`].
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct PlaylistNode {
    pub id: u32,
    pub name: String,
    /// Through its folders, e.g. `Sets/2026/Warmup`.
    pub path: String,
    pub folder: bool,
    /// Entries in a playlist (a track can be in it twice); 0 for a folder.
    pub tracks: usize,
    /// The entries' total length.
    pub duration_secs: u64,
    /// A folder's contents, in display order.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub children: Vec<PlaylistNode>,
}

/// The playlist tree without the tracks: what a sidebar shows.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct PlaylistTree {
    pub playlists: Vec<PlaylistNode>,
    /// The history lists players recorded (in folders, on OneLibrary).
    pub history: Vec<PlaylistNode>,
}

fn tree(nodes: &[Playlist], durations: &FxHashMap<u32, u32>) -> Vec<PlaylistNode> {
    let mut children: FxHashMap<Option<u32>, Vec<&Playlist>> = FxHashMap::default();
    for p in nodes {
        children.entry(p.parent_id).or_default().push(p);
    }
    for v in children.values_mut() {
        v.sort_by_key(|p| (p.sort_order, p.id));
    }
    // A drive's tree, untangled as it was read (see `model::untangle`): every walk down ends.
    fn build(
        parent: Option<u32>,
        prefix: &str,
        children: &FxHashMap<Option<u32>, Vec<&Playlist>>,
        durations: &FxHashMap<u32, u32>,
    ) -> Vec<PlaylistNode> {
        let Some(nodes) = children.get(&parent) else { return Vec::new() };
        nodes
            .iter()
            .map(|p| {
                let path = if prefix.is_empty() { p.name.clone() } else { format!("{prefix}/{}", p.name) };
                PlaylistNode {
                    id: p.id,
                    name: p.name.clone(),
                    folder: p.is_folder,
                    tracks: p.track_ids.len(),
                    duration_secs: p.track_ids.iter().filter_map(|t| durations.get(t)).map(|d| u64::from(*d)).sum(),
                    children: if p.is_folder { build(Some(p.id), &path, children, durations) } else { Vec::new() },
                    path,
                }
            })
            .collect()
    }
    build(None, "", &children, durations)
}

/// The drive's playlists and history lists as a tree, without their tracks.
pub fn playlists_tree(cache: &LibraryCache, req: &LibraryRef) -> Result<PlaylistTree> {
    let (_, _, lib) = cache.read(req)?;
    let durations: FxHashMap<u32, u32> = lib.tracks.iter().map(|t| (t.id, t.duration_secs)).collect();
    Ok(PlaylistTree { playlists: tree(&lib.playlists, &durations), history: tree(&lib.history, &durations) })
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct TracksGet {
    #[serde(flatten)]
    pub library: LibraryRef,
    pub ids: Vec<u32>,
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct TracksById {
    /// In the order asked for.
    pub tracks: Vec<Track>,
    /// Ids the library doesn't have.
    pub missing: Vec<u32>,
}

/// `lib`'s tracks with these ids, in the order asked, and the ids it doesn't have.
fn by_ids<'l>(lib: &'l Library, ids: &[u32]) -> (Vec<&'l Track>, Vec<u32>) {
    among(lib.tracks.iter(), ids)
}

/// [`by_ids`] among `tracks`, the first of them with an id given twice.
fn among<'l>(tracks: impl DoubleEndedIterator<Item = &'l Track>, ids: &[u32]) -> (Vec<&'l Track>, Vec<u32>) {
    let by_id: FxHashMap<u32, &Track> = tracks.rev().map(|t| (t.id, t)).collect();
    let (mut found, mut missing) = (Vec::new(), Vec::new());
    for id in ids {
        match by_id.get(id) {
            Some(t) => found.push(*t),
            None => missing.push(*id),
        }
    }
    (found, missing)
}

/// Tracks by id (a playlist's entries, say, from [`playlists_tree`] and `tracks.query`).
pub fn tracks_get(cache: &LibraryCache, req: &TracksGet) -> Result<TracksById> {
    let (_, _, lib) = cache.read(&req.library)?;
    Ok(tracks_among(lib.tracks.iter(), &req.ids))
}

/// [`tracks_get`] among `tracks`, the first of them with an id given twice.
pub(crate) fn tracks_among<'l>(tracks: impl DoubleEndedIterator<Item = &'l Track>, ids: &[u32]) -> TracksById {
    let (found, missing) = among(tracks, ids);
    TracksById { tracks: found.into_iter().cloned().collect(), missing }
}

/// [`super::cues_list`], with the library from `cache`.
pub fn cues_list_cached(cache: &LibraryCache, req: &ListCues) -> Result<Vec<TrackCues>> {
    let (d, _, lib) = cache.read(&req.library)?;
    let ids = req.tracks.select_on(&d, &lib)?;
    cue_edit::list_in(&d, &lib, &ids)
}

/// [`super::tags_list`], kept with the library in `cache`.
pub fn tags_list_cached(cache: &LibraryCache, req: &DriveRef) -> Result<std::sync::Arc<MyTags>> {
    let (d, cached) = cache.open(&req.drive)?;
    cached.tags(&d)
}

// ---------------------------------------------------------------------------------------------
// Artwork
// ---------------------------------------------------------------------------------------------

/// One track (`track`) or several (`tracks`).
// Read through `ArtworkFields`, so a key it doesn't take is refused by name, which serde can't do
// for an untagged enum. The schema still describes the two shapes.
#[derive(Debug, Clone, JsonSchema)]
#[serde(untagged, deny_unknown_fields)]
pub enum ArtworkRequest {
    One {
        #[serde(flatten)]
        library: LibraryRef,
        track: u32,
    },
    Many {
        #[serde(flatten)]
        library: LibraryRef,
        tracks: Vec<u32>,
    },
}

/// [`ArtworkRequest`]'s keys, as sent.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ArtworkFields {
    #[serde(flatten)]
    library: LibraryRef,
    #[serde(default)]
    track: Option<u32>,
    #[serde(default)]
    tracks: Option<Vec<u32>>,
}

impl<'de> Deserialize<'de> for ArtworkRequest {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        let ArtworkFields { library, track, tracks } = ArtworkFields::deserialize(d)?;
        match (track, tracks) {
            (Some(track), None) => Ok(ArtworkRequest::One { library, track }),
            (None, Some(tracks)) => Ok(ArtworkRequest::Many { library, tracks }),
            _ => Err(serde::de::Error::custom("give `track` or `tracks`, one of them")),
        }
    }
}

/// A track's artwork in a batch: `image` is `None` when it has none.
#[derive(Debug, Clone, Serialize, JsonSchema)]
#[schemars(rename = "TrackArtwork_for_{T}")]
pub struct TrackArtwork<T> {
    pub track: u32,
    pub image: Option<T>,
}

/// One answer for `One`, a list in the order asked for `Many`.
#[derive(Debug, Clone, Serialize, JsonSchema)]
#[schemars(rename = "OneOrMany_for_{T}")]
#[serde(untagged)]
pub enum OneOrMany<T> {
    One(Option<T>),
    Many(Vec<TrackArtwork<T>>),
}

impl ArtworkRequest {
    fn library(&self) -> &LibraryRef {
        match self {
            ArtworkRequest::One { library, .. } | ArtworkRequest::Many { library, .. } => library,
        }
    }

    fn each<T>(
        &self,
        cache: &LibraryCache,
        f: impl Fn(&Device, &Library, u32) -> Result<Option<T>>,
    ) -> Result<OneOrMany<T>> {
        let (d, _, lib) = cache.read(self.library())?;
        match self {
            ArtworkRequest::One { track, .. } => Ok(OneOrMany::One(f(&d, &lib, *track)?)),
            ArtworkRequest::Many { tracks, .. } => tracks
                .iter()
                .map(|&track| Ok(TrackArtwork { track, image: f(&d, &lib, track)? }))
                .collect::<Result<_>>()
                .map(OneOrMany::Many),
        }
    }
}

/// Tracks' artwork as base64 JPEG previews ([`super::artwork_get`] for one or several).
pub fn artwork_get_cached(cache: &LibraryCache, req: &ArtworkRequest) -> Result<OneOrMany<ArtworkImage>> {
    req.each(cache, |d, lib, track| {
        let bytes = artwork::read_from_drive(d, lib, track)?;
        Ok(bytes.map(|b| ArtworkImage { mime: "image/jpeg", base64: BASE64_STANDARD.encode(&b) }))
    })
}

/// A track's artwork file, for a webview to load directly.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct ArtworkFile {
    /// Absolute, with symlinks resolved, and inside the drive.
    pub path: PathBuf,
    pub mime: &'static str,
}

/// Tracks' artwork files (the medium size players show when there is one): absolute paths,
/// checked to be inside the drive with no symlink leading out of it.
pub fn artwork_path(cache: &LibraryCache, req: &ArtworkRequest) -> Result<OneOrMany<ArtworkFile>> {
    req.each(cache, |d, lib, track| {
        let t = lib.track(track).ok_or_else(|| Error::no_track(track))?;
        let Some(f) = artwork::file_on_drive(d, t) else { return Ok(None) };
        // Resolved again here: `checked_path` vouches for where it led, and this is that. As
        // drive roots are, so a client gets the path it gave on Windows, not a `\\?\` one.
        let resolved =
            f.canonicalize().map(without_verbatim_prefix).map_err(|e| Error::Io { path: f.clone(), source: e })?;
        let root = dunce_canonicalize(d.root());
        if !resolved.starts_with(&root) {
            return Err(Error::invalid(format!("refusing track #{track}'s artwork: it resolves outside the drive")));
        }
        let ext = resolved.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
        let mime = if ext == "png" { "image/png" } else { "image/jpeg" };
        Ok(Some(ArtworkFile { path: resolved, mime }))
    })
}

// ---------------------------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------------------------

/// Which waveforms `track.analysis` and `tracks.analysis` send.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum WaveformChoice {
    None,
    /// The whole-track overview.
    Preview,
    /// The scrolling one, which is large: about 150 columns a second.
    Detail,
    #[default]
    All,
}

/// How waveforms are sent.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum WaveformEncoding {
    /// Each column as an object: the original shape, large (4-5 MB for a scrolling waveform).
    #[default]
    Json,
    /// Packed bytes in base64 ([`PackedWaveform`]), a few bytes a column.
    Base64,
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct AnalysisRequest {
    #[serde(flatten)]
    pub library: LibraryRef,
    pub track: u32,
    #[serde(default)]
    pub waveform: WaveformChoice,
    #[serde(default)]
    pub encoding: WaveformEncoding,
}

/// The most tracks `tracks.analysis` takes at once, as plugins' read client batches them.
pub use loclib_plugin::MAX_ANALYSES;

/// [`AnalysisRequest`] for several tracks, without waveforms unless asked.
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct TracksAnalysisRequest {
    #[serde(flatten)]
    pub library: LibraryRef,
    /// At most 100 ([`MAX_ANALYSES`]).
    pub ids: Vec<u32>,
    /// `none` (the default) or `preview`: scrolling waveforms, megabytes each, come one track at
    /// a time from `track.analysis`.
    #[serde(default = "no_waveforms")]
    pub waveform: WaveformChoice,
    #[serde(default)]
    pub encoding: WaveformEncoding,
}

fn no_waveforms() -> WaveformChoice {
    WaveformChoice::None
}

/// One layer of a [`PackedWaveform`].
#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema)]
pub struct PackedLayer {
    /// One byte a column: its height, 0-255 of the waveform's full height.
    pub heights: String,
    /// Three bytes a column: its red, green and blue.
    pub colors: String,
}

/// A [`Waveform`] packed for sending: each layer's heights and colours as bytes in base64.
#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema)]
pub struct PackedWaveform {
    /// Always `base64`; a [`Waveform`] has none.
    pub encoding: &'static str,
    pub style: WaveformStyle,
    pub columns_per_sec: Option<f64>,
    /// How many columns.
    pub columns: usize,
    pub back: PackedLayer,
    /// `None` when no column has a front layer (scrolling waveforms and blue ones).
    pub front: Option<PackedLayer>,
}

impl PackedWaveform {
    pub fn pack(w: &Waveform) -> PackedWaveform {
        let layer = |pick: fn(&crate::anlz::WaveColumn) -> &crate::anlz::WaveLayer| {
            let heights: Vec<u8> =
                w.columns.iter().map(|c| (pick(c).height.clamp(0.0, 1.0) * 255.0).round() as u8).collect();
            let colors: Vec<u8> = w.columns.iter().flat_map(|c| pick(c).color).collect();
            PackedLayer { heights: BASE64_STANDARD.encode(&heights), colors: BASE64_STANDARD.encode(&colors) }
        };
        let has_front = w.columns.iter().any(|c| c.front.height > 0.0);
        PackedWaveform {
            encoding: "base64",
            style: w.style,
            columns_per_sec: w.columns_per_sec,
            columns: w.columns.len(),
            back: layer(|c| &c.back),
            front: has_front.then(|| layer(|c| &c.front)),
        }
    }
}

/// A waveform as asked for.
#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(untagged)]
pub enum WaveformData {
    Json(Waveform),
    Packed(PackedWaveform),
}

/// [`TrackAnalysis`] with only the waveforms asked for, in the encoding asked for. With the
/// defaults it's the same as [`TrackAnalysis`].
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct AnalysisView {
    pub beats: Vec<Beat>,
    pub cues: Vec<Cue>,
    pub preview: Option<WaveformData>,
    pub detail: Option<WaveformData>,
    pub structure: Option<SongStructure>,
}

/// A track's beat grid, cues, waveforms and phrases on `device`: what `track.analysis`,
/// `tracks.analysis`, `track.show` and the player read.
pub fn analysis_of(device: &Device, track: &Track) -> TrackAnalysis {
    anlz::load(device, track)
}

impl AnalysisView {
    /// The track's analysis on `device`, with the waveforms chosen and encoded as asked.
    fn of(device: &Device, track: &Track, waveform: WaveformChoice, encoding: WaveformEncoding) -> AnalysisView {
        let a = analysis_of(device, track);
        let encode = |w: Waveform| match encoding {
            WaveformEncoding::Json => WaveformData::Json(w),
            WaveformEncoding::Base64 => WaveformData::Packed(PackedWaveform::pack(&w)),
        };
        let (preview, detail) = match waveform {
            WaveformChoice::None => (false, false),
            WaveformChoice::Preview => (true, false),
            WaveformChoice::Detail => (false, true),
            WaveformChoice::All => (true, true),
        };
        AnalysisView {
            beats: a.beats,
            cues: a.cues,
            preview: a.preview.filter(|_| preview).map(encode),
            detail: a.detail.filter(|_| detail).map(encode),
            structure: a.structure,
        }
    }
}

/// A track's beat grid, cues, waveforms and phrases ([`super::track_analysis`]), with the
/// waveforms chosen and encoded as asked.
pub fn track_analysis_cached(cache: &LibraryCache, req: &AnalysisRequest) -> Result<AnalysisView> {
    let (d, _, lib) = cache.read(&req.library)?;
    let t = lib.track(req.track).ok_or_else(|| Error::no_track(req.track))?;
    Ok(AnalysisView::of(&d, t, req.waveform, req.encoding))
}

/// One track's analysis in [`TracksAnalysis`].
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct AnalysedTrack {
    pub track: u32,
    pub analysis: AnalysisView,
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct TracksAnalysis {
    /// In the order asked for.
    pub tracks: Vec<AnalysedTrack>,
    /// Ids the library doesn't have.
    pub missing: Vec<u32>,
}

/// Several tracks' analyses ([`track_analysis_cached`]) at once, refused for more than
/// [`MAX_ANALYSES`] or with scrolling waveforms, so an answer stays a few megabytes at most.
pub fn tracks_analysis(cache: &LibraryCache, req: &TracksAnalysisRequest) -> Result<TracksAnalysis> {
    if req.ids.len() > MAX_ANALYSES {
        return Err(Error::invalid(format!("at most {MAX_ANALYSES} tracks at a time, not {}", req.ids.len())));
    }
    if matches!(req.waveform, WaveformChoice::Detail | WaveformChoice::All) {
        return Err(Error::invalid(
            "several tracks come with the overview waveform at most: ask for scrolling ones one track at a time",
        ));
    }
    let (d, _, lib) = cache.read(&req.library)?;
    let (found, missing) = by_ids(&lib, &req.ids);
    let tracks = found
        .into_iter()
        .map(|t| AnalysedTrack { track: t.id, analysis: AnalysisView::of(&d, t, req.waveform, req.encoding) })
        .collect();
    Ok(TracksAnalysis { tracks, missing })
}

// ---------------------------------------------------------------------------------------------
// Plugins' fields
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PluginFieldsRequest {
    #[serde(flatten)]
    pub library: LibraryRef,
    /// Only these tracks, in this order (every track when left out).
    #[serde(default)]
    pub tracks: Option<Vec<u32>>,
    /// Only this plugin's fields.
    #[serde(default)]
    pub plugin: Option<String>,
}

/// One track's fields in [`PluginFields`].
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct TrackPluginFields {
    pub track: u32,
    /// Each analyzer's fields, by plugin id, then analyzer.
    pub plugins: PluginsFields,
}

#[derive(Debug, Clone, Default, Serialize, JsonSchema)]
pub struct PluginFields {
    /// Tracks with fields kept for their audio file as it is now; the others are left out.
    pub tracks: Vec<TrackPluginFields>,
    /// Ids asked for that the library doesn't have.
    pub missing: Vec<u32>,
}

/// What the analyzers `installed` (the plugin host's, see [`crate::plugin::Plugins::analyzers`])
/// worked out for the drive's tracks ([`crate::fields`]): what other versions of them worked out
/// is left out. Without a vault, none.
pub fn track_fields_of(
    cache: &LibraryCache,
    vault: Option<&Vault>,
    req: &PluginFieldsRequest,
    installed: &[Analyzer],
) -> Result<PluginFields> {
    let (d, _, lib) = cache.read(&req.library)?;
    let (tracks, missing) = match &req.tracks {
        Some(ids) => by_ids(&lib, ids),
        None => (lib.tracks.iter().collect(), Vec::new()),
    };
    let analyzers: Vec<Analyzer> =
        installed.iter().filter(|a| req.plugin.as_ref().is_none_or(|p| *p == a.plugin)).cloned().collect();
    // Nothing kept: no audio file needs looking at.
    let Some(fields) = vault.map(FieldStore::in_vault).filter(|_| !analyzers.is_empty()) else {
        return Ok(PluginFields { tracks: Vec::new(), missing });
    };
    let tracks = tracks
        .into_iter()
        .filter_map(|t| {
            let audio = d.checked_path(&paths::key(&t.file_path)).ok()?;
            let plugins = fields.get(&audio, &analyzers);
            (!plugins.is_empty()).then_some(TrackPluginFields { track: t.id, plugins })
        })
        .collect();
    Ok(PluginFields { tracks, missing })
}

// ---------------------------------------------------------------------------------------------
// Mixes
// ---------------------------------------------------------------------------------------------

/// The mix identifier for `req`'s drive (default: every mounted export, see
/// [`super::mix_sources`]) and collection. One drive's is kept with its library in `cache`; one
/// for several, or with the collection, is built each time.
fn identifier(
    cache: &LibraryCache,
    vault: &Vault,
    req: &super::IdentifyMix,
    ctx: &Ctx<'_>,
) -> Result<std::sync::Arc<Identifier>> {
    let (fingerprints, prefs) = (Cache::in_vault(vault), MixPrefs::load(vault)?);
    let drive = req.drive.as_deref();
    if req.collection.is_some() {
        let sources = super::mix_libraries(drive, req.collection.as_ref())?;
        return Ok(Identifier::of(sources, &fingerprints, &prefs, ctx)?.into());
    }
    let mut drives = super::mix_sources(drive)?;
    if drives.len() > 1 {
        return Ok(Identifier::of(super::read_sources(drives)?, &fingerprints, &prefs, ctx)?.into());
    }
    let (device, export) = drives.remove(0);
    let cached = cache.get(&device)?;
    cached.identifier(vault.root(), ctx, |library| {
        Identifier::of(vec![SourceLibrary::with_library(device, library.into(), export)], &fingerprints, &prefs, ctx)
    })
}

/// `req`'s mix identified (see [`identifier`]), with the cover given for it. The cover is checked
/// first: a bad one is refused before the minutes identifying takes.
fn identified(
    cache: &LibraryCache,
    vault: &Vault,
    req: &super::IdentifyMix,
    ctx: &Ctx<'_>,
) -> Result<(std::sync::Arc<Identifier>, MixReport)> {
    let cover = req.cover.as_deref().map(mix::CoverSource::given).transpose()?;
    let id = identifier(cache, vault, req, ctx)?;
    let options = mix::Options { tempo_range: req.tempo_range.unwrap_or(mix::DEFAULT_TEMPO_RANGE) };
    let mut report = id.identify(&req.mix, &options, ctx)?;
    if cover.is_some() {
        report.mix.cover = cover;
    }
    Ok((id, report))
}

/// Which of the drives' tracks a recorded mix plays, when, at what speed and in what key, with a
/// drive's identifier kept in `cache`. A report that can't be kept (`save`) is still answered,
/// with a warning.
pub fn mix_identify_cached(
    cache: &LibraryCache,
    vault: &Vault,
    req: &IdentifyMixRequest,
    ctx: &Ctx<'_>,
) -> Result<IdentifiedMix> {
    let (id, report) = identified(cache, vault, &req.identify, ctx)?;
    let mut saved = None;
    if req.save {
        match report::save(vault, &report) {
            Ok(id) => saved = Some(id),
            Err(e) => ctx.warn(format!("the report wasn't kept: {e}")),
        }
    }
    Ok(IdentifiedMix { saved, ..IdentifiedMix::of(report, &id.drives(), req.extras) })
}

/// Identify a mix and return the report as a publishable data document (see
/// [`crate::mix::export`]), with a drive's identifier kept in `cache`.
pub fn mix_export_cached(
    cache: &LibraryCache,
    vault: &Vault,
    req: &super::ExportMix,
    ctx: &Ctx<'_>,
) -> Result<MixExport> {
    // Refused before the long run, and checked again as it's written.
    fsutil::refuse_to_replace(req.output.as_deref().as_slice(), req.replace)?;
    let (id, report) = identified(cache, vault, &req.identify, ctx)?;
    let doc = export::build(&report, &id.drives(), &ProfilePrefs::load(vault)?);
    if let Some(path) = &req.output {
        let json = serde_json::to_vec(&doc).map_err(|e| Error::invalid(e.to_string()))?;
        fsutil::write_output(path, &json, req.replace)?;
    }
    Ok(doc)
}
