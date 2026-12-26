//! Which library tracks a mix plays, and when.
//!
//! Give it a recording of a DJ set (an audio file, or the Audacity project it was edited in) and
//! one or more drives' exports. Every track on them up to 20 minutes long is fingerprinted (once;
//! see [`index`]: longer ones are recorded sets), the mix is fingerprinted as it decodes, and
//! [`matcher`] finds where each track sits in the mix, at what speed, with or without key lock,
//! and which part of the track was used. The recording itself is left out when the drive holds
//! it too. The [`MixReport`] adds the library's metadata, the transitions between tracks and a
//! waveform of the whole mix.
//!
//! Decoding is loclib-audio's ([`audio`] re-exports it), reading Audacity projects loclib-aup's,
//! and fingerprinting, the index and the matcher are loclib-mixid's ([`fingerprint`], [`matcher`]
//! and part of [`index`]); this module brings the drive, the vault's fingerprint cache and the
//! report.
//!
//! ```text
//! locallibrary mix "Live at the Warehouse.wav" --drive DNA --html set.html
//! ```

pub mod export;
pub mod index;
pub mod prefs;
pub mod report;

pub use loclib_audio as audio;
// What `MixInfo::labels` holds.
pub use loclib_aup::Label;
pub use loclib_mixid::{Heard, fingerprint, matcher};

use rustc_hash::FxHashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

use lofty::prelude::*;
use lofty::tag::ItemKey;
use schemars::JsonSchema;
use serde::{Deserialize, Deserializer, Serialize};
use uuid::Uuid;

use self::fingerprint::{Analyzer, FRAMES_PER_SEC, FrameLevels, LevelColumns, QUERY, RATE};
use self::index::{Cache, IndexReport, LibraryIndex};
use self::matcher::Found;
use self::prefs::MixPrefs;
use crate::device::Device;
use crate::error::IoContext;
use crate::harmony::Camelot;
use crate::model::{Library, Track};
use crate::progress::{Ctx, Phase};
use crate::{Error, Result, audio_cache, probe};
use loclib_aup::Project;

/// What a mix file is: `audio` or `audacity`. (An alias, so serde doesn't take the `&str` as
/// borrowed from what a report is read back from.)
pub type MixKind = &'static str;

/// [`MixInfo::kind`] read back.
fn mix_kind<'de, D: Deserializer<'de>>(d: D) -> std::result::Result<&'static str, D::Error> {
    Ok(if String::deserialize(d)? == "audacity" { "audacity" } else { "audio" })
}

/// Stretches without a track shorter than this are transitions, not missing tracks.
const UNIDENTIFIED_SECS: f64 = 30.0;

/// Default playback speed search: ±16%, enough to play a 130 BPM track in a 150 BPM set.
pub const DEFAULT_TEMPO_RANGE: f64 = 0.16;

/// Plays matched with less confidence than this are tentative, and every tracklist says so.
pub const TENTATIVE: f64 = 0.5;

/// What was analysed.
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct MixInfo {
    pub path: PathBuf,
    /// `audio` or `audacity`.
    #[serde(deserialize_with = "mix_kind")]
    #[schemars(with = "String")]
    pub kind: MixKind,
    pub title: String,
    pub artist: Option<String>,
    pub genre: Option<String>,
    pub date: Option<String>,
    /// The device that recorded it, when the file says (Pioneer DJ's recorders tag their model).
    pub recorder: Option<String>,
    pub duration_secs: f64,
    pub sample_rate: u32,
    pub channels: u16,
    /// Labels from an Audacity project's label tracks.
    pub labels: Vec<Label>,
    /// Cover image: one given (`mix --cover`), else embedded in the audio file, else an image
    /// next to it named like it.
    pub cover: Option<CoverSource>,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "kind", content = "path", rename_all = "snake_case", deny_unknown_fields)]
pub enum CoverSource {
    Embedded(PathBuf),
    /// An image found next to the recording.
    File(PathBuf),
    /// An image the DJ gave for it.
    Given(PathBuf),
}

impl MixInfo {
    /// The cover a report shared with others carries: one given for it, or the one embedded in the
    /// recording. An image found beside it is a guess, fine to show here but not to publish.
    pub fn shared_cover(&self) -> Option<Vec<u8>> {
        match &self.cover {
            Some(c @ (CoverSource::Embedded(_) | CoverSource::Given(_))) => c.read().ok(),
            _ => None,
        }
    }
}

impl CoverSource {
    /// A cover given for a recording (`mix --cover`, `mix.identify`'s `cover`): an image file,
    /// kept by its absolute path so a kept report finds it again from anywhere.
    pub fn given(path: &Path) -> Result<CoverSource> {
        let bytes = std::fs::read(path).at(path)?;
        if let Err(e) = crate::artwork::Artwork::from_bytes(&bytes) {
            return Err(Error::invalid(format!("{} can't be a cover: {e}", path.display())));
        }
        Ok(CoverSource::Given(std::path::absolute(path).at(path)?))
    }

    pub fn read(&self) -> Result<Vec<u8>> {
        match self {
            CoverSource::Embedded(p) => crate::artwork::read_embedded(p)?
                .ok_or_else(|| Error::NotFound(format!("no embedded artwork in {}", p.display()))),
            CoverSource::File(p) | CoverSource::Given(p) => {
                std::fs::read(p).map_err(|source| Error::Io { path: p.clone(), source })
            }
        }
    }
}

/// One track heard in the mix.
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Play {
    pub track: Track,
    /// Seconds into the mix where the track is first and last heard.
    pub start: f64,
    pub end: f64,
    /// Seconds into the track at those points.
    pub track_start: f64,
    pub track_end: f64,
    /// Playback speed: 1.0 as recorded, 1.03 is +3%.
    pub tempo: f64,
    /// The slowest and fastest speeds it was played at, when the pitch fader was ridden during it
    /// (see [`matcher::Found::speed_range`]); `tempo` is then their average.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speed_range: Option<(f64, f64)>,
    /// Where it was heard at each speed and from which part of the track, in mix order: one line
    /// for a steady play, more for a ride or a loop or cue jump. Reports made before these were
    /// kept have none.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub lines: Vec<PlayLine>,
    /// The track's BPM at that speed.
    pub played_bpm: Option<f64>,
    /// Whether key lock (master tempo) was on: `None` when the speed is too close to 1.0 to tell.
    pub key_lock: Option<bool>,
    /// Pitch change from the speed, in semitones (0 with key lock).
    pub semitones: f64,
    /// The track's key in Camelot notation (the library may use note names or Open Key).
    pub key: Option<String>,
    /// The key heard: the track's key moved by `semitones`, in Camelot notation.
    pub played_key: Option<String>,
    /// 0-1.
    pub confidence: f64,
    pub votes: u32,
    /// How clearly the track is heard, every [`matcher::PRESENCE_STEP`] seconds from `start` (0-1).
    /// Fades and EQ swaps show up as slopes.
    pub presence: Vec<f32>,
    pub presence_step: f64,
    /// Loops and cue jumps inside the play.
    pub jumps: u32,
    /// Other library tracks matching the same stretch of the mix.
    pub alternates: Vec<Alternate>,
    /// Where its track was found: an index into [`MixReport::sources`].
    pub source: usize,
}

impl Play {
    /// The whole second it starts at, as a set's tracklist keeps it.
    pub fn start_second(&self) -> u32 {
        self.start.max(0.0).floor() as u32
    }

    /// Matched with less confidence than [`TENTATIVE`].
    pub fn is_tentative(&self) -> bool {
        self.confidence < TENTATIVE
    }

    /// Its speed as a percentage (`+2.3%`), or the slowest and fastest when the pitch fader was
    /// ridden (`+0.0% to +4.0%`).
    pub fn speed(&self) -> String {
        match self.speed_range {
            Some((slowest, fastest)) => format!("{} to {}", percent(slowest), percent(fastest)),
            None => percent(self.tempo),
        }
    }

    /// The line heard `secs` into the mix: the last to start by then, else the first.
    fn line_at(&self, secs: f64) -> Option<&PlayLine> {
        self.lines.get(self.lines.partition_point(|l| l.start <= secs).saturating_sub(1))
    }

    /// Seconds into the track `secs` into the mix, along its lines (at `tempo` from `track_start`
    /// in a report without them).
    pub fn track_secs(&self, secs: f64) -> f64 {
        match self.line_at(secs) {
            Some(l) => l.track_start + (secs - l.start) * l.tempo,
            None => self.track_start + (secs - self.start) * self.tempo,
        }
    }

    /// The track's BPM `secs` into the mix: where the pitch fader was ridden, at that line's speed
    /// (within [`Play::speed_range`], which leaves out speeds only searched at), else `played_bpm`.
    pub fn bpm_at(&self, secs: f64) -> Option<f64> {
        let bpm = self.played_bpm?;
        match (self.speed_range, self.line_at(secs)) {
            (Some((slowest, fastest)), Some(l)) => Some(self.track.bpm * l.tempo.clamp(slowest, fastest)),
            _ => Some(bpm),
        }
    }

    /// The slowest and fastest BPM it was played at.
    pub fn bpm_range(&self) -> Option<(f64, f64)> {
        let bpm = self.played_bpm?;
        Some(
            self.speed_range
                .map_or((bpm, bpm), |(slowest, fastest)| (self.track.bpm * slowest, self.track.bpm * fastest)),
        )
    }
}

/// A stretch of a [`Play`] at one speed, from `start` until the next line's.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PlayLine {
    /// Seconds into the mix.
    pub start: f64,
    /// Seconds into the track at `start`.
    pub track_start: f64,
    /// Playback speed: 1.0 as recorded.
    pub tempo: f64,
}

/// `f`'s lines ([`Found::fits`]) as [`PlayLine`]s, each taking over where it's the nearest one,
/// as [`matcher`] traces a play: where two meet, half way across a gap, or where the one before
/// ends when they overlap. A line inside another is never the nearest.
fn play_lines(f: &Found) -> Vec<PlayLine> {
    let mut lines: Vec<PlayLine> = Vec::new();
    let mut reach = f64::NEG_INFINITY;
    for fit in &f.fits {
        if fit.end <= reach {
            continue;
        }
        let from = match lines.is_empty() {
            true => f.start * FRAMES_PER_SEC,
            false if fit.start <= reach => reach,
            false => (reach + fit.start) / 2.0,
        };
        reach = fit.end;
        let track_start = fit.track_frame(from) / FRAMES_PER_SEC;
        lines.push(PlayLine { start: from / FRAMES_PER_SEC, track_start, tempo: fit.ratio });
    }
    lines
}

/// A playback speed as a signed percentage: 1.023 is `+2.3%`.
pub fn percent(speed: f64) -> String {
    format!("{:+.1}%", (speed - 1.0) * 100.0)
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Alternate {
    pub track_id: u32,
    pub name: String,
    pub file_path: String,
    /// The same recording (a duplicate or re-encode) rather than one sharing some material.
    pub same_audio: bool,
}

/// How long two tracks must be heard together to call the transition a blend, in seconds:
/// fingerprints don't hear fades, so a shorter overlap, or even a gap, may be a quick mix as well
/// as a cut. Every report, the player and a published set's `technique` mean this; the website
/// reads it from packages/tokens/mix.json, which a test keeps the same.
pub const BLEND_SECS: f64 = 8.0;

/// The change from one play to the next.
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Transition {
    /// Indexes into [`MixReport::plays`].
    pub from: usize,
    pub to: usize,
    /// When the incoming track is first heard.
    pub at: f64,
    /// Seconds both are heard together (negative: a gap between them).
    pub overlap: f64,
    /// `same key`, `±1`, `relative`, `energy boost`, or `clash`, from the played keys.
    pub harmony: Option<String>,
    /// Played tempo change, percent.
    pub tempo_change: Option<f64>,
}

impl Transition {
    /// Whether both tracks are heard together for [`BLEND_SECS`] or more.
    pub fn is_blend(&self) -> bool {
        self.overlap >= BLEND_SECS
    }
}

/// Stretch of the mix with no track found.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Span {
    pub start: f64,
    pub end: f64,
}

/// The mix's loudness for drawing it: per column, 0-255.
#[derive(Debug, Clone, Default, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct MixWaveform {
    pub columns_per_sec: f64,
    pub peak: Vec<u8>,
    /// Below 200 Hz, 200 Hz-2 kHz, above 2 kHz.
    pub low: Vec<u8>,
    pub mid: Vec<u8>,
    pub high: Vec<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct MixReport {
    pub mix: MixInfo,
    /// Where the mix's tracks were looked for. Each play's `source` points into it.
    pub sources: Vec<MixSource>,
    pub library: IndexReport,
    pub plays: Vec<Play>,
    pub transitions: Vec<Transition>,
    pub unidentified: Vec<Span>,
    /// Fraction of the mix where a track was identified.
    pub coverage: f64,
    pub waveform: MixWaveform,
    pub tempo_range: f64,
    #[serde(with = "loclib_model::timestamp::Timestamp")]
    pub analysed_at: chrono::DateTime<chrono::Utc>,
    pub elapsed_secs: f64,
}

impl MixReport {
    /// `12 tracks from Campfire (CAMPFIRE), 3 from KEYCHAIN`, for a tracklist's header: how many
    /// plays each source gave, of those with audio to match (the rest are [`MixSource::skipped`],
    /// unless every one is).
    pub fn tracks_from(&self) -> String {
        // A source with nothing to listen for has its own line, unless there's no other.
        let none_listened = self.sources.iter().all(|s| s.skipped().is_some());
        let counts: Vec<String> = self
            .sources
            .iter()
            .enumerate()
            .filter(|(_, s)| none_listened || s.skipped().is_none())
            .map(|(i, s)| (self.plays.iter().filter(|p| p.source == i).count(), s.label()))
            .enumerate()
            .map(|(n, (plays, label))| match (n, plays) {
                (0, 1) => format!("1 track from {label}"),
                (0, _) => format!("{plays} tracks from {label}"),
                _ => format!("{plays} from {label}"),
            })
            .collect();
        counts.join(", ")
    }
}

/// Where a mix's tracks were looked for, and how many of its tracks there could be listened for:
/// a drive, an export as the vault keeps it, or rekordbox's collection on this computer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum MixSource {
    Drive {
        name: String,
        /// The drive's identity, to find it again by (absent for a drive locallibrary never
        /// adopted).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        id: Option<Uuid>,
        /// The name of the export it's a clone of, when the vault has one.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        export: Option<String>,
        /// Tracks in its export (absent in a report from before they were counted).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tracks: Option<usize>,
        /// Of those, the ones whose audio could be fingerprinted.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        indexed: Option<usize>,
    },
    /// An export with none of its drives plugged in (or only archive or retired ones), as its
    /// latest snapshot in the vault left it.
    Kept {
        /// The export's name.
        export: String,
        /// The export's id.
        export_id: Uuid,
        /// The snapshot matched against: the export's latest when the report was made.
        snapshot: crate::hash::Hash,
        /// Tracks in it.
        tracks: usize,
        /// Of those, the ones whose audio could be fingerprinted.
        indexed: usize,
    },
    /// rekordbox's collection (`master.db`), its tracks' audio where they are on this computer.
    Collection {
        /// Tracks in it.
        tracks: usize,
        /// Of those, the ones whose audio could be fingerprinted.
        indexed: usize,
    },
}

impl MixSource {
    /// The drive named `name` (with the identity `id`), its tracks not counted.
    pub fn drive(name: impl Into<String>, id: Option<Uuid>) -> MixSource {
        MixSource::Drive { name: name.into(), id, export: None, tracks: None, indexed: None }
    }

    /// `device`, a clone of the export named `export`, its tracks not counted.
    pub fn of(device: &Device, export: Option<String>) -> MixSource {
        MixSource::Drive { name: device.name(), id: device.id(), export, tracks: None, indexed: None }
    }

    /// rekordbox's collection, its tracks not counted yet.
    pub fn collection() -> MixSource {
        MixSource::Collection { tracks: 0, indexed: 0 }
    }

    /// The drive's name, the export's, or `rekordbox's collection`.
    pub fn name(&self) -> &str {
        match self {
            MixSource::Drive { name, .. } | MixSource::Kept { export: name, .. } => name,
            MixSource::Collection { .. } => "rekordbox's collection",
        }
    }

    /// How it's named to people: `Campfire (CAMPFIRE)` for a clone of an export named otherwise,
    /// `Away in the vault` for an export the vault kept, else its name.
    pub fn label(&self) -> String {
        match (self, self.export()) {
            (MixSource::Kept { export, .. }, _) => format!("{export} in the vault"),
            (_, Some(export)) => format!("{export} ({})", self.name()),
            _ => self.name().to_string(),
        }
    }

    /// The name of the export it's a clone of, when it isn't the drive's own.
    fn export(&self) -> Option<&str> {
        let MixSource::Drive { name, export, .. } = self else { return None };
        export.as_deref().filter(|e| *e != name.as_str())
    }

    /// Why nothing could be matched in it, when nothing could: none of its tracks has audio
    /// (`Keychain: none of its 12 tracks has audio on KEYCHAIN`).
    pub fn skipped(&self) -> Option<String> {
        let (tracks, owner, at) = match self {
            MixSource::Drive { name, tracks: Some(tracks), indexed: Some(0), .. } => match self.export() {
                Some(export) => (*tracks, export.to_string(), format!("on {name}")),
                None => (*tracks, name.clone(), "on the drive".into()),
            },
            MixSource::Kept { export, tracks, indexed: 0, .. } => (*tracks, export.clone(), "in the vault".into()),
            MixSource::Collection { tracks, indexed: 0 } => (*tracks, self.label(), "on this computer".into()),
            _ => return None,
        };
        Some(match tracks {
            0 => format!("{owner}: there are no tracks {at}"),
            1 => format!("{owner}: its one track has no audio {at}"),
            n => format!("{owner}: none of its {n} tracks has audio {at}"),
        })
    }

    /// Whether `device` is this drive: by identity, or by name for a drive without one.
    pub fn is(&self, device: &Device) -> bool {
        match self {
            MixSource::Drive { id: Some(id), .. } => device.id() == Some(*id),
            MixSource::Drive { name, id: None, .. } => device.name() == *name,
            MixSource::Kept { .. } | MixSource::Collection { .. } => false,
        }
    }

    /// What its kept index is named by: the drive's identity, or its name without one.
    fn key(&self) -> String {
        match self {
            MixSource::Drive { name, id, .. } => id.map_or_else(|| name.clone(), |id| id.to_string()),
            MixSource::Kept { snapshot, .. } => format!("kept-{}", snapshot.short()),
            MixSource::Collection { .. } => "collection".into(),
        }
    }

    fn count(&mut self, report: &IndexReport) {
        match self {
            MixSource::Drive { tracks, indexed, .. } => {
                (*tracks, *indexed) = (Some(report.tracks), Some(report.indexed))
            }
            MixSource::Kept { tracks, indexed, .. } | MixSource::Collection { tracks, indexed } => {
                (*tracks, *indexed) = (report.tracks, report.indexed)
            }
        }
    }
}

/// Where rekordbox's collection is read from as a drive: its files are full paths on this
/// computer (see `Collection::library_from_root`).
pub const COLLECTION_ROOT: &str = "/";

/// A place a mix's tracks are looked for, read: a drive and its export, or rekordbox's
/// collection.
pub struct SourceLibrary {
    pub source: MixSource,
    pub device: Device,
    pub library: Arc<Library>,
    /// The collection's cues by track id, from `master.db`: rekordbox keeps them there, not in
    /// the analysis files in its `share` folder.
    pub cues: Option<Arc<Cues>>,
}

/// Cues by track id.
pub type Cues = indexmap::IndexMap<u32, Vec<crate::anlz::Cue>>;

impl SourceLibrary {
    /// `device` (a clone of the export named `export`) and its export, read now.
    pub fn read(device: Device, export: Option<String>) -> Result<SourceLibrary> {
        let library = Arc::new(device.library()?);
        Ok(SourceLibrary::with_library(device, library, export))
    }

    /// [`SourceLibrary::read`], with the export read already.
    pub fn with_library(device: Device, library: Arc<Library>, export: Option<String>) -> SourceLibrary {
        SourceLibrary { source: MixSource::of(&device, export), device, library, cues: None }
    }

    /// rekordbox's collection: `library` read from [`COLLECTION_ROOT`], and its `cues`.
    pub fn collection(library: Arc<Library>, cues: Arc<Cues>) -> Result<SourceLibrary> {
        let device = Device::open(Path::new(COLLECTION_ROOT))?;
        Ok(SourceLibrary { source: MixSource::collection(), device, library, cues: Some(cues) })
    }

    /// `export` as its latest snapshot in `vault` left it, when there is one: its files where the
    /// vault keeps them (see [`Device::kept`]).
    pub fn kept(vault: &crate::Vault, export: &crate::vault::ExportRecord) -> Result<Option<SourceLibrary>> {
        let Some(head) = export.head else { return Ok(None) };
        let snapshot = vault.load_snapshot(&head)?;
        let library = crate::compare::Side::from_snapshot(vault, &snapshot, export.name.clone())?.library;
        let source = MixSource::Kept {
            export: export.name.clone(),
            export_id: export.id,
            snapshot: head,
            tracks: 0,
            indexed: 0,
        };
        Ok(Some(SourceLibrary {
            source,
            device: Device::kept(vault, &snapshot),
            library: Arc::new(library),
            cues: None,
        }))
    }

    /// `track`'s analysis files, with the collection's cues for one of its tracks.
    pub fn analysis(&self, track: &Track) -> crate::anlz::TrackAnalysis {
        report::load_analysis(&self.device, track, self.cues.as_deref())
    }
}

#[derive(Debug, Clone, Copy)]
pub struct Options {
    /// Playback speeds to search, as a fraction (0.10 is ±10%).
    pub tempo_range: f64,
}

impl Default for Options {
    fn default() -> Self {
        Options { tempo_range: DEFAULT_TEMPO_RANGE }
    }
}

/// Drives' exports, fingerprinted and indexed together, ready to identify mixes against.
pub struct Identifier {
    /// Where tracks are looked for, in the order they're preferred: a track whose audio is in
    /// two of them is the first one's.
    pub sources: Vec<SourceLibrary>,
    /// Of all of them together.
    pub report: IndexReport,
    index: LibraryIndex,
    /// What each id in the index is: the source and the track's id there.
    tracks: Vec<(usize, u32)>,
    /// Each indexed track's slot, by its file's key ([`Cache::key`]).
    slots: FxHashMap<String, u32>,
    pub cache: Kept,
}

/// What an [`Identifier`] keeps for next time, and what it found kept from before.
#[derive(Default)]
pub struct Kept {
    /// Where what's heard in recordings is kept: beside the library's prints.
    recordings: Option<audio_cache::Cache<index::Recordings>>,
    /// Whether the index was the one kept for the drive ([`index::library_index`]).
    pub index: bool,
    /// Recordings [`Identifier::identify`] heard before, from the cache.
    pub heard: AtomicUsize,
}

impl Identifier {
    /// Fingerprint the drive's tracks (from `cache` where possible) and index them, keeping the
    /// index beside `cache` as `prefs` say.
    pub fn new(device: &Device, cache: &Cache, prefs: &MixPrefs, ctx: &Ctx<'_>) -> Result<Identifier> {
        Self::with_library(device, Arc::new(device.library()?), cache, prefs, ctx)
    }

    /// [`Identifier::new`], with the drive's export already read.
    pub fn with_library(
        device: &Device,
        library: Arc<Library>,
        cache: &Cache,
        prefs: &MixPrefs,
        ctx: &Ctx<'_>,
    ) -> Result<Identifier> {
        let source = SourceLibrary::with_library(Device::open(device.root())?, library, None);
        Self::of(vec![source], cache, prefs, ctx)
    }

    /// Fingerprint every source's tracks (from `cache` where possible) and index them together,
    /// keeping the index beside `cache` as `prefs` say. A track whose audio an earlier source has
    /// too (the same fingerprint: a clone's copy of the file) is left to that one, so it isn't
    /// heard twice over; on one drive, both copies are kept, and a play names the other.
    pub fn of(mut sources: Vec<SourceLibrary>, cache: &Cache, prefs: &MixPrefs, ctx: &Ctx<'_>) -> Result<Identifier> {
        let mut report = IndexReport::default();
        let mut prints = Vec::new();
        let mut tracks = Vec::new();
        // Which source each fingerprint is first heard in, when there are several to tell apart.
        let mut heard_in: Option<FxHashMap<blake3::Hash, usize>> = (sources.len() > 1).then(FxHashMap::default);
        for (i, s) in sources.iter_mut().enumerate() {
            let (found, r) = index::fingerprint_library(&s.device, &s.library, cache, ctx)?;
            s.source.count(&r);
            report.add(r);
            for f in found {
                if let Some(heard_in) = &mut heard_in
                    && *heard_in.entry(blake3::hash(&f.print.encode())).or_insert(i) != i
                {
                    continue;
                }
                tracks.push((i, f.id));
                prints.push(index::Fingerprinted { id: tracks.len() as u32 - 1, ..f });
            }
        }
        let slots = prints.iter().enumerate().map(|(slot, f)| (f.key.clone(), slot as u32)).collect();
        ctx.phase_start(Phase::Index, 0, 0);
        let kept_as: Vec<String> = sources.iter().map(|s| s.source.key()).collect();
        let (index, index_kept) = index::library_index(cache, &kept_as.join("+"), prints, prefs.index_limit(), ctx);
        ctx.phase_end(Phase::Index);
        report.hashes = index.hashes();
        Ok(Identifier {
            sources,
            report,
            index,
            tracks,
            slots,
            cache: Kept { recordings: Some(index::recordings(cache)), index: index_kept, heard: AtomicUsize::new(0) },
        })
    }

    /// Find the sources' tracks in the mix at `path`.
    pub fn identify(&self, path: &Path, options: &Options, ctx: &Ctx<'_>) -> Result<MixReport> {
        let started = Instant::now();
        matcher::check_tempo_range(options.tempo_range)?;
        let (mut info, heard, before) = listen_with(path, self.cache.recordings.as_ref(), ctx)?;
        self.cache.heard.fetch_add(usize::from(before), Ordering::Relaxed);
        // The recording itself, when it's on the drive too (a set imported into rekordbox).
        let itself = Cache::key(path).and_then(|k| self.slots.get(&k).copied());
        let found = matcher::find(&self.index, &heard.peaks, heard.frames, options.tempo_range, itself, ctx)?;
        if info.duration_secs <= 0.0 {
            info.duration_secs = heard.frames as f64 / FRAMES_PER_SEC;
        }
        let duration = info.duration_secs;
        let plays: Vec<Play> = found.iter().filter_map(|f| self.play(f)).collect();
        let transitions = transitions(&plays);
        let unidentified = matcher::gaps(&found, duration, UNIDENTIFIED_SECS)
            .into_iter()
            .map(|(start, end)| Span { start, end })
            .collect();
        Ok(MixReport {
            mix: info,
            sources: self.sources.iter().map(|s| s.source.clone()).collect(),
            library: self.report.clone(),
            transitions,
            unidentified,
            coverage: matcher::coverage(&found, duration),
            waveform: waveform(&heard.levels),
            plays,
            tempo_range: options.tempo_range,
            analysed_at: loclib_model::timestamp::now(),
            elapsed_secs: started.elapsed().as_secs_f64(),
        })
    }

    /// Its sources as a report's pages take them (see [`report::Drives`]).
    pub fn drives(&self) -> Vec<Option<report::Drive<'_>>> {
        self.sources
            .iter()
            .map(|s| Some(report::Drive { cues: s.cues.as_deref(), ..report::Drive::new(&s.device, &s.library) }))
            .collect()
    }

    /// The source and track a slot of the index is.
    fn track(&self, slot: u32) -> Option<(usize, &Track)> {
        let (source, id) = *self.tracks.get(*self.index.track_ids.get(slot as usize)? as usize)?;
        Some((source, self.sources[source].library.track(id)?))
    }

    fn play(&self, f: &Found) -> Option<Play> {
        let (source, track) = self.track(f.slot)?;
        let track = track.clone();
        let semitones = f.semitones();
        let key = Camelot::parse(&track.key).map(Camelot::code);
        let played_key = Camelot::parse(&track.key).map(|k| {
            // Without key lock the key moves; a semitone is seven steps round the wheel.
            let shift = if f.key_lock == Some(false) { semitones.round() as i32 } else { 0 };
            let number = (k.number as i32 - 1 + 7 * shift).rem_euclid(12) + 1;
            Camelot { number: number as u8, major: k.major }.code()
        });
        let alternates = f
            .alternates
            .iter()
            .filter_map(|&(slot, same_audio)| {
                let (_, t) = self.track(slot)?;
                Some(Alternate { track_id: t.id, name: t.display_name(), file_path: t.file_path.clone(), same_audio })
            })
            .collect();
        Some(Play {
            played_bpm: (track.bpm > 0.0).then_some(track.bpm * f.tempo),
            track,
            start: f.start,
            end: f.end,
            track_start: f.track_start,
            track_end: f.track_end,
            tempo: f.tempo,
            speed_range: f.speed_range(),
            lines: play_lines(f),
            key_lock: f.key_lock,
            semitones,
            key,
            played_key,
            confidence: (f.confidence() * 100.0).round() / 100.0,
            votes: f.votes,
            presence: f.presence.clone(),
            presence_step: matcher::PRESENCE_STEP,
            jumps: f.jumps,
            alternates,
            source,
        })
    }
}

/// Whether `path` is something [`Identifier::identify`] can read.
pub fn is_mix_file(path: &Path) -> bool {
    loclib_aup::is_project(path) || audio::is_decodable(path)
}

/// The files [`is_mix_file`] takes in `dir` and every folder under it (hidden ones left out), by
/// path. Only names are read, so files a cloud drive keeps online aren't downloaded.
pub fn recordings_in(dir: &Path) -> Vec<PathBuf> {
    walkdir::WalkDir::new(dir)
        .sort_by_file_name()
        .into_iter()
        .filter_entry(|e| e.depth() == 0 || !e.file_name().to_string_lossy().starts_with('.'))
        .flatten()
        .filter(|e| e.file_type().is_file() && is_mix_file(e.path()))
        .map(walkdir::DirEntry::into_path)
        .collect()
}

/// Decode and fingerprint a mix, and gather what its file says about it.
pub fn listen(path: &Path, ctx: &Ctx<'_>) -> Result<(MixInfo, Heard)> {
    listen_with(path, None, ctx).map(|(info, heard, _)| (info, heard))
}

/// [`listen`], hearing the mix from `recordings` when it was heard before (and keeping it there
/// when it wasn't), and whether it was.
pub fn listen_with(
    path: &Path,
    recordings: Option<&audio_cache::Cache<index::Recordings>>,
    ctx: &Ctx<'_>,
) -> Result<(MixInfo, Heard, bool)> {
    // Absolute: its folder is looked in (for a cover, a project's audio), and a kept report
    // finds it again by this path from anywhere.
    let path = &std::path::absolute(path).at(path)?;
    if !path.is_file() {
        return Err(Error::NotFound(path.display().to_string()));
    }
    ctx.phase_start(Phase::Listen, 0, 0);
    let mut info = MixInfo {
        path: path.to_path_buf(),
        kind: "audio",
        title: String::new(),
        artist: None,
        genre: None,
        date: None,
        recorder: None,
        duration_secs: 0.0,
        sample_rate: 0,
        channels: 0,
        labels: Vec::new(),
        cover: None,
    };
    let mut tags: Vec<(String, String)> = Vec::new();
    let result = if loclib_aup::is_project(path) {
        info.kind = "audacity";
        let project = Project::open(path)?;
        tags = project.tags().to_vec();
        info.labels = project.labels().to_vec();
        index::heard(
            recordings,
            path,
            || {
                let mut analyzer = Analyzer::new(QUERY, true);
                let format = project.render(RATE, ctx, &mut |s| analyzer.push(s))?;
                Ok((format, Heard::from(analyzer)))
            },
            ctx,
        )
    } else {
        if let Ok(tagged) = lofty::read_from_path(path)
            && let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag())
        {
            let mut get = |key: ItemKey, name: &str| {
                if let Some(v) = tag.get_string(key).map(str::trim).filter(|v| !v.is_empty()) {
                    tags.push((name.to_string(), v.to_string()));
                }
            };
            get(ItemKey::TrackTitle, "TITLE");
            get(ItemKey::TrackArtist, "ARTIST");
            get(ItemKey::Genre, "GENRE");
            get(ItemKey::RecordingDate, "YEAR");
            get(ItemKey::Year, "YEAR");
            if !tag.pictures().is_empty() {
                info.cover = Some(CoverSource::Embedded(path.to_path_buf()));
            }
        }
        // loclib-mixid turns a decoder's panic into an error, but the panic still prints: guarded,
        // it doesn't.
        index::heard(
            recordings,
            path,
            || probe::guarded(path, || loclib_mixid::listen(path, ctx).map_err(Error::from)),
            ctx,
        )
    };
    ctx.phase_end(Phase::Listen);
    let ((format, heard), before) = result?;
    info.duration_secs = format.duration_secs;
    info.sample_rate = format.sample_rate;
    info.channels = format.channels;
    describe(&mut info, &tags);
    if info.cover.is_none() {
        info.cover = cover_next_to(path).map(CoverSource::File);
    }
    Ok((info, heard, before))
}

/// Title, artist and so on from tags. Pioneer DJ's recorders write `REC046` as the title,
/// `PIONEER DJ REC` as the artist and their model as the genre: that's a recorder, not a
/// description, so the title falls back to the folder the recording was filed in.
fn describe(info: &mut MixInfo, tags: &[(String, String)]) {
    let tag = |name: &str| tags.iter().find(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, v)| v.clone());
    let artist = tag("ARTIST");
    let from_recorder = artist.as_deref().is_some_and(|a| a.eq_ignore_ascii_case("PIONEER DJ REC"));
    if from_recorder {
        info.recorder = tag("GENRE").map(|model| format!("Pioneer DJ {model}"));
    } else {
        info.artist = artist;
        info.genre = tag("GENRE");
    }
    info.date = tag("YEAR");
    let generic = |t: &str| {
        let t = t.trim();
        t.is_empty() || (t.len() <= 8 && t.starts_with("REC") && t[3..].chars().all(|c| c.is_ascii_digit()))
    };
    info.title = match tag("TITLE").filter(|t| !generic(t)) {
        Some(t) => t,
        None if from_recorder => {
            info.path.parent().and_then(Path::file_name).map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
        }
        None => info.path.file_stem().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
    };
}

/// An image next to the mix that is obviously its cover: named like the file or its folder, or
/// cover/folder/front/artwork.
fn cover_next_to(path: &Path) -> Option<PathBuf> {
    let dir = path.parent()?;
    let stem = path.file_stem()?.to_string_lossy().to_lowercase();
    let folder = dir.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
    let mut images: Vec<(u8, PathBuf)> = std::fs::read_dir(dir)
        .ok()?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter_map(|p| {
            let ext = p.extension()?.to_str()?.to_ascii_lowercase();
            if !matches!(ext.as_str(), "jpg" | "jpeg" | "png" | "webp") {
                return None;
            }
            let name = p.file_stem()?.to_string_lossy().to_lowercase();
            let rank = if name == stem {
                0
            } else if name == folder || folder.ends_with(&name) && name.len() >= 4 {
                1
            } else if ["cover", "folder", "front", "artwork"].contains(&name.as_str()) {
                2
            } else {
                return None;
            };
            Some((rank, p))
        })
        .collect();
    images.sort();
    images.into_iter().next().map(|(_, p)| p)
}

fn transitions(plays: &[Play]) -> Vec<Transition> {
    plays
        .windows(2)
        .enumerate()
        .map(|(i, w)| {
            let (a, b) = (&w[0], &w[1]);
            let harmony = match (
                a.played_key.as_deref().and_then(Camelot::parse),
                b.played_key.as_deref().and_then(Camelot::parse),
            ) {
                (Some(x), Some(y)) => {
                    Some(x.relation_with_boost(y).map_or("clash".to_string(), |r| r.describe().to_string()))
                }
                _ => None,
            };
            // As each was played when the next came in: a ride's average is a speed it may never
            // have been at then.
            let tempo_change = match (a.bpm_at(b.start), b.bpm_at(b.start)) {
                (Some(x), Some(y)) if x > 0.0 => Some(((y / x - 1.0) * 1000.0).round() / 10.0),
                _ => None,
            };
            Transition { from: i, to: i + 1, at: b.start, overlap: a.end - b.start, harmony, tempo_change }
        })
        .collect()
}

/// Columns per second of the mix waveform.
const WAVEFORM_RATE: f64 = 4.0;

fn waveform(levels: &[FrameLevels]) -> MixWaveform {
    let LevelColumns { peak, bands: [low, mid, high] } = fingerprint::columns(levels, WAVEFORM_RATE);
    MixWaveform { columns_per_sec: WAVEFORM_RATE, peak, low, mid, high }
}

#[cfg(test)]
mod tests;
