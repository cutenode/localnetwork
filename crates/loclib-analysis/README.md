# loclib-analysis

A second opinion on a DJ library's tempos and keys, how loud each track is, a beat grid placed
where rekordbox would place it, and a way to score them against annotated datasets. It was split out of
[locallibrary](https://github.com/cutenode/localnetwork/tree/main/apps/locallibrary), which checks
the BPMs and keys rekordbox stored on a USB drive, but all it needs is audio files.

- `analyze` decodes a track once (through loclib-audio's symphonia loop: MP3, AAC and ALAC in
  `.m4a`, FLAC, WAV, AIFF) and measures what you ask for: tempo and key from
  [stratum-dsp](https://github.com/HLLMR/stratum-dsp); loudness from
  [ebur128](https://github.com/sdroege/ebur128): integrated loudness, loudness range, sample and
  true peak, and runs of clipped samples; and a waveform in three bands (lows under 200 Hz, mids,
  highs over 2 kHz, a column every 1024 samples of the mono mix at 44.1 kHz); and a beat grid of
  one tempo, to 0.01 BPM, from the onsets (`Grid`, whose `beats` are what loclib-anlz writes).
  The `Analysis`
  serialises, carrying the crate's `VERSION`, so you can cache it by the audio's hash and drop it
  when the version changes.
- `phrases` works out a track's phrases and mood the way rekordbox's phrase analysis (`PSSI`)
  names them, from its audio and a beat grid (rekordbox's or `Grid`'s): where the bars' bands,
  chroma and onsets change, cut into phrases of the lengths rekordbox prefers (8 bars, then 4
  and 16), each named by a small linear model fitted to rekordbox's own (intro, up, down, chorus
  and outro in a high-mood track; intro, verses, bridge, chorus and outro in another).
- `tempo` tells whether a stored tempo and an estimate agree or are off by half, double, 2/3 or
  3/2, and which of the two a library's other tempos make more likely.
- `benchmark` reads the GiantSteps key and tempo annotations and scores analyzers the way
  published results are: MIREX's weighted key score, tempo Accuracy1 and Accuracy2, with what
  each got wrong. Fifths count in either direction, as MIREX has scored them since 2017, so
  weighted scores published before then (the 2015 GiantSteps paper's among them) aren't directly
  comparable.

`analyze` and what it measures need the `dsp` feature, on by default. Without it
(`default-features = false`) the crate is `benchmark` and `tempo` alone, with no stratum-dsp,
ebur128 or biquad: enough to score another analyzer's answers.

```rust,no_run
use loclib_analysis::{Want, analyze};
use loclib_progress::Ctx;

# fn main() -> loclib_analysis::Result<()> {
let analysis = analyze("track.flac".as_ref(), Want::ALL, &Ctx::silent())?;
if let Some(e) = &analysis.estimate {
    let key = e.key.map_or("no key".into(), |k| k.code());
    println!("{:.1} BPM ({:.2}), {key} ({:.2})", e.bpm, e.bpm_confidence, e.key_confidence);
}
if let Some(l) = &analysis.loudness {
    println!("{:?} LUFS, {:.1} dBTP, {} clipped runs", l.integrated_lufs, l.true_peak_dbtp(), l.clipped_runs);
}
# Ok(())
# }
```

Checking a stored tempo against an estimate:

```rust
use loclib_analysis::tempo::{Plausible, TempoPrior, TempoRelation};

// rekordbox says 87, the estimate 174: an octave apart.
assert_eq!(TempoRelation::between(87.0, 174.0), Some(TempoRelation::Half));
// In a library of drum and bass, 174 is the likelier.
let library = TempoPrior::library([172.0, 174.0, 175.0, 170.0]);
assert_eq!(library.more_plausible(87.0, 174.0), Some(Plausible::Estimate));
```

## Accuracy and limits

- rekordbox's stored values are a good baseline: on GiantSteps it gets about 72% of keys right
  and about 75% of tempos within 4% (89% forgiving half and double time). Tempo mistakes are
  mostly octave errors; key mistakes mostly the relative, parallel or fifth-related key.
- stratum-dsp's accuracy is self-reported (88% of 155 tracks within 2 BPM, 72% of 68 keys), so
  its estimate is a second opinion to compare with, not a replacement. Score both on the same
  files with `benchmark` before trusting either.
- The beat grid was scored against rekordbox's grids for 588 tracks of electronic music with the
  `grid_vs_rekordbox` example: its tempo was in rekordbox's octave for 87% (it picks one from 90
  to 180 BPM), and within 0.01 BPM of rekordbox's for 91% of those; 76% of tracks had their beats
  within 10 ms of rekordbox's and 11% half a beat off them (on the off-beat). It counts bars from
  the first beat, as rekordbox did for 80%. It assumes one tempo throughout: a live recording or
  a track that changes tempo gets the tempo it holds longest. rekordbox counts the frame holding
  an MP3's LAME tag as audio (one other decoders skip), so the grid of such a file is moved a
  frame later to match.
- The phrases were scored against rekordbox's for 728 tracks of electronic music with the
  `phrases_vs_rekordbox` example, on the code as of commit 9d960ba59d74f83bdc0cd05185248970d3e9333b.
  Later changes to where the music ends and how silence is phrased may move these figures a little.
  On rekordbox's grid, 53% of the phrases it starts (other than the first) start within a bar of one
  of rekordbox's, and 67% of rekordbox's within a bar of one of these (a phrase every 8 bars gets
  44% and 49%); told rekordbox's mood, 53% of bars get rekordbox's name for them (65% in high-mood
  tracks), 62% counting any verse as any other. The mood is rekordbox's for 66% of tracks, little
  better than calling them all high (62%). On the grid `analyze` works out, the phrases start within
  a bar of rekordbox's 49% and 62% of the time. The models naming phrases and picking moods were
  fitted to that same library: fitted to half of it, they scored about the same on the other half
  (LOC-1495). The `phrase_stats` example counts what rekordbox's phrases look like in a folder of
  analysis files (moods, kinds, lengths in bars, how many start on a bar), without the audio.
  Since then (LOC-1495), the `phrase_experiments` example scores each piece held out by artist on
  740 tracks with rekordbox phrases: adding the half bars' percussive level and timbre to the
  bars' novelty took phrase starts within a bar of rekordbox's from an F of 58 to 61 (within a beat,
  45 to 48) on rekordbox's grid, and 54 to 57 on ours; peak picking on a 4-bar lattice (Zehren et
  al., ISMIR 2020), per-mood length priors and starting on beat 4 all scored worse. The timbre's
  recurrence and the hi-hats took the mood's mean agreement per mood from 54% to 57%, and the
  track's RMS level (every other number is against the track's own level; rekordbox's high-mood
  tracks are the loudest) took agreement from 67% to 72% and the mean per mood to 60%.
- Tracks are resampled to 44.1 kHz mono for the analyzer and held in memory whole (about 10 MB a
  minute) while it runs; loudness is measured on every channel at the file's own rate.
- Clipping is counted as runs of three or more samples in a row at full scale (32767/32768 or
  above) in one channel. A loud master that peaks at 0 dBFS without flattening doesn't count.
- The analyzer can't be cancelled once it starts on a decoded track (nor can the grid, about a
  second and a half for a track of a few minutes).
- Silent audio has no estimate. A blip too short for a tempo gets one with a tempo of 0.
- The waveform's bands are scaled together, against the track's loudest columns or -40 dBFS
  (RMS), whichever is louder: they keep their ratios, and a near-silent track draws near 0.
- Where the best keys tie (confidence 0) there's no key. stratum-dsp scales major and minor keys'
  scores apart, so its best of each tie whenever it scores a track whole (one under about 12
  seconds, or with no stretch of a clear key), and it would pick one of them in no fixed order.

## What it doesn't do

- Download datasets: get the GiantSteps annotations and audio from their repositories.
- Store anything. Analyses serialise; where they go is up to you.
- Write tempos, keys or grids anywhere. It says what it found and how sure it is.
- Phrases, grids whose tempo changes, or bars that start anywhere but the first beat.

## Licence

MIT.
