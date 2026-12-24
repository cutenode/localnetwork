//! What rekordbox's phrases (`PSSI`) look like across a library: the answer key the
//! `phrases_vs_rekordbox` example scores against, and what `phrases`' length prior is counted
//! from.
//!
//! ```sh
//! cargo run --release -p loclib-analysis --example phrase_stats -- ~/Library/Pioneer/rekordbox/share/PIONEER/USBANLZ
//! ```
//!
//! Reads every `ANLZ0000.EXT` under the folders given and the beat grid in the `.DAT` beside it,
//! and prints: how many tracks have phrases, in each mood and at what tempo; how many bars long
//! the phrases are (rekordbox's bars, half-tempo phrases scaled to the grid); how many start on
//! beat 1 of a bar, and a multiple of 8 bars from the first; each mood's kinds, which come first
//! and last, and how many have a fill-in; and where the last phrase ends against the grid. Nothing
//! is written.

use std::path::{Path, PathBuf};

use indexmap::IndexMap;
use loclib_anlz::{beat_grid, song_structure};
use loclib_model::analysis::{Beat, Mood, SongStructure};

fn walk(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let path = e.path();
        if path.is_dir() {
            walk(&path, out);
        } else if path.file_name().is_some_and(|n| n == "ANLZ0000.EXT") {
            out.push(path);
        }
    }
}

fn mood_name(m: Mood) -> &'static str {
    match m {
        Mood::High => "high",
        Mood::Mid => "mid",
        Mood::Low => "low",
    }
}

fn pct(n: usize, of: usize) -> f64 {
    100.0 * n as f64 / of.max(1) as f64
}

#[derive(Default)]
struct PerMood {
    tracks: usize,
    bpm: Vec<f64>,
    phrases: usize,
    /// Phrases by length in bars (rounded up), and by kind.
    bars: IndexMap<u16, usize>,
    kinds: IndexMap<String, usize>,
    first: IndexMap<String, usize>,
    last: IndexMap<String, usize>,
    /// Phrases with a fill-in, by kind.
    fills: IndexMap<String, usize>,
    /// Phrases (after the first) starting on beat 1 of a bar, and a multiple of 8 bars from where
    /// the first phrase starts.
    later: usize,
    on_bar: usize,
    on_8: usize,
    half_tempo: usize,
}

fn main() {
    let mut files = Vec::new();
    for dir in std::env::args().skip(1) {
        walk(Path::new(&dir), &mut files);
    }
    let (mut read, mut without) = (0usize, 0usize);
    let mut moods: IndexMap<&str, PerMood> = IndexMap::new();
    // Where the last phrase ends, in bars before the grid's end (negative: after it).
    let mut end_gap: IndexMap<i64, usize> = IndexMap::new();
    for ext in &files {
        let (Ok(ext_bytes), Ok(dat_bytes)) = (std::fs::read(ext), std::fs::read(ext.with_extension("DAT"))) else {
            continue;
        };
        read += 1;
        let (Ok(Some(s)), Ok(beats)) = (song_structure(&ext_bytes), beat_grid(&dat_bytes)) else {
            without += 1;
            continue;
        };
        if s.phrases.is_empty() || beats.len() < 32 {
            without += 1;
            continue;
        }
        tally(moods.entry(mood_name(s.mood)).or_default(), &s, &beats, &mut end_gap);
    }
    println!("{} analysis files, {} with phrases ({} without)", read, read - without, without);
    moods.sort_keys();
    for (name, m) in &mut moods {
        m.bars.sort_keys();
        let mut bpm = m.bpm.clone();
        bpm.sort_by(f64::total_cmp);
        let q = |p: f64| bpm.get(((bpm.len() - 1) as f64 * p) as usize).copied().unwrap_or(0.0);
        println!(
            "\n== {name} mood: {} tracks, BPM median {:.1} (10th {:.1}, 90th {:.1}), {} phrases ({:.1} a track), {} counted at half tempo",
            m.tracks,
            q(0.5),
            q(0.1),
            q(0.9),
            m.phrases,
            m.phrases as f64 / m.tracks.max(1) as f64,
            m.half_tempo,
        );
        println!(
            "  later phrases on beat 1 of a bar: {:.1}%, a multiple of 8 bars from the first: {:.1}%",
            pct(m.on_bar, m.later),
            pct(m.on_8, m.later)
        );
        let lengths: Vec<String> = m
            .bars
            .iter()
            .filter(|(_, n)| pct(**n, m.phrases) >= 0.5)
            .map(|(b, n)| format!("{b}:{:.1}%", pct(*n, m.phrases)))
            .collect();
        println!("  bars long (>= 0.5%): {}", lengths.join(" "));
        let share = |map: &IndexMap<String, usize>, of: usize| {
            let mut v: Vec<(&String, &usize)> = map.iter().collect();
            v.sort_by(|a, b| b.1.cmp(a.1));
            v.iter().map(|(k, n)| format!("{k}:{:.1}%", pct(**n, of))).collect::<Vec<_>>().join(" ")
        };
        println!("  kinds: {}", share(&m.kinds, m.phrases));
        println!("  first: {}", share(&m.first, m.tracks));
        println!("  last: {}", share(&m.last, m.tracks));
        let fills: Vec<String> =
            m.fills.iter().map(|(k, n)| format!("{k}:{:.0}%", pct(*n, m.kinds.get(k).copied().unwrap_or(0)))).collect();
        println!("  with a fill-in, by kind: {}", fills.join(" "));
    }
    let total: usize = end_gap.values().sum();
    let near = end_gap.iter().filter(|(g, _)| (0..=1).contains(*g)).map(|(_, n)| n).sum::<usize>();
    let summary: Vec<String> = [(i64::MIN, -1), (0, 0), (1, 1), (2, 4), (5, 16), (17, i64::MAX)]
        .iter()
        .map(|&(a, b)| {
            let n: usize = end_gap.iter().filter(|(g, _)| (a..=b).contains(*g)).map(|(_, n)| n).sum();
            let label = match (a, b) {
                (i64::MIN, _) => "after".into(),
                (_, i64::MAX) => format!("{a}+"),
                _ if a == b => format!("{a}"),
                _ => format!("{a}-{b}"),
            };
            format!("{label}:{:.1}%", pct(n, total))
        })
        .collect();
    println!(
        "\nlast phrase ends this many bars before the grid does: {} (within 1: {:.1}%)",
        summary.join(" "),
        pct(near, total)
    );
}

fn tally(m: &mut PerMood, s: &SongStructure, beats: &[Beat], end_gap: &mut IndexMap<i64, usize>) {
    let scale = s.beat_scale(beats.len());
    m.tracks += 1;
    m.half_tempo += usize::from(scale == 2);
    m.bpm.push(beats[beats.len() / 2].bpm);
    m.phrases += s.phrases.len();
    let kind = |i: usize| s.phrases[i].kind.name();
    *m.first.entry(kind(0)).or_default() += 1;
    *m.last.entry(kind(s.phrases.len() - 1)).or_default() += 1;
    let first = SongStructure::grid_index(s.phrases[0].start_beat, scale);
    // Bars counted on the grid's own downbeats from the first phrase's start.
    let bar_of = |i: usize| (first..i.min(beats.len())).filter(|b| beats[*b].beat_number == 1).count();
    for (n, p) in s.phrases.iter().enumerate() {
        *m.bars.entry(SongStructure::bars(p, scale)).or_default() += 1;
        *m.kinds.entry(p.kind.name()).or_default() += 1;
        if p.fill_beat.is_some() {
            *m.fills.entry(p.kind.name()).or_default() += 1;
        }
        if n > 0 {
            let at = SongStructure::grid_index(p.start_beat, scale);
            m.later += 1;
            let on_bar = beats.get(at).is_some_and(|b| b.beat_number == 1);
            m.on_bar += usize::from(on_bar);
            let first_on_bar = beats.get(first).is_some_and(|b| b.beat_number == 1);
            // A first phrase starting mid-bar makes a bar of its own.
            m.on_8 += usize::from(on_bar && (bar_of(at) + usize::from(!first_on_bar)) % 8 == 0);
        }
    }
    let end = s.phrases.iter().map(|p| SongStructure::grid_index(p.end_beat, scale)).max().unwrap_or(0);
    let gap = (beats.len() as i64 - end as i64).div_euclid(4);
    *end_gap.entry(gap).or_default() += 1;
}
