//! The iPod plugin: a click-wheel iPod's music as a library to build a drive from (the `itunesdb`
//! library source). An iPod in disk mode is a drive whose songs are in `iPod_Control/Music/F00` to
//! `F49` under scrambled names (`ABCD.mp3`); its `iPod_Control/iTunes/iTunesDB` says which file
//! each song is, with its tags, rating and BPM, and the playlists. This reads that database
//! (see [`itunesdb`]) and answers each song by its file, a page at a time, with the playlists on
//! the last page. The host checks every file is in a folder it was given, and leaves the others
//! out, so the source answers every song the database has but the videos.

pub mod itunesdb;

use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

use loclib_plugin::framing::MAX_LINE;
use loclib_plugin::{Hooks, Host, LibraryPage, ReadLibrary, RpcError, SourcePlaylist, SourceTrack, params};
use rustc_hash::{FxHashMap, FxHashSet};
use serde::{Deserialize, Serialize};

use itunesdb::{Database, Song};

/// `locallibrary-plugin.json`, which locallibrary compiles in and holds the plugin to.
pub const MANIFEST: &str = include_str!("../locallibrary-plugin.json");

/// Serves the plugin over `input` and `output` (stdin and stdout, for a real plugin) until `input`
/// closes.
pub fn serve(input: impl Read + Send + 'static, output: impl Write + Send + 'static) {
    loclib_plugin::serve(MANIFEST, Hooks::new().on(read_library), input, output);
}

/// The most songs on a page: a page of a thousand is a few hundred KB of JSON.
const PER_PAGE: usize = 1000;

/// Where the database is, below the iPod's root.
const DATABASE: &str = "iPod_Control/iTunes/iTunesDB";

/// The source's options.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Options {
    /// The iPod's root (where it's mounted). Default: the folder chosen that holds the database,
    /// or holds the folder chosen.
    #[serde(default)]
    ipod: Option<PathBuf>,
}

/// The database as it was when a read began: its length and modification time.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Stamp {
    len: u64,
    mtime_ns: u128,
}

impl Stamp {
    fn of(file: &Path) -> Result<Stamp, RpcError> {
        let meta = std::fs::metadata(file).map_err(|e| io(file, &e))?;
        let since = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok());
        Ok(Stamp { len: meta.len(), mtime_ns: since.map_or(0, |d| d.as_nanos()) })
    }

    /// The cursor of the page from song `i`: `i:len:mtime_ns`.
    fn cursor(self, i: usize) -> String {
        format!("{i}:{}:{}", self.len, self.mtime_ns)
    }
}

/// The song a cursor's page starts at, and the database's stamp when the read began.
fn from_cursor(c: &str) -> Option<(usize, Stamp)> {
    let (i, rest) = c.split_once(':')?;
    let (len, mtime_ns) = rest.split_once(':')?;
    Some((i.parse().ok()?, Stamp { len: len.parse().ok()?, mtime_ns: mtime_ns.parse().ok()? }))
}

/// `library/read`: the page of the iPod's songs from `cursor`, and on the last its playlists and
/// what was left out. The database is small (a few MB for thousands of songs), so each page reads
/// it again; one iTunes rewrote since the first page is refused (`conflict`), as its songs may
/// have moved.
pub(crate) fn read_library(req: ReadLibrary, host: &Host) -> Result<LibraryPage, RpcError> {
    let Options { ipod } = params(req.options)?;
    let root = match ipod {
        Some(root) if !root.is_absolute() => {
            return Err(RpcError::invalid_params(format!("the iPod must be an absolute path, not {}", root.display())));
        }
        Some(root) => root,
        None => find_root(&req.roots).ok_or_else(|| {
            RpcError::failed("not_found", format!("no {DATABASE} in or above the folders chosen: choose the iPod"))
        })?,
    };
    let file = root.join(DATABASE);
    let stamp = Stamp::of(&file)?;
    let from = match req.cursor.as_deref() {
        None => 0,
        Some(c) => {
            let (i, began) = from_cursor(c)
                .ok_or_else(|| RpcError::invalid_params(format!("{c:?} isn't a cursor of {}", file.display())))?;
            if began != stamp {
                let changed = format!("{} changed while it was read (iTunes synced?): build again", file.display());
                return Err(RpcError::failed("conflict", changed));
            }
            i
        }
    };
    let bytes = std::fs::read(&file).map_err(|e| io(&file, &e))?;
    let db = itunesdb::read(&bytes).map_err(|e| RpcError::failed("invalid", format!("{}: {e}", file.display())))?;
    if from > db.songs.len() {
        return Err(RpcError::invalid_params(format!("{} has no song {from}", file.display())));
    }
    let mut page = LibraryPage::default();
    for (i, song) in db.songs.iter().enumerate().skip(from) {
        host.ctx().check()?;
        if page.tracks.len() == PER_PAGE {
            page.next = Some(stamp.cursor(i));
            break;
        }
        if let Some(path) = song_path(&root, song) {
            page.tracks.push(track(song, path));
        }
    }
    if page.next.is_none() {
        (page.playlists, page.warnings) = playlists(&db, &root);
    }
    Ok(match spilled(&page, req.context.scratch.as_deref(), "page.json")? {
        Some(blob) => LibraryPage { blob: Some(blob), next: page.next, ..LibraryPage::default() },
        None => page,
    })
}

/// The iPod's root from the folders chosen: the first that holds the database, or is below a
/// folder that does (`iPod_Control/Music`, say).
fn find_root(roots: &[PathBuf]) -> Option<PathBuf> {
    roots.iter().flat_map(|r| r.ancestors()).find(|a| a.join(DATABASE).is_file()).map(Path::to_path_buf)
}

/// A song's file below `root`, from its location (`:iPod_Control:Music:F23:ABCD.mp3`), unless it's
/// a video or its location is empty or leaves the iPod.
fn song_path(root: &Path, song: &Song) -> Option<PathBuf> {
    if song.is_video() {
        return None;
    }
    let rest = song.location.strip_prefix(':').unwrap_or(&song.location);
    let parts: Vec<&str> = rest.split(':').collect();
    let normal = |p: &&str| {
        let mut c = Path::new(p).components();
        matches!((c.next(), c.next()), (Some(Component::Normal(_)), None))
    };
    if rest.is_empty() || !parts.iter().all(normal) {
        return None;
    }
    Some(parts.iter().fold(root.to_path_buf(), |path, p| path.join(p)))
}

/// A song as the source answers it, by its file.
fn track(song: &Song, path: PathBuf) -> SourceTrack {
    SourceTrack {
        path,
        title: song.title.clone(),
        artist: song.artist.clone(),
        album: song.album.clone(),
        album_artist: song.album_artist.clone(),
        genre: song.genre.clone(),
        composer: song.composer.clone(),
        comment: song.comment.clone(),
        year: song.year,
        rating: song.rating,
        bpm: song.bpm.map(f64::from),
        ..SourceTrack::default()
    }
}

/// The playlists by their songs' files, and what was left out: the master playlist (every song,
/// named after the iPod) and empty playlists aren't answered; a second playlist of one name is
/// answered with a number after it, as the host would otherwise take both as one.
fn playlists(db: &Database, root: &Path) -> (Vec<SourcePlaylist>, Vec<String>) {
    let paths: FxHashMap<u32, PathBuf> = db.songs.iter().filter_map(|s| Some((s.id, song_path(root, s)?))).collect();
    let (mut out, mut names) = (Vec::new(), FxHashSet::default());
    let (mut no_file, mut slashed, mut smart) = (0, Vec::new(), 0);
    for list in db.playlists.iter().filter(|l| !l.master) {
        let tracks: Vec<PathBuf> = list
            .songs
            .iter()
            .filter_map(|id| {
                let path = paths.get(id).cloned();
                no_file += usize::from(path.is_none());
                path
            })
            .collect();
        if tracks.is_empty() {
            continue;
        }
        let base = match list.name.trim() {
            "" => "Untitled playlist",
            name => name,
        };
        let mut name = (1..).map(|n| if n == 1 { base.to_string() } else { format!("{base} ({n})") });
        let name = name.find(|n| names.insert(n.to_lowercase())).expect("some name is free");
        if name.contains('/') {
            slashed.push(name.clone());
        }
        smart += usize::from(list.smart);
        out.push(SourcePlaylist { path: name, tracks });
    }
    let mut warnings = Vec::new();
    let videos = db.songs.iter().filter(|s| s.is_video()).count();
    let unplaced = db.songs.iter().filter(|s| !s.is_video() && song_path(root, s).is_none()).count();
    if videos > 0 {
        warnings.push(format!("{videos} video(s) left out"));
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
    (out, warnings)
}

/// `answer` written to `name` in the request's `scratch` folder when its JSON is more than a
/// quarter of what a message holds: its name there. None when it fits, or without a folder.
fn spilled(answer: &impl Serialize, scratch: Option<&Path>, name: &str) -> Result<Option<String>, RpcError> {
    let Some(scratch) = scratch else { return Ok(None) };
    let json = serde_json::to_vec(answer).map_err(|e| RpcError::internal(e.to_string()))?;
    if json.len() <= MAX_LINE / 4 {
        return Ok(None);
    }
    std::fs::write(scratch.join(name), json).map_err(|e| io(&scratch.join(name), &e))?;
    Ok(Some(name.into()))
}

fn io(file: &Path, e: &std::io::Error) -> RpcError {
    RpcError::failed("io", format!("{}: {e}", file.display()))
}

#[cfg(test)]
mod tests;
