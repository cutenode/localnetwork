//! A drive's export as the player holds it, and what's read for a track on it.

use rustc_hash::FxHashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use indexmap::IndexMap;
use locallibrary::anlz::{self, Cue, TrackAnalysis};
use locallibrary::api;
use locallibrary::fields::overlay::Filled;
use locallibrary::fields::{FieldValue, OverlayStore, Role, TrackValues, roles};
use locallibrary::query::SortField;
use locallibrary::sets::Set;
use locallibrary::settings::{self, DriveSettings, SettingValue, SettingsFile, SettingsLocation};
use locallibrary::{Device, Library, Track, Vault, artwork, paths};
use loclib_waveform::{Art, band_gain};

use crate::tui::browse::{self, Category, Group, Node, NodeId, Problems, SavedNode};
use crate::tui::deck::BandMode;
use crate::tui::keys::{Camelot, Relation};

use super::{DriveWaves, collection_root};

/// Numbers each library load, so results worked out in the background for one (a file check,
/// a track's matches) aren't applied to another.
static GENERATION: AtomicU64 = AtomicU64::new(1);

/// The drive's My Tags (by lowercase file key, as `Category/Tag`), for `tag:` filters: read in
/// the background the first time a filter asks for them.
#[derive(Default)]
pub enum MyTags {
    #[default]
    Unread,
    Reading,
    Read(Arc<locallibrary::tags::TagsByTrack>),
    Failed(String),
}

/// What the analyzers installed worked out for the drive's tracks (see
/// [`locallibrary::fields::TrackValues`]), for their columns, filters and sorts: read in the
/// background the first time one asks.
#[derive(Default)]
pub enum Fields {
    #[default]
    Unread,
    Reading,
    Read(Arc<TrackValues>),
    Failed(String),
}

/// The fields the export's key and BPM are read from when a track has none: the analyzer's
/// chosen for each role (`sound.key`), as its values in [`TrackValues`] name them.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AnalyzedRoles {
    pub key: Option<String>,
    pub bpm: Option<String>,
}

impl AnalyzedRoles {
    /// As the settings in `vault` choose them.
    pub fn chosen(vault: Option<&Vault>) -> AnalyzedRoles {
        let named = |role| roles::chosen(vault, role).map(|f| format!("{}.{}", f.analyzer.plugin, f.field));
        AnalyzedRoles { key: named(Role::Key), bpm: named(Role::Bpm) }
    }

    /// Whether an analyzer of the plugins loaded works out a key or a BPM (so the export reads
    /// its values). Plugins not loaded yet aren't loaded for it: the player asks again once they
    /// have (`App::plugins_loaded`).
    pub fn any_installed() -> bool {
        [Role::Key, Role::Bpm].into_iter().any(|r| roles::chosen(None, r).is_some())
    }

    /// `t`'s key and BPM as its analyzer worked them out, in `values`, where `t` has none.
    pub fn of(&self, values: Option<&TrackValues>, t: &Track) -> (Option<Camelot>, Option<f64>) {
        let Some(v) = values else { return (None, None) };
        let get = |name: &Option<String>| v.get(t.id, name.as_deref()?);
        let key = (Camelot::parse(&t.key).is_none())
            .then(|| match get(&self.key)? {
                FieldValue::String(s) => Camelot::parse(s),
                _ => None,
            })
            .flatten();
        let bpm = (t.bpm <= 0.0)
            .then(|| match get(&self.bpm)? {
                FieldValue::Number(n) => Some(*n),
                FieldValue::Integer(n) => Some(*n as f64),
                _ => None,
            })
            .flatten()
            .filter(|b| *b > 0.0);
        (key, bpm)
    }
}

/// A drive's export, loaded for browsing.
pub struct Loaded {
    pub device: Device,
    pub library: Arc<Library>,
    pub generation: u64,
    pub(super) by_id: FxHashMap<u32, usize>,
    by_path: FxHashMap<String, usize>,
    /// Every playlist's path, by id.
    paths: FxHashMap<u32, String>,
    /// What's in each folder, for the sidebar.
    kids: browse::Children,
    pub(super) haystack: Vec<String>,
    /// What the sidebar lists: the menu, the playlists, a folder or a category (see
    /// [`browse::tree`]).
    pub level: NodeId,
    pub tree: Vec<Node>,
    /// The list in the track pane: all tracks, a playlist, or one value of a category.
    pub node: NodeId,
    /// Each category's values, worked out when Browse is first opened.
    pub(super) groups: FxHashMap<Category, Vec<Group>>,
    /// Each track's place under a sort field, worked out when first sorted by it.
    pub(in crate::tui) ranks: Vec<(SortField, Vec<u32>)>,
    pub problems: Problems,
    pub my_tags: MyTags,
    pub fields: Fields,
    /// How Browse › Artist splits collaborations: the vault's choices, read when the drive is.
    pub(in crate::tui) collabs: browse::Collabs,
    /// The vault's sets, for Browse › Sets: `None` until first read (see `App::read_sets`).
    pub(super) sets: Option<Vec<Set>>,
    /// The drive went away: what's shown may be out of date, and can't be played or edited.
    pub stale: bool,
    /// rekordbox's collection, read from this `master.db`: its files are full paths from `/` (see
    /// `masterdb::Collection::library_from_root`). Only `locallibrary::collection_write` writes it.
    pub collection: Option<PathBuf>,
    /// The collection's cues by track id, from `master.db`: rekordbox keeps them there, not in the
    /// analysis files in its `share` folder (it writes them into a drive's only on export).
    pub collection_cues: Option<Arc<IndexMap<u32, Vec<Cue>>>>,
    /// Each collection track's `djmdContent.ID` by its id here, for a write to name it.
    pub(in crate::tui) collection_ids: FxHashMap<u32, String>,
}

impl Loaded {
    /// Index a library for browsing. Runs off the UI thread: it normalises every track's text.
    pub fn prepare(device: Device, library: Library) -> Loaded {
        let by_id = library.tracks.iter().enumerate().map(|(i, t)| (t.id, i)).collect();
        let by_path = library.tracks.iter().enumerate().map(|(i, t)| (t.file_path.clone(), i)).collect();
        let haystack = library.tracks.iter().map(browse::haystack).collect();
        let paths = browse::playlist_paths(&library);
        let kids = browse::children(&library);
        let (copy_of, copies) = browse::duplicates(&library);
        let mut l = Loaded {
            device,
            library: Arc::new(library),
            generation: GENERATION.fetch_add(1, Ordering::Relaxed),
            by_id,
            by_path,
            paths,
            kids,
            haystack,
            level: NodeId::Browse,
            tree: Vec::new(),
            node: NodeId::All,
            groups: FxHashMap::default(),
            ranks: Vec::new(),
            problems: Problems { missing: None, copy_of, copies },
            my_tags: MyTags::Unread,
            fields: Fields::Unread,
            sets: None,
            collabs: browse::Collabs::default(),
            stale: false,
            collection: None,
            collection_cues: None,
            collection_ids: FxHashMap::default(),
        };
        l.rebuild_tree();
        l
    }

    pub fn rebuild_tree(&mut self) {
        if let NodeId::Category(c) = self.level {
            self.ensure_groups(c);
        }
        self.tree = browse::tree(&self.library, &self.level, &self.groups, &self.kids);
    }

    pub(super) fn ensure_groups(&mut self, c: Category) {
        if !self.groups.contains_key(&c) {
            let tags = match &self.my_tags {
                MyTags::Read(t) => Some(t.clone()),
                _ => None,
            };
            let sets = self.sets.as_deref().unwrap_or_default();
            let g = browse::groups(&self.library, c, &self.by_id, &self.problems, tags.as_deref(), sets, &self.collabs);
            self.groups.insert(c, g);
        }
    }

    pub fn group(&mut self, c: Category, key: &str) -> Option<&Group> {
        self.ensure_groups(c);
        self.grouped(c, key)
    }

    /// A value of a category as last grouped (none before it is).
    pub fn grouped(&self, c: Category, key: &str) -> Option<&Group> {
        self.groups.get(&c)?.iter().find(|g| g.key == key)
    }

    /// How many entries of the list shown aren't on the drive (a set's, played from another).
    pub fn left_out(&self) -> usize {
        match &self.node {
            NodeId::Group(c, key) => self.grouped(*c, key).map_or(0, |g| g.left_out),
            _ => 0,
        }
    }

    /// The list shown is a set, and the vault's sets haven't been read yet.
    pub fn reading_set(&self) -> bool {
        self.sets.is_none() && matches!(self.node, NodeId::Group(Category::Sets, _))
    }

    /// List what's in a folder, the playlists or a category in the sidebar.
    pub fn open(&mut self, id: &NodeId) {
        self.level = id.clone();
        self.rebuild_tree();
    }

    /// List what the one shown is in (esc), returning the one that was shown, to select: none
    /// at the menu.
    pub fn up(&mut self) -> Option<NodeId> {
        let above = browse::up(&self.library, &self.level)?;
        let was = std::mem::replace(&mut self.level, above);
        self.rebuild_tree();
        Some(was)
    }

    pub fn rank(&mut self, field: SortField) -> &[u32] {
        let i = match self.ranks.iter().position(|(f, _)| *f == field) {
            Some(i) => i,
            None => {
                let ranks = match (field, &self.fields) {
                    (SortField::Field(name), Fields::Read(v)) => browse::field_ranks(&self.library, v, name),
                    _ => browse::ranks(&self.library, field),
                };
                self.ranks.push((field, ranks));
                self.ranks.len() - 1
            }
        };
        &self.ranks[i].1
    }

    /// What the analyzers worked out, once read.
    pub fn values(&self) -> Option<&Arc<TrackValues>> {
        match &self.fields {
            Fields::Read(v) => Some(v),
            _ => None,
        }
    }

    /// The tracks of the list shown (library indexes, in the list's order).
    pub fn base(&mut self) -> Vec<usize> {
        match self.node.clone() {
            NodeId::Playlist(id) => match self.library.playlist(id) {
                Some(p) => p.track_ids.iter().filter_map(|id| self.by_id.get(id).copied()).collect(),
                None => Vec::new(),
            },
            NodeId::Group(c, key) => self.group(c, &key).map(|g| g.tracks.clone()).unwrap_or_default(),
            _ => (0..self.library.tracks.len()).collect(),
        }
    }

    pub fn root(&self) -> &Path {
        self.device.root()
    }

    /// Whether this is rekordbox's collection rather than a drive's export.
    pub fn is_collection(&self) -> bool {
        self.collection.is_some()
    }

    pub fn index_of(&self, file_path: &str) -> Option<usize> {
        self.by_path.get(file_path).copied()
    }

    /// How a node is named in titles: `Sets › Friday`, `Key › 8A Am`.
    pub fn node_title(&self, id: &NodeId) -> String {
        match id {
            NodeId::All => "All tracks".into(),
            NodeId::Playlist(id) => self.playlist_path(*id).replace('/', " › "),
            NodeId::Browse => "Browse".into(),
            NodeId::Playlists => "Playlists".into(),
            NodeId::Category(c) => c.name().into(),
            NodeId::Group(c, key) => {
                let label = self.grouped(*c, key).map(|g| g.label.trim());
                format!("{} › {}", c.name(), label.unwrap_or(key))
            }
        }
    }

    /// Where the sidebar is, from its menu: `Browse`, `Browse › Artist`, `Browse › Playlists ›
    /// Sets`.
    pub fn sidebar_title(&self) -> String {
        match &self.level {
            NodeId::Playlist(id) => format!("Browse › Playlists › {}", self.node_title(&NodeId::Playlist(*id))),
            NodeId::Browse | NodeId::All | NodeId::Group(..) => "Browse".into(),
            other => format!("Browse › {}", self.node_title(other)),
        }
    }

    pub fn playlist_name(&self) -> String {
        self.node_title(&self.node)
    }

    /// A playlist's path (`Sets/Friday`).
    pub fn playlist_path(&self, id: u32) -> String {
        self.paths.get(&id).cloned().unwrap_or_default()
    }

    /// Every playlist and folder's path, and whether it's a folder, as the tree lists them: each
    /// folder followed by what's in it. `browse::children` leaves no folder inside itself.
    pub fn playlist_tree(&self) -> Vec<(String, bool)> {
        let mut out = Vec::new();
        let mut next: Vec<usize> = self.kids.get(&None).into_iter().flatten().rev().copied().collect();
        while let Some(i) = next.pop() {
            let p = &self.library.playlists[i];
            out.push((self.playlist_path(p.id), p.is_folder));
            next.extend(self.kids.get(&Some(p.id)).into_iter().flatten().rev());
        }
        out
    }

    pub fn save_node(&self, id: &NodeId) -> SavedNode {
        match id {
            NodeId::All => SavedNode::All,
            NodeId::Browse => SavedNode::Browse,
            NodeId::Playlists => SavedNode::Playlists,
            NodeId::Playlist(id) => SavedNode::Playlist { path: self.playlist_path(*id) },
            NodeId::Category(c) => SavedNode::Category { category: *c },
            NodeId::Group(c, key) => SavedNode::Group { category: *c, key: key.clone() },
        }
    }

    /// A remembered node in this library, if it's still there.
    pub fn find_node(&self, s: &SavedNode) -> Option<NodeId> {
        Some(match s {
            SavedNode::All => NodeId::All,
            SavedNode::Browse => NodeId::Browse,
            SavedNode::Playlists => NodeId::Playlists,
            SavedNode::Category { category } => NodeId::Category(*category),
            SavedNode::Group { category, key } => NodeId::Group(*category, key.clone()),
            SavedNode::Playlist { path } => {
                NodeId::Playlist(self.library.playlists.iter().find(|p| self.paths.get(&p.id) == Some(path))?.id)
            }
        })
    }

    /// List the node's own list in the sidebar, so it shows there.
    pub fn reveal(&mut self, id: &NodeId) {
        self.level = browse::level_of(&self.library, id);
        self.rebuild_tree();
    }

    pub fn tree_position(&self, id: &NodeId) -> Option<usize> {
        self.tree.iter().position(|n| &n.id == id)
    }

    /// The files check came back: Problems counts the missing files too. The caller lists the
    /// sidebar again (`App::retree`), keeping its cursor.
    pub(super) fn set_missing(&mut self, missing: Vec<bool>) {
        self.problems.missing = Some(missing);
        self.groups.remove(&Category::Problems);
        self.ensure_groups(Category::Problems);
    }
}

/// Tracks that mix into one track (from `harmony::suggestions`), as indexes into the library they
/// were found in, which they keep. Each way of mixing in takes its turn, closest tempo first:
/// same-key tracks come first in the suggestions, and in a big library they would fill the few
/// rows the panel has, every one in the playing track's key (LOC-13).
pub struct Matches {
    pub library: Arc<Library>,
    pub root: PathBuf,
    pub items: Vec<Mix>,
}

pub struct Mix {
    pub index: usize,
    pub key: Camelot,
    pub relation: Relation,
    pub tempo_gap: f64,
}

impl Matches {
    pub(in crate::tui) fn find(library: Arc<Library>, root: PathBuf, track: &Track, limit: usize) -> Matches {
        let mut turns = [0usize; 4];
        let mut ranked: Vec<_> = api::matches_in(&library, track, usize::MAX)
            .into_iter()
            .map(|s| {
                let turn = &mut turns[s.relation as usize];
                *turn += 1;
                (*turn, s)
            })
            .collect();
        ranked.sort_by_key(|(turn, s)| (*turn, s.relation));
        let items = (ranked.into_iter().take(limit))
            .filter_map(|(_, s)| {
                let index = library.tracks.iter().position(|t| t.id == s.track.id)?;
                Some(Mix { index, key: s.key, relation: s.relation, tempo_gap: s.tempo_gap })
            })
            .collect();
        Matches { library, root, items }
    }

    pub fn track(&self, m: &Mix) -> &Track {
        &self.library.tracks[m.index]
    }
}

/// Playlists holding a track (any entry for its file), by path (`Sets › Friday`), sorted. Joined
/// from the names, since a name can hold the `/` of a path.
pub(super) fn playlists_of(lib: &Library, track: &Track) -> Vec<String> {
    let ids: Vec<u32> = lib.tracks.iter().filter(|t| t.file_path == track.file_path).map(|t| t.id).collect();
    let mut v: Vec<String> = lib
        .playlists
        .iter()
        .filter(|p| !p.is_folder && p.track_ids.iter().any(|id| ids.contains(id)))
        .map(|p| lib.playlist_names(p.id).join(" › "))
        .collect();
    v.sort();
    v
}

/// The selected track's matches and playlists, found in the background.
pub struct Details {
    pub generation: u64,
    pub index: usize,
    pub matches: Matches,
    pub playlists: Vec<String>,
}

/// What starting a track reads in the background: its analysis files and artwork from the
/// drive (what they lack from what plugins' analyzers kept in the vault, if they have it, each part
/// from the analyzer chosen for it first), and its matches and playlists from the library.
#[derive(Default)]
pub struct TrackInfo {
    pub(in crate::tui) analysis: TrackAnalysis,
    pub(in crate::tui) waves: DriveWaves,
    /// What of the grid and waveforms in `analysis` an analyzer put in.
    pub(in crate::tui) filled: Filled,
    /// The key an analyzer worked out, for a track with none.
    pub(in crate::tui) key: Option<Camelot>,
    pub(in crate::tui) art: Option<Art>,
    /// The cover a collection track's file embeds, when `art` is it and the collection lists
    /// none: the player saves it there (see `App::save_cover`).
    pub(in crate::tui) cover: Option<Vec<u8>>,
    pub(in crate::tui) matches: Option<Matches>,
    pub(in crate::tui) playlists: Vec<String>,
}

/// `cues`: the track's from rekordbox's collection (`master.db`), in place of the analysis files'.
pub(super) fn track_info(
    root: &Path,
    track: &Track,
    library: Option<Arc<Library>>,
    cues: Option<Vec<Cue>>,
    vault_root: &Path,
) -> TrackInfo {
    let device = Device::open(root).ok();
    let mut analysis = device.as_ref().map(|d| api::analysis_of(d, track)).unwrap_or_default();
    if let Some(cues) = cues {
        analysis.cues = cues;
    }
    let analyzers = crate::plugins::host().map(|p| p.analyzers()).unwrap_or_default();
    let audio = device.as_ref().and_then(|d| d.checked_path(&paths::key(&track.file_path)).ok());
    let vault = Vault::open(vault_root).ok().filter(|_| !analyzers.is_empty());
    // What the drive lacks (a grid, a waveform), an analyzer's, drawn as the drive's would be.
    let mut analyzed_cover = None;
    let mut filled = audio.as_ref().zip(vault.as_ref()).map_or_else(Filled::default, |(audio, vault)| {
        let chosen = roles::parts_chosen(Some(vault));
        let mut shown = OverlayStore::in_vault(vault).first(audio, &analyzers, &chosen, true);
        analyzed_cover = shown.overlay.cover.take();
        shown.fill(&mut analysis)
    });
    let key = (Camelot::parse(&track.key).is_none())
        .then(|| {
            let (vault, device) = (vault.as_ref()?, device.as_ref()?);
            locallibrary::sound::heard_key(&roles::by_role(vault, &[Role::Key], device, &[track]).remove(&track.id)?)
        })
        .flatten();
    let saved = (device.as_ref().and_then(|d| artwork::file_on_drive(d, track)))
        .and_then(|f| std::fs::read(f).ok())
        .and_then(|b| Art::decode(&b));
    // A track rekordbox's collection hasn't saved a cover for yet (added, not yet analysed): its
    // file's own, as rekordbox shows it, else the one an analyzer worked out, as analysing it in
    // rekordbox would give it one, marked as an analyzer's: the collection hasn't got it. Not on a
    // drive: players read only its artwork files, so a track there without one shows none (`art
    // missing` lists it). A file's own cover the collection lists none for is handed back to be
    // saved there; an analyzer's isn't.
    let in_collection = root == collection_root();
    let embedded = audio.as_ref().filter(|_| saved.is_none() && in_collection);
    let embedded = embedded.and_then(|a| artwork::read_embedded(a).ok().flatten());
    let own = saved.or_else(|| Art::decode(embedded.as_deref()?));
    let cover = embedded.filter(|_| own.is_some() && track.artwork_path.is_none());
    let analyzed = own.is_none().then(|| Art::decode(&analyzed_cover.filter(|_| in_collection)?)).flatten();
    filled.cover = analyzed.is_some();
    let art = own.or(analyzed);
    let playlists = library.as_deref().map(|lib| playlists_of(lib, track)).unwrap_or_default();
    let matches = library.map(|lib| Matches::find(lib, root.to_path_buf(), track, 40));
    let kinds = device.as_ref().map(|d| anlz::load_waves(d, track)).unwrap_or_default();
    let gains = (
        kinds.band_preview.as_ref().map_or(1.0, band_gain),
        kinds.band_detail.as_ref().map_or(1.0, |(bands, _)| band_gain(bands)),
    );
    let waves = DriveWaves { kinds, bands: drive_bands(root), gains };
    TrackInfo { analysis, waves, filled, key, art, cover, matches, playlists }
}

/// How the drive's My Settings colour waveforms. Only `DEVSETTING.DAT` says, and rekordbox writes
/// it on export, so a drive without one has no opinion.
pub(in crate::tui) fn drive_bands(root: &Path) -> Option<BandMode> {
    let file = SettingsFile::DevSetting;
    let blob = settings::read_blob(file, &DriveSettings(root).settings_path(file)).ok()?;
    match blob.get(settings::find("waveform_color")?) {
        SettingValue::Known(name) => BandMode::parse(&name),
        SettingValue::Unknown(_) => None,
    }
}

/// Sort ranks and Browse's groups, worked out in the background once a library is shown, so
/// the first sort by a column and opening Browse don't hold up the screen.
pub struct Index {
    pub(super) ranks: Vec<(SortField, Vec<u32>)>,
    pub(super) groups: FxHashMap<Category, Vec<Group>>,
    /// The collaboration choices the groups were made with: Artist's are only kept for these.
    pub(super) collabs: browse::Collabs,
}
