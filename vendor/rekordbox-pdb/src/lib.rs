//! Reads and edits `export.pdb` and `exportExt.pdb`, the DeviceSQL databases rekordbox writes to
//! `PIONEER/rekordbox/` on a USB drive for CDJ and XDJ players.
//!
//! - [`Database`] reads `export.pdb`: tracks, artists, albums, playlists and the other tables.
//! - [`PdbEditor`] edits it the way rekordbox does, patching fields in place and appending rows.
//! - [`ExtDatabase`] and [`ExtEditor`] read and edit `exportExt.pdb`, which holds My Tags.
//!
//! This is a fork of fragmede's `rekordbox-pdb` 0.1.0 with locallibrary's patches (`PATCHES.md`).
//! The patches change what some edits write and some of what is read: damaged headers, rows and
//! strings are refused with [`PdbError::Malformed`], and ISRCs are decoded.
//!
//! # Reading
//!
//! ```no_run
//! use rekordbox_pdb::Database;
//!
//! let db = Database::from_file("PIONEER/rekordbox/export.pdb")?;
//! for track in &db.tracks {
//!     // `tempo` is the BPM times 100.
//!     println!("{} {:.2} {}", track.title(), track.tempo as f64 / 100.0, track.file_path());
//! }
//! # Ok::<(), rekordbox_pdb::PdbError>(())
//! ```
//!
//! # Editing
//!
//! ```no_run
//! use rekordbox_pdb::{NewTrack, PdbEditor};
//!
//! let mut editor = PdbEditor::from_file("PIONEER/rekordbox/export.pdb")?;
//! let track = editor.add_track(&NewTrack {
//!     artist: Some("Artist".into()),
//!     tempo: 12800,
//!     ..NewTrack::new("My Track", "/Contents/Artist/My Track.mp3")
//! })?;
//! let playlist = editor.create_playlist("Warm-up set", 0, false)?;
//! editor.add_to_playlist(playlist, track, None)?;
//! editor.save("PIONEER/rekordbox/export.pdb")?;
//! # Ok::<(), rekordbox_pdb::PdbError>(())
//! ```
//!
//! A row in the database doesn't make a player play a track. The audio file has to be at the
//! track's `file_path` on the drive, and players expect ANLZ analysis files beside it, which this
//! crate doesn't write.
//!
//! # The format
//!
//! DeviceSQL is a store of fixed-size pages, 4096 bytes in rekordbox's exports. The file starts
//! with a header and a table directory, and each table is a chain of pages. On a page, the row
//! heap grows up from the page header and a directory of row offsets grows down from the page's
//! end. The Python `rekordbox-pdb` library, which upstream is a port of, documents every byte in
//! its `FORMAT.md`.
#![cfg_attr(docsrs, feature(doc_cfg))]
#![warn(missing_docs)]

use std::fmt;

pub mod edit;
pub mod ext;
pub mod pdb;

pub use edit::{NewTrack, PdbEditor};
pub use ext::{ExtDatabase, ExtEditor, ExtTableType, Tag, TagTrack};
pub use pdb::{
    Album, Artist, Artwork, Color, Column, Database, Genre, HistoryEntry, HistoryPlaylist, Key,
    Label, PlaylistEntry, PlaylistTreeNode, TableType, Track,
};

/// Size of a page header, in bytes. The row heap starts here.
pub(crate) const PAGE_HEADER_SIZE: usize = 0x28;
/// Bytes per row-offset group (16 u16 offsets + u16 presence + u16 written).
pub(crate) const ROW_GROUP_SIZE: usize = 0x24;

/// Errors returned when reading or editing a database.
#[derive(Debug)]
pub enum PdbError {
    /// Reading or writing the file failed.
    Io(std::io::Error),
    /// A string starts with a byte that isn't one of DeviceSQL's string kinds.
    UnknownString {
        /// The string's first byte.
        kind: u8,
        /// Where the string starts in the file.
        offset: usize,
    },
    /// No table of the requested type exists in the file.
    NoTable(u32),
    /// [`PdbEditor::set_track_field`] was given a name it doesn't edit.
    UnknownField(String),
    /// No track with the given id.
    TrackNotFound(u32),
    /// No playlist with the given id, or the id is a folder's.
    PlaylistNotFound(u32),
    /// No present row starts at the given file offset.
    RowNotFound(usize),
    /// The edit doesn't work on this table type.
    UnsupportedTable(u32),
    /// A row is too big to fit on one page.
    RowTooLarge {
        /// The bytes the row needs, aligned.
        alloc: usize,
        /// The most a page holds.
        max: usize,
    },
    /// A number is too large for its field.
    ValueOutOfRange {
        /// The field's name.
        field: String,
        /// The value given.
        value: u64,
        /// The field's width, in bytes.
        size: usize,
    },
    /// A page can't count more than 511 row slots.
    TooManySlots,
    /// A string is too long for DeviceSQL to encode.
    StringTooLong,
    /// No My Tag category or tag with the given id (`exportExt.pdb`).
    TagNotFound(u32),
    /// A My Tag category or tag already has the given id, or the id is 0.
    IdInUse(u32),
    /// The file is damaged: a header, page link, row or string that can't be right.
    Malformed(String),
}

impl fmt::Display for PdbError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            PdbError::Io(e) => write!(f, "io error: {e}"),
            PdbError::UnknownString { kind, offset } => {
                write!(
                    f,
                    "unknown DeviceSQL string kind {kind:#04x} at offset {offset:#x}"
                )
            }
            PdbError::NoTable(t) => write!(f, "no table of type {t}"),
            PdbError::UnknownField(name) => write!(f, "unknown or non-fixed track field {name:?}"),
            PdbError::TrackNotFound(id) => write!(f, "no track with id {id}"),
            PdbError::PlaylistNotFound(id) => write!(f, "no playlist with id {id}"),
            PdbError::RowNotFound(offset) => write!(f, "no row at offset {offset:#x}"),
            PdbError::UnsupportedTable(t) => write!(f, "operation not supported on table type {t}"),
            PdbError::RowTooLarge { alloc, max } => {
                write!(f, "row allocation {alloc} exceeds page capacity {max}")
            }
            PdbError::ValueOutOfRange { field, value, size } => {
                write!(f, "{field}={value} does not fit in {size} byte(s)")
            }
            PdbError::TooManySlots => write!(f, "slot count encoding caps at 511 per page"),
            PdbError::StringTooLong => write!(f, "string too long for DeviceSQL encoding"),
            PdbError::TagNotFound(id) => write!(f, "no My Tag with id {id}"),
            PdbError::IdInUse(id) => write!(f, "My Tag id {id} is already in use"),
            PdbError::Malformed(what) => write!(f, "malformed database: {what}"),
        }
    }
}

impl std::error::Error for PdbError {}

impl From<std::io::Error> for PdbError {
    fn from(e: std::io::Error) -> Self {
        PdbError::Io(e)
    }
}

/// A result whose error is a [`PdbError`].
pub type Result<T> = std::result::Result<T, PdbError>;

// ---------------------------------------------------------------------------
// Shared low-level helpers
// ---------------------------------------------------------------------------

#[inline]
pub(crate) fn u16le(buf: &[u8], off: usize) -> u16 {
    u16::from_le_bytes([buf[off], buf[off + 1]])
}

#[inline]
pub(crate) fn u32le(buf: &[u8], off: usize) -> u32 {
    u32::from_le_bytes([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]])
}

/// The `len` bytes of `buf` at `off`, or `Malformed` when they run past its end. The readers take
/// every row, string and page through this or the reads below. (locallibrary patch: they sliced
/// without checking, so a damaged offset or length panicked.)
pub(crate) fn bytes_at(buf: &[u8], off: usize, len: usize) -> Result<&[u8]> {
    off.checked_add(len).and_then(|end| buf.get(off..end)).ok_or_else(|| {
        PdbError::Malformed(format!("{len} byte(s) at {off:#x} run past the end ({:#x})", buf.len()))
    })
}

pub(crate) fn read_u8(buf: &[u8], off: usize) -> Result<u8> {
    Ok(bytes_at(buf, off, 1)?[0])
}

pub(crate) fn read_u16(buf: &[u8], off: usize) -> Result<u16> {
    Ok(u16le(bytes_at(buf, off, 2)?, 0))
}

pub(crate) fn read_u32(buf: &[u8], off: usize) -> Result<u32> {
    Ok(u32le(bytes_at(buf, off, 4)?, 0))
}

/// The page size and table count in a file's header, checked so that the table directory lies
/// within the first page and the file. (locallibrary patch: before, a short file panicked and a
/// huge table count was allocated for.)
pub(crate) fn read_header(data: &[u8]) -> Result<(usize, usize)> {
    if data.len() < 0x1c {
        return Err(PdbError::Malformed(format!("{} bytes is too short for a header", data.len())));
    }
    let (page_size, num_tables) = (u32le(data, 4) as usize, u32le(data, 8) as usize);
    if 0x1c + num_tables.saturating_mul(16) > page_size.min(data.len()) {
        return Err(PdbError::Malformed(format!(
            "a directory of {num_tables} tables doesn't fit a {page_size}-byte page"
        )));
    }
    Ok((page_size, num_tables))
}

/// Decode a DeviceSQL string starting at `off`.
///
/// * odd first byte `b`: short ASCII, text length `(b >> 1) - 1`.
/// * `0x40`: long ASCII, `u16` total length at +1 (incl. 4-byte header).
/// * `0x90`: long UTF-16LE, same framing.
pub(crate) fn decode_string(buf: &[u8], off: usize) -> Result<String> {
    let b0 = read_u8(buf, off)?;
    if b0 & 1 != 0 {
        let len = ((b0 >> 1) as usize).saturating_sub(1);
        return Ok(lossy(bytes_at(buf, off + 1, len)?));
    }
    if b0 != 0x40 && b0 != 0x90 {
        return Err(PdbError::UnknownString {
            kind: b0,
            offset: off,
        });
    }
    // The length counts the 4-byte header. (locallibrary patch: a length under 4, or past the
    // end of the file, panicked.)
    let total = read_u16(buf, off + 1)? as usize;
    let Some(body) = total.checked_sub(4) else {
        return Err(PdbError::Malformed(format!(
            "the string at {off:#x} says it takes {total} bytes, less than its header"
        )));
    };
    let payload = bytes_at(buf, off + 4, body)?;
    if b0 == 0x40 {
        return Ok(lossy(payload));
    }
    let units: Vec<u16> = payload
        .as_chunks()
        .0
        .iter()
        .map(|&c| u16::from_le_bytes(c))
        .collect();
    Ok(String::from_utf16_lossy(&units))
}

/// `bytes` as text, what isn't UTF-8 replaced. (locallibrary patch: a track has 21 strings, nearly
/// all short and valid, and `from_utf8_lossy` took a tenth of the time of reading a library.)
fn lossy(bytes: &[u8]) -> String {
    match std::str::from_utf8(bytes) {
        Ok(text) => text.to_owned(),
        Err(_) => String::from_utf8_lossy(bytes).into_owned(),
    }
}

/// Decode a track's ISRC (its string 0) starting at `off`. rekordbox writes a non-empty ISRC as
/// a `0x90` string whose body is `0x03`, the code in ASCII and a NUL, not UTF-16LE. (locallibrary
/// patch: every ISRC rekordbox wrote read as CJK characters before.)
pub(crate) fn decode_isrc(buf: &[u8], off: usize) -> Result<String> {
    if read_u8(buf, off)? == 0x90 {
        let total = read_u16(buf, off + 1)? as usize;
        if let Some([0x03, text @ .., 0]) = buf.get(off + 4..off + total) {
            return Ok(String::from_utf8_lossy(text).into_owned());
        }
    }
    decode_string(buf, off)
}

/// Encode a track's ISRC the way rekordbox does (see [`decode_isrc`]); empty is the empty short
/// string. (locallibrary patch.)
pub(crate) fn encode_isrc(text: &str) -> Result<Vec<u8>> {
    if text.is_empty() {
        return encode_string(text);
    }
    let total = 4 + 1 + text.len() + 1;
    if total > 0x7fff {
        return Err(PdbError::StringTooLong);
    }
    let mut v = Vec::with_capacity(total);
    v.push(0x90);
    v.extend_from_slice(&(total as u16).to_le_bytes());
    v.extend_from_slice(&[0, 0x03]);
    v.extend_from_slice(text.as_bytes());
    v.push(0);
    Ok(v)
}

/// Encode a string the way rekordbox does: short ASCII up to 126 chars, then
/// long ASCII (`0x40`), and UTF-16LE (`0x90`) for any non-ASCII text.
pub(crate) fn encode_string(text: &str) -> Result<Vec<u8>> {
    if text.is_ascii() {
        let bytes = text.as_bytes();
        if bytes.len() <= 126 {
            let mut v = Vec::with_capacity(bytes.len() + 1);
            v.push(((bytes.len() + 1) * 2 + 1) as u8);
            v.extend_from_slice(bytes);
            return Ok(v);
        }
        if bytes.len() > 32763 {
            return Err(PdbError::StringTooLong);
        }
        let mut v = Vec::with_capacity(bytes.len() + 4);
        v.push(0x40);
        v.extend_from_slice(&((bytes.len() + 4) as u16).to_le_bytes());
        v.push(0);
        v.extend_from_slice(bytes);
        return Ok(v);
    }
    let payload: Vec<u8> = text.encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
    if payload.len() + 4 > 0x7fff {
        return Err(PdbError::StringTooLong);
    }
    let mut v = Vec::with_capacity(payload.len() + 4);
    v.push(0x90);
    v.extend_from_slice(&((payload.len() + 4) as u16).to_le_bytes());
    v.push(0);
    v.extend_from_slice(&payload);
    Ok(v)
}

#[inline]
pub(crate) fn align4(n: usize) -> usize {
    (n + 3) & !3
}

/// Offsets (within `page`) of every present row on a data page. Empty for
/// index pages (flag bit 0x40). `page` is a full page slice of length
/// `page_size`.
pub(crate) fn row_offsets(page: &[u8], page_size: usize) -> Result<Vec<usize>> {
    if page[0x1b] & 0x40 != 0 {
        return Ok(Vec::new());
    }
    // Slot count: low byte at 0x18 plus an overflow bit at 0x19.
    let num_rows = page[0x18] as usize + 0x100 * (page[0x19] & 1) as usize;
    if num_rows == 0 {
        return Ok(Vec::new());
    }
    let mut offsets = Vec::with_capacity(num_rows);
    let num_groups = (num_rows - 1) / 16 + 1;
    // The row directory grows down from the page's end. (locallibrary patch: one that doesn't fit
    // below the header ran off the page's start.)
    if PAGE_HEADER_SIZE + num_groups * ROW_GROUP_SIZE > page_size {
        return Err(PdbError::Malformed(format!(
            "{num_rows} row slots don't fit a {page_size}-byte page"
        )));
    }
    for group in 0..num_groups {
        let base = page_size - group * ROW_GROUP_SIZE;
        let present = u16le(page, base - 4);
        let in_group = if group < num_groups - 1 {
            16
        } else {
            (num_rows - 1) % 16 + 1
        };
        for i in 0..in_group {
            if (present >> i) & 1 != 0 {
                offsets.push(PAGE_HEADER_SIZE + u16le(page, base - 6 - 2 * i) as usize);
            }
        }
    }
    Ok(offsets)
}
