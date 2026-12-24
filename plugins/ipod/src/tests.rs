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
        S {
            rating: 100,
            year: 2007,
            bpm: 140,
            album: "Hits".into(),
            album_artist: "Various".into(),
            composer: "Someone".into(),
            comment: "from a CD".into(),
            ..s(1, "拽犯法么", ":iPod_Control:Music:F23:ABCD.mp3")
        },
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
        let t = &page.tracks[0];
        let tags = (t.artist.as_str(), t.album.as_str(), t.album_artist.as_str(), t.genre.as_str());
        assert_eq!(tags, ("DJ小女孩", "Hits", "Various", "Electronic"));
        assert_eq!((t.composer.as_str(), t.comment.as_str()), ("Someone", "from a CD"));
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
    let n = tc.draw(gs::integers::<u32>().max_value(2 * PER_PAGE as u32 + 1));
    // A page of a thousand songs of 5,000 characters is over a quarter of a message: a blob.
    let long = "x".repeat(tc.draw(gs::sampled_from(vec![1, 5000])));
    let songs: Vec<S> = (0..n).map(|i| s(i, &long, &format!(":iPod_Control:Music:F{:02}:{i}.mp3", i % 50))).collect();
    ipod(dir.path(), &songs, &[P { name: "all".into(), songs: (0..n).collect(), ..P::default() }]);
    let scratch = tempfile::tempdir().unwrap();
    // A scratch folder that isn't there takes pages that fit in a message, and refuses one that
    // doesn't, naming the file it couldn't write.
    let gone = tc.draw(gs::booleans());
    let folder = if gone { scratch.path().join("gone") } else { scratch.path().to_path_buf() };
    let pages = match pages(json!({}), &[dir.path()], Some(&folder)) {
        Err(e) if gone => {
            assert!(long.len() == 5000 && n as usize >= PER_PAGE / 2, "{n} songs of {}: {e:?}", long.len());
            assert!(e.message.contains(&folder.join("page.json").display().to_string()), "{e:?}");
            return;
        }
        pages => pages.unwrap(),
    };
    assert!(!gone || long.len() == 1 || (n as usize) < PER_PAGE, "{n} long songs spilled nowhere");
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

/// A page too big for a quarter of a message is written to the scratch folder and named, and a
/// folder it can't be written to is an error naming the file.
#[test]
fn a_page_too_big_for_a_message_comes_in_a_file() {
    let dir = tempfile::tempdir().unwrap();
    let long = "x".repeat(5000);
    // More than a page holds: the first page is a blob, and keeps its cursor to the rest.
    let songs: Vec<S> =
        (0..PER_PAGE as u32 + 1).map(|i| s(i, &long, &format!(":iPod_Control:Music:F00:{i}.mp3"))).collect();
    ipod(dir.path(), &songs, &[]);
    let host = FakeHost::start(MANIFEST, serve);
    let req = |scratch: &Path| json!({ "source": "itunesdb", "options": {}, "roots": [dir.path()], "context": { "scratch": scratch } });
    let scratch = tempfile::tempdir().unwrap();
    let page: LibraryPage = host.request(method::READ_LIBRARY, &req(scratch.path())).unwrap();
    assert_eq!((page.blob.as_deref(), page.tracks.len()), (Some("page.json"), 0));
    assert!(page.next.as_deref().is_some_and(|c| c.starts_with(&format!("{PER_PAGE}:"))), "{:?}", page.next);
    let held: LibraryPage = serde_json::from_slice(&std::fs::read(scratch.path().join("page.json")).unwrap()).unwrap();
    assert_eq!(held.tracks.len(), PER_PAGE);

    let gone = scratch.path().join("gone");
    let err = host.request::<LibraryPage>(method::READ_LIBRARY, &req(&gone)).unwrap_err();
    assert!(err.message.contains(&gone.join("page.json").display().to_string()), "{err:?}");
}

/// What a song is on the iPod drawn for [`prop_an_ipod_reads_as_its_database_says`].
#[derive(Debug, Clone, Copy, PartialEq)]
enum Kind {
    Song,
    Video,
    /// A location that's empty.
    NoFile,
    /// A location that leaves the iPod.
    Escaping,
}

/// How the iPod is chosen.
#[derive(Debug, Clone, Copy)]
enum Chosen {
    /// The folder it's mounted at.
    Root,
    /// A folder on it.
    Music,
    /// Named with the `ipod` option, another folder chosen.
    Named,
    /// Named, but not by an absolute path.
    Relative,
    /// A folder with no iPod in or above it.
    Elsewhere,
    /// Named with the `ipod` option, a folder with no iPod.
    NamedWrong,
    /// The iPod, whose database is damaged.
    Damaged,
}

/// Whatever an iPod holds (songs, videos, songs with no file or one off the iPod, playlists of any
/// of them or of songs it doesn't have, named alike, with a slash, or smart) and however it's
/// chosen (each way, in turn), the source answers its songs by their files in order, its playlists
/// but the master and empty ones, named apart, and a warning for each kind of thing left out; or
/// refuses, saying why.
#[hegel::test(test_cases = 30)]
fn prop_an_ipod_reads_as_its_database_says(tc: TestCase) {
    let (dir, elsewhere) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let root = dir.path();
    let kinds = vec![Kind::Song, Kind::Video, Kind::NoFile, Kind::Escaping];
    let kinds: Vec<Kind> = tc.draw(gs::vecs(gs::sampled_from(kinds)).max_size(6));
    let songs: Vec<S> = kinds
        .iter()
        .enumerate()
        .map(|(i, kind)| {
            let at = match kind {
                Kind::Song | Kind::Video => format!(":iPod_Control:Music:F01:{i}.mp3"),
                Kind::NoFile => String::new(),
                Kind::Escaping => format!(":iPod_Control:..:..:{i}"),
            };
            S { media_type: if *kind == Kind::Video { 2 } else { 1 }, ..s(i as u32, &format!("t{i}"), &at) }
        })
        .collect();
    // Ids up to one past the songs: that one the iPod doesn't have.
    let names = vec!["Club", "club", " ", "Hard/Fast"];
    let mut lists: Vec<P> = (0..tc.draw(gs::integers::<usize>().max_value(4)))
        .map(|_| P {
            name: tc.draw(gs::sampled_from(names.clone())).into(),
            songs: tc.draw(gs::vecs(gs::integers::<u32>().max_value(kinds.len() as u32)).max_size(4)),
            smart: tc.draw(gs::booleans()),
            nested: tc.draw(gs::booleans()),
            master: false,
        })
        .collect();
    // A playlist in a folder, of every song, as many iPods have.
    lists.push(P { name: "Sets/Friday".into(), songs: (0..kinds.len() as u32).collect(), ..P::default() });
    let master = P { name: "LEQI".into(), songs: (0..kinds.len() as u32).collect(), master: true, ..P::default() };
    ipod(root, &songs, &[[master].as_slice(), &lists].concat());
    let music = root.join("iPod_Control/Music");
    std::fs::create_dir_all(&music).unwrap();

    // Damaged last, as it spoils the database for the rest.
    let every = [
        Chosen::Root,
        Chosen::Music,
        Chosen::Named,
        Chosen::Relative,
        Chosen::Elsewhere,
        Chosen::NamedWrong,
        Chosen::Damaged,
    ];
    for chosen in every {
        read_as_chosen(root, elsewhere.path(), &music, chosen, &kinds, &lists);
    }
}

/// [`prop_an_ipod_reads_as_its_database_says`] for one way of choosing the iPod at `root` holding
/// songs of `kinds` and `lists`.
fn read_as_chosen(root: &Path, elsewhere: &Path, music: &Path, chosen: Chosen, kinds: &[Kind], lists: &[P]) {
    let (options, folder) = match chosen {
        Chosen::Root => (json!({}), root),
        Chosen::Music => (json!({}), music),
        Chosen::Named => (json!({ "ipod": root }), elsewhere),
        Chosen::Relative => (json!({ "ipod": "LEQI" }), root),
        Chosen::Elsewhere => (json!({}), elsewhere),
        Chosen::NamedWrong => (json!({ "ipod": elsewhere }), root),
        Chosen::Damaged => {
            std::fs::write(root.join(DATABASE), b"mhbd and then nothing").unwrap();
            (json!({}), root)
        }
    };
    let answered = pages(options, &[folder], None);
    let refused = |why: &str| {
        let err = answered.as_ref().unwrap_err();
        assert!(err.message.contains(why), "{chosen:?}: {err:?}");
    };
    match chosen {
        Chosen::Relative => return refused("the iPod must be an absolute path, not LEQI"),
        Chosen::Elsewhere => return refused("no iPod_Control/iTunes/iTunesDB in or above the folders chosen"),
        Chosen::Damaged => return refused("iPod_Control/iTunes/iTunesDB: at byte"),
        Chosen::NamedWrong => return refused(&elsewhere.join(DATABASE).display().to_string()),
        Chosen::Root | Chosen::Music | Chosen::Named => {}
    }
    let pages = answered.unwrap();
    // A song's file, when it has one on the iPod (and the iPod has the song).
    let file =
        |i: usize| (kinds.get(i) == Some(&Kind::Song)).then(|| root.join(format!("iPod_Control/Music/F01/{i}.mp3")));
    let tracks: Vec<PathBuf> = pages[0].tracks.iter().map(|t| t.path.clone()).collect();
    assert_eq!(tracks, (0..kinds.len()).filter_map(file).collect::<Vec<_>>());

    // The playlists the model says, named apart in order.
    let (mut want, mut taken, mut no_file) = (Vec::new(), Vec::<String>::new(), 0);
    for list in lists {
        let files: Vec<PathBuf> = list.songs.iter().filter_map(|&id| file(id as usize)).collect();
        no_file += list.songs.len() - files.len();
        if files.is_empty() {
            continue;
        }
        let base = if list.name.trim().is_empty() { "Untitled playlist" } else { list.name.as_str() };
        let name = (1..).map(|n| if n == 1 { base.to_string() } else { format!("{base} ({n})") });
        let name = name.into_iter().find(|n| !taken.contains(&n.to_lowercase())).unwrap();
        taken.push(name.to_lowercase());
        want.push((name, files, list.smart));
    }
    let got: Vec<(String, Vec<PathBuf>)> =
        pages[0].playlists.iter().map(|p| (p.path.clone(), p.tracks.clone())).collect();
    assert_eq!(got, want.iter().map(|(n, f, _)| (n.clone(), f.clone())).collect::<Vec<_>>());

    let count = |k: Kind| kinds.iter().filter(|&&x| x == k).count();
    let unplaced = count(Kind::NoFile) + count(Kind::Escaping);
    let smart = want.iter().filter(|(_, _, smart)| *smart).count();
    let slashed: Vec<&String> = want.iter().map(|(n, _, _)| n).filter(|n| n.contains('/')).collect();
    let mut warnings = Vec::new();
    if count(Kind::Video) > 0 {
        warnings.push(format!("{} video(s) left out", count(Kind::Video)));
    }
    if unplaced > 0 {
        warnings.push(format!("{unplaced} song(s) left out: no file on the iPod named"));
    }
    if no_file > 0 {
        warnings.push(format!("{no_file} playlist entr(ies) left out: a video, or a song with no file"));
    }
    if smart > 0 {
        warnings.push(format!("{smart} smart playlist(s) hold the songs iTunes chose when it last synced"));
    }
    if let Some(first) = slashed.first() {
        warnings.push(format!("{} playlist name(s) with a / are built as folders, e.g. {first:?}", slashed.len()));
    }
    assert_eq!(pages[0].warnings, warnings);
}

/// A cursor reads from the song it says while the database is as it was when the read began; one
/// past the last song, one that isn't a cursor, or one from before iTunes rewrote the database is
/// refused.
#[hegel::test(test_cases = 30)]
fn prop_a_cursor_reads_from_its_song_or_is_refused(tc: TestCase) {
    let dir = tempfile::tempdir().unwrap();
    let n = tc.draw(gs::integers::<usize>().max_value(5));
    let songs: Vec<S> = (0..n as u32).map(|i| s(i, "t", &format!(":iPod_Control:Music:F00:{i}.mp3"))).collect();
    ipod(dir.path(), &songs, &[]);
    let stamp = Stamp::of(&dir.path().join(DATABASE)).unwrap();
    let from = tc.draw(gs::integers::<usize>().max_value(n + 2));
    let cursor = match tc.draw(gs::integers::<u8>().max_value(2)) {
        0 => stamp.cursor(from),
        1 => format!("{from}:{}", stamp.len),
        _ => Stamp { len: stamp.len + 1, ..stamp }.cursor(from),
    };
    let host = FakeHost::start(MANIFEST, serve);
    let req = json!({ "source": "itunesdb", "options": {}, "roots": [dir.path()], "cursor": cursor });
    let answered = host.request::<LibraryPage>(method::READ_LIBRARY, &req);
    match (from_cursor(&cursor), answered) {
        (None, Err(e)) => assert!(e.message.contains("isn't a cursor"), "{e:?}"),
        (Some((_, began)), Err(e)) if began != stamp => {
            assert!(e.message.contains("changed while it was read"), "{e:?}")
        }
        (Some(_), Err(e)) => {
            assert!(from > n, "{e:?}");
            assert!(e.message.contains(&format!("has no song {from}")), "{e:?}");
        }
        (Some(_), Ok(page)) => assert_eq!(page.tracks.len(), n - from),
        (None, Ok(page)) => panic!("{cursor:?} read {page:?}"),
    }
}
