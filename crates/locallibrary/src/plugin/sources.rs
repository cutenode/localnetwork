//! Plugins' library sources (`library/read`, the `sources` feature): a library a plugin reads
//! from somewhere on this computer, written to a drive as rekordbox's collection is (see
//! [`crate::collection_export`]). The plugin is given the folders the user chooses for it for the read
//! (`fs:read`) and answers pages of tracks and playlists, and what it couldn't read (warnings the
//! plan says), until one has no `next`. None of its paths is taken on its word: a track's audio
//! file must be, its links resolved, a file in one of those folders (not on the drive written to)
//! that players play, which the host opens to read its format and length itself; it's hashed
//! before it's copied, and the copy checked against that. A track that isn't is left out with a
//! warning, and so is a playlist's entry for one. Cues,
//! beat grids and waveforms a track brings go into analysis files made for it, each read back
//! first; what can't be is left out with a warning.

use std::io::Read;
use std::path::{Path, PathBuf};

use indexmap::IndexMap;
use loclib_model::audio::Format;
use loclib_plugin::{Context, LibraryPage, ReadLibrary, SourceCue, SourcePlaylist, SourceTrack, method};
use rustc_hash::{FxHashMap, FxHashSet};
use schemars::JsonSchema;
use serde::Deserialize;
use serde_json::Value;

use super::AnalysisPart;
use super::Plugins;
use super::blobs::Scratch;
use crate::analysis_edit::NewAnalysis;
use crate::anlz::{self, Bands, CuePoint, DEFAULT_HOT_CUE_RGB};
use crate::collection_export::{self, Checked, Collected, CollectionExportOptions, CollectionExportPlan};
use crate::device::without_verbatim_prefix;
use crate::fields::roles::{self, Role, RoleField, RoleOrPart};
use crate::fields::{Analyzer, FieldStore, FieldValue, OverlayStore};
use crate::harmony::Camelot;
use crate::model::{Library, Playlist, Track};
use crate::op::Planned;
use crate::progress::{Ctx, Phase};
use crate::vault::Vault;
use crate::{Error, Result, api, cue_edit, probe};
use loclib_rekordbox_db::masterdb::{TagCategory, TagEntry};

/// Building a drive from a plugin's library source.
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SourceExport {
    pub plugin: String,
    /// One of its library sources, by name.
    pub source: String,
    /// As the source's `options` schema says.
    #[serde(default)]
    pub options: Value,
    /// The folders the plugin may read files in, absolute: chosen for this read alone, and only
    /// audio files in them are copied.
    pub folders: Vec<PathBuf>,
    /// The drive or folder to write to.
    pub drive: String,
    /// Work out the beat grids, waveforms, keys and BPMs the source doesn't give, with the
    /// analyzers `plugin roles` chose for them. What they work out is kept in the store by audio
    /// file, so building again analyses only new or changed files.
    #[serde(default)]
    pub analyze: bool,
    #[serde(default, flatten)]
    pub export: CollectionExportOptions,
}

/// The most examples a warning about what was left out gives.
const EXAMPLES: usize = 3;

/// The most beats and cues one read of a library source holds, across its pages, since every
/// page is kept until the drive is written: 50,000 ten-minute tracks at 128 BPM have 64 million
/// beats, more than a large library, and at 16 bytes a beat they take 1 GiB.
const MAX_ITEMS: usize = 1 << 26;

/// `items` (the beats and cues read so far) with those of `page`, or an error once they come to
/// more than `limit`: a source can say anything, and a small file can ask for billions of beats.
fn counted(items: usize, page: &[Answered], limit: usize, source: &str) -> Result<usize> {
    let more: usize = page.iter().map(|a| a.track.beats.len() + a.track.cues.len()).sum();
    let items = items.saturating_add(more);
    if items > limit {
        return Err(Error::invalid(format!(
            "{source} read more than {limit} beats and cues, more than any library has: stopped"
        )));
    }
    Ok(items)
}

/// What was left out of what a source read, by why: how many, and the first few.
#[derive(Default)]
struct LeftOut(IndexMap<&'static str, (usize, Vec<String>)>);

impl LeftOut {
    fn add(&mut self, what: &'static str, example: String) {
        let (n, examples) = self.0.entry(what).or_default();
        *n += 1;
        if examples.len() < EXAMPLES {
            examples.push(example);
        }
    }

    /// A warning for each kind, in the order they first came.
    fn warnings(self) -> Vec<String> {
        let line = |(what, (n, examples)): (&str, (usize, Vec<String>))| {
            format!("{n} {what} left out, e.g. {}", examples.join("; "))
        };
        self.0.into_iter().map(line).collect()
    }
}

/// A track as a source answered it, with its waveform's bands read from its request's scratch
/// folder (or why they couldn't be).
struct Answered {
    track: SourceTrack,
    bands: Option<std::result::Result<Bands, String>>,
}

impl Plugins {
    /// Plans writing a plugin's library source to the drive or folder `req.drive` names, as
    /// rekordbox's collection is written (`collection export`): the plugin reads it from
    /// `req.folders`, a page at a time, and the plan (operation `<plugin>.source.<source>`) says
    /// which folders it was given, and what was left out. With `req.analyze` nothing is analysed
    /// and nothing written: what the chosen analyzers kept in `vault` for each file as it is now
    /// fills what the source lacks, and the plan says how many files each would analyse
    /// ([`Plugins::plan_source_export_analysed`] runs them, once building is confirmed).
    pub fn plan_source_export(
        &self,
        req: &SourceExport,
        vault: Option<&Vault>,
        ctx: &Ctx<'_>,
    ) -> Result<Planned<CollectionExportPlan, CollectionExportOptions>> {
        self.source_export(req, Analysing::Preview(vault), ctx)
    }

    /// [`Plugins::plan_source_export`], with `req.analyze` first running the chosen analyzers on
    /// the files lacking what they work out that they haven't analysed as they are now, keeping
    /// what they work out in `vault`: for a build that's been confirmed, or a plan that's applied
    /// as it's answered.
    pub fn plan_source_export_analysed(
        &self,
        req: &SourceExport,
        vault: &Vault,
        ctx: &Ctx<'_>,
    ) -> Result<Planned<CollectionExportPlan, CollectionExportOptions>> {
        self.source_export(req, Analysing::Run(vault), ctx)
    }

    fn source_export(
        &self,
        req: &SourceExport,
        analysing: Analysing<'_>,
        ctx: &Ctx<'_>,
    ) -> Result<Planned<CollectionExportPlan, CollectionExportOptions>> {
        let vault = analysing.vault();
        let slot = self.slot(&req.plugin)?;
        let declared = slot.declared("library source", &req.source, &slot.manifest.contributes.sources, |s| &s.name)?;
        let roots = chosen(&req.folders)?;
        let context = Context { settings: slot.settings(vault), ..Context::default() };
        let options = super::fitting_options("source", declared.options.as_ref(), req.options.clone(), &context)?;
        let source = format!("{}:{}", req.plugin, req.source);
        let mut read = ReadLibrary { source: req.source.clone(), options, roots: roots.clone(), cursor: None, context };
        let operation = format!("{}.source.{}", req.plugin, req.source);
        let mut summary = Vec::new();
        let mut planned = api::export_planned(operation, &req.drive, &req.export, ctx, |d, ext| {
            let drive = without_verbatim_prefix(d.root().canonicalize().unwrap_or_else(|_| d.root().to_path_buf()));
            if let Some(root) = roots.iter().find(|r| r.starts_with(&drive)) {
                return Err(Error::invalid(format!(
                    "{} is on {}, the drive written to: choose a folder elsewhere",
                    root.display(),
                    d.name()
                )));
            }
            let (mut answered, mut playlists, mut warnings) = (Vec::new(), Vec::new(), Vec::new());
            let (mut cursors, mut items) = (FxHashSet::default(), 0);
            loop {
                ctx.check()?;
                let (tracks, page) =
                    slot.call_with(method::READ_LIBRARY, &read, vault, ctx, &|_| {}, |page, scratch, _| {
                        slot.page(page, scratch)
                    })?;
                items = counted(items, &tracks, MAX_ITEMS, &source)?;
                answered.extend(tracks);
                playlists.extend(page.playlists);
                warnings.extend(page.warnings.into_iter().map(|w| format!("{}: {w}", declared.title)));
                read.cursor = match page.next {
                    None => break,
                    Some(next) if !cursors.insert(next.clone()) => {
                        return Err(slot.misbehaved(format!("it answered the page after {next:?} twice")));
                    }
                    next => next,
                };
            }
            let mut read = collect(answered, playlists, &roots, &drive, ctx)?;
            let analysed = req.analyze.then(|| self.analyse_missing(&mut read, analysing, ctx)).transpose()?;
            let collected = Collected::checked(source.clone(), read.library, read.tags, read.files);
            let mut plan = collection_export::plan_from(&collected, d, &req.export, ext, ctx)?;
            plan.warnings.extend(warnings);
            plan.warnings.extend(read.left_out.warnings());
            if let Some(analysed) = analysed {
                plan.warnings.extend(analysed.warnings);
                summary = analysed.summary;
            }
            Ok(plan)
        })?;
        let folders: Vec<String> = roots.iter().map(|r| r.display().to_string()).collect();
        planned.summary.insert(1, format!("read the files {} finds in {}", declared.title, folders.join(", ")));
        for (i, line) in summary.into_iter().enumerate() {
            planned.summary.insert(2 + i, line);
        }
        planned.guard(None)
    }
}

impl super::process::Slot {
    /// A page as a source answered it, with what its blob holds after it: its tracks (with their
    /// waveforms), and the rest of it (playlists, warnings and `next`).
    fn page(&self, mut page: LibraryPage, scratch: &Scratch) -> Result<(Vec<Answered>, LibraryPage)> {
        if let Some(name) = page.blob.take() {
            let file = scratch.blob(&name).map_err(|why| self.misbehaved(format!("its page's blob: {why}")))?;
            let more: LibraryPage = super::process::printable_json(file)
                .map_err(|e| self.misbehaved(format!("its page's blob isn't a page: {e}")))?;
            page.tracks.extend(more.tracks);
            page.playlists.extend(more.playlists);
            page.warnings.extend(more.warnings);
        }
        let answered = std::mem::take(&mut page.tracks)
            .into_iter()
            .map(|track| {
                let bands = track.waveform.as_ref().map(|w| {
                    let mut bytes = Vec::new();
                    scratch.blob(&w.blob).and_then(|mut f| f.read_to_end(&mut bytes).map_err(|e| e.to_string()))?;
                    let bands = Bands::unpack(&bytes).filter(|b| !b.0.is_empty());
                    let bands = bands.ok_or("its waveform isn't three bytes a column, at least one column")?;
                    match w.columns_per_sec.is_finite() && w.columns_per_sec > 0.0 {
                        true => anlz::at_detail_rate(&bands, w.columns_per_sec).map_err(|e| e.to_string()),
                        false => {
                            Err(format!("its waveform's columns a second, {}, aren't more than 0", w.columns_per_sec))
                        }
                    }
                });
                Answered { track, bands }
            })
            .collect();
        Ok((answered, page))
    }
}

/// The folders chosen, each absolute and there, as they are with their links resolved (each
/// once).
fn chosen(folders: &[PathBuf]) -> Result<Vec<PathBuf>> {
    if folders.is_empty() {
        return Err(Error::invalid("give the plugin a folder to read its library's files in"));
    }
    let mut roots: Vec<PathBuf> = Vec::new();
    for g in folders {
        if !g.is_absolute() {
            return Err(Error::invalid(format!("a folder chosen must be an absolute path, not {}", g.display())));
        }
        let real = g.canonicalize().map(without_verbatim_prefix).ok().filter(|r| r.is_dir());
        let real = real.ok_or_else(|| Error::NotFound(format!("the folder {}", g.display())))?;
        if !roots.contains(&real) {
            roots.push(real);
        }
    }
    Ok(roots)
}

/// `path` (as a plugin gave it) as it is with its links resolved, once it's an audio file players
/// play in one of `roots` and not below `drive`, with its size and modification time and its
/// format, or why it isn't.
fn checked(
    path: &Path,
    roots: &[PathBuf],
    drive: &Path,
) -> std::result::Result<(PathBuf, u64, i64, probe::Format), &'static str> {
    if !path.is_absolute() {
        return Err("isn't an absolute path");
    }
    let real = path.canonicalize().map(without_verbatim_prefix).map_err(|_| "isn't there")?;
    if !roots.iter().any(|r| real.starts_with(r)) {
        return Err("isn't in a folder chosen (its links resolved)");
    }
    if real.starts_with(drive) {
        return Err("is on the drive written to");
    }
    let meta = std::fs::metadata(&real).map_err(|_| "can't be read")?;
    let name = real.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    if !meta.is_file() || Format::for_players(&name).is_none() {
        return Err("isn't an audio file players play");
    }
    if meta.len() == 0 {
        return Err("is empty");
    }
    let format = probe::format(&real).map_err(|_| "can't be read as audio")?;
    Ok((real, meta.len(), crate::fsutil::mtime_secs(&meta), format))
}

/// What a source answered, as a library to write.
struct SourceRead {
    /// Each track whose audio file is checked, and its playlists (with folders made for their
    /// paths) of those.
    library: Library,
    tags: Vec<TagCategory>,
    /// Each track's audio file as checked, and what its analysis files are made with, by id.
    files: FxHashMap<u32, Checked>,
    left_out: LeftOut,
}

/// What a source answered as a library to write: each track whose audio file is checked, its
/// playlists (with folders made for their paths) of those, and My Tags; and what was left out.
fn collect(
    answered: Vec<Answered>,
    playlists: Vec<SourcePlaylist>,
    roots: &[PathBuf],
    drive: &Path,
    ctx: &Ctx<'_>,
) -> Result<SourceRead> {
    let found = probe::parallel(
        &answered,
        Phase::Scan,
        |a| (a.track.path.display().to_string(), 0),
        |a| checked(&a.track.path, roots, drive),
        ctx,
    )?;
    let mut left_out = LeftOut::default();
    let (mut tracks, mut files) = (Vec::new(), FxHashMap::default());
    // Each track's id, by its path as the source gives it, and those taken by their files.
    let (mut ids, mut real_paths) = (FxHashMap::default(), FxHashSet::default());
    let mut tags: IndexMap<String, IndexMap<String, Vec<u32>>> = IndexMap::new();
    for (a, found) in answered.into_iter().zip(found) {
        let shown = a.track.path.display().to_string();
        let (real, size, mtime, format) = match found {
            Ok(found) => found,
            Err(why) => {
                left_out.add("track(s)", format!("{shown}: {why}"));
                continue;
            }
        };
        if !real_paths.insert(real.clone()) {
            left_out.add("track(s)", format!("{shown}: is another track's audio file too"));
            continue;
        }
        let id = tracks.len() as u32 + 1;
        ids.insert(a.track.path.clone(), id);
        for tag in &a.track.my_tags {
            match tag.split_once('/').filter(|(c, t)| !c.trim().is_empty() && !t.trim().is_empty()) {
                Some((category, tag)) => {
                    tags.entry(category.into()).or_default().entry(tag.into()).or_default().push(id)
                }
                None => left_out.add("My Tag(s)", format!("{shown}: {tag:?} isn't Category/Tag")),
            }
        }
        let (track, check) = made(id, a, &real, size, mtime, format, &mut left_out);
        tracks.push(track);
        files.insert(id, check);
    }
    let mut library = Library { tracks, ..Library::default() };
    for p in playlists {
        let id = folders(&mut library, &p.path);
        let (known, unknown): (Vec<_>, Vec<_>) = p.tracks.iter().partition(|t| ids.contains_key(*t));
        for t in unknown {
            left_out.add("playlist entr(ies)", format!("{} in {}: no track read", t.display(), p.path));
        }
        let playlist = library.playlists.iter_mut().find(|x| x.id == id).expect("just made");
        playlist.track_ids = known.into_iter().map(|t| ids[t]).collect();
    }
    let tags = tags
        .into_iter()
        .map(|(name, tags)| TagCategory {
            name,
            tags: tags.into_iter().map(|(name, track_ids)| TagEntry { name, track_ids }).collect(),
        })
        .collect();
    Ok(SourceRead { library, tags, files, left_out })
}

/// The track `id` a source answered (`a`), its audio file checked at `real`, and how its files are
/// written; what of it is left out goes in `left_out`.
fn made(
    id: u32,
    a: Answered,
    real: &Path,
    size: u64,
    mtime: i64,
    format: probe::Format,
    left_out: &mut LeftOut,
) -> (Track, Checked) {
    let t = a.track;
    let shown = t.path.display().to_string();
    let beats = match t.beats.as_slice() {
        [] => None,
        beats => anlz::checked_grid(beats).map_err(|e| left_out.add("beat grid(s)", format!("{shown}: {e}"))).ok(),
    };
    let waveform = a.bands.and_then(|b| b.map_err(|why| left_out.add("waveform(s)", format!("{shown}: {why}"))).ok());
    let cues = cues(&t.cues, &shown, left_out);
    let key = t.key.as_deref().filter(|k| !k.trim().is_empty());
    let key = key.and_then(|k| {
        let note = Camelot::parse(k).map(Camelot::note);
        note.ok_or_else(|| left_out.add("key(s)", format!("{shown}: {k:?} isn't a key"))).ok()
    });
    let bpm = t.bpm.filter(|b| b.is_finite() && *b > 0.0);
    let bpm = bpm.or_else(|| NewAnalysis { beats: beats.clone(), ..NewAnalysis::default() }.tempo());
    let secs = format.duration_secs.unwrap_or(0.0);
    let title = match t.title.trim() {
        "" => real.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default(),
        title => title.to_string(),
    };
    let track = Track {
        id,
        title,
        artist: t.artist,
        album: t.album,
        album_artist: t.album_artist,
        genre: t.genre,
        label: t.label,
        key: key.unwrap_or_default(),
        remixer: t.remixer,
        composer: t.composer,
        comment: t.comment,
        isrc: t.isrc,
        bpm: bpm.unwrap_or(0.0),
        duration_secs: secs.round() as u32,
        year: t.year,
        rating: t.rating.min(5),
        bitrate: if secs > 0.0 { (size as f64 * 8.0 / secs / 1000.0).round() as u32 } else { 0 },
        sample_rate: format.sample_rate,
        sample_depth: format.bit_depth,
        file_size: size,
        file_path: real.to_string_lossy().into_owned(),
        ..Track::default()
    };
    (track, Checked { size, mtime, cues, beats, waveform })
}

/// The cues a source gave a track (`shown`) as its analysis files hold them: a hot cue's slot
/// A-H, each slot once, a loop ending after it starts, colours as cue edits take them.
fn cues(given: &[SourceCue], shown: &str, left_out: &mut LeftOut) -> Vec<CuePoint> {
    let mut slots = FxHashSet::default();
    let mut out = Vec::new();
    for c in given {
        let at = format!("{shown} at {} ms", c.start_ms);
        let why = match c.hot_cue {
            Some(slot) if slot > 7 => Some("its hot cue isn't A-H"),
            Some(slot) if !slots.insert(slot) => Some("another hot cue has its slot"),
            _ if c.end_ms.is_some_and(|end| end <= c.start_ms) => Some("its loop doesn't end after it starts"),
            _ => None,
        };
        if let Some(why) = why {
            left_out.add("cue(s)", format!("{at}: {why}"));
            continue;
        }
        let rgb = if c.hot_cue.is_some() { DEFAULT_HOT_CUE_RGB } else { [0; 3] };
        let mut p = CuePoint {
            hot_cue: c.hot_cue,
            start_ms: c.start_ms,
            end_ms: c.end_ms,
            comment: c.name.clone(),
            color_rgb: rgb,
            ..CuePoint::default()
        };
        if let Some(Err(e)) = c.color.as_deref().map(|spec| cue_edit::set_color(&mut p, spec)) {
            left_out.add("cue colour(s)", format!("{at}: {e}"));
        }
        out.push(p);
    }
    out
}

/// The playlist `path` names (`Sets/Friday`) in `library`, made with the folders above it that
/// aren't there: its id. A playlist is always a new one; folders are shared.
fn folders(library: &mut Library, path: &str) -> u32 {
    let mut parent = None;
    let parts: Vec<&str> = path.split('/').filter(|p| !p.trim().is_empty()).collect();
    let (name, folders) = parts.split_last().map_or((path, &[][..]), |(n, f)| (*n, f));
    for folder in folders {
        let there = library.playlists.iter().find(|p| p.is_folder && p.parent_id == parent && p.name == *folder);
        parent = Some(match there {
            Some(p) => p.id,
            None => add(library, parent, folder, true),
        });
    }
    add(library, parent, name, false)
}

/// A new playlist (or folder) `name` in `parent`, last there: its id.
fn add(library: &mut Library, parent: Option<u32>, name: &str, is_folder: bool) -> u32 {
    let id = library.playlists.len() as u32 + 1;
    let sort_order = library.playlists.iter().filter(|p| p.parent_id == parent).count() as u32;
    let p = Playlist { id, parent_id: parent, name: name.into(), is_folder, sort_order, track_ids: Vec::new() };
    library.playlists.push(p);
    id
}

/// What analysing a source's tracks as a drive is built from did: the plan's lines saying so, and
/// its warnings.
struct Analysed {
    summary: Vec<String>,
    warnings: Vec<String>,
}

/// What of a track's analysis a source didn't give.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Missing {
    Grid,
    Waveform,
    Key,
    Bpm,
}

impl Missing {
    const ALL: [Missing; 4] = [Missing::Grid, Missing::Waveform, Missing::Key, Missing::Bpm];

    fn role(self) -> RoleOrPart {
        match self {
            Missing::Grid => RoleOrPart::Part(AnalysisPart::Grid),
            Missing::Waveform => RoleOrPart::Part(AnalysisPart::Waveform),
            Missing::Key => RoleOrPart::Role(Role::Key),
            Missing::Bpm => RoleOrPart::Role(Role::Bpm),
        }
    }

    /// Whether `track` (its audio file as `checked`) lacks it.
    fn of(self, track: &Track, checked: &Checked) -> bool {
        match self {
            Missing::Grid => checked.beats.is_none(),
            Missing::Waveform => checked.waveform.is_none(),
            Missing::Key => track.key.is_empty(),
            Missing::Bpm => track.bpm <= 0.0,
        }
    }
}

/// Whether a source's tracks are analysed as a drive is built from it, or only filled from what
/// the store kept.
#[derive(Clone, Copy)]
enum Analysing<'v> {
    /// Nothing run or written: the plan says what's left to analyse.
    Preview(Option<&'v Vault>),
    /// The analyzers run, keeping what they work out in the store.
    Run(&'v Vault),
}

impl<'v> Analysing<'v> {
    fn vault(self) -> Option<&'v Vault> {
        match self {
            Analysing::Preview(vault) => vault,
            Analysing::Run(vault) => Some(vault),
        }
    }
}

impl Plugins {
    /// Gives `read`'s tracks the beat grids, waveforms, keys and BPMs they lack from the analyzers
    /// chosen for each (`plugin roles`), as the store keeps what they worked out by file. Running
    /// (`analysing`), each analyzer runs once first, on the audio files of the tracks lacking
    /// something it's chosen for that it hasn't analysed as they are now; otherwise the plan says
    /// how many those are. What a source gave is never replaced. A track an analyzer failed on is
    /// built as it is, with a warning.
    fn analyse_missing(&self, read: &mut SourceRead, analysing: Analysing<'_>, ctx: &Ctx<'_>) -> Result<Analysed> {
        let vault = analysing.vault();
        let chosen: Vec<(Missing, RoleField)> =
            Missing::ALL.into_iter().filter_map(|m| Some((m, roles::chosen(vault, m.role())?))).collect();
        let mut analysers: Vec<&Analyzer> = Vec::new();
        for (_, f) in &chosen {
            if !analysers.contains(&&f.analyzer) {
                analysers.push(&f.analyzer);
            }
        }
        let mut out = Analysed { summary: Vec::new(), warnings: Vec::new() };
        let lacking = |t: &Track| read.files.get(&t.id).is_some_and(|c| Missing::ALL.iter().any(|m| m.of(t, c)));
        if analysers.is_empty() {
            if read.library.tracks.iter().any(lacking) {
                out.warnings.push("no analyzer is chosen for beat grids, waveforms, keys or BPMs (see `locallibrary plugin roles`): nothing analyzed".into());
            }
            return Ok(out);
        }
        for a in analysers {
            let parts: Vec<Missing> = chosen.iter().filter(|(_, f)| &f.analyzer == a).map(|(m, _)| *m).collect();
            let files: Vec<PathBuf> = read
                .library
                .tracks
                .iter()
                .filter(|t| read.files.get(&t.id).is_some_and(|c| parts.iter().any(|m| m.of(t, c))))
                .map(|t| PathBuf::from(&t.file_path))
                .collect();
            if files.is_empty() {
                continue;
            }
            let vault = match analysing {
                Analysing::Preview(vault) => {
                    // What it kept for a file as it is now is read, not worked out again.
                    let kept = |f: &&PathBuf| {
                        vault.is_some_and(|v| !FieldStore::in_vault(v).get(f, std::slice::from_ref(a)).is_empty())
                    };
                    let todo = files.iter().filter(|f| !kept(f)).count();
                    if todo > 0 {
                        out.summary
                            .push(format!("analyze {todo} track(s) with {}.{} once confirmed", a.plugin, a.analyzer));
                    }
                    continue;
                }
                Analysing::Run(vault) => vault,
            };
            let done = self.analyze_files(&a.plugin, &a.analyzer, &files, vault, ctx)?;
            if done.analyzed > 0 {
                out.summary.push(format!("analyzed {} track(s) with {}.{}", done.analyzed, a.plugin, a.analyzer));
            }
            if done.failed > 0 {
                out.warnings.push(format!(
                    "{}.{} couldn't analyze {} track(s); they're built without what it would have worked out",
                    a.plugin, a.analyzer, done.failed
                ));
            }
        }
        let Some(vault) = vault else { return Ok(out) };
        let (fields, overlays) = (FieldStore::in_vault(vault), OverlayStore::in_vault(vault));
        let mut given = [0usize; 4];
        for t in &mut read.library.tracks {
            // `collect` checks a file for every track it keeps.
            let checked = read.files.get_mut(&t.id).expect("every track's file is checked");
            let audio = PathBuf::from(&t.file_path);
            for (m, f) in &chosen {
                if !m.of(t, checked) {
                    continue;
                }
                let filled = match m {
                    Missing::Grid => overlays
                        .get(&audio, &f.analyzer)
                        .and_then(|o| o.beats)
                        .and_then(|b| anlz::checked_grid(&b).ok())
                        .map(|b| checked.beats = Some(b))
                        .is_some(),
                    Missing::Waveform => overlays
                        .get(&audio, &f.analyzer)
                        .and_then(|o| o.waveform)
                        .map(|w| checked.waveform = Some(w))
                        .is_some(),
                    Missing::Key => field(&fields, &audio, f)
                        .and_then(|v| match v {
                            FieldValue::String(k) => Camelot::parse(&k).map(Camelot::note),
                            _ => None,
                        })
                        .map(|k| t.key = k)
                        .is_some(),
                    Missing::Bpm => field(&fields, &audio, f)
                        .and_then(|v| match v {
                            FieldValue::Number(b) if b.is_finite() && b > 0.0 => Some(b),
                            FieldValue::Integer(b) if b > 0 => Some(b as f64),
                            _ => None,
                        })
                        .map(|b| t.bpm = b)
                        .is_some(),
                };
                given[*m as usize] += usize::from(filled);
            }
            // A grid worked out here gives the tempo when no analyzer gave one.
            if t.bpm <= 0.0 {
                let tempo = NewAnalysis { beats: checked.beats.clone(), ..NewAnalysis::default() }.tempo();
                t.bpm = tempo.unwrap_or(0.0);
            }
        }
        let names = ["beat grid(s)", "waveform(s)", "key(s)", "BPM(s)"];
        let said: Vec<String> =
            names.iter().zip(given).filter(|(_, n)| *n > 0).map(|(w, n)| format!("{n} {w}")).collect();
        if !said.is_empty() {
            out.summary.push(format!("give the tracks {} the source didn't have", said.join(", ")));
        }
        Ok(out)
    }
}

/// The field `f` its analyzer kept for the audio file `audio`.
fn field(fields: &FieldStore, audio: &Path, f: &RoleField) -> Option<FieldValue> {
    let kept = fields.get(audio, std::slice::from_ref(&f.analyzer));
    kept.get(&f.analyzer.plugin)?.get(&f.analyzer.analyzer)?.get(&f.field).cloned()
}

#[cfg(test)]
mod tests;
