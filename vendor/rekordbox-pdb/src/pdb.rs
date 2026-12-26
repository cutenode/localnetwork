//! Reads `export.pdb` into a [`Database`]: every table's rows as plain structs.

use std::collections::HashMap;
use std::path::Path;

use crate::{
    decode_isrc, decode_string, read_header, read_u16, read_u32, read_u8, row_offsets, u32le, PdbError,
    Result,
};

/// Table types in `export.pdb`.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u32)]
pub enum TableType {
    /// Tracks.
    Tracks = 0,
    /// Genres.
    Genres = 1,
    /// Artists.
    Artists = 2,
    /// Albums.
    Albums = 3,
    /// Labels.
    Labels = 4,
    /// Musical keys.
    Keys = 5,
    /// Color labels.
    Colors = 6,
    /// Playlists and folders.
    PlaylistTree = 7,
    /// Tracks in playlists.
    PlaylistEntries = 8,
    /// Not known.
    Unknown9 = 9,
    /// Not known.
    Unknown10 = 10,
    /// History playlists.
    HistoryPlaylists = 11,
    /// Tracks in history playlists.
    HistoryEntries = 12,
    /// Artwork image paths.
    Artwork = 13,
    /// Not known.
    Unknown14 = 14,
    /// Not known.
    Unknown15 = 15,
    /// The browser's column names.
    Columns = 16,
    /// Not known.
    Unknown17 = 17,
    /// Not known.
    Unknown18 = 18,
    /// History, whose rows this crate doesn't parse.
    History = 19,
}

/// One table-directory entry from the file header.
#[derive(Clone, Copy, Debug)]
pub struct Table {
    /// The table's type, a [`TableType`] value.
    pub table_type: u32,
    /// The page the table takes next when it needs one.
    pub empty_candidate: u32,
    /// The first page of the table's page chain.
    pub first_page: u32,
    /// The last page of the table's page chain.
    pub last_page: u32,
}

/// Names of the 21 track string slots, in file order.
pub const TRACK_STRING_NAMES: [&str; 21] = [
    "isrc",
    "unknown_string_1",
    "unknown_string_2",
    "unknown_string_3",
    "unknown_string_4",
    "message",
    "kuvo_public",
    "autoload_hotcues",
    "unknown_string_5",
    "unknown_string_6",
    "date_added",
    "release_date",
    "mix_name",
    "unknown_string_7",
    "analyze_path",
    "analyze_date",
    "comment",
    "title",
    "unknown_string_8",
    "filename",
    "file_path",
];

/// A track row.
#[derive(Clone, Debug)]
pub struct Track {
    /// The row's index shift: 0x20 times its slot on the page.
    pub index_shift: u16,
    /// Flags whose meaning isn't known.
    pub bitmask: u32,
    /// Sample rate, in Hz.
    pub sample_rate: u32,
    /// The composer's [`Artist`] id, or 0.
    pub composer_id: u32,
    /// The audio file's size, in bytes.
    pub file_size: u32,
    /// The [`Artwork`] id, or 0.
    pub artwork_id: u32,
    /// The [`Key`] id, or 0.
    pub key_id: u32,
    /// The original artist's [`Artist`] id, or 0.
    pub original_artist_id: u32,
    /// The [`Label`] id, or 0.
    pub label_id: u32,
    /// The remixer's [`Artist`] id, or 0.
    pub remixer_id: u32,
    /// Bitrate, in kbit/s.
    pub bitrate: u32,
    /// Track number on its album.
    pub track_number: u32,
    /// BPM * 100.
    pub tempo: u32,
    /// The [`Genre`] id, or 0.
    pub genre_id: u32,
    /// The [`Album`] id, or 0.
    pub album_id: u32,
    /// The [`Artist`] id, or 0.
    pub artist_id: u32,
    /// The track's id.
    pub id: u32,
    /// Disc number.
    pub disc_number: u16,
    /// Times played.
    pub play_count: u16,
    /// Release year, or 0.
    pub year: u16,
    /// Bits per sample.
    pub sample_depth: u16,
    /// Playing time in seconds.
    pub duration: u16,
    /// The [`Color`] id, or 0 for none.
    pub color_id: u8,
    /// Rating, 0 to 5 stars.
    pub rating: u8,
    /// The 21 DeviceSQL string slots, in file order.
    pub strings: [String; 21],
}

impl Track {
    fn parse(buf: &[u8], row: usize) -> Result<Track> {
        let mut strings_vec = Vec::with_capacity(21);
        for i in 0..21 {
            let o = row + read_u16(buf, row + 0x5e + 2 * i)? as usize;
            strings_vec.push(if i == 0 { decode_isrc(buf, o)? } else { decode_string(buf, o)? });
        }
        let strings: [String; 21] = strings_vec.try_into().unwrap();
        Ok(Track {
            index_shift: read_u16(buf, row + 0x02)?,
            bitmask: read_u32(buf, row + 0x04)?,
            sample_rate: read_u32(buf, row + 0x08)?,
            composer_id: read_u32(buf, row + 0x0c)?,
            file_size: read_u32(buf, row + 0x10)?,
            artwork_id: read_u32(buf, row + 0x1c)?,
            key_id: read_u32(buf, row + 0x20)?,
            original_artist_id: read_u32(buf, row + 0x24)?,
            label_id: read_u32(buf, row + 0x28)?,
            remixer_id: read_u32(buf, row + 0x2c)?,
            bitrate: read_u32(buf, row + 0x30)?,
            track_number: read_u32(buf, row + 0x34)?,
            tempo: read_u32(buf, row + 0x38)?,
            genre_id: read_u32(buf, row + 0x3c)?,
            album_id: read_u32(buf, row + 0x40)?,
            artist_id: read_u32(buf, row + 0x44)?,
            id: read_u32(buf, row + 0x48)?,
            disc_number: read_u16(buf, row + 0x4c)?,
            play_count: read_u16(buf, row + 0x4e)?,
            year: read_u16(buf, row + 0x50)?,
            sample_depth: read_u16(buf, row + 0x52)?,
            duration: read_u16(buf, row + 0x54)?,
            color_id: read_u8(buf, row + 0x58)?,
            rating: read_u8(buf, row + 0x59)?,
            strings,
        })
    }

    /// The message string.
    pub fn message(&self) -> &str {
        &self.strings[5]
    }
    /// When the track was added, as rekordbox wrote it (`YYYY-MM-DD`).
    pub fn date_added(&self) -> &str {
        &self.strings[10]
    }
    /// The release date string.
    pub fn release_date(&self) -> &str {
        &self.strings[11]
    }
    /// The mix name.
    pub fn mix_name(&self) -> &str {
        &self.strings[12]
    }
    /// The path of the track's ANLZ analysis file.
    pub fn analyze_path(&self) -> &str {
        &self.strings[14]
    }
    /// When the track was analyzed, as rekordbox wrote it.
    pub fn analyze_date(&self) -> &str {
        &self.strings[15]
    }
    /// The comment.
    pub fn comment(&self) -> &str {
        &self.strings[16]
    }
    /// The title.
    pub fn title(&self) -> &str {
        &self.strings[17]
    }
    /// The audio file's name.
    pub fn filename(&self) -> &str {
        &self.strings[19]
    }
    /// The audio file's path on the drive.
    pub fn file_path(&self) -> &str {
        &self.strings[20]
    }
}

macro_rules! named_row {
    ($name:ident, $id_off:expr, $name_off:expr) => {
        /// A row that is an id and a name.
        #[derive(Clone, Debug)]
        pub struct $name {
            /// The row's id.
            pub id: u32,
            /// The name.
            pub name: String,
        }
        impl $name {
            fn parse(buf: &[u8], row: usize) -> Result<$name> {
                Ok($name {
                    id: read_u32(buf, row + $id_off)?,
                    name: decode_string(buf, row + $name_off)?,
                })
            }
        }
    };
}

named_row!(Genre, 0, 4);
named_row!(Label, 0, 4);
named_row!(HistoryPlaylist, 0, 4);

/// An artist.
///
/// On disk, a `0x60` (near) row keeps its name's offset in one byte, and a `0x64` (far) row keeps
/// it as a u16 at 0x0a.
#[derive(Clone, Debug)]
pub struct Artist {
    /// The artist's id.
    pub id: u32,
    /// The name.
    pub name: String,
    /// The row's index shift.
    pub index_shift: u16,
}

impl Artist {
    fn parse(buf: &[u8], row: usize) -> Result<Artist> {
        let subtype = read_u16(buf, row)?;
        let index_shift = read_u16(buf, row + 2)?;
        let id = read_u32(buf, row + 4)?;
        let name_off = if subtype == 0x64 {
            read_u16(buf, row + 0x0a)? as usize
        } else {
            read_u8(buf, row + 9)? as usize
        };
        Ok(Artist {
            id,
            index_shift,
            name: decode_string(buf, row + name_off)?,
        })
    }
}

/// An album.
#[derive(Clone, Debug)]
pub struct Album {
    /// The album's id.
    pub id: u32,
    /// The name.
    pub name: String,
    /// The album artist's [`Artist`] id, or 0.
    pub artist_id: u32,
    /// The row's index shift.
    pub index_shift: u16,
}

impl Album {
    fn parse(buf: &[u8], row: usize) -> Result<Album> {
        let index_shift = read_u16(buf, row + 2)?;
        let artist_id = read_u32(buf, row + 8)?;
        let id = read_u32(buf, row + 12)?;
        let name_off = read_u8(buf, row + 0x15)? as usize;
        Ok(Album {
            id,
            index_shift,
            artist_id,
            name: decode_string(buf, row + name_off)?,
        })
    }
}

/// A musical key.
#[derive(Clone, Debug)]
pub struct Key {
    /// The key's id.
    pub id: u32,
    /// The key's name, as rekordbox shows it (`Am`, `8A`).
    pub name: String,
}

impl Key {
    fn parse(buf: &[u8], row: usize) -> Result<Key> {
        Ok(Key {
            id: read_u32(buf, row)?,
            name: decode_string(buf, row + 8)?,
        })
    }
}

/// A color label.
#[derive(Clone, Debug)]
pub struct Color {
    /// The color's id, 1 to 8.
    pub id: u16,
    /// The color's name.
    pub name: String,
}

impl Color {
    fn parse(buf: &[u8], row: usize) -> Result<Color> {
        Ok(Color {
            id: read_u16(buf, row + 5)?,
            name: decode_string(buf, row + 8)?,
        })
    }
}

/// A playlist or folder.
#[derive(Clone, Debug)]
pub struct PlaylistTreeNode {
    /// The playlist's or folder's id.
    pub id: u32,
    /// The folder it's in, or 0 at the top.
    pub parent_id: u32,
    /// Its position among its folder's children.
    pub sort_order: u32,
    /// The name.
    pub name: String,
    /// Whether it's a folder.
    pub is_folder: bool,
}

impl PlaylistTreeNode {
    fn parse(buf: &[u8], row: usize) -> Result<PlaylistTreeNode> {
        Ok(PlaylistTreeNode {
            parent_id: read_u32(buf, row)?,
            sort_order: read_u32(buf, row + 8)?,
            id: read_u32(buf, row + 12)?,
            is_folder: read_u32(buf, row + 16)? != 0,
            name: decode_string(buf, row + 20)?,
        })
    }
}

/// A track in a playlist.
#[derive(Clone, Copy, Debug)]
pub struct PlaylistEntry {
    /// The track's position in the playlist, from 1.
    pub entry_index: u32,
    /// The [`Track`] id.
    pub track_id: u32,
    /// The playlist's id.
    pub playlist_id: u32,
}

impl PlaylistEntry {
    fn parse(buf: &[u8], row: usize) -> Result<PlaylistEntry> {
        Ok(PlaylistEntry {
            entry_index: read_u32(buf, row)?,
            track_id: read_u32(buf, row + 4)?,
            playlist_id: read_u32(buf, row + 8)?,
        })
    }
}

/// A track in a history playlist.
#[derive(Clone, Copy, Debug)]
pub struct HistoryEntry {
    /// The [`Track`] id.
    pub track_id: u32,
    /// The [`HistoryPlaylist`] id.
    pub playlist_id: u32,
    /// The track's position in the history playlist, from 1.
    pub entry_index: u32,
}

impl HistoryEntry {
    fn parse(buf: &[u8], row: usize) -> Result<HistoryEntry> {
        Ok(HistoryEntry {
            track_id: read_u32(buf, row)?,
            playlist_id: read_u32(buf, row + 4)?,
            entry_index: read_u32(buf, row + 8)?,
        })
    }
}

/// An artwork image.
#[derive(Clone, Debug)]
pub struct Artwork {
    /// The artwork's id.
    pub id: u32,
    /// The image's path on the drive.
    pub path: String,
}

impl Artwork {
    fn parse(buf: &[u8], row: usize) -> Result<Artwork> {
        Ok(Artwork {
            id: read_u32(buf, row)?,
            path: decode_string(buf, row + 4)?,
        })
    }
}

/// The name of a column in the player's browser. rekordbox wraps it in U+FFFA and U+FFFB.
#[derive(Clone, Debug)]
pub struct Column {
    /// The column's id.
    pub id: u16,
    /// The column's name, with its wrapping characters.
    pub name: String,
}

impl Column {
    fn parse(buf: &[u8], row: usize) -> Result<Column> {
        Ok(Column {
            id: read_u16(buf, row)?,
            name: decode_string(buf, row + 4)?,
        })
    }
}

/// A parsed `export.pdb` file.
///
/// Rows refer to each other by id: a [`Track`] names its [`Artist`], [`Album`], [`Genre`],
/// [`Label`] and [`Key`], and a [`PlaylistEntry`] names its track and its playlist.
// locallibrary patch: `Clone`.
#[derive(Clone)]
pub struct Database {
    /// Page size, in bytes.
    pub page_size: u32,
    /// The header's table directory.
    pub tables: Vec<Table>,
    /// The tracks.
    pub tracks: Vec<Track>,
    /// The genres.
    pub genres: Vec<Genre>,
    /// The artists.
    pub artists: Vec<Artist>,
    /// The albums.
    pub albums: Vec<Album>,
    /// The labels.
    pub labels: Vec<Label>,
    /// The musical keys.
    pub keys: Vec<Key>,
    /// The color labels.
    pub colors: Vec<Color>,
    /// The playlists and folders.
    pub playlist_tree: Vec<PlaylistTreeNode>,
    /// The tracks in playlists.
    pub playlist_entries: Vec<PlaylistEntry>,
    /// The artwork.
    pub artwork: Vec<Artwork>,
    /// The browser's columns.
    pub columns: Vec<Column>,
    /// The history playlists.
    pub history_playlists: Vec<HistoryPlaylist>,
    /// The tracks in history playlists.
    pub history_entries: Vec<HistoryEntry>,
    locations: HashMap<u32, Vec<usize>>,
}

fn parse_rows<T>(
    offs: &[usize],
    f: impl Fn(&[u8], usize) -> Result<T>,
    data: &[u8],
) -> Result<Vec<T>> {
    offs.iter().map(|&o| f(data, o)).collect()
}

/// Absolute file offsets of every present row of a table, in order.
pub(crate) fn table_row_offsets(data: &[u8], page_size: usize, table: &Table) -> Result<Vec<usize>> {
    let mut locs = Vec::new();
    let mut page_index = table.first_page;
    // locallibrary patch: a corrupt (cyclic) page chain must not loop forever.
    let max_pages = data.len() / page_size.max(1) + 1;
    for _ in 0..max_pages {
        let page_off = page_index as usize * page_size;
        // locallibrary patch: a page past the end of the file panicked.
        let page = data.get(page_off..page_off + page_size).ok_or_else(|| {
            PdbError::Malformed(format!(
                "table {} links to page {page_index}, past the end of the file",
                table.table_type
            ))
        })?;
        for ro in row_offsets(page, page_size)? {
            locs.push(page_off + ro);
        }
        if page_index == table.last_page {
            break;
        }
        page_index = u32le(page, 12);
    }
    Ok(locs)
}

impl Database {
    /// Reads the `export.pdb` at `path`.
    pub fn from_file<P: AsRef<Path>>(path: P) -> Result<Database> {
        Database::from_bytes(std::fs::read(path)?)
    }

    /// Reads an `export.pdb` from its bytes.
    pub fn from_bytes(data: Vec<u8>) -> Result<Database> {
        let (page_size, num_tables) = read_header(&data)?;
        let mut tables = Vec::with_capacity(num_tables);
        for i in 0..num_tables {
            let o = 0x1c + i * 16;
            tables.push(Table {
                table_type: u32le(&data, o),
                empty_candidate: u32le(&data, o + 4),
                first_page: u32le(&data, o + 8),
                last_page: u32le(&data, o + 12),
            });
        }

        let mut locations: HashMap<u32, Vec<usize>> = HashMap::new();
        for t in &tables {
            locations.insert(t.table_type, table_row_offsets(&data, page_size, t)?);
        }

        let get = |ty: TableType| -> Vec<usize> {
            locations.get(&(ty as u32)).cloned().unwrap_or_default()
        };

        let tracks = parse_rows(&get(TableType::Tracks), Track::parse, &data)?;
        let genres = parse_rows(&get(TableType::Genres), Genre::parse, &data)?;
        let artists = parse_rows(&get(TableType::Artists), Artist::parse, &data)?;
        let albums = parse_rows(&get(TableType::Albums), Album::parse, &data)?;
        let labels = parse_rows(&get(TableType::Labels), Label::parse, &data)?;
        let keys = parse_rows(&get(TableType::Keys), Key::parse, &data)?;
        let colors = parse_rows(&get(TableType::Colors), Color::parse, &data)?;
        let playlist_tree = parse_rows(
            &get(TableType::PlaylistTree),
            PlaylistTreeNode::parse,
            &data,
        )?;
        let playlist_entries = parse_rows(
            &get(TableType::PlaylistEntries),
            PlaylistEntry::parse,
            &data,
        )?;
        let artwork = parse_rows(&get(TableType::Artwork), Artwork::parse, &data)?;
        let columns = parse_rows(&get(TableType::Columns), Column::parse, &data)?;
        let history_playlists = parse_rows(
            &get(TableType::HistoryPlaylists),
            HistoryPlaylist::parse,
            &data,
        )?;
        let history_entries =
            parse_rows(&get(TableType::HistoryEntries), HistoryEntry::parse, &data)?;

        Ok(Database {
            page_size: page_size as u32,
            tables,
            tracks,
            genres,
            artists,
            albums,
            labels,
            keys,
            colors,
            playlist_tree,
            playlist_entries,
            artwork,
            columns,
            history_playlists,
            history_entries,
            locations,
        })
    }

    /// Where each row of a table starts in the file, in the same order as the table's rows
    /// (`tracks`, `artists`...). Empty when the file has no such table.
    pub fn row_locations(&self, table_type: TableType) -> &[usize] {
        self.locations
            .get(&(table_type as u32))
            .map(|v| v.as_slice())
            .unwrap_or(&[])
    }
}
