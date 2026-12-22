//! An iPod's `iTunesDB` (`iPod_Control/iTunes/iTunesDB`), as iTunes writes it for the click-wheel
//! iPods (the layout libgpod documents): its songs and playlists.
//!
//! The file is a tree of chunks, little-endian. Each starts with a four-letter tag and its header's
//! length; most say their whole length next, and lists (`mhlt`, `mhlp`) how many items follow
//! instead:
//!
//! ```text
//! mhbd (the database)
//!   mhsd type 1 -> mhlt -> mhit (a song) -> mhod (a string: title, location, artist...)
//!   mhsd type 2 -> mhlp -> mhyp (a playlist) -> mhod (its name), mhip (an entry, by song id)
//! ```
//!
//! Nothing in it is taken on its word: every length is checked against what holds it, and a
//! chunk that doesn't fit is an error, not a read past the end.

use std::fmt;

/// A song: what the iPod knows of it, and where its file is.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Song {
    /// The id playlists name it by.
    pub id: u32,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub album_artist: String,
    pub genre: String,
    pub composer: String,
    pub comment: String,
    /// Its file, as the iPod names it: `:iPod_Control:Music:F23:ABCD.mp3`.
    pub location: String,
    pub year: u16,
    /// 0 to 5 stars.
    pub rating: u8,
    pub bpm: Option<u16>,
    pub length_ms: u32,
    pub play_count: u32,
    /// What kind of media it is, on iPods that say (a video, a podcast...); 0 or 1 is music.
    pub media_type: u32,
}

impl Song {
    /// Whether it's a video (a music video, a TV show or a movie) rather than a song.
    pub fn is_video(&self) -> bool {
        const VIDEO: u32 = 0x02 | 0x20 | 0x40;
        self.media_type & VIDEO != 0 && self.media_type & 0x01 == 0
    }
}

/// A playlist: its name and its songs' ids, in order.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Playlist {
    pub name: String,
    pub songs: Vec<u32>,
    /// The master playlist, of every song, which the iPod lists as its name.
    pub master: bool,
    /// A smart playlist: its songs are those iTunes chose when it last synced.
    pub smart: bool,
}

/// What an `iTunesDB` holds.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Database {
    pub songs: Vec<Song>,
    pub playlists: Vec<Playlist>,
}

/// Why an `iTunesDB` couldn't be read.
#[derive(Debug, Clone, PartialEq)]
pub struct Error {
    /// Where in the file.
    pub at: usize,
    pub why: String,
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "at byte {}: {}", self.at, self.why)
    }
}

impl std::error::Error for Error {}

type Result<T> = std::result::Result<T, Error>;

fn error<T>(at: usize, why: impl Into<String>) -> Result<T> {
    Err(Error { at, why: why.into() })
}

/// The kinds of `mhsd` (data set).
const SONGS: u32 = 1;
const PLAYLISTS: u32 = 2;
const PODCASTS: u32 = 3;

/// The `mhod` (data object) types read: strings, each one of a song's or a playlist's.
const TITLE: u32 = 1;
const LOCATION: u32 = 2;
const ALBUM: u32 = 3;
const ARTIST: u32 = 4;
const GENRE: u32 = 5;
const COMMENT: u32 = 8;
const COMPOSER: u32 = 12;
const ALBUM_ARTIST: u32 = 22;
/// A smart playlist's rules.
const SMART_RULES: u32 = 51;

/// A chunk: its tag, where it starts, its header's length, and the number at offset 8 (its
/// whole length, or for a list how many items follow it).
#[derive(Clone, Copy)]
struct Chunk<'a> {
    bytes: &'a [u8],
    at: usize,
    tag: [u8; 4],
    header: usize,
    third: u32,
}

impl<'a> Chunk<'a> {
    /// The chunk at `at` in `bytes`, its header in them.
    fn at(bytes: &'a [u8], at: usize) -> Result<Chunk<'a>> {
        let Some(head) = bytes.get(at..at + 12) else { return error(at, "a chunk is cut off") };
        let tag = [head[0], head[1], head[2], head[3]];
        let header = u32::from_le_bytes([head[4], head[5], head[6], head[7]]) as usize;
        let third = u32::from_le_bytes([head[8], head[9], head[10], head[11]]);
        if !tag.iter().all(u8::is_ascii_lowercase) {
            return error(at, "not a chunk");
        }
        if header < 12 || at.checked_add(header).is_none_or(|end| end > bytes.len()) {
            return error(at, format!("{}'s header is {header} bytes", show(tag)));
        }
        Ok(Chunk { bytes, at, tag, header, third })
    }

    /// Its whole length, for a chunk that says it: at least its header, and in the file.
    fn len(&self) -> Result<usize> {
        let len = self.third as usize;
        if len < self.header || self.at.checked_add(len).is_none_or(|end| end > self.bytes.len()) {
            return error(self.at, format!("{} is {len} bytes", show(self.tag)));
        }
        Ok(len)
    }

    fn end(&self) -> Result<usize> {
        Ok(self.at + self.len()?)
    }

    fn expect(self, tag: &[u8; 4]) -> Result<Chunk<'a>> {
        match &self.tag == tag {
            true => Ok(self),
            false => error(self.at, format!("expected {}, found {}", show(*tag), show(self.tag))),
        }
    }

    /// The `u32` at `offset` in its header, or 0 when its header is shorter (an older iPod's).
    fn u32(&self, offset: usize) -> u32 {
        self.field::<4>(offset).map_or(0, u32::from_le_bytes)
    }

    fn u16(&self, offset: usize) -> u16 {
        self.field::<2>(offset).map_or(0, u16::from_le_bytes)
    }

    fn u8(&self, offset: usize) -> u8 {
        self.field::<1>(offset).map_or(0, |[b]| b)
    }

    fn field<const N: usize>(&self, offset: usize) -> Option<[u8; N]> {
        if offset + N > self.header {
            return None;
        }
        self.bytes.get(self.at + offset..self.at + offset + N)?.try_into().ok()
    }
}

fn show(tag: [u8; 4]) -> String {
    String::from_utf8_lossy(&tag).into_owned()
}

/// Reads an `iTunesDB`.
pub fn read(bytes: &[u8]) -> Result<Database> {
    if !bytes.starts_with(b"mhbd") {
        return error(0, "not an iTunesDB");
    }
    let db = Chunk::at(bytes, 0)?;
    let end = db.end()?;
    let mut out = Database::default();
    let (mut playlists, mut podcasts) = (None, None);
    let mut at = db.header;
    while at < end {
        let set = Chunk::at(bytes, at)?.expect(b"mhsd")?;
        let set_end = set.end()?;
        if set_end > end {
            return error(at, "a data set runs past the database");
        }
        match set.u32(12) {
            SONGS => out.songs = songs(bytes, set.at + set.header, set_end)?,
            PLAYLISTS => playlists = Some(lists(bytes, set.at + set.header, set_end)?),
            PODCASTS => podcasts = Some(lists(bytes, set.at + set.header, set_end)?),
            _ => {}
        }
        at = set_end;
    }
    // The podcasts set is the playlists again with podcasts grouped; it stands in for them only
    // in a database without them.
    out.playlists = playlists.or(podcasts).unwrap_or_default();
    Ok(out)
}

/// The items of the list (`mhlt` or `mhlp`) at `at`, which says how many follow it, each to end
/// by `end`.
fn items<'a>(bytes: &'a [u8], at: usize, end: usize, list: &[u8; 4], item: &[u8; 4]) -> Result<Vec<Chunk<'a>>> {
    let list = Chunk::at(bytes, at)?.expect(list)?;
    let mut at = list.at + list.header;
    // Each item is at least a header: a count bigger than what's left can't be, so it doesn't
    // size the list.
    let mut out = Vec::with_capacity((list.third as usize).min(end.saturating_sub(at) / 12));
    for _ in 0..list.third {
        if at >= end {
            return error(
                at,
                format!("{} says it has {} items, but ends after {}", show(list.tag), list.third, out.len()),
            );
        }
        let chunk = Chunk::at(bytes, at)?.expect(item)?;
        let next = chunk.end()?;
        if next > end {
            return error(at, format!("{} runs past its list", show(*item)));
        }
        out.push(chunk);
        at = next;
    }
    Ok(out)
}

fn songs(bytes: &[u8], at: usize, end: usize) -> Result<Vec<Song>> {
    items(bytes, at, end, b"mhlt", b"mhit")?.into_iter().map(song).collect()
}

fn song(it: Chunk<'_>) -> Result<Song> {
    let bpm = it.u16(0x7A);
    let mut song = Song {
        id: it.u32(0x10),
        rating: (it.u8(0x1F) / 20).min(5),
        length_ms: it.u32(0x28),
        year: u16::try_from(it.u32(0x34)).unwrap_or(0),
        play_count: it.u32(0x50),
        bpm: (bpm > 0).then_some(bpm),
        media_type: it.u32(0xD0),
        ..Song::default()
    };
    for (kind, text) in strings(it)? {
        let field = match kind {
            TITLE => &mut song.title,
            LOCATION => &mut song.location,
            ALBUM => &mut song.album,
            ARTIST => &mut song.artist,
            GENRE => &mut song.genre,
            COMMENT => &mut song.comment,
            COMPOSER => &mut song.composer,
            ALBUM_ARTIST => &mut song.album_artist,
            _ => continue,
        };
        *field = text;
    }
    Ok(song)
}

/// The string data objects (`mhod`) inside `parent`, after its header: each one's type and text.
fn strings(parent: Chunk<'_>) -> Result<Vec<(u32, String)>> {
    let mut out = Vec::new();
    let end = parent.end()?;
    let mut at = parent.at + parent.header;
    while at < end {
        let chunk = Chunk::at(parent.bytes, at)?;
        let next = chunk.end()?;
        if next > end {
            return error(at, format!("{} runs past {}", show(chunk.tag), show(parent.tag)));
        }
        if &chunk.tag == b"mhod" {
            let kind = chunk.u32(12);
            if let Some(text) = string(chunk, kind)? {
                out.push((kind, text));
            }
        }
        at = next;
    }
    Ok(out)
}

/// A string data object's text: UTF-16LE, or UTF-8 when its encoding says 2.
fn string(od: Chunk<'_>, kind: u32) -> Result<Option<String>> {
    let is_string = matches!(kind, 1..=14 | 18..=31 | 200..=204);
    if !is_string {
        return Ok(None);
    }
    let at = od.at + od.header;
    let end = od.end()?;
    let Some(head) = od.bytes.get(at..at + 16).filter(|_| at + 16 <= end) else {
        return error(at, "a string is cut off");
    };
    let encoding = u32::from_le_bytes([head[0], head[1], head[2], head[3]]);
    let len = u32::from_le_bytes([head[4], head[5], head[6], head[7]]) as usize;
    let Some(text) = od.bytes.get(at + 16..at + 16 + len).filter(|_| at + 16 + len <= end) else {
        return error(at, format!("a string of {len} bytes runs past its chunk"));
    };
    let text = match encoding {
        2 => String::from_utf8_lossy(text).into_owned(),
        _ => {
            let units = text.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]]));
            char::decode_utf16(units).map(|c| c.unwrap_or(char::REPLACEMENT_CHARACTER)).collect()
        }
    };
    Ok(Some(text))
}

fn lists(bytes: &[u8], at: usize, end: usize) -> Result<Vec<Playlist>> {
    items(bytes, at, end, b"mhlp", b"mhyp")?.into_iter().map(playlist).collect()
}

/// A playlist (`mhyp`): its name, its entries (`mhip`, each naming a song by id) in order, and
/// whether it's the master playlist or a smart one. Entries' own data objects (their place in
/// the list) may be inside them or follow them; either way each is skipped by its length.
fn playlist(yp: Chunk<'_>) -> Result<Playlist> {
    let mut list = Playlist { master: yp.u8(0x14) == 1, ..Playlist::default() };
    let end = yp.end()?;
    let mut at = yp.at + yp.header;
    while at < end {
        let chunk = Chunk::at(yp.bytes, at)?;
        let next = chunk.end()?;
        if next > end {
            return error(at, format!("{} runs past its playlist", show(chunk.tag)));
        }
        match &chunk.tag {
            b"mhip" => list.songs.push(chunk.u32(0x18)),
            b"mhod" => match chunk.u32(12) {
                TITLE => list.name = string(chunk, TITLE)?.unwrap_or_default(),
                SMART_RULES => list.smart = true,
                _ => {}
            },
            _ => {}
        }
        at = next;
    }
    Ok(list)
}

#[cfg(test)]
pub(crate) mod tests;
