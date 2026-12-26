//! Format-independent library model: tracks, playlists and the differences between libraries.

use std::borrow::Cow;

use indexmap::IndexMap;

use rustc_hash::{FxHashMap, FxHashSet};
use serde::{Deserialize, Serialize};
use unicode_normalization::char::is_combining_mark;
use unicode_normalization::{IsNormalized, UnicodeNormalization, is_nfc_quick, is_nfkc_quick};

use crate::tokens::{Rgb, track_colors};

mod track_edit;

pub use track_edit::{AudioFile, TrackFields};

/// A rekordbox library as seen on a device export.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schemars", derive(schemars::JsonSchema))]
pub struct Library {
    /// Every track, in the order the export lists them.
    pub tracks: Vec<Track>,
    /// The playlists and folders, each pointing to its folder by `parent_id`:
    /// [`Library::display_order`] puts them in the order they're shown.
    pub playlists: Vec<Playlist>,
    /// Number of history playlists (players record what was played).
    pub history_playlists: usize,
    /// The history playlists themselves (and, in OneLibrary, their folders), shaped like
    /// playlists.
    #[serde(default)]
    pub history: Vec<Playlist>,
}

/// A track: its tags as rekordbox keeps them, and where its files are on the drive. A text tag it
/// doesn't have is empty, a number it doesn't have 0.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schemars", derive(schemars::JsonSchema))]
pub struct Track {
    /// Row id inside this export. Only meaningful within one export.
    pub id: u32,
    /// The title.
    pub title: String,
    /// The artist, as one credit (`A feat. B`): [`artist_credits`] splits it.
    pub artist: String,
    /// The album's title.
    pub album: String,
    /// The album's artist.
    pub album_artist: String,
    /// The genre.
    pub genre: String,
    /// The record label.
    pub label: String,
    /// The musical key, in whichever notation rekordbox shows (`8A`, `Am`, `1m`):
    /// [`crate::harmony::Camelot::parse`] reads any of them.
    pub key: String,
    /// The remixer.
    pub remixer: String,
    /// The original's artist, for a remix or a cover.
    pub original_artist: String,
    /// The composer.
    pub composer: String,
    /// The comment tag.
    pub comment: String,
    /// The mix's name (`Extended Mix`).
    pub mix_name: String,
    /// The ISRC as tagged, which may have hyphens: [`isrc()`] tidies it.
    pub isrc: String,
    /// Beats per minute (as analysed).
    pub bpm: f64,
    /// Length, in whole seconds.
    pub duration_secs: u32,
    /// The release year.
    pub year: u16,
    /// Its number on its album.
    pub track_number: u32,
    /// Its album's disc number.
    pub disc_number: u16,
    /// 0-5 stars.
    pub rating: u8,
    /// Its track colour, `None` when it has none.
    pub color: Option<TrackColor>,
    /// How many times it's been played, as rekordbox counts them.
    pub play_count: u16,
    /// Bitrate, in kbps.
    pub bitrate: u32,
    /// Sample rate, in Hz.
    pub sample_rate: u32,
    /// Bits per sample (16, 24).
    pub sample_depth: u16,
    /// The audio file's size, in bytes.
    pub file_size: u64,
    /// Absolute device path of the audio file, e.g. `/Contents/Artist/Album/Track.mp3`.
    pub file_path: String,
    /// Device path of the primary analysis file (`.DAT`); `.EXT`/`.2EX` sit next to it.
    pub analyze_path: String,
    /// When it was added to the library, `YYYY-MM-DD`.
    pub date_added: String,
    /// When it was released, `YYYY-MM-DD`.
    pub release_date: String,
    /// Row id of its artwork inside this export, `None` when it has none.
    pub artwork_id: Option<u32>,
    /// Device path of the artwork thumbnail, if any.
    pub artwork_path: Option<String>,
}

impl Track {
    /// "Artist - Title", for display.
    pub fn display_name(&self) -> String {
        if self.artist.is_empty() { self.title.clone() } else { [&self.artist, " - ", &self.title].concat() }
    }

    /// Identity used to recognise the same recording across *different* libraries, where row
    /// ids and paths differ: normalised artist + title + duration.
    pub fn fingerprint_key(&self) -> String {
        format!("{}\u{1f}{}\u{1f}{}", normalize(&self.artist), normalize(&self.title), self.duration_secs)
    }
}

/// rekordbox's eight track colours.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "schemars", derive(schemars::JsonSchema))]
#[cfg_attr(any(test, feature = "test-util"), derive(hegel::DefaultGenerator))]
#[serde(rename_all = "snake_case")]
pub enum TrackColor {
    /// Pink, rekordbox's colour 1.
    Pink,
    /// Red, rekordbox's colour 2.
    Red,
    /// Orange, rekordbox's colour 3.
    Orange,
    /// Yellow, rekordbox's colour 4.
    Yellow,
    /// Green, rekordbox's colour 5.
    Green,
    /// Aqua, rekordbox's colour 6.
    Aqua,
    /// Blue, rekordbox's colour 7.
    Blue,
    /// Purple, rekordbox's colour 8.
    Purple,
}

impl TrackColor {
    /// The colour rekordbox numbers `id`, 1 (pink) to 8 (purple); `None` for any other (0 is no
    /// colour).
    pub fn from_id(id: u8) -> Option<Self> {
        Some(match id {
            1 => Self::Pink,
            2 => Self::Red,
            3 => Self::Orange,
            4 => Self::Yellow,
            5 => Self::Green,
            6 => Self::Aqua,
            7 => Self::Blue,
            8 => Self::Purple,
            _ => return None,
        })
    }

    /// rekordbox's number for it, 1 (pink) to 8 (purple).
    pub fn id(self) -> u8 {
        self as u8 + 1
    }

    /// A colour by name (`aqua`, `cyan`...), or none (`none`, `no`, `-`); `None` for a word that's
    /// neither. Letter case doesn't matter.
    pub fn named(s: &str) -> Option<Option<Self>> {
        Some(match s.to_ascii_lowercase().as_str() {
            "none" | "no" | "-" => None,
            "pink" => Some(Self::Pink),
            "red" => Some(Self::Red),
            "orange" => Some(Self::Orange),
            "yellow" => Some(Self::Yellow),
            "green" => Some(Self::Green),
            "aqua" | "cyan" => Some(Self::Aqua),
            "blue" => Some(Self::Blue),
            "purple" | "violet" => Some(Self::Purple),
            _ => return None,
        })
    }

    /// A colour by name ([`TrackColor::named`]) or rekordbox's number (1-8, 0 for none), or why `s`
    /// is neither.
    pub fn parse(s: &str) -> Result<Option<Self>, String> {
        if let Ok(n) = s.trim().parse::<u8>() {
            return match n {
                0 => Ok(None),
                n => Self::from_id(n).map(Some).ok_or_else(|| format!("no colour number {n}")),
            };
        }
        Self::named(s).ok_or_else(|| {
            format!("unknown colour {s:?} (pink, red, orange, yellow, green, aqua, blue, purple or none)")
        })
    }

    /// Roughly how rekordbox's players show it.
    pub const fn rgb(self) -> Rgb {
        match self {
            Self::Pink => track_colors::PINK,
            Self::Red => track_colors::RED,
            Self::Orange => track_colors::ORANGE,
            Self::Yellow => track_colors::YELLOW,
            Self::Green => track_colors::GREEN,
            Self::Aqua => track_colors::AQUA,
            Self::Blue => track_colors::BLUE,
            Self::Purple => track_colors::PURPLE,
        }
    }
}

/// A playlist, or a folder of them: a node of the playlist tree.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schemars", derive(schemars::JsonSchema))]
pub struct Playlist {
    /// Row id inside this export. Only meaningful within one export.
    pub id: u32,
    /// `None` for top-level nodes.
    pub parent_id: Option<u32>,
    /// Its name, as the tree shows it.
    pub name: String,
    /// Whether it's a folder, holding other nodes instead of tracks.
    pub is_folder: bool,
    /// Its place among the nodes in its folder: lowest first, then by id.
    pub sort_order: u32,
    /// Track ids in playlist order (empty for folders).
    pub track_ids: Vec<u32>,
}

/// Finds a playlist (or folder) again in another export of the same library, where ids differ:
/// the names down its folder path, each with whether it's a folder and how many same-named
/// siblings of its kind come before it. The path alone can't do that, since rekordbox allows two
/// playlists with one name in a folder, and a `/` in a name.
pub type PlaylistKey<'a> = Vec<(&'a str, bool, usize)>;

/// What a library holds, counted: [`Library::summary`].
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "schemars", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct LibrarySummary {
    /// Tracks.
    pub tracks: usize,
    /// Playlists, not counting folders.
    pub playlists: usize,
    /// Folders.
    pub folders: usize,
    /// Different artist tags, compared exactly: `A feat. B` is one of its own, and a blank one
    /// counts too.
    pub artists: usize,
    /// The audio files' sizes added up, in bytes.
    pub audio_bytes: u64,
    /// The tracks' lengths added up, in seconds.
    pub total_duration_secs: u64,
    /// Tracks without artwork.
    pub tracks_without_artwork: usize,
}

impl Library {
    /// What the library holds, counted.
    pub fn summary(&self) -> LibrarySummary {
        let mut artists: Vec<&str> = self.tracks.iter().map(|t| t.artist.as_str()).collect();
        artists.sort_unstable();
        artists.dedup();
        LibrarySummary {
            tracks: self.tracks.len(),
            playlists: self.playlists.iter().filter(|p| !p.is_folder).count(),
            folders: self.playlists.iter().filter(|p| p.is_folder).count(),
            artists: artists.len(),
            audio_bytes: self.tracks.iter().map(|t| t.file_size).sum(),
            total_duration_secs: self.tracks.iter().map(|t| t.duration_secs as u64).sum(),
            tracks_without_artwork: self.tracks.iter().filter(|t| t.artwork_id.is_none()).count(),
        }
    }

    /// The track with row id `id` (the first, if two share it).
    pub fn track(&self, id: u32) -> Option<&Track> {
        self.tracks.iter().find(|t| t.id == id)
    }

    /// The tracks of `ids` in order, repeats kept, leaving out ids no track has: a playlist's
    /// entries, say. [`Library::track`] for each would scan the library each time; for many
    /// playlists, [`Library::track_lookup`] indexes it once for them all.
    pub fn tracks_by_id(&self, ids: &[u32]) -> Vec<&Track> {
        let get = self.track_lookup();
        ids.iter().filter_map(|&id| get(id)).collect()
    }

    /// [`Library::track`] through a map built once, for looking up many ids.
    pub fn track_lookup<'a>(&'a self) -> impl Fn(u32) -> Option<&'a Track> {
        // Collected from the back, so the first of a repeated id wins, as in `track`.
        let by_id: FxHashMap<u32, &Track> = self.tracks.iter().rev().map(|t| (t.id, t)).collect();
        move |id| by_id.get(&id).copied()
    }

    /// The playlist or folder with row id `id` (the first, if two share it).
    pub fn playlist(&self, id: u32) -> Option<&Playlist> {
        self.playlists.iter().find(|p| p.id == id)
    }

    /// [`Library::playlist`] through a map built once, for walking many lineages (a scan for each
    /// folder above each playlist adds up).
    fn playlist_lookup<'a>(&'a self) -> impl Fn(u32) -> Option<&'a Playlist> {
        // Collected from the back, so the first of a repeated id wins, as in `playlist`.
        let by_id: FxHashMap<u32, &Playlist> = self.playlists.iter().rev().map(|p| (p.id, p)).collect();
        move |id| by_id.get(&id).copied()
    }

    /// Slash-separated path of a playlist through its folders, e.g. `Sets/2026/Warmup`.
    pub fn playlist_path(&self, id: u32) -> String {
        path(&lineage(id, |id| self.playlist(id)))
    }

    /// Every playlist's [`Library::playlist_path`], folders left out.
    pub fn list_paths(&self) -> Vec<String> {
        self.playlists.iter().filter(|p| !p.is_folder).map(|p| self.playlist_path(p.id)).collect()
    }

    /// The names of a playlist and the folders above it, top first.
    pub fn playlist_names(&self, id: u32) -> Vec<String> {
        lineage(id, |id| self.playlist(id)).iter().map(|p| p.name.clone()).collect()
    }

    /// Every playlist and folder with its [`PlaylistKey`] and its path as people read it (folders
    /// end in `/`).
    pub fn keyed_playlists(&self) -> impl Iterator<Item = (PlaylistKey<'_>, String, &Playlist)> {
        // How many same-named siblings of its kind come before each node, in display order (as
        // `children` sorts them). A node whose folder isn't there is shown at the top level (its
        // lineage ends with it), so it counts among the top-level nodes: otherwise it would share
        // a key with a top-level node of its name, and a diff would miss one of them.
        let get = self.playlist_lookup();
        let mut order: Vec<&Playlist> = self.playlists.iter().collect();
        order.sort_by_key(|p| (p.sort_order, p.id));
        let mut seen: FxHashMap<(Option<u32>, &str, bool), usize> = FxHashMap::default();
        let nth: FxHashMap<u32, usize> = order
            .into_iter()
            .map(|p| {
                let n = seen.entry((p.parent_id.filter(|&id| get(id).is_some()), &p.name, p.is_folder)).or_default();
                *n += 1;
                (p.id, *n - 1)
            })
            .collect();
        self.playlists.iter().map(move |p| {
            let line = lineage(p.id, &get);
            let key = line.iter().map(|q| (q.name.as_str(), q.is_folder, nth[&q.id])).collect();
            (key, path(&line) + if p.is_folder { "/" } else { "" }, p)
        })
    }

    /// Find a playlist by its path (`Folder/Name`): the first shown that matches exactly, else
    /// ignoring ASCII case when every match shares one path. Failing that, by name, exactly and
    /// then ignoring ASCII case, each only when that leaves one playlist (`Foo` and `FoO` can sit
    /// side by side). A playlist and a folder can share a path too: the playlist is found unless
    /// the query ends in `/`, the way folders are listed. Blank names in the query are left out.
    pub fn find_playlist(&self, query: &str) -> Option<&Playlist> {
        self.find_node(query, None)
    }

    /// [`Library::find_playlist`] among folders only (`folder`) or playlists only, for something
    /// that needs one of them: a playlist shown after a folder of its name is still found.
    pub fn find_playlist_of_kind(&self, query: &str, folder: bool) -> Option<&Playlist> {
        self.find_node(query, Some(folder))
    }

    fn find_node(&self, query: &str, folder: Option<bool>) -> Option<&Playlist> {
        fn only<T>(mut found: impl Iterator<Item = T>) -> Option<T> {
            match (found.next(), found.next()) {
                (Some(x), None) => Some(x),
                _ => None,
            }
        }
        // A blank name is no name, as edits read paths (and won't give a node one): `A/ ` is the
        // folder `A/`, not a node named ` ` in it, and a query of blanks finds nothing.
        let names: Vec<&str> = query.split('/').filter(|n| !n.trim().is_empty()).collect();
        if names.is_empty() {
            return None;
        }
        // Compared composed (NFC): a name typed with a separate accent, as macOS often hands it
        // over, is the one the drive has, whichever form that is.
        let q = nfc(&names.join("/")).into_owned();
        let q: &str = &q;
        let kind = move |p: &Playlist| folder.is_none_or(|f| p.is_folder == f);
        let named =
            |same: fn(&str, &str) -> bool| self.playlists.iter().filter(move |p| kind(p) && same(&nfc(&p.name), q));
        // Same-named siblings (rekordbox allows them) share a path: the one shown first wins, as
        // it does when edits are applied. Of a playlist and a folder sharing one, the kind asked
        // for comes first (a stable sort keeps the display order within each kind).
        let mut shown: Vec<(String, &Playlist)> = self
            .display_order()
            .into_iter()
            .filter(|(_, p)| kind(p))
            .map(|(s, p)| (if matches!(is_nfc_quick(s.chars()), IsNormalized::Yes) { s } else { s.nfc().collect() }, p))
            .collect();
        if folder.is_none() {
            let folders_first = query.trim_end().ends_with('/');
            shown.sort_by_key(|(_, p)| p.is_folder != folders_first);
        }
        pick(shown, q).or_else(|| only(named(|a, b| a == b))).or_else(|| only(named(str::eq_ignore_ascii_case)))
    }

    /// Every playlist and folder with its path, in display order, as the tree shows them: each
    /// folder followed by what's in it, siblings as [`Library::children`] sorts them.
    pub fn display_order(&self) -> Vec<(String, &Playlist)> {
        let get = self.playlist_lookup();
        let mut v: Vec<(Vec<&Playlist>, &Playlist)> = self.playlists.iter().map(|p| (lineage(p.id, &get), p)).collect();
        v.sort_by_cached_key(|(line, _)| line.iter().map(|l| (l.sort_order, l.id)).collect::<Vec<_>>());
        v.into_iter().map(|(line, p)| (path(&line), p)).collect()
    }

    /// Children of a folder (or top-level nodes for `None`) in display order. A node whose folder
    /// isn't there is at the top level, as it's shown, so a folder that isn't there has the
    /// top-level nodes for children.
    pub fn children(&self, parent: Option<u32>) -> Vec<&Playlist> {
        let get = self.playlist_lookup();
        let placed = |id: Option<u32>| id.filter(|&id| get(id).is_some());
        let parent = placed(parent);
        let mut v: Vec<&Playlist> = self.playlists.iter().filter(|p| placed(p.parent_id) == parent).collect();
        v.sort_by_key(|p| (p.sort_order, p.id));
        v
    }

    /// Search tracks by id (`#12` or `12`), or by substring of "artist - title" / file path,
    /// ignoring case and accents ([`search_key`]).
    pub fn search(&self, query: &str) -> Vec<&Track> {
        let q = query.trim();
        if let Ok(id) = q.trim_start_matches('#').parse::<u32>()
            && let Some(t) = self.track(id)
        {
            return vec![t];
        }
        let needle = search_key(q);
        self.tracks
            .iter()
            .filter(|t| search_key(&t.display_name()).contains(&needle) || search_key(&t.file_path).contains(&needle))
            .collect()
    }

    /// The playlists and folders `ids`, everything below them and the folders above them, up to
    /// one that isn't in the library. The folders above are kept apart from the walks down: one
    /// that's also among `ids`, after something in it, is walked down from like any other.
    pub fn with_relatives(&self, ids: impl IntoIterator<Item = u32>) -> FxHashSet<u32> {
        let (mut below, mut above) = (FxHashSet::default(), FxHashSet::default());
        for id in ids {
            let mut queue = vec![id];
            while let Some(id) = queue.pop() {
                if below.insert(id) {
                    queue.extend(self.children(Some(id)).iter().map(|c| c.id));
                }
            }
            let mut parent = self.playlist(id).and_then(|p| p.parent_id);
            while let Some(folder) = parent.and_then(|id| self.playlist(id)).filter(|f| above.insert(f.id)) {
                parent = folder.parent_id;
            }
        }
        below.extend(above);
        below
    }

    /// The playlists and folders in `only` (paths like `Folder/Name`, or unique names, as
    /// [`Library::find_playlist`] finds them), everything below them, the folders above them (so
    /// their paths stay the same) and the tracks they hold: what an export of some playlists
    /// writes. The whole library when `only` is empty. Fails with the query no playlist answers.
    pub fn subset(mut self, only: &[String]) -> Result<Library, &str> {
        if only.is_empty() {
            return Ok(self);
        }
        let ids = only.iter().map(|query| self.find_playlist(query).map(|p| p.id).ok_or(query.as_str()));
        let keep = self.with_relatives(ids.collect::<Result<Vec<u32>, _>>()?);
        self.playlists.retain(|p| keep.contains(&p.id));
        let used: FxHashSet<u32> = self.playlists.iter().flat_map(|p| p.track_ids.iter().copied()).collect();
        self.tracks.retain(|t| used.contains(&t.id));
        Ok(self)
    }

    /// For files other software reads (rekordbox XML, Traktor, Serato, Engine, playlists): tracks
    /// whose id has [`ONELIBRARY_ONLY`] set numbered on from the others, in library order, with
    /// the playlists and history lists naming them by their new ids, so no file carries an id
    /// with that bit. Those formats use the ids only within the file, if at all (rekordbox XML's
    /// `TrackID`, which its playlists' `Key`s name). Answers each renumbered track's old id, by
    /// its new one.
    pub fn number_for_files(&mut self) -> FxHashMap<u32, u32> {
        let onelibrary_only = |id: u32| id & ONELIBRARY_ONLY != 0;
        let mut next = self.tracks.iter().map(|t| t.id).filter(|id| !onelibrary_only(*id)).max().unwrap_or(0);
        let mut ids: FxHashMap<u32, u32> = FxHashMap::default();
        for t in self.tracks.iter_mut().filter(|t| onelibrary_only(t.id)) {
            next += 1;
            ids.insert(t.id, next);
            t.id = next;
        }
        for list in self.playlists.iter_mut().chain(self.history.iter_mut()) {
            for id in &mut list.track_ids {
                *id = ids.get(id).copied().unwrap_or(*id);
            }
        }
        ids.into_iter().map(|(old, new)| (new, old)).collect()
    }
}

/// The bit set in the ids locallibrary gives tracks only OneLibrary has when it combines a drive's
/// two databases (`export.pdb`, whose library players see, and OneLibrary) into one library:
/// `export.pdb` counts its ids up from 1, so a later export never gives one of these to another
/// track. Edits refuse them.
pub const ONELIBRARY_ONLY: u32 = 1 << 31;

/// How deep folders nest at most in a tree read from a file: deeper rows are taken for a loop in
/// a damaged file (see [`untangle`]), so edits and merges never nest playlists deeper. A walk
/// over a library built elsewhere, which may still hold a loop, stops there too.
pub const MAX_DEPTH: usize = 64;

/// A playlist and the folders above it, top first, each found by id with `get`: [`MAX_DEPTH`] of
/// them at most, since [`Library`]'s fields are public and a library built elsewhere may hold a
/// loop.
fn lineage<'a>(id: u32, get: impl Fn(u32) -> Option<&'a Playlist>) -> Vec<&'a Playlist> {
    let mut parts = Vec::new();
    let mut cur = get(id);
    while let Some(p) = cur.filter(|_| parts.len() < MAX_DEPTH) {
        parts.push(p);
        cur = p.parent_id.and_then(&get);
    }
    parts.reverse();
    parts
}

/// A playlist (or history) tree as a database holds it, made safe to walk: the first row of each
/// id is kept, and a row whose folders lead back to it, or that would sit more than
/// [`MAX_DEPTH`] deep, moves to the top level. A damaged or crafted file can repeat an id, so a
/// folder holds itself or holds two copies of itself; walking children from the top would then
/// never end, or double at every level. Afterwards each row is reached once at most, and never
/// more than [`MAX_DEPTH`] down.
pub fn untangle(mut rows: Vec<Playlist>) -> Vec<Playlist> {
    let mut seen = FxHashSet::default();
    rows.retain(|p| seen.insert(p.id));
    let at: FxHashMap<u32, usize> = rows.iter().enumerate().map(|(i, p)| (p.id, i)).collect();
    let mut depth: Vec<Option<usize>> = vec![None; rows.len()];
    let mut on_path = vec![false; rows.len()];
    for start in 0..rows.len() {
        // Up from `start` until the top (or a folder that isn't there), a row already placed, or
        // a row met on the way up, which closes a loop.
        let mut path = Vec::new();
        let mut up = Some(start);
        while let Some(i) = up.filter(|&i| depth[i].is_none() && !on_path[i]) {
            on_path[i] = true;
            path.push(i);
            up = rows[i].parent_id.and_then(|p| at.get(&p).copied());
        }
        // Then back down, placing each row below the one above it. The folder above the top of
        // the path is still unplaced only when it's on the path: there the loop is cut.
        for (n, &i) in path.iter().enumerate().rev() {
            let above = path.get(n + 1).copied().or(up);
            depth[i] = Some(match above.map(|a| depth[a]) {
                None => 0,
                Some(Some(d)) if d + 1 < MAX_DEPTH => d + 1,
                Some(_) => {
                    rows[i].parent_id = None;
                    0
                }
            });
        }
    }
    rows
}

/// The slash-separated path of a [`lineage`].
fn path(lineage: &[&Playlist]) -> String {
    lineage.iter().map(|p| p.name.as_str()).collect::<Vec<_>>().join("/")
}

/// Of `items`, each with its path (or name), the one `query` names, as [`Library::find_playlist`]
/// names one by path: the first whose path is exactly `query` (same-named siblings share a path,
/// so give them in display order), else the first whose path matches ignoring ASCII case, when
/// only one path does.
pub fn pick<S: AsRef<str>, T>(items: impl IntoIterator<Item = (S, T)>, query: &str) -> Option<T> {
    let mut loose = Vec::new();
    for (path, x) in items {
        match path.as_ref() {
            p if p == query => return Some(x),
            p if p.eq_ignore_ascii_case(query) => loose.push((path, x)),
            _ => {}
        }
    }
    let one_path = loose.iter().all(|(p, _)| p.as_ref() == loose[0].0.as_ref());
    if one_path { loose.into_iter().next().map(|(_, x)| x) } else { None }
}

/// A date (prefix) as a sortable number: `2026-09-30` -> 20260930, `2026-09` -> 20260901 (with
/// `end`, the last day it can mean: `2026-09` -> 20260931, `2026` -> 20261231). `None` for
/// anything else.
pub fn date_value(s: &str, end: bool) -> Option<f64> {
    let parts: Vec<&str> = s.trim().split(['-', '/']).collect();
    let y: u32 = parts.first()?.parse().ok()?;
    let m: u32 = parts.get(1).map_or(Some(if end { 12 } else { 1 }), |m| m.parse().ok())?;
    let d: u32 = parts.get(2).map_or(Some(if end { 31 } else { 1 }), |d| d.parse().ok())?;
    (parts.len() <= 3 && (1000..=9999).contains(&y) && (1..=12).contains(&m) && (1..=31).contains(&d))
        // Lazily: out-of-range parts (`999999`) would overflow before the checks reject them.
        .then(|| (y * 10_000 + m * 100 + d) as f64)
}

/// `s` composed (NFC), as names are compared: "Café" typed as `e` and a combining accent is the
/// "Café" written with `é`.
pub fn nfc(s: &str) -> Cow<'_, str> {
    match is_nfc_quick(s.chars()) {
        IsNormalized::Yes => Cow::Borrowed(s),
        _ => Cow::Owned(s.nfc().collect()),
    }
}

/// [`normalize`]d without accents or other combining marks, for searching: `stavostranos` finds
/// "Stavöstranos", typed on a keyboard without an ö.
pub fn search_key(s: &str) -> String {
    let n = normalize(s);
    if n.is_ascii() {
        return n;
    }
    n.nfd().filter(|c| !is_combining_mark(*c)).nfc().collect()
}

/// Lower-case, NFKC, whitespace-collapsed form for fuzzy comparisons.
pub fn normalize(s: &str) -> String {
    // Most tags are NFKC already, which being ASCII says at once and a quick check tells without
    // normalising. A search does this for every field of every track.
    let lower = match s.is_ascii() || matches!(is_nfkc_quick(s.chars()), IsNormalized::Yes) {
        true => s.to_lowercase(),
        false => s.nfkc().collect::<String>().to_lowercase(),
    };
    let mut out = String::with_capacity(lower.len());
    for word in lower.split_whitespace() {
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(word);
    }
    out
}

/// `s` split wherever one of the (ASCII) separators appears, ignoring case.
fn split_ci<'s>(s: &'s str, seps: &[&str]) -> Vec<&'s str> {
    let mut out = Vec::new();
    let (mut start, mut i) = (0, 0);
    while i < s.len() {
        match seps.iter().find(|sep| s.get(i..i + sep.len()).is_some_and(|w| w.eq_ignore_ascii_case(sep))) {
            Some(sep) => {
                out.push(&s[start..i]);
                i += sep.len();
                start = i;
            }
            None => {
                i += 1;
                while !s.is_char_boundary(i) {
                    i += 1;
                }
            }
        }
    }
    out.push(&s[start..]);
    out
}

/// The artists a credit names, for counting: split at commas, semicolons and featuring credits
/// ("A, B feat. C" is A, B and C). `&` and `x` don't split: "Chase & Status" is one act. A set
/// record's artists are these, in this order, and an analyzer's `artists` role answers an ID
/// for each.
pub fn artist_credits(artist: &str) -> Vec<String> {
    let seps = [",", ";", " feat. ", " feat ", " ft. ", " ft ", " featuring ", "(feat. ", "(ft. "];
    let mut out: Vec<String> = Vec::new();
    for (i, part) in split_ci(artist, &seps).into_iter().enumerate() {
        let name = part.trim_matches(|c: char| c.is_whitespace() || c == '(' || c == ')');
        // "A, B, and C": the last name after the commas is C.
        let name = match name.get(..4) {
            Some(and) if i > 0 && and.eq_ignore_ascii_case("and ") => name[4..].trim_start(),
            _ if i > 0 && name.starts_with("& ") => name[2..].trim_start(),
            _ => name,
        };
        if !name.is_empty() && !out.iter().any(|x| normalize(x) == normalize(name)) {
            out.push(name.to_string());
        }
    }
    out
}

/// The acts one credit names when it's a collaboration: `A & B`, `A x B`, `A vs. B` and
/// `A and B` split, ignoring case, each act once. A credit that isn't one is itself alone. Whether
/// it really is a collaboration (`Chase & Status` is one act) is for the caller to tell
/// ([`artist_credits_with`]).
pub fn collab_parts(credit: &str) -> Vec<String> {
    let seps = [" & ", " x ", " vs. ", " vs ", " and "];
    let mut out: Vec<String> = Vec::new();
    for part in split_ci(credit, &seps) {
        let name = part.trim();
        if !name.is_empty() && !out.iter().any(|x| normalize(x) == normalize(name)) {
            out.push(name.to_string());
        }
    }
    if out.len() < 2 { vec![credit.trim().to_string()] } else { out }
}

/// The artists a credit names, as [`artist_credits`] has them, with each collaboration among them
/// split into its acts ([`collab_parts`]) where `split` says so: it's called with the credit and
/// its acts, each as [`normalize`] has it. [`CollabRule`] is the rule the profile and Browse use.
pub fn artist_credits_with(artist: &str, split: impl Fn(&str, &[String]) -> bool) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for credit in artist_credits(artist) {
        let parts = collab_parts(&credit);
        let keys: Vec<String> = parts.iter().map(|p| normalize(p)).collect();
        let acts = if parts.len() > 1 && split(&normalize(&credit), &keys) { parts } else { vec![credit] };
        for act in acts {
            if !out.iter().any(|x| normalize(x) == normalize(&act)) {
                out.push(act);
            }
        }
    }
    out
}

/// Every act a credit could name: [`artist_credits`] with each collaboration split
/// ([`collab_parts`]), in order. What MusicBrainz IDs tagged one per act (Picard tags "A & B" with
/// both artists' IDs) go with.
pub fn collab_credits(artist: &str) -> Vec<String> {
    artist_credits_with(artist, |_, _| true)
}

/// When a collaboration counts for each of its acts: when any one of them is credited alone
/// (`solo`), so "Ninajirachi & Porter Robinson" counts for both, and so does "Porter Robinson &
/// Status" when only Porter Robinson is known alone, while "Chase & Status" stays one act when
/// neither is. The DJ's choices come first: credits kept `together` ("Above & Beyond", when
/// something is credited to "Beyond" alone) and ones split `apart` whoever is known. Every name is
/// as [`normalize`] has it.
#[derive(Debug, Clone, Default)]
pub struct CollabRule {
    /// Artists credited alone.
    pub solo: std::collections::HashSet<String>,
    /// Collaborations kept as one act.
    pub together: std::collections::HashSet<String>,
    /// Collaborations split into their acts.
    pub apart: std::collections::HashSet<String>,
}

impl CollabRule {
    /// The rule for a collection whose tracks credit `artists`, with the DJ's choices.
    pub fn new<'a>(artists: impl IntoIterator<Item = &'a str>, together: &[String], apart: &[String]) -> CollabRule {
        let solo = artists
            .into_iter()
            .flat_map(artist_credits)
            .filter(|c| collab_parts(c).len() == 1)
            .map(|c| normalize(&c))
            .collect();
        let keys = |v: &[String]| v.iter().map(|c| normalize(c)).collect();
        CollabRule { solo, together: keys(together), apart: keys(apart) }
    }

    /// Whether `credit`, a collaboration of `acts`, counts for each of them.
    pub fn splits(&self, credit: &str, acts: &[String]) -> bool {
        self.apart.contains(credit) || (!self.together.contains(credit) && acts.iter().any(|a| self.solo.contains(a)))
    }

    /// The artists `artist` credits, under this rule.
    pub fn credits(&self, artist: &str) -> Vec<String> {
        artist_credits_with(artist, |c, acts| self.splits(c, acts))
    }
}

/// What a remix's name says the remixer did, last word first: `(Porter Robinson Remix)`.
const REMIX_KINDS: [&str; 7] = ["remix", "edit", "bootleg", "flip", "rework", "refix", "remake"];

/// Words before a remix's kind that name no one: `(Radio Edit)`, `(Extended Remix)`, `(Live Edit)`.
const NOT_REMIXERS: [&str; 24] = [
    "radio",
    "extended",
    "original",
    "club",
    "dub",
    "instrumental",
    "album",
    "single",
    "short",
    "long",
    "vocal",
    "clean",
    "explicit",
    "main",
    "official",
    "vip",
    "re",
    "re-edit",
    "live",
    "acoustic",
    "remastered",
    "remaster",
    "new",
    "special",
];

/// Who remixed `t`, each credit as written: its Remixer when it has one, else what its title's
/// brackets and its mix's name say (`Track (Porter Robinson Remix)`, `[Ninajirachi Edit]`,
/// `(Madeon's Bootleg)`). A credit can name several ([`artist_credits`], [`CollabRule`]).
pub fn remixers(t: &Track) -> Vec<String> {
    if !t.remixer.trim().is_empty() {
        return vec![t.remixer.trim().to_string()];
    }
    let mut named: Vec<&str> = Vec::new();
    let mut rest = t.title.as_str();
    while let Some(open) = rest.find(['(', '[']) {
        let close = if rest.as_bytes()[open] == b'(' { ')' } else { ']' };
        let Some(len) = rest[open + 1..].find(close) else { break };
        named.push(&rest[open + 1..open + 1 + len]);
        rest = &rest[open + 1 + len + 1..];
    }
    named.push(&t.mix_name);
    let mut out: Vec<String> = Vec::new();
    for s in named {
        let s = s.trim();
        let Some((name, kind)) = s.rsplit_once(char::is_whitespace) else { continue };
        if !REMIX_KINDS.iter().any(|k| kind.eq_ignore_ascii_case(k)) {
            continue;
        }
        let name = name.trim_end();
        let name = ["'s", "’s", "'", "’"].iter().find_map(|x| name.strip_suffix(x)).unwrap_or(name).trim();
        // "Porter Robinson 2024 Remake": the year it was remade is no part of who did.
        let name = match name.rsplit_once(char::is_whitespace) {
            Some((who, year)) if year.len() == 4 && year.bytes().all(|b| b.is_ascii_digit()) => who.trim_end(),
            _ => name,
        };
        let key = normalize(name);
        // A name has a letter: "2024 Remake" and "10/10 Remix" are a year and a score, not anyone.
        let named = key.chars().any(char::is_alphabetic) && !NOT_REMIXERS.contains(&key.as_str());
        if named && !out.iter().any(|o| normalize(o) == key) {
            out.push(name.to_string());
        }
    }
    out
}

/// Whether `s` is an ISRC as it's written plain (`GBDUW0000059`): a country code, a registrant
/// code of letters or digits, a year and a number.
pub fn is_isrc(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 12
        && b[..2].iter().all(u8::is_ascii_uppercase)
        && b[2..5].iter().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
        && b[5..].iter().all(u8::is_ascii_digit)
}

/// `tag` as an ISRC: trimmed, without its hyphens and in capitals, when that's one
/// ([`is_isrc`]; `gb-cfb-17-00586` is `GBCFB1700586`). What a published set's track says, and
/// what MusicBrainz is asked about.
pub fn isrc(tag: &str) -> Option<String> {
    let isrc = tag.trim().replace('-', "").to_ascii_uppercase();
    is_isrc(&isrc).then_some(isrc)
}

// ---------------------------------------------------------------------------------------------
// Diffing
// ---------------------------------------------------------------------------------------------

/// Differences between two exports *of the same library*. Tracks are matched by file path,
/// which rekordbox keeps stable across exports; playlists by their place in the folder tree.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schemars", derive(schemars::JsonSchema))]
pub struct LibraryDiff {
    /// Tracks only the newer export has.
    pub added_tracks: Vec<TrackRef>,
    /// Tracks only the older export has.
    pub removed_tracks: Vec<TrackRef>,
    /// Tracks both have, whose details differ.
    pub changed_tracks: Vec<TrackChange>,
    /// Paths of the playlists and folders only the newer export has (folders end in `/`).
    pub added_playlists: Vec<String>,
    /// Paths of the playlists and folders only the older export has (folders end in `/`).
    pub removed_playlists: Vec<String>,
    /// Playlists whose contents or order differ.
    pub changed_playlists: Vec<String>,
}

crate::labelled_tuple! {
    /// A tempo range: `[low, high]` in BPM.
    #[derive(Debug, Clone, Copy, PartialEq)]
    pub struct BpmRange {
        /// The slowest tempo, in BPM.
        pub low: f64,
        /// The fastest tempo, in BPM.
        pub high: f64,
    }
}

/// A track a diff names.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "schemars", derive(schemars::JsonSchema))]
pub struct TrackRef {
    /// Row id inside its export.
    pub id: u32,
    /// "Artist - Title", for display.
    pub name: String,
    /// Absolute device path of its audio file.
    pub file_path: String,
}

impl From<&Track> for TrackRef {
    fn from(t: &Track) -> Self {
        TrackRef { id: t.id, name: t.display_name(), file_path: t.file_path.clone() }
    }
}

/// A track whose details differ between two exports.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "schemars", derive(schemars::JsonSchema))]
pub struct TrackChange {
    /// The track, as the newer export has it.
    pub track: TrackRef,
    /// The details that differ.
    pub fields: Vec<FieldChange>,
}

/// One of a track's details that differs.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "schemars", derive(schemars::JsonSchema))]
pub struct FieldChange {
    /// Which detail: `title`, `artist`, `album`, `genre`, `key`, `label`, `comment`, `bpm`,
    /// `rating`, `color`, `file_size` or `artwork` (whether it has any).
    pub field: String,
    /// Its value before, as text.
    pub old: String,
    /// Its value after, as text.
    pub new: String,
}

impl LibraryDiff {
    /// Whether nothing differs.
    pub fn is_empty(&self) -> bool {
        self.added_tracks.is_empty()
            && self.removed_tracks.is_empty()
            && self.changed_tracks.is_empty()
            && self.added_playlists.is_empty()
            && self.removed_playlists.is_empty()
            && self.changed_playlists.is_empty()
    }

    /// Diff `old` -> `new`.
    pub fn between(old: &Library, new: &Library) -> LibraryDiff {
        let mut diff = LibraryDiff::default();
        // Each track's key worked out once, for its map and its lookup in the other.
        let keys = |lib: &Library| lib.tracks.iter().map(|t| crate::paths::key(&t.file_path)).collect::<Vec<_>>();
        let (old_keys, new_keys) = (keys(old), keys(new));
        let old_by_path: FxHashMap<&str, &Track> = old_keys.iter().map(String::as_str).zip(&old.tracks).collect();
        let new_by_path: FxHashMap<&str, &Track> = new_keys.iter().map(String::as_str).zip(&new.tracks).collect();

        for (key, t) in new_keys.iter().zip(&new.tracks) {
            match old_by_path.get(key.as_str()) {
                None => diff.added_tracks.push(t.into()),
                Some(o) => {
                    let fields = track_field_changes(o, t);
                    if !fields.is_empty() {
                        diff.changed_tracks.push(TrackChange { track: t.into(), fields });
                    }
                }
            }
        }
        for (key, t) in old_keys.iter().zip(&old.tracks) {
            if !new_by_path.contains_key(key.as_str()) {
                diff.removed_tracks.push(t.into());
            }
        }

        let old_lists = playlist_contents(old);
        let new_lists = playlist_contents(new);
        for (key, (path, entries)) in &new_lists {
            match old_lists.get(key) {
                None => diff.added_playlists.push(path.clone()),
                Some((_, o)) if o != entries => diff.changed_playlists.push(path.clone()),
                _ => {}
            }
        }
        for (key, (path, _)) in &old_lists {
            if !new_lists.contains_key(key) {
                diff.removed_playlists.push(path.clone());
            }
        }
        diff
    }
}

/// Playlist key -> its path and ordered list of track file paths (folders map to an empty list).
fn playlist_contents(lib: &Library) -> IndexMap<PlaylistKey<'_>, (String, Vec<String>)> {
    let paths: FxHashMap<u32, &str> = lib.tracks.iter().map(|t| (t.id, t.file_path.as_str())).collect();
    let mut out: IndexMap<_, _> = lib
        .keyed_playlists()
        .map(|(key, path, p)| {
            let entries =
                p.track_ids.iter().map(|id| paths.get(id).map(|s| crate::paths::key(s)).unwrap_or_default()).collect();
            (key, (path, entries))
        })
        .collect();
    out.sort_unstable_keys();
    out
}

/// The details `b` holds differently from `a` (old: `a`'s, new: `b`'s).
/// Values are only written out for the fields that differ: most tracks compared are the same.
pub fn track_field_changes(a: &Track, b: &Track) -> Vec<FieldChange> {
    let mut out = Vec::new();
    let mut cmp = |field: &str, same: bool, show: &dyn Fn(&Track) -> String| {
        if !same {
            out.push(FieldChange { field: field.into(), old: show(a), new: show(b) });
        }
    };
    cmp("title", a.title == b.title, &|t| t.title.clone());
    cmp("artist", a.artist == b.artist, &|t| t.artist.clone());
    cmp("album", a.album == b.album, &|t| t.album.clone());
    cmp("genre", a.genre == b.genre, &|t| t.genre.clone());
    cmp("key", a.key == b.key, &|t| t.key.clone());
    cmp("label", a.label == b.label, &|t| t.label.clone());
    cmp("comment", a.comment == b.comment, &|t| t.comment.clone());
    // Two tempos that print the same to two places are the same.
    let bpm = |t: &Track| format!("{:.2}", t.bpm);
    cmp("bpm", a.bpm == b.bpm || bpm(a) == bpm(b), &bpm);
    cmp("rating", a.rating == b.rating, &|t| t.rating.to_string());
    cmp("color", a.color == b.color, &|t| format!("{:?}", t.color));
    cmp("file_size", a.file_size == b.file_size, &|t| t.file_size.to_string());
    cmp("artwork", a.artwork_id.is_some() == b.artwork_id.is_some(), &|t| t.artwork_id.is_some().to_string());
    out
}

#[cfg(test)]
mod tests;
