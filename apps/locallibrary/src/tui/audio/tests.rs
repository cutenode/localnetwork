use loclib_testkit::audio::{be, m4a, mp4_empty_tables, mp4_full};
use rodio::buffer::SamplesBuffer;

use super::*;

/// A stereo track at 1 kHz whose samples count up from 0: frame `f` is `[2f, 2f + 1]`.
fn counting(frames: u32) -> SamplesBuffer {
    let data: Vec<f32> = (0..frames * 2).map(|i| i as f32).collect();
    SamplesBuffer::new(ChannelCount::new(2).unwrap(), SampleRate::new(1000).unwrap(), data)
}

fn ms(n: u64) -> Duration {
    Duration::from_millis(n)
}

/// The frames `n` frames of playback play (by their left sample).
fn play<S: Source>(l: &mut Looper<S>, n: usize) -> Vec<u32> {
    (0..n * 2).filter_map(|_| l.next()).step_by(2).map(|s| s as u32 / 2).collect()
}

#[test]
fn loops_repeat_on_the_frame_and_play_on_once_exited() {
    let head = Arc::new(Playhead::default());
    let mut l = Looper::new(counting(100), head.clone());
    head.set_loop(Some((ms(10), ms(14))));
    assert_eq!(play(&mut l, 20), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 10, 11, 12, 13, 10, 11]);
    assert!(l.replay.is_some(), "the second time round comes from memory");
    assert_eq!(head.position(), ms(12));
    // Exited: round to the loop's end, then on through it.
    head.set_loop(None);
    assert_eq!(play(&mut l, 5), [12, 13, 14, 15, 16]);
    assert_eq!(head.position(), ms(17));
}

#[test]
fn a_loop_set_inside_it_goes_back_by_seeking_then_from_memory() {
    let head = Arc::new(Playhead::default());
    let mut l = Looper::new(counting(100), head.clone());
    play(&mut l, 12);
    head.set_loop(Some((ms(10), ms(14))));
    assert_eq!(play(&mut l, 10), [12, 13, 10, 11, 12, 13, 10, 11, 12, 13]);
    assert!(l.replay.is_some());
    // Seeking inside the loop stays in memory; seeking out of it plays the track.
    l.try_seek(ms(11)).unwrap();
    assert_eq!(play(&mut l, 4), [11, 12, 13, 10]);
    head.set_loop(None);
    l.try_seek(ms(50)).unwrap();
    assert_eq!(play(&mut l, 3), [50, 51, 52]);
}

#[test]
fn halving_a_loop_keeps_the_playhead_as_far_round() {
    let head = Arc::new(Playhead::default());
    let mut l = Looper::new(counting(100), head.clone());
    head.set_loop(Some((ms(10), ms(18))));
    play(&mut l, 24); // twice round to frame 16, from memory
    assert_eq!(head.position(), ms(16));
    head.set_loop(Some((ms(10), ms(14))));
    assert_eq!(play(&mut l, 6), [12, 13, 10, 11, 12, 13]);
    // Doubled again at its end: on to the new end.
    head.set_loop(Some((ms(10), ms(18))));
    assert_eq!(play(&mut l, 10), [14, 15, 16, 17, 10, 11, 12, 13, 14, 15]);
    // Exited while keeping it: nothing more is kept past its end.
    head.set_loop(None);
    play(&mut l, 20);
    assert_eq!(l.kept.len(), 16);
}

#[test]
fn a_seek_that_keeps_time_adds_what_played_meanwhile() {
    let head = Arc::new(Playhead::default());
    let mut l = Looper::new(counting(100), head.clone());
    play(&mut l, 5);
    head.since.store(3, Ordering::Relaxed);
    l.try_seek(ms(40)).unwrap();
    assert_eq!(play(&mut l, 2), [42, 43]);
    // Only that seek: the next lands where it's asked.
    l.try_seek(ms(40)).unwrap();
    assert_eq!(play(&mut l, 1), [40]);
}

/// A 16-bit mono WAV file at `rate`: `n` samples of `value`.
pub fn wav(rate: u32, n: usize, value: i16) -> Vec<u8> {
    wav_of(rate, &vec![value; n])
}

/// A 16-bit mono WAV file at `rate` holding `samples`.
pub fn wav_of(rate: u32, samples: &[i16]) -> Vec<u8> {
    let data: Vec<u8> = samples.iter().flat_map(|s| s.to_le_bytes()).collect();
    let mut wav = Vec::new();
    wav.extend(b"RIFF");
    wav.extend((36 + data.len() as u32).to_le_bytes());
    wav.extend(b"WAVEfmt ");
    for (v, n) in [(16u32, 4), (1, 2), (1, 2), (rate, 4), (rate * 2, 4), (2, 2), (16, 2)] {
        wav.extend(&v.to_le_bytes()[..n]);
    }
    wav.extend(b"data");
    wav.extend((data.len() as u32).to_le_bytes());
    wav.extend(data);
    wav
}

/// A file that panics the decoder (a WAV saying 0 Hz) fails to open on the worker, rather
/// than taking the player down.
#[test]
fn a_file_that_crashes_the_decoder_fails_to_open() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("zero.wav");
    std::fs::write(&path, wav(0, 100, 1)).unwrap();
    let err = open_file(&path).err().expect("no decoder for it");
    assert!(format!("{err:#}").contains("crashed"), "{err:#}");
}

/// An M4A (with no audio) whose ALAC setup says 0 Hz where its container says 8 kHz: the
/// decoder opens, and only asking it for the rate panics. That's asked on the worker too, so
/// the file fails to open there instead of panicking the UI thread when it starts playing.
#[test]
fn a_file_whose_decoder_says_0_hz_fails_to_open() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("zero.m4a");
    std::fs::write(&path, m4a(0, &mp4_empty_tables(), &[])).unwrap();
    let err = open_file(&path).err().expect("no decoder for it");
    assert!(format!("{err:#}").contains("crashed"), "{err:#}");
}

/// An M4A whose `stsz` claims 4 billion sample sizes it doesn't hold (symphonia would ask for
/// 16 GiB, aborting the player where memory isn't overcommitted) fails to open instead.
#[test]
fn an_m4a_claiming_more_samples_than_it_holds_fails_to_open() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("huge.m4a");
    let stsz = mp4_full(b"stsz", &be(&[0, u32::MAX]));
    std::fs::write(&path, m4a(8_000, &[mp4_empty_tables(), stsz].concat(), &[])).unwrap();
    let err = open_file(&path).err().expect("refused");
    assert!(format!("{err:#}").contains("sample table claims more"), "{err:#}");
}

/// A file opened to start further in (auto cue) plays from there, and says so.
#[test]
fn files_start_where_asked() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("ramp.wav");
    std::fs::write(&path, wav_of(8000, &(0..800).collect::<Vec<i16>>())).unwrap();
    let (mut audio, mut out) = Audio::offline(8000);
    audio.set_volume(1.0);
    let mut file = open_file(&path).unwrap();
    file.start = Some(ms(50));
    audio.play(file, false);
    assert_eq!(audio.position(), ms(50));
    let first = out.next().unwrap();
    assert_eq!((first * 32768.0).round(), 400.0);
}

/// An MP3 plays without the silence its encoder put at either end, as its LAME tag says (the
/// encoder's delay and padding), and is as long as what's left; one with no tag plays every frame.
#[test]
fn mp3s_play_gapless() {
    use loclib_testkit::audio::{MP3_FRAME_SAMPLES, mp3};

    let dir = tempfile::tempdir().unwrap();
    let frames = 40;
    for (gapless, trimmed) in [(Some((1105, 1000)), 2105), (None, 0)] {
        let path = dir.path().join("set.mp3");
        std::fs::write(&path, mp3(frames, gapless)).unwrap();
        let file = open_file(&path).unwrap();
        let samples = u64::from(frames * MP3_FRAME_SAMPLES) - trimmed;
        assert_eq!(file.format, (2, 44_100), "{gapless:?}");
        let frames_long = file.duration.map(|d| (d.as_secs_f64() * 44_100.0).round() as u64);
        assert_eq!(frames_long, Some(samples), "{gapless:?}");
        assert_eq!(file.decoder.count() as u64, samples * 2, "{gapless:?}");
    }
}

/// A track queued behind the playing one starts the moment it ends; one queued and dropped
/// never plays.
#[test]
fn queued_tracks_follow_without_a_gap() {
    let dir = tempfile::tempdir().unwrap();
    let (a, b, c) = (dir.path().join("a.wav"), dir.path().join("b.wav"), dir.path().join("c.wav"));
    std::fs::write(&a, wav(8000, 800, 1000)).unwrap();
    std::fs::write(&b, wav(8000, 800, -2000)).unwrap();
    std::fs::write(&c, wav(16000, 800, 1000)).unwrap();
    let (mut audio, mut out) = Audio::offline(8000);
    audio.set_volume(1.0);
    assert!(audio.queue(open_file(&b).unwrap()).is_err(), "nothing playing");
    audio.play(open_file(&a).unwrap(), false);
    assert!(audio.queue(open_file(&c).unwrap()).is_err(), "another sample rate");
    assert!(audio.queue(open_file(&b).unwrap()).is_ok());
    assert!(!audio.advanced());
    let played: Vec<f32> = (&mut out).take(1000).collect();
    let near = |s: &[f32], v: f32| s.iter().all(|x| (x - v / 32768.0).abs() < 1e-3);
    assert!(near(&played[..800], 1000.0) && near(&played[800..], -2000.0), "straight on: {:?}", &played[795..805]);
    assert!(audio.advanced() && !audio.advanced());
    assert_eq!(audio.position(), ms(25));
    // Queued, then dropped: once b ends, nothing.
    assert!(audio.queue(open_file(&a).unwrap()).is_ok());
    audio.unqueue();
    let rest: Vec<f32> = (&mut out).take(800).collect();
    assert!(near(&rest[..600], -2000.0) && rest[600..].iter().all(|s| *s == 0.0));
    assert!(audio.finished() && !audio.advanced());
}

/// Made-up outputs for tests (which never open the machine's): the default, and "Phones".
/// What plays through them goes nowhere.
pub const OUTPUTS: Outputs = Outputs {
    list: || Ok((vec!["Phones".into()], None)),
    open: |name| match name {
        Some("Phones") | None => {
            let (mut a, _) = Audio::offline(8000);
            a.device = name.map(str::to_string);
            Ok(a)
        }
        Some(n) => anyhow::bail!("no output called {n}"),
    },
};

/// An output that isn't there doesn't open; asked for, the default opens instead and says
/// why.
#[test]
fn outputs_by_name_fall_back_to_the_default() {
    let outputs = OUTPUTS;
    let (audio, why) = outputs.open_preferring(Some("No Such Output 1234"));
    assert!(why.is_some_and(|w| w.contains("No Such Output 1234")));
    assert_eq!(audio.unwrap().device(), None, "the default");
    let (audio, why) = outputs.open_preferring(Some("Phones"));
    assert_eq!((audio.unwrap().device(), why), (Some("Phones"), None));
    assert!((Outputs::NONE.open)(None).is_err() && (Outputs::NONE.list)().unwrap().0.is_empty());
}

/// Whatever goes wrong with an output or a track is said: an output asked for by name opens when
/// it's there, else the default does and says why; whatever an output's stream says, the last of
/// it is told once; a track whose file has gone says it couldn't be opened; and a track ends
/// saying why when it has no audio in it or breaks as it plays, and says nothing when it plays
/// through. The player's queue test gets to each of these only when its tracks have opened in
/// time, and to a file that's gone only when it takes one away before the opener gets to it.
#[hegel::test(test_cases = 20)]
fn prop_what_goes_wrong_with_an_output_or_a_track_is_said(tc: hegel::TestCase) {
    use hegel::generators as gs;
    // No output is called this.
    let missing = tc.draw(gs::from_regex("[A-Za-z ]{0,12}").fullmatch(true)) + " (unplugged)";
    for (name, device) in [(Some("Phones"), Some("Phones")), (Some(missing.as_str()), None), (None, None)] {
        let (audio, why) = OUTPUTS.open_preferring(name);
        assert_eq!(audio.unwrap().device(), device, "{name:?}");
        let fell_back = name.is_some() && device.is_none();
        let named_why = why.as_deref().map(|w| w.contains(&missing));
        assert_eq!(named_why, fell_back.then_some(true), "{name:?}: {why:?}");
    }

    let (mut audio, mut out) = Audio::offline(8000);
    let mut last = None;
    for _ in 0..tc.draw(gs::integers::<usize>().min_value(1).max_value(4)) {
        let said = (tc.draw(gs::text().alphabet("abc ").max_size(20)), tc.draw(gs::booleans()));
        audio.stream_failed(&said.0, said.1);
        last = Some(said);
    }
    assert_eq!(audio.stream_error(), last);
    assert_eq!(audio.stream_error(), None, "told once");

    let dir = tempfile::tempdir().unwrap();
    let file = |name: &str, n: usize| {
        let path = dir.path().join(name);
        std::fs::write(&path, wav(8000, n, 1000)).unwrap();
        open_file(&path).unwrap()
    };
    let gone = dir.path().join(tc.draw(gs::sampled_from(&["gone.wav", "gone.mp3", "gone.m4a", "gone.flac"][..])));
    let err = format!("{:#}", open_file(&gone).err().expect("nothing to open"));
    assert!(err.starts_with(&format!("opening {}: ", gone.display())), "{err}");
    let frames = tc.draw(gs::integers::<usize>().min_value(1).max_value(400));
    audio.play(file("empty.wav", 0), false);
    (&mut out).take(10).for_each(drop);
    assert_eq!(audio.broken().as_deref(), Some("there's no audio in it"));
    audio.play(file("whole.wav", frames), false);
    (&mut out).take(frames + 10).for_each(drop);
    assert!(audio.finished() && audio.broken().is_none(), "played through");
    audio.play(file("breaks.wav", frames), false);
    (&mut out).take(tc.draw(gs::integers::<usize>().max_value(frames - 1))).for_each(drop);
    let why = tc.draw(gs::text().alphabet("abc ").min_size(1).max_size(20));
    audio.break_playing(&why);
    (&mut out).take(frames).for_each(drop);
    assert_eq!(audio.broken(), Some(why));
}

/// The silent output plays to no one, at the pace a device would: half a second on, the track
/// has moved on by about that much, not run to its end.
#[test]
fn the_silent_output_plays_in_real_time() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("ten-seconds.wav");
    std::fs::write(&path, wav(8000, 80_000, 1000)).unwrap();
    assert!((Outputs::SILENT.list)().unwrap().0.is_empty());
    let mut audio = (Outputs::SILENT.open)(None).unwrap();
    audio.play(open_file(&path).unwrap(), false);
    std::thread::sleep(ms(500));
    let at = audio.position();
    assert!(at >= ms(100) && at <= ms(3000), "{at:?}");
}

/// A loop goes round as the track plays through the player, and once exited, playback
/// carries on through its end.
#[test]
fn loops_through_the_output() {
    let (mut audio, mut out) = Audio::offline(8000);
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("silence.wav");
    std::fs::write(&path, wav(8000, 3 * 8000, 0)).unwrap();
    audio.play(open_file(&path).unwrap(), false);
    audio.set_loop(Some((ms(200), ms(400))));
    // Three times round and most of the way to the loop's end again.
    (&mut out).take(7000).for_each(drop);
    let pos = audio.position();
    assert!(pos >= ms(200) && pos < ms(400), "{pos:?}");
    audio.set_loop(None);
    (&mut out).take(4000).for_each(drop);
    assert!(audio.position() > ms(400), "{:?}", audio.position());
}

/// A seek is asked of the audio thread, which makes it before its next frame: asking never
/// waits for it (an output that's gone never would), and the playhead says where it's going
/// meanwhile. (The player is on a thread of its own, so a seek that waits fails the test
/// rather than hanging it.)
#[test]
fn seeks_wait_for_the_audio_thread_not_the_other_way_round() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("ramp.wav");
    std::fs::write(&path, wav_of(8000, &(0..8000).collect::<Vec<i16>>())).unwrap();
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let (mut audio, mut out) = Audio::offline(8000);
        audio.set_volume(1.0);
        audio.play(open_file(&path).unwrap(), false);
        (&mut out).take(10).for_each(drop);
        // Nothing reads the mixer while it's asked, as with an output that's been unplugged.
        audio.seek(ms(500), false);
        let _ = tx.send(audio.position());
        let sample = out.next().unwrap();
        assert!(!audio.seek_failed());
        let _ = tx.send(ms((sample * 32768.0).round() as u64 / 8));
    });
    let said = rx.recv_timeout(Duration::from_secs(10)).expect("the seek waited for the output");
    assert_eq!(said, ms(500));
    assert_eq!(rx.recv().unwrap(), ms(500), "it plays on from there");
}

/// Seeking out of a loop playing from memory, asked in the middle of a frame: the frame
/// finishes, then the track plays on from the seek, left channel first.
#[test]
fn seeks_out_of_a_kept_loop_keep_the_channels_in_order() {
    let head = Arc::new(Playhead::default());
    let mut l = Looper::new(counting(100), head.clone());
    head.set_loop(Some((ms(10), ms(14))));
    play(&mut l, 16);
    assert!(l.replay.is_some());
    let left = l.next().unwrap() as u32;
    l.try_seek(ms(50)).unwrap();
    let rest: Vec<u32> = (&mut l).take(5).map(|s| s as u32).collect();
    assert_eq!(rest, [left + 1, 100, 101, 102, 103]);
}

/// A source that panics after so many samples, as a decoder tripping over a bad frame might.
struct Breaks<S>(S, usize);

impl<S: Source> Iterator for Breaks<S> {
    type Item = Sample;

    fn next(&mut self) -> Option<Sample> {
        self.1 = self.1.checked_sub(1).expect("a bad frame");
        self.0.next()
    }
}

impl<S: Source> Source for Breaks<S> {
    fn current_span_len(&self) -> Option<usize> {
        self.0.current_span_len()
    }

    fn channels(&self) -> ChannelCount {
        self.0.channels()
    }

    fn sample_rate(&self) -> SampleRate {
        self.0.sample_rate()
    }

    fn total_duration(&self) -> Option<Duration> {
        self.0.total_duration()
    }
}

/// A track whose decoder panics part-way ends there and says why, rather than taking the
/// output's stream (or the player) down with it.
#[test]
fn a_track_that_panics_ends_and_says_why() {
    let head = Arc::new(Playhead::default());
    let mut l = Looper::new(Breaks(counting(100), 6), head.clone());
    assert_eq!(play(&mut l, 5), [0, 1, 2]);
    assert!(l.next().is_none() && head.ended.load(Ordering::Acquire));
    let why = head.broke.lock().unwrap().clone().unwrap_or_default();
    assert!(why.contains("a bad frame"), "{why}");
}

/// An output that went away says so, and a glitch after it doesn't hide that.
#[cfg(feature = "playback")]
#[test]
fn stream_errors_say_when_the_output_is_gone() {
    use rodio::cpal::StreamError;
    let errors = StreamErrors::default();
    stream_error(&errors, StreamError::BufferUnderrun);
    assert!(errors.lock().unwrap().as_ref().is_some_and(|(_, gone)| !gone));
    stream_error(&errors, StreamError::DeviceNotAvailable);
    stream_error(&errors, StreamError::BufferUnderrun);
    let (said, gone) = errors.lock().unwrap().take().unwrap();
    assert!(gone && said.contains("no longer available"), "{said}");
}

#[test]
fn tap_mixes_frames_to_mono_and_keeps_the_latest() {
    let tap = Arc::new(Tap::default());
    let source = rodio::source::SineWave::new(441.0).take_duration(Duration::from_millis(10));
    let stereo = rodio::source::ChannelVolume::new(source, vec![1.0, 0.5]);
    let n = Tapped::new(stereo, tap.clone()).count();
    assert!(n > 0 && n % 2 == 0);
    assert_eq!(tap.written(), n / 2);
    let mut out = vec![0.0; 4];
    tap.latest(&mut out);
    // Each mono sample is the average of the two channels: 0.75 x the sine.
    assert!(out.iter().all(|s| s.abs() <= 0.75 + 1e-4));
    assert!(out.iter().any(|s| s.abs() > 0.01));
}

/// The visualisers get the tap's latest samples only while it plays and something new has.
#[test]
fn the_tap_reads_only_what_is_new() {
    let (tap, mut reader) = (Tap::default(), TapReader::default());
    (0..3).for_each(|i| tap.push(i as f32));
    assert_eq!(reader.read(&tap, false), None);
    tap.push(3.0);
    let latest = reader.read(&tap, true).unwrap();
    assert_eq!(latest.len(), FFT_SIZE);
    assert_eq!(latest[FFT_SIZE - 4..], [0.0f32, 1.0, 2.0, 3.0]);
    assert_eq!(reader.read(&tap, true), None);
}

/// A track that can't seek ([`Breaks`] never breaks this soon, and doesn't seek).
fn unseekable() -> Breaks<SamplesBuffer> {
    Breaks(counting(100), usize::MAX)
}

/// A seek the track can't make is flagged for the UI, and the track plays on from where
/// it was.
#[test]
fn a_seek_the_track_cant_make_plays_on() {
    let head = Arc::new(Playhead::default());
    let mut l = Looper::new(unseekable(), head.clone());
    play(&mut l, 3);
    l.try_seek(ms(50)).unwrap();
    assert_eq!(play(&mut l, 2), [3, 4]);
    assert!(head.seek_failed.load(Ordering::Relaxed));
}

/// A loop set inside it, in a track that can't seek back to its start, plays on through
/// its end and stops looping.
#[test]
fn a_loop_the_track_cant_go_back_in_plays_on() {
    let head = Arc::new(Playhead::default());
    let mut l = Looper::new(unseekable(), head.clone());
    play(&mut l, 12);
    head.set_loop(Some((ms(10), ms(14))));
    assert_eq!(play(&mut l, 4), [12, 13, 14, 15]);
    assert!(!head.is_looping());
}

/// The loop playing set again, unchanged: it goes on from memory where it was.
#[test]
fn setting_the_same_loop_again_changes_nothing() {
    let head = Arc::new(Playhead::default());
    let mut l = Looper::new(counting(100), head.clone());
    head.set_loop(Some((ms(10), ms(14))));
    play(&mut l, 20);
    head.set_loop(Some((ms(10), ms(14))));
    assert_eq!(play(&mut l, 4), [12, 13, 10, 11]);
}

/// A track played to its end has nothing left of its span, so a queue goes on to the next
/// track's channels and rate.
#[test]
fn a_track_at_its_end_ends_its_span() {
    let head = Arc::new(Playhead::default());
    let mut l = Looper::new(counting(2), head.clone());
    assert_eq!(play(&mut l, 3), [0, 1]);
    assert_eq!(l.current_span_len(), Some(0));
}

/// What a person hears from a track played with loops set, changed and let go of, and seeks:
/// a playhead moving through the track a frame at a time, which a loop playing sends back to its
/// start at its end; a loop made longer or shorter (same start) takes a playhead past its new end
/// as far round it as it was; one set behind the playhead isn't gone back to; a seek moves the
/// playhead, before the next frame. What's played round a loop from memory is the same.
#[derive(Debug, Default)]
struct Heard {
    at: u64,
    bounds: Option<(u64, u64)>,
    /// The loop asked for since the last frame, and whether playing it.
    asked: Option<Option<(u64, u64)>>,
    looping: bool,
    seek: Option<u64>,
}

impl Heard {
    /// The frame played next.
    fn frame(&mut self) -> u64 {
        if let Some(to) = self.seek.take() {
            self.at = to;
        }
        if let Some(new) = self.asked.take() {
            let new = new.filter(|(a, b)| a < b);
            if new != self.bounds {
                let resized = self.bounds.is_some_and(|(old, _)| Some(old) == new.map(|(a, _)| a));
                self.bounds = new;
                if let Some((a, b)) = new
                    && resized
                    && self.at >= b
                {
                    self.at = a + (self.at - a) % (b - a);
                }
            }
        }
        if let Some((a, b)) = self.bounds
            && self.looping
            && self.at == b
        {
            self.at = a;
        }
        self.at += 1;
        self.at - 1
    }
}

#[hegel::test(test_cases = 300)]
fn prop_loops_and_seeks_play_what_a_playhead_would(tc: hegel::TestCase) {
    use hegel::generators as gs;
    const FRAMES: u32 = 400;
    let head = Arc::new(Playhead::default());
    let mut l = Looper::new(counting(FRAMES), head.clone());
    let mut heard = Heard::default();
    // Samples into the frame being played: 0 or 1 (left or right).
    let mut half = false;
    // First a loop set, played round from memory and let go of partway (as drawn, the steps
    // seldom line up so), then anything.
    const SCRIPT: [u8; 6] = [2, 0, 0, 3, 0, 0];
    for step in 0..SCRIPT.len() + tc.draw(gs::integers::<usize>().max_value(25)) {
        let scripted = SCRIPT.get(step).copied();
        match scripted.unwrap_or_else(|| tc.draw(gs::integers::<u8>().max_value(5))) {
            0 | 1 => {
                let n = if scripted.is_some() { 40 } else { tc.draw(gs::integers::<usize>().max_value(40)) };
                for _ in 0..n {
                    // Keep short of the end, where the track would stop.
                    if heard.at >= FRAMES as u64 - 2 && !half {
                        break;
                    }
                    let s = l.next().unwrap() as u32;
                    if !half {
                        let f = heard.frame();
                        assert_eq!(s, 2 * f as u32, "left of frame {f}");
                    } else {
                        assert_eq!(s, 2 * (heard.at - 1) as u32 + 1, "right of frame {}", heard.at - 1);
                    }
                    half = !half;
                }
                if !half && heard.seek.is_none() {
                    assert_eq!(head.position(), ms(heard.at), "the playhead");
                }
                // Short of the end, what's next is never an empty span (that's the end).
                if heard.at < FRAMES as u64 - 2 {
                    assert!(l.current_span_len().is_none_or(|n| n > 0), "an empty span at {}", heard.at);
                }
            }
            2 => {
                let a = tc.draw(gs::sampled_from(&[0u64, 10, 20][..]));
                let len = tc.draw(gs::sampled_from(if scripted.is_some() {
                    &[2u64, 4, 8][..]
                } else {
                    &[0u64, 2, 4, 8][..]
                }));
                head.set_loop(Some((ms(a), ms(a + len))));
                heard.asked = Some(Some((a, a + len)));
                heard.looping = true;
            }
            3 => {
                head.set_loop(None);
                heard.looping = false;
            }
            4 => {
                let to = tc.draw(gs::sampled_from(&[0u64, 5, 11, 13, 21, 60][..]));
                l.try_seek(ms(to)).unwrap();
                heard.seek = Some(to);
                assert_eq!(head.position(), ms(to), "where it's going");
            }
            _ => {
                // The same loop set again: what's playing it goes on as it was.
                if let Some((a, b)) = heard.bounds.filter(|_| heard.asked.is_none()) {
                    head.set_loop(Some((ms(a), ms(b))));
                    heard.asked = Some(Some((a, b)));
                    heard.looping = true;
                }
            }
        }
        assert_eq!(head.is_looping(), heard.looping);
    }
}

/// What an output's stream said last is kept for the player: the output going away (unplugged,
/// or its stream no good any more) once it has, over any glitch after it; else the latest glitch.
/// Asked, it's said once.
#[cfg(feature = "playback")]
#[hegel::test(test_cases = 300)]
fn prop_a_stream_says_its_output_went_away_over_any_glitch(tc: hegel::TestCase) {
    use hegel::generators as gs;
    use rodio::cpal::{BackendSpecificError, StreamError};
    let errors = StreamErrors::default();
    let mut kept: Option<(String, bool)> = None;
    for _ in 0..tc.draw(gs::integers::<usize>().max_value(8)) {
        if tc.draw(gs::integers::<u8>().max_value(3)) == 0 {
            assert_eq!(errors.lock().unwrap().take(), kept.take(), "said once");
            continue;
        }
        let e = match tc.draw(gs::integers::<u8>().max_value(3)) {
            0 => StreamError::DeviceNotAvailable,
            1 => StreamError::StreamInvalidated,
            2 => StreamError::BufferUnderrun,
            _ => {
                StreamError::BackendSpecific { err: BackendSpecificError { description: "the driver hiccuped".into() } }
            }
        };
        let gone = matches!(e, StreamError::DeviceNotAvailable | StreamError::StreamInvalidated);
        let said = e.to_string();
        stream_error(&errors, e);
        if gone || !kept.as_ref().is_some_and(|k| k.1) {
            kept = Some((said, gone));
        }
        assert_eq!(*errors.lock().unwrap(), kept);
    }
}

/// Paused, a track stands still at once, though rodio only looks at its pause every 5 ms of the
/// track (40 samples here): one queued behind a track that ended starts after the queue's 512
/// samples of silence, so rodio next looks 32 samples into the output's next read, and none of
/// those play.
#[test]
fn a_pause_stops_the_playhead_at_once() {
    let dir = tempfile::tempdir().unwrap();
    let file = |name: &str, frames: i16| {
        let path = dir.path().join(name);
        std::fs::write(&path, wav_of(8000, &(1..=frames).collect::<Vec<i16>>())).unwrap();
        open_file(&path).unwrap()
    };
    let (mut audio, mut out) = Audio::offline(8000);
    audio.play(file("a.wav", 800), false);
    (&mut out).take(1200).for_each(drop);
    assert!(audio.finished());
    assert!(audio.queue(file("b.wav", 400)).is_ok());
    (&mut out).take(400).for_each(drop);
    assert!(audio.advanced());
    let at = audio.position();
    assert_eq!(at, ms(36), "the rest of the silence, then 288 frames");
    audio.toggle_pause();
    let heard: Vec<f32> = (&mut out).take(80).collect();
    assert_eq!(audio.position(), at, "paused, time stands still");
    assert!(heard.iter().all(|&s| s == 0.0), "{heard:?}");
    audio.toggle_pause();
    (&mut out).take(80).for_each(drop);
    assert!(audio.position() > at, "on again");
}

/// An output plays what it's given as asked: a file from its start (or where it's to start),
/// paused or playing, its time passing only while it plays; a seek is where it is at once; space
/// pauses and plays; the volume stays within bounds; only a track of the same format queues
/// behind the playing one, which the player goes straight on to; stopped, nothing's loaded.
#[hegel::test(test_cases = 100)]
fn prop_an_output_plays_pauses_seeks_and_queues_as_asked(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let dir = tempfile::tempdir().unwrap();
    let file_at = |rate: u32, frames: i16| {
        let path = dir.path().join(format!("{rate}-{frames}.wav"));
        std::fs::write(&path, wav_of(rate, &(0..frames).collect::<Vec<i16>>())).unwrap();
        open_file(&path).unwrap()
    };
    let (mut audio, mut out) = Audio::offline(8000);
    let (mut loaded, mut paused, mut queued) = (false, true, false);
    for _ in 0..tc.draw(gs::integers::<usize>().max_value(12)) {
        match tc.draw(gs::integers::<u8>().max_value(7)) {
            0 => {
                let mut file = file_at(8000, 800);
                let start = tc.draw(gs::optional(gs::sampled_from(&[10u64, 50][..])));
                file.start = start.map(ms);
                paused = tc.draw(gs::booleans());
                audio.play(file, paused);
                (loaded, queued) = (true, false);
                assert_eq!(audio.position(), ms(start.unwrap_or(0)));
            }
            1 => {
                audio.toggle_pause();
                paused = !paused || !loaded;
            }
            2 => {
                let v = tc.draw(gs::sampled_from(&[-1.0f32, 0.0, 0.7, 1.5, 3.0][..]));
                audio.set_volume(v);
                assert_eq!(audio.volume(), v.clamp(0.0, 1.5));
            }
            3 => {
                let to = ms(tc.draw(gs::sampled_from(&[0u64, 20, 90][..])));
                audio.seek(to, tc.draw(gs::booleans()));
                if loaded && !audio.finished() {
                    assert_eq!(audio.position(), to, "where it's going");
                }
            }
            4 => {
                let rate = tc.draw(gs::sampled_from(&[8000u32, 16000][..]));
                let ok = audio.queue(file_at(rate, 400)).is_ok();
                assert_eq!(ok, loaded && rate == 8000, "rate {rate}: only the playing track's format queues");
                queued |= ok;
            }
            5 => {
                audio.unqueue();
                queued = false;
            }
            6 => {
                audio.stop();
                (loaded, paused, queued) = (false, true, false);
            }
            _ => {
                // Time passes: the output asks for samples.
                let before = audio.position();
                let n = tc.draw(gs::sampled_from(&[0usize, 80, 400, 1200][..]));
                (&mut out).take(n).for_each(drop);
                if audio.advanced() {
                    assert!(queued, "went on to nothing queued");
                    queued = false;
                } else if loaded && paused {
                    assert_eq!(audio.position(), before, "paused, time stands still");
                }
            }
        }
        assert_eq!(audio.is_loaded(), loaded);
        assert_eq!(audio.is_paused(), paused || !loaded, "loaded {loaded}");
    }
}

/// A track that can't seek plays on from where it was when asked to (saying so), and through
/// the end of a loop set behind the playhead (no longer looping), while a loop set ahead of it
/// still goes round, from memory; a track that breaks part-way ends there, saying why, with
/// nothing left of its span; one dropped from the queue ends as it starts.
#[hegel::test(test_cases = 200)]
fn prop_a_track_that_cant_seek_or_breaks_plays_on_or_ends(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let ahead = tc.draw(gs::integers::<u64>().min_value(1).max_value(20));
    let len = tc.draw(gs::integers::<u64>().min_value(2).max_value(8));

    // Seeks it can't make: flagged, and it plays on.
    let head = Arc::new(Playhead::default());
    let mut l = Looper::new(unseekable(), head.clone());
    let at = play(&mut l, ahead as usize).len() as u64;
    l.try_seek(ms(tc.draw(gs::integers::<u64>().max_value(90)))).unwrap();
    assert_eq!(play(&mut l, 2), [at as u32, at as u32 + 1], "on from where it was");
    assert!(head.seek_failed.load(Ordering::Relaxed));

    // A loop behind the playhead: through its end, looping no more.
    let a = (at + 2).saturating_sub(len.min(at + 2));
    head.set_loop(Some((ms(a), ms(at + 3))));
    let on = play(&mut l, 6);
    assert_eq!(on, (at as u32 + 2..at as u32 + 8).collect::<Vec<_>>(), "loop {a}..{} from {}", at + 3, at + 2);
    assert!(!head.is_looping());

    // A loop ahead of it: round and round, from memory.
    let head = Arc::new(Playhead::default());
    let mut l = Looper::new(unseekable(), head.clone());
    head.set_loop(Some((ms(ahead), ms(ahead + len))));
    let heard = play(&mut l, (ahead + 3 * len) as usize);
    let want: Vec<u32> = (0..ahead).chain((0..3).flat_map(|_| ahead..ahead + len)).map(|f| f as u32).collect();
    assert_eq!(heard, want);

    // Breaking after so many samples: ended there, saying why.
    let k = tc.draw(gs::integers::<usize>().min_value(1).max_value(40));
    let head = Arc::new(Playhead::default());
    let mut l = Looper::new(Breaks(counting(100), k), head.clone());
    let samples: Vec<f32> = (&mut l).take(100).collect();
    assert_eq!(samples.len(), k);
    assert!(l.next().is_none() && head.ended.load(Ordering::Acquire));
    assert!(head.broke.lock().unwrap().as_deref().is_some_and(|w| w.contains("a bad frame")));
    assert_eq!(l.current_span_len(), Some(0));

    // Dropped from the queue: it ends as it starts.
    let head = Arc::new(Playhead::default());
    let mut l = Looper::new(counting(10), head.clone());
    head.dropped.store(true, Ordering::Relaxed);
    assert!(l.next().is_none() && head.ended.load(Ordering::Acquire) && head.started.load(Ordering::Acquire));
}

/// A track whose spans change rate (as a chained stream's can) plays through the looper and the
/// tap sample for sample, its frames counted across the changes: the playhead ends at the frames
/// played, timed in the last span's rate, the tap holds a mono sample a frame at that rate, and
/// both say the track's length as it does. A playhead nothing has played yet is at the start.
#[hegel::test(test_cases = 200)]
fn prop_a_track_plays_through_whatever_its_spans_rate(tc: hegel::TestCase) {
    use hegel::generators as gs;
    assert_eq!(Playhead::default().position(), Duration::ZERO);
    let channels = tc.draw(gs::integers::<u16>().min_value(1).max_value(2));
    let spans: Vec<(u32, usize)> = tc.draw(
        gs::vecs(gs::tuples!(
            gs::sampled_from(&[8_000u32, 22_050, 44_100, 48_000][..]),
            gs::integers::<usize>().min_value(1).max_value(40)
        ))
        .min_size(1)
        .max_size(4),
    );
    let mut want = Vec::new();
    let buffers: Vec<SamplesBuffer> = spans
        .iter()
        .map(|&(rate, frames)| {
            let data: Vec<f32> = (0..frames * channels as usize).map(|i| (want.len() + i) as f32).collect();
            want.extend(data.iter().copied());
            SamplesBuffer::new(ChannelCount::new(channels).unwrap(), SampleRate::new(rate).unwrap(), data)
        })
        .collect();
    // One span plays as it is, its length known; more are chained, which rodio can't say.
    let length = (buffers.len() == 1).then(|| buffers[0].total_duration()).flatten();
    let source: Box<dyn Source + Send> = match length {
        Some(_) => Box::new(buffers.into_iter().next().unwrap()),
        None => Box::new(rodio::source::from_iter(buffers)),
    };
    let head = Arc::new(Playhead::default());
    let tap = Arc::new(Tap::default());
    let mut tapped = Tapped::new(Looper::new(source, head.clone()), tap.clone());
    assert_eq!(tapped.total_duration(), length);
    let played: Vec<f32> = (&mut tapped).collect();
    assert_eq!(played, want);
    let frames: usize = spans.iter().map(|(_, f)| f).sum();
    let last_rate = spans.last().unwrap().0;
    assert_eq!(head.frame.load(Ordering::Relaxed), frames as u64);
    assert_eq!(head.position(), Duration::from_nanos((frames as u128 * 1_000_000_000 / last_rate as u128) as u64));
    assert_eq!((tap.written(), tap.sample_rate()), (frames, last_rate));
}

/// Text saved under any audio file's name (no audio in it) fails to open, saying which file it
/// can't decode, rather than playing noise or panicking.
#[hegel::test(test_cases = 50)]
fn prop_a_file_without_audio_fails_to_open_saying_so(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let ext = tc.draw(gs::sampled_from(&["mp3", "MP3", "wav", "flac", "m4a", "aiff", "ogg"][..]));
    let text = tc.draw(gs::text().alphabet("abcdefghij klmnop\n").max_size(2_000));
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(format!("not audio.{ext}"));
    std::fs::write(&path, &text).unwrap();
    let err = open_file(&path).err().unwrap_or_else(|| panic!("{ext} of {} bytes opened", text.len()));
    assert!(format!("{err:#}").starts_with(&format!("can't decode {}", path.display())), "{err:#}");
}

/// Leave the playing track as a seek it couldn't make does (see
/// [`a_seek_the_track_cant_make_plays_on`]), for what the UI makes of that.
pub fn seek_fails(audio: &Audio) {
    audio.heads.front().expect("a track playing").seek_failed.store(true, Ordering::Relaxed);
}

/// The playhead is drawn where it's heard: what the output still has to play is taken off what's
/// been counted, except back past a jump; paused, it runs out to where the sound stops; with no
/// output (the tests' mixer) it's the count.
#[test]
fn the_playhead_is_drawn_where_it_is_heard() {
    let ms = Duration::from_millis;
    let clock = OutputClock::default();
    let head = Playhead::default();
    head.rate.store(1000, Ordering::Relaxed);
    head.frame.store(10_000, Ordering::Relaxed);
    assert_eq!(head.heard(None), ms(10_000), "no output: the count");
    assert_eq!(head.heard(Some(&clock)), ms(10_000), "nothing handed over yet");

    // A 100 ms buffer to be heard 100 ms on: about 200 ms behind.
    clock.handed(100, 1000, ms(100));
    let h = head.heard(Some(&clock));
    assert!(h >= ms(9_799) && h <= ms(9_805), "{h:?}");

    // Just jumped to 10 s: it's drawn there while its sound is on the way.
    head.floor.store(10_000, Ordering::Relaxed);
    assert_eq!(head.heard(Some(&clock)), ms(10_000));

    // Paused with nothing left to hear: where it stopped. Played on: from there.
    head.floor.store(0, Ordering::Relaxed);
    head.pausing(Some(Duration::ZERO));
    assert_eq!(head.heard(Some(&clock)), ms(10_000));
    head.pausing(None);
    assert_eq!(head.floor.load(Ordering::Relaxed), 10_000, "playing on is a jump: never drawn before it");
    assert_eq!(head.heard(Some(&clock)), ms(10_000));

    // A seek asked for: its target, at once.
    head.ask_seek(ms(42_000));
    assert_eq!(head.heard(Some(&clock)), ms(42_000));
}
