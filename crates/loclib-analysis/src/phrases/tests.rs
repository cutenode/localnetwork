use super::*;

fn beat(beat_number: u16, time_ms: u32) -> Beat {
    Beat { beat_number, bpm: 120.0, time_ms }
}

/// `n` beats at 120 BPM, numbered from `first`.
fn grid(n: usize, first: u16) -> Vec<Beat> {
    (0..n).map(|i| beat(((usize::from(first) - 1 + i) % 4 + 1) as u16, (i * 500) as u32)).collect()
}

#[test]
fn bars_start_at_the_first_beat_then_on_every_beat_1() {
    assert_eq!(bar_starts(&grid(12, 1)), vec![0, 4, 8]);
    // A grid starting on its third beat has a short first bar.
    assert_eq!(bar_starts(&grid(12, 3)), vec![0, 2, 6, 10]);
    assert_eq!(bar_starts(&[]), Vec::<usize>::new());
}

#[test]
fn phrases_of_8_bars_are_likeliest_then_4_then_16() {
    let p = length_prior;
    assert!(p(8) > p(4) && p(4) > p(16) && p(16) > p(12), "{} {} {} {}", p(8), p(4), p(16), p(12));
    assert!(p(8) > p(7) && p(8) > p(9));
    // Two phrases of 8 are about as likely as one of 16, so novelty decides between them.
    assert!((2.0 * p(8) - p(16)).abs() < 0.1);
    assert!(p(65) < p(64) || p(65) == p(64));
}

#[test]
fn bars_that_never_change_are_cut_into_phrases_of_8() {
    assert_eq!(segment(&[0.0; 32], NOVELTY_WEIGHT), vec![0, 8, 16, 24, 32]);
    assert_eq!(segment(&[0.0; 16], NOVELTY_WEIGHT), vec![0, 8, 16]);
    assert_eq!(segment(&[], NOVELTY_WEIGHT), vec![0]);
}

#[test]
fn a_phrase_starts_where_the_bars_change() {
    let mut nov = vec![0.0; 28];
    nov[12] = 3.0;
    let bounds = segment(&nov, NOVELTY_WEIGHT);
    assert!(bounds.contains(&12), "{bounds:?}");
    assert_eq!((bounds[0], bounds[bounds.len() - 1]), (0, 28));
    // Every phrase is a likely length.
    assert!(bounds.windows(2).all(|w| [4, 8, 12, 16].contains(&(w[1] - w[0]))), "{bounds:?}");
}

#[test]
fn a_weak_change_off_the_8s_is_passed_over() {
    let mut nov = vec![0.0; 32];
    nov[13] = 0.1;
    assert_eq!(segment(&nov, NOVELTY_WEIGHT), vec![0, 8, 16, 24, 32]);
}

#[test]
fn percentiles_interpolate() {
    assert_eq!(percentile(&[4.0, 1.0, 3.0, 2.0], 50.0), 2.5);
    assert_eq!(percentile(&[1.0, 2.0, 3.0], 100.0), 3.0);
    assert_eq!(percentile(&[], 10.0), 0.0);
}

fn level(l: f64) -> Features {
    let mut f = [0.0; DIMS];
    f[LEVEL] = l;
    f
}

#[test]
fn the_music_ends_after_its_last_beat_near_the_median_level() {
    let mut beats = vec![level(10.0); 20];
    beats.extend([level(7.0), level(5.0), level(1.0), level(0.0)]);
    // 7 is within 4 of the median, 10; 5 isn't: the music ends on the beat after the 7.
    assert_eq!(music_end(&beats), 21);
    assert_eq!(music_end(&[level(1.0); 8]), 8);
    assert_eq!(music_end(&[]), 0);
}

/// Standardized bars as loud as `loud` (bass, onsets and level together) and no different
/// otherwise.
fn bars(loud: &[f64]) -> Vec<Features> {
    loud.iter()
        .map(|l| {
            let mut f = [0.0; DIMS];
            for d in [0, 1, 3, 4, FLUX, LEVEL] {
                f[d] = *l;
            }
            f
        })
        .collect()
}

#[test]
fn a_high_mood_tracks_loudest_phrases_are_choruses_between_its_intro_and_outro() {
    let shape = [-1.0, 1.2, -0.8, 1.2, -1.5];
    let loud: Vec<f64> = shape.iter().flat_map(|l| [*l; 8]).collect();
    let bounds = [0, 8, 16, 24, 32, 40];
    let kinds = label(Mood::High, &bars(&loud), &bounds);
    assert_eq!(kinds.len(), 5);
    assert_eq!(kinds[0], PhraseKind::Intro, "{kinds:?}");
    assert_eq!(kinds[1], PhraseKind::Chorus, "{kinds:?}");
    assert_eq!(kinds[3], PhraseKind::Chorus, "{kinds:?}");
    assert!(matches!(kinds[2], PhraseKind::Down | PhraseKind::Up), "{kinds:?}");
    assert_eq!(kinds[4], PhraseKind::Outro, "{kinds:?}");
}

#[test]
fn other_moods_have_no_ups_or_downs() {
    let shape = [-1.0, 0.0, 1.2, -1.2, 0.0, 1.2, -1.5];
    let loud: Vec<f64> = shape.iter().flat_map(|l| [*l; 8]).collect();
    let bounds: Vec<usize> = (0..=7).map(|i| i * 8).collect();
    for mood in [Mood::Mid, Mood::Low] {
        let kinds = label(mood, &bars(&loud), &bounds);
        assert_eq!(kinds[0], PhraseKind::Intro, "{kinds:?}");
        assert!(kinds.iter().all(|k| !matches!(k, PhraseKind::Up | PhraseKind::Down)), "{kinds:?}");
        assert!(kinds.contains(&PhraseKind::Chorus), "{kinds:?}");
    }
}

#[test]
fn verses_that_sound_alike_share_a_number() {
    let a = [0.0; DIMS];
    let mut b = [0.0; DIMS];
    b[0] = 5.0;
    let mut c = [0.0; DIMS];
    c[3] = -5.0;
    let v = PhraseKind::Verse(1);
    let kinds = [PhraseKind::Intro, v, PhraseKind::Chorus, v, v, v];
    let sounds = [c, a, b, b, a, c];
    let numbered = number_verses(&kinds, &sounds, 6);
    let want = [PhraseKind::Intro, v, PhraseKind::Chorus, PhraseKind::Verse(2), v, PhraseKind::Verse(3)];
    assert_eq!(numbered, want);
    // A low-mood track has two verses at most.
    assert_eq!(number_verses(&kinds, &sounds, 2)[5], PhraseKind::Verse(2));
}

#[test]
fn a_model_picks_the_class_scoring_most() {
    let m: Linear<2, 3, char> = Linear {
        classes: ['a', 'b', 'c'],
        mean: [1.0, 0.0],
        sd: [2.0, 1.0],
        bias: [0.0, 0.5, 0.0],
        weights: [[1.0, 0.0, -1.0], [0.0, 0.0, 2.0]],
    };
    assert_eq!(m.logits(&[3.0, 0.0]), [1.0, 0.5, -1.0]);
    assert_eq!(m.classify(&[3.0, 0.0]), 'a');
    assert_eq!(m.classify(&[1.0, 0.0]), 'b');
    assert_eq!(m.classify(&[1.0, 1.0]), 'c');
}

/// Bars at 120 BPM of hats over a soft chord, then of hats over a kick and the chord louder, then
/// the first again, `quiet`, `loud` and `quiet` bars long.
fn quiet_loud_quiet(quiet: usize, loud: usize) -> (Vec<f32>, Vec<Beat>) {
    let rate = f64::from(RATE);
    let bars = 2 * quiet + loud;
    let n = (bars as f64 * 2.0 * rate) as usize;
    let mut noise = 0x2545_f491_u32;
    let mono = (0..n)
        .map(|i| {
            let t = i as f64 / rate;
            let bar = (t / 2.0) as usize;
            let since = t % 0.5;
            noise ^= noise << 13;
            noise ^= noise >> 17;
            noise ^= noise << 5;
            let hat =
                if (since - 0.25).abs() < 0.02 { 0.1 * (f64::from(noise) / f64::from(u32::MAX) - 0.5) } else { 0.0 };
            let full = (quiet..quiet + loud).contains(&bar);
            let kick = if full {
                0.6 * (-since * 25.0).exp()
                    * (std::f64::consts::TAU * (50.0 + 100.0 * (-since * 40.0).exp()) * since).sin()
            } else {
                0.0
            };
            let gain = if full { 0.08 } else { 0.03 };
            let chord: f64 = [110.0, 130.81, 164.81].iter().map(|f| gain * (std::f64::consts::TAU * f * t).sin()).sum();
            (hat + kick + chord) as f32
        })
        .collect();
    (mono, grid(bars * 4, 1))
}

#[test]
fn a_track_is_cut_where_its_kick_comes_in_and_goes() {
    let (mono, beats) = quiet_loud_quiet(16, 32);
    let s = phrases(&mono, &beats, Some(Mood::High)).unwrap();
    assert_eq!(s.mood, Mood::High);
    let starts: Vec<u16> = s.phrases.iter().map(|p| p.start_beat).collect();
    // Beat 65 starts bar 17, beat 193 bar 49.
    assert!(starts.contains(&65) && starts.contains(&193), "{starts:?}");
    assert_eq!(starts[0], 1);
    assert!(s.phrases.windows(2).all(|w| w[0].end_beat == w[1].start_beat), "{:?}", s.phrases);
    let at = |beat: u16| s.phrases.iter().find(|p| (p.start_beat..p.end_beat).contains(&beat)).unwrap().kind;
    assert_eq!(at(1), PhraseKind::Intro);
    assert_eq!(at(129), PhraseKind::Chorus, "{:?}", s.phrases);
    // The mood is worked out when not given.
    assert!(phrases(&mono, &beats, None).is_some());
}

#[test]
fn too_little_to_phrase_is_none() {
    assert_eq!(phrases(&[0.0; 44_100], &grid(4, 1), None), None);
    assert_eq!(phrases(&[], &[], None), None);
    assert_eq!(phrases(&[], &grid(32, 1), None), None);
    assert!(crate::Grid::of(&[], 0.0).is_none());
}

/// `secs` of a 220 Hz sine.
fn tone(secs: f64) -> Vec<f32> {
    let rate = f64::from(RATE);
    (0..(secs * rate) as usize)
        .map(|i| (0.3 * (std::f64::consts::TAU * 220.0 * i as f64 / rate).sin()) as f32)
        .collect()
}

#[test]
fn a_grid_longer_than_a_pssi_can_number_has_no_phrases() {
    // Two bars, the second from the middle beat, the beats a millisecond apart.
    let n = usize::from(u16::MAX);
    let beats: Vec<Beat> = (0..n).map(|i| beat(if i == n / 2 { 1 } else { 2 }, i as u32)).collect();
    let mono = tone(n as f64 / 1000.0 + 0.1);
    assert_eq!(phrases(&mono, &beats, Some(Mood::High)), None);
    // A beat fewer fits.
    assert!(phrases(&mono, &beats[..n - 1], Some(Mood::High)).is_some());
}

#[test]
fn silence_has_no_phrases() {
    assert_eq!(phrases(&vec![0.0; 33 * RATE as usize], &grid(64, 1), None), None);
}

#[test]
fn the_last_bar_is_measured_up_to_where_the_music_ends() {
    // 12 bars of music, then 8 of silence.
    let (mut mono, _) = quiet_loud_quiet(4, 4);
    mono.resize(20 * 2 * RATE as usize, 0.0);
    let t = Track::of(&mono, &grid(80, 1)).unwrap();
    let end = t.layout.end;
    assert!((48..=49).contains(&end), "{end}");
    let last = *t.layout.starts.last().unwrap();
    assert_eq!(t.bars.last(), Some(&mean(&t.beats[last..end])));
}

#[test]
fn bars_that_all_sound_the_same_have_no_novelty() {
    assert_eq!(novelty(&[[1.0; DIMS]; 12]), vec![0.0; 12]);
}

#[test]
fn the_models_are_fitted_to_a_row_for_each_phrase_starting_on_a_bar() {
    let (mono, beats) = quiet_loud_quiet(8, 8);
    // rekordbox's phrases start on beats 1, 33 and 65 (indices 0, 32, 64); the second twice over.
    let rows = training_rows(&mono, &beats, &[0, 32, 32, 64]).unwrap();
    let which: Vec<usize> = rows.segments.iter().map(|(i, _)| *i).collect();
    assert_eq!(which, vec![0, 1, 3]);
    // The loud middle is louder than the quiet ends.
    assert!(rows.segments[1].1[0] > rows.segments[0].1[0], "{:?}", rows.segments);
    assert!(training_rows(&mono, &beats, &[]).is_none());
    assert!(training_rows(&[], &[], &[0]).is_none());
}

/// `secs` of noise (xorshift), at `gain`.
fn noise(secs: f64, gain: f64) -> Vec<f32> {
    let mut x = 0x2545_f491_u32;
    (0..(secs * f64::from(RATE)) as usize)
        .map(|_| {
            x ^= x << 13;
            x ^= x >> 17;
            x ^= x << 5;
            (gain * (f64::from(x) / f64::from(u32::MAX) - 0.5)) as f32
        })
        .collect()
}

#[test]
fn the_level_is_the_rms_in_db() {
    assert!((level_db(&[0.5, -0.5, 0.5, -0.5]) - 20.0 * 0.5f64.log10()).abs() < 1e-9);
    assert!(level_db(&[0.1; 8]) < level_db(&[0.2; 8]));
    assert_eq!(level_db(&[]), -120.0);
}

#[test]
fn noise_is_flatter_than_a_tone() {
    let noisy = frame_features(&noise(2.0, 0.5)).flatness;
    let tonal = frame_features(&tone(2.0)).flatness;
    // Noise's power is spread over every bin (its log flatness near Euler's -0.58); a sine's sits
    // in a few.
    assert!((-1.0..0.0).contains(&noisy), "{noisy}");
    assert!(tonal < noisy - 5.0, "{tonal} {noisy}");
    let none = frame_features(&[0.0; 100]);
    assert!(none.rows.is_empty() && none.spectrum.is_empty() && none.flatness == 0.0);
}

/// Clicks of noise at `at` (seconds), 10 ms long, in `secs` of silence.
fn clicks_at(at: &[f64], secs: f64) -> Vec<f32> {
    let rate = f64::from(RATE);
    let burst = noise(0.01, 1.6);
    let mut mono = vec![0f32; (secs * rate) as usize];
    for t in at {
        let from = (t * rate) as usize;
        for (m, b) in mono[from..].iter_mut().zip(&burst) {
            *m = *b;
        }
    }
    mono
}

/// The onset frame nearest `secs`.
fn frame_at(secs: f64) -> usize {
    ((secs * f64::from(RATE) - (ONSET_WINDOW / 2) as f64) / ONSET_HOP as f64).round() as usize
}

#[test]
fn onsets_are_where_the_clicks_start() {
    let o: Vec<f64> = onsets(&clicks_at(&[0.5, 1.0], 1.5)).iter().map(|o| o[0]).collect();
    let peak = |near: f64| {
        let f = frame_at(near);
        o[f - 3..f + 4].iter().copied().fold(0.0, f64::max)
    };
    assert!(peak(0.5) > 100.0 && peak(1.0) > 100.0, "{} {}", peak(0.5), peak(1.0));
    assert!(o[frame_at(0.75)] < 1.0, "{}", o[frame_at(0.75)]);
    assert!(onsets(&[0.0; 1000]).is_empty());
}

/// Onsets of `bars` bars at 120 BPM, a 16th of each bar marked when `hit(bar, step)`.
fn onsets_of(bars: usize, hit: impl Fn(usize, usize) -> bool) -> Vec<f64> {
    let mut o = vec![0.0; frame_at(bars as f64 * 2.0) + 4];
    for bar in 0..bars {
        for step in 0..STEPS {
            if hit(bar, step) {
                o[frame_at(bar as f64 * 2.0 + step as f64 * 0.125)] = 1.0;
            }
        }
    }
    o
}

#[test]
fn a_drum_loop_is_regular_and_a_chopped_break_is_not() {
    let beats = grid(33, 1);
    let starts = bar_starts(&beats);
    let looped = onsets_of(8, |_, step| [0, 4, 6, 8, 12].contains(&step));
    assert!((rhythm_regularity(&looped, &beats, &starts) - 1.0).abs() < 1e-9);
    // Each bar's hits a different two of its 16ths.
    let chopped = onsets_of(8, |bar, step| step == bar || step == (bar * 5 + 3) % STEPS);
    assert!(rhythm_regularity(&chopped, &beats, &starts) < 0.1, "{}", rhythm_regularity(&chopped, &beats, &starts));
    // Without drums, or without two bars of 4 beats, there's nothing to compare.
    assert_eq!(rhythm_regularity(&[0.0; 400], &beats, &starts), 0.0);
    assert_eq!(rhythm_regularity(&looped, &grid(7, 1), &bar_starts(&grid(7, 1))), 0.0);
    assert_eq!(rhythm_regularity(&[], &beats, &starts), 0.0);
}

use hegel::TestCase;
use hegel::generators as gs;

/// However the bars change, the phrases cover them in order: from bar 0 to the last, each at
/// least a bar and at most [`LONGEST`] long.
#[hegel::test(test_cases = 200)]
fn prop_phrases_cover_the_bars_in_order(tc: TestCase) {
    let novelty = tc.draw(gs::vecs(gs::floats::<f64>().min_value(0.0).max_value(4.0)).max_size(200));
    let weight = tc.draw(gs::floats::<f64>().min_value(0.0).max_value(10.0));
    let bounds = segment(&novelty, weight);
    assert_eq!((bounds[0], bounds[bounds.len() - 1]), (0, novelty.len()));
    assert!(bounds.windows(2).all(|w| w[0] < w[1] && w[1] - w[0] <= LONGEST), "{bounds:?}");
}

/// A bar starts on the grid's first beat and on every beat 1 after it, and nowhere else.
#[hegel::test(test_cases = 200)]
fn prop_bars_start_at_the_first_beat_and_every_beat_1(tc: TestCase) {
    let numbers = tc.draw(gs::vecs(gs::integers::<u16>().min_value(1).max_value(4)).max_size(64));
    let beats: Vec<Beat> = numbers.iter().enumerate().map(|(i, n)| beat(*n, (i * 500) as u32)).collect();
    let want: Vec<usize> = (0..beats.len()).filter(|i| *i == 0 || beats[*i].beat_number == 1).collect();
    assert_eq!(bar_starts(&beats), want);
}

/// Percentiles run from the least value at 0 to the most at 100, rising in between.
#[hegel::test(test_cases = 200)]
fn prop_percentiles_rise_from_the_least_to_the_most(tc: TestCase) {
    let values = tc.draw(gs::vecs(gs::floats::<f64>().min_value(-1e6).max_value(1e6)).min_size(1).max_size(50));
    let p = || gs::floats::<f64>().min_value(0.0).max_value(100.0);
    let (a, b) = (tc.draw(p()), tc.draw(p()));
    let (least, most) = values.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |(l, m), v| (l.min(*v), m.max(*v)));
    assert_eq!((percentile(&values, 0.0), percentile(&values, 100.0)), (least, most));
    let (lo, hi) = (percentile(&values, a.min(b)), percentile(&values, a.max(b)));
    assert!(least <= lo && lo <= hi + 1e-6 && hi <= most, "{lo} {hi} of {values:?}");
}

/// Each verse takes the number of the first verse that sounds like it, else the next one, up to
/// `most`; every other phrase keeps its kind.
#[hegel::test(test_cases = 200)]
fn prop_verses_are_numbered_by_the_first_they_sound_like(tc: TestCase) {
    let kind = gs::sampled_from(vec![
        PhraseKind::Intro,
        PhraseKind::Verse(1),
        PhraseKind::Bridge,
        PhraseKind::Chorus,
        PhraseKind::Outro,
    ]);
    let kinds = tc.draw(gs::vecs(kind).max_size(20));
    // Each phrase sounds like one of four, far apart from each other.
    let which = tc.draw(gs::vecs(gs::integers::<usize>().max_value(3)).min_size(kinds.len()).max_size(kinds.len()));
    let sounds: Vec<Features> = which.iter().map(|w| [*w as f64 * 3.0; DIMS]).collect();
    let most = tc.draw(gs::sampled_from(vec![2u8, 6]));
    let mut heard: Vec<usize> = Vec::new();
    let want: Vec<PhraseKind> = kinds
        .iter()
        .zip(&which)
        .map(|(k, w)| match k {
            PhraseKind::Verse(_) => {
                let n = heard.iter().position(|h| h == w).unwrap_or_else(|| {
                    heard.push(*w);
                    heard.len() - 1
                });
                PhraseKind::Verse((n as u8).min(most - 1) + 1)
            }
            k => *k,
        })
        .collect();
    assert_eq!(number_verses(&kinds, &sounds, most), want);
}

/// The music ends after the last beat within [`ENDED`] of the median level that isn't silent,
/// and at 0 when every beat is.
#[hegel::test(test_cases = 200)]
fn prop_the_music_ends_after_its_last_beat_near_the_median(tc: TestCase) {
    let silent = 1e-6f64.ln();
    let levels = tc.draw(gs::vecs(gs::sampled_from(vec![silent, -10.0, -5.0, 0.0, 3.0, 8.0, 10.0])).max_size(40));
    let beats: Vec<Features> = levels.iter().map(|l| level(*l)).collect();
    let end = music_end(&beats);
    let floor = (percentile(&levels, 50.0) - ENDED).max(silent);
    assert!(levels[end..].iter().all(|l| *l <= floor), "{end} of {levels:?}");
    assert!(end == 0 || levels[end - 1] > floor, "{end} of {levels:?}");
}

/// Bars of a tone, then silence: the bars run from the first beat to where the music ends, each
/// the mean of its beats up to there, and so do the phrases. The models get a row for each of
/// rekordbox's phrases that starts on a bar of the music, and none without any.
#[hegel::test(test_cases = 10)]
// A bar of music is too little to phrase.
#[hegel::explicit_test_case(music = 1usize, silence = 0usize, first = 1u16, gains = vec![0.9f32])]
fn prop_bars_and_phrases_stop_where_the_music_does(tc: TestCase) {
    let music = tc.draw(gs::integers::<usize>().max_value(10));
    let silence = tc.draw(gs::integers::<usize>().max_value(6));
    let first = tc.draw(gs::integers::<u16>().min_value(1).max_value(4));
    // 10 dB apart at most, so no bar of the music counts as its end.
    let gains = tc.draw(gs::vecs(gs::sampled_from(vec![0.3f32, 0.9])).min_size(music).max_size(music));
    let beats = grid((music + silence) * 4, first);
    let mono: Vec<f32> = tone(((music + silence) * 2) as f64)
        .iter()
        .enumerate()
        .map(|(i, s)| gains.get(i / (2 * RATE as usize)).map_or(0.0, |g| g * s))
        .collect();
    let Some(t) = Track::of(&mono, &beats) else {
        assert!(music < 3, "{music} bars of music");
        assert!(phrases(&mono, &beats, None).is_none() && training_rows(&mono, &beats, &[0]).is_none());
        return;
    };
    assert!(music > 0);
    let (starts, end) = (&t.layout.starts, t.layout.end);
    assert!((music * 4..=music * 4 + 1).contains(&end) && end <= beats.len(), "{} of {music} bars", end);
    assert_eq!(starts[0], 0);
    assert!(starts.windows(2).all(|w| w[0] < w[1]) && starts.iter().all(|s| *s < end), "{:?}", starts);
    for (i, s) in starts.iter().enumerate() {
        assert_eq!(t.bars[i], mean(&t.beats[*s..starts.get(i + 1).copied().unwrap_or(end)]));
    }
    let mood = tc.draw(gs::sampled_from(vec![None, Some(Mood::High), Some(Mood::Mid), Some(Mood::Low)]));
    let s = phrases(&mono, &beats, mood).unwrap();
    assert!(mood.is_none_or(|m| m == s.mood), "{s:?}");
    assert_eq!(s.phrases[0].start_beat, 1);
    assert_eq!(usize::from(s.phrases[s.phrases.len() - 1].end_beat), end + 1, "{s:?}");
    // A phrase every few bars, and one after the music.
    let every = tc.draw(gs::integers::<usize>().min_value(1).max_value(4));
    let mut theirs: Vec<usize> = starts.iter().step_by(every).copied().collect();
    theirs.push(end);
    let rows = training_rows(&mono, &beats, &theirs).unwrap();
    let which: Vec<usize> = rows.segments.iter().map(|(i, _)| *i).collect();
    assert_eq!(which, (0..theirs.len() - 1).collect::<Vec<_>>());
    assert!(training_rows(&mono, &beats, &[]).is_none());
}

/// A phrase of 8 bars is the likeliest, and every length has some chance.
#[hegel::test(test_cases = 200)]
#[hegel::explicit_test_case(bars = 32usize)]
fn prop_8_bars_is_the_likeliest_phrase(tc: TestCase) {
    let bars = tc.draw(gs::integers::<usize>().min_value(1).max_value(200));
    let p = length_prior(bars);
    assert!(p.is_finite() && p <= length_prior(8), "{bars}: {p}");
}

/// Whatever the onsets, the bars' rhythms are alike by a mean cosine (from -1 to 1), and a bar's
/// pattern repeated in every bar is exactly alike.
#[hegel::test(test_cases = 100)]
fn prop_rhythms_are_alike_by_a_mean_cosine(tc: TestCase) {
    let bars = tc.draw(gs::integers::<usize>().min_value(1).max_value(12));
    let first = tc.draw(gs::integers::<u16>().min_value(1).max_value(4));
    let beats = grid(bars * 4 + 1, first);
    let starts = bar_starts(&beats);
    let len = frame_at(bars as f64 * 2.0) + 4;
    let random = tc.draw(gs::vecs(gs::floats::<f64>().min_value(0.0).max_value(100.0)).min_size(len).max_size(len));
    let r = rhythm_regularity(&random, &beats, &starts);
    assert!((-1.0 - 1e-9..=1.0 + 1e-9).contains(&r), "{r}");
    let pattern = tc.draw(gs::vecs(gs::booleans()).min_size(STEPS).max_size(STEPS));
    // On a grid from beat 1, each bar's pattern is the same; the beat after the last bar ends it.
    let looped = onsets_of(bars, |_, step| pattern[step]);
    let r = rhythm_regularity(&looped, &grid(bars * 4 + 1, 1), &bar_starts(&grid(bars * 4 + 1, 1)));
    let varied = pattern.iter().any(|p| *p) && !pattern.iter().all(|p| *p);
    if bars >= 2 && varied {
        assert!((r - 1.0).abs() < 1e-9, "{r} for {pattern:?}");
    } else {
        assert_eq!(r, 0.0, "{bars} bars of {pattern:?}");
    }
}
