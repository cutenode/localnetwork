//! A track's cover saved into the collection as rekordbox saves one. What a decrypted copy of one
//! collection (rekordbox 7.2.14, 2,050 tracks, 1,894 with a cover) shows:
//!
//! * `djmdContent.ImagePath` is `/PIONEER/Artwork/<UUID[..3]>/<UUID[3..]>/artwork.jpg` in the
//!   `share` folder, from the track's `UUID`, whatever its `AnalysisDataPath` is.
//! * That folder holds `artwork.jpg` (the cover, fit within 800 by 800 pixels, never enlarged),
//!   `artwork_m.jpg` (240 by 240) and `artwork_s.jpg` (80 by 80), the smaller two letterboxed on
//!   black. Making them is up to the caller ([`ArtworkFiles`]).
//! * `contentFile` has one row for `artwork.jpg` and none for the other two: `ID` the track's
//!   `UUID`, `_` and the path with each `/` as `%2F`, `rb_local_path` the path under
//!   `agentRegistry`'s `SyncAnalysisDataRootPath` (or, with none, the `share` folder, spelled
//!   with `/` as rekordbox spells a path), its MD5 and size, a new `UUID` and stamped, with the
//!   rest as rekordbox leaves a file it made on this computer.
//!
//! So [`Edit::add_artwork`] writes the three files and that row, and sets the track's `ImagePath`
//! and stamps it, in the write's transaction. The files are new: they're written before `master.db`
//! is swapped in, removed should the write stop before the swap, and kept from then on. A track
//! with a cover is never touched.

use std::path::Path;

use loclib_model::paths;
use rusqlite::OptionalExtension;
use rusqlite::types::Value;

use super::share::{RemovedDir, md5_hex, write_new};
use super::{Edit, Removed, cues, sync_dir};
use crate::error::IoContext;
use crate::{Error, Refusal, Result};

/// `contentFile`'s columns in rekordbox 7.2.14 and 7.2.18: a row is added only to a table laid out
/// so.
const CONTENT_FILE: [&str; 24] = [
    "ID",
    "ContentID",
    "Path",
    "Hash",
    "Size",
    "rb_local_path",
    "rb_insync_hash",
    "rb_insync_local_usn",
    "rb_file_hash_dirty",
    "rb_local_file_status",
    "rb_in_progress",
    "rb_process_type",
    "rb_temp_path",
    "rb_priority",
    "rb_file_size_dirty",
    "UUID",
    "rb_data_status",
    "rb_local_data_status",
    "rb_local_deleted",
    "rb_local_synced",
    "usn",
    "rb_local_usn",
    "created_at",
    "updated_at",
];

/// A cover as rekordbox keeps it, each one JPEG.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ArtworkFiles {
    /// `artwork.jpg`: the cover, fit within 800 by 800.
    pub full: Vec<u8>,
    /// `artwork_m.jpg`: 240 by 240.
    pub medium: Vec<u8>,
    /// `artwork_s.jpg`: 80 by 80.
    pub small: Vec<u8>,
}

/// The files written for a cover, removed should the write stop before `master.db` is swapped in.
pub(super) enum Made {
    Folder(RemovedDir),
    File(Removed),
}

impl Made {
    pub(super) fn keep(self) {
        match self {
            Made::Folder(d) => drop(d.keep()),
            Made::File(f) => drop(f.keep()),
        }
    }
}

impl Edit<'_> {
    /// Saves `files` as track `track_id`'s cover, as the module docs say, answering the
    /// `ImagePath` set: `None`, changing nothing, when the track has a cover already. Refused for a
    /// track whose `UUID` isn't one, a `contentFile` table rekordbox 7 doesn't lay out so or that
    /// lists the file already, and a cover file there already holding something else.
    pub fn add_artwork(&mut self, track_id: &str, files: &ArtworkFiles) -> Result<Option<String>> {
        let uuid = self.track_uuid(track_id)?;
        let image: Option<String> = self
            .conn
            .query_row("SELECT ImagePath FROM djmdContent WHERE ID = ?1", [track_id], |r| r.get(0))
            .map_err(|e| self.sql(e))?;
        if image.is_some_and(|i| !i.trim().is_empty()) {
            return Ok(None);
        }
        let odd = |why: String| Error::Refused(Refusal::Odd(why));
        if uuid.len() <= 3 || !uuid.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
            return Err(odd(format!("track {track_id}'s UUID {uuid:?} isn't one a cover's folder is named after")));
        }
        let want: rustc_hash::FxHashSet<String> = CONTENT_FILE.iter().map(|c| c.to_lowercase()).collect();
        if cues::columns(self.conn, "contentFile").map_err(|e| self.sql(e))? != want {
            return Err(odd("its contentFile table isn't laid out as rekordbox 7 lays it out".into()));
        }
        let folder = format!("/PIONEER/Artwork/{}/{}", &uuid[..3], &uuid[3..]);
        let path = format!("{folder}/artwork.jpg");
        let id = format!("{uuid}_{}", path.replace('/', "%2F"));
        let listed = self.conn.query_row("SELECT 1 FROM contentFile WHERE ID = ?1", [&id], |_| Ok(()));
        if listed.optional().map_err(|e| self.sql(e))?.is_some() {
            return Err(odd(format!("its contentFile already lists {path}, for a track with no cover")));
        }

        let dir = paths::to_fs(self.share, &paths::key(&folder));
        self.made.extend(made_in(&dir, files)?);
        let root: Option<String> = self
            .conn
            .query_row("SELECT str_1 FROM agentRegistry WHERE registry_id = 'SyncAnalysisDataRootPath'", [], |r| {
                r.get(0)
            })
            .optional()
            .map_err(|e| self.sql(e))?
            .flatten();
        let root = root.unwrap_or_else(|| rekordbox_path(self.share));
        let text = |s: &str| Value::Text(s.to_string());
        let stamp = self.stamp();
        let row: Vec<(&str, Value)> = vec![
            ("ID", text(&id)),
            ("ContentID", text(track_id)),
            ("Path", text(&path)),
            ("Hash", Value::Text(md5_hex(&files.full))),
            ("Size", (files.full.len() as i64).into()),
            ("rb_local_path", Value::Text(format!("{}{path}", root.trim_end_matches(['/', '\\'])))),
            ("rb_file_hash_dirty", 0.into()),
            ("rb_local_file_status", 0.into()),
            ("rb_in_progress", 0.into()),
            ("rb_process_type", 0.into()),
            ("rb_priority", 50.into()),
            ("rb_file_size_dirty", 0.into()),
            ("UUID", Value::Text(cues::new_uuid())),
            ("rb_data_status", 0.into()),
            ("rb_local_data_status", 0.into()),
            ("rb_local_deleted", 0.into()),
            ("rb_local_synced", 0.into()),
            ("rb_local_usn", stamp.into()),
            ("created_at", text(&self.now)),
            ("updated_at", text(&self.now)),
        ];
        self.insert("contentFile", &row)?;
        let stamp = self.stamp();
        let sql = "UPDATE djmdContent SET ImagePath = ?1, rb_local_usn = ?2, updated_at = ?3 WHERE ID = ?4";
        self.conn.execute(sql, rusqlite::params![path, stamp, self.now, track_id]).map_err(|e| self.sql(e))?;
        self.touched.insert(track_id.to_string());
        Ok(Some(path))
    }
}

/// `dir`, a folder on this computer, as rekordbox spells one in its collection (`FolderPath`'s
/// `C:/Users/me/...` on Windows): `/` between names, and without the `\\?\` a canonical Windows
/// path starts with ([`paths::without_verbatim_prefix`]).
pub(super) fn rekordbox_path(dir: &Path) -> String {
    paths::without_verbatim_prefix(dir.to_path_buf()).to_string_lossy().replace('\\', "/")
}

/// Writes `files` into the cover folder `dir`, answering what it made. A folder that's there
/// already may hold them from a write that stopped before its swap: each file holding just what
/// it would be is left, and one holding anything else refuses the write.
fn made_in(dir: &Path, files: &ArtworkFiles) -> Result<Vec<Made>> {
    let named = [("artwork.jpg", &files.full), ("artwork_m.jpg", &files.medium), ("artwork_s.jpg", &files.small)];
    let parent = dir.parent().unwrap_or(dir);
    std::fs::create_dir_all(parent).at(parent)?;
    match std::fs::create_dir(dir) {
        Ok(()) => {
            let made = RemovedDir::new(dir.to_path_buf());
            for (name, bytes) in named {
                write_new(&dir.join(name), bytes)?;
            }
            sync_dir(&dir.join("artwork.jpg"));
            sync_dir(dir);
            Ok(vec![Made::Folder(made)])
        }
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
            let mut made = Vec::new();
            for (name, bytes) in named {
                let file = dir.join(name);
                match std::fs::symlink_metadata(&file) {
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                        write_new(&file, bytes)?;
                        made.push(Made::File(Removed(file)));
                    }
                    Err(e) => return Err(Error::Io { path: file, source: e }),
                    Ok(m) if m.is_file() && std::fs::read(&file).at(&file)? == **bytes => {}
                    Ok(_) => {
                        return Err(Error::Refused(Refusal::Odd(format!(
                            "{} is there already, holding another cover: remove it once you know whose it is",
                            file.display()
                        ))));
                    }
                }
            }
            sync_dir(&dir.join("artwork.jpg"));
            Ok(made)
        }
        Err(e) => Err(Error::Io { path: dir.to_path_buf(), source: e }),
    }
}
