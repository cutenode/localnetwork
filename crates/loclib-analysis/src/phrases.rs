//! A track's phrases and mood, worked out from its audio and a beat grid, named the way rekordbox
//! names its own (`PSSI`).
//!
//! Each beat of the grid gets a few numbers from the spectrum of the mono mix (a 4096-sample
//! window every 2048, 46 ms): the level of five bands, the chroma (how much of each of the 12
//! pitch classes), the onsets (spectral flux) and the whole band's level. The phrases run from the
//! first beat to where the music ends (the last beat within 17 dB of the track's median level:
//! rekordbox's own end there or within a bar of it for three tracks in four).
//!
//! A phrase may start on any bar where the sound changes: the novelty of the bars' numbers'
//! self-similarity (over 1 to 8 bars either side), added to that of each half bar's percussive
//! level and timbre (a checkerboard over 4 bars either side, see [`structure`]). Which of those it
//! starts at is settled for the whole track at once: a boundary scores its novelty and a phrase
//! how often rekordbox makes one that many bars long (8 by far the most, then 4 and 16), so a
//! stretch of 32 bars that doesn't change becomes four phrases of 8.
//!
//! Each phrase is named by a small linear model ([`model`]) of how loud it is (the bass, the
//! highs, the onsets) against the rest of the track and its neighbours, and where it falls in it,
//! fitted to rekordbox's own phrases (the `phrases_vs_rekordbox` example fits it again): a
//! high-mood track's intro, up, down, chorus or outro, another's intro, verse, bridge, chorus or
//! outro, its verses numbered by the first earlier verse they sound like. The mood, unless given,
//! is another such model's, of the track's tempo, the balance of its bands, how busy and how
//! dynamic it is, how tonal, how noise-like its spectrum is, how alike each bar's rhythm is to
//! the next's, how often its timbre recurs, its hi-hats, and how loud it is.

use loclib_mixid::fingerprint::forward_fft;
use loclib_model::analysis::{Beat, Mood, Phrase, PhraseKind, SongStructure};
use rustfft::num_complex::Complex;

use crate::RATE;

#[doc(hidden)]
pub mod model;
#[doc(hidden)]
pub mod structure;

use model::{HIGH_KINDS, Linear, MOOD, OTHER_KINDS};
use structure::Layout;

const WINDOW: usize = 4096;
const HOP: usize = 2048;

/// The bands' edges, in Hz: kick and sub, bass, low mids, high mids, highs.
const BAND_EDGES: [f64; 6] = [20.0, 120.0, 400.0, 2_000.0, 6_000.0, 16_000.0];
const BANDS: usize = BAND_EDGES.len() - 1;
/// A frame's, beat's or bar's numbers: the bands' levels (natural log of power), the chroma, the
/// flux and the whole band's level.
#[doc(hidden)]
pub const DIMS: usize = BANDS + 12 + 2;
const CHROMA: usize = BANDS;
const FLUX: usize = BANDS + 12;
const LEVEL: usize = BANDS + 13;

type Features = [f64; DIMS];

/// The longest phrase looked for, in bars.
const LONGEST: usize = 64;

/// How much a boundary's novelty counts against how likely its phrase's length is.
const NOVELTY_WEIGHT: f64 = 3.0;

/// How far under the track's median level (in natural log of power: 17 dB) the music has ended.
const ENDED: f64 = 4.0;

/// How near (in [`distance`]) a verse is to an earlier one to take its number.
const SAME_VERSE: f64 = 1.5;

/// How many numbers a segment's name is worked out from ([`segment_features`]).
#[doc(hidden)]
pub const SEGMENT_FEATURES: usize = 12;
/// How many numbers a track's mood is worked out from (`Track::mood_features`).
#[doc(hidden)]
pub const MOOD_FEATURES: usize = 14;

/// The onsets [`rhythm_regularity`] compares bars by: a 1024-sample window every 256 (6 ms).
const ONSET_WINDOW: usize = 1024;
const ONSET_HOP: usize = 256;
/// Where in a bar of 4 beats its onsets are taken: at each 16th note.
const STEPS: usize = 16;

/// The phrases of the track whose mono mix at [`RATE`] is `mono`, against `beats` (rekordbox's
/// grid or one of ours: phrases start on beat 1 of a bar, or the grid's first beat), in `mood`
/// or the mood worked out from the audio. `None` without two bars of music to tell apart.
pub fn phrases(mono: &[f32], beats: &[Beat], mood: Option<Mood>) -> Option<SongStructure> {
    let track = Track::of(mono, beats)?;
    let mood = mood.unwrap_or_else(|| MOOD.classify(&track.mood_features(beats)));
    Some(track.structure(mood, &structure::Config::default()))
}

/// What [`phrases`] works out from a track before it picks where its phrases start, for the
/// experiments in the `phrase_experiments` example.
#[doc(hidden)]
pub struct Analysis {
    /// Its bars and half bars.
    pub layout: Layout,
    /// What its mood is picked from.
    pub mood: [f64; MOOD_FEATURES],
    /// Each beat's numbers (before standardizing).
    pub beats: Vec<[f64; DIMS]>,
}

/// What [`phrases`] works out from `mono` on `beats` before it picks where phrases start.
#[doc(hidden)]
pub fn analyse(mono: &[f32], beats: &[Beat]) -> Option<Analysis> {
    let track = Track::of(mono, beats)?;
    let mood = track.mood_features(beats);
    Some(Analysis { mood, beats: track.beats, layout: track.layout })
}

/// What a track's phrases are worked out from.
struct Track {
    /// Each beat's numbers.
    beats: Vec<Features>,
    /// Its bars and half bars.
    layout: Layout,
    /// Each bar's numbers, before standardizing.
    bars: Vec<Features>,
    /// The frames' mean spectral flatness (the natural log of the spectrum's geometric mean over
    /// its arithmetic mean): near 0 for noise, far below for a few tones.
    flatness: f64,
    /// How alike each bar's onsets are to the next's ([`rhythm_regularity`]).
    rhythm: f64,
    /// How loud the music is ([`level_db`]).
    level: f64,
}

impl Track {
    fn of(mono: &[f32], beats: &[Beat]) -> Option<Track> {
        let frames = frame_features(mono);
        if frames.rows.is_empty() || beats.len() >= usize::from(u16::MAX) {
            return None;
        }
        let all: Vec<usize> = (0..beats.len()).collect();
        let per_beat = span_features(&frames.rows, beats, &all);
        let end = music_end(&per_beat);
        let starts: Vec<usize> = bar_starts(beats).into_iter().filter(|s| *s < end).collect();
        if starts.len() < 2 {
            return None;
        }
        let bars: Vec<Features> = starts
            .iter()
            .enumerate()
            .map(|(i, s)| mean(&per_beat[*s..starts.get(i + 1).copied().unwrap_or(end)]))
            .collect();
        let onsets = onsets(mono);
        let full: Vec<f64> = onsets.iter().map(|o| o[0]).collect();
        let rhythm = rhythm_regularity(&full, beats, &starts);
        let half_starts = structure::half_starts(&starts, end);
        let signals = structure::Signals {
            frames: &frames.rows,
            spectrum: &frames.spectrum,
            bands: frames.bands,
            onsets: &onsets,
        };
        let halves = structure::halves(&signals, beats, &half_starts, end);
        let layout = Layout {
            bars: standardised(&bars),
            starts,
            end,
            half_starts,
            halves,
            beat_novelty: structure::beat_novelty(&per_beat),
        };
        let to = beats.get(end).map_or(mono.len(), |b| (f64::from(b.time_ms) / 1000.0 * f64::from(RATE)) as usize);
        let level = level_db(&mono[..to.min(mono.len())]);
        Some(Track { beats: per_beat, layout, bars, flatness: frames.flatness, rhythm, level })
    }

    /// Its phrases in `mood`, starting where `config` says.
    fn structure(&self, mood: Mood, config: &structure::Config) -> SongStructure {
        let bounds = structure::boundaries(&self.layout, config);
        let kinds = label(mood, &self.layout.bars, &bounds.bars);
        let beat = |b: usize| u16::try_from(b + 1).unwrap_or(u16::MAX);
        let phrases = bounds
            .beats
            .windows(2)
            .zip(kinds)
            .map(|(w, kind)| Phrase { kind, start_beat: beat(w[0]), end_beat: beat(w[1]), fill_beat: None })
            .collect();
        SongStructure { mood, phrases }
    }

    /// What [`MOOD`] is worked out from: the tempo, each band's level against the whole band's, the
    /// onsets, how far apart the loud and quiet bars are (the 90th and 10th percentiles), the
    /// chroma's entropy, the spectral flatness, how alike the bars' rhythms are, how often the
    /// half bars' timbre recurs 8 or more bars away, and the hi-hat onsets a beat. Held out by
    /// artist, flatness and rhythm took agreement with rekordbox's moods from 65% to 68%, and the
    /// mean of each mood's agreement from 51% to 54%; the timbre's recurrence and the hi-hats
    /// took the mean of each mood's from 54% to 57% (see the `phrase_experiments` example). Last,
    /// how loud the music is: every other number is against the track's own level, and
    /// rekordbox's high-mood tracks are the loudest (median RMS -9.4 dB, mid -11.7, low -14.3).
    fn mood_features(&self, beats: &[Beat]) -> [f64; MOOD_FEATURES] {
        let end = self.layout.end;
        let music = if end > 8 { &self.beats[..end] } else { &self.beats[..] };
        let n = music.len().max(1) as f64;
        let mut f = [0f64; MOOD_FEATURES];
        f[0] = beats.first().map_or(120.0, |b| b.bpm) / 100.0;
        for b in music {
            for k in 0..BANDS {
                f[1 + k] += (b[k] - b[LEVEL]) / n;
            }
        }
        f[6] = (music.iter().map(|b| b[FLUX]).sum::<f64>() / n + 1.0).ln();
        let levels: Vec<f64> = self.bars.iter().map(|b| b[LEVEL]).collect();
        f[7] = percentile(&levels, 90.0) - percentile(&levels, 10.0);
        let chroma = mean(music);
        f[8] = -chroma[CHROMA..CHROMA + 12].iter().map(|p| p * (p + 1e-12).ln()).sum::<f64>();
        f[9] = self.flatness;
        f[10] = self.rhythm;
        let halves = &self.layout.halves;
        f[11] = structure::recurrence(halves, structure::HALF_TIMBRE..structure::HALF_TIMBRE + structure::TIMBRE_DIMS);
        f[12] = halves.iter().map(|h| h[structure::HAT]).sum::<f64>() / halves.len().max(1) as f64;
        f[13] = self.level;
        f
    }
}

/// What the models in [`model`] are fitted to.
#[doc(hidden)]
pub struct TrainingRows {
    /// The index of each phrase that starts a segment of whole bars before the music ends, and
    /// that segment's numbers.
    pub segments: Vec<(usize, [f64; SEGMENT_FEATURES])>,
    /// The track's numbers for its mood.
    pub mood: [f64; MOOD_FEATURES],
}

/// What the models in [`model`] are fitted to, for the `phrases_vs_rekordbox` example, from the
/// phrases starting at `phrase_starts` (indices into `beats`).
#[doc(hidden)]
pub fn training_rows(mono: &[f32], beats: &[Beat], phrase_starts: &[usize]) -> Option<TrainingRows> {
    let track = Track::of(mono, beats)?;
    let n = track.layout.starts.len();
    let (mut bounds, mut which) = (Vec::new(), Vec::new());
    // The first phrase starts the first bar, wherever it starts.
    for (i, s) in phrase_starts.iter().enumerate() {
        let bar = if i == 0 { 0 } else { track.layout.starts.partition_point(|b| b < s) };
        if bar < n && bounds.last().is_none_or(|l| bar > *l) {
            bounds.push(bar);
            which.push(i);
        }
    }
    if bounds.is_empty() {
        return None;
    }
    bounds.push(n);
    let rows = segment_features(&track.layout.bars, &bounds);
    Some(TrainingRows { segments: which.into_iter().zip(rows).collect(), mood: track.mood_features(beats) })
}

/// The kind of each phrase between `bounds` (bar numbers, as [`segment`] gives them) of a track
/// in `mood` whose standardized bars are `z`.
pub(crate) fn label(mood: Mood, z: &[Features], bounds: &[usize]) -> Vec<PhraseKind> {
    let rows = segment_features(z, bounds);
    if mood == Mood::High {
        return rows.iter().map(|r| HIGH_KINDS.classify(r)).collect();
    }
    let kinds: Vec<PhraseKind> = rows.iter().map(|r| OTHER_KINDS.classify(r)).collect();
    let sounds: Vec<Features> = bounds.windows(2).map(|w| mean(&z[w[0]..w[1]])).collect();
    number_verses(&kinds, &sounds, if mood == Mood::Low { 2 } else { 6 })
}

/// `kinds` with each verse numbered by the first earlier verse it sounds like (`sounds`, each
/// phrase's standardized numbers, within [`SAME_VERSE`]), else the next number, up to `most`.
fn number_verses(kinds: &[PhraseKind], sounds: &[Features], most: u8) -> Vec<PhraseKind> {
    let mut verses: Vec<&Features> = Vec::new();
    kinds
        .iter()
        .zip(sounds)
        .map(|(kind, sound)| match kind {
            PhraseKind::Verse(_) => {
                let n = verses.iter().position(|v| distance(v, sound) < SAME_VERSE).unwrap_or_else(|| {
                    verses.push(sound);
                    verses.len() - 1
                });
                PhraseKind::Verse(u8::try_from(n).unwrap_or(u8::MAX).min(most - 1) + 1)
            }
            kind => *kind,
        })
        .collect()
}

/// Where each bar starts, as indices into `beats`: the first beat, then every beat 1 after it.
pub(crate) fn bar_starts(beats: &[Beat]) -> Vec<usize> {
    if beats.is_empty() {
        return Vec::new();
    }
    std::iter::once(0).chain((1..beats.len()).filter(|i| beats[*i].beat_number == 1)).collect()
}

/// The beat the music ends at: the one after the last within [`ENDED`] of the beats' median
/// level and louder than silence. 0 when every beat is silent.
fn music_end(beats: &[Features]) -> usize {
    // A frame of nothing but zeros has this level (see `frame_features`).
    let silent = 1e-6f64.ln();
    let levels: Vec<f64> = beats.iter().map(|b| b[LEVEL]).collect();
    let floor = (percentile(&levels, 50.0) - ENDED).max(silent);
    levels.iter().rposition(|l| *l > floor).map_or(0, |i| i + 1)
}

/// The `p`th percentile of `values`, between the nearest two (as numpy's default does); 0 of none.
pub(crate) fn percentile(values: &[f64], p: f64) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let mut v = values.to_vec();
    v.sort_by(f64::total_cmp);
    let at = p / 100.0 * (v.len() - 1) as f64;
    let (lo, hi) = (at.floor() as usize, at.ceil() as usize);
    v[lo] + (v[hi] - v[lo]) * (at - lo as f64)
}

fn mean(rows: &[Features]) -> Features {
    let mut sum = [0f64; DIMS];
    for r in rows {
        for (s, v) in sum.iter_mut().zip(r) {
            *s += v;
        }
    }
    sum.map(|s| s / rows.len().max(1) as f64)
}

/// Which of the sixth-octave bands from 30 Hz to 16 kHz each bin of a [`WINDOW`] holds, numbered
/// from 0 without gaps (a band narrower than a bin shares it), and how many there are.
fn log_bands() -> (Vec<Option<usize>>, usize) {
    let hz = |k: usize| k as f64 * f64::from(RATE) / WINDOW as f64;
    let raw: Vec<Option<i64>> = (0..WINDOW / 2)
        .map(|k| (30.0..16_000.0).contains(&hz(k)).then(|| (6.0 * (hz(k) / 30.0).log2()).floor() as i64))
        .collect();
    let (mut out, mut count, mut last) = (Vec::with_capacity(raw.len()), 0, None);
    for r in raw {
        if r.is_some() && r != last {
            count += 1;
            last = r;
        }
        out.push(r.map(|_| count - 1));
    }
    (out, count)
}

/// What [`frame_features`] finds: each frame's numbers, their mean spectral flatness, and each
/// frame's power in each of [`log_bands`]' bands (`bands` a frame).
struct Frames {
    rows: Vec<Features>,
    flatness: f64,
    spectrum: Vec<f32>,
    bands: usize,
}

/// Each frame's numbers, a frame every [`HOP`] samples, their mean spectral flatness and their
/// spectrum in sixth octaves.
fn frame_features(mono: &[f32]) -> Frames {
    let (log_band, bands) = log_bands();
    if mono.len() < WINDOW {
        return Frames { rows: Vec::new(), flatness: 0.0, spectrum: Vec::new(), bands };
    }
    let fft = forward_fft(WINDOW);
    let hann: Vec<f32> =
        (0..WINDOW).map(|i| 0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / WINDOW as f32).cos()).collect();
    let hz = |k: usize| k as f64 * f64::from(RATE) / WINDOW as f64;
    let bins = WINDOW / 2;
    // Each bin's band and pitch class, if it has them.
    let band: Vec<Option<usize>> =
        (0..bins).map(|k| BAND_EDGES.windows(2).position(|e| (e[0]..e[1]).contains(&hz(k)))).collect();
    let pitch: Vec<Option<usize>> = (0..bins)
        .map(|k| {
            let f = hz(k);
            (55.0..4_000.0)
                .contains(&f)
                .then(|| ((12.0 * (f / 440.0).log2()).round() as i64 + 69).rem_euclid(12) as usize)
        })
        .collect();
    let mut buf = vec![Complex::new(0f32, 0f32); WINDOW];
    let mut last = vec![0f32; bins];
    let frames = (mono.len() - WINDOW) / HOP + 1;
    let mut out = Vec::with_capacity(frames);
    let mut spectrum = vec![0f32; frames * bands];
    let mut flatness = 0f64;
    for i in 0..frames {
        for (b, (x, w)) in buf.iter_mut().zip(mono[i * HOP..i * HOP + WINDOW].iter().zip(&hann)) {
            *b = Complex::new(x * w, 0.0);
        }
        fft.process(&mut buf);
        let mut f = [0f64; DIMS];
        // The log of the powers' product, taken every 16 (well within an f64's range) to save
        // working out a log for every bin.
        let (mut total, mut logs, mut product) = (0f64, 0f64, 1f64);
        for k in 1..bins {
            let power = f64::from(buf[k].norm_sqr());
            product *= power + 1e-12;
            if k % 16 == 0 {
                logs += product.ln();
                product = 1.0;
            }
            if let Some(b) = band[k] {
                f[b] += power;
            }
            if let Some(p) = pitch[k] {
                f[CHROMA + p] += power;
            }
            if let Some(g) = log_band[k] {
                spectrum[i * bands + g] += power as f32;
            }
            total += power;
            let m = (1.0 + 100.0 * buf[k].norm()).ln();
            f[FLUX] += f64::from((m - last[k]).max(0.0));
            last[k] = m;
        }
        for v in &mut f[..BANDS] {
            *v = (1e-6 + *v).ln();
        }
        let chroma_sum: f64 = f[CHROMA..CHROMA + 12].iter().sum::<f64>().max(1e-12);
        for v in &mut f[CHROMA..CHROMA + 12] {
            *v /= chroma_sum;
        }
        f[LEVEL] = (1e-6 + total).ln();
        let n = (bins - 1) as f64;
        flatness += (logs + product.ln()) / n - ((total + 1e-9) / n).ln();
        out.push(f);
    }
    Frames { rows: out, flatness: flatness / frames as f64, spectrum, bands }
}

/// Where in a [`ONSET_WINDOW`]'s bins the kick (up to 150 Hz), snare (150 Hz to 4 kHz) and
/// hi-hat (6 to 16 kHz) bands are.
const ONSET_BANDS: [std::ops::Range<usize>; 3] = [1..4, 4..93, 140..372];

/// The onsets of `mono`: the spectral flux (of the log magnitudes) of a frame every
/// [`ONSET_HOP`] samples, over every bin and over each of [`ONSET_BANDS`].
fn onsets(mono: &[f32]) -> Vec<[f64; 4]> {
    if mono.len() < ONSET_WINDOW {
        return Vec::new();
    }
    let fft = forward_fft(ONSET_WINDOW);
    let hann: Vec<f32> =
        (0..ONSET_WINDOW).map(|i| 0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / ONSET_WINDOW as f32).cos()).collect();
    let mut buf = vec![Complex::new(0f32, 0f32); ONSET_WINDOW];
    let mut last = vec![0f32; ONSET_WINDOW / 2];
    let frames = (mono.len() - ONSET_WINDOW) / ONSET_HOP + 1;
    (0..frames)
        .map(|i| {
            let at = &mono[i * ONSET_HOP..i * ONSET_HOP + ONSET_WINDOW];
            for (b, (x, w)) in buf.iter_mut().zip(at.iter().zip(&hann)) {
                *b = Complex::new(x * w, 0.0);
            }
            fft.process(&mut buf);
            let mut flux = [0f64; 4];
            for (k, (c, l)) in buf.iter().zip(&mut last).enumerate().skip(1) {
                let m = (1.0 + 100.0 * c.norm()).ln();
                let rise = f64::from((m - *l).max(0.0));
                flux[0] += rise;
                for (f, band) in flux[1..].iter_mut().zip(&ONSET_BANDS) {
                    if band.contains(&k) {
                        *f += rise;
                    }
                }
                *l = m;
            }
            flux
        })
        .collect()
}

/// The RMS level of `mono`, in dB of full scale (-120 for silence).
pub(crate) fn level_db(mono: &[f32]) -> f64 {
    let power = mono.iter().map(|x| f64::from(*x).powi(2)).sum::<f64>() / mono.len().max(1) as f64;
    10.0 * (power + 1e-12).log10()
}

/// How alike the rhythm of each bar of 4 beats (from `starts`, indices into `beats`) is to the
/// next's: the mean cosine similarity of their `onsets` at each 16th note (the most within a
/// frame of it), each less its mean. A loop of drums comes near 1; a breakbeat chopped up, or no
/// drums at all, near 0. 0 without two such bars.
pub(crate) fn rhythm_regularity(onsets: &[f64], beats: &[Beat], starts: &[usize]) -> f64 {
    let secs = |i: usize| f64::from(beats[i].time_ms) / 1000.0;
    let at = |t: f64| {
        let c = ((t * f64::from(RATE) - (ONSET_WINDOW / 2) as f64) / ONSET_HOP as f64).round().max(0.0) as usize;
        onsets
            .get(c.saturating_sub(1)..(c + 2).min(onsets.len()))
            .map_or(0.0, |w| w.iter().copied().fold(0.0, f64::max))
    };
    let patterns: Vec<[f64; STEPS]> = starts
        .windows(2)
        .filter(|w| w[1] - w[0] == 4)
        .map(|w| {
            let (from, step) = (secs(w[0]), (secs(w[1]) - secs(w[0])) / STEPS as f64);
            let mut p: [f64; STEPS] = std::array::from_fn(|s| at(from + s as f64 * step));
            let mean = p.iter().sum::<f64>() / STEPS as f64;
            p.iter_mut().for_each(|v| *v -= mean);
            p
        })
        .collect();
    let alike: Vec<f64> = patterns
        .windows(2)
        .map(|w| {
            let dot: f64 = w[0].iter().zip(&w[1]).map(|(a, b)| a * b).sum();
            let norm = |p: &[f64; STEPS]| p.iter().map(|v| v * v).sum::<f64>().sqrt();
            dot / (norm(&w[0]) * norm(&w[1])).max(1e-12)
        })
        .collect();
    alike.iter().sum::<f64>() / alike.len().max(1) as f64
}

/// The mean of the frames centered in each span of beats from each of `starts` (indices into
/// `beats`) to the next, the last a beat long; a span with none (shorter than a frame) has the one
/// before's.
fn span_features(frames: &[Features], beats: &[Beat], starts: &[usize]) -> Vec<Features> {
    let secs = |i: usize| f64::from(beats[i].time_ms) / 1000.0;
    let period = if beats.len() > 1 { secs(beats.len() - 1) - secs(beats.len() - 2) } else { 0.5 };
    let frame_secs = |i: usize| (i * HOP + WINDOW / 2) as f64 / f64::from(RATE);
    let mut out: Vec<Features> = Vec::with_capacity(starts.len());
    for (n, s) in starts.iter().enumerate() {
        let from = secs(*s);
        let to = starts.get(n + 1).map_or(secs(beats.len() - 1) + period, |e| secs(*e));
        let first = ((from * f64::from(RATE) - (WINDOW / 2) as f64) / HOP as f64).ceil().max(0.0) as usize;
        let within: Vec<Features> = (first..frames.len())
            .take_while(|i| frame_secs(*i) < to)
            .filter(|i| frame_secs(*i) >= from)
            .map(|i| frames[i])
            .collect();
        if within.is_empty() {
            out.push(out.last().copied().unwrap_or([0.0; DIMS]));
        } else {
            out.push(mean(&within));
        }
    }
    out
}

/// Each number less its mean over the rows, over their spread.
fn standardised(rows: &[Features]) -> Vec<Features> {
    let n = rows.len().max(1) as f64;
    let mut out = rows.to_vec();
    for d in 0..DIMS {
        let mean = rows.iter().map(|b| b[d]).sum::<f64>() / n;
        let sd = (rows.iter().map(|b| (b[d] - mean).powi(2)).sum::<f64>() / n).sqrt().max(1e-9);
        for b in &mut out {
            b[d] = (b[d] - mean) / sd;
        }
    }
    out
}

/// How far apart two bars' standardized numbers are, the chroma together counting half as much as
/// each other number.
fn distance(a: &Features, b: &Features) -> f64 {
    let mut sum = 0.0;
    for d in 0..DIMS {
        let w = if (CHROMA..CHROMA + 12).contains(&d) { 0.5 / 12.0 } else { 1.0 / (DIMS - 12) as f64 };
        sum += w * (a[d] - b[d]).powi(2);
    }
    sum.sqrt()
}

/// How much the bars change where each starts: the checkerboard novelty of their self-similarity,
/// summed over 1, 2, 4 and 8 bars either side, each scale over its largest. Bar 0 has none.
fn novelty(bars: &[Features]) -> Vec<f64> {
    let n = bars.len();
    let d: Vec<Vec<f64>> = bars.iter().map(|a| bars.iter().map(|b| distance(a, b)).collect()).collect();
    let mean = |r: std::ops::Range<usize>, c: std::ops::Range<usize>| {
        let (mut sum, mut count) = (0.0, 0usize);
        for i in r {
            for j in c.clone() {
                if i != j {
                    sum += d[i][j];
                    count += 1;
                }
            }
        }
        if count == 0 { 0.0 } else { sum / count as f64 }
    };
    let mut total = vec![0.0; n];
    for half in [1usize, 2, 4, 8] {
        let scale: Vec<f64> = (0..n)
            .map(|b| {
                if b == 0 {
                    return 0.0;
                }
                let (a, c) = (b.saturating_sub(half)..b, b..(b + half).min(n));
                (mean(a.clone(), c.clone()) - (mean(a.clone(), a) + mean(c.clone(), c)) / 2.0).max(0.0)
            })
            .collect();
        let top = scale.iter().copied().fold(0.0, f64::max);
        if top > 0.0 {
            for (t, s) in total.iter_mut().zip(scale) {
                *t += s / top;
            }
        }
    }
    total
}

/// How likely rekordbox is to make a phrase `bars` long: the log of how often it did in a library
/// of 728 tracks of electronic music, in which 8 bars was a third of all its phrases.
pub(crate) fn length_prior(bars: usize) -> f64 {
    let count = match bars {
        1 => 68.0,
        2 => 505.0,
        3 => 570.0,
        4 => 2204.0,
        5 => 569.0,
        6 => 449.0,
        7 => 397.0,
        8 => 3591.0,
        9 => 341.0,
        10 => 222.0,
        11 => 144.0,
        12 => 419.0,
        16 => 1138.0,
        24 => 104.0,
        32 => 37.0,
        13..=23 => 75.0,
        25..=40 => 15.0,
        _ => 2.0,
    };
    (count / 11_179.0f64).ln()
}

/// Where phrases start, as bar numbers from 0 and ending with the number of bars: the boundaries
/// whose novelty (times `weight`) and phrase lengths ([`length_prior`]) score the most together.
#[cfg(test)]
fn segment(novelty: &[f64], weight: f64) -> Vec<usize> {
    segment_by(novelty, weight, &length_prior)
}

/// [`segment`] with how likely each length of phrase is (natural log) from `prior`.
pub(crate) fn segment_by(novelty: &[f64], weight: f64, prior: &dyn Fn(usize) -> f64) -> Vec<usize> {
    let n = novelty.len();
    if n == 0 {
        return vec![0];
    }
    let mut best = vec![f64::NEG_INFINITY; n + 1];
    let mut from = vec![0usize; n + 1];
    best[0] = 0.0;
    for b in 1..=n {
        let at = if b < n { weight * novelty[b] } else { 0.0 };
        for a in b.saturating_sub(LONGEST)..b {
            let s = best[a] + prior(b - a) + at;
            if s > best[b] {
                (best[b], from[b]) = (s, a);
            }
        }
    }
    let mut bounds = vec![n];
    let mut b = n;
    while b > 0 {
        b = from[b];
        bounds.push(b);
    }
    bounds.reverse();
    bounds
}

/// What a segment's name is worked out from, for each segment between `bounds` (bar numbers, as
/// [`segment`] gives them) of the standardized bars `z`: how loud it is (the bass, the whole band
/// and the onsets together), its bass, its highs, its onsets, how its loudness rises, the
/// loudness of the segments either side (-2 at the ends), where its middle falls in the track,
/// whether it's the first or the last, and how much louder the loudest segment after it and
/// before it are (-2 less its own loudness, when none is).
pub(crate) fn segment_features(z: &[Features], bounds: &[usize]) -> Vec<[f64; SEGMENT_FEATURES]> {
    let loud: Vec<f64> = z.iter().map(|b| (b[0] + b[1] + b[FLUX] + b[LEVEL]) / 4.0).collect();
    let avg =
        |v: &dyn Fn(&Features) -> f64, w: &[usize]| z[w[0]..w[1]].iter().map(v).sum::<f64>() / (w[1] - w[0]) as f64;
    let segs: Vec<&[usize]> = bounds.windows(2).collect();
    let n = segs.len();
    let level: Vec<f64> = segs.iter().map(|w| loud[w[0]..w[1]].iter().sum::<f64>() / (w[1] - w[0]) as f64).collect();
    let bars = bounds.last().copied().unwrap_or(1).max(1) as f64;
    segs.iter()
        .enumerate()
        .map(|(i, w)| {
            let (a, b) = (w[0], w[1]);
            let rise = if b - a > 1 { (loud[b - 1] - loud[a]) / (b - a - 1) as f64 } else { 0.0 };
            let after = level[i + 1..].iter().copied().reduce(f64::max).unwrap_or(-2.0);
            let before = level[..i].iter().copied().reduce(f64::max).unwrap_or(-2.0);
            [
                level[i],
                avg(&|f| (f[0] + f[1]) / 2.0, w),
                avg(&|f| (f[3] + f[4]) / 2.0, w),
                avg(&|f| f[FLUX], w),
                rise,
                if i > 0 { level[i - 1] } else { -2.0 },
                if i + 1 < n { level[i + 1] } else { -2.0 },
                (a + b) as f64 / 2.0 / bars,
                f64::from(u8::from(i == 0)),
                f64::from(u8::from(i + 1 == n)),
                after - level[i],
                before - level[i],
            ]
        })
        .collect()
}

impl<const F: usize, const K: usize, T: Copy> Linear<F, K, T> {
    /// The scores of each of its classes for `x`, softmax's logits.
    pub(crate) fn logits(&self, x: &[f64; F]) -> [f64; K] {
        let mut out = self.bias;
        for (j, v) in x.iter().enumerate() {
            let s = (v - self.mean[j]) / self.sd[j];
            for (o, w) in out.iter_mut().zip(&self.weights[j]) {
                *o += w * s;
            }
        }
        out
    }

    /// Its likeliest class for `x`.
    pub(crate) fn classify(&self, x: &[f64; F]) -> T {
        let l = self.logits(x);
        let best = (0..K).max_by(|a, b| l[*a].total_cmp(&l[*b])).unwrap_or(0);
        self.classes[best]
    }
}

#[cfg(test)]
mod tests;
