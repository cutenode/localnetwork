//! Writing a beat grid (`PQTZ`, in `.DAT`).
//!
//! `PQTZ` ([DJL's "Beat Grid Tag"](https://djl-analysis.deepsymmetry.org/rekordbox-export-analysis/anlz.html#beat-grid-tag)):
//! header 0x18, two u32 nobody has worked out (0 and 0x00080000 in rekordbox 6 exports, kept as a
//! file has them), the beat count u32; then 8 bytes a beat: its number in its bar u16 (1-4), the
//! tempo there u16 (BPM x 100) and its time u32 (ms).
//!
//! The `.EXT`'s extended grid (`PQT2`) repeats the first and last beat (at 0x18 and 0x20) and the
//! beat count (0x28) in its header, then has two bytes a beat: on 1,696 of 1,741 rekordbox 7 files
//! of one collection, one for each beat of the `PQTZ`, each the microseconds (0-999) past its
//! millisecond: added to them, they put a steady grid's beats on a line 11 times closer than
//! `PQTZ`'s milliseconds do (the median of 1,595 such grids). [pyrekordbox](https://github.com/dylanljones/pyrekordbox/blob/master/pyrekordbox/anlz/structs.py)
//! reads the two bytes as two fields. A header field at 0x2c follows nothing measured, so it's
//! never written: a new grid takes it out of the `.EXT` ([`without_extended_grid`]) rather than
//! leave one that contradicts it. rekordbox itself leaves a `PQT2` that disagrees with its `PQTZ`
//! on 46 of those 1,741 files; how its players take an `.EXT` without one is for them to show.
//! Moving a whole grid by some milliseconds keeps it ([`super::shift_times`]).

use super::tags::{only, put, section};
use super::*;

/// The header fields `PQTZ` has before its beat count, as rekordbox 6 writes them.
const HEADER: [u8; 8] = [0, 0, 0, 0, 0, 0x08, 0, 0];

/// The most beats [`shifted_grid`] adds before a grid's first: more than a day's at 655.35 BPM, the
/// fastest tempo `PQTZ` holds.
const MAX_FILL: f64 = 1_000_000.0;

/// The beats a grid can hold: in order, each 1-4 in its bar, at a tempo of hundredths of a BPM
/// up to 655.35. The tempos as `PQTZ` keeps them (to hundredths), or why not.
pub fn checked_grid(beats: &[Beat]) -> Result<Vec<Beat>> {
    if beats.is_empty() {
        return Err(Error::invalid("a beat grid needs a beat"));
    }
    let mut out = Vec::with_capacity(beats.len());
    for (i, b) in beats.iter().enumerate() {
        let n = i + 1;
        if !(1..=4).contains(&b.beat_number) {
            return Err(Error::invalid(format!("beat {n} is beat {} of its bar: 1-4", b.beat_number)));
        }
        let hundredths = (b.bpm * 100.0).round();
        if !(1.0..=f64::from(u16::MAX)).contains(&hundredths) {
            return Err(Error::invalid(format!("beat {n}'s tempo, {} BPM, isn't 0.01-655.35", b.bpm)));
        }
        if out.last().is_some_and(|p: &Beat| p.time_ms >= b.time_ms) {
            return Err(Error::invalid(format!("beat {n} isn't after the one before it")));
        }
        out.push(Beat { bpm: hundredths / 100.0, ..*b });
    }
    u32::try_from(out.len()).map_err(|_| Error::invalid("too many beats"))?;
    Ok(out)
}

/// A copy of an analysis file (a `.DAT`) holding `beats` as its beat grid ([`checked_grid`]),
/// added when it has none. Unchanged beats keep the file as it was, byte for byte.
pub fn write_beat_grid(bytes: &[u8], beats: &[Beat]) -> Result<Vec<u8>> {
    let beats = checked_grid(beats)?;
    let secs = sections(bytes)?;
    let existing = only(&secs, b"PQTZ")?;
    let mut header = existing
        .filter(|s| s.header_len == 0x18)
        .map_or(HEADER.to_vec(), |s| bytes[s.start + 12..s.start + 20].to_vec());
    header.extend_from_slice(&(beats.len() as u32).to_be_bytes());
    let mut body = Vec::with_capacity(beats.len() * 8);
    for b in &beats {
        body.extend_from_slice(&b.beat_number.to_be_bytes());
        body.extend_from_slice(&((b.bpm * 100.0).round() as u16).to_be_bytes());
        body.extend_from_slice(&b.time_ms.to_be_bytes());
    }
    let out = put(bytes, b"PQTZ", Some(&section(b"PQTZ", &header, &body)?))?;
    // Never a grid the reader doesn't read back as given.
    if beat_grid(&out)? != beats {
        return Err(malformed("the beat grid written doesn't read back"));
    }
    Ok(out)
}

/// `beats` at twice the tempo: a beat halfway between each two, numbered on through the bar.
/// The first beat keeps its place, counted in the new beats (its old bar's beats 1 and 3 become
/// downbeats), and no beat goes after the last. Checked when written ([`checked_grid`]).
pub fn doubled_grid(beats: &[Beat]) -> Vec<Beat> {
    let Some(first) = beats.first() else { return Vec::new() };
    let start = 2 * (first.beat_number.clamp(1, 4) - 1);
    let mut out = Vec::with_capacity(beats.len() * 2);
    for (i, b) in beats.iter().enumerate() {
        out.push(Beat { bpm: b.bpm * 2.0, time_ms: b.time_ms, beat_number: 0 });
        if let Some(next) = beats.get(i + 1) {
            let half = b.time_ms + next.time_ms.saturating_sub(b.time_ms) / 2;
            out.push(Beat { bpm: b.bpm * 2.0, time_ms: half, beat_number: 0 });
        }
    }
    numbered(out, start)
}

/// `beats` at half the tempo: every other beat, from the first that's beat 1 or 3 of its bar
/// (so downbeats stay downbeats), numbered on through the bar from there. Checked when written
/// ([`checked_grid`]).
pub fn halved_grid(beats: &[Beat]) -> Vec<Beat> {
    let Some(from) = beats.iter().position(|b| b.beat_number % 2 == 1) else { return Vec::new() };
    let start = beats[from].beat_number / 2;
    let kept = beats[from..].iter().step_by(2).map(|b| Beat { bpm: b.bpm / 2.0, ..*b }).collect();
    numbered(kept, start)
}

/// `beats` moved `ms` later (earlier when negative), each at its tempo: a nudge of the whole grid,
/// as rekordbox's grid edit makes. Beats that would come before the track's start are dropped, and
/// where the first beat moves a beat's length or more past the start, beats are added before it at
/// its tempo, numbered back through its bar, so the grid still begins within a beat of the start.
/// A first beat more than a million beats in gets none added: only a damaged file has one, and
/// filling it would take gigabytes.
/// Phrases count beats, so a grid written this way has its phrases moved to the beats nearest their
/// times (see `analysis_edit`). Checked when written ([`checked_grid`]).
pub fn shifted_grid(beats: &[Beat], ms: i32) -> Vec<Beat> {
    let moved = beats.iter().filter_map(|b| {
        let t = i64::from(b.time_ms) + i64::from(ms);
        u32::try_from(t).ok().map(|time_ms| Beat { time_ms, ..*b })
    });
    let mut out: Vec<Beat> = moved.collect();
    let Some(first) = out.first().copied() else { return out };
    let period = beat_ms(first.bpm);
    let is_too_far_in = f64::from(first.time_ms) / period > MAX_FILL;
    if period.is_nan() || period < 1.0 || is_too_far_in {
        return out;
    }
    let mut before = Vec::new();
    let mut number = first.beat_number.clamp(1, 4);
    let mut k = 1.0;
    loop {
        let t = (f64::from(first.time_ms) - k * period).round();
        if t < 0.0 {
            break;
        }
        number = (number + 2) % 4 + 1;
        before.push(Beat { beat_number: number, bpm: first.bpm, time_ms: t as u32 });
        k += 1.0;
    }
    before.reverse();
    before.append(&mut out);
    before
}

/// `beats` with bar 1 moved `by` beats later (earlier when negative): every beat stays where it
/// is, and its number in its bar goes down by `by`, round the bar.
pub fn downbeat_moved(beats: &[Beat], by: i32) -> Vec<Beat> {
    let turn = |n: u16| ((i32::from(n.clamp(1, 4)) - 1 - by).rem_euclid(4) + 1) as u16;
    beats.iter().map(|b| Beat { beat_number: turn(b.beat_number), ..*b }).collect()
}

/// `beats` moved so the beat nearest `time_ms` falls on it ([`shifted_grid`]), and numbered so
/// that beat is the first of its bar ([`downbeat_moved`]): rekordbox's "set bar 1 here".
pub fn bar_one_at(beats: &[Beat], time_ms: u32) -> Vec<Beat> {
    let nearest = |g: &[Beat]| g.iter().copied().min_by_key(|b| b.time_ms.abs_diff(time_ms));
    let Some(near) = nearest(beats) else { return Vec::new() };
    let delta = (i64::from(time_ms) - i64::from(near.time_ms)).clamp(i64::from(i32::MIN), i64::from(i32::MAX));
    let moved = shifted_grid(beats, delta as i32);
    let Some(on) = nearest(&moved) else { return moved };
    downbeat_moved(&moved, i32::from(on.beat_number.clamp(1, 4)) - 1)
}

/// A beat's length in milliseconds at `bpm`.
fn beat_ms(bpm: f64) -> f64 {
    60_000.0 / bpm
}

/// `beats` numbered 1-4 through their bars, the first `start` beats (0-3) into its bar.
fn numbered(mut beats: Vec<Beat>, start: u16) -> Vec<Beat> {
    for (i, b) in beats.iter_mut().enumerate() {
        b.beat_number = ((usize::from(start) + i) % 4) as u16 + 1;
    }
    beats
}

/// A copy of an analysis file (an `.EXT`) without its extended beat grid (`PQT2`), which a new
/// grid would contradict (see the module's docs). One without stays as it is.
pub fn without_extended_grid(bytes: &[u8]) -> Result<Vec<u8>> {
    put(bytes, b"PQT2", None)
}
