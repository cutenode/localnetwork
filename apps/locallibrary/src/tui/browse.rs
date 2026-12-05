//! Browsing a library: the sidebar (a CDJ's top menu: all tracks, the playlists and the
//! categories, each opening in its place), the track list's sort order, and which of its two
//! modes the search box is in.

use locallibrary::fields::TrackValues;
use locallibrary::harmony::{self, Camelot};
use locallibrary::model::{CollabRule, TrackColor, normalize, remixers};
use locallibrary::query::{FieldName, SortField, SortKey, compare_values};
use locallibrary::sets::Set;
use locallibrary::tags::TagsByTrack;
use locallibrary::{Library, Playlist, Track, paths};
use rustc_hash::FxHashMap;
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;

use super::icons;

/// The ways to browse a drive besides its playlists, as on a CDJ's top menu.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Category {
    Artist,
    Album,
    Genre,
    Key,
    /// In bands of 5 BPM.
    Bpm,
    Rating,
    Colour,
    /// By month.
    Added,
    /// rekordbox's My Tags, by `Category/Tag`.
    MyTags,
    /// The sets kept in the vault, with their tracks that are on the drive.
    Sets,
    /// The lists players recorded. Saved as `history`.
    History,
    /// Tracks whose audio file is missing, and copies of the same recording.
    Problems,
}

impl Category {
    pub const ALL: [Category; 12] = [
        Category::Artist,
        Category::Album,
        Category::Genre,
        Category::Key,
        Category::Bpm,
        Category::Rating,
        Category::Colour,
        Category::Added,
        Category::MyTags,
        Category::Sets,
        Category::History,
        Category::Problems,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Category::Artist => "Artist",
            Category::Album => "Album",
            Category::Genre => "Genre",
            Category::Key => "Key",
            Category::Bpm => "BPM",
            Category::Rating => "Rating",
            Category::Colour => "Colour",
            Category::Added => "Date added",
            Category::MyTags => "My Tags",
            Category::Sets => "Sets",
            Category::History => "History",
            Category::Problems => "Problems",
        }
    }
}

/// A row of the sidebar.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum NodeId {
    /// Every track on the drive.
    All,
    /// A playlist or folder.
    Playlist(u32),
    /// The menu the sidebar opens on: all tracks, the playlists and the categories.
    Browse,
    /// The drive's playlists and folders at the top of its tree.
    Playlists,
    Category(Category),
    /// One value of a category (an artist, a key, a BPM band, a set...), by its key.
    Group(Category, String),
}

pub struct Node {
    pub id: NodeId,
    pub name: String,
    pub folder: bool,
    /// Tracks in a list, what a folder holds; none while a category's values aren't worked out.
    pub count: Option<usize>,
}

/// A node as remembered between reloads and runs: playlists by path, since ids change when a
/// drive is edited or exported again.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SavedNode {
    All,
    Browse,
    Playlists,
    Playlist { path: String },
    Category { category: Category },
    Group { category: Category, key: String },
}

/// One value of a category and its tracks (indexes into the library), in library order (play
/// order for sets and history lists).
#[derive(Debug, Clone, PartialEq)]
pub struct Group {
    pub key: String,
    pub label: String,
    pub tracks: Vec<usize>,
    /// Entries whose track isn't on the drive (a set's tracks played from another), left out of
    /// `tracks`.
    pub left_out: usize,
}

/// What's wrong with tracks, by library index.
#[derive(Default)]
pub struct Problems {
    /// Audio files that aren't on the drive; `None` until the drive has been checked.
    pub missing: Option<Vec<bool>>,
    /// For each track, its set of copies (same artist, title and duration) in `copies`.
    pub copy_of: Vec<Option<u32>>,
    pub copies: Vec<Vec<usize>>,
}

impl Problems {
    pub fn is_missing(&self, i: usize) -> bool {
        self.missing.as_ref().is_some_and(|m| m.get(i).copied().unwrap_or(false))
    }

    /// The other copies of track `i` on the drive.
    pub fn others(&self, i: usize) -> impl Iterator<Item = usize> + '_ {
        let set = self.copy_of.get(i).copied().flatten().map_or(&[][..], |g| &self.copies[g as usize][..]);
        set.iter().copied().filter(move |&j| j != i)
    }

    pub fn has_copies(&self, i: usize) -> bool {
        self.copy_of.get(i).is_some_and(Option::is_some)
    }
}

/// Tracks that are the same recording (rekordbox's fingerprint: artist, title and duration).
/// Untitled tracks without an artist aren't compared.
pub fn duplicates(lib: &Library) -> (Vec<Option<u32>>, Vec<Vec<usize>>) {
    let mut by_key: FxHashMap<String, Vec<usize>> = FxHashMap::default();
    for (i, t) in lib.tracks.iter().enumerate() {
        if !(t.artist.trim().is_empty() && t.title.trim().is_empty()) {
            by_key.entry(t.fingerprint_key()).or_default().push(i);
        }
    }
    let mut copies: Vec<Vec<usize>> = by_key.into_values().filter(|v| v.len() > 1).collect();
    copies.sort();
    let mut copy_of = vec![None; lib.tracks.len()];
    for (g, set) in copies.iter().enumerate() {
        for &i in set {
            copy_of[i] = Some(g as u32);
        }
    }
    (copy_of, copies)
}

pub fn colour_name(c: TrackColor) -> &'static str {
    match c {
        TrackColor::Pink => "pink",
        TrackColor::Red => "red",
        TrackColor::Orange => "orange",
        TrackColor::Yellow => "yellow",
        TrackColor::Green => "green",
        TrackColor::Aqua => "aqua",
        TrackColor::Blue => "blue",
        TrackColor::Purple => "purple",
    }
}

pub const COLOURS: [TrackColor; 8] = [
    TrackColor::Pink,
    TrackColor::Red,
    TrackColor::Orange,
    TrackColor::Yellow,
    TrackColor::Green,
    TrackColor::Aqua,
    TrackColor::Blue,
    TrackColor::Purple,
];

fn capitalised(s: &str) -> String {
    let mut c = s.chars();
    c.next().map(|f| f.to_uppercase().chain(c).collect()).unwrap_or_default()
}

/// Tracks grouped by `f`'s (key, label); tracks it gives nothing for go in a last group named
/// `none`. Groups come out in first-seen order.
fn collect(lib: &Library, none: &str, f: impl Fn(&Track) -> Option<(String, String)>) -> (Vec<Group>, Option<Group>) {
    let mut index: FxHashMap<String, usize> = FxHashMap::default();
    let mut out: Vec<Group> = Vec::new();
    let mut rest = Group { key: String::new(), label: none.to_string(), tracks: Vec::new(), left_out: 0 };
    for (i, t) in lib.tracks.iter().enumerate() {
        match f(t) {
            Some((key, label)) => {
                let g = *index.entry(key.clone()).or_insert_with(|| {
                    out.push(Group { key, label, tracks: Vec::new(), left_out: 0 });
                    out.len() - 1
                });
                out[g].tracks.push(i);
            }
            None => rest.tracks.push(i),
        }
    }
    (out, (!rest.tracks.is_empty()).then_some(rest))
}

/// The DJ's choices about collaborations (`profile collab`, kept in the vault's `profile.json`):
/// credits kept as one act, and ones split into theirs, whoever is credited alone.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Collabs {
    pub together: Vec<String>,
    pub apart: Vec<String>,
}

impl Collabs {
    /// The vault's, or none when it has none (or can't be read).
    pub fn load(vault_root: &std::path::Path) -> Collabs {
        let prefs = locallibrary::Vault::open(vault_root)
            .ok()
            .and_then(|s| locallibrary::profile::ProfilePrefs::load(&s).ok())
            .unwrap_or_default();
        Collabs { together: prefs.artists_together, apart: prefs.artists_apart }
    }

    /// How `lib`'s collaborations split: by who it credits alone, as artist or remixer.
    pub fn rule(&self, lib: &Library) -> CollabRule {
        let remixed: Vec<String> = lib.tracks.iter().flat_map(remixers).collect();
        let credited = lib.tracks.iter().map(|t| t.artist.as_str()).chain(remixed.iter().map(String::as_str));
        CollabRule::new(credited, &self.together, &self.apart)
    }
}

/// Everyone a track is by, for Browse › Artist: each artist it credits and each remixer, with
/// collaborations split as `rule` says, each once.
pub fn credited(t: &Track, rule: &CollabRule) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for name in std::iter::once(t.artist.clone()).chain(remixers(t)).flat_map(|c| rule.credits(&c)) {
        if !out.iter().any(|o| normalize(o) == normalize(&name)) {
            out.push(name);
        }
    }
    out
}

/// The track's collaboration as the actions menu offers to change it, and whether it's split
/// now: the one crediting `artist` when given (the Browse › Artist folder shown), else its first.
pub fn collab_of(t: &Track, artist: Option<&str>, rule: &CollabRule) -> Option<(String, bool)> {
    let credits: Vec<String> = std::iter::once(t.artist.clone())
        .chain(remixers(t))
        .flat_map(|c| locallibrary::model::artist_credits(&c))
        .filter(|c| locallibrary::model::collab_parts(c).len() > 1)
        .collect();
    let names = |c: &str| locallibrary::model::collab_parts(c).iter().map(|p| normalize(p)).collect::<Vec<_>>();
    let pick = match artist {
        Some(a) => credits.iter().find(|c| names(c).contains(&normalize(a))).or(credits.first()),
        None => credits.first(),
    }?;
    Some((pick.clone(), rule.splits(&normalize(pick), &names(pick))))
}

/// The values of `cat` on the drive with their tracks, in display order. `by_id` maps track ids
/// to library indexes (for history lists); `tags` are the drive's My Tags (none until they're
/// read); `sets` are the vault's (none until they're read); `collabs` say how Artist splits a
/// collaboration.
pub fn groups(
    lib: &Library,
    cat: Category,
    by_id: &FxHashMap<u32, usize>,
    problems: &Problems,
    tags: Option<&TagsByTrack>,
    sets: &[Set],
    collabs: &Collabs,
) -> Vec<Group> {
    let text = |get: fn(&Track) -> &str, none: &str| {
        let (mut v, rest) = collect(lib, none, |t| {
            let raw = get(t).trim();
            (!raw.is_empty()).then(|| (normalize(raw), raw.to_string()))
        });
        v.sort_by(|a, b| a.key.cmp(&b.key));
        v.extend(rest);
        v
    };
    match cat {
        // A track is in the folder of each artist it credits and each remixer, as My Tags has
        // it in each of its tags; each folder named as the library spells them most (the first
        // of those).
        Category::Artist => {
            let rule = collabs.rule(lib);
            let mut by_artist: FxHashMap<String, (Vec<usize>, indexmap::IndexMap<String, usize>)> =
                FxHashMap::default();
            let mut rest = Vec::new();
            for (i, t) in lib.tracks.iter().enumerate() {
                let names = credited(t, &rule);
                if names.is_empty() {
                    rest.push(i);
                }
                for name in names {
                    let (tracks, spellings) = by_artist.entry(normalize(&name)).or_default();
                    tracks.push(i);
                    *spellings.entry(name).or_default() += 1;
                }
            }
            let mut v: Vec<Group> = by_artist
                .into_iter()
                .map(|(key, (tracks, spellings))| {
                    let most = spellings.iter().fold(None, |best: Option<(&String, usize)>, (s, &n)| match best {
                        Some((_, m)) if m >= n => best,
                        _ => Some((s, n)),
                    });
                    let label = most.map(|(s, _)| s.clone()).unwrap_or_default();
                    Group { key, label, tracks, left_out: 0 }
                })
                .collect();
            v.sort_by(|a, b| a.key.cmp(&b.key));
            if !rest.is_empty() {
                v.push(Group { key: String::new(), label: "Unknown artist".into(), tracks: rest, left_out: 0 });
            }
            v
        }
        Category::Album => text(|t| &t.album, "No album"),
        Category::Genre => text(|t| &t.genre, "No genre"),
        Category::Key => {
            let (mut v, rest) = collect(lib, "No key", |t| {
                Camelot::parse(&t.key).map(|k| (k.code(), format!("{:<3} {}", k.code(), k.note())))
            });
            v.sort_by_key(|g| harmony::key_order(&g.key));
            v.extend(rest);
            v
        }
        Category::Bpm => {
            let (mut v, rest) = collect(lib, "No BPM", |t| {
                (t.bpm > 0.0).then(|| {
                    let lo = (t.bpm / 5.0).floor() as u32 * 5;
                    (lo.to_string(), format!("{lo}–{}", lo + 4))
                })
            });
            v.sort_by_key(|g| g.key.parse::<u32>().unwrap_or(0));
            v.extend(rest);
            v
        }
        Category::Rating => {
            let (mut v, rest) =
                collect(lib, "Unrated", |t| (t.rating > 0).then(|| (t.rating.min(5).to_string(), stars(t.rating))));
            v.sort_by(|a, b| b.key.cmp(&a.key));
            v.extend(rest);
            v
        }
        Category::Colour => {
            let (mut v, rest) =
                collect(lib, "No colour", |t| t.color.map(|c| (c.id().to_string(), capitalised(colour_name(c)))));
            v.sort_by_key(|g| g.key.parse::<u8>().unwrap_or(0));
            v.extend(rest);
            v
        }
        Category::Added => {
            let (mut v, rest) = collect(lib, "Unknown", |t| {
                let month = t.date_added.get(..7)?;
                let ok = month.as_bytes()[4] == b'-' && month.chars().filter(char::is_ascii_digit).count() == 6;
                ok.then(|| (month.to_string(), month.to_string()))
            });
            v.sort_by(|a, b| b.key.cmp(&a.key));
            v.extend(rest);
            v
        }
        Category::MyTags => {
            let Some(tags) = tags else { return Vec::new() };
            let mut by_tag: indexmap::IndexMap<&str, Vec<usize>> = Default::default();
            for (i, t) in lib.tracks.iter().enumerate() {
                for tag in tags.of(t) {
                    by_tag.entry(tag).or_default().push(i);
                }
            }
            by_tag.sort_unstable_keys();
            by_tag
                .into_iter()
                .map(|(tag, tracks)| Group {
                    key: tag.to_string(),
                    label: tag.replace('/', " › "),
                    tracks,
                    left_out: 0,
                })
                .collect()
        }
        Category::Sets => {
            if sets.is_empty() {
                return Vec::new(); // no vault, or no sets in it: no need to key every track
            }
            // Tracks by their file as sessions key them; from the back, so the first of a file
            // that's in the library twice wins.
            let by_file: FxHashMap<String, usize> = lib
                .tracks
                .iter()
                .enumerate()
                .rev()
                .map(|(i, t)| (locallibrary::paths::file_key(&t.file_path), i))
                .collect();
            let mut newest: Vec<&Set> = sets.iter().collect();
            newest.sort_by(|a, b| Set::newest_first(a, b));
            newest
                .into_iter()
                .map(|s| {
                    let tracks: Vec<usize> =
                        s.tracks.iter().filter_map(|e| by_file.get(&e.file_key()?).copied()).collect();
                    let label = set_label(s);
                    Group { key: s.id.clone(), label, left_out: s.tracks.len() - tracks.len(), tracks }
                })
                .collect()
        }
        Category::History => lib
            .history
            .iter()
            .filter(|h| !h.is_folder)
            .map(|h| Group {
                key: h.id.to_string(),
                label: h.name.clone(),
                tracks: h.track_ids.iter().filter_map(|id| by_id.get(id).copied()).collect(),
                left_out: 0,
            })
            .collect(),
        Category::Problems => {
            let mut v = Vec::new();
            if let Some(missing) = &problems.missing {
                let tracks: Vec<usize> = (0..missing.len()).filter(|&i| missing[i]).collect();
                if !tracks.is_empty() {
                    v.push(Group { key: "missing".into(), label: "Missing files".into(), tracks, left_out: 0 });
                }
            }
            let tracks: Vec<usize> = (0..lib.tracks.len()).filter(|&i| problems.has_copies(i)).collect();
            if !tracks.is_empty() {
                v.push(Group { key: "duplicates".into(), label: "Duplicates".into(), tracks, left_out: 0 });
            }
            v
        }
    }
}

/// How Browse › Sets names a set: its day, and its name when it has one.
pub fn set_label(s: &Set) -> String {
    match s.name() {
        Some(name) => format!("{} {name}", s.date),
        None => s.date.to_string(),
    }
}

pub fn stars(r: u8) -> String {
    (0..5).map(|i| if i < r { icons::STAR.get() } else { "·" }).collect()
}

/// The rows of the sidebar when it lists `level`: the menu (`Browse`) holds All tracks, the
/// playlists and each category; `Playlists` the top of the playlist tree, a folder what's in it,
/// and a category its values. Each row in the menu counts the rows it lists. `groups` holds the
/// categories' values worked out so far: a category known to have none is left out of the menu
/// (as are the playlists on a drive with none), and one not worked out yet shows no count.
/// `kids` is the library's [`children`], worked out once.
pub fn tree(lib: &Library, level: &NodeId, groups: &FxHashMap<Category, Vec<Group>>, kids: &Children) -> Vec<Node> {
    let node = |id, name: &str, folder, count| Node { id, name: name.to_string(), folder, count };
    match level {
        NodeId::Category(c) => groups
            .get(c)
            .into_iter()
            .flatten()
            .map(|g| node(NodeId::Group(*c, g.key.clone()), &g.label, false, Some(g.tracks.len())))
            .collect(),
        NodeId::Playlists | NodeId::Playlist(_) => {
            let parent = match level {
                NodeId::Playlist(f) => Some(*f),
                _ => None,
            };
            kids.get(&parent)
                .into_iter()
                .flatten()
                .map(|&i| {
                    let p = &lib.playlists[i];
                    let count = if p.is_folder { kids.get(&Some(p.id)).map_or(0, Vec::len) } else { p.track_ids.len() };
                    node(NodeId::Playlist(p.id), &p.name, p.is_folder, Some(count))
                })
                .collect()
        }
        NodeId::Browse | NodeId::All | NodeId::Group(..) => {
            let mut out = vec![node(NodeId::All, "All tracks", false, Some(lib.tracks.len()))];
            let top = kids.get(&None).map_or(0, Vec::len);
            if top > 0 {
                out.push(node(NodeId::Playlists, "Playlists", true, Some(top)));
            }
            for cat in Category::ALL {
                let count = groups.get(&cat).map(Vec::len);
                if count != Some(0) {
                    out.push(node(NodeId::Category(cat), cat.name(), true, count));
                }
            }
            out
        }
    }
}

/// Each folder's playlists and folders (`None`: the top of the tree), in display order (as
/// `Library::children` gives them), found in one pass: asking the library for each folder's
/// scans every playlist each time. One whose folder isn't there, or that's inside itself (a
/// corrupt database), is at the top.
pub fn children(lib: &Library) -> Children {
    let parents = parents(lib);
    let mut kids = Children::default();
    for (i, p) in lib.playlists.iter().enumerate() {
        kids.entry(folder_of(&parents, p.id)).or_default().push(i);
    }
    for v in kids.values_mut() {
        v.sort_by_key(|&i| (lib.playlists[i].sort_order, lib.playlists[i].id));
    }
    kids
}

/// What's in each folder (`None`: the top of the tree), as indexes into the library's playlists.
pub type Children = FxHashMap<Option<u32>, Vec<usize>>;

/// Each playlist's parent, and whether it's a folder, by id (the first of a repeated id, as
/// `Library::playlist` has it).
fn parents(lib: &Library) -> FxHashMap<u32, (Option<u32>, bool)> {
    let mut out = FxHashMap::default();
    for p in &lib.playlists {
        out.entry(p.id).or_insert((p.parent_id, p.is_folder));
    }
    out
}

/// The folder playlist `id` is listed in: its own, unless that isn't there (or isn't a folder),
/// or the folders above it come back round to it.
fn folder_of(parents: &FxHashMap<u32, (Option<u32>, bool)>, id: u32) -> Option<u32> {
    let folder = parents.get(&id)?.0.filter(|f| parents.get(f).is_some_and(|&(_, folder)| folder))?;
    let mut above = Some(folder);
    for _ in 0..parents.len() {
        match above {
            Some(a) if a == id => return None,
            Some(a) => above = parents.get(&a).and_then(|&(p, _)| p),
            None => break,
        }
    }
    Some(folder)
}

/// The list the sidebar shows `id` in: the menu holds All tracks, the playlists and the
/// categories; a playlist is in its folder (or at the top of the tree, see [`children`]), a value
/// in its category.
pub fn level_of(lib: &Library, id: &NodeId) -> NodeId {
    match id {
        NodeId::Playlist(p) => folder_of(&parents(lib), *p).map_or(NodeId::Playlists, NodeId::Playlist),
        NodeId::Group(c, _) => NodeId::Category(*c),
        NodeId::All | NodeId::Browse | NodeId::Playlists | NodeId::Category(_) => NodeId::Browse,
    }
}

/// The list above `level` (esc), none at the menu.
pub fn up(lib: &Library, level: &NodeId) -> Option<NodeId> {
    match level {
        NodeId::Browse | NodeId::All | NodeId::Group(..) => None,
        other => Some(level_of(lib, other)),
    }
}

/// The row of the menu a node is under: All tracks, Playlists, or its category.
pub fn menu_row(id: &NodeId) -> NodeId {
    match id {
        NodeId::Playlist(_) | NodeId::Playlists => NodeId::Playlists,
        NodeId::Group(c, _) | NodeId::Category(c) => NodeId::Category(*c),
        NodeId::All | NodeId::Browse => NodeId::All,
    }
}

/// Where `name` is credited in `text`, as byte ranges: each whole-word match, ignoring case
/// (Browse › Artist shows why a track is in an artist's folder: "Afterglow (Mira Vale Remix)",
/// "Kestrel x Mira Vale"). None for an empty name.
pub fn credits_in(text: &str, name: &str) -> Vec<std::ops::Range<usize>> {
    let name: Vec<char> = name.trim().chars().flat_map(char::to_lowercase).collect();
    if name.is_empty() {
        return Vec::new();
    }
    let word = |c: Option<char>| c.is_some_and(char::is_alphanumeric);
    let mut out = Vec::new();
    let mut after = 0;
    for (i, _) in text.char_indices() {
        if i < after || word(text[..i].chars().next_back()) {
            continue;
        }
        let mut rest = text[i..].char_indices().flat_map(|(j, c)| c.to_lowercase().map(move |l| (j, c, l)));
        let mut end = None;
        for (k, want) in name.iter().enumerate() {
            match rest.next() {
                Some((j, c, l)) if l == *want => {
                    if k + 1 == name.len() {
                        end = Some(i + j + c.len_utf8());
                    }
                }
                _ => break,
            }
        }
        if let Some(end) = end.filter(|&e| !word(text[e..].chars().next())) {
            out.push(i..end);
            after = end;
        }
    }
    out
}

/// Every playlist and folder's path (`Sets/Friday`) by id, as `Library::playlist_path` gives
/// it, worked out with one map rather than a scan of every playlist for each folder above each.
pub fn playlist_paths(lib: &Library) -> FxHashMap<u32, String> {
    // Collected from the back, so the first of a repeated id wins, as in `Library::playlist`.
    let by_id: FxHashMap<u32, &Playlist> = lib.playlists.iter().rev().map(|p| (p.id, p)).collect();
    let mut out = FxHashMap::default();
    for p in &lib.playlists {
        let mut names = Vec::new();
        let mut cur = by_id.get(&p.id).copied();
        while let Some(q) = cur {
            names.push(q.name.as_str());
            cur = q.parent_id.and_then(|id| by_id.get(&id).copied());
            if names.len() > 64 {
                break; // cyclic tree in a corrupt database
            }
        }
        names.reverse();
        out.entry(p.id).or_insert_with(|| names.join("/"));
    }
    out
}

// ---------------------------------------------------------------------------------------------
// Sorting
// ---------------------------------------------------------------------------------------------

/// The columns the track list sorts by, in the order the sort key cycles through them.
pub const SORT_FIELDS: [SortField; 10] = [
    SortField::Title,
    SortField::Artist,
    SortField::Album,
    SortField::Genre,
    SortField::Bpm,
    SortField::Key,
    SortField::Rating,
    SortField::Time,
    SortField::Added,
    SortField::Plays,
];

pub fn sort_label(f: SortField) -> &'static str {
    match f {
        SortField::Title => "Title",
        SortField::Artist => "Artist",
        SortField::Album => "Album",
        SortField::Genre => "Genre",
        SortField::Label => "Label",
        SortField::Key => "Key",
        SortField::Bpm => "BPM",
        SortField::Rating => "Rating",
        SortField::Color => "Colour",
        SortField::Year => "Year",
        SortField::Plays => "Plays",
        SortField::Added => "Added",
        SortField::Time => "Time",
        SortField::Bitrate => "Bitrate",
        SortField::Path => "Path",
        SortField::Field(name) => name.as_str(),
    }
}

/// The sort as `locallibrary::query::parse_sort` reads it (`-bpm`), for sorting a playlist on
/// the drive the same way.
pub fn sort_spec(k: SortKey) -> String {
    let name = match k.field {
        SortField::Title => "title",
        SortField::Artist => "artist",
        SortField::Album => "album",
        SortField::Genre => "genre",
        SortField::Label => "label",
        SortField::Key => "key",
        SortField::Bpm => "bpm",
        SortField::Rating => "rating",
        SortField::Color => "color",
        SortField::Year => "year",
        SortField::Plays => "plays",
        SortField::Added => "added",
        SortField::Time => "time",
        SortField::Bitrate => "bitrate",
        SortField::Path => "path",
        SortField::Field(name) => name.as_str(),
    };
    format!("{}{name}", if k.descending { "-" } else { "" })
}

/// Ratings, dates added and play counts read best highest first.
fn first_descending(f: SortField) -> bool {
    matches!(f, SortField::Rating | SortField::Added | SortField::Plays)
}

/// The next sort in the cycle: each column in turn, then the list's own order.
pub fn cycle(cur: Option<SortKey>) -> Option<SortKey> {
    let next = match cur {
        None => Some(SORT_FIELDS[0]),
        Some(k) => SORT_FIELDS.iter().position(|f| *f == k.field).and_then(|i| SORT_FIELDS.get(i + 1)).copied(),
    };
    next.map(|field| SortKey { field, descending: first_descending(field) })
}

/// Clicking a column header: sort by it, then the other way round, then back to the list's own
/// order.
pub fn click(cur: Option<SortKey>, field: SortField) -> Option<SortKey> {
    match cur {
        Some(k) if k.field == field && k.descending == first_descending(field) => {
            Some(SortKey { field, descending: !k.descending })
        }
        Some(k) if k.field == field => None,
        _ => Some(SortKey { field, descending: first_descending(field) }),
    }
}

/// Every track's rank under `field` (equal tracks share a rank), for sorting lists by integer
/// compares. Orders as `locallibrary::query::sort_tracks` does, so a playlist sorted on the drive
/// comes out as the list showed it.
pub fn ranks(lib: &Library, field: SortField) -> Vec<u32> {
    let t = &lib.tracks;
    let text = |get: fn(&Track) -> &str| t.iter().map(|x| normalize(get(x))).collect::<Vec<_>>();
    let by_text = |keys: Vec<String>| rank_by(t.len(), |a, b| keys[a].cmp(&keys[b]));
    match field {
        SortField::Title => by_text(text(|x| &x.title)),
        SortField::Artist => by_text(text(|x| &x.artist)),
        SortField::Album => by_text(text(|x| &x.album)),
        SortField::Genre => by_text(text(|x| &x.genre)),
        SortField::Label => by_text(text(|x| &x.label)),
        SortField::Path => {
            let keys: Vec<String> = t.iter().map(|x| paths::key(&x.file_path)).collect();
            by_text(keys)
        }
        SortField::Key => {
            let keys: Vec<u8> = t.iter().map(|x| harmony::key_order(&x.key)).collect();
            rank_by(t.len(), |a, b| keys[a].cmp(&keys[b]))
        }
        SortField::Bpm => rank_by(t.len(), |a, b| t[a].bpm.total_cmp(&t[b].bpm)),
        SortField::Rating => rank_by(t.len(), |a, b| t[a].rating.cmp(&t[b].rating)),
        SortField::Color => {
            let id = |i: usize| t[i].color.map_or(u8::MAX, TrackColor::id);
            rank_by(t.len(), |a, b| id(a).cmp(&id(b)))
        }
        SortField::Year => rank_by(t.len(), |a, b| t[a].year.cmp(&t[b].year)),
        SortField::Plays => rank_by(t.len(), |a, b| t[a].play_count.cmp(&t[b].play_count)),
        SortField::Added => rank_by(t.len(), |a, b| t[a].date_added.cmp(&t[b].date_added)),
        SortField::Time => rank_by(t.len(), |a, b| t[a].duration_secs.cmp(&t[b].duration_secs)),
        SortField::Bitrate => rank_by(t.len(), |a, b| t[a].bitrate.cmp(&t[b].bitrate)),
        // By its values, once they're read (see `field_ranks`).
        SortField::Field(_) => vec![0; t.len()],
    }
}

/// Every track's rank under a plugin's field `name`, by its `values` as
/// `locallibrary::query::sort_tracks_with` orders them (tracks without one to show share the
/// last).
pub fn field_ranks(lib: &Library, values: &TrackValues, name: FieldName) -> Vec<u32> {
    let value = |i: usize| values.shown(lib.tracks[i].id, name.as_str());
    rank_by(lib.tracks.len(), |a, b| match (value(a), value(b)) {
        (Some(x), Some(y)) => compare_values(x, y),
        (x, y) => x.is_none().cmp(&y.is_none()),
    })
}

fn rank_by(n: usize, cmp: impl Fn(usize, usize) -> Ordering) -> Vec<u32> {
    let mut order: Vec<usize> = (0..n).collect();
    order.sort_by(|&a, &b| cmp(a, b));
    let mut rank = vec![0u32; n];
    let mut r = 0;
    for k in 0..n {
        if k > 0 && cmp(order[k - 1], order[k]).is_ne() {
            r += 1;
        }
        rank[order[k]] = r;
    }
    rank
}

/// Sort a list of library indexes by rank. Stable both ways: equal tracks keep the list's order.
pub fn sort_list(list: &mut [usize], ranks: &[u32], descending: bool) {
    if descending {
        list.sort_by(|a, b| ranks[*b].cmp(&ranks[*a]));
    } else {
        list.sort_by_key(|i| ranks[*i]);
    }
}

/// A track's text as the filter language's plain words search it (`tracks --filter daft`):
/// artist, title, album, genre, label, key, comment, remixer, mix and file path, normalised.
/// Fields are kept apart so a word can't run from one into the next.
pub fn haystack(t: &Track) -> String {
    let fields =
        [&t.artist, &t.title, &t.album, &t.genre, &t.label, &t.key, &t.comment, &t.remixer, &t.mix_name, &t.file_path];
    normalize(&fields.map(String::as_str).join("\u{1f}"))
}

/// What's typed in the search box, read as the filter language reads it (`tracks --filter`),
/// in two parts: words the track's text must hold (or mustn't, `-word`), matched against the
/// [`haystack`]s made once per library, and the rest (`bpm:120-128 key:8A~`) for
/// `query::Filter`. A filter of words alone would have it put every track's text together again
/// on each search.
#[derive(Debug, Default, PartialEq)]
pub struct Search {
    /// Each must be in the text; `a|b` takes either.
    pub words: Vec<Vec<String>>,
    /// None of each may be.
    pub not: Vec<Vec<String>>,
    /// The terms with a field, as typed.
    pub rest: String,
}

impl Search {
    pub fn parse(query: &str) -> Search {
        let mut out = Search::default();
        let mut rest = Vec::new();
        // Split on whitespace outside quotes, as the filter language does; each token is kept
        // as typed (quotes and all) and without its quotes.
        let mut tokens: Vec<(&str, String)> = Vec::new();
        let (mut start, mut cur, mut quoted) = (None, String::new(), false);
        for (i, c) in query.char_indices() {
            if c.is_whitespace() && !quoted {
                if let Some(s) = start.take() {
                    tokens.push((&query[s..i], std::mem::take(&mut cur)));
                }
                continue;
            }
            start.get_or_insert(i);
            match c {
                '"' => quoted = !quoted,
                c => cur.push(c),
            }
        }
        if let Some(s) = start {
            tokens.push((&query[s..], cur));
        }
        // A token that's only quotes is nothing, as in the filter language.
        for (typed, token) in tokens.into_iter().filter(|(_, t)| !t.is_empty()) {
            let alts = |t: &str| t.split('|').map(normalize).filter(|w| !w.is_empty()).collect::<Vec<_>>();
            // `-word` leaves out, but `-5` is a word; anything with a colon is for the filter.
            let negated =
                token.strip_prefix('-').filter(|r| !r.is_empty() && !r.starts_with(|c: char| c.is_ascii_digit()));
            // So is a word with nothing to look for (`|`, as `a|b` is being typed): kept, it would
            // match no track, and negated, leave none out.
            match negated {
                _ if token.contains(':') => rest.push(typed),
                Some(word) => out.not.extend(Some(alts(word)).filter(|a| !a.is_empty())),
                None => out.words.extend(Some(alts(&token)).filter(|a| !a.is_empty())),
            }
        }
        out.rest = rest.join(" ");
        out
    }

    /// Whether a track's [`haystack`] has the words.
    pub fn matches(&self, hay: &str) -> bool {
        self.words.iter().all(|alts| alts.iter().any(|w| hay.contains(w.as_str())))
            && !self.not.iter().any(|alts| alts.iter().any(|w| hay.contains(w.as_str())))
    }

    pub fn has_words(&self) -> bool {
        !(self.words.is_empty() && self.not.is_empty())
    }
}

#[cfg(test)]
mod tests;
