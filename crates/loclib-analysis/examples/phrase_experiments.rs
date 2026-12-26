//! Experiments on where phrases start and which mood a track is, scored against rekordbox's
//! (`PSSI`) and held out by artist.
//!
//! ```sh
//! # Pick a set balanced across rekordbox's moods from a PAIRS.tsv (see `phrases_vs_rekordbox`):
//! cargo run --release -p loclib-analysis --example phrase_experiments -- curate PAIRS.tsv target/phrase-experiments/curated.tsv
//! # Work out every signal once per track (cached beside the list), then run every experiment:
//! cargo run --release -p loclib-analysis --example phrase_experiments -- run target/phrase-experiments/curated.tsv
//! ```
//!
//! `curate` reads each pair's mood and tempo from its analysis files and keeps `PER_MOOD` (50)
//! tracks of each mood, every low one if there are fewer, picked so artists, genres and tempos
//! spread as far as they go. Its lines are a pair's five columns, then rekordbox's mood and tempo.
//! The list names the user's files, so keep it out of git (under `target/`).
//!
//! `run` reads such a list, or a PAIRS.tsv. It decodes each track once and keeps what `phrases`
//! works from (`analyse`) on rekordbox's grid, and with `OUR_GRID=1` on the grid `analyze` works
//! out too, in `<list>.cache.json` (delete it to work them out again). Then, from the cache:
//!
//! - Mood: each signal alone, then greedy forward selection, every combination of the best few,
//!   and the chosen set less each one; each a multinomial logistic regression scored held out by
//!   artist (5 folds by first-named artist, over several splits), as agreement, the mean of each
//!   mood's agreement (balanced), the AUC of high against the rest and of mid against low, and the
//!   spread over splits. The signals are picked with splits 0-4 and reported on splits 100-109.
//! - Boundaries: each piece of the method alone and together, matched one to one with
//!   rekordbox's phrase starts (other than the first) within a beat and within a bar, as precision,
//!   recall and F, and the median distance (in beats) from each start to the nearest of the other.
//!   Every row's free numbers (the novelty's weight) are picked on the other folds.
//!
//! The tables go to stdout and, as markdown, to `<list>.md` (or `OUT`). `THREADS` sets how many
//! tracks or fits run at once. Nothing is written but the cache and the tables.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

use loclib_analysis::phrases::structure::{
    self, Config, Feature, HALF_CHROMA, HALF_TIMBRE, HARMONIC, KICK, Layout, Method, PERCUSSIVE, SNARE, TIMBRE_DIMS,
};
use loclib_analysis::phrases::{MOOD_FEATURES, analyse};
use loclib_analysis::{Grid, RATE};
use loclib_anlz::{beat_grid, song_structure};
use loclib_model::analysis::{Mood, SongStructure};
use loclib_progress::Ctx;
use serde::{Deserialize, Serialize};

const LONGEST: usize = 64;
const FOLDS: u64 = 5;

// ---------------------------------------------------------------------------------------------
// Reading the list and the cache

/// A line of the list: the `.DAT`, the audio, the title, the genre and the artist.
#[derive(Clone)]
struct Pair {
    dat: PathBuf,
    audio: PathBuf,
    title: String,
    genre: String,
    artist: String,
}

fn read_pairs(path: &Path) -> Vec<Pair> {
    std::fs::read_to_string(path)
        .expect("a readable list")
        .lines()
        .filter_map(|l| {
            let mut f = l.split('\t');
            let (dat, audio) = (f.next()?, f.next()?);
            let mut rest = || f.next().unwrap_or_default().to_string();
            let (title, genre, artist) = (rest(), rest(), rest());
            Some(Pair { dat: dat.into(), audio: audio.into(), title, genre, artist })
        })
        .collect()
}

/// One grid's view of a track: each beat's time, and what `phrases` works from on it.
#[derive(Serialize, Deserialize)]
struct OnGrid {
    times: Vec<f64>,
    layout: Layout,
    mood: [f64; MOOD_FEATURES],
}

/// What's kept of a track.
#[derive(Serialize, Deserialize)]
struct Track {
    dat: String,
    title: String,
    genre: String,
    artist: String,
    bpm: f64,
    /// rekordbox's mood (0 high, 1 mid, 2 low), where its phrases after the first start (seconds),
    /// and how many bars each of its phrases runs.
    rb_mood: usize,
    rb_starts: Vec<f64>,
    rb_lengths: Vec<usize>,
    rb: OnGrid,
    ours: Option<OnGrid>,
    /// Seconds decoding, working out the signals, and our grid.
    decode_secs: f64,
    analyse_secs: f64,
    grid_secs: f64,
}

fn mood_class(m: Mood) -> usize {
    match m {
        Mood::High => 0,
        Mood::Mid => 1,
        Mood::Low => 2,
    }
}

fn load(pair: &Pair, our_grid: bool) -> Option<Track> {
    let rb_beats = beat_grid(&std::fs::read(&pair.dat).ok()?).ok()?;
    let rb = song_structure(&std::fs::read(pair.dat.with_extension("EXT")).ok()?).ok()??;
    if rb_beats.len() < 32 || rb.phrases.is_empty() {
        return None;
    }
    let scale = rb.beat_scale(rb_beats.len());
    let times: Vec<f64> = rb_beats.iter().map(|b| f64::from(b.time_ms) / 1000.0).collect();
    let period = 60.0 / rb_beats[0].bpm;
    let at = |beat: u16| {
        let i = SongStructure::grid_index(beat, scale);
        times.get(i).copied().unwrap_or_else(|| times[times.len() - 1] + (i + 1 - times.len()) as f64 * period)
    };
    let rb_starts = rb.phrases.iter().skip(1).map(|p| at(p.start_beat)).collect();
    let rb_lengths = rb.phrases.iter().map(|p| usize::from(SongStructure::bars(p, scale))).collect();

    let started = Instant::now();
    let mut mono = Vec::new();
    let format =
        loclib_audio::decode(&pair.audio, RATE, &Ctx::silent(), &mut |s: &[f32]| mono.extend_from_slice(s)).ok()?;
    let decode_secs = started.elapsed().as_secs_f64();
    let started = Instant::now();
    let a = analyse(&mono, &rb_beats)?;
    let analyse_secs = started.elapsed().as_secs_f64();
    let started = Instant::now();
    let ours = if our_grid {
        let lead_in = loclib_audio::lame_frame_secs(&pair.audio).unwrap_or(0.0);
        Grid::of(&mono, lead_in).and_then(|grid| {
            let beats = grid.beats(format.duration_secs);
            let a = analyse(&mono, &beats)?;
            Some(OnGrid {
                times: beats.iter().map(|b| f64::from(b.time_ms) / 1000.0).collect(),
                layout: a.layout,
                mood: a.mood,
            })
        })
    } else {
        None
    };
    Some(Track {
        dat: pair.dat.display().to_string(),
        title: pair.title.clone(),
        genre: pair.genre.clone(),
        artist: pair.artist.clone(),
        bpm: rb_beats[0].bpm,
        rb_mood: mood_class(rb.mood),
        rb_starts,
        rb_lengths,
        rb: OnGrid { times, layout: a.layout, mood: a.mood },
        ours,
        decode_secs,
        analyse_secs,
        grid_secs: started.elapsed().as_secs_f64(),
    })
}

fn threads() -> usize {
    std::env::var("THREADS")
        .ok()
        .and_then(|t| t.parse().ok())
        .unwrap_or_else(|| std::thread::available_parallelism().map_or(4, |n| n.get()))
}

/// Runs `f` on each of `items` over [`threads`], in order.
fn par_map<T: Sync, U: Send>(items: &[T], f: &(dyn Fn(&T) -> U + Sync)) -> Vec<U> {
    let next = AtomicUsize::new(0);
    let out: Mutex<Vec<(usize, U)>> = Mutex::new(Vec::with_capacity(items.len()));
    std::thread::scope(|s| {
        for _ in 0..threads() {
            s.spawn(|| {
                loop {
                    let i = next.fetch_add(1, Ordering::Relaxed);
                    let Some(item) = items.get(i) else { break };
                    let u = f(item);
                    out.lock().unwrap().push((i, u));
                }
            });
        }
    });
    let mut out = out.into_inner().unwrap();
    out.sort_by_key(|(i, _)| *i);
    out.into_iter().map(|(_, u)| u).collect()
}

// ---------------------------------------------------------------------------------------------
// Curating

fn main_artist(artist: &str) -> String {
    let lower = artist.to_lowercase();
    let cut = [",", "&", " feat", " ft.", " x ", " vs", "/"].iter().filter_map(|s| lower.find(s)).min();
    lower[..cut.unwrap_or(lower.len())].trim().to_string()
}

/// FNV-1a of `text` and `seed`, so splits and picks are the same on every run.
fn hash(text: &str, seed: u64) -> u64 {
    text.bytes()
        .chain(seed.to_le_bytes())
        .fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3))
}

fn curate(pairs_path: &Path, out: &Path) {
    let per_mood: usize = std::env::var("PER_MOOD").ok().and_then(|n| n.parse().ok()).unwrap_or(50);
    let pairs = read_pairs(pairs_path);
    let mut by_mood: [Vec<(Pair, f64)>; 3] = Default::default();
    let mut seen = HashSet::new();
    for p in pairs {
        if !p.audio.exists() || !seen.insert(p.audio.clone()) {
            continue;
        }
        let Some(beats) = std::fs::read(&p.dat).ok().and_then(|b| beat_grid(&b).ok()) else { continue };
        let Some(Some(s)) = std::fs::read(p.dat.with_extension("EXT")).ok().and_then(|b| song_structure(&b).ok())
        else {
            continue;
        };
        if beats.len() < 32 || s.phrases.is_empty() {
            continue;
        }
        by_mood[mood_class(s.mood)].push((p, beats[0].bpm));
    }
    let mut lines = Vec::new();
    for (class, candidates) in by_mood.iter().enumerate() {
        let mut left: Vec<&(Pair, f64)> = candidates.iter().collect();
        left.sort_by_key(|(p, _)| hash(&p.dat.display().to_string(), 7));
        let (mut artists, mut genres, mut tempos) = (HashMap::new(), HashMap::new(), HashMap::new());
        for _ in 0..per_mood.min(candidates.len()) {
            let cost = |(p, bpm): &(Pair, f64)| {
                let a = artists.get(&main_artist(&p.artist)).copied().unwrap_or(0usize);
                let g = genres.get(&p.genre.to_lowercase()).copied().unwrap_or(0usize);
                let t = tempos.get(&((*bpm / 10.0) as i64)).copied().unwrap_or(0usize);
                100 * a + 10 * g + t
            };
            let Some(best) = (0..left.len()).min_by_key(|i| cost(left[*i])) else { break };
            let (p, bpm) = left.remove(best);
            *artists.entry(main_artist(&p.artist)).or_default() += 1;
            *genres.entry(p.genre.to_lowercase()).or_default() += 1;
            *tempos.entry((*bpm / 10.0) as i64).or_default() += 1;
            lines.push(format!(
                "{}\t{}\t{}\t{}\t{}\t{}\t{bpm:.2}",
                p.dat.display(),
                p.audio.display(),
                p.title,
                p.genre,
                p.artist,
                mood_name(class)
            ));
        }
        eprintln!("{}: {} of {} picked", mood_name(class), per_mood.min(candidates.len()), candidates.len());
    }
    if let Some(dir) = out.parent() {
        std::fs::create_dir_all(dir).expect("a writable folder");
    }
    std::fs::write(out, lines.join("\n") + "\n").expect("a writable list");
}

fn mood_name(class: usize) -> &'static str {
    ["high", "mid", "low"][class.min(2)]
}

// ---------------------------------------------------------------------------------------------
// Mood signals

/// A named number worked out for a track.
struct Signal {
    name: &'static str,
    of: fn(&Track) -> f64,
}

fn music_halves(t: &Track) -> &[structure::Half] {
    &t.rb.layout.halves
}

fn mean_of(v: impl Iterator<Item = f64>) -> f64 {
    let (mut s, mut n) = (0.0, 0usize);
    for x in v {
        s += x;
        n += 1;
    }
    s / n.max(1) as f64
}

fn sd_of(v: &[f64]) -> f64 {
    let m = mean_of(v.iter().copied());
    mean_of(v.iter().map(|x| (x - m).powi(2))).sqrt()
}

fn column(t: &Track, i: usize) -> Vec<f64> {
    music_halves(t).iter().map(|h| h[i]).collect()
}

fn median(v: &[f64]) -> f64 {
    let mut v = v.to_vec();
    v.sort_by(f64::total_cmp);
    v.get(v.len() / 2).copied().unwrap_or(0.0)
}

fn cosine(a: &[f64], b: &[f64]) -> f64 {
    let dot: f64 = a.iter().zip(b).map(|(x, y)| x * y).sum();
    let n = |v: &[f64]| v.iter().map(|x| x * x).sum::<f64>().sqrt();
    dot / (n(a) * n(b)).max(1e-12)
}

fn signals() -> Vec<Signal> {
    macro_rules! base {
        ($name:literal, $i:literal) => {
            Signal { name: $name, of: |t| t.rb.mood[$i] }
        };
    }
    vec![
        base!("tempo", 0),
        base!("kick band", 1),
        base!("bass band", 2),
        base!("low mids band", 3),
        base!("high mids band", 4),
        base!("highs band", 5),
        base!("onsets (flux)", 6),
        base!("dynamics (p90-p10)", 7),
        base!("chroma entropy", 8),
        base!("spectral flatness", 9),
        base!("rhythm regularity", 10),
        base!("timbre recurrence", 11),
        base!("hat onsets/beat", 12),
        base!("RMS level", 13),
        Signal { name: "kick onsets/beat", of: |t| mean_of(column(t, KICK).into_iter()) },
        Signal { name: "snare onsets/beat", of: |t| mean_of(column(t, SNARE).into_iter()) },
        Signal { name: "kick sd", of: |t| sd_of(&column(t, KICK)) },
        Signal {
            name: "kick drop-outs",
            of: |t| {
                let k = column(t, KICK);
                let m = median(&k);
                k.iter().filter(|x| **x < 0.25 * m.max(1e-9)).count() as f64 / k.len().max(1) as f64
            },
        },
        Signal {
            name: "percussive - harmonic",
            of: |t| mean_of(music_halves(t).iter().map(|h| h[PERCUSSIVE] - h[HARMONIC])),
        },
        Signal {
            name: "perc - harm sd",
            of: |t| sd_of(&music_halves(t).iter().map(|h| h[PERCUSSIVE] - h[HARMONIC]).collect::<Vec<_>>()),
        },
        Signal { name: "harmonic sd", of: |t| sd_of(&column(t, HARMONIC)) },
        Signal { name: "percussive sd", of: |t| sd_of(&column(t, PERCUSSIVE)) },
        Signal { name: "timbre 1 (slope)", of: |t| mean_of(column(t, HALF_TIMBRE).into_iter()) },
        Signal { name: "timbre 2", of: |t| mean_of(column(t, HALF_TIMBRE + 1).into_iter()) },
        Signal { name: "timbre 3", of: |t| mean_of(column(t, HALF_TIMBRE + 2).into_iter()) },
        Signal { name: "timbre spread", of: |t| mean_of((0..TIMBRE_DIMS).map(|c| sd_of(&column(t, HALF_TIMBRE + c)))) },
        Signal {
            name: "chroma change",
            of: |t| {
                let h = music_halves(t);
                mean_of(
                    h.windows(2).map(|w| {
                        1.0 - cosine(&w[0][HALF_CHROMA..HALF_CHROMA + 12], &w[1][HALF_CHROMA..HALF_CHROMA + 12])
                    }),
                )
            },
        },
        Signal {
            name: "chroma peak",
            of: |t| {
                mean_of(
                    music_halves(t)
                        .iter()
                        .map(|h| h[HALF_CHROMA..HALF_CHROMA + 12].iter().copied().fold(0.0, f64::max)),
                )
            },
        },
        Signal {
            name: "chroma recurrence",
            of: |t| structure::recurrence(&t.rb.layout.halves, HALF_CHROMA..HALF_CHROMA + 12),
        },
        // From the segmentation (the current method's phrases).
        Signal { name: "phrases per 32 bars", of: |t| seg_stats(t)[0] },
        Signal { name: "short phrases (<8 bars)", of: |t| seg_stats(t)[1] },
        Signal { name: "odd-length phrases", of: |t| seg_stats(t)[2] },
        Signal { name: "novelty at boundaries", of: |t| seg_stats(t)[3] },
        Signal { name: "novelty peakiness", of: |t| seg_stats(t)[4] },
        Signal { name: "drums out at boundaries", of: |t| seg_stats(t)[5] },
        Signal { name: "half-bar novelty mean", of: |t| seg_stats(t)[6] },
    ]
}

/// What the segmentation says about a track (on rekordbox's grid, the default boundaries over the
/// half-bar features): phrases per 32 bars, the share under 8 bars, the share not 4, 8, 16 or 32
/// bars, the mean novelty at boundaries, the novelty's largest over its mean, the share of
/// boundaries with the kick out in the half bar before or after, and the novelty's mean.
fn seg_stats(t: &Track) -> [f64; 7] {
    let layout = &t.rb.layout;
    let all: u16 = Feature::ALL.iter().filter(|f| **f != Feature::Bars).map(|f| f.bit()).sum();
    let nov = structure::combined(layout, all, 8);
    let b = structure::boundaries(layout, &Config::default());
    let n = layout.starts.len().max(1) as f64;
    let lengths: Vec<usize> = b.bars.windows(2).map(|w| w[1] - w[0]).collect();
    let k = lengths.len().max(1) as f64;
    let at: Vec<usize> = b.beats[1..b.beats.len() - 1]
        .iter()
        .filter_map(|beat| layout.half_starts.iter().position(|h| h == beat))
        .collect();
    let kick: Vec<f64> = layout.halves.iter().map(|h| h[KICK]).collect();
    let m = median(&kick).max(1e-9);
    let out = at
        .iter()
        .filter(|h| kick[h.saturating_sub(1)] < 0.25 * m || kick.get(**h).is_some_and(|x| *x < 0.25 * m))
        .count();
    let nov_mean = mean_of(nov.iter().copied());
    [
        32.0 * k / n,
        lengths.iter().filter(|l| **l < 8).count() as f64 / k,
        lengths.iter().filter(|l| ![4, 8, 16, 32].contains(*l)).count() as f64 / k,
        mean_of(at.iter().map(|h| nov[*h])),
        nov.iter().copied().fold(0.0, f64::max) / nov_mean.max(1e-9),
        out as f64 / at.len().max(1) as f64,
        nov_mean,
    ]
}

// ---------------------------------------------------------------------------------------------
// Fitting moods

struct Fitted {
    mean: Vec<f64>,
    sd: Vec<f64>,
    w: Vec<Vec<f64>>,
}

/// A multinomial logistic regression of `x` into `k` classes `y`, each row weighted by its class's
/// `weights`.
fn fit(x: &[Vec<f64>], y: &[usize], k: usize, steps: usize, weights: &[f64]) -> Fitted {
    let f = x.first().map_or(0, Vec::len);
    let n = x.len().max(1) as f64;
    let mean: Vec<f64> = (0..f).map(|j| x.iter().map(|r| r[j]).sum::<f64>() / n).collect();
    let sd: Vec<f64> =
        (0..f).map(|j| (x.iter().map(|r| (r[j] - mean[j]).powi(2)).sum::<f64>() / n).sqrt() + 1e-9).collect();
    let z: Vec<Vec<f64>> = x.iter().map(|r| (0..f).map(|j| (r[j] - mean[j]) / sd[j]).collect()).collect();
    let (rate, l2) = (0.5, 1.0);
    let mut w = vec![vec![0.0; k]; f + 1];
    let total_weight: f64 = y.iter().map(|c| weights[*c]).sum::<f64>().max(1e-9);
    let mut p = vec![0.0; k];
    for _ in 0..steps {
        let mut grad = vec![vec![0.0; k]; f + 1];
        for (zi, yi) in z.iter().zip(y) {
            softmax(&w, zi, &mut p);
            let wt = weights[*yi];
            for c in 0..k {
                let err = wt * (p[c] - f64::from(u8::from(c == *yi)));
                grad[0][c] += err;
                for (g, v) in grad[1..].iter_mut().zip(zi) {
                    g[c] += err * v;
                }
            }
        }
        for (j, (wj, gj)) in w.iter_mut().zip(&grad).enumerate() {
            for (wc, gc) in wj.iter_mut().zip(gj) {
                let decay = if j == 0 { 0.0 } else { l2 * *wc * total_weight / n };
                *wc -= rate * (gc + decay) / total_weight;
            }
        }
    }
    Fitted { mean, sd, w }
}

fn softmax(w: &[Vec<f64>], z: &[f64], p: &mut [f64]) {
    for (c, pc) in p.iter_mut().enumerate() {
        *pc = w[0][c] + z.iter().zip(&w[1..]).map(|(v, wj)| v * wj[c]).sum::<f64>();
    }
    let top = p.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let sum: f64 = p
        .iter_mut()
        .map(|v| {
            *v = (*v - top).exp();
            *v
        })
        .sum();
    p.iter_mut().for_each(|v| *v /= sum);
}

fn probs(m: &Fitted, x: &[f64]) -> Vec<f64> {
    let z: Vec<f64> = x.iter().enumerate().map(|(j, v)| (v - m.mean[j]) / m.sd[j]).collect();
    let mut p = vec![0.0; m.w[0].len()];
    softmax(&m.w, &z, &mut p);
    p
}

fn argmax(p: &[f64]) -> usize {
    (0..p.len()).max_by(|a, b| p[*a].total_cmp(&p[*b])).unwrap_or(0)
}

/// The area under the ROC curve of `scores` for `positive` (ties half).
fn auc(scores: &[(f64, bool)]) -> f64 {
    let mut v = scores.to_vec();
    v.sort_by(|a, b| a.0.total_cmp(&b.0));
    let pos = v.iter().filter(|s| s.1).count() as f64;
    let neg = v.len() as f64 - pos;
    if pos == 0.0 || neg == 0.0 {
        return 0.5;
    }
    // Rank sum with ties averaged.
    let mut rank_sum = 0.0;
    let mut i = 0;
    while i < v.len() {
        let mut j = i;
        while j < v.len() && v[j].0 == v[i].0 {
            j += 1;
        }
        let rank = (i + j + 1) as f64 / 2.0;
        rank_sum += rank * v[i..j].iter().filter(|s| s.1).count() as f64;
        i = j;
    }
    (rank_sum - pos * (pos + 1.0) / 2.0) / (pos * neg)
}

/// How a mood model does held out: per split, its confusion (rows rekordbox's) and AUCs.
#[derive(Clone, Default)]
struct MoodScore {
    acc: Vec<f64>,
    bal: Vec<f64>,
    auc_high: Vec<f64>,
    auc_mid_low: Vec<f64>,
    confusion: [[usize; 3]; 3],
}

fn mean_sd(v: &[f64]) -> (f64, f64) {
    (mean_of(v.iter().copied()), sd_of(v))
}

fn agreement(c: &[[usize; 3]; 3]) -> (f64, f64) {
    let all: usize = c.iter().flatten().sum();
    let right: usize = (0..3).map(|i| c[i][i]).sum();
    let present: Vec<usize> = (0..3).filter(|i| c[*i].iter().sum::<usize>() > 0).collect();
    let bal = mean_of(present.iter().map(|i| 100.0 * c[*i][*i] as f64 / c[*i].iter().sum::<usize>() as f64));
    (100.0 * right as f64 / all.max(1) as f64, bal)
}

/// How a mood is picked from a row's numbers: a model of all three, or high against the rest first
/// (over a threshold picked on the training folds) and then mid against low.
#[derive(Clone, Copy, PartialEq)]
enum Picker {
    Three { weighted: bool },
    HighFirst,
}

/// The moods' held-out picks for every track, over each split in `seeds`, with `columns` of `x`.
fn held_out(x: &[Vec<f64>], y: &[usize], artists: &[String], seeds: &[u64], picker: Picker, steps: usize) -> MoodScore {
    let mut score = MoodScore::default();
    for (si, seed) in seeds.iter().enumerate() {
        let of: Vec<usize> = artists.iter().map(|a| (hash(a, *seed) % FOLDS) as usize).collect();
        let mut c = [[0usize; 3]; 3];
        let mut p_high: Vec<(f64, bool)> = Vec::new();
        let mut p_mid: Vec<(f64, bool)> = Vec::new();
        for k in 0..FOLDS as usize {
            let train: Vec<usize> = (0..x.len()).filter(|i| of[*i] != k).collect();
            let test: Vec<usize> = (0..x.len()).filter(|i| of[*i] == k).collect();
            if train.is_empty() || test.is_empty() {
                continue;
            }
            let tx: Vec<Vec<f64>> = train.iter().map(|i| x[*i].clone()).collect();
            let ty: Vec<usize> = train.iter().map(|i| y[*i]).collect();
            let counts = [0, 1, 2].map(|c| ty.iter().filter(|v| **v == c).count().max(1) as f64);
            let balanced = counts.map(|n| ty.len() as f64 / (3.0 * n));
            match picker {
                Picker::Three { weighted } => {
                    let m = fit(&tx, &ty, 3, steps, if weighted { &balanced } else { &[1.0, 1.0, 1.0] });
                    for i in &test {
                        let p = probs(&m, &x[*i]);
                        c[y[*i]][argmax(&p)] += 1;
                        p_high.push((p[0], y[*i] == 0));
                        if y[*i] > 0 {
                            p_mid.push((p[1] / (p[1] + p[2]).max(1e-12), y[*i] == 1));
                        }
                    }
                }
                Picker::HighFirst => {
                    let hy: Vec<usize> = ty.iter().map(|v| usize::from(*v > 0)).collect();
                    let hc = [0, 1].map(|c| hy.iter().filter(|v| **v == c).count().max(1) as f64);
                    let hw = hc.map(|n| hy.len() as f64 / (2.0 * n));
                    let high = fit(&tx, &hy, 2, steps, &hw);
                    let rest: Vec<usize> = (0..tx.len()).filter(|i| ty[*i] > 0).collect();
                    let rx: Vec<Vec<f64>> = rest.iter().map(|i| tx[*i].clone()).collect();
                    let ry: Vec<usize> = rest.iter().map(|i| ty[*i] - 1).collect();
                    let rc = [0, 1].map(|c| ry.iter().filter(|v| **v == c).count().max(1) as f64);
                    let rw = rc.map(|n| ry.len() as f64 / (2.0 * n));
                    let midlow = fit(&rx, &ry, 2, steps, &rw);
                    // The threshold on P(high) that agrees with the training folds' moods most
                    // (balanced).
                    let train_p: Vec<(f64, usize, usize)> = tx
                        .iter()
                        .zip(&ty)
                        .map(|(r, t)| (probs(&high, r)[0], argmax(&probs(&midlow, r)) + 1, *t))
                        .collect();
                    let threshold = (1..20)
                        .map(|i| f64::from(i) / 20.0)
                        .max_by(|a, b| {
                            let bal = |t: f64| {
                                let mut c = [[0usize; 3]; 3];
                                for (p, rest, truth) in &train_p {
                                    c[*truth][if *p >= t { 0 } else { *rest }] += 1;
                                }
                                agreement(&c).1
                            };
                            bal(*a).total_cmp(&bal(*b))
                        })
                        .unwrap_or(0.5);
                    for i in &test {
                        let ph = probs(&high, &x[*i])[0];
                        let pm = probs(&midlow, &x[*i]);
                        let pick = if ph >= threshold { 0 } else { argmax(&pm) + 1 };
                        c[y[*i]][pick] += 1;
                        p_high.push((ph, y[*i] == 0));
                        if y[*i] > 0 {
                            p_mid.push((pm[0], y[*i] == 1));
                        }
                    }
                }
            }
        }
        let (a, b) = agreement(&c);
        score.acc.push(a);
        score.bal.push(b);
        score.auc_high.push(auc(&p_high));
        score.auc_mid_low.push(auc(&p_mid));
        if si == 0 {
            score.confusion = c;
        }
    }
    score
}

// ---------------------------------------------------------------------------------------------
// Scoring boundaries

/// Matches `ours` to `theirs` (sorted times) within `tol` seconds, each once, nearest first.
fn matched(ours: &[f64], theirs: &[f64], tol: f64) -> usize {
    let mut pairs: Vec<(f64, usize, usize)> = Vec::new();
    for (i, o) in ours.iter().enumerate() {
        let from = theirs.partition_point(|t| *t < o - tol);
        for (j, t) in theirs.iter().enumerate().skip(from) {
            if *t > o + tol {
                break;
            }
            pairs.push(((o - t).abs(), i, j));
        }
    }
    pairs.sort_by(|a, b| a.0.total_cmp(&b.0));
    let (mut used_o, mut used_t) = (vec![false; ours.len()], vec![false; theirs.len()]);
    let mut n = 0;
    for (_, i, j) in pairs {
        if !used_o[i] && !used_t[j] {
            (used_o[i], used_t[j]) = (true, true);
            n += 1;
        }
    }
    n
}

/// One track's boundaries against rekordbox's.
#[derive(Clone, Copy, Default)]
struct BoundScore {
    theirs: usize,
    ours: usize,
    beat: usize,
    bar: usize,
    /// The track's F within a bar.
    f_bar: f64,
}

/// Where a track's phrases after the first start, in seconds on `grid`, from `beats` (beat
/// indices, the first and last left out).
fn starts_secs(grid: &OnGrid, beats: &[usize]) -> Vec<f64> {
    let t = &grid.times;
    let period = if t.len() > 1 { t[t.len() - 1] - t[t.len() - 2] } else { 0.5 };
    beats[1..beats.len().saturating_sub(1)]
        .iter()
        .map(|b| t.get(*b).copied().unwrap_or_else(|| t[t.len() - 1] + (b + 1 - t.len()) as f64 * period))
        .collect()
}

fn nearest(v: &[f64], x: f64) -> f64 {
    v.iter().map(|y| (y - x).abs()).fold(f64::INFINITY, f64::min)
}

fn score_bounds(track: &Track, ours: &[f64], deviations: &mut Vec<f64>) -> BoundScore {
    let period = 60.0 / track.bpm;
    let theirs = &track.rb_starts;
    let beat = matched(ours, theirs, period + 0.01);
    let bar = matched(ours, theirs, 4.0 * period + 0.01);
    if !theirs.is_empty() {
        deviations.extend(ours.iter().map(|o| nearest(theirs, *o) / period));
    }
    let p = bar as f64 / ours.len().max(1) as f64;
    let r = bar as f64 / theirs.len().max(1) as f64;
    BoundScore {
        theirs: theirs.len(),
        ours: ours.len(),
        beat,
        bar,
        f_bar: if p + r > 0.0 { 2.0 * p * r / (p + r) } else { 0.0 },
    }
}

/// Pooled precision, recall and F (in %) within a beat and within a bar, the mean of the tracks'
/// F within a bar, and the median distance from each of ours to the nearest of rekordbox's.
#[derive(Clone, Copy, Default)]
struct Pooled {
    p_beat: f64,
    r_beat: f64,
    f_beat: f64,
    p_bar: f64,
    r_bar: f64,
    f_bar: f64,
    track_f_bar: f64,
    median_dev: f64,
}

fn f1(p: f64, r: f64) -> f64 {
    if p + r > 0.0 { 2.0 * p * r / (p + r) } else { 0.0 }
}

fn pooled(scores: &[BoundScore], deviations: &[f64]) -> Pooled {
    let s = |f: fn(&BoundScore) -> usize| scores.iter().map(f).sum::<usize>() as f64;
    let (theirs, ours, beat, bar) = (s(|x| x.theirs), s(|x| x.ours), s(|x| x.beat), s(|x| x.bar));
    let pct = |n: f64, of: f64| 100.0 * n / of.max(1.0);
    let (p_beat, r_beat, p_bar, r_bar) = (pct(beat, ours), pct(beat, theirs), pct(bar, ours), pct(bar, theirs));
    Pooled {
        p_beat,
        r_beat,
        f_beat: f1(p_beat, r_beat),
        p_bar,
        r_bar,
        f_bar: f1(p_bar, r_bar),
        track_f_bar: 100.0 * mean_of(scores.iter().map(|x| x.f_bar)),
        median_dev: median(deviations),
    }
}

/// A way of picking a track's phrase starts, given the track and the tracks it may learn from
/// (its training folds).
type Bounder<'a> = dyn Fn(&Track, &OnGrid, &[&Track]) -> Vec<usize> + Sync + 'a;

/// A boundary experiment: its rows' configs to choose among on the training folds (by pooled F
/// within a bar), or one.
struct BoundRow<'a> {
    name: String,
    choices: Vec<Box<Bounder<'a>>>,
}

/// How a row did: pooled over every track (each scored by the choice its training folds made), and
/// the spread of F within a bar over folds and splits.
struct BoundResult {
    name: String,
    all: Pooled,
    f_bar_sd: f64,
    /// Bar F in each fold of each split, in order, to compare rows fold by fold.
    fold_f: Vec<f64>,
    /// Per rekordbox mood.
    per_mood: [Pooled; 3],
}

fn run_bound_row(tracks: &[Track], artists: &[String], seeds: &[u64], row: &BoundRow, our_grid: bool) -> BoundResult {
    fn on(t: &Track, ours: bool) -> Option<&OnGrid> {
        if ours { t.ours.as_ref() } else { Some(&t.rb) }
    }
    let usable: Vec<usize> = (0..tracks.len()).filter(|i| on(&tracks[*i], our_grid).is_some()).collect();
    // Scores of every choice on every track, worked out once when there's nothing to learn.
    let mut all_scores: Vec<BoundScore> = Vec::new();
    let mut all_dev: Vec<f64> = Vec::new();
    let mut per_mood: [(Vec<BoundScore>, Vec<f64>); 3] = Default::default();
    let mut fold_f: Vec<f64> = Vec::new();
    for (si, seed) in seeds.iter().enumerate() {
        let of: Vec<usize> = artists.iter().map(|a| (hash(a, *seed) % FOLDS) as usize).collect();
        for k in 0..FOLDS as usize {
            let train: Vec<&Track> = usable.iter().filter(|i| of[**i] != k).map(|i| &tracks[*i]).collect();
            let test: Vec<usize> = usable.iter().copied().filter(|i| of[*i] == k).collect();
            if test.is_empty() {
                continue;
            }
            let choice = if row.choices.len() == 1 {
                0
            } else {
                // Pick on (a sample of) the training folds.
                let sample: Vec<&&Track> = train.iter().step_by(1 + train.len() / 200).collect();
                let f_of = |c: &Bounder| {
                    let scores: Vec<BoundScore> = sample
                        .iter()
                        .map(|t| {
                            let g = on(t, our_grid).unwrap();
                            let beats = c(t, g, &train);
                            score_bounds(t, &starts_secs(g, &beats), &mut Vec::new())
                        })
                        .collect();
                    pooled(&scores, &[]).f_bar
                };
                (0..row.choices.len())
                    .max_by(|a, b| f_of(&row.choices[*a]).total_cmp(&f_of(&row.choices[*b])))
                    .unwrap_or(0)
            };
            let c = &row.choices[choice];
            let mut fold_scores = Vec::new();
            for i in test {
                let t = &tracks[i];
                let g = on(t, our_grid).unwrap();
                let beats = c(t, g, &train);
                let mut dev = Vec::new();
                let s = score_bounds(t, &starts_secs(g, &beats), &mut dev);
                fold_scores.push(s);
                if si == 0 {
                    all_scores.push(s);
                    all_dev.extend(&dev);
                    per_mood[t.rb_mood].0.push(s);
                    per_mood[t.rb_mood].1.extend(&dev);
                }
            }
            fold_f.push(pooled(&fold_scores, &[]).f_bar);
        }
    }
    BoundResult {
        name: row.name.clone(),
        all: pooled(&all_scores, &all_dev),
        f_bar_sd: sd_of(&fold_f),
        fold_f,
        per_mood: [0, 1, 2].map(|m| pooled(&per_mood[m].0, &per_mood[m].1)),
    }
}

/// rekordbox's phrase lengths in `tracks` (of `mood`, or all), as a prior.
fn fitted_prior(tracks: &[&Track], mood: Option<usize>) -> Vec<f64> {
    let mut counts = vec![0usize; LONGEST + 1];
    for t in tracks.iter().filter(|t| mood.is_none_or(|m| t.rb_mood == m)) {
        for l in &t.rb_lengths {
            if (1..=LONGEST).contains(l) {
                counts[*l] += 1;
            }
        }
    }
    structure::prior_from_counts(&counts)
}

/// A prior that likes phrases of 8 and 16 bars and nothing else more than the rest.
fn prior_8_16() -> Vec<f64> {
    let mut counts = vec![1usize; LONGEST + 1];
    counts[8] = 40;
    counts[16] = 15;
    counts[4] = 10;
    structure::prior_from_counts(&counts)
}

fn every_8(g: &OnGrid) -> Vec<usize> {
    let s = &g.layout.starts;
    let mut b: Vec<usize> = s.iter().step_by(8).copied().collect();
    b.push(g.layout.end);
    b
}

// ---------------------------------------------------------------------------------------------
// Tables

struct Report {
    md: String,
}

impl Report {
    fn line(&mut self, s: &str) {
        println!("{s}");
        self.md.push_str(s);
        self.md.push('\n');
    }
}

fn mood_line(r: &mut Report, name: &str, s: &MoodScore) {
    let (a, asd) = mean_sd(&s.acc);
    let (b, bsd) = mean_sd(&s.bal);
    let (h, _) = mean_sd(&s.auc_high);
    let (m, _) = mean_sd(&s.auc_mid_low);
    let c = s.confusion;
    r.line(&format!(
        "| {name} | {a:.1} ± {asd:.1} | {b:.1} ± {bsd:.1} | {h:.3} | {m:.3} | {}/{}/{} · {}/{}/{} · {}/{}/{} |",
        c[0][0], c[0][1], c[0][2], c[1][0], c[1][1], c[1][2], c[2][0], c[2][1], c[2][2]
    ));
}

fn bound_header(r: &mut Report) {
    r.line("| method | beat P / R / F | bar P / R / F | ± F (folds) | folds better than before | track F | median dev (beats) | bar F high / mid / low |");
    r.line("|---|---|---|---|---|---|---|---|");
}

fn bound_line(r: &mut Report, b: &BoundResult, current: &[f64]) {
    let a = b.all;
    let better = b.fold_f.iter().zip(current).filter(|(x, y)| x > y).count();
    let worse = b.fold_f.iter().zip(current).filter(|(x, y)| x < y).count();
    r.line(&format!(
        "| {} | {:.1} / {:.1} / {:.1} | {:.1} / {:.1} / **{:.1}** | {:.1} | {better} ({worse} worse) of {} | {:.1} | {:.2} | {:.1} / {:.1} / {:.1} |",
        b.name,
        a.p_beat,
        a.r_beat,
        a.f_beat,
        a.p_bar,
        a.r_bar,
        a.f_bar,
        b.f_bar_sd,
        current.len(),
        a.track_f_bar,
        a.median_dev,
        b.per_mood[0].f_bar,
        b.per_mood[1].f_bar,
        b.per_mood[2].f_bar,
    ));
}

// ---------------------------------------------------------------------------------------------
// Running

fn configs_over_weights<'a>(base: Config, weights: &[f64]) -> Vec<Box<Bounder<'a>>> {
    weights
        .iter()
        .map(|w| {
            let c = Config { weight: *w, ..base.clone() };
            Box::new(move |_: &Track, g: &OnGrid, _: &[&Track]| structure::boundaries(&g.layout, &c).beats)
                as Box<Bounder>
        })
        .collect()
}

const WEIGHTS: [f64; 5] = [1.5, 3.0, 6.0, 12.0, 24.0];

fn bits(features: &[Feature]) -> u16 {
    features.iter().map(|f| f.bit()).sum()
}

fn names(features: u16) -> String {
    Feature::ALL.iter().filter(|f| features & f.bit() != 0).map(|f| f.name()).collect::<Vec<_>>().join("+")
}

fn run(list: &Path) {
    let our_grid = std::env::var_os("OUR_GRID").is_some();
    let cache = list.with_extension("cache.json");
    let tracks: Vec<Track> = if let Ok(text) = std::fs::read_to_string(&cache) {
        serde_json::from_str(&text).expect("a readable cache")
    } else {
        let pairs = read_pairs(list);
        let started = Instant::now();
        let done = AtomicUsize::new(0);
        let tracks: Vec<Track> = par_map(&pairs, &|p: &Pair| {
            let t = load(p, our_grid);
            let n = done.fetch_add(1, Ordering::Relaxed) + 1;
            if n.is_multiple_of(50) {
                eprintln!("{n} of {} ({:.0} s)", pairs.len(), started.elapsed().as_secs_f64());
            }
            t
        })
        .into_iter()
        .flatten()
        .collect();
        std::fs::write(&cache, serde_json::to_string(&tracks).expect("serialisable")).expect("a writable cache");
        tracks
    };
    let out = std::env::var_os("OUT").map_or_else(|| list.with_extension("md"), PathBuf::from);
    let mut r = Report { md: String::new() };
    let artists: Vec<String> = tracks.iter().map(|t| main_artist(&t.artist)).collect();
    let moods = [0, 1, 2].map(|m| tracks.iter().filter(|t| t.rb_mood == m).count());
    let genres: HashSet<String> = tracks.iter().map(|t| t.genre.to_lowercase()).collect();
    let distinct: HashSet<&String> = artists.iter().collect();
    let bpms: Vec<f64> = tracks.iter().map(|t| t.bpm).collect();
    r.line(&format!(
        "# Phrase experiments: {}",
        list.file_name().map_or(String::new(), |n| n.to_string_lossy().into_owned())
    ));
    r.line("");
    r.line(&format!(
        "{} tracks (high {}, mid {}, low {}), {} artists, {} genres, tempo {:.0} to {:.0} BPM (median {:.0}).",
        tracks.len(),
        moods[0],
        moods[1],
        moods[2],
        distinct.len(),
        genres.len(),
        bpms.iter().copied().fold(f64::INFINITY, f64::min),
        bpms.iter().copied().fold(0.0, f64::max),
        median(&bpms),
    ));
    let n = tracks.len().max(1) as f64;
    r.line(&format!(
        "Per track: decoding {:.0} ms, `analyse` (rekordbox's grid) {:.0} ms{}.",
        1000.0 * tracks.iter().map(|t| t.decode_secs).sum::<f64>() / n,
        1000.0 * tracks.iter().map(|t| t.analyse_secs).sum::<f64>() / n,
        if our_grid {
            format!(
                ", our grid and `analyse` on it {:.0} ms",
                1000.0 * tracks.iter().map(|t| t.grid_secs).sum::<f64>() / n
            )
        } else {
            String::new()
        },
    ));
    r.line("");

    let only = std::env::var("ONLY").unwrap_or_default();
    if only.is_empty() || only.contains("mood") {
        mood_experiments(&mut r, &tracks, &artists);
    }
    if only.is_empty() || only.contains("bound") || only.contains("cand") {
        boundary_experiments(&mut r, &tracks, &artists, our_grid);
    }
    std::fs::write(&out, &r.md).expect("a writable report");
    eprintln!("wrote {}", out.display());
}

fn mood_experiments(r: &mut Report, tracks: &[Track], artists: &[String]) {
    let started = Instant::now();
    let sigs = signals();
    let x_all: Vec<Vec<f64>> = par_map(tracks, &|t: &Track| sigs.iter().map(|s| (s.of)(t)).collect());
    let y: Vec<usize> = tracks.iter().map(|t| t.rb_mood).collect();
    let pick_seeds: Vec<u64> = (0..5).collect();
    let report_seeds: Vec<u64> = (100..110).collect();
    let steps: usize = std::env::var("STEPS").ok().and_then(|s| s.parse().ok()).unwrap_or(500);
    let cols =
        |set: &[usize]| -> Vec<Vec<f64>> { x_all.iter().map(|row| set.iter().map(|j| row[*j]).collect()).collect() };
    let score = |set: &[usize], seeds: &[u64], picker: Picker| held_out(&cols(set), &y, artists, seeds, picker, steps);
    let plain = Picker::Three { weighted: false };
    let base: Vec<usize> = (0..MOOD_FEATURES).collect();

    r.line("## Mood");
    r.line("");
    r.line("Held out by artist (5 folds by first-named artist), mean ± spread over 10 splits. Balanced is the mean of each mood's agreement. AUCs are of the held-out probabilities. Confusion is the first split's, rows rekordbox's (high · mid · low), columns ours (high/mid/low).");
    r.line("");
    r.line("| model | agree % | balanced % | AUC high v rest | AUC mid v low | confusion |");
    r.line("|---|---|---|---|---|---|");
    let all_high = MoodScore {
        acc: vec![100.0 * y.iter().filter(|v| **v == 0).count() as f64 / y.len().max(1) as f64],
        bal: vec![100.0 / 3.0],
        auc_high: vec![0.5],
        auc_mid_low: vec![0.5],
        confusion: [0, 1, 2].map(|m| [y.iter().filter(|v| **v == m).count(), 0, 0]),
    };
    mood_line(r, "every track high", &all_high);
    mood_line(r, "before (the first 11 numbers)", &score(&base[..11], &report_seeds, plain));
    mood_line(r, "the first 13 numbers (no level)", &score(&base[..13], &report_seeds, plain));
    mood_line(r, &format!("now (the {MOOD_FEATURES} numbers)"), &score(&base, &report_seeds, plain));
    mood_line(r, "now, classes weighted", &score(&base, &report_seeds, Picker::Three { weighted: true }));
    mood_line(r, "now, high against the rest first", &score(&base, &report_seeds, Picker::HighFirst));
    r.line("");

    // Each alone.
    r.line("### Each signal alone");
    r.line("");
    r.line("| signal | agree % | balanced % | AUC high v rest | AUC mid v low | confusion |");
    r.line("|---|---|---|---|---|---|");
    let alone: Vec<(usize, MoodScore)> =
        par_map(&(0..sigs.len()).collect::<Vec<_>>(), &|j: &usize| (*j, score(&[*j], &report_seeds, plain)));
    let mut alone = alone;
    alone.sort_by(|a, b| mean_sd(&b.1.bal).0.total_cmp(&mean_sd(&a.1.bal).0));
    for (j, s) in &alone {
        mood_line(r, sigs[*j].name, s);
    }
    r.line("");

    // Greedy forward selection on balanced agreement (picked on splits 0-4).
    r.line("### Greedy forward selection");
    r.line("");
    r.line("Each step adds the signal that raises balanced agreement most on splits 0-4; the row is scored on splits 100-109.");
    r.line("");
    r.line("| step | added | agree % | balanced % | AUC high v rest | AUC mid v low | confusion |");
    r.line("|---|---|---|---|---|---|---|");
    let mut chosen: Vec<usize> = Vec::new();
    let mut best_bal = 0.0;
    for step in 1..=12 {
        let candidates: Vec<usize> = (0..sigs.len()).filter(|j| !chosen.contains(j)).collect();
        let tried: Vec<(usize, f64)> = par_map(&candidates, &|j: &usize| {
            let mut set = chosen.clone();
            set.push(*j);
            (*j, mean_sd(&score(&set, &pick_seeds, plain).bal).0)
        });
        let Some((j, bal)) = tried.into_iter().max_by(|a, b| a.1.total_cmp(&b.1)) else { break };
        if bal < best_bal + 0.3 {
            break;
        }
        best_bal = bal;
        chosen.push(j);
        let s = score(&chosen, &report_seeds, plain);
        let (a, asd) = mean_sd(&s.acc);
        let (b, bsd) = mean_sd(&s.bal);
        let c = s.confusion;
        r.line(&format!(
            "| {step} | {} | {a:.1} ± {asd:.1} | {b:.1} ± {bsd:.1} | {:.3} | {:.3} | {}/{}/{} · {}/{}/{} · {}/{}/{} |",
            sigs[j].name,
            mean_sd(&s.auc_high).0,
            mean_sd(&s.auc_mid_low).0,
            c[0][0],
            c[0][1],
            c[0][2],
            c[1][0],
            c[1][1],
            c[1][2],
            c[2][0],
            c[2][1],
            c[2][2]
        ));
    }
    r.line("");

    // The chosen set with each picker, and less each one.
    r.line("### The greedy set: pickers and ablations");
    r.line("");
    r.line("| model | agree % | balanced % | AUC high v rest | AUC mid v low | confusion |");
    r.line("|---|---|---|---|---|---|");
    mood_line(r, "greedy set", &score(&chosen, &report_seeds, plain));
    mood_line(r, "greedy set, classes weighted", &score(&chosen, &report_seeds, Picker::Three { weighted: true }));
    mood_line(r, "greedy set, high against the rest first", &score(&chosen, &report_seeds, Picker::HighFirst));
    let mut with_base = base.clone();
    with_base.extend(chosen.iter().filter(|j| !base.contains(j)));
    mood_line(r, "now + greedy set", &score(&with_base, &report_seeds, plain));
    let ablations: Vec<(usize, MoodScore)> = par_map(&chosen, &|j: &usize| {
        let set: Vec<usize> = chosen.iter().copied().filter(|k| k != j).collect();
        (*j, score(&set, &report_seeds, plain))
    });
    for (j, s) in &ablations {
        mood_line(r, &format!("greedy set less {}", sigs[*j].name), s);
    }
    r.line("");

    // Greedy forward from the current 11.
    r.line(&format!("### Greedy forward selection from the {MOOD_FEATURES} numbers now"));
    r.line("");
    r.line("| step | added | agree % | balanced % | AUC high v rest | AUC mid v low | confusion |");
    r.line("|---|---|---|---|---|---|---|");
    let mut from_base = base.clone();
    let mut best_bal = mean_sd(&score(&from_base, &pick_seeds, plain).bal).0;
    for step in 1..=6 {
        let candidates: Vec<usize> = (0..sigs.len()).filter(|j| !from_base.contains(j)).collect();
        let tried: Vec<(usize, f64)> = par_map(&candidates, &|j: &usize| {
            let mut set = from_base.clone();
            set.push(*j);
            (*j, mean_sd(&score(&set, &pick_seeds, plain).bal).0)
        });
        let Some((j, bal)) = tried.into_iter().max_by(|a, b| a.1.total_cmp(&b.1)) else { break };
        if bal < best_bal + 0.3 {
            break;
        }
        best_bal = bal;
        from_base.push(j);
        let s = score(&from_base, &report_seeds, plain);
        let c = s.confusion;
        r.line(&format!(
            "| {step} | {} | {:.1} ± {:.1} | {:.1} ± {:.1} | {:.3} | {:.3} | {}/{}/{} · {}/{}/{} · {}/{}/{} |",
            sigs[j].name,
            mean_sd(&s.acc).0,
            mean_sd(&s.acc).1,
            mean_sd(&s.bal).0,
            mean_sd(&s.bal).1,
            mean_sd(&s.auc_high).0,
            mean_sd(&s.auc_mid_low).0,
            c[0][0],
            c[0][1],
            c[0][2],
            c[1][0],
            c[1][1],
            c[1][2],
            c[2][0],
            c[2][1],
            c[2][2]
        ));
    }
    r.line("");

    // Fixed candidate sets, so the same sets can be scored on every list.
    r.line("### Candidate sets");
    r.line("");
    r.line("| model | agree % | balanced % | AUC high v rest | AUC mid v low | confusion |");
    r.line("|---|---|---|---|---|---|");
    let by_name = |names: &[&str]| -> Vec<usize> {
        names
            .iter()
            .map(|n| sigs.iter().position(|s| s.name == *n).unwrap_or_else(|| panic!("no signal {n}")))
            .collect()
    };
    let current_names: Vec<&'static str> = sigs[..11].iter().map(|s| s.name).collect();
    let with = |extra: &[&'static str]| -> Vec<&'static str> {
        current_names.iter().copied().chain(extra.iter().copied()).collect()
    };
    let eight = [
        "bass band",
        "timbre 2",
        "percussive - harmonic",
        "timbre 3",
        "timbre recurrence",
        "rhythm regularity",
        "dynamics (p90-p10)",
        "kick band",
    ];
    let ten: Vec<&'static str> =
        eight.iter().copied().chain(["half-bar novelty mean", "novelty at boundaries"]).collect();
    let candidates: Vec<(String, Vec<&'static str>)> = vec![
        ("A: 8 (collection's greedy, no segmentation)".into(), eight.to_vec()),
        ("B: 10 (collection's greedy)".into(), ten.clone()),
        ("C: first 11 + timbre recurrence, hat onsets".into(), with(&["timbre recurrence", "hat onsets/beat"])),
        (
            "D: first 11 + harmonic sd, timbre spread, hat onsets".into(),
            with(&["harmonic sd", "timbre spread", "hat onsets/beat"]),
        ),
        (
            "E: first 11 + timbre 2, timbre 3, percussive - harmonic, timbre recurrence".into(),
            with(&["timbre 2", "timbre 3", "percussive - harmonic", "timbre recurrence"]),
        ),
        ("G: C + RMS level (now)".into(), with(&["timbre recurrence", "hat onsets/beat", "RMS level"])),
        ("H: first 11 + RMS level".into(), with(&["RMS level"])),
        ("I: D + RMS level".into(), with(&["harmonic sd", "timbre spread", "hat onsets/beat", "RMS level"])),
        ("J: B + RMS level".into(), ten.iter().copied().chain(["RMS level"]).collect()),
        ("F: every signal".into(), sigs.iter().map(|s| s.name).collect()),
    ];
    for (name, set) in &candidates {
        mood_line(r, name, &score(&by_name(set), &report_seeds, plain));
    }
    r.line("");

    // Every combination of the best 6 alone, of 2 to 4.
    r.line("### Small combinations of the six best alone");
    r.line("");
    r.line("| signals | agree % | balanced % | AUC high v rest | AUC mid v low | confusion |");
    r.line("|---|---|---|---|---|---|");
    let top: Vec<usize> = alone.iter().take(6).map(|(j, _)| *j).collect();
    let mut combos: Vec<Vec<usize>> = Vec::new();
    for mask in 1u32..(1 << top.len()) {
        let set: Vec<usize> = (0..top.len()).filter(|i| mask & (1 << i) != 0).map(|i| top[i]).collect();
        if (2..=4).contains(&set.len()) {
            combos.push(set);
        }
    }
    let mut combo_scores: Vec<(Vec<usize>, MoodScore)> =
        par_map(&combos, &|set: &Vec<usize>| (set.clone(), score(set, &pick_seeds, plain)));
    combo_scores.sort_by(|a, b| mean_sd(&b.1.bal).0.total_cmp(&mean_sd(&a.1.bal).0));
    for (set, _) in combo_scores.iter().take(5) {
        let label = set.iter().map(|j| sigs[*j].name).collect::<Vec<_>>().join(" + ");
        mood_line(r, &label, &score(set, &report_seeds, plain));
    }
    r.line("");
    let names: Vec<&str> = chosen.iter().map(|j| sigs[*j].name).collect();
    eprintln!("mood experiments: {:.0} s; greedy set: {}", started.elapsed().as_secs_f64(), names.join(", "));
}

fn boundary_experiments(r: &mut Report, tracks: &[Track], artists: &[String], our_grid: bool) {
    let started = Instant::now();
    let seeds: Vec<u64> = (0..3).collect();
    let halves: Vec<Feature> = Feature::ALL.iter().copied().filter(|f| *f != Feature::Bars).collect();
    let all_halves = bits(&halves);
    let lengths = |features: u16| Config { features, ..Config::bars_only() };
    let zehren = Config {
        features: all_halves,
        method: Method::Peaks,
        lattice: 1.0,
        salience: 0.1,
        peak_within: 8,
        peak_share: 0.1,
        snap: true,
        ..Config::bars_only()
    };
    let fixed = |name: &str, c: Config| BoundRow {
        name: name.into(),
        choices: vec![Box::new(move |_: &Track, g: &OnGrid, _: &[&Track]| structure::boundaries(&g.layout, &c).beats)],
    };
    let weighted = |name: String, c: Config| BoundRow { name, choices: configs_over_weights(c, &WEIGHTS) };
    let current_on = |grid: bool| run_bound_row(tracks, artists, &seeds, &fixed("", Config::bars_only()), grid).fold_f;
    let current_rb = current_on(false);
    let current_ours = if our_grid { current_on(true) } else { Vec::new() };
    let run_rows = |r: &mut Report, rows: Vec<BoundRow>, grid: bool| -> Vec<BoundResult> {
        let results: Vec<BoundResult> =
            par_map(&rows, &|row: &BoundRow| run_bound_row(tracks, artists, &seeds, row, grid));
        bound_header(r);
        for b in &results {
            bound_line(r, b, if grid { &current_ours } else { &current_rb });
        }
        r.line("");
        results
    };

    r.line("## Phrase boundaries");
    r.line("");
    r.line("rekordbox's phrase starts after the first, matched one to one with ours (nearest first) within a beat and within a bar of rekordbox's grid. P/R/F pooled over tracks (first split); ± is the spread of bar F over 5 folds × 3 splits; track F is the mean of each track's bar F; median dev is from each of ours to the nearest of rekordbox's, in beats. Rows marked (w) pick the novelty's weight from 1.5, 3, 6, 12, 24 on the training folds.");
    r.line("");
    // Fixed candidates, the same on every list, at each weight.
    r.line("### Candidates (lengths prior)");
    r.line("");
    let cands: Vec<(&str, u16)> = vec![
        ("bars' novelty", Feature::Bars.bit()),
        ("timbre", Feature::Timbre.bit()),
        ("percussive+timbre", bits(&[Feature::Percussive, Feature::Timbre])),
        ("percussive+timbre+bars", bits(&[Feature::Percussive, Feature::Timbre, Feature::Bars])),
        ("hat+timbre+bars", bits(&[Feature::Hat, Feature::Timbre, Feature::Bars])),
        ("timbre+bars", bits(&[Feature::Timbre, Feature::Bars])),
    ];
    let mut rows = Vec::new();
    for (name, f) in &cands {
        rows.push(weighted(format!("{name} (w)"), lengths(*f)));
        for w in [1.0, 1.5, 2.0, 3.0, 6.0] {
            rows.push(fixed(&format!("{name}, weight {w}"), Config { weight: w, ..lengths(*f) }));
        }
    }
    run_rows(r, rows, false);
    if our_grid {
        r.line("On our grid:");
        r.line("");
        let rows: Vec<BoundRow> = cands
            .iter()
            .flat_map(|(name, f)| {
                [1.5, 3.0, 6.0].map(|w| fixed(&format!("{name}, weight {w}"), Config { weight: w, ..lengths(*f) }))
            })
            .collect();
        run_rows(r, rows, true);
    }
    if std::env::var("ONLY").is_ok_and(|o| o.contains("cand")) {
        return;
    }

    r.line("### Baselines and each feature's novelty alone (lengths prior, rekordbox's grid)");
    r.line("");
    let mut rows = vec![
        BoundRow {
            name: "a phrase every 8 bars".into(),
            choices: vec![Box::new(|_: &Track, g: &OnGrid, _: &[&Track]| every_8(g))],
        },
        fixed("before (bars' novelty, weight 3)", Config::bars_only()),
        fixed("now (percussive + timbre + bars, weight 1.5)", Config::default()),
        weighted("bars' novelty (w)".into(), lengths(Feature::Bars.bit())),
    ];
    for f in &halves {
        rows.push(weighted(format!("{} alone (w)", f.name()), lengths(f.bit())));
    }
    rows.push(weighted("all half-bar features (w)".into(), lengths(all_halves)));
    rows.push(weighted("all half-bar features + bars (w)".into(), lengths(all_halves | Feature::Bars.bit())));
    let single = run_rows(r, rows, false);

    // Greedy forward selection over features with the lengths prior.
    r.line("### Greedy forward selection of features (lengths prior, weight picked held out)");
    r.line("");
    let mut chosen: u16 = 0;
    let mut best = 0.0;
    let mut greedy_rows = Vec::new();
    loop {
        let candidates: Vec<Feature> = Feature::ALL.iter().copied().filter(|f| chosen & f.bit() == 0).collect();
        if candidates.is_empty() {
            break;
        }
        let tried: Vec<(Feature, f64)> = par_map(&candidates, &|f: &Feature| {
            let row = weighted(String::new(), lengths(chosen | f.bit()));
            (*f, run_bound_row(tracks, artists, &[0], &row, false).all.f_bar)
        });
        let Some((f, fbar)) = tried.into_iter().max_by(|a, b| a.1.total_cmp(&b.1)) else { break };
        if fbar < best + 0.2 {
            break;
        }
        best = fbar;
        chosen |= f.bit();
        greedy_rows.push(weighted(format!("+ {} = {} (w)", f.name(), names(chosen)), lengths(chosen)));
    }
    let greedy_results = run_rows(r, greedy_rows, false);
    let best_features = chosen;

    // Ablations: the chosen set less each.
    r.line("### Ablations: the greedy set less each feature");
    r.line("");
    let ablations: Vec<BoundRow> = Feature::ALL
        .iter()
        .filter(|f| best_features & f.bit() != 0 && best_features != f.bit())
        .map(|f| weighted(format!("less {} (w)", f.name()), lengths(best_features & !f.bit())))
        .collect();
    run_rows(r, ablations, false);

    // Kernel width, lattice, salience, pickups, priors on the greedy set.
    r.line("### Pieces of the method on the greedy set (lengths prior)");
    r.line("");
    let best_cfg = lengths(best_features);
    let mut piece_rows = vec![weighted("greedy set (w)".into(), best_cfg.clone())];
    for w in WEIGHTS {
        piece_rows.push(fixed(&format!("greedy set, weight {w}"), Config { weight: w, ..best_cfg.clone() }));
    }
    for hw in [4usize, 16] {
        piece_rows.push(weighted(
            format!("kernel {} bars either side (w)", hw / 2),
            Config { half_width: hw, ..best_cfg.clone() },
        ));
    }
    for lattice in [0.5, 1.0, 2.0] {
        piece_rows.push(weighted(format!("4-bar lattice bonus {lattice} (w)"), Config { lattice, ..best_cfg.clone() }));
    }
    for salience in [1.0, 3.0] {
        piece_rows.push(weighted(format!("salience weight {salience} (w)"), Config { salience, ..best_cfg.clone() }));
    }
    for pickup in [1.5, 2.5] {
        piece_rows.push(weighted(format!("beat-4 pickups at {pickup}× (w)"), Config { pickup, ..best_cfg.clone() }));
    }
    run_rows(r, piece_rows, false);

    // Priors.
    r.line("### Length priors on the greedy set");
    r.line("");
    let prior_row = |name: &str, prior_of: &'static (dyn Fn(&Track, &[&Track]) -> Vec<f64> + Sync)| -> BoundRow {
        let base = best_cfg.clone();
        BoundRow {
            name: name.into(),
            choices: WEIGHTS
                .iter()
                .map(|w| {
                    let c = Config { weight: *w, ..base.clone() };
                    Box::new(move |t: &Track, g: &OnGrid, train: &[&Track]| {
                        let c = Config { prior: prior_of(t, train), ..c.clone() };
                        structure::boundaries(&g.layout, &c).beats
                    }) as Box<Bounder>
                })
                .collect(),
        }
    };
    let prior_rows = vec![
        prior_row("built-in prior (whole library) (w)", &|_, _| structure::global_prior()),
        prior_row("prior fitted to the training folds (w)", &|_, train| fitted_prior(train, None)),
        prior_row("flat prior (w)", &|_, _| vec![-(LONGEST as f64).ln(); LONGEST + 1]),
        prior_row("8 and 16 (and 4) only (w)", &|_, _| prior_8_16()),
        prior_row("per mood, told rekordbox's mood (w)", &|t, train| fitted_prior(train, Some(t.rb_mood))),
    ];
    run_rows(r, prior_rows, false);

    // Zehren's peak picking and its pieces.
    r.line("### Peak picking (Zehren et al.) and its pieces, all half-bar features");
    r.line("");
    let z = |name: &str, c: Config| fixed(name, c);
    let zrows = vec![
        z("peaks, lattice, salience 0.1, on bars (Zehren)", zehren.clone()),
        z("  no lattice", Config { lattice: 0.0, ..zehren.clone() }),
        z("  no salience filter", Config { salience: 0.0, ..zehren.clone() }),
        z("  not snapped to bars", Config { snap: false, ..zehren.clone() }),
        z("  peaks within 2 bars", Config { peak_within: 4, ..zehren.clone() }),
        z("  share 0.3 of the largest", Config { peak_share: 0.3, ..zehren.clone() }),
        z("  greedy set's features", Config { features: best_features, ..zehren.clone() }),
        z("  kernel 8 bars either side", Config { half_width: 16, ..zehren.clone() }),
    ];
    run_rows(r, zrows, false);

    // Our grid.
    if our_grid {
        r.line("### On our own grid");
        r.line("");
        let rows = vec![
            BoundRow {
                name: "a phrase every 8 bars".into(),
                choices: vec![Box::new(|_: &Track, g: &OnGrid, _: &[&Track]| every_8(g))],
            },
            fixed("before (bars' novelty, weight 3)", Config::bars_only()),
            fixed("now (percussive + timbre + bars, weight 1.5)", Config::default()),
            weighted("greedy set (w)".into(), best_cfg.clone()),
            fixed("peaks (Zehren)", zehren.clone()),
        ];
        run_rows(r, rows, true);
    }
    let _ = (single, greedy_results);
    eprintln!(
        "boundary experiments: {:.0} s; greedy features: {}",
        started.elapsed().as_secs_f64(),
        names(best_features)
    );
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("curate") => curate(Path::new(&args[2]), Path::new(&args[3])),
        Some("run") => run(Path::new(&args[2])),
        _ => eprintln!("usage: phrase_experiments curate PAIRS.tsv OUT.tsv | run LIST.tsv"),
    }
}
