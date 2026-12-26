use super::*;
use crate::phrases::{DIMS, analyse};

/// A layout of `bars` bars of 4 beats whose half bars are `half(i)`, the bars' numbers all alike.
fn layout(bars: usize, half: impl Fn(usize) -> Half) -> Layout {
    let starts: Vec<usize> = (0..bars).map(|b| 4 * b).collect();
    let end = 4 * bars;
    let half_starts = half_starts(&starts, end);
    let halves = (0..half_starts.len()).map(half).collect();
    Layout { bars: vec![[0.0; DIMS]; bars], starts, end, half_starts, halves, beat_novelty: vec![0.0; end] }
}

/// A half bar whose kick, timbre and level are `level`.
fn sounding(level: f64) -> Half {
    let mut h = [0.0; HALF_DIMS];
    h[KICK] = level;
    h[HARMONIC] = level;
    h[PERCUSSIVE] = level;
    h[HALF_CHROMA] = 1.0;
    h[HALF_CHROMA + 1] = level;
    for c in 0..TIMBRE_DIMS {
        h[HALF_TIMBRE + c] = level * (c as f64 + 1.0);
    }
    h
}

#[test]
fn half_bars_start_on_each_bars_first_and_third_beat() {
    assert_eq!(half_starts(&[0, 4, 8], 12), vec![0, 2, 4, 6, 8, 10]);
    // A first bar of 2 beats has one half; a last cut short at the music's end, too.
    assert_eq!(half_starts(&[0, 2, 6], 8), vec![0, 2, 4, 6]);
    assert_eq!(half_starts(&[], 0), Vec::<usize>::new());
}

#[test]
fn priors_favour_what_was_counted_and_rule_nothing_out() {
    let mut counts = vec![0; LONGEST + 1];
    counts[8] = 30;
    counts[4] = 10;
    let p = prior_from_counts(&counts);
    assert_eq!(p.len(), LONGEST + 1);
    assert!(p[8] > p[4] && p[4] > p[16] && p[16].is_finite());
    let total: f64 = p[1..].iter().map(|x| x.exp()).sum();
    assert!((total - 1.0).abs() < 1e-9, "{total}");
    assert_eq!(global_prior()[8], length_prior(8));
}

#[test]
fn features_have_a_bit_and_a_name_each() {
    let bits: Vec<u16> = Feature::ALL.iter().map(|f| f.bit()).collect();
    assert_eq!(bits, vec![1, 2, 4, 8, 16, 32, 64, 128]);
    let names: Vec<&str> = Feature::ALL.iter().map(|f| f.name()).collect();
    assert_eq!(names, vec!["kick", "snare", "hat", "harmonic", "percussive", "chroma", "timbre", "bars"]);
}

#[test]
fn the_checkerboard_peaks_where_the_rows_change() {
    let rows = [0f64, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0];
    let n = checkerboard(&|a, b| (rows[a] - rows[b]).abs(), rows.len(), 2);
    let top = (0..n.len()).max_by(|a, b| n[*a].total_cmp(&n[*b])).unwrap();
    assert_eq!(top, 4, "{n:?}");
    assert_eq!(n[0], 0.0);
    assert!(n.iter().all(|v| *v >= 0.0));
    // Rows that never change have none.
    assert!(checkerboard(&|_, _| 0.0, 6, 3).iter().all(|v| *v == 0.0));
}

#[test]
fn each_feature_finds_a_change_of_sound_at_its_half_bar() {
    // 8 bars quiet, then 8 loud: the change is at half bar 16.
    let l = layout(16, |h| sounding(if h < 16 { 0.0 } else { 1.0 }));
    for f in [Feature::Kick, Feature::Harmonic, Feature::Percussive, Feature::Chroma, Feature::Timbre] {
        let n = novelty(&l, f, 8);
        let top = (0..n.len()).max_by(|a, b| n[*a].total_cmp(&n[*b])).unwrap();
        assert_eq!(top, 16, "{}: {n:?}", f.name());
        assert!((n[16] - 1.0).abs() < 1e-9);
    }
    // The snare and hats never change, so have no novelty.
    assert!(novelty(&l, Feature::Snare, 8).iter().all(|v| *v == 0.0));
    assert!(novelty(&l, Feature::Hat, 8).iter().all(|v| *v == 0.0));
    // The bars' numbers are all alike here too.
    assert!(novelty(&l, Feature::Bars, 8).iter().all(|v| *v == 0.0));
    let both = combined(&l, Feature::Kick.bit() | Feature::Timbre.bit(), 8);
    assert!((both[16] - 2.0).abs() < 1e-9, "{both:?}");
}

#[test]
fn the_bars_novelty_is_at_each_bars_first_half() {
    let mut l = layout(8, |_| sounding(0.0));
    for (i, b) in l.bars.iter_mut().enumerate() {
        b[0] = if i < 4 { 0.0 } else { 3.0 };
    }
    let n = novelty(&l, Feature::Bars, 8);
    assert!(n[8] > 0.0 && n.iter().enumerate().all(|(i, v)| i % 2 == 0 || *v == 0.0), "{n:?}");
}

#[test]
fn peaks_are_the_most_within_their_reach_and_big_enough() {
    let v = [0.0, 1.0, 0.0, 0.0, 3.0, 0.0, 0.0, 2.0, 0.0];
    let any = |_: usize| true;
    assert_eq!(peaks(&v, 2, 0.1, &any), vec![1, 4, 7]);
    assert_eq!(peaks(&v, 3, 0.1, &any), vec![4]);
    assert_eq!(peaks(&v, 2, 0.5, &any), vec![4, 7]);
    // Only the allowed ones count, as peaks and as rivals.
    assert_eq!(peaks(&v, 3, 0.1, &|i| i != 4), vec![1, 7]);
    // Of a tie, the first.
    assert_eq!(peaks(&[0.0, 1.0, 1.0, 0.0], 2, 0.1, &any), vec![1]);
    assert!(peaks(&[0.0; 4], 2, 0.1, &any).is_empty());
}

#[test]
fn the_lattice_falls_where_the_novelty_is_strongest() {
    let mut v = vec![0.1; 16];
    for i in [2, 6, 10, 14] {
        v[i] = 1.0;
    }
    assert_eq!(lattice_phase(&v, 4), 2);
    assert_eq!(lattice_phase(&[], 4), 0);
    assert_eq!(lattice_phase(&v, 0), 0);
}

#[test]
fn salience_is_how_much_the_level_changes() {
    let halves: Vec<Half> = (0..32).map(|h| sounding(if h < 16 { 0.0 } else { 2.0 })).collect();
    let s = salience(&halves);
    let top = (0..s.len()).max_by(|a, b| s[*a].total_cmp(&s[*b])).unwrap();
    assert_eq!(top, 16);
    assert_eq!(s[0], 0.0);
}

#[test]
fn a_beat_changes_where_the_beats_numbers_do() {
    let beats: Vec<Features> = (0..16).map(|i| [if i < 8 { 0.0 } else { 1.0 }; DIMS]).collect();
    let n = beat_novelty(&beats);
    let top = (0..n.len()).max_by(|a, b| n[*a].total_cmp(&n[*b])).unwrap();
    assert_eq!(top, 8);
    assert_eq!(n[0], 0.0);
}

/// 16 bars whose sound changes at bar 6 (half bar 12).
fn changing() -> Layout {
    layout(16, |h| sounding(if h < 12 { 0.0 } else { 1.0 }))
}

#[test]
fn the_default_settles_bars_that_never_change_into_eights() {
    let l = layout(32, |_| sounding(0.0));
    let b = boundaries(&l, &Config::default());
    assert_eq!(b.bars, vec![0, 8, 16, 24, 32]);
    assert_eq!(b.beats, vec![0, 32, 64, 96, 128]);
}

#[test]
fn a_change_strong_enough_starts_a_phrase_against_the_prior() {
    let c = Config { features: Feature::Timbre.bit(), weight: 12.0, ..Config::default() };
    let b = boundaries(&changing(), &c);
    assert!(b.bars.contains(&6), "{b:?}");
    assert_eq!(b.beats[b.bars.iter().position(|x| *x == 6).unwrap()], 24);
    // A lattice from bar 0 every 4 bars pulls it, or salience pushes it, the same way.
    let lattice = boundaries(&changing(), &Config { lattice: 1.0, ..c.clone() });
    assert_eq!(lattice.bars.first(), Some(&0));
    let salient = boundaries(&changing(), &Config { salience: 3.0, ..c });
    assert!(salient.bars.contains(&6), "{salient:?}");
}

#[test]
fn peaks_start_phrases_on_their_bars() {
    let c = Config { features: Feature::Timbre.bit(), method: Method::Peaks, ..Config::default() };
    let b = boundaries(&changing(), &c);
    assert_eq!(b, Bounds { bars: vec![0, 6, 16], beats: vec![0, 24, 64] });
    // On the lattice its phase is the change's, so it stays; a salience filter keeps it too.
    let on = boundaries(&changing(), &Config { lattice: 1.0, salience: 0.5, ..c.clone() });
    assert_eq!(on.bars, vec![0, 6, 16]);
    // A change on a bar's third beat stays there unless snapped.
    let mid = layout(16, |h| sounding(if h < 13 { 0.0 } else { 1.0 }));
    let loose = boundaries(&mid, &Config { snap: false, ..c.clone() });
    assert_eq!(loose, Bounds { bars: vec![0, 6, 16], beats: vec![0, 26, 64] });
    let snapped = boundaries(&mid, &c);
    assert!(snapped.beats.iter().all(|b| b % 4 == 0), "{snapped:?}");
}

#[test]
fn a_peak_inside_the_first_bar_starts_no_phrase() {
    // The sound changes on bar 0's third beat (half bar 1); unsnapped, that peak falls in the bar
    // the first phrase already starts.
    let l = layout(16, |h| sounding(if h < 1 { 0.0 } else { 1.0 }));
    let c = Config { features: Feature::Timbre.bit(), method: Method::Peaks, snap: false, ..Config::default() };
    let n = novelty(&l, Feature::Timbre, 8);
    assert!(peaks(&n, 8, 0.1, &|_| true).contains(&1), "{n:?}");
    let b = boundaries(&l, &c);
    assert!(!b.beats.contains(&2), "{b:?}");
    assert_eq!((b.bars[0], *b.bars.last().unwrap()), (0, 16));
}

#[test]
fn a_phrase_starts_on_the_beat_before_when_that_beat_changes_far_more() {
    let mut l = changing();
    l.beat_novelty[23] = 5.0;
    l.beat_novelty[24] = 1.0;
    let c = Config { features: Feature::Timbre.bit(), method: Method::Peaks, pickup: 2.0, ..Config::default() };
    assert_eq!(boundaries(&l, &c).beats, vec![0, 23, 64]);
    l.beat_novelty[24] = 4.0;
    assert_eq!(boundaries(&l, &c).beats, vec![0, 24, 64]);
}

#[test]
fn a_steady_tone_is_harmonic_and_a_click_percussive() {
    let (frames, bands) = (40, 20);
    let mut tone = vec![0f32; frames * bands];
    let mut click = vec![0f32; frames * bands];
    for t in 0..frames {
        tone[t * bands + 5] = 1.0;
    }
    for g in 0..bands {
        click[20 * bands + g] = 1.0;
    }
    let t = harmonic_percussive(&tone, bands);
    assert!(t[20][0] > t[20][1], "{:?}", t[20]);
    let c = harmonic_percussive(&click, bands);
    assert!(c[20][1] > c[20][0], "{:?}", c[20]);
    assert_eq!(t.len(), frames);
    assert!(harmonic_percussive(&[], 0).is_empty());
}

#[test]
fn a_flat_spectrum_has_no_timbre_and_a_tilted_one_does() {
    let flat = timbre(&[1.0; 24], 24);
    assert!(flat[0].iter().all(|c| c.abs() < 1e-9), "{flat:?}");
    let tilted: Vec<f32> = (0..24).map(|g| 0.5f32.powi(g)).collect();
    let t = timbre(&tilted, 24);
    assert!(t[0][0] > 1.0, "{t:?}");
    assert!(timbre(&[], 0).is_empty());
}

#[test]
fn onsets_are_the_peaks_standing_out_from_around_them() {
    let mut flux = vec![0.01; 400];
    for i in [50, 150, 151, 300] {
        flux[i] = 1.0;
    }
    // A burst of two frames peaks once, where its sum does.
    assert_eq!(onset_peaks(&flux), vec![50, 151, 300]);
    // A steady tone's flux wobbles from frame to frame, which isn't onsets.
    let wobble: Vec<f64> = (0..400).map(|i| if i % 2 == 0 { 0.5 } else { 0.01 }).collect();
    assert!(onset_peaks(&wobble).len() <= 1, "{:?}", onset_peaks(&wobble));
    assert!(onset_peaks(&[0.0; 50]).is_empty());
    assert!(onset_peaks(&[]).is_empty());
}

#[test]
fn clicks_count_as_onsets_in_their_half_bars() {
    // 8 bars at 120 BPM, clicks of noise on each beat of the last 4.
    let rate = f64::from(crate::RATE);
    let mut x = 0x2545_f491_u32;
    let mut mono = vec![0f32; (16.5 * rate) as usize];
    for beat in 16..32 {
        let from = (beat as f64 * 0.5 * rate) as usize;
        for m in &mut mono[from..from + 400] {
            x ^= x << 13;
            x ^= x >> 17;
            x ^= x << 5;
            *m = (f64::from(x) / f64::from(u32::MAX) - 0.5) as f32;
        }
    }
    for (i, m) in mono.iter_mut().enumerate() {
        *m += 0.05 * (std::f32::consts::TAU * 220.0 * i as f32 / crate::RATE as f32).sin();
    }
    let beats: Vec<Beat> =
        (0..33).map(|i| Beat { beat_number: (i % 4 + 1) as u16, bpm: 120.0, time_ms: (i * 500) as u32 }).collect();
    let a = analyse(&mono, &beats).unwrap();
    let l = &a.layout;
    assert_eq!(l.halves.len(), l.half_starts.len());
    let early = l.halves[2][SNARE] + l.halves[2][HAT];
    let late = l.halves[12][SNARE] + l.halves[12][HAT];
    assert!(late > early && late >= 0.5, "{early} {late}");
    assert!(l.halves[12][PERCUSSIVE] > l.halves[2][PERCUSSIVE]);
    assert_eq!(l.beat_novelty.len(), beats.len());
}

use hegel::TestCase;
use hegel::generators as gs;

/// Whatever the layout and the settings, phrases start at 0, run on in order to the end, start on
/// a bar (or the beat before, for a pickup), and name the bar each starts in.
#[hegel::test(test_cases = 100)]
fn prop_boundaries_follow_one_another_on_the_bars(tc: TestCase) {
    let bars = tc.draw(gs::integers::<usize>().min_value(2).max_value(40));
    let levels =
        tc.draw(gs::vecs(gs::floats::<f64>().min_value(0.0).max_value(4.0)).min_size(2 * bars).max_size(2 * bars));
    let mut l = layout(bars, |h| sounding(levels[h]));
    let novelties =
        tc.draw(gs::vecs(gs::floats::<f64>().min_value(0.0).max_value(2.0)).min_size(4 * bars).max_size(4 * bars));
    l.beat_novelty = novelties;
    let config = Config {
        features: tc.draw(gs::integers::<u16>().max_value(255)),
        half_width: tc.draw(gs::integers::<usize>().min_value(1).max_value(16)),
        method: tc.draw(gs::sampled_from(vec![Method::Lengths, Method::Peaks])),
        weight: tc.draw(gs::floats::<f64>().min_value(0.0).max_value(24.0)),
        lattice: tc.draw(gs::sampled_from(vec![0.0, 1.0])),
        peak_within: tc.draw(gs::integers::<usize>().min_value(1).max_value(16)),
        peak_share: tc.draw(gs::floats::<f64>().min_value(0.0).max_value(1.0)),
        salience: tc.draw(gs::sampled_from(vec![0.0, 0.3, 2.0])),
        snap: tc.draw(gs::booleans()),
        pickup: tc.draw(gs::sampled_from(vec![0.0, 1.5])),
        ..Config::default()
    };
    let b = boundaries(&l, &config);
    assert_eq!(b.bars.len(), b.beats.len(), "{b:?}");
    assert_eq!((b.bars[0], b.beats[0]), (0, 0));
    assert_eq!((*b.bars.last().unwrap(), *b.beats.last().unwrap()), (bars, l.end));
    assert!(b.bars.windows(2).all(|w| w[0] < w[1]) && b.beats.windows(2).all(|w| w[0] < w[1]), "{b:?}");
    for (bar, beat) in b.bars.iter().zip(&b.beats).skip(1).take(b.bars.len() - 2) {
        let start = l.starts[*bar];
        assert!(*beat + 1 == start || (start..start + 4).contains(beat), "{b:?}");
    }
}
