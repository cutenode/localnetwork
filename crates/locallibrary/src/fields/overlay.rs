//! What analyzers work out for a track that isn't a column (feature `analysis`): a beat grid,
//! phrases, a waveform and a cover. Kept beside their fields and keyed the same way (see
//! [`super::FieldStore`]), in `<vault>/cache/overlay/<plugin>/<analyzer>/<version>/`. Only
//! drawn, where a track's drive has none, unless they're written to its analysis files
//! (`plugins.apply_analysis`); each part from the analyzer chosen for it, if one is (see
//! [`super::roles`]): drawn from another where that one hasn't worked it out, never written.

use std::path::Path;

use base64::prelude::*;
use serde::{Deserialize, Serialize};

use super::roles::PartsChosen;
use super::{Analyzer, is_name};
use crate::anlz::{Bands, Beat, DETAIL_RATE, SongStructure, TrackAnalysis};
use crate::audio_cache::{CACHE_DIR, Cache, Kind};
use crate::plugin::AnalysisPart;
use crate::vault::Vault;
use crate::{Error, Result};

/// One analyzer's structured outputs for one audio file.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Overlay {
    pub beats: Option<Vec<Beat>>,
    pub phrases: Option<SongStructure>,
    /// At [`crate::anlz::DETAIL_RATE`] columns a second.
    pub waveform: Option<Bands>,
    /// A square JPEG ([`crate::artwork::cover_jpeg`]).
    pub cover: Option<Vec<u8>>,
}

impl Overlay {
    pub fn is_empty(&self) -> bool {
        self.beats.is_none() && self.phrases.is_none() && self.waveform.is_none() && self.cover.is_none()
    }
}

/// [`Overlay`] as its files hold it: the waveform packed and the cover, each in base64.
#[derive(Serialize, Deserialize)]
struct Stored {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    beats: Option<Vec<Beat>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    phrases: Option<SongStructure>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    waveform: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    cover: Option<String>,
}

impl Kind for Overlay {
    const DIR: &'static str = "overlay";
    const EXT: &'static str = "json";
    const WHAT: &'static str = "a plugin's analysis";
    /// The files' own format; the analyzer's version is in their folder.
    const VERSION: u32 = 1;
    type Value = Overlay;

    fn encode(o: &Overlay) -> Vec<u8> {
        let waveform = o.waveform.as_ref().map(|b| BASE64_STANDARD.encode(b.pack()));
        let cover = o.cover.as_ref().map(|c| BASE64_STANDARD.encode(c));
        let stored = Stored { beats: o.beats.clone(), phrases: o.phrases.clone(), waveform, cover };
        serde_json::to_vec(&stored).expect("an overlay serialises")
    }

    fn decode(bytes: &[u8]) -> Option<Overlay> {
        let s: Stored = serde_json::from_slice(bytes).ok()?;
        let waveform = match s.waveform {
            Some(text) => Some(Bands::unpack(&BASE64_STANDARD.decode(text).ok()?)?),
            None => None,
        };
        let cover = match s.cover {
            Some(text) => Some(BASE64_STANDARD.decode(text).ok()?),
            None => None,
        };
        Some(Overlay { beats: s.beats, phrases: s.phrases, waveform, cover })
    }
}

/// What every analyzer plugin worked out besides its columns, `<vault>/cache/overlay`.
pub struct OverlayStore {
    root: std::path::PathBuf,
}

impl OverlayStore {
    pub fn in_vault(vault: &Vault) -> OverlayStore {
        OverlayStore { root: vault.root().join(CACHE_DIR).join(Overlay::DIR) }
    }

    fn of(&self, a: &Analyzer) -> Cache<Overlay> {
        Cache::new(self.root.join(&a.plugin).join(&a.analyzer).join(&a.version))
    }

    /// Keep what `a` worked out for the audio file at `audio`.
    pub fn put(&self, audio: &Path, a: &Analyzer, o: &Overlay) -> Result<()> {
        if let Some(bad) = [&a.plugin, &a.analyzer, &a.version].into_iter().find(|s| !is_name(s)) {
            return Err(Error::invalid(format!("{bad:?} isn't a plugin id, version or analyzer")));
        }
        let key = Cache::<Overlay>::key(audio).ok_or_else(|| Error::NotFound(audio.display().to_string()))?;
        self.of(a).put(&key, o)
    }

    /// What `a` worked out for the audio file at `audio` as it is now, if it has.
    pub fn get(&self, audio: &Path, a: &Analyzer) -> Option<Overlay> {
        self.of(a).get(&Cache::<Overlay>::key(audio)?)
    }

    /// What the player draws (`fallback`), and `plugins.apply_analysis` writes with no analyzer
    /// named: each part from the one `chosen` for it, else the first of `analyzers` with one for
    /// the audio file at `audio`, and that analyzer. None once it's turned off. With `fallback`, a
    /// part the chosen one hasn't worked out comes from the first other with it.
    pub fn first(&self, audio: &Path, analyzers: &[Analyzer], chosen: &PartsChosen, fallback: bool) -> Shown {
        let kept: Vec<(&Analyzer, Overlay)> = analyzers.iter().filter_map(|a| Some((a, self.get(audio, a)?))).collect();
        let mut shown = Shown::default();
        let passes: &[bool] = if fallback { &[false, true] } else { &[false] };
        for &falling_back in passes {
            for (a, o) in &kept {
                let reads = |part: AnalysisPart| match chosen.get(&part) {
                    None => true,
                    Some(c) => c.as_ref() == Some(*a) || (falling_back && c.is_some()),
                };
                let from = || Some(Analyzer::clone(a));
                if shown.overlay.beats.is_none() && o.beats.is_some() && reads(AnalysisPart::Grid) {
                    (shown.overlay.beats, shown.beats_from) = (o.beats.clone(), from());
                }
                if shown.overlay.phrases.is_none() && o.phrases.is_some() && reads(AnalysisPart::Phrases) {
                    let phrases = o.phrases.clone();
                    (shown.overlay.phrases, shown.phrases_from, shown.phrases_grid) =
                        (phrases, from(), o.beats.clone());
                }
                if shown.overlay.waveform.is_none() && o.waveform.is_some() && reads(AnalysisPart::Waveform) {
                    (shown.overlay.waveform, shown.waveform_from) = (o.waveform.clone(), from());
                }
                if shown.overlay.cover.is_none() && o.cover.is_some() && reads(AnalysisPart::Cover) {
                    (shown.overlay.cover, shown.cover_from) = (o.cover.clone(), from());
                }
            }
        }
        shown
    }
}

/// An overlay put together from several analyzers, with the one each part is from.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Shown {
    pub overlay: Overlay,
    pub beats_from: Option<Analyzer>,
    pub phrases_from: Option<Analyzer>,
    /// The grid of the analyzer the phrases are from, whose beats they count.
    pub phrases_grid: Option<Vec<Beat>>,
    pub waveform_from: Option<Analyzer>,
    pub cover_from: Option<Analyzer>,
}

/// What an analyzer put in, for the player to mark as an analyzer's: the grid, phrases and
/// waveforms [`Shown::fill`] put in, and the cover the player shows.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Filled {
    pub grid: bool,
    /// The phrases and their mood.
    pub phrases: bool,
    /// The overview's waveform.
    pub preview: bool,
    /// The zoomed view's.
    pub detail: bool,
    /// The cover: never [`Shown::fill`]'s, as the player picks what it shows.
    pub cover: bool,
}

impl Shown {
    /// Fills in what a track's analysis from its drive (`a`) lacks: its grid, its phrases (only
    /// where it has none, as where its files have no `PSSI`, and on the grid they count), its
    /// waveforms. Says which it put in.
    pub fn fill(self, a: &mut TrackAnalysis) -> Filled {
        let grid = a.beats.is_empty() && self.overlay.beats.is_some();
        if let (Some(beats), true) = (self.overlay.beats, grid) {
            a.beats = beats;
        }
        let counts = self.phrases_grid.as_deref().is_none_or(|own| crate::plugin::same_grid(own, &a.beats));
        let phrases = a.structure.is_none() && counts && self.overlay.phrases.is_some();
        if phrases {
            a.structure = self.overlay.phrases;
        }
        let Some(bands) = self.overlay.waveform else { return Filled { grid, phrases, ..Filled::default() } };
        let (preview, detail) = (a.preview.is_none(), a.detail.is_none());
        if preview {
            a.preview = Some(bands.pooled(1200).waveform(None));
        }
        if detail {
            a.detail = Some(bands.waveform(Some(DETAIL_RATE)));
        }
        Filled { grid, phrases, preview, detail, cover: false }
    }
}
