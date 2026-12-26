//! A mix's report for people: the interactive HTML page (the mix's waveform with each track's
//! lane, tempo, keys, and every track's own waveform, cues and phrases, playing the mix in sync
//! when its audio can be found), what each play adds to it from the drive, and the reports kept
//! in the vault's `reports` folder.

use std::borrow::Cow;
use std::path::{Component, Path, PathBuf, Prefix};
use std::sync::{Mutex, MutexGuard, PoisonError};

use base64::prelude::*;
use chrono::{DateTime, Utc};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::json;

use super::export::{UNNAMED, may_name};
use super::{MixReport, MixSource, Play};
use crate::anlz::{self, TrackAnalysis};
use crate::artwork::{self, Artwork};
use crate::cue_edit::HotCue;
use crate::device::Device;
use crate::error::IoContext;
use crate::model::{Library, Track};
use crate::profile::ProfilePrefs;
use crate::vault::Vault;
use crate::{Error, Result, fsutil};

const TEMPLATE: &str = include_str!("report.html");

/// Most bytes a report's id takes from its title: file names are limited in bytes, and a
/// character can take four.
const SLUG_BYTES: usize = 60;

/// The name of the vault's folder of reports.
pub(crate) const REPORTS_DIR: &str = "reports";

/// The vault's folder of reports.
pub fn reports_dir(vault_root: &Path) -> PathBuf {
    vault_root.join(REPORTS_DIR)
}

/// A report's id, which names its files: the title's slug and a hash of the recording's path.
/// Two recordings with one title (a recorder's sets all take their folder's name) are kept
/// apart, and the same recording identified again replaces its own.
pub fn id(r: &MixReport) -> String {
    let hash = blake3::hash(r.mix.path.as_os_str().as_encoded_bytes()).to_hex();
    format!("{}_{}", slug(&r.mix.title), &hash[..8])
}

/// Where the vault keeps `r`'s file `ext` (`html`, `json`, `mix.json`).
pub fn report_file(vault: &Vault, r: &MixReport, ext: &str) -> PathBuf {
    reports_dir(vault.root()).join(format!("{}.{ext}", id(r)))
}

/// A file name for a title: lowercase letters and digits, words joined by `-`, in at most 60
/// bytes.
pub fn slug(s: &str) -> String {
    let mut out = String::new();
    for c in s.chars() {
        if c.is_alphanumeric() {
            out.extend(c.to_lowercase());
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    let mut bytes = 0;
    let out: String = out
        .chars()
        .take_while(|c| {
            bytes += c.len_utf8();
            bytes <= SLUG_BYTES
        })
        .collect();
    let out = out.trim_end_matches('-');
    if out.is_empty() { "mix".into() } else { out.into() }
}

/// What browsers play, by extension: its rank, most compact first.
fn browser_format(p: &Path) -> Option<usize> {
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    ["mp3", "m4a", "aac", "wav", "flac", "ogg"].iter().position(|e| *e == ext)
}

/// Audio a browser can play for the mix: the file itself, or for an Audacity project, its
/// export ([`project_audio`]).
pub fn playable_audio(mix: &Path) -> Option<PathBuf> {
    match browser_format(mix) {
        Some(_) => Some(mix.to_path_buf()),
        None => project_audio(mix),
    }
}

/// The audio an Audacity project was exported to: the file a browser plays next to it with the
/// longest name it shares (four characters at least). `None` for a recording, which is its own
/// audio.
pub fn project_audio(project: &Path) -> Option<PathBuf> {
    if !loclib_aup::is_project(project) {
        return None;
    }
    let stem = project.file_stem()?.to_string_lossy().to_lowercase();
    let shared = |p: &Path| {
        let other = p.file_stem().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
        stem.chars().zip(other.chars()).take_while(|(a, b)| a == b).count()
    };
    let mut candidates: Vec<(usize, usize, PathBuf)> = std::fs::read_dir(project.parent()?)
        .ok()?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter_map(|p| Some((shared(&p), browser_format(&p)?, p)))
        .filter(|(n, ..)| *n >= 4)
        .collect();
    // Longest shared name first, then the most compact format.
    candidates.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
    candidates.into_iter().next().map(|(.., p)| p)
}

/// The drive a mix was matched against, for what it adds to each play: cover art, the overview
/// waveform, hot cues and phrases, and the fields of a track analyzers worked out that a page
/// shows.
#[derive(Clone, Copy)]
pub struct Drive<'a> {
    pub device: &'a Device,
    pub library: &'a Library,
    /// Each play's analysis files, in play order, when they've been read already.
    pub analyses: Option<&'a [TrackAnalysis]>,
    pub fields: Option<ShownFields<'a>>,
    /// For rekordbox's collection, its cues by track id (see [`super::SourceLibrary::cues`]).
    pub cues: Option<&'a super::Cues>,
}

/// What a report's sources add to its plays: a [`Drive`] for each of [`MixReport::sources`], or
/// `None` for one that isn't at hand.
pub type Drives<'a> = [Option<Drive<'a>>];

/// The drive play `p`'s track was found on, when it's at hand.
pub fn drive_of<'a>(drives: &Drives<'a>, p: &Play) -> Option<Drive<'a>> {
    drives.get(p.source).copied().flatten()
}

/// A track's fields on a drive that analyzers worked out and say how they're shown (the app
/// knows its plugins; the library doesn't), as a page shows them.
pub type ShownFields<'a> = &'a dyn Fn(&Device, &Track) -> Vec<ShownField>;

/// An analyzer's field, as a page shows it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ShownField {
    /// `<plugin>.<field>` (`sound.lufs`).
    pub label: String,
    /// As its analyzer says it's shown (`-8.2 LUFS`).
    pub value: String,
}

impl<'a> Drive<'a> {
    pub fn new(device: &'a Device, library: &'a Library) -> Drive<'a> {
        Drive { device, library, analyses: None, fields: None, cues: None }
    }

    /// The drive's track `play` is of, by its file: a kept report's track ids may name other
    /// tracks by now, or on another drive with the same name.
    pub(crate) fn track(&self, play: &Play) -> Option<&'a Track> {
        self.library.tracks.iter().find(|t| t.file_path == play.track.file_path)
    }

    /// The analysis files of play `i`, whose track is `track`.
    pub(crate) fn analysis(&self, i: usize, track: &Track) -> Cow<'a, TrackAnalysis> {
        match self.analyses.and_then(|a| a.get(i)) {
            Some(a) => Cow::Borrowed(a),
            None => Cow::Owned(load_analysis(self.device, track, self.cues)),
        }
    }
}

/// `track`'s analysis files on `device`, with `cues` in place of theirs when given (rekordbox's
/// collection keeps its cues in `master.db`).
pub fn load_analysis(device: &Device, track: &Track, cues: Option<&super::Cues>) -> TrackAnalysis {
    let mut analysis = anlz::load(device, track);
    if let Some(cues) = cues {
        analysis.cues = cues.get(&track.id).cloned().unwrap_or_default();
    }
    analysis
}

/// What the drive adds to a play for following along: the track's overview waveform, hot cues
/// and phrases (and, in the HTML report, its cover art), so a front end needn't ask for each
/// track's analysis.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PlayExtras {
    /// The track's cover art, a JPEG `data:` URL (the HTML report only; `art.get` and `art.path`
    /// have it otherwise).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub art: Option<String>,
    /// The track's overview waveform: up to 400 columns of four bytes (height 0-255, then red,
    /// green and blue), in base64.
    pub wave: Option<String>,
    /// Its phrases, in seconds into the track.
    pub phrases: Vec<PhraseSpan>,
    /// Its hot cues, in seconds into the track.
    pub cues: Vec<CueMark>,
    /// What analyzers worked out for it that a page shows (the HTML report's), in order.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fields: Vec<ShownField>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PhraseSpan {
    pub start: f64,
    pub end: f64,
    /// `Intro`, `Up`, `Chorus`...
    pub kind: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct CueMark {
    /// Seconds into the track.
    pub t: f64,
    /// The hot cue's letter and name: `A`, `B · Drop` (the HTML report gives only the letter).
    pub label: String,
    /// `#rrggbb`.
    pub color: Option<String>,
}

/// What `drive` says about play `i`: its track's overview waveform, hot cues and phrases, and
/// the fields `drive` shows. For the HTML report (`page`), also its cover, and its cues without
/// their names (the page doesn't show them). Nothing when the drive no longer has the track's
/// file.
pub fn extras(drive: Drive<'_>, play: &Play, i: usize, page: bool) -> PlayExtras {
    let Some(track) = drive.track(play) else { return PlayExtras::default() };
    let art = page
        .then(|| artwork::read_from_drive(drive.device, drive.library, track.id).ok().flatten())
        .flatten()
        .map(|b| data_url("image/jpeg", &b));
    let analysis = drive.analysis(i, track);
    // Overview waveform: up to 400 columns of (height, r, g, b).
    let wave = analysis.preview.as_ref().filter(|w| !w.columns.is_empty()).map(|w| {
        let n = w.columns.len().min(400);
        let mut bytes = Vec::with_capacity(n * 4);
        for i in 0..n {
            let lo = i * w.columns.len() / n;
            let hi = ((i + 1) * w.columns.len() / n).max(lo + 1);
            let cols = &w.columns[lo..hi];
            let c = cols.iter().max_by(|a, b| a.back.height.total_cmp(&b.back.height)).expect("non-empty");
            bytes.push((c.back.height.clamp(0.0, 1.0) * 255.0) as u8);
            bytes.extend(c.back.color);
        }
        BASE64_STANDARD.encode(&bytes)
    });
    // At half tempo where rekordbox counted the phrases so.
    let scale = analysis.structure.as_ref().map_or(1, |s| s.beat_scale(analysis.beats.len()));
    let beat_secs = |beat: u16| {
        analysis.beats.get(crate::anlz::SongStructure::grid_index(beat, scale)).map(|b| b.time_ms as f64 / 1000.0)
    };
    let phrases = analysis
        .structure
        .iter()
        .flat_map(|s| &s.phrases)
        .filter_map(|ph| {
            let start = beat_secs(ph.start_beat)?;
            let end = beat_secs(ph.end_beat).unwrap_or(track.duration_secs as f64);
            Some(PhraseSpan { start, end, kind: ph.kind.name().to_string() })
        })
        .collect();
    let cues = analysis
        .cues
        .iter()
        .filter_map(|c| {
            let letter = HotCue(c.hot_cue?).letter();
            Some(CueMark {
                t: c.start_ms as f64 / 1000.0,
                label: if page || c.comment.is_empty() {
                    letter.to_string()
                } else {
                    format!("{letter} · {}", c.comment)
                },
                color: c.color.map(|[r, g, b]| format!("#{r:02x}{g:02x}{b:02x}")),
            })
        })
        .collect();
    let fields = drive.fields.map(|shown| shown(drive.device, track)).unwrap_or_default();
    PlayExtras { art, wave, phrases, cues, fields }
}

fn data_url(mime: &str, bytes: &[u8]) -> String {
    format!("data:{mime};base64,{}", BASE64_STANDARD.encode(bytes))
}

/// A path's characters a URL takes as they are; the rest are percent-encoded.
fn url_encode(s: &str) -> String {
    s.bytes()
        .map(|c| match c {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (c as char).to_string(),
            _ => format!("%{c:02X}"),
        })
        .collect()
}

/// A `file:` URL for the absolute path `target`: `file:///Users/…`, `file:///E:/…` for a
/// Windows drive letter, `file://server/share/…` for a network share.
fn file_url(target: &Path) -> String {
    let mut url = String::from("file://");
    // A path that is only its root (`/`, `C:\`) still needs the slash that names it.
    let mut ends_at_root = false;
    for c in target.components() {
        ends_at_root = matches!(c, Component::RootDir);
        match c {
            Component::Prefix(p) => match p.kind() {
                Prefix::Disk(d) | Prefix::VerbatimDisk(d) => url.push_str(&format!("/{}:", d as char)),
                Prefix::UNC(server, share) | Prefix::VerbatimUNC(server, share) => {
                    url.push_str(&url_encode(&server.to_string_lossy()));
                    url.push('/');
                    url.push_str(&url_encode(&share.to_string_lossy()));
                }
                _ => {}
            },
            Component::RootDir => {}
            c => {
                url.push('/');
                url.push_str(&url_encode(&c.as_os_str().to_string_lossy()));
            }
        }
    }
    if ends_at_root {
        url.push('/');
    }
    url
}

/// A URL for `target` relative to the page at `page` (so the folder can move as a whole), or a
/// `file:` URL when they share no folder at all (on different Windows drives).
pub fn relative_url(page: &Path, target: &Path) -> String {
    // Lexically, the way a browser resolves `..` against the page's address: resolving symlinks
    // would give the wrong link for a page opened through one (and the page's folder may not
    // exist yet, so only one side would be resolved: macOS's /var is /private/var).
    let from = fsutil::absolute(page.parent().filter(|d| !d.as_os_str().is_empty()).unwrap_or(Path::new(".")));
    let to = fsutil::absolute(target);
    let a: Vec<_> = from.components().collect();
    let b: Vec<_> = to.components().collect();
    let common = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    if common == 0 {
        return file_url(&to);
    }
    let mut parts: Vec<String> = std::iter::repeat_n("..".to_string(), a.len() - common).collect();
    parts.extend(b[common..].iter().map(|c| url_encode(&c.as_os_str().to_string_lossy())));
    parts.join("/")
}

/// The interactive report for `r`, to be written at `path`: the template with the report, its
/// cover, the mix's `audio` for its player and each play's extras from the drive it was found on
/// (`drives`, by source: a play from one not at hand has no waveform, cues, phrases or art).
///
/// A page holds only what it shows: no drive name or library counts, no comments or ratings, a
/// cover only when one was given or the recording embeds one, and the tracks `prefs` hides from the DJ's profile
/// as "ID - ID". The vault's own pages, opened on this computer, link the audio relative to the
/// page. A `shared` page (`mix --html`, written to be moved or shared) holds no file paths at
/// all: it links the audio by its file name alone, so it plays once the recording is next to it.
pub fn page(
    r: &MixReport,
    drives: &Drives<'_>,
    audio: Option<&Path>,
    path: &Path,
    prefs: &ProfilePrefs,
    shared: bool,
) -> String {
    let cover = r
        .mix
        .shared_cover()
        .and_then(|b| Artwork::from_bytes(&b).ok())
        .and_then(|a| a.jpeg(640).ok())
        .map(|j| data_url("image/jpeg", &j));
    let extras: Vec<PlayExtras> = match drives.iter().any(Option::is_some) {
        true => r
            .plays
            .iter()
            .enumerate()
            .map(|(i, p)| {
                let e = drive_of(drives, p).map(|d| extras(d, p, i, true)).unwrap_or_default();
                // A hidden track's art would name it.
                if may_name(prefs, &p.track) { e } else { PlayExtras { art: None, ..e } }
            })
            .collect(),
        false => Vec::new(),
    };
    let plays: Vec<serde_json::Value> = r
        .plays
        .iter()
        .map(|p| {
            let t = &p.track;
            let track = if may_name(prefs, t) {
                json!({ "title": t.title, "artist": t.artist, "album": t.album, "label": t.label,
                    "bpm": t.bpm, "key": t.key, "duration_secs": t.duration_secs })
            } else {
                json!({ "title": UNNAMED, "artist": UNNAMED, "bpm": t.bpm, "key": t.key,
                    "duration_secs": t.duration_secs })
            };
            let alternates: Vec<serde_json::Value> = p
                .alternates
                .iter()
                .map(|a| {
                    let artist = a.name.split_once(" - ").map_or("", |(artist, _)| artist);
                    let name =
                        if prefs.may_name(&a.name, artist) { a.name.clone() } else { format!("{UNNAMED} - {UNNAMED}") };
                    json!({ "name": name, "same_audio": a.same_audio })
                })
                .collect();
            json!({
                "track": track, "start": p.start, "end": p.end, "track_start": p.track_start,
                "track_end": p.track_end, "tempo": p.tempo, "speed_range": p.speed_range, "lines": p.lines,
                "played_bpm": p.played_bpm,
                "key_lock": p.key_lock, "semitones": p.semitones, "key": p.key, "played_key": p.played_key,
                "confidence": p.confidence, "tentative": p.is_tentative(), "presence": p.presence,
                "presence_step": p.presence_step, "jumps": p.jumps, "alternates": alternates,
            })
        })
        .collect();
    let m = &r.mix;
    let name = audio.and_then(|a| a.file_name()).map(|n| n.to_string_lossy().into_owned());
    let link = match shared {
        true => name.as_deref().map(url_encode),
        false => audio.map(|a| relative_url(path, a)),
    };
    let data = json!({
        "report": {
            "mix": { "kind": m.kind, "title": m.title, "artist": m.artist, "genre": m.genre, "date": m.date,
                "recorder": m.recorder, "duration_secs": m.duration_secs },
            "plays": plays,
            "transitions": r.transitions,
            "unidentified": r.unidentified,
            "coverage": r.coverage,
            "waveform": r.waveform,
            "tempo_range": r.tempo_range,
            "analysed_at": r.analysed_at,
        },
        "cover": cover,
        "audio": link,
        "audioName": name,
        "extras": extras,
        "version": env!("CARGO_PKG_VERSION"),
        "blendSecs": super::BLEND_SECS,
    });
    // `</script>` or `<!--` in a title would end the data block early: every `<` is escaped the
    // way JSON allows.
    let json = serde_json::to_string(&data).expect("serialisable").replace('<', "\\u003c");
    let title = r.mix.title.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    TEMPLATE.replace("{{TITLE}}", &title).replace("/*{{TOKENS}}*/", &tokens_css()).replace("/*{{DATA}}*/null", &json)
}

/// The colours the page shares with the player and the website, as CSS custom properties: the
/// waveform's bands and the playhead, and the phrases by kind, cue defaults and good, warning and
/// critical for the light page and the dark one (both ways it goes dark).
fn tokens_css() -> String {
    use crate::tokens::{PLAYHEAD, Rgb, bands, cues, cues_light, phrases, phrases_light, status};
    let prop = |name: &str, [r, g, b]: Rgb| format!("  --{name}: #{r:02x}{g:02x}{b:02x};\n");
    let props = |vars: &[(&str, Rgb)]| vars.iter().map(|&(name, rgb)| prop(name, rgb)).collect::<String>();
    let roles = ["intro", "up", "verse", "chorus", "down", "bridge", "outro", "unknown"];
    let palette = |phrases: [Rgb; 8], [hot, memory, loop_]: [Rgb; 3], [good, warning, critical]: [Rgb; 3]| {
        let phrases: String =
            roles.iter().zip(phrases).map(|(role, rgb)| prop(&format!("phrase-{role}"), rgb)).collect();
        phrases
            + &props(&[
                ("cue-hot", hot),
                ("cue-memory", memory),
                ("cue-loop", loop_),
                ("good", good),
                ("warning", warning),
                ("critical", critical),
            ])
    };
    let [low, mid, high] = bands::SCALES;
    let shared = props(&[
        ("band-low", bands::LOW),
        ("band-mid", bands::MID),
        ("band-high", bands::HIGH),
        ("playhead", PLAYHEAD),
    ]);
    let light = palette(
        {
            use phrases_light::*;
            [INTRO, UP, VERSE, CHORUS, DOWN, BRIDGE, OUTRO, UNKNOWN]
        },
        [cues_light::HOT, cues_light::MEMORY, cues_light::LOOP],
        [status::light::GOOD, status::light::WARNING, status::light::CRITICAL],
    );
    let dark = palette(
        {
            use phrases::*;
            [INTRO, UP, VERSE, CHORUS, DOWN, BRIDGE, OUTRO, UNKNOWN]
        },
        [cues::HOT, cues::MEMORY, cues::LOOP],
        [status::dark::GOOD, status::dark::WARNING, status::dark::CRITICAL],
    );
    format!(
        ":root {{\n{shared}  --band-scale-low: {low};\n  --band-scale-mid: {mid};\n  --band-scale-high: {high};\n{light}}}\n\
         @media (prefers-color-scheme: dark) {{\n  :root:where(:not([data-theme=\"light\"])) {{\n{dark}  }}\n}}\n\
         :root[data-theme=\"dark\"] {{\n{dark}}}"
    )
}

/// A report kept in the vault's `reports` folder.
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SavedReport {
    /// Names it in `mix.reports.get` and `mix.reports.html`: its files' name, the title's slug
    /// and a hash of the recording's path (see [`id`]).
    pub id: String,
    /// The mix's title (from its file name when only the HTML page is there).
    pub title: String,
    pub artist: Option<String>,
    /// The recording it was made from.
    pub mix: Option<PathBuf>,
    /// Where its tracks were looked for (empty when only the HTML page is there).
    pub sources: Vec<MixSource>,
    pub duration_secs: Option<f64>,
    /// Tracks found.
    pub tracks: Option<usize>,
    /// Fraction of the mix identified.
    pub coverage: Option<f64>,
    #[serde(default, with = "loclib_model::timestamp::OptionalTimestamp")]
    pub analysed_at: Option<DateTime<Utc>>,
    /// The report as data (`<id>.json`): `mix.reports.get` reads it.
    pub report: Option<PathBuf>,
    /// The interactive page (`<id>.html`).
    pub html: Option<PathBuf>,
    /// The portable export (`<id>.mix.json`), for Local Network.
    pub export: Option<PathBuf>,
    /// When one of its files last changed.
    #[serde(with = "loclib_model::timestamp::Timestamp")]
    pub modified: DateTime<Utc>,
}

fn json(r: &MixReport) -> Result<Vec<u8>> {
    serde_json::to_vec_pretty(r).map_err(|e| Error::invalid(e.to_string()))
}

/// Keep `r` in the vault's reports folder (`<id>.json`). Returns its id.
pub fn save(vault: &Vault, r: &MixReport) -> Result<String> {
    fsutil::write_atomic(&report_file(vault, r, "json"), &json(r)?)?;
    Ok(id(r))
}

/// Reports [`load`] finds without their being kept: their stores' roots, ids and what would be
/// written.
static UNSAVED: Mutex<Vec<(PathBuf, String, Vec<u8>)>> = Mutex::new(Vec::new());

fn unsaved_reports() -> MutexGuard<'static, Vec<(PathBuf, String, Vec<u8>)>> {
    UNSAVED.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A report [`load`] finds in its vault, without its being kept there, until this is dropped.
pub struct Unsaved {
    root: PathBuf,
    pub id: String,
}

impl Drop for Unsaved {
    fn drop(&mut self) {
        unsaved_reports().retain(|(root, id, _)| (root, id) != (&self.root, &self.id));
    }
}

/// `r` as [`load`] would read it once [`save`]d, for a dry run.
pub fn unsaved(vault: &Vault, r: &MixReport) -> Result<Unsaved> {
    let (root, id, json) = (vault.root().to_path_buf(), id(r), json(r)?);
    unsaved_reports().push((root.clone(), id.clone(), json));
    Ok(Unsaved { root, id })
}

/// The reports in the vault's reports folder, newest first.
pub fn list(vault_root: &Path) -> Result<Vec<SavedReport>> {
    let dir = reports_dir(vault_root);
    let entries = match std::fs::read_dir(&dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(Error::Io { path: dir, source: e }),
    };
    let mut ids = std::collections::BTreeSet::new();
    for e in entries {
        let name = e.at(&dir)?.file_name().to_string_lossy().into_owned();
        if let Some(id) = [".mix.json", ".json", ".html"].iter().find_map(|ext| name.strip_suffix(ext)) {
            ids.insert(id.to_string());
        }
    }
    let mut out: Vec<SavedReport> = ids.into_iter().filter_map(|id| describe(&dir, &id)).collect();
    out.sort_by(|a, b| b.modified.cmp(&a.modified).then(a.id.cmp(&b.id)));
    Ok(out)
}

/// What the vault's reports folder has for `id`, if anything.
fn describe(dir: &Path, id: &str) -> Option<SavedReport> {
    let at = |ext: &str| Some(dir.join(format!("{id}.{ext}"))).filter(|p| p.is_file());
    let (report, html, export) = (at("json"), at("html"), at("mix.json"));
    let modified = [&report, &html, &export]
        .into_iter()
        .flatten()
        .filter_map(|p| std::fs::metadata(p).and_then(|m| m.modified()).ok())
        .max()?;
    let mut saved = SavedReport {
        id: id.to_string(),
        title: id.rsplit_once('_').map_or(id, |(slug, _)| slug).replace('-', " "),
        artist: None,
        mix: None,
        sources: Vec::new(),
        duration_secs: None,
        tracks: None,
        coverage: None,
        analysed_at: None,
        report,
        html,
        export,
        modified: modified.into(),
    };
    if let Some(r) = saved.report.as_deref().and_then(|p| fsutil::read_json_opt::<MixReport>(p).ok().flatten()) {
        saved.title = r.mix.title;
        saved.artist = r.mix.artist;
        saved.mix = Some(r.mix.path);
        saved.sources = r.sources;
        saved.duration_secs = Some(r.mix.duration_secs);
        saved.tracks = Some(r.plays.len());
        saved.coverage = Some(r.coverage);
        saved.analysed_at = Some(r.analysed_at);
    }
    Some(saved)
}

/// The report kept as `id`.
pub fn load(vault_root: &Path, id: &str) -> Result<MixReport> {
    // Only what ids are made of: nothing that leads out of the folder (`..`, `/`, `C:`).
    if id.is_empty() || !id.chars().all(|c| c.is_alphanumeric() || c == '-' || c == '_') {
        return Err(Error::invalid(format!("{id:?} isn't a report's id")));
    }
    let path = reports_dir(vault_root).join(format!("{id}.json"));
    let is = |(root, unsaved, _): &&(PathBuf, String, Vec<u8>)| root == vault_root && unsaved == id;
    if let Some((_, _, json)) = unsaved_reports().iter().find(is) {
        return serde_json::from_slice(json).map_err(|e| Error::invalid(e.to_string()));
    }
    fsutil::read_json_opt(&path)?.ok_or_else(|| Error::NotFound(format!("report {id:?} in the vault")))
}

#[cfg(test)]
pub(crate) mod tests;
