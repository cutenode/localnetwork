//! Scores the phrases and mood `phrases` works out against the ones rekordbox made for the same
//! tracks (`PSSI`, in its `.EXT` files).
//!
//! ```sh
//! cargo run --release -p loclib-analysis --example phrases_vs_rekordbox -- PAIRS.tsv > rows.tsv
//! ```
//!
//! Each line of `PAIRS.tsv` is an `ANLZ0000.DAT` and its audio file, tab-separated, as for the
//! `grid_vs_rekordbox` example, optionally followed by a title, a genre and an artist for the
//! rows; the `.EXT` beside the `.DAT` holds the phrases. Each track is scored twice: on rekordbox's own beat
//! grid, so the grid's mistakes don't count against the phrases, and on the grid `analyze` works
//! out. A row for each track goes to stdout and the summary to stderr. `THREADS` sets how many run
//! at once, `LIMIT` scores only the first that many pairs, and `RB_GRID_ONLY=1` skips working out
//! our own grid (the slow part).
//!
//! `FIT=crates/loclib-analysis/src/phrases/model.rs` (from the repository root) fits the models
//! `phrases` names phrases and picks moods with to the tracks instead, and writes them there.
//! To score models on tracks they weren't fitted to, run it twice with `HOLDOUT=1`: once with
//! `FIT=` to fit to every other track, then without `FIT` to score the rest. `HOLDOUT=1` alone
//! scores the committed models on the held-out half, which they were fitted to. Put the committed
//! models back afterwards with `git checkout crates/loclib-analysis/src/phrases/model.rs`.
//!
//! The mood is also scored held out by artist: the tracks are split into 5 folds by artist (the
//! first named), and each fold's moods are picked by a model fitted to the other four, so neither
//! the track nor its artist's other tracks were fitted to. That's done over 5 different splits and
//! averaged, and reported as agreement and as the mean of each mood's agreement (balanced: with
//! rekordbox's moods mostly high, calling every track high agrees often but scores 33%).
//! `MOOD_COLUMNS=9` scores only the model's first 9 numbers, as it was before the last 2.
//!
//! A boundary (where a phrase other than the first starts) is found when one of ours is within a
//! beat, or a bar, of rekordbox's, each matched once. Labels are compared bar by bar (rekordbox's
//! bars), once with the mood worked out and once told rekordbox's, so a wrong mood doesn't take
//! the labels with it; "verse" counts any verse number as the same.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

use loclib_analysis::phrases::{MOOD_FEATURES, SEGMENT_FEATURES, phrases, training_rows};
use loclib_analysis::{Grid, RATE};
use loclib_anlz::{beat_grid, song_structure};
use loclib_model::analysis::{Beat, Mood, Phrase, PhraseKind, SongStructure};
use loclib_progress::Ctx;

/// How one track's phrases compare on one grid.
#[derive(Debug, Default, Clone, Copy)]
struct Score {
    /// rekordbox's boundaries, ours, and ours within a beat and a bar of one of its.
    theirs: usize,
    ours: usize,
    beat: usize,
    bar: usize,
    /// rekordbox's bars, those whose label (told rekordbox's mood) is its, and counting any verse
    /// as any other.
    bars: usize,
    same: usize,
    same_coarse: usize,
    /// The same, with the mood worked out.
    worked_same: usize,
    worked_same_coarse: usize,
    /// Boundaries matched within a bar whose phrases' labels (told rekordbox's mood) agree.
    matched_same: usize,
    /// Seconds working out the phrases (and the grid, on ours).
    secs: f64,
}

impl std::ops::AddAssign for Score {
    fn add_assign(&mut self, o: Score) {
        self.theirs += o.theirs;
        self.ours += o.ours;
        self.beat += o.beat;
        self.bar += o.bar;
        self.bars += o.bars;
        self.same += o.same;
        self.same_coarse += o.same_coarse;
        self.worked_same += o.worked_same;
        self.worked_same_coarse += o.worked_same_coarse;
        self.matched_same += o.matched_same;
        self.secs += o.secs;
    }
}

struct Row {
    title: String,
    genre: String,
    artist: String,
    rb_mood: Mood,
    /// What the mood model is worked out from, on rekordbox's grid.
    mood_features: [f64; MOOD_FEATURES],
    /// The mood worked out, on rekordbox's grid.
    mood: Mood,
    rb_grid: Score,
    /// A phrase every 8 bars from the first beat, on rekordbox's grid: what to beat.
    every_8: Score,
    our_grid: Option<Score>,
    decode_secs: f64,
}

/// A structure's phrases as (start, end, kind), in seconds on the grid `beats` it counts at
/// `scale` beats a beat.
fn spans(s: &SongStructure, beats: &[Beat], scale: usize) -> Vec<(f64, f64, PhraseKind)> {
    let period = beats.windows(2).last().map_or(0.5, |w| f64::from(w[1].time_ms - w[0].time_ms) / 1000.0);
    let at = |beat: u16| {
        let i = SongStructure::grid_index(beat, scale);
        beats.get(i).map_or_else(
            || f64::from(beats.last().map_or(0, |b| b.time_ms)) / 1000.0 + (i + 1 - beats.len()) as f64 * period,
            |b| f64::from(b.time_ms) / 1000.0,
        )
    };
    s.phrases.iter().map(|p| (at(p.start_beat), at(p.end_beat), p.kind)).collect()
}

fn kind_at(spans: &[(f64, f64, PhraseKind)], t: f64) -> Option<PhraseKind> {
    spans.iter().find(|(a, b, _)| (*a..*b).contains(&t)).map(|s| s.2)
}

fn coarse(k: PhraseKind) -> PhraseKind {
    if let PhraseKind::Verse(_) = k { PhraseKind::Verse(1) } else { k }
}

/// Matches `ours` to `theirs` (sorted times) within `tol` seconds, each once, nearest first; the
/// pairs matched.
fn matches(ours: &[f64], theirs: &[f64], tol: f64) -> Vec<(usize, usize)> {
    let mut pairs: Vec<(f64, usize, usize)> = Vec::new();
    for (i, o) in ours.iter().enumerate() {
        for (j, t) in theirs.iter().enumerate() {
            if (o - t).abs() <= tol {
                pairs.push(((o - t).abs(), i, j));
            }
        }
    }
    pairs.sort_by(|a, b| a.0.total_cmp(&b.0));
    let (mut used_o, mut used_t) = (vec![false; ours.len()], vec![false; theirs.len()]);
    let mut out = Vec::new();
    for (_, i, j) in pairs {
        if !used_o[i] && !used_t[j] {
            (used_o[i], used_t[j]) = (true, true);
            out.push((i, j));
        }
    }
    out
}

/// `ours` (and `labelled`, the same told rekordbox's mood), on grid `beats`, against `rb` on its
/// grid `rb_beats` at `scale`.
fn compare(
    ours: &SongStructure,
    labelled: &SongStructure,
    beats: &[Beat],
    rb: &SongStructure,
    rb_beats: &[Beat],
    scale: usize,
) -> Score {
    let theirs = spans(rb, rb_beats, scale);
    let mine = spans(ours, beats, 1);
    let told = spans(labelled, beats, 1);
    let period = 60.0 / rb_beats[0].bpm;
    let starts = |s: &[(f64, f64, PhraseKind)]| s.iter().skip(1).map(|p| p.0).collect::<Vec<_>>();
    let (t_starts, o_starts) = (starts(&theirs), starts(&mine));
    let by_bar = matches(&o_starts, &t_starts, 4.0 * period + 0.01);
    let matched_same = by_bar.iter().filter(|(i, j)| told[i + 1].2 == theirs[j + 1].2).count();
    let mut score = Score {
        theirs: t_starts.len(),
        ours: o_starts.len(),
        beat: matches(&o_starts, &t_starts, period + 0.01).len(),
        bar: by_bar.len(),
        matched_same,
        ..Score::default()
    };
    let (from, to) = (theirs[0].0, theirs[theirs.len() - 1].1);
    let mut t = from + 2.0 * period;
    while t < to {
        // Told rekordbox's mood or not, the phrases start in the same places.
        if let (Some(a), Some(b), Some(w)) = (kind_at(&theirs, t), kind_at(&told, t), kind_at(&mine, t)) {
            score.bars += 1;
            score.same += usize::from(a == b);
            score.same_coarse += usize::from(coarse(a) == coarse(b));
            score.worked_same += usize::from(a == w);
            score.worked_same_coarse += usize::from(coarse(a) == coarse(w));
        }
        t += 4.0 * period;
    }
    score
}

fn score(dat: &Path, audio: &Path, title: &str, genre: &str, artist: &str) -> Option<Row> {
    let rb_beats = beat_grid(&std::fs::read(dat).ok()?).ok()?;
    let rb = song_structure(&std::fs::read(dat.with_extension("EXT")).ok()?).ok()??;
    if rb_beats.len() < 32 || rb.phrases.is_empty() {
        return None;
    }
    let scale = rb.beat_scale(rb_beats.len());
    let started = Instant::now();
    let mut mono = Vec::new();
    let format = loclib_audio::decode(audio, RATE, &Ctx::silent(), &mut |s: &[f32]| mono.extend_from_slice(s)).ok()?;
    let decode_secs = started.elapsed().as_secs_f64();

    let started = Instant::now();
    let ours = phrases(&mono, &rb_beats, None)?;
    let secs = started.elapsed().as_secs_f64();
    let labelled = phrases(&mono, &rb_beats, Some(rb.mood))?;
    let mut rb_grid = compare(&ours, &labelled, &rb_beats, &rb, &rb_beats, scale);
    rb_grid.secs = secs;
    let mood_features = training_rows(&mono, &rb_beats, &[0])?.mood;

    let every_8 = every_8_bars(&rb_beats, rb.mood);
    let every_8 = compare(&every_8, &every_8, &rb_beats, &rb, &rb_beats, scale);

    let started = Instant::now();
    let lead_in = loclib_audio::lame_frame_secs(audio).unwrap_or(0.0);
    let our_grid = if std::env::var_os("RB_GRID_ONLY").is_some() {
        None
    } else {
        Grid::of(&mono, lead_in).and_then(|grid| {
            let beats = grid.beats(format.duration_secs);
            let mine = phrases(&mono, &beats, None)?;
            let secs = started.elapsed().as_secs_f64();
            let labelled = phrases(&mono, &beats, Some(rb.mood))?;
            let mut s = compare(&mine, &labelled, &beats, &rb, &rb_beats, scale);
            s.secs = secs;
            Some(s)
        })
    };
    Some(Row {
        title: title.into(),
        genre: genre.into(),
        artist: artist.into(),
        rb_mood: rb.mood,
        mood_features,
        mood: ours.mood,
        rb_grid,
        every_8,
        our_grid,
        decode_secs,
    })
}

/// A phrase every 8 bars of `beats` from the first beat, all choruses but the intro and outro.
fn every_8_bars(beats: &[Beat], mood: Mood) -> SongStructure {
    let starts: Vec<usize> =
        std::iter::once(0).chain((1..beats.len()).filter(|i| beats[*i].beat_number == 1)).step_by(8).collect();
    let n = starts.len();
    let phrases = starts
        .iter()
        .enumerate()
        .map(|(i, s)| Phrase {
            kind: if i == 0 {
                PhraseKind::Intro
            } else if i + 1 == n {
                PhraseKind::Outro
            } else {
                PhraseKind::Chorus
            },
            start_beat: (s + 1) as u16,
            end_beat: starts.get(i + 1).map_or(beats.len() + 1, |e| e + 1) as u16,
            fill_beat: None,
        })
        .collect();
    SongStructure { mood, phrases }
}

/// What one track gives the models to fit: each segment's numbers with its kind's class (see
/// `classes`), and the track's numbers with its mood.
struct Training {
    high: bool,
    segments: Vec<(Vec<f64>, usize)>,
    mood: (Vec<f64>, usize),
}

/// The class of `kind` in a track of `mood`, as the models number them.
fn class(mood: Mood, kind: PhraseKind) -> Option<usize> {
    match (mood, kind) {
        (_, PhraseKind::Intro) => Some(0),
        (Mood::High, PhraseKind::Up) | (Mood::Mid | Mood::Low, PhraseKind::Verse(_)) => Some(1),
        (Mood::High, PhraseKind::Down) | (Mood::Mid | Mood::Low, PhraseKind::Bridge) => Some(2),
        (_, PhraseKind::Chorus) => Some(3),
        (_, PhraseKind::Outro) => Some(4),
        _ => None,
    }
}

fn mood_class(m: Mood) -> usize {
    match m {
        Mood::High => 0,
        Mood::Mid => 1,
        Mood::Low => 2,
    }
}

fn training(dat: &Path, audio: &Path) -> Option<Training> {
    let rb_beats = beat_grid(&std::fs::read(dat).ok()?).ok()?;
    let rb = song_structure(&std::fs::read(dat.with_extension("EXT")).ok()?).ok()??;
    if rb_beats.len() < 32 || rb.phrases.is_empty() {
        return None;
    }
    let scale = rb.beat_scale(rb_beats.len());
    let mut mono = Vec::new();
    loclib_audio::decode(audio, RATE, &Ctx::silent(), &mut |s: &[f32]| mono.extend_from_slice(s)).ok()?;
    let starts: Vec<usize> = rb.phrases.iter().map(|p| SongStructure::grid_index(p.start_beat, scale)).collect();
    let rows = training_rows(&mono, &rb_beats, &starts)?;
    let mood = rows.mood;
    let segments = rows
        .segments
        .into_iter()
        .filter_map(|(i, r)| Some((r.to_vec(), class(rb.mood, rb.phrases[i].kind)?)))
        .collect();
    Some(Training { high: rb.mood == Mood::High, segments, mood: (mood.to_vec(), mood_class(rb.mood)) })
}

/// A multinomial logistic regression of `rows` into `k` classes, the numbers standardized: their
/// means, spreads, the classes' biases and the numbers' weights.
struct Fitted {
    mean: Vec<f64>,
    sd: Vec<f64>,
    bias: Vec<f64>,
    weights: Vec<Vec<f64>>,
}

fn fit(rows: &[(Vec<f64>, usize)], k: usize, steps: usize) -> Fitted {
    let f = rows.first().map_or(0, |r| r.0.len());
    let n = rows.len().max(1) as f64;
    let mean: Vec<f64> = (0..f).map(|j| rows.iter().map(|r| r.0[j]).sum::<f64>() / n).collect();
    let sd: Vec<f64> =
        (0..f).map(|j| (rows.iter().map(|r| (r.0[j] - mean[j]).powi(2)).sum::<f64>() / n).sqrt() + 1e-9).collect();
    let x: Vec<Vec<f64>> = rows.iter().map(|r| (0..f).map(|j| (r.0[j] - mean[j]) / sd[j]).collect()).collect();
    // Gradient descent on the mean cross-entropy, with a little L2 on the weights.
    let (rate, l2) = (0.5, 1.0);
    let mut w = vec![vec![0.0; k]; f + 1];
    for _ in 0..steps {
        let mut grad = vec![vec![0.0; k]; f + 1];
        for (xi, (_, y)) in x.iter().zip(rows) {
            let mut z: Vec<f64> =
                (0..k).map(|c| w[0][c] + xi.iter().zip(&w[1..]).map(|(v, wj)| v * wj[c]).sum::<f64>()).collect();
            let top = z.iter().copied().fold(f64::NEG_INFINITY, f64::max);
            let sum: f64 = z
                .iter_mut()
                .map(|v| {
                    *v = (*v - top).exp();
                    *v
                })
                .sum();
            for c in 0..k {
                let err = z[c] / sum - f64::from(u8::from(c == *y));
                grad[0][c] += err;
                for (g, v) in grad[1..].iter_mut().zip(xi) {
                    g[c] += err * v;
                }
            }
        }
        for (j, (wj, gj)) in w.iter_mut().zip(&grad).enumerate() {
            for (wc, gc) in wj.iter_mut().zip(gj) {
                let decay = if j == 0 { 0.0 } else { l2 * *wc };
                *wc -= rate * (gc + decay) / n;
            }
        }
    }
    Fitted { mean, sd, bias: w[0].clone(), weights: w[1..].to_vec() }
}

/// The likeliest class of `x` for `m`.
fn predict(m: &Fitted, x: &[f64]) -> usize {
    let score = |c: usize| {
        m.bias[c] + x.iter().enumerate().map(|(j, v)| (v - m.mean[j]) / m.sd[j] * m.weights[j][c]).sum::<f64>()
    };
    (0..m.bias.len()).max_by(|a, b| score(*a).total_cmp(&score(*b))).unwrap_or(0)
}

/// The first artist an artist field names, in lower case, so "A feat. B" and "A & C" are A's.
fn main_artist(artist: &str) -> String {
    let lower = artist.to_lowercase();
    let cut = [",", "&", " feat", " ft.", " x ", " vs", "/"].iter().filter_map(|s| lower.find(s)).min();
    lower[..cut.unwrap_or(lower.len())].trim().to_string()
}

/// Which of `folds` an artist is in, for the split numbered `seed` (FNV-1a, so it's the same on
/// every run).
fn fold(artist: &str, seed: u64, folds: u64) -> usize {
    let hash = artist
        .bytes()
        .chain(seed.to_le_bytes())
        .fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3));
    (hash % folds) as usize
}

/// How often `picked` is `truth`, and the mean over the classes of how often it is for each.
fn agreement(confusion: &[[usize; 3]; 3]) -> (f64, f64) {
    let all: usize = confusion.iter().flatten().sum();
    let right: usize = (0..3).map(|c| confusion[c][c]).sum();
    let present: Vec<usize> = (0..3).filter(|c| confusion[*c].iter().sum::<usize>() > 0).collect();
    let balanced = present.iter().map(|c| pct(confusion[*c][*c], confusion[*c].iter().sum())).sum::<f64>()
        / present.len().max(1) as f64;
    (pct(right, all), balanced)
}

/// Picks each row's mood with a model fitted to the other folds' (by artist), over `splits`
/// splits, on the first `columns` numbers: each split's confusion (rows rekordbox's).
fn held_out_moods(rows: &[Row], splits: u64, columns: usize) -> Vec<[[usize; 3]; 3]> {
    const FOLDS: u64 = 5;
    let artists: Vec<String> = rows.iter().map(|r| main_artist(&r.artist)).collect();
    (0..splits)
        .map(|seed| {
            let mut confusion = [[0usize; 3]; 3];
            let of: Vec<usize> = artists.iter().map(|a| fold(a, seed, FOLDS)).collect();
            for k in 0..FOLDS as usize {
                let train: Vec<(Vec<f64>, usize)> = rows
                    .iter()
                    .zip(&of)
                    .filter(|(_, f)| **f != k)
                    .map(|(r, _)| (r.mood_features[..columns].to_vec(), mood_class(r.rb_mood)))
                    .collect();
                if train.is_empty() {
                    continue;
                }
                let model = fit(&train, 3, 2000);
                for (r, _) in rows.iter().zip(&of).filter(|(_, f)| **f == k) {
                    confusion[mood_class(r.rb_mood)][predict(&model, &r.mood_features[..columns])] += 1;
                }
            }
            confusion
        })
        .collect()
}

fn print_confusion(name: &str, confusion: &[[usize; 3]; 3]) {
    let (a, b) = agreement(confusion);
    eprintln!("{name}: {a:.1}% agree, {b:.1}% balanced (rows rekordbox's, columns ours: high mid low)");
    for (m, c) in ["high", "mid", "low"].iter().zip(confusion) {
        eprintln!("  {m:<5} {:>4} {:>4} {:>4}", c[0], c[1], c[2]);
    }
}

fn list(v: &[f64]) -> String {
    format!("[{}]", v.iter().map(|x| format!("{x:.6}")).collect::<Vec<_>>().join(", "))
}

fn model_source(name: &str, doc: &str, ty: &str, classes: &str, m: &Fitted) -> String {
    let weights: Vec<String> = m.weights.iter().map(|w| format!("        {},\n", list(w))).collect();
    format!(
        "/// {doc}\n#[rustfmt::skip]\npub const {name}: {ty} = Linear {{\n    classes: {classes},\n    mean: {},\n    sd: {},\n    bias: {},\n    weights: [\n{}    ],\n}};\n",
        list(&m.mean),
        list(&m.sd),
        list(&m.bias),
        weights.concat(),
    )
}

/// Fits the models to `tracks` and writes them to `out`.
fn fit_models(tracks: &[Pair], threads: usize, out: &Path) {
    let (next, all) = (AtomicUsize::new(0), Mutex::new(Vec::new()));
    std::thread::scope(|s| {
        for _ in 0..threads {
            s.spawn(|| {
                while let Some((dat, audio, _, _, _)) = tracks.get(next.fetch_add(1, Ordering::Relaxed)) {
                    if let Some(t) = training(dat, audio) {
                        all.lock().unwrap().push(t);
                    }
                }
            });
        }
    });
    let all = all.into_inner().unwrap();
    let segments = |high: bool| -> Vec<(Vec<f64>, usize)> {
        all.iter().filter(|t| t.high == high).flat_map(|t| t.segments.iter().cloned()).collect()
    };
    let moods: Vec<(Vec<f64>, usize)> = all.iter().map(|t| t.mood.clone()).collect();
    eprintln!("fitting to {} tracks", all.len());
    let header = std::fs::read_to_string(out).unwrap_or_default();
    let keep = header.find("/// Names a high-mood").map_or(header.as_str(), |i| &header[..i]);
    let source = [
        keep.to_string(),
        model_source(
            "HIGH_KINDS",
            "Names a high-mood track's phrases.",
            &format!("Linear<{SEGMENT_FEATURES}, 5, PhraseKind>"),
            "HIGH",
            &fit(&segments(true), 5, 300),
        ),
        model_source(
            "OTHER_KINDS",
            "Names a mid- or low-mood track's phrases (any verse as verse 1).",
            &format!("Linear<{SEGMENT_FEATURES}, 5, PhraseKind>"),
            "OTHER",
            &fit(&segments(false), 5, 300),
        ),
        model_source(
            "MOOD",
            "Picks a track's mood.",
            &format!("Linear<{MOOD_FEATURES}, 3, Mood>"),
            "[Mood::High, Mood::Mid, Mood::Low]",
            &fit(&moods, 3, 2000),
        ),
    ]
    .concat();
    std::fs::write(out, source).expect("writable model");
}

fn pct(n: usize, of: usize) -> f64 {
    100.0 * n as f64 / of.max(1) as f64
}

fn summary(name: &str, s: &Score, tracks: usize) {
    let (p, r) = (pct(s.bar, s.ours), pct(s.bar, s.theirs));
    let f = if p + r > 0.0 { 2.0 * p * r / (p + r) } else { 0.0 };
    eprintln!(
        "{name:<14} {tracks:>4}  beat P {:>5.1} R {:>5.1} | bar P {p:>5.1} R {r:>5.1} F {f:>5.1} | labels {:>5.1} (verse {:>5.1}), mood worked out {:>5.1} (verse {:>5.1}) matched {:>5.1} | {:>4.0} ms",
        pct(s.beat, s.ours),
        pct(s.beat, s.theirs),
        pct(s.same, s.bars),
        pct(s.same_coarse, s.bars),
        pct(s.worked_same, s.bars),
        pct(s.worked_same_coarse, s.bars),
        pct(s.matched_same, s.bar),
        1000.0 * s.secs / tracks.max(1) as f64,
    );
}

fn mood_name(m: Mood) -> &'static str {
    match m {
        Mood::High => "high",
        Mood::Mid => "mid",
        Mood::Low => "low",
    }
}

/// A line of `PAIRS.tsv`: the `.DAT`, the audio, the title, the genre and the artist.
type Pair = (PathBuf, PathBuf, String, String, String);

fn main() {
    let pairs = std::fs::read_to_string(std::env::args().nth(1).expect("a PAIRS.tsv")).expect("readable pairs");
    let tracks: Vec<Pair> = pairs
        .lines()
        .filter_map(|l| {
            let mut f = l.split('\t');
            let (dat, audio) = (f.next()?, f.next()?);
            let mut rest = || f.next().unwrap_or_default().to_string();
            let (title, genre, artist) = (rest(), rest(), rest());
            Some((dat.into(), audio.into(), title, genre, artist))
        })
        .collect();
    let limit = std::env::var("LIMIT").ok().and_then(|t| t.parse().ok()).unwrap_or(usize::MAX);
    let tracks = &tracks[..tracks.len().min(limit)];
    let threads = std::env::var("THREADS")
        .ok()
        .and_then(|t| t.parse().ok())
        .unwrap_or_else(|| std::thread::available_parallelism().map_or(4, |n| n.get()));
    let holdout = std::env::var_os("HOLDOUT").is_some();
    let half = |odd: usize| tracks.iter().skip(odd).step_by(2).cloned().collect::<Vec<_>>();
    if let Some(out) = std::env::var_os("FIT") {
        let fitted_to = if holdout { half(0) } else { tracks.to_vec() };
        fit_models(&fitted_to, threads, Path::new(&out));
        return;
    }
    let held = half(1);
    let tracks = if holdout { &held[..] } else { tracks };
    let (next, rows) = (AtomicUsize::new(0), Mutex::new(Vec::new()));
    std::thread::scope(|s| {
        for _ in 0..threads {
            s.spawn(|| {
                while let Some((dat, audio, title, genre, artist)) = tracks.get(next.fetch_add(1, Ordering::Relaxed)) {
                    if let Some(r) = score(dat, audio, title, genre, artist) {
                        rows.lock().unwrap().push(r);
                    }
                }
            });
        }
    });
    let rows: Vec<Row> = rows.into_inner().unwrap();
    println!(
        "title\tgenre\trb_mood\tmood\ttheirs\tours\tbar_hits\tlabels\tlabels_mood_worked_out\tour_grid_bar_hits\tour_grid_ours"
    );
    for r in &rows {
        let s = &r.rb_grid;
        let (g_hits, g_ours) =
            r.our_grid.map_or((String::new(), String::new()), |g| (g.bar.to_string(), g.ours.to_string()));
        println!(
            "{}\t{}\t{}\t{}\t{}\t{}\t{}\t{:.2}\t{:.2}\t{g_hits}\t{g_ours}",
            r.title,
            r.genre,
            mood_name(r.rb_mood),
            mood_name(r.mood),
            s.theirs,
            s.ours,
            s.bar,
            s.same as f64 / s.bars.max(1) as f64,
            s.worked_same as f64 / s.bars.max(1) as f64,
        );
    }
    eprintln!("{} tracks with rekordbox phrases of {} paired", rows.len(), tracks.len());
    let moods = [Mood::High, Mood::Mid, Mood::Low];
    for (grid, pick) in [("every 8 bars, on rekordbox's grid", 2), ("rekordbox's grid", 0), ("our grid", 1)] {
        eprintln!("-- {grid}");
        let of = |r: &Row| match pick {
            0 => Some(r.rb_grid),
            1 => r.our_grid,
            _ => Some(r.every_8),
        };
        let mut all = Score::default();
        let mut n = 0;
        for r in &rows {
            if let Some(s) = of(r) {
                all += s;
                n += 1;
            }
        }
        summary("all", &all, n);
        for m in moods {
            let mut s = Score::default();
            let mut n = 0;
            for r in rows.iter().filter(|r| r.rb_mood == m) {
                if let Some(x) = of(r) {
                    s += x;
                    n += 1;
                }
            }
            summary(&format!("  {} mood", mood_name(m)), &s, n);
        }
    }
    let mut committed = [[0usize; 3]; 3];
    for r in &rows {
        committed[mood_class(r.rb_mood)][mood_class(r.mood)] += 1;
    }
    print_confusion("mood, the committed model (fitted to these tracks)", &committed);
    let mut all_high = [[0usize; 3]; 3];
    for r in &rows {
        all_high[mood_class(r.rb_mood)][0] += 1;
    }
    print_confusion("mood, every track high", &all_high);
    let columns =
        std::env::var("MOOD_COLUMNS").ok().and_then(|c| c.parse().ok()).unwrap_or(MOOD_FEATURES).min(MOOD_FEATURES);
    let splits = held_out_moods(&rows, 5, columns);
    let scores: Vec<(f64, f64)> = splits.iter().map(agreement).collect();
    let mean = |f: fn(&(f64, f64)) -> f64| scores.iter().map(f).sum::<f64>() / scores.len().max(1) as f64;
    let artists = rows.iter().map(|r| main_artist(&r.artist)).collect::<std::collections::HashSet<_>>().len();
    eprintln!(
        "mood held out by artist ({artists} artists, {columns} numbers, 5 splits of 5 folds): {:.1}% agree, {:.1}% balanced",
        mean(|s| s.0),
        mean(|s| s.1),
    );
    print_confusion("  the first split", &splits[0]);
    let decode: f64 = rows.iter().map(|r| r.decode_secs).sum();
    eprintln!("decoding: {:.0} ms a track", 1000.0 * decode / rows.len().max(1) as f64);
}
