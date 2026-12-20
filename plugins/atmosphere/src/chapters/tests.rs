use hegel::TestCase;
use hegel::generators as gs;

use super::*;

/// Tracks `Artist n - Title n`, each starting where `starts` says.
fn timed(starts: &[Option<u32>]) -> Vec<TracklistEntry> {
    (1..)
        .zip(starts)
        .map(|(n, &start)| TracklistEntry {
            artist: Some(format!("Artist {n}")),
            title: Some(format!("Title {n}")),
            start_seconds: start,
            ..TracklistEntry::default()
        })
        .collect()
}

/// Chapters come in the order the tracks play, whatever the set's order, each ending where the next
/// starts and the last where the recording does, and named as the set's record names the track
/// (`ID - ID` unnamed). A track without a start time, starting with another or after the recording
/// ends gets none, and a note says so.
#[test]
fn chapters_follow_the_start_times() {
    let mut tracklist = timed(&[Some(300), None, Some(0), Some(300), Some(4000), None]);
    (tracklist[2].artist, tracklist[2].title) = (None, None);
    let (found, notes) = of(&tracklist, 3600);
    let got: Vec<(u32, &str)> = found.iter().map(|c| (c.start, c.title.as_str())).collect();
    assert_eq!(got, [(0, "ID - ID"), (300, "Artist 1 - Title 1")]);
    assert_eq!(
        notes,
        [
            "tracks 2, 6 have no start time, so no chapters",
            "track 4 starts when track 1 does (05:00), so no chapter of its own",
            "track 5 starts at 1:06:40, after the recording ends, so no chapter",
        ]
    );
    let spans: Vec<(u32, u64)> = ends(&found, 3600).map(|(c, end)| (c.start, end)).collect();
    assert_eq!(spans, [(0, 300), (300, 3600)]);
    assert_eq!(of(&timed(&[None, Some(5)]), 60).1, ["track 1 has no start time, so no chapter"]);
    let (none, notes) = of(&timed(&[None, None]), 60);
    assert!(none.is_empty());
    assert_eq!(notes, ["no track has a start time, so there are no chapters"]);
    assert_eq!(of(&[], 60), (vec![], vec![]));
}

/// Over drawn tracklists and recordings: chapters are in order and don't overlap, each ending where
/// the next starts and the last where the recording does; every track starting before the end gets
/// a chapter at its start, named for the first track starting there; and every other track is in a
/// note.
#[hegel::test(test_cases = 300)]
fn prop_chapters_are_ordered_and_end_where_the_next_starts(tc: TestCase) {
    let starts = tc.draw(gs::vecs(gs::optional(gs::integers::<u32>().max_value(600))).max_size(12));
    let length = tc.draw(gs::integers::<u64>().max_value(700));
    let tracklist = timed(&starts);
    let (found, notes) = of(&tracklist, length);
    for w in found.windows(2) {
        assert!(w[0].start < w[1].start, "{found:?}");
    }
    let spans: Vec<(u32, u64)> = ends(&found, length).map(|(c, end)| (c.start, end)).collect();
    assert_eq!(spans.len(), found.len());
    for (i, &(start, end)) in spans.iter().enumerate() {
        assert!(u64::from(start) < end, "{spans:?}");
        let next = spans.get(i + 1).map_or(length, |&(s, _)| u64::from(s));
        assert_eq!(end, next, "{spans:?}");
    }
    let before_end = |start: u32| u64::from(start) < length;
    for (n, start) in (1..).zip(&starts) {
        let Some(start) = *start else { continue };
        if !before_end(start) {
            assert!(found.iter().all(|c| c.start != start), "{found:?}");
            continue;
        }
        let first = starts.iter().position(|&s| s == Some(start)).unwrap();
        let chapter = found.iter().find(|c| c.start == start).unwrap_or_else(|| panic!("{n}: {found:?}"));
        assert_eq!(chapter.title, tracklist[first].line_at(None));
    }
    let mut distinct: Vec<u32> = starts.iter().flatten().copied().filter(|&s| before_end(s)).collect();
    distinct.sort_unstable();
    distinct.dedup();
    assert_eq!(found.len(), distinct.len());
    // A note each for the late and the doubled, and one for every track without a start.
    let left_out = starts.iter().flatten().count() - found.len();
    let untimed = usize::from(starts.contains(&None));
    assert_eq!(notes.len(), left_out + untimed, "{notes:?}");
}
