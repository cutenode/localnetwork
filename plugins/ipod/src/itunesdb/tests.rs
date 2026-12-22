use hegel::TestCase;
use hegel::generators as gs;

use super::*;

/// A chunk: its tag, its header (padded to `header` bytes, with `fields` at their offsets), and
/// what follows the header. Its third word is its whole length unless `third` says otherwise.
fn chunk(tag: &[u8; 4], header: usize, fields: &[(usize, &[u8])], body: &[u8], third: Option<u32>) -> Vec<u8> {
    let mut out = vec![0; header];
    out[..4].copy_from_slice(tag);
    out[4..8].copy_from_slice(&(header as u32).to_le_bytes());
    let third = third.unwrap_or((header + body.len()) as u32);
    out[8..12].copy_from_slice(&third.to_le_bytes());
    for (at, bytes) in fields {
        out[*at..*at + bytes.len()].copy_from_slice(bytes);
    }
    out.extend_from_slice(body);
    out
}

/// A string data object of `kind`: UTF-16LE as iTunes writes it, or UTF-8.
pub(crate) fn text(kind: u32, s: &str, utf8: bool) -> Vec<u8> {
    let bytes: Vec<u8> = match utf8 {
        true => s.as_bytes().to_vec(),
        false => s.encode_utf16().flat_map(u16::to_le_bytes).collect(),
    };
    let encoding: u32 = if utf8 { 2 } else { 1 };
    let mut body = [encoding.to_le_bytes(), (bytes.len() as u32).to_le_bytes(), [0; 4], [0; 4]].concat();
    body.extend(bytes);
    chunk(b"mhod", 0x18, &[(12, &kind.to_le_bytes())], &body, None)
}

/// A data object that isn't a string (an entry's place in its playlist).
fn place() -> Vec<u8> {
    chunk(b"mhod", 0x18, &[(12, &100u32.to_le_bytes())], &[0; 20], None)
}

/// A song for [`database`].
#[derive(Clone, Default)]
pub(crate) struct S {
    pub id: u32,
    pub title: String,
    pub artist: String,
    pub location: String,
    pub rating: u8,
    pub year: u32,
    pub bpm: u16,
    pub media_type: u32,
}

/// A playlist for [`database`]: its name, songs, whether it's the master, and whether its entries'
/// data objects are inside them (as newer iTunes writes them) or after them.
#[derive(Clone, Default)]
pub(crate) struct P {
    pub name: String,
    pub songs: Vec<u32>,
    pub master: bool,
    pub smart: bool,
    pub nested: bool,
}

fn song(s: &S, utf8: bool) -> Vec<u8> {
    let mut body = text(TITLE, &s.title, utf8);
    body.extend(text(ARTIST, &s.artist, utf8));
    body.extend(text(LOCATION, &s.location, utf8));
    body.extend(text(GENRE, "Electronic", utf8));
    let fields: &[(usize, &[u8])] = &[
        (0x0C, &3u32.to_le_bytes()),
        (0x10, &s.id.to_le_bytes()),
        (0x1F, &[s.rating]),
        (0x28, &215_000u32.to_le_bytes()),
        (0x34, &s.year.to_le_bytes()),
        (0x50, &7u32.to_le_bytes()),
        (0x7A, &s.bpm.to_le_bytes()),
        (0xD0, &s.media_type.to_le_bytes()),
    ];
    chunk(b"mhit", 0x184, fields, &body, None)
}

fn playlist(p: &P) -> Vec<u8> {
    let mut body = text(TITLE, &p.name, false);
    if p.smart {
        body.extend(chunk(b"mhod", 0x18, &[(12, &SMART_RULES.to_le_bytes())], &[0; 8], None));
    }
    for id in &p.songs {
        let at: &[(usize, &[u8])] = &[(0x18, &id.to_le_bytes())];
        match p.nested {
            true => body.extend(chunk(b"mhip", 0x4C, at, &place(), None)),
            false => {
                body.extend(chunk(b"mhip", 0x4C, at, &[], None));
                body.extend(place());
            }
        }
    }
    chunk(b"mhyp", 0x6C, &[(0x14, &[u8::from(p.master)])], &body, None)
}

/// A data set of `kind` holding a list tagged `list` of `items`.
fn set(kind: u32, list: &[u8; 4], items: &[Vec<u8>]) -> Vec<u8> {
    let list = chunk(list, 0x5C, &[], &items.concat(), Some(items.len() as u32));
    chunk(b"mhsd", 0x60, &[(12, &kind.to_le_bytes())], &list, None)
}

/// An `iTunesDB` of `songs` and `playlists`, strings in UTF-8 or UTF-16.
pub(crate) fn database(songs: &[S], playlists: &[P], utf8: bool) -> Vec<u8> {
    let songs: Vec<Vec<u8>> = songs.iter().map(|s| song(s, utf8)).collect();
    let lists: Vec<Vec<u8>> = playlists.iter().map(playlist).collect();
    let body = [set(SONGS, b"mhlt", &songs), set(PLAYLISTS, b"mhlp", &lists)].concat();
    chunk(b"mhbd", 0x68, &[(0x14, &2u32.to_le_bytes())], &body, None)
}

pub(crate) fn s(id: u32, title: &str, location: &str) -> S {
    S { id, title: title.into(), artist: "DJ小女孩".into(), location: location.into(), ..S::default() }
}

#[test]
fn songs_and_playlists_read_as_itunes_wrote_them() {
    let songs = [
        S { rating: 80, year: 2007, bpm: 128, ..s(51, "拽犯法么", ":iPod_Control:Music:F23:ABCD.mp3") },
        s(52, "备胎", ":iPod_Control:Music:F01:WXYZ.m4a"),
    ];
    let lists = [
        P { name: "LEQI".into(), songs: vec![51, 52], master: true, ..P::default() },
        P { name: "CN Club".into(), songs: vec![52, 51], ..P::default() },
        P { name: "Top Rated".into(), songs: vec![51], smart: true, nested: true, ..P::default() },
    ];
    for utf8 in [false, true] {
        let db = read(&database(&songs, &lists, utf8)).unwrap();
        assert_eq!(
            db.songs[0],
            Song {
                id: 51,
                title: "拽犯法么".into(),
                artist: "DJ小女孩".into(),
                genre: "Electronic".into(),
                location: ":iPod_Control:Music:F23:ABCD.mp3".into(),
                year: 2007,
                rating: 4,
                bpm: Some(128),
                length_ms: 215_000,
                play_count: 7,
                ..Song::default()
            },
            "{utf8}"
        );
        assert_eq!(db.songs[1].bpm, None, "0 is no BPM");
        let lists: Vec<_> =
            db.playlists.iter().map(|p| (p.name.as_str(), p.songs.clone(), p.master, p.smart)).collect();
        assert_eq!(
            lists,
            [
                ("LEQI", vec![51, 52], true, false),
                ("CN Club", vec![52, 51], false, false),
                ("Top Rated", vec![51], false, true)
            ]
        );
    }
}

/// The podcasts data set stands in for the playlists only when there are none.
#[test]
fn podcasts_stand_in_only_for_missing_playlists() {
    let lists = [playlist(&P { name: "Pods".into(), songs: vec![1], ..P::default() })];
    let songs = set(SONGS, b"mhlt", &[song(&s(1, "a", ":a.mp3"), false)]);
    let alone = [songs.clone(), set(PODCASTS, b"mhlp", &lists)].concat();
    let db = read(&chunk(b"mhbd", 0x68, &[], &alone, None)).unwrap();
    assert_eq!(db.playlists[0].name, "Pods");
    let both = [songs, set(PLAYLISTS, b"mhlp", &[]), set(PODCASTS, b"mhlp", &lists)].concat();
    assert!(read(&chunk(b"mhbd", 0x68, &[], &both, None)).unwrap().playlists.is_empty());
}

#[test]
fn videos_say_so() {
    let video = |media_type| Song { media_type, ..Song::default() };
    assert!(!video(0).is_video() && !video(1).is_video() && !video(4).is_video());
    assert!(video(2).is_video() && video(0x20).is_video() && video(0x40).is_video());
    // Audio and video both: it plays as a song.
    assert!(!video(3).is_video());
}

#[test]
fn what_isnt_an_itunesdb_is_refused() {
    assert_eq!(read(b"").unwrap_err().why, "not an iTunesDB");
    assert_eq!(read(b"mhbd").unwrap_err().why, "a chunk is cut off");
    assert_eq!(read(&chunk(b"mhsd", 12, &[], &[], None)).unwrap_err().why, "not an iTunesDB");
    let lying = chunk(b"mhbd", 0x68, &[], &set(SONGS, b"mhlt", &[]), Some(1 << 30));
    assert_eq!(read(&lying).unwrap_err().why, "mhbd is 1073741824 bytes");
    let many = chunk(b"mhbd", 0x68, &[], &set(SONGS, b"mhlt", &[]), None);
    let mut many = many;
    // The song list says a billion songs.
    let at = 0x68 + 0x60 + 8;
    many[at..at + 4].copy_from_slice(&1_000_000_000u32.to_le_bytes());
    assert!(read(&many).unwrap_err().why.contains("says it has 1000000000 items"));
}

/// Any database cut short, or with bytes changed, reads or is refused: never a panic, nor a read
/// past its end.
#[hegel::test(test_cases = 200)]
fn prop_a_damaged_database_reads_or_is_refused(tc: TestCase) {
    let songs: Vec<S> = (0..tc.draw(gs::integers::<u32>().max_value(4)))
        .map(|i| s(i, &"t".repeat(i as usize), &format!(":iPod_Control:Music:F0{i}:A.mp3")))
        .collect();
    let lists = [P { name: "x".into(), songs: vec![0, 1, 9], nested: tc.draw(gs::booleans()), ..P::default() }];
    let mut db = database(&songs, &lists, tc.draw(gs::booleans()));
    let changes = tc.draw(gs::vecs(gs::tuples!(gs::integers::<usize>(), gs::integers::<u8>())).max_size(8));
    for (at, byte) in changes {
        let len = db.len();
        db[at % len] = byte;
    }
    let cut = tc.draw(gs::integers::<usize>().max_value(db.len()));
    db.truncate(cut);
    let _ = read(&db);
}
