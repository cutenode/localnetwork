use std::path::Path;

use hegel::TestCase;
use hegel::generators as gs;
use loclib_plugin::method;
use loclib_plugin::test_util::FakeHost;
use serde_json::{Value, json};

use super::*;
use crate::itunesdb::tests::{P, S, database, s};

/// An iPod in `dir`: its database of `songs` and `lists`, and a file for each song.
fn ipod(dir: &Path, songs: &[S], lists: &[P]) {
    std::fs::create_dir_all(dir.join("iPod_Control/iTunes")).unwrap();
    std::fs::write(dir.join(DATABASE), database(songs, lists, false)).unwrap();
    for song in songs {
        if let Some(path) = song_path(dir, &itunesdb::Song { location: song.location.clone(), ..Default::default() }) {
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, b"ID3").unwrap();
        }
    }
}

/// Every page the source answers, from the first until one has no `next`, with `options` and the
/// folders chosen `roots`.
fn pages(options: Value, roots: &[&Path], scratch: Option<&Path>) -> Result<Vec<LibraryPage>, RpcError> {
    let host = FakeHost::start(MANIFEST, serve);
    let (mut pages, mut cursor): (Vec<LibraryPage>, Option<String>) = (Vec::new(), None);
    loop {
        let req = json!({ "source": "itunesdb", "options": options, "roots": roots, "cursor": cursor, "context": { "scratch": scratch } });
        let mut page: LibraryPage = host.request(method::READ_LIBRARY, &req)?;
        if let (Some(blob), Some(scratch)) = (page.blob.take(), scratch) {
            let text = std::fs::read_to_string(scratch.join(blob)).unwrap();
            page = LibraryPage { next: page.next, ..serde_json::from_str::<LibraryPage>(&text).unwrap() };
        }
        cursor = page.next.clone();
        pages.push(page);
        if cursor.is_none() {
            return Ok(pages);
        }
    }
}

#[test]
fn an_ipods_songs_and_playlists_by_their_files() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let songs = [
        S { rating: 100, year: 2007, bpm: 140, ..s(1, "拽犯法么", ":iPod_Control:Music:F23:ABCD.mp3") },
        s(2, "备胎", ":iPod_Control:Music:F01:WXYZ.m4a"),
        S { media_type: 2, ..s(3, "A video", ":iPod_Control:Music:F02:VIDE.mp4") },
        s(4, "Nowhere", ""),
        s(5, "Escaping", ":iPod_Control:..:..:etc:passwd"),
    ];
    let lists = [
        P { name: "LEQI".into(), songs: vec![1, 2, 3, 4, 5], master: true, ..P::default() },
        P { name: "CN Club".into(), songs: vec![2, 1, 3], ..P::default() },
        P { name: "cn club".into(), songs: vec![1], ..P::default() },
        P { name: "Videos".into(), songs: vec![3], ..P::default() },
        P { name: "Top Rated".into(), songs: vec![1], smart: true, nested: true, ..P::default() },
        P { name: "Hard/Fast".into(), songs: vec![2], ..P::default() },
    ];
    ipod(root, &songs, &lists);
    // The iPod found from its music folder, or named.
    let music = root.join("iPod_Control/Music");
    for (options, roots) in [(json!({}), [music.as_path()]), (json!({ "ipod": root }), [root])] {
        let pages = pages(options, &roots, None).unwrap();
        assert_eq!(pages.len(), 1);
        let page = &pages[0];
        let tracks: Vec<_> = page.tracks.iter().map(|t| (t.path.clone(), t.title.as_str(), t.rating, t.bpm)).collect();
        assert_eq!(
            tracks,
            [
                (root.join("iPod_Control/Music/F23/ABCD.mp3"), "拽犯法么", 5, Some(140.0)),
                (root.join("iPod_Control/Music/F01/WXYZ.m4a"), "备胎", 0, None),
            ]
        );
        assert_eq!(page.tracks[0].artist, "DJ小女孩");
        assert_eq!(page.tracks[0].year, 2007);
        let lists: Vec<_> = page.playlists.iter().map(|p| (p.path.as_str(), p.tracks.len())).collect();
        assert_eq!(lists, [("CN Club", 2), ("cn club (2)", 1), ("Top Rated", 1), ("Hard/Fast", 1)]);
        assert_eq!(page.playlists[0].tracks[0], root.join("iPod_Control/Music/F01/WXYZ.m4a"));
        assert_eq!(
            page.warnings,
            [
                "1 video(s) left out",
                "2 song(s) left out: no file on the iPod named",
                "2 playlist entr(ies) left out: a video, or a song with no file",
                "1 smart playlist(s) hold the songs iTunes chose when it last synced",
                "1 playlist name(s) with a / are built as folders, e.g. \"Hard/Fast\"",
            ]
        );
    }
}

#[test]
fn a_folder_with_no_ipod_says_so() {
    let dir = tempfile::tempdir().unwrap();
    let err = pages(json!({}), &[dir.path()], None).unwrap_err();
    assert!(err.message.contains("no iPod_Control/iTunes/iTunesDB in or above the folders chosen"), "{err:?}");
    let err = pages(json!({ "ipod": "relative" }), &[dir.path()], None).unwrap_err();
    assert!(err.message.contains("must be an absolute path"), "{err:?}");
    std::fs::create_dir_all(dir.path().join("iPod_Control/iTunes")).unwrap();
    std::fs::write(dir.path().join(DATABASE), b"not one").unwrap();
    let err = pages(json!({}), &[dir.path()], None).unwrap_err();
    assert!(err.message.contains("not an iTunesDB"), "{err:?}");
}

/// A database iTunes rewrote between pages is refused, as its songs may have moved; a cursor that
/// isn't one, or past the end, is refused too.
#[test]
fn a_database_changed_between_pages_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let songs: Vec<S> =
        (0..PER_PAGE as u32 + 1).map(|i| s(i, "t", &format!(":iPod_Control:Music:F00:{i}.mp3"))).collect();
    ipod(dir.path(), &songs, &[]);
    let host = FakeHost::start(MANIFEST, serve);
    let req =
        |cursor: Option<&str>| json!({ "source": "itunesdb", "options": {}, "roots": [dir.path()], "cursor": cursor });
    let first: LibraryPage = host.request(method::READ_LIBRARY, &req(None)).unwrap();
    let next = first.next.unwrap();
    assert!(next.starts_with(&format!("{PER_PAGE}:")));
    for bad in ["x", "1:2", &format!("99999:{}", next.split_once(':').unwrap().1)] {
        assert!(host.request::<LibraryPage>(method::READ_LIBRARY, &req(Some(bad))).is_err(), "{bad}");
    }
    std::fs::write(dir.path().join(DATABASE), database(&songs[..3], &[], false)).unwrap();
    let err = host.request::<LibraryPage>(method::READ_LIBRARY, &req(Some(&next))).unwrap_err();
    assert!(err.message.contains("changed while it was read"), "{err:?}");
}

/// However many songs, each comes once across the pages, in order, and a page too big for a
/// message comes in a blob.
#[hegel::test(test_cases = 10)]
fn prop_pages_hold_each_song_once(tc: TestCase) {
    let dir = tempfile::tempdir().unwrap();
    let n = tc.draw(gs::integers::<u32>().max_value(3 * PER_PAGE as u32));
    let long = "x".repeat(tc.draw(gs::sampled_from(vec![1, 4000])));
    let songs: Vec<S> = (0..n).map(|i| s(i, &long, &format!(":iPod_Control:Music:F{:02}:{i}.mp3", i % 50))).collect();
    ipod(dir.path(), &songs, &[P { name: "all".into(), songs: (0..n).collect(), ..P::default() }]);
    let scratch = tempfile::tempdir().unwrap();
    let pages = pages(json!({}), &[dir.path()], Some(scratch.path())).unwrap();
    assert_eq!(pages.len(), (n as usize).div_ceil(PER_PAGE).max(1));
    let paths: Vec<PathBuf> = pages.iter().flat_map(|p| p.tracks.iter().map(|t| t.path.clone())).collect();
    let want: Vec<PathBuf> = songs
        .iter()
        .map(|s| song_path(dir.path(), &Song { location: s.location.clone(), ..Song::default() }).unwrap())
        .collect();
    assert_eq!(paths, want);
    let last = pages.last().unwrap();
    assert_eq!(last.playlists.iter().map(|p| p.tracks.len()).sum::<usize>(), n as usize);
}
