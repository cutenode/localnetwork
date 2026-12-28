#![doc = include_str!("../README.md")]
#![cfg_attr(docsrs, feature(doc_cfg))]
#![warn(missing_docs)]

pub mod benchmark;
mod error;
#[cfg(feature = "dsp")]
mod estimate;
#[cfg(feature = "dsp")]
mod grid;
#[cfg(feature = "dsp")]
mod loudness;
#[cfg(feature = "dsp")]
pub mod phrases;
pub mod tempo;
#[cfg(feature = "dsp")]
mod waveform;

// What the `dsp` feature adds: `analyze` and what it measures.
#[cfg(feature = "dsp")]
pub use {
    estimate::{Estimate, RATE},
    grid::Grid,
    loudness::Loudness,
    waveform::{COLUMNS_PER_SEC, Waveform},
};
#[cfg(feature = "dsp")]
use {
    loclib_audio::{self as audio, Damaged, Resampler},
    loclib_model::analysis::SongStructure,
    loclib_progress::Ctx,
    serde::{Deserialize, Serialize},
    std::ops::ControlFlow,
    std::path::Path,
};

pub use error::{Error, Result};

/// Changes whenever [`analyze`] would give different results for the same audio (a new
/// stratum-dsp or ebur128, different settings, a fix here), so cached analyses made with another
/// version can be thrown away.
#[cfg(feature = "dsp")]
pub const VERSION: u32 = 7;

/// What [`analyze`] measures. One decode feeds them all.
#[cfg(feature = "dsp")]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Want {
    /// Tempo and key.
    pub estimate: bool,
    /// Loudness and clipping ([`Loudness`]).
    pub loudness: bool,
    /// The 3-band waveform ([`Waveform`]).
    pub waveform: bool,
    /// A beat grid.
    pub grid: bool,
    /// Phrases and their mood, on the beat grid (worked out for them when `grid` isn't asked for).
    pub phrases: bool,
}

#[cfg(feature = "dsp")]
impl Want {
    /// Everything [`analyze`] measures.
    pub const ALL: Want = Want { estimate: true, loudness: true, waveform: true, grid: true, phrases: true };
}

/// One track's analysis, for caching by the audio's content hash and [`VERSION`].
#[cfg(feature = "dsp")]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Analysis {
    /// The [`VERSION`] it was made with.
    pub version: u32,
    /// Seconds of audio decoded.
    pub duration_secs: f64,
    /// When asked for and the analyzer found something to estimate (not silence). Its loudness is
    /// measured either way.
    pub estimate: Option<Estimate>,
    /// When asked for.
    pub loudness: Option<Loudness>,
    /// When asked for.
    pub waveform: Option<Waveform>,
    /// When asked for and the audio has one (not silence, nor under 5 seconds).
    pub grid: Option<Grid>,
    /// When asked for, on the grid (asked for or not), and the grid has two bars of music to tell
    /// apart ([`phrases::phrases`], with the mood worked out from the audio).
    #[serde(default)]
    pub phrases: Option<SongStructure>,
}

/// Decode the track at `path` once and measure what `want` asks for.
///
/// Decoding checks `ctx` for cancellation as it goes; the tempo and key analysis that follows
/// runs to the end once started (a few seconds a track). Reporting progress is left to the
/// caller, which knows how many tracks it has, as with loclib-mixid's `fingerprint_file`.
#[cfg(feature = "dsp")]
pub fn analyze(path: &Path, want: Want, ctx: &Ctx<'_>) -> Result<Analysis> {
    let mut meter = want.loudness.then(loudness::Meter::default);
    let mut bands = want.waveform.then(waveform::Bands::new);
    let mut resampler: Option<Resampler> = None;
    let (mut frame_means, mut mono) = (Vec::new(), Vec::new());
    // The mono mix at RATE: kept whole for the estimate and the grid, and measured as it comes for
    // the waveform.
    let keep = want.estimate || want.grid || want.phrases;
    let mut take = |s: &[f32]| {
        if keep {
            mono.extend_from_slice(s);
        }
        if let Some(bands) = &mut bands {
            bands.push(s);
        }
    };
    let format =
        audio::decode_native(path, Damaged::Skip, ctx, |samples: &[f32], rate, channels| -> Result<ControlFlow<()>> {
            if let Some(meter) = &mut meter {
                meter.push(samples, rate, channels).map_err(|e| Error::analyzer(path, e))?;
            }
            if keep || want.waveform {
                frame_means.clear();
                frame_means.extend(samples.chunks_exact(channels).map(|f| f.iter().sum::<f32>() / channels as f32));
                resampler.get_or_insert_with(|| Resampler::new(rate, RATE)).push(&frame_means, &mut take);
            }
            Ok(ControlFlow::Continue(()))
        })?;
    if let Some(r) = &mut resampler {
        r.finish(&mut take);
    }
    ctx.check()?;
    // Where rekordbox's timeline starts a frame before the audio decoded (see `lame_frame_secs`),
    // its beats are that much later.
    let grid = (want.grid || want.phrases).then(|| grid::grid(&mono, audio::lame_frame_secs(path).unwrap_or(0.0)));
    let grid = grid.flatten();
    let phrases = grid.as_ref().filter(|_| want.phrases).and_then(|g| {
        let beats = g.beats(format.duration_secs);
        Some(whole_tempo(phrases::phrases(&mono, &beats, None)?, beats.len()))
    });
    Ok(Analysis {
        version: VERSION,
        duration_secs: format.duration_secs,
        estimate: want.estimate.then(|| estimate::estimate(&mono)).flatten(),
        loudness: meter.map(loudness::Meter::finish).transpose().map_err(|e| Error::analyzer(path, e))?,
        waveform: bands.map(waveform::Bands::finish),
        grid: grid.filter(|_| want.grid),
        phrases,
    })
}

/// `structure` on a grid `grid_beats` long, read at its tempo: phrases ending a little short of
/// half way through the grid (music, then as much silence) would read as counted at half tempo
/// ([`SongStructure::beat_scale`]), as rekordbox counts some, so the last runs to the grid's end.
#[cfg(feature = "dsp")]
fn whole_tempo(mut structure: SongStructure, grid_beats: usize) -> SongStructure {
    if structure.beat_scale(grid_beats) != 1 {
        let end = u16::try_from(grid_beats + 1).unwrap_or(u16::MAX);
        if let Some(last) = structure.phrases.iter_mut().max_by_key(|p| p.end_beat) {
            last.end_beat = end;
        }
    }
    structure
}

#[cfg(all(test, feature = "dsp"))]
mod tests;
