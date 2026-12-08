//! A set's tracks as chapters of its recording, so podcast apps and players show the track playing
//! and skip between them: one for each track with a start time, named as the set's published
//! record names it (`ID - ID` for a track published unnamed).

use loclib_plugin::{TracklistEntry, clock};

/// A track of a set as a chapter of its recording.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Chapter {
    /// Seconds into the recording.
    pub(crate) start: u32,
    /// The track as it's shown: `Artist - Title`, or `ID - ID`.
    pub(crate) title: String,
}

/// `tracklist`'s tracks as chapters, in the order they play: one for each track with a start time,
/// and before the recording ends, `length` seconds in. The notes say which tracks get no chapter,
/// and why.
pub(crate) fn of(tracklist: &[TracklistEntry], length: u64) -> (Vec<Chapter>, Vec<String>) {
    let mut timed: Vec<(usize, u32, &TracklistEntry)> =
        (1..).zip(tracklist).filter_map(|(n, e)| Some((n, e.start_seconds?, e))).collect();
    // A stable sort: of tracks that start together, the first in the set is the chapter.
    timed.sort_by_key(|&(_, start, _)| start);
    let untimed: Vec<String> =
        (1..).zip(tracklist).filter(|(_, e)| e.start_seconds.is_none()).map(|(n, _)| n.to_string()).collect();
    let mut notes = match untimed.as_slice() {
        [] => vec![],
        all if all.len() == tracklist.len() => vec!["no track has a start time, so there are no chapters".into()],
        [one] => vec![format!("track {one} has no start time, so no chapter")],
        many => vec![format!("tracks {} have no start time, so no chapters", many.join(", "))],
    };
    let mut out = Vec::new();
    let mut last: Option<(usize, u32)> = None;
    for (n, start, e) in timed {
        if u64::from(start) >= length {
            notes.push(format!("track {n} starts at {}, after the recording ends, so no chapter", clock(start)));
        } else if let Some((m, _)) = last.filter(|&(_, s)| s == start) {
            notes.push(format!("track {n} starts when track {m} does ({}), so no chapter of its own", clock(start)));
        } else {
            out.push(Chapter { start, title: e.line_at(None) });
            last = Some((n, start));
        }
    }
    (out, notes)
}

/// Each chapter with where it ends, in seconds: where the next one starts, and the last where the
/// recording does, `length` seconds in.
pub(crate) fn ends(chapters: &[Chapter], length: u64) -> impl Iterator<Item = (&Chapter, u64)> {
    let next = chapters.iter().skip(1).map(|c| u64::from(c.start)).chain([length]);
    chapters.iter().zip(next)
}

#[cfg(test)]
mod tests;
