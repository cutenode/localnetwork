use std::f64::consts::PI;

use loclib_testkit::audio::{wav, wav_of};

use super::*;
use crate::tempo::TempoRelation;

/// A 16-bit stereo WAV of `signal` (full scale ±1.0, clamped) in both channels.
fn write(dir: &tempfile::TempDir, name: &str, rate: u32, signal: &[f64]) -> std::path::PathBuf {
    let path = dir.path().join(name);
    let pcm = signal.iter().map(|s| (s.clamp(-1.0, 1.0) * 32_767.0).round() as i32);
    std::fs::write(&path, wav_of(rate, 16, pcm.collect::<Vec<_>>().into_iter())).unwrap();
    path
}

fn sine(rate: u32, secs: f64, freq: f64, amplitude: f64, phase: f64) -> Vec<f64> {
    (0..(rate as f64 * secs) as usize)
        .map(|i| amplitude * (2.0 * PI * freq * i as f64 / rate as f64 + phase).sin())
        .collect()
}

/// A kick drum on every beat at `bpm` over a sustained A minor chord.
fn kick_track(bpm: f64, secs: f64) -> Vec<f64> {
    let rate = f64::from(RATE);
    let beat = 60.0 / bpm;
    (0..(rate * secs) as usize)
        .map(|i| {
            let t = i as f64 / rate;
            let since = t % beat;
            // A sine swept down from 150 to 50 Hz, decaying fast.
            let kick = 0.6 * (-since * 25.0).exp() * (2.0 * PI * (50.0 + 100.0 * (-since * 40.0).exp()) * since).sin();
            let chord: f64 = [220.0, 261.63, 329.63]
                .iter()
                .map(|f| 0.05 * (2.0 * PI * f * t).sin() + 0.02 * (2.0 * PI * 2.0 * f * t).sin())
                .sum();
            kick + chord
        })
        .collect()
}

/// A kick track is heard at its tempo, and a cached result reads back the same. Its chord, the
/// same all through, fits A minor and C major alike: keys that tie are no key.
#[test]
fn a_kick_track_is_estimated() {
    let dir = tempfile::tempdir().unwrap();
    let path = write(&dir, "kick.wav", RATE, &kick_track(128.0, 20.0));
    let analysis = analyze(
        &path,
        Want { estimate: true, loudness: false, waveform: false, grid: false, phrases: false },
        &Ctx::silent(),
    )
    .unwrap();
    assert_eq!(analysis.version, VERSION);
    assert!((analysis.duration_secs - 20.0).abs() < 0.01, "{}", analysis.duration_secs);
    assert_eq!(analysis.loudness, None);
    let e = analysis.estimate.clone().unwrap();
    assert_eq!(TempoRelation::between(e.bpm.into(), 128.0), Some(TempoRelation::Agrees), "{e:?}");
    assert_eq!((e.key, e.key_confidence), (None, 0.0), "{e:?}");
    let json = serde_json::to_string(&analysis).unwrap();
    assert_eq!(serde_json::from_str::<Analysis>(&json).unwrap(), analysis);
}

/// The waveform `signal` (at 44.1 kHz) draws.
fn waveform_of(dir: &tempfile::TempDir, signal: &[f64]) -> Vec<[u8; 3]> {
    let path = write(dir, "drawn.wav", 44_100, signal);
    let want = Want { estimate: false, loudness: false, waveform: true, grid: false, phrases: false };
    analyze(&path, want, &Ctx::silent()).unwrap().waveform.unwrap().columns
}

/// A bass tone, then a hi-hat's: the lows are drawn where the bass is and the highs where the
/// hi-hat is, a column every 1024 samples.
#[test]
fn a_waveform_draws_each_band() {
    let dir = tempfile::tempdir().unwrap();
    let columns =
        waveform_of(&dir, &[sine(44_100, 2.0, 100.0, 0.5, 0.0), sine(44_100, 2.0, 10_000.0, 0.5, 0.0)].concat());
    assert_eq!(columns.len(), (4 * 44_100usize).div_ceil(1024));
    assert!((COLUMNS_PER_SEC - 44_100.0 / 1024.0).abs() < 1e-12);
    let second = COLUMNS_PER_SEC as usize;
    assert!(columns[..second].iter().all(|[low, mid, high]| low > mid && mid > high), "{:?}", &columns[..second]);
    let last = &columns[columns.len() - second..];
    assert!(last.iter().all(|[low, mid, high]| high > mid && mid >= low), "{last:?}");
}

/// The bands are drawn against one another: highs 20 dB under the lows draw a tenth as high, and
/// a track of nothing but dither (-90 dBFS) draws near 0, not scaled up to fill the height.
#[test]
fn bands_keep_their_ratios_and_quiet_stays_low() {
    let dir = tempfile::tempdir().unwrap();
    let bass = sine(44_100, 2.0, 100.0, 0.5, 0.0);
    let mix: Vec<f64> = bass.iter().zip(sine(44_100, 2.0, 10_000.0, 0.05, 0.0)).map(|(a, b)| a + b).collect();
    let columns = waveform_of(&dir, &mix);
    for [low, _, high] in &columns[2..columns.len() - 2] {
        // A column holds 2.3 cycles of the bass, so its level moves a little with where they fall.
        assert!(*low >= 230 && (f64::from(*high) / f64::from(*low) - 0.1).abs() < 0.015, "{low} {high}");
    }
    let dither: Vec<f64> = (0..44_100 * 2).map(|i| if (i * 7919) % 3 == 0 { 1.0 } else { -1.0 } / 32_767.0).collect();
    let quiet = waveform_of(&dir, &dither);
    assert!(quiet.iter().flatten().all(|&b| b <= 2), "{quiet:?}");
}

/// A track quieter than the floor (an RMS of 0.01) is drawn against it: a 1 kHz tone in both
/// channels at half its RMS (their mix is the tone) draws its mids half as high.
#[test]
fn quiet_is_drawn_against_the_floor() {
    let dir = tempfile::tempdir().unwrap();
    let columns = waveform_of(&dir, &sine(44_100, 2.0, 1_000.0, 0.005 * 2f64.sqrt(), 0.0));
    for [_, mid, _] in &columns[2..columns.len() - 2] {
        assert!((120..=136).contains(mid), "{mid}");
    }
}

/// Column `i` is the audio from `i` columns in to `i + 1`: a tone from 20 columns in to 30 leaves
/// the first 20 silent, fills the next 10, and all but its filters' ringing is gone after.
#[test]
fn columns_are_drawn_where_their_audio_is() {
    let dir = tempfile::tempdir().unwrap();
    let silence = vec![0.0; 20 * 1024];
    let tone: Vec<f64> = sine(44_100, 1.0, 1_000.0, 0.5, 0.0).into_iter().take(10 * 1024).collect();
    let columns = waveform_of(&dir, &[&silence[..], &tone, &silence].concat());
    assert!(columns[..20].iter().all(|c| *c == [0; 3]), "{:?}", &columns[..31]);
    assert!(columns[20..30].iter().all(|c| c[1] >= 250), "{:?}", &columns[..31]);
    assert!(columns[30][1] < 64, "{:?}", &columns[..31]);
}

/// A blip too short for a tempo is measured all the same: no tempo, and its loudness.
#[test]
fn a_blip_keeps_its_loudness() {
    let dir = tempfile::tempdir().unwrap();
    let path = write(&dir, "blip.wav", 44_100, &sine(44_100, 0.05, 440.0, 0.5, 0.0));
    let analysis = analyze(&path, Want::ALL, &Ctx::silent()).unwrap();
    assert_eq!(analysis.estimate.map(|e| e.bpm), Some(0.0));
    let l = analysis.loudness.unwrap();
    assert!((l.sample_peak_dbfs() + 6.0).abs() < 0.1, "{l:?}");
}

/// A stereo 1 kHz sine at -20 dBFS measures -20 LUFS (EBU Tech 3341's first test, at another
/// level), with no loudness range and peaks at its level.
#[test]
fn a_sine_measures_its_level() {
    let dir = tempfile::tempdir().unwrap();
    let path = write(&dir, "sine.wav", 48_000, &sine(48_000, 10.0, 1_000.0, 0.1, 0.0));
    let analysis = analyze(
        &path,
        Want { estimate: false, loudness: true, waveform: false, grid: false, phrases: false },
        &Ctx::silent(),
    )
    .unwrap();
    assert_eq!(analysis.estimate, None);
    let l = analysis.loudness.unwrap();
    assert!((l.integrated_lufs.unwrap() + 20.0).abs() < 0.1, "{l:?}");
    assert!(l.range_lu < 0.1, "{l:?}");
    assert!((l.sample_peak_dbfs() + 20.0).abs() < 0.05, "{l:?}");
    assert!((l.true_peak_dbtp() + 20.0).abs() < 0.1, "{l:?}");
    assert_eq!((l.clipped_runs, l.clipped_samples), (0, 0));
}

/// A sine at a quarter of the sample rate, sampled 45 degrees off its peaks, peaks 3 dB above
/// its highest sample between samples.
#[test]
fn true_peak_finds_peaks_between_samples() {
    let dir = tempfile::tempdir().unwrap();
    let path = write(&dir, "quarter.wav", 44_100, &sine(44_100, 5.0, 44_100.0 / 4.0, 0.5, PI / 4.0));
    let l = analyze(
        &path,
        Want { estimate: false, loudness: true, waveform: false, grid: false, phrases: false },
        &Ctx::silent(),
    )
    .unwrap()
    .loudness
    .unwrap();
    assert!((l.true_peak_dbtp() - l.sample_peak_dbfs() - 3.01).abs() < 0.3, "{l:?}");
    assert!((l.true_peak_dbtp() + 6.02).abs() < 0.3, "{l:?}");
}

/// A 100 Hz sine driven to twice full scale clips flat on every half cycle, in both channels.
#[test]
fn clipping_is_counted_in_runs() {
    let dir = tempfile::tempdir().unwrap();
    let path = write(&dir, "clipped.wav", 44_100, &sine(44_100, 1.0, 100.0, 2.0, 0.0));
    let l = analyze(&path, Want::ALL, &Ctx::silent()).unwrap().loudness.unwrap();
    assert_eq!(l.clipped_runs, 100 * 2 * 2, "{l:?}");
    // Twice a sine reaches full scale for two thirds of every cycle.
    let expected = 44_100.0 * 2.0 / 3.0 * 2.0;
    assert!((l.clipped_samples as f64 / expected - 1.0).abs() < 0.01, "{l:?}");
}

/// Silence has no estimate and no integrated loudness, and serialises without infinities.
#[test]
fn silence_measures_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let path = write(&dir, "silence.wav", 44_100, &vec![0.0; 44_100 * 3]);
    let analysis = analyze(&path, Want::ALL, &Ctx::silent()).unwrap();
    assert_eq!(analysis.estimate, None);
    let l = analysis.loudness.unwrap();
    assert_eq!((l.integrated_lufs, l.sample_peak, l.true_peak), (None, 0.0, 0.0));
    assert_eq!(l.true_peak_dbtp(), f64::NEG_INFINITY);
    let json = serde_json::to_string(&analysis).unwrap();
    assert_eq!(serde_json::from_str::<Analysis>(&json).unwrap(), analysis);
}

#[test]
fn unreadable_files_and_cancelling_are_errors() {
    let dir = tempfile::tempdir().unwrap();
    let gone = dir.path().join("gone.wav");
    let err = analyze(&gone, Want::ALL, &Ctx::silent()).unwrap_err();
    assert!(matches!(&err, Error::Audio(loclib_audio::Error::Io { path, .. }) if *path == gone), "{err}");
    let zero = dir.path().join("zero.wav");
    std::fs::write(&zero, wav(0, 16, 0.0)).unwrap();
    assert!(matches!(analyze(&zero, Want::ALL, &Ctx::silent()), Err(Error::Audio(loclib_audio::Error::Parse { .. }))));
    let path = write(&dir, "sine.wav", 44_100, &sine(44_100, 30.0, 440.0, 0.5, 0.0));
    let ctx = Ctx::silent();
    ctx.cancel.cancel();
    assert!(matches!(analyze(&path, Want::ALL, &ctx), Err(Error::Cancelled(_))));
}

/// Phrases come with the grid they count, from one decode: asked for alone, the grid they're on
/// is worked out but left out. A kick track's phrases run from its first beat to its last, each
/// after the one before, with a mood. Music followed by nearly as much silence ends its phrases a
/// little short of half the grid, which would read as counted at half tempo: its last phrase runs
/// to the grid's end instead.
#[test]
fn phrases_are_worked_out_on_the_grid() {
    use loclib_model::analysis::Mood;
    let dir = tempfile::tempdir().unwrap();
    let kick = kick_track(128.0, 12.0);
    let path = write(&dir, "kick.wav", RATE, &kick);
    let alone = Want { estimate: false, loudness: false, waveform: false, grid: false, phrases: true };
    let a = analyze(&path, alone, &Ctx::silent()).unwrap();
    assert_eq!(a.grid, None);
    let with_grid = Want { grid: true, ..alone };
    let both = analyze(&path, with_grid, &Ctx::silent()).unwrap();
    assert_eq!(both.phrases, a.phrases);
    let s = a.phrases.unwrap();
    let beats = both.grid.unwrap().beats(both.duration_secs);
    assert!(matches!(s.mood, Mood::High | Mood::Mid | Mood::Low));
    assert_eq!(s.phrases[0].start_beat, 1, "{s:?}");
    assert!(s.phrases.windows(2).all(|w| w[0].end_beat == w[1].start_beat), "{s:?}");
    assert_eq!(s.beat_scale(beats.len()), 1, "{s:?}");

    let silence = vec![0.0; kick.len() * 9 / 10];
    let path = write(&dir, "then-silence.wav", RATE, &[kick, silence].concat());
    let a = analyze(&path, with_grid, &Ctx::silent()).unwrap();
    let (s, beats) = (a.phrases.unwrap(), a.grid.unwrap().beats(a.duration_secs));
    assert_eq!(s.beat_scale(beats.len()), 1, "{s:?} on {} beats", beats.len());

    // Phrases ending half way through a grid of 16 run to its end.
    let up = |start_beat, end_beat| loclib_model::analysis::Phrase {
        kind: loclib_model::analysis::PhraseKind::Up,
        start_beat,
        end_beat,
        fill_beat: None,
    };
    let half = SongStructure { mood: Mood::High, phrases: vec![up(1, 5), up(5, 9)] };
    assert_eq!(whole_tempo(half, 16).phrases, [up(1, 5), up(5, 17)]);
}

/// For any phrases, on any grid, [`whole_tempo`] reads them at the grid's tempo, changing nothing
/// but the end of the last where they'd read at half of it.
#[hegel::test(test_cases = 200)]
fn prop_phrases_read_at_the_grids_tempo(tc: hegel::TestCase) {
    use hegel::generators as gs;
    use loclib_model::analysis::{Mood, Phrase, PhraseKind};
    let lengths = tc.draw(gs::vecs(gs::integers::<u16>().min_value(1).max_value(64)).min_size(1).max_size(12));
    let mut start = 1u16;
    let phrases: Vec<Phrase> = lengths
        .iter()
        .map(|n| {
            let p = Phrase { kind: PhraseKind::Up, start_beat: start, end_beat: start + n, fill_beat: None };
            start += n;
            p
        })
        .collect();
    let end = usize::from(start);
    let grid = tc.draw(gs::integers::<usize>().min_value(end.saturating_sub(1)).max_value(end * 3));
    let s = SongStructure { mood: Mood::High, phrases };
    let read = whole_tempo(s.clone(), grid);
    assert_eq!(read.beat_scale(grid), 1, "{read:?} on {grid} beats");
    let last = s.phrases.len() - 1;
    assert_eq!(read.phrases[..last], s.phrases[..last]);
    match s.beat_scale(grid) {
        1 => assert_eq!(read, s),
        _ => assert_eq!(usize::from(read.phrases[last].end_beat), grid + 1),
    }
}
