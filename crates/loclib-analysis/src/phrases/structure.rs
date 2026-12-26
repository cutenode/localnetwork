//! Where phrases start, the way Zehren, Alunno and Bientinesi find them in DJ music (ISMIR 2020,
//! arXiv 2007.08411), with rekordbox's habits as priors.
//!
//! Each half bar gets a few numbers: how many kick, snare and hi-hat onsets it has (peaks of the
//! spectral flux below 150 Hz, from 150 Hz to 4 kHz and above 6 kHz), its harmonic and
//! percussive level (a cheap split of the spectrum: what holds steady over time against what
//! holds steady across frequencies), its chroma and its timbre (the cosine transform of the log
//! spectrum in sixth-octave bands, like MFCCs). Each [`Feature`] has its own self-similarity, and
//! its novelty is how much a checkerboard kernel a few bars wide finds the half bars before
//! unlike the ones after.
//!
//! [`boundaries`] adds the features' novelty up and either picks its peaks (Zehren's way: a
//! local maximum within a few bars, above a share of the largest, on a lattice of 4 bars whose
//! phase is where the novelty is strongest, and kept only where the level changes enough), or
//! settles them for the whole track at once against how often rekordbox makes a phrase that many
//! bars long (as `phrases` did before). It can also start a phrase a beat early, on the beat 4 before
//! a bar, where that beat changes much more than the bar's first.

use loclib_model::analysis::Beat;
use serde::{Deserialize, Serialize};

use super::{Features, LONGEST, distance, length_prior};

/// A half bar's numbers: kick, snare and hi-hat onsets a beat, harmonic and percussive level
/// (natural log of power), chroma, timbre.
pub const HALF_DIMS: usize = 5 + 12 + TIMBRE_DIMS;
/// Where each of a half bar's numbers is.
pub const KICK: usize = 0;
/// See [`KICK`].
pub const SNARE: usize = 1;
/// See [`KICK`].
pub const HAT: usize = 2;
/// See [`KICK`].
pub const HARMONIC: usize = 3;
/// See [`KICK`].
pub const PERCUSSIVE: usize = 4;
/// See [`KICK`].
pub const HALF_CHROMA: usize = 5;
/// See [`KICK`].
pub const HALF_TIMBRE: usize = 17;
/// How many of the timbre's cosine coefficients are kept (from the second: the first is the
/// level).
pub const TIMBRE_DIMS: usize = 12;

/// A half bar's numbers.
pub type Half = [f64; HALF_DIMS];

/// What a novelty is worked out from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Feature {
    /// Kick onsets.
    Kick,
    /// Snare onsets.
    Snare,
    /// Hi-hat onsets.
    Hat,
    /// The harmonic level.
    Harmonic,
    /// The percussive level.
    Percussive,
    /// The chroma (by cosine distance).
    Chroma,
    /// The timbre.
    Timbre,
    /// The bars' band levels, chroma, onsets and level together, over 1, 2, 4 and 8 bars (what
    /// `phrases` used before).
    Bars,
}

impl Feature {
    /// Every feature, in the order of [`Config::features`]' bits.
    pub const ALL: [Feature; 8] = [
        Feature::Kick,
        Feature::Snare,
        Feature::Hat,
        Feature::Harmonic,
        Feature::Percussive,
        Feature::Chroma,
        Feature::Timbre,
        Feature::Bars,
    ];

    /// Its bit in [`Config::features`].
    pub fn bit(self) -> u16 {
        1 << Feature::ALL.iter().position(|f| *f == self).unwrap_or(0)
    }

    /// Its name, as the experiments print it.
    pub fn name(self) -> &'static str {
        match self {
            Feature::Kick => "kick",
            Feature::Snare => "snare",
            Feature::Hat => "hat",
            Feature::Harmonic => "harmonic",
            Feature::Percussive => "percussive",
            Feature::Chroma => "chroma",
            Feature::Timbre => "timbre",
            Feature::Bars => "bars",
        }
    }
}

/// How the novelty's boundaries are picked.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Method {
    /// For the whole track at once, against the phrases' lengths ([`Config::prior`]).
    Lengths,
    /// The novelty's peaks.
    Peaks,
}

/// How [`boundaries`] works.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Config {
    /// The features whose novelty is added up, a bit each ([`Feature::bit`]).
    pub features: u16,
    /// How many half bars either side the checkerboard kernel spans (8: 4 bars, 8 in all).
    pub half_width: usize,
    /// How the boundaries are picked.
    pub method: Method,
    /// How much a boundary's novelty counts against its phrase's length.
    pub weight: f64,
    /// How likely a phrase is to be each number of bars long (natural log), from 0 to 64 bars;
    /// 0 is never used.
    pub prior: Vec<f64>,
    /// With [`Method::Lengths`], how much starting a phrase on the lattice of 4 bars counts; with
    /// [`Method::Peaks`], whether peaks off it are dropped (above 0). 0 for no lattice.
    pub lattice: f64,
    /// With [`Method::Peaks`], how far either side a peak is the most (in half bars), and the share
    /// of the largest it must reach.
    pub peak_within: usize,
    /// See `peak_within`.
    pub peak_share: f64,
    /// How much the level changing across a boundary counts: with [`Method::Lengths`], added
    /// to its novelty times this; with [`Method::Peaks`], the share of the largest change a peak
    /// must reach. 0 for none.
    pub salience: f64,
    /// With [`Method::Peaks`], whether a peak moves to the nearest bar.
    pub snap: bool,
    /// How many times more a bar's beat 4 changes than the next bar's beat 1 for the phrase to
    /// start on it. 0 never does.
    pub pickup: f64,
}

impl Default for Config {
    /// What `phrases` uses: the novelty of the percussive level, the timbre and the bars together,
    /// settled against rekordbox's phrase lengths. Held out by artist, it took phrase starts within
    /// a bar of rekordbox's from an F of 58.2 to 61.0 on 740 tracks, and from 55.5 to 58.5 on 128
    /// picked to balance the moods, better in every fold (see the `phrase_experiments` example).
    fn default() -> Config {
        Config {
            features: Feature::Percussive.bit() | Feature::Timbre.bit() | Feature::Bars.bit(),
            weight: 1.5,
            ..Config::bars_only()
        }
    }
}

impl Config {
    /// What `phrases` used before: the bars' novelty alone, at weight 3.
    pub fn bars_only() -> Config {
        Config {
            features: Feature::Bars.bit(),
            half_width: 8,
            method: Method::Lengths,
            weight: super::NOVELTY_WEIGHT,
            prior: global_prior(),
            lattice: 0.0,
            peak_within: 8,
            peak_share: 0.1,
            salience: 0.0,
            snap: true,
            pickup: 0.0,
        }
    }
}

/// The built-in prior (how often rekordbox made each length of phrase in a library of 728
/// tracks) for each length from 0 to 64 bars.
pub fn global_prior() -> Vec<f64> {
    (0..=LONGEST).map(length_prior).collect()
}

/// A prior from how many phrases were each length (`counts[bars]`), each count given one more so
/// none is impossible.
pub fn prior_from_counts(counts: &[usize]) -> Vec<f64> {
    let count = |b: usize| counts.get(b).copied().unwrap_or(0) as f64 + 1.0;
    let total: f64 = (1..=LONGEST).map(count).sum();
    (0..=LONGEST).map(|b| (count(b) / total).ln()).collect()
}

/// What [`boundaries`] works from: a track's bars and half bars on a beat grid.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Layout {
    /// Where each bar starts, as indices into the beats, up to where the music ends.
    pub starts: Vec<usize>,
    /// The beat the music ends at.
    pub end: usize,
    /// Each bar's numbers, standardized over the bars.
    pub bars: Vec<Features>,
    /// Where each half bar starts, as indices into the beats: each bar's first beat, and its
    /// third when it has one.
    pub half_starts: Vec<usize>,
    /// Each half bar's numbers.
    pub halves: Vec<Half>,
    /// How much each beat's numbers change against the 4 beats either side (see
    /// [`beat_novelty`]).
    pub beat_novelty: Vec<f64>,
}

/// Where phrases start: bar numbers from 0 (for naming them), and the beats they start on, each
/// ending with where the music ends.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Bounds {
    /// See [`Bounds`].
    pub bars: Vec<usize>,
    /// See [`Bounds`].
    pub beats: Vec<usize>,
}

/// Where each half bar of the bars starting at `starts` (indices into the beats, the music ending
/// at `end`) starts: each bar's first beat, and its third when it has one.
pub fn half_starts(starts: &[usize], end: usize) -> Vec<usize> {
    let mut out = Vec::with_capacity(2 * starts.len());
    for (i, s) in starts.iter().enumerate() {
        out.push(*s);
        if s + 2 < starts.get(i + 1).copied().unwrap_or(end) {
            out.push(s + 2);
        }
    }
    out
}

/// Each row with every number less its mean over the rows, over their spread.
fn standardise<const D: usize>(rows: &[[f64; D]]) -> Vec<[f64; D]> {
    let n = rows.len().max(1) as f64;
    let mut out = rows.to_vec();
    for d in 0..D {
        let mean = rows.iter().map(|r| r[d]).sum::<f64>() / n;
        let sd = (rows.iter().map(|r| (r[d] - mean).powi(2)).sum::<f64>() / n).sqrt().max(1e-9);
        for r in &mut out {
            r[d] = (r[d] - mean) / sd;
        }
    }
    out
}

/// How far apart half bars `a` and `b` (standardized, but for the chroma) are in `feature`.
fn half_distance(feature: Feature, a: &Half, b: &Half) -> f64 {
    let scalar = |i: usize| (a[i] - b[i]).abs();
    match feature {
        Feature::Kick => scalar(KICK),
        Feature::Snare => scalar(SNARE),
        Feature::Hat => scalar(HAT),
        Feature::Harmonic => scalar(HARMONIC),
        Feature::Percussive => scalar(PERCUSSIVE),
        Feature::Chroma => {
            let (x, y) = (&a[HALF_CHROMA..HALF_CHROMA + 12], &b[HALF_CHROMA..HALF_CHROMA + 12]);
            let dot: f64 = x.iter().zip(y).map(|(p, q)| p * q).sum();
            let norm = |v: &[f64]| v.iter().map(|p| p * p).sum::<f64>().sqrt();
            1.0 - dot / (norm(x) * norm(y)).max(1e-12)
        }
        Feature::Timbre | Feature::Bars => {
            let range = HALF_TIMBRE..HALF_TIMBRE + TIMBRE_DIMS;
            (range.map(|i| (a[i] - b[i]).powi(2)).sum::<f64>() / TIMBRE_DIMS as f64).sqrt()
        }
    }
}

/// The checkerboard novelty of the self-similarity `d` (a distance for each pair of `n` rows) at
/// each row: how much further apart the rows within `half` before it are from those within `half`
/// after than from each other, each pair weighted by a Gaussian of how far from the row they are.
/// 0 at the first row, and never below 0.
pub fn checkerboard(d: &dyn Fn(usize, usize) -> f64, n: usize, half: usize) -> Vec<f64> {
    let half = half.max(1);
    let sigma = half as f64 / 2.0;
    let g: Vec<f64> = (0..half).map(|k| (-(k as f64 + 0.5).powi(2) / (2.0 * sigma * sigma)).exp()).collect();
    (0..n)
        .map(|i| {
            if i == 0 {
                return 0.0;
            }
            // Rows before i are i-1-k, after i+k, each weighted g[k].
            let before: Vec<(usize, f64)> = (0..half.min(i)).map(|k| (i - 1 - k, g[k])).collect();
            let after: Vec<(usize, f64)> = (0..half).filter(|k| i + k < n).map(|k| (i + k, g[k])).collect();
            let mean = |x: &[(usize, f64)], y: &[(usize, f64)]| {
                let (mut sum, mut weights) = (0.0, 0.0);
                for (a, wa) in x {
                    for (b, wb) in y {
                        if a != b {
                            sum += wa * wb * d(*a, *b);
                            weights += wa * wb;
                        }
                    }
                }
                if weights > 0.0 { sum / weights } else { 0.0 }
            };
            // `after` always holds row i itself.
            (mean(&before, &after) - (mean(&before, &before) + mean(&after, &after)) / 2.0).max(0.0)
        })
        .collect()
}

/// `v` over its largest, or all 0.
fn normalised(mut v: Vec<f64>) -> Vec<f64> {
    let top = v.iter().copied().fold(0.0, f64::max);
    if top > 0.0 {
        v.iter_mut().for_each(|x| *x /= top);
    }
    v
}

/// The novelty of `feature` at each half bar of `layout`: its checkerboard over `half_width` half
/// bars either side, the largest 1 (or all 0), or for [`Feature::Bars`], the bars' novelty (over 4
/// scales, each's largest 1) at each bar's first half bar.
pub fn novelty(layout: &Layout, feature: Feature, half_width: usize) -> Vec<f64> {
    let n = layout.halves.len();
    if feature == Feature::Bars {
        let bars = super::novelty(&layout.bars);
        let mut out = vec![0.0; n];
        for (h, start) in layout.half_starts.iter().enumerate() {
            if let Ok(b) = layout.starts.binary_search(start) {
                out[h] = bars[b];
            }
        }
        return out;
    }
    let mut z = standardise(&layout.halves);
    // The chroma is compared by angle, so it stays as it was.
    for (zr, r) in z.iter_mut().zip(&layout.halves) {
        zr[HALF_CHROMA..HALF_CHROMA + 12].copy_from_slice(&r[HALF_CHROMA..HALF_CHROMA + 12]);
    }
    let d: Vec<Vec<f64>> = z.iter().map(|a| z.iter().map(|b| half_distance(feature, a, b)).collect()).collect();
    normalised(checkerboard(&|a, b| d[a][b], n, half_width))
}

/// The novelty of the features in `features` ([`Feature::bit`]s) added up at each half bar.
pub fn combined(layout: &Layout, features: u16, half_width: usize) -> Vec<f64> {
    let mut total = vec![0.0; layout.halves.len()];
    for f in Feature::ALL.iter().filter(|f| features & f.bit() != 0) {
        for (t, v) in total.iter_mut().zip(novelty(layout, *f, half_width)) {
            *t += v;
        }
    }
    total
}

/// The indices of `v` that are its most within `within` either side (the first of a tie) and at
/// least `share` of its largest (and above 0), among `allowed` ones.
pub fn peaks(v: &[f64], within: usize, share: f64, allowed: &dyn Fn(usize) -> bool) -> Vec<usize> {
    let top = v.iter().copied().fold(0.0, f64::max);
    (0..v.len())
        .filter(|i| allowed(*i) && v[*i] > 0.0 && v[*i] >= share * top)
        .filter(|i| {
            let (a, b) = (i.saturating_sub(within), (i + within + 1).min(v.len()));
            (a..b).all(|j| !allowed(j) || v[j] < v[*i] || (v[j] == v[*i] && j >= *i))
        })
        .collect()
}

/// The phase of a lattice every `period` steps (from 0 to `period` - 1) where `v` is strongest:
/// the root mean square of `v` at its points, as Zehren et al. pick it.
pub fn lattice_phase(v: &[f64], period: usize) -> usize {
    let period = period.max(1);
    let rms = |phase: usize| {
        let at: Vec<f64> = v.iter().skip(phase).step_by(period).copied().collect();
        (at.iter().map(|x| x * x).sum::<f64>() / at.len().max(1) as f64).sqrt()
    };
    (0..period).fold(0, |best, p| if rms(p) > rms(best) { p } else { best })
}

/// How often the numbers of `halves` in `range` recur 8 or more bars away: the mean over half bars
/// of the most cosine similarity to one that far, -1 for a half bar without one.
pub fn recurrence(halves: &[Half], range: std::ops::Range<usize>) -> f64 {
    let v: Vec<&[f64]> = halves.iter().map(|h| &h[range.clone()]).collect();
    let norms: Vec<f64> = v.iter().map(|x| x.iter().map(|a| a * a).sum::<f64>().sqrt()).collect();
    let best = (0..v.len()).map(|i| {
        (0..v.len())
            .filter(|j| i.abs_diff(*j) >= 16)
            .map(|j| v[i].iter().zip(v[j]).map(|(a, b)| a * b).sum::<f64>() / (norms[i] * norms[j]).max(1e-12))
            .fold(-1.0, f64::max)
    });
    best.sum::<f64>() / v.len().max(1) as f64
}

/// How much the level (harmonic and percussive together) changes at each half bar: the mean over
/// the 4 bars after less the mean over the 4 bars before, as a size. 0 at the first.
pub fn salience(halves: &[Half]) -> Vec<f64> {
    let level: Vec<f64> = halves.iter().map(|h| (h[HARMONIC].exp() + h[PERCUSSIVE].exp() + 1e-12).ln()).collect();
    let mean = |r: std::ops::Range<usize>| {
        let s = &level[r];
        s.iter().sum::<f64>() / s.len().max(1) as f64
    };
    (0..level.len())
        .map(|i| if i == 0 { 0.0 } else { (mean(i..(i + 8).min(level.len())) - mean(i.saturating_sub(8)..i)).abs() })
        .collect()
}

/// How much each of `beats`' numbers (standardized) differ between the 4 beats from it and the 4
/// before, by the distance of their means (the chroma together counting half). 0 at the first beat.
pub fn beat_novelty(beats: &[Features]) -> Vec<f64> {
    let z = super::standardised(beats);
    (0..z.len())
        .map(|i| {
            if i == 0 {
                return 0.0;
            }
            let after = super::mean(&z[i..(i + 4).min(z.len())]);
            let before = super::mean(&z[i.saturating_sub(4)..i]);
            distance(&after, &before)
        })
        .collect()
}

/// Each frame's harmonic and percussive power (natural log), from its power in each of `bands`
/// bands (`spectrum`, a frame after another): a cheap stand-in for median-filtering harmonic and
/// percussive separation, with means for medians. What holds steady over the 8 frames either side
/// (0.4 s) is harmonic, what holds steady over the 3 bands either side is percussive, and each
/// band's power is shared between them by the squares of the two.
pub fn harmonic_percussive(spectrum: &[f32], bands: usize) -> Vec<[f64; 2]> {
    const TIME: usize = 8;
    const FREQ: usize = 3;
    if bands == 0 {
        return Vec::new();
    }
    let frames = spectrum.len() / bands;
    let at = |t: usize, g: usize| f64::from(spectrum[t * bands + g]);
    // Each band's running sum over the frames, for the means over time.
    let mut sums = vec![0f64; (frames + 1) * bands];
    for t in 0..frames {
        for g in 0..bands {
            sums[(t + 1) * bands + g] = sums[t * bands + g] + at(t, g);
        }
    }
    (0..frames)
        .map(|t| {
            let (a, b) = (t.saturating_sub(TIME), (t + TIME + 1).min(frames));
            let (mut h_total, mut p_total) = (0f64, 0f64);
            for g in 0..bands {
                let h = (sums[b * bands + g] - sums[a * bands + g]) / (b - a) as f64;
                let (lo, hi) = (g.saturating_sub(FREQ), (g + FREQ + 1).min(bands));
                let p = (lo..hi).map(|k| at(t, k)).sum::<f64>() / (hi - lo) as f64;
                let share = h * h / (h * h + p * p).max(1e-30);
                h_total += share * at(t, g);
                p_total += (1.0 - share) * at(t, g);
            }
            [(h_total + 1e-6).ln(), (p_total + 1e-6).ln()]
        })
        .collect()
}

/// Each frame's timbre, from its power in each of `bands` bands (`spectrum`, a frame after
/// another): the cosine transform of the bands' log power, from the second coefficient.
pub fn timbre(spectrum: &[f32], bands: usize) -> Vec<[f64; TIMBRE_DIMS]> {
    if bands == 0 {
        return Vec::new();
    }
    let basis: Vec<Vec<f64>> = (1..=TIMBRE_DIMS)
        .map(|c| {
            (0..bands).map(|g| (std::f64::consts::PI * c as f64 * (g as f64 + 0.5) / bands as f64).cos()).collect()
        })
        .collect();
    spectrum
        .chunks_exact(bands)
        .map(|frame| {
            let logs: Vec<f64> = frame.iter().map(|p| (f64::from(*p) + 1e-6).ln()).collect();
            std::array::from_fn(|c| basis[c].iter().zip(&logs).map(|(b, l)| b * l).sum::<f64>() / bands as f64)
        })
        .collect()
}

/// The frames of `flux` (an onset function) that are onsets, once each is summed with the 3 before
/// (24 ms, so
/// a steady tone's flux, which wobbles from frame to frame, comes out flat): the most within 2
/// frames either side, over 1.5 times its mean over the 172 either side (a second at 6 ms
/// frames), and above a tenth of its mean over the track (so a quiet passage's small wiggles
/// don't count).
pub fn onset_peaks(flux: &[f64]) -> Vec<usize> {
    const NEAR: usize = 2;
    const AROUND: usize = 172;
    let smooth: Vec<f64> = (0..flux.len()).map(|i| flux[i.saturating_sub(3)..=i].iter().sum()).collect();
    let mut sums = vec![0f64; smooth.len() + 1];
    for (i, f) in smooth.iter().enumerate() {
        sums[i + 1] = sums[i] + f;
    }
    let floor = 0.1 * sums[smooth.len()] / smooth.len().max(1) as f64;
    (0..smooth.len())
        .filter(|i| {
            let (a, b) = (i.saturating_sub(AROUND), (i + AROUND + 1).min(smooth.len()));
            let local = (sums[b] - sums[a]) / (b - a) as f64;
            let (c, d) = (i.saturating_sub(NEAR), (i + NEAR + 1).min(smooth.len()));
            let v = smooth[*i];
            v > floor && v > 1.5 * local && (c..d).all(|j| smooth[j] < v || (smooth[j] == v && j >= *i))
        })
        .collect()
}

/// What each half bar is worked out from: a frame's numbers, spectrum in sixth octaves (`bands`
/// a frame) and harmonic and percussive level every [`super::HOP`] samples, and the onsets every
/// [`super::ONSET_HOP`] (over every bin, then each of [`super::ONSET_BANDS`]).
pub(crate) struct Signals<'a> {
    pub(crate) frames: &'a [Features],
    pub(crate) spectrum: &'a [f32],
    pub(crate) bands: usize,
    pub(crate) onsets: &'a [[f64; 4]],
}

/// Each half bar's numbers, the half bars starting at `half_starts` (indices into `beats`) and the
/// last ending at `end`. A half bar too short for a frame has the one before's.
pub(crate) fn halves(signals: &Signals, beats: &[Beat], half_starts: &[usize], end: usize) -> Vec<Half> {
    use super::{CHROMA, HOP, ONSET_HOP, ONSET_WINDOW, WINDOW};
    let rate = f64::from(crate::RATE);
    let secs = |i: usize| {
        let period = beats.windows(2).last().map_or(500.0, |w| f64::from(w[1].time_ms - w[0].time_ms));
        beats.get(i).map_or_else(
            || (f64::from(beats.last().map_or(0, |b| b.time_ms)) + period * (i + 1 - beats.len()) as f64) / 1000.0,
            |b| f64::from(b.time_ms) / 1000.0,
        )
    };
    // The frames (of `hop` samples, `window` long) centred from `from` up to `to` seconds.
    let within = |from: f64, to: f64, hop: usize, window: usize, count: usize| {
        let first = |t: f64| (((t * rate - (window / 2) as f64) / hop as f64).ceil().max(0.0) as usize).min(count);
        first(from)..first(to)
    };
    let hp = harmonic_percussive(signals.spectrum, signals.bands);
    let tone = timbre(signals.spectrum, signals.bands);
    let peaks: Vec<Vec<usize>> =
        (1..4).map(|b| onset_peaks(&signals.onsets.iter().map(|o| o[b]).collect::<Vec<_>>())).collect();
    let mut out: Vec<Half> = Vec::with_capacity(half_starts.len());
    for (i, s) in half_starts.iter().enumerate() {
        let next = half_starts.get(i + 1).copied().unwrap_or(end).max(s + 1);
        let (from, to) = (secs(*s), secs(next));
        let frames = within(from, to, HOP, WINDOW, signals.frames.len());
        if frames.is_empty() {
            out.push(out.last().copied().unwrap_or([0.0; HALF_DIMS]));
            continue;
        }
        let n = frames.len() as f64;
        let mut h = [0f64; HALF_DIMS];
        for f in frames {
            h[HARMONIC] += hp[f][0] / n;
            h[PERCUSSIVE] += hp[f][1] / n;
            for p in 0..12 {
                h[HALF_CHROMA + p] += signals.frames[f][CHROMA + p] / n;
            }
            for c in 0..TIMBRE_DIMS {
                h[HALF_TIMBRE + c] += tone[f][c] / n;
            }
        }
        let onsets = within(from, to, ONSET_HOP, ONSET_WINDOW, signals.onsets.len());
        for (k, band) in [KICK, SNARE, HAT].into_iter().zip(&peaks) {
            let count = band.iter().filter(|p| onsets.contains(p)).count();
            h[k] = count as f64 / (next - s) as f64;
        }
        out.push(h);
    }
    out
}

/// Where `layout`'s phrases start, worked out as `config` says.
pub fn boundaries(layout: &Layout, config: &Config) -> Bounds {
    let n = layout.starts.len();
    let nov = combined(layout, config.features, config.half_width);
    let sal = normalised(salience(&layout.halves));
    // The half bar each bar starts at.
    let bar_half: Vec<usize> = layout
        .starts
        .iter()
        .map(|s| layout.half_starts.partition_point(|h| h < s).min(nov.len().saturating_sub(1)))
        .collect();
    // The units boundaries can fall on: the bars' first half bars, or every half bar.
    let units: Vec<usize> =
        if config.snap || config.method == Method::Lengths { bar_half.clone() } else { (0..nov.len()).collect() };
    let at: Vec<f64> = units.iter().map(|h| nov.get(*h).copied().unwrap_or(0.0)).collect();
    let sal_at: Vec<f64> = units.iter().map(|h| sal.get(*h).copied().unwrap_or(0.0)).collect();
    // A lattice of 4 bars, in units.
    let period = if units.len() == n { 4 } else { 8 };
    let phase = lattice_phase(&at, period);
    let on_lattice = |u: usize| config.lattice <= 0.0 || u % period == phase;
    let picked: Vec<usize> = match config.method {
        Method::Lengths => {
            let score: Vec<f64> = (0..n)
                .map(|b| {
                    let lattice = if config.lattice > 0.0 && b % 4 == phase { config.lattice } else { 0.0 };
                    config.weight * at[b] + config.salience * sal_at[b] + lattice
                })
                .collect();
            let prior = |len: usize| config.prior.get(len).copied().unwrap_or(f64::NEG_INFINITY);
            let bars = super::segment_by(&score, 1.0, &prior);
            bars[1..bars.len() - 1].to_vec()
        }
        Method::Peaks => {
            let within = if period == 4 { config.peak_within.div_ceil(2) } else { config.peak_within };
            let top_sal = sal_at.iter().copied().fold(0.0, f64::max);
            peaks(&at, within, config.peak_share, &on_lattice)
                .into_iter()
                .filter(|u| config.salience <= 0.0 || sal_at[*u] >= config.salience * top_sal)
                .collect()
        }
    };
    let (mut bars, mut beats) = (vec![0], vec![0]);
    for u in picked {
        let beat = layout.half_starts.get(units[u]).copied().unwrap_or(layout.end);
        let bar = layout.starts.partition_point(|s| *s <= beat).saturating_sub(1);
        if bar > bars[bars.len() - 1] && bar < n {
            bars.push(bar);
            beats.push(beat);
        }
    }
    bars.push(n);
    beats.push(layout.end);
    if config.pickup > 0.0 {
        let last = beats.len() - 1;
        let at = |b: usize| layout.beat_novelty.get(b).copied().unwrap_or(0.0);
        for beat in &mut beats[1..last] {
            if at(*beat - 1) > config.pickup * at(*beat) {
                *beat -= 1;
            }
        }
    }
    Bounds { bars, beats }
}

#[cfg(test)]
mod tests;
