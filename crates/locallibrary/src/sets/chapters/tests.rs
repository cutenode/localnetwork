use hegel::TestCase;
use hegel::generators as gs;

use super::*;
use crate::sets::query::tests::set;

/// A set of tracks `Artist n - Title n`, each starting where `starts` says.
fn timed(starts: &[Option<u32>]) -> Set {
    let mut s = set("3m2abcdefgh22", "2026-10-03", Some("Friday"));
    s.tracks = (1..)
        .zip(starts)
        .map(|(n, &start)| SetEntry { start_seconds: start, ..SetEntry::added(&format!("Artist {n} - Title {n}")) })
        .collect();
    s
}

fn named(n: usize, e: &SetEntry) -> String {
    format!("{n}. {}", e.name())
}

/// Chapters come in the order the tracks play, whatever the set's order. A track without a start
/// time, or starting with another, gets none, and a note says so.
#[test]
fn chapters_follow_the_start_times() {
    let s = timed(&[Some(300), None, Some(0), Some(300), Some(4000), None]);
    let (found, notes) = chapters(&s, named);
    let got: Vec<(u32, &str)> = found.iter().map(|c| (c.start, c.title.as_str())).collect();
    assert_eq!(got, [(0, "3. Artist 3 - Title 3"), (300, "1. Artist 1 - Title 1"), (4000, "5. Artist 5 - Title 5")]);
    assert_eq!(
        notes,
        [
            "tracks 2, 6 have no start time, so no chapters",
            "track 4 starts when track 1 does (0:05:00), so no chapter of its own",
        ]
    );
    assert_eq!(chapters(&timed(&[None, Some(5)]), named).1, ["track 1 has no start time, so no chapter"]);
    let (none, notes) = chapters(&timed(&[None, None]), named);
    assert!(none.is_empty());
    assert_eq!(notes, ["no track has a start time, so there are no chapters"]);
    assert_eq!(chapters(&timed(&[]), named), (vec![], vec![]));
}

/// Over drawn tracklists: chapters are in order; every timed track gets a chapter at its start,
/// named for the first track starting there; and every other track is in a note.
#[hegel::test(test_cases = 300)]
fn prop_chapters_are_ordered_and_named_for_the_first_track_starting_there(tc: TestCase) {
    let starts = tc.draw(gs::vecs(gs::optional(gs::integers::<u32>().max_value(600))).max_size(12));
    let s = timed(&starts);
    let (found, notes) = chapters(&s, named);
    for w in found.windows(2) {
        assert!(w[0].start < w[1].start, "{found:?}");
    }
    for (n, start) in (1..).zip(&starts) {
        let Some(start) = *start else { continue };
        let first = 1 + starts.iter().position(|&s| s == Some(start)).unwrap();
        let chapter = found.iter().find(|c| c.start == start).unwrap_or_else(|| panic!("{n}: {found:?}"));
        assert_eq!(chapter.title, named(first, &s.tracks[first - 1]));
    }
    let mut distinct: Vec<u32> = starts.iter().flatten().copied().collect();
    distinct.sort_unstable();
    distinct.dedup();
    assert_eq!(found.len(), distinct.len());
    // A note each for the doubled, and one for every track without a start.
    let left_out = starts.iter().flatten().count() - found.len();
    let untimed = usize::from(starts.contains(&None));
    assert_eq!(notes.len(), left_out + untimed, "{notes:?}");
}
