//! Properties of whole analyses, from synthesised audio written as WAV files.

use std::f64::consts::PI;
use std::path::{Path, PathBuf};

use hegel::TestCase;
use hegel::generators as gs;
use loclib_analysis::tempo::TempoRelation;
use loclib_analysis::{COLUMNS_PER_SEC, Error, VERSION, Want, analyze};
use loclib_audio::MAX_RATE;
use loclib_progress::Ctx;
use loclib_testkit::audio::wav_of;

/// A 16-bit stereo WAV of `signal` (full scale ±1.0, clamped) in both channels.
fn write(dir: &Path, rate: u32, signal: &[f64]) -> PathBuf {
    let path = dir.join("x.wav");
    let pcm: Vec<i32> = signal.iter().map(|s| (s.clamp(-1.0, 1.0) * 32_767.0).round() as i32).collect();
    std::fs::write(&path, wav_of(rate, 16, pcm.into_iter())).unwrap();
    path
}

/// A click on every beat at `bpm`: a burst of a 2 kHz tone, decaying fast.
fn clicks(rate: u32, bpm: f64, secs: f64) -> Vec<f64> {
    let beat = 60.0 / bpm;
    (0..(rate as f64 * secs) as usize)
        .map(|i| {
            let since = (i as f64 / rate as f64) % beat;
            0.8 * (-since * 60.0).exp() * (2.0 * PI * 2_000.0 * since).sin()
        })
        .collect()
}

/// A click track at any tempo DJs play is heard at that tempo, or at half or double it (the
/// octave errors every tempo estimator makes).
#[hegel::test(test_cases = 2)]
fn prop_click_tracks_are_heard_at_their_tempo(tc: TestCase) {
    let bpm = tc.draw(gs::floats::<f64>().min_value(90.0).max_value(150.0));
    let dir = tempfile::tempdir().unwrap();
    let path = write(dir.path(), 44_100, &clicks(44_100, bpm, 8.0));
    let analysis = analyze(
        &path,
        Want { estimate: true, loudness: false, waveform: false, grid: false, phrases: false },
        &Ctx::silent(),
    )
    .unwrap();
    let e = analysis.estimate.unwrap();
    let heard = TempoRelation::between(e.bpm.into(), bpm);
    assert!(
        matches!(heard, Some(TempoRelation::Agrees | TempoRelation::Half | TempoRelation::Double)),
        "{bpm} BPM heard as {e:?}"
    );
    assert!((0.0..=1.0).contains(&e.bpm_confidence) && (0.0..=1.0).contains(&e.key_confidence), "{e:?}");
}

/// A 1 kHz sine at any level, rate and length measures that level: its integrated loudness in
/// LUFS and its peak in dBFS are its level in dB, it has no loudness range and doesn't clip.
/// Only what's asked for is measured, and the length is the file's either way.
#[hegel::test(test_cases = 6)]
fn prop_a_sine_measures_its_level_whatever_it_is(tc: TestCase) {
    let level = tc.draw(gs::floats::<f64>().min_value(0.05).max_value(0.95));
    let rate = tc.draw(gs::sampled_from(vec![44_100, 48_000]));
    let secs = tc.draw(gs::floats::<f64>().min_value(0.5).max_value(1.5));
    let loudness = tc.draw(gs::booleans());
    let dir = tempfile::tempdir().unwrap();
    let n = (rate as f64 * secs) as usize;
    let sine: Vec<f64> = (0..n).map(|i| level * (2.0 * PI * 1_000.0 * i as f64 / rate as f64).sin()).collect();
    let path = write(dir.path(), rate, &sine);
    let analysis = analyze(
        &path,
        Want { estimate: false, loudness, waveform: false, grid: false, phrases: false },
        &Ctx::silent(),
    )
    .unwrap();
    assert_eq!((analysis.version, analysis.estimate.is_some()), (VERSION, false));
    assert!((analysis.duration_secs - n as f64 / rate as f64).abs() < 1e-9, "{analysis:?}");
    let Some(l) = analysis.loudness else { return assert!(!loudness) };
    let db = 20.0 * level.log10();
    assert!((l.integrated_lufs.unwrap() - db).abs() < 0.2, "{db} dB: {l:?}");
    assert!(
        (l.sample_peak_dbfs() - db).abs() < 0.05 && l.true_peak_dbtp() >= l.sample_peak_dbfs() - 0.05,
        "{db}: {l:?}"
    );
    assert!(l.range_lu < 0.5 && (l.clipped_runs, l.clipped_samples) == (0, 0), "{l:?}");
}

/// Any WAV, at any rate a file can say and any length up to a moment, is analysed for what's
/// asked of it: as long as the file, its loudness and waveform when asked for, and its tempo and
/// key when asked for and there's sound to estimate. A rate over [`MAX_RATE`] is refused before
/// anything is decoded, whatever's asked, as that file's audio error; below it only the loudness
/// meter refuses a rate, one under the 16 Hz it takes, as that file's analyzer error. A cancelled
/// analysis is cancelled, and a file that isn't there is that file's error.
#[hegel::test(test_cases = 6)]
// A last column of one sample, and a last column filled exactly.
#[hegel::explicit_test_case(rate = 44_100u32, frames = 1_025usize, level = 0.5f64)]
#[hegel::explicit_test_case(rate = 44_100u32, frames = 2_048usize, level = 0.5f64)]
fn prop_files_are_analysed_for_what_is_asked(tc: TestCase) {
    let rate = tc.draw(gs::sampled_from(vec![8, 15, 16, 22_050, 44_100, 3_000_000]));
    // Up to a quarter of a second, and a few frames at least.
    let frames = tc.draw(gs::integers::<usize>().min_value(1).max_value((rate as usize / 4).clamp(3, 4_000)));
    let level = tc.draw(gs::sampled_from(vec![0.0, 0.5]));
    let signal: Vec<f64> = (0..frames).map(|i| level * ((i * 7919 % 2001) as f64 / 1000.0 - 1.0)).collect();
    let sound = signal.iter().any(|s| (s * 32_767.0).round() != 0.0);
    let dir = tempfile::tempdir().unwrap();
    let path = write(dir.path(), rate, &signal);
    let gone = dir.path().join("gone.wav");
    for want in (0..32).map(|i| Want {
        estimate: i & 1 != 0,
        loudness: i & 2 != 0,
        waveform: i & 4 != 0,
        grid: i & 8 != 0,
        phrases: i & 16 != 0,
    }) {
        let Want { estimate, loudness, waveform, grid, .. } = want;
        let too_fast = rate > MAX_RATE;
        let refused = loudness && rate < 16;
        match analyze(&path, want, &Ctx::silent()) {
            Err(Error::Audio(loclib_audio::Error::Parse { path: at, message })) if too_fast => {
                assert!(at == path && message.contains("768 kHz"), "{message}")
            }
            Err(Error::Analyzer { path: at, .. }) if refused => assert_eq!(at, path),
            Ok(a) if !refused && !too_fast => {
                assert!((a.duration_secs - frames as f64 / f64::from(rate)).abs() < 1e-9, "{a:?}");
                let measured = (a.loudness.is_some(), a.estimate.is_some(), a.waveform.is_some());
                assert_eq!(measured, (loudness, estimate && sound, waveform), "{a:?}");
                assert!(grid || a.grid.is_none(), "{a:?}");
                assert!(sound || a.grid.is_none(), "{a:?}");
                // A quarter of a second has no grid to count phrases on, asked for or not.
                assert!(a.phrases.is_none(), "{a:?}");
                // Between samples a signal only peaks higher, and silence has no peak at all.
                if let Some(l) = &a.loudness {
                    assert!(l.true_peak_dbtp() >= l.sample_peak_dbfs() - 0.05, "{l:?}");
                    assert_eq!(l.sample_peak_dbfs() == f64::NEG_INFINITY, !sound, "{l:?}");
                }
                // A column for every 1024 samples of the mono mix at 44.1 kHz (the last however
                // few), and silence draws none.
                if let Some(w) = &a.waveform {
                    let resampled = (frames as u64 * 44_100).div_ceil(u64::from(rate));
                    assert_eq!(w.columns.len() as u64, resampled.div_ceil(1024), "{w:?}");
                    assert_eq!(COLUMNS_PER_SEC, 44_100.0 / 1024.0);
                    assert!(sound || w.columns.iter().all(|c| *c == [0; 3]), "{w:?}");
                }
            }
            other => panic!("{rate} Hz, {frames} frames, {want:?}: {other:?}"),
        }
        let ctx = Ctx::silent();
        ctx.cancel.cancel();
        let cancelled = analyze(&path, want, &ctx);
        // The header's rate is refused on opening the file, and the meter's at the first packet,
        // both before the cancel is seen.
        let stopped = match &cancelled {
            Err(Error::Cancelled(_)) => !too_fast,
            Err(Error::Audio(loclib_audio::Error::Parse { .. })) => too_fast,
            Err(Error::Analyzer { .. }) => refused,
            _ => false,
        };
        assert!(stopped, "{want:?}: {cancelled:?}");
        let err = analyze(&gone, want, &Ctx::silent()).unwrap_err();
        assert!(matches!(&err, Error::Audio(loclib_audio::Error::Io { path, .. }) if *path == gone), "{err}");
    }
}

/// Phrases worked out on any grid of a track whose kick comes in and goes: they follow one another
/// from the first beat, start on a bar (or the first beat), are named as the mood names them (so
/// rekordbox's `PSSI` can hold them), and give the models a row for each phrase to fit to.
#[hegel::test(test_cases = 4)]
fn prop_phrases_follow_one_another_on_the_bars(tc: TestCase) {
    use loclib_analysis::RATE;
    use loclib_analysis::phrases::{phrases, training_rows};
    use loclib_model::analysis::{Beat, Mood};

    let bpm = tc.draw(gs::floats::<f64>().min_value(100.0).max_value(180.0));
    let bars = tc.draw(gs::integers::<usize>().min_value(4).max_value(24));
    let from = tc.draw(gs::integers::<usize>().min_value(0).max_value(bars - 1));
    let to = tc.draw(gs::integers::<usize>().min_value(from + 1).max_value(bars));
    let first = tc.draw(gs::integers::<u16>().min_value(1).max_value(4));
    let mood = tc.draw(gs::sampled_from(vec![None, Some(Mood::High), Some(Mood::Mid), Some(Mood::Low)]));
    let beat = 60.0 / bpm;
    let rate = f64::from(RATE);
    let mono: Vec<f32> = (0..(bars as f64 * 4.0 * beat * rate) as usize)
        .map(|i| {
            let t = i as f64 / rate;
            let since = t % beat;
            let kick = if (from..to).contains(&((t / beat / 4.0) as usize)) {
                0.6 * (-since * 25.0).exp() * (2.0 * PI * 60.0 * since).sin()
            } else {
                0.0
            };
            (kick + 0.05 * (2.0 * PI * 220.0 * t).sin()) as f32
        })
        .collect();
    let beats: Vec<Beat> = (0..bars * 4)
        .map(|i| Beat {
            beat_number: ((usize::from(first) - 1 + i) % 4 + 1) as u16,
            bpm,
            time_ms: (i as f64 * beat * 1000.0) as u32,
        })
        .collect();
    let Some(s) = phrases(&mono, &beats, mood) else { return };
    if let Some(m) = mood {
        assert_eq!(s.mood, m);
    }
    assert_eq!(s.phrases[0].start_beat, 1, "{s:?}");
    for (i, p) in s.phrases.iter().enumerate() {
        assert!(p.end_beat > p.start_beat && usize::from(p.end_beat) <= beats.len() + 1, "{s:?}");
        if let Some(next) = s.phrases.get(i + 1) {
            assert_eq!(p.end_beat, next.start_beat, "{s:?}");
            assert_eq!(beats[usize::from(next.start_beat) - 1].beat_number, 1, "{s:?}");
        }
        assert!(loclib_anlz::kind_number(s.mood, p.kind).is_some(), "{s:?}");
    }
    let starts: Vec<usize> = s.phrases.iter().map(|p| usize::from(p.start_beat) - 1).collect();
    let rows = training_rows(&mono, &beats, &starts).unwrap();
    assert_eq!(rows.segments.len(), s.phrases.len(), "{s:?}");
}
