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

/// Standardised bars as loud as `loud` (bass, onsets and level together) and no different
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
    // More beats than a PSSI can number.
    assert_eq!(phrases(&[], &grid(usize::from(u16::MAX), 1), None), None);
    assert!(crate::Grid::of(&[], 0.0).is_none());
}

#[test]
fn bars_that_all_sound_the_same_have_no_novelty() {
    assert_eq!(novelty(&[[1.0; DIMS]; 12]), vec![0.0; 12]);
}

#[test]
fn the_models_are_fitted_to_a_row_for_each_phrase_starting_on_a_bar() {
    let (mono, beats) = quiet_loud_quiet(8, 8);
    // Rekordbox's phrases start on beats 1, 33 and 65 (indices 0, 32, 64); the second twice over.
    let rows = training_rows(&mono, &beats, &[0, 32, 32, 64]).unwrap();
    let which: Vec<usize> = rows.segments.iter().map(|(i, _)| *i).collect();
    assert_eq!(which, vec![0, 1, 3]);
    // The loud middle is louder than the quiet ends.
    assert!(rows.segments[1].1[0] > rows.segments[0].1[0], "{:?}", rows.segments);
    assert!(training_rows(&mono, &beats, &[]).is_none());
    assert!(training_rows(&[], &[], &[0]).is_none());
}
