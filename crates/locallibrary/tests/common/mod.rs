//! Helpers that turn the fixture databases into realistic drives on disk.
#![allow(dead_code)]

#[path = "../support/files.rs"]
mod files;
pub mod media;

pub use files::{Template, copy_dir};
pub use loclib_testkit::sqlcipher;

use indexmap::IndexMap;
use std::collections::BTreeSet;

use rustc_hash::FxHashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use locallibrary::api::{self, Direction, SyncManyRequest, SyncRequest};
use locallibrary::device::Device;
use locallibrary::edit::{Edit, EditOptions, EditPlan};
use locallibrary::fields::roles::{RoleField, RoleOrPart};
use locallibrary::fields::{Analyzer, FieldStore, FieldValue, Fields, Role};
use locallibrary::onelibrary::OneLibrary;
use locallibrary::progress::{CancelToken, Ctx, Event, Progress};
use locallibrary::vault::Vault;
use locallibrary::{Library, edit, paths, pdb, sound, undo_copy};
use loclib_rekordbox_db::onelibrary::{ContentRecord, cipher};
use rekordbox_pdb::{NewTrack, PdbEditor};

/// The analyzer the tests' role values are kept for: one answering every role doctor reads, each
/// in a field named after it (`bpm`), as the sound plugin's analyzer does. Offered to this
/// thread's readers.
pub fn offer_roles() -> Analyzer {
    let analyzer = Analyzer { plugin: "heard".into(), analyzer: "it".into(), version: "1".into() };
    let field = |r: &Role| vec![RoleField { analyzer: analyzer.clone(), field: r.name().into() }];
    locallibrary::testing::roles_on_this_thread(Some(
        sound::ROLES.iter().map(|r| (RoleOrPart::Role(*r), field(r))).collect(),
    ));
    analyzer
}

/// Keep `values` for the track at `device_path` on `root` in `vault`, by role, as an earlier
/// `locallibrary analyze` would have, offering the roles to this thread's readers.
pub fn heard(vault: &Vault, root: &Path, device_path: &str, values: &[(Role, FieldValue)]) {
    let fields: Fields = values.iter().map(|(r, v)| (r.name().to_string(), v.clone())).collect();
    let audio = paths::to_fs(root, &paths::key(device_path));
    FieldStore::in_vault(vault).put(&audio, &offer_roles(), &fields).unwrap();
}

pub fn fixtures() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures")
}

/// An empty folder `name` in `dir`: a blank drive.
pub fn blank(dir: &Path, name: &str) -> PathBuf {
    let root = dir.join(name);
    fs::create_dir(&root).unwrap();
    root
}

/// Flip a byte in the middle of a file, keeping its size and modification time, as failing flash
/// damages a file.
pub fn rot(path: &Path) {
    let mtime = filetime::FileTime::from_last_modification_time(&fs::metadata(path).unwrap());
    let mut bytes = fs::read(path).unwrap();
    let mid = bytes.len() / 2;
    bytes[mid] ^= 0xFF;
    fs::remove_file(path).unwrap();
    fs::write(path, bytes).unwrap();
    filetime::set_file_mtime(path, mtime).unwrap();
}

/// The warnings an operation gives, collected through [`Warnings::ctx`].
#[derive(Default)]
pub struct Warnings(Mutex<Vec<String>>);

impl Progress for Warnings {
    fn on_event(&self, e: &Event) {
        if let Event::Warning { message } = e {
            self.0.lock().unwrap().push(message.clone());
        }
    }
}

impl Warnings {
    pub fn ctx(&self) -> Ctx<'_> {
        Ctx::new(self, CancelToken::new())
    }

    /// The warnings given so far.
    pub fn said(&self) -> Vec<String> {
        self.0.lock().unwrap().clone()
    }
}

/// A folder as the service layer's requests name a drive.
pub fn path(p: &Path) -> String {
    p.display().to_string()
}

/// Drive lookups on this thread find only the drives in `dir`'s `volumes` folder (made here, and
/// returned) and consult only the vault at `vault`, whatever is mounted on this computer.
pub fn isolate(dir: &Path, vault: Option<&Path>) -> PathBuf {
    let volumes = dir.join("volumes");
    fs::create_dir_all(&volumes).unwrap();
    locallibrary::testing::volumes_on_this_thread(Some(vec![volumes.clone()]));
    locallibrary::testing::vault_root_on_this_thread(vault.map(Path::to_path_buf));
    volumes
}

/// The library of the drive at `root`, as it reads.
pub fn library(root: &Path) -> Library {
    Device::open(root).unwrap().library().unwrap()
}

/// Give the drive at `root` the name `name` through the service layer, registering it in `vault`
/// when there is one.
pub fn adopt(vault: Option<&Vault>, root: &Path, name: &str) {
    api::adopt_drive(vault, &api::AdoptDrive { drive: path(root), name: Some(name.into()) }).unwrap();
}

/// A sync of two drives, in whichever direction they call for.
pub fn sync_pair(left: &Path, right: &Path) -> SyncRequest {
    SyncRequest {
        left: path(left),
        right: path(right),
        direction: Direction::Auto,
        allow_low_confidence: false,
        verify: false,
        keep_extra: false,
        delete_first: false,
        overwrite_archive: false,
        keep_player_changes: false,
    }
}

/// A sync of several drives at once.
pub fn sync_many(drives: &[&Path]) -> SyncManyRequest {
    SyncManyRequest {
        drives: drives.iter().map(|d| path(d)).collect(),
        allow_low_confidence: false,
        verify: false,
        keep_extra: false,
        delete_first: false,
        overwrite_archive: false,
    }
}

/// Deterministic stand-in for an audio file.
pub fn placeholder_audio(key: &str) -> Vec<u8> {
    format!("ID3 placeholder audio for {key}\n").repeat(16).into_bytes()
}

/// A minimal ANLZ file (PMAI + PPTH) for `device_path`.
pub fn synthetic_anlz(device_path: &str) -> Vec<u8> {
    let mut path_bytes: Vec<u8> = device_path.encode_utf16().flat_map(u16::to_be_bytes).collect();
    path_bytes.extend_from_slice(&[0, 0]);
    let mut f = Vec::new();
    f.extend_from_slice(b"PMAI");
    f.extend_from_slice(&0x1cu32.to_be_bytes());
    f.extend_from_slice(&((0x1c + 16 + path_bytes.len()) as u32).to_be_bytes());
    f.extend_from_slice(&[0u8; 0x1c - 12]);
    f.extend_from_slice(b"PPTH");
    f.extend_from_slice(&16u32.to_be_bytes());
    f.extend_from_slice(&((16 + path_bytes.len()) as u32).to_be_bytes());
    f.extend_from_slice(&(path_bytes.len() as u32).to_be_bytes());
    f.extend_from_slice(&path_bytes);
    f
}

fn write(path: &Path, bytes: &[u8]) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, bytes).unwrap();
}

/// Create audio (and missing analysis files) for every track in the drive's export.pdb.
pub fn populate(root: &Path) {
    populate_library(root, &pdb::read_library(&root.join(paths::EXPORT_PDB)).unwrap());
}

/// Add a track to export.pdb with its audio (`audio` bytes) and analysis files. Returns its id.
pub fn add_track(root: &Path, track: NewTrack, audio: &[u8]) -> u32 {
    let pdb = root.join(paths::EXPORT_PDB);
    let mut ed = PdbEditor::from_file(&pdb).unwrap();
    let id = ed.add_track(&NewTrack { file_size: audio.len() as u32, ..track.clone() }).unwrap();
    ed.save(&pdb).unwrap();
    let at = |key: &str| paths::to_fs(root, &paths::key(key));
    write(&at(&track.file_path), audio);
    if !track.analyze_path.is_empty() {
        write(&at(&track.analyze_path), &synthetic_anlz(&track.file_path));
        write(&at(&track.analyze_path.replace(".DAT", ".EXT")), &synthetic_anlz(&track.file_path));
    }
    id
}

/// Create audio (and missing analysis files) for every track of `lib` below `root`.
pub fn populate_library(root: &Path, lib: &Library) {
    for t in &lib.tracks {
        let key = paths::key(&t.file_path);
        let audio = paths::to_fs(root, &key);
        if !audio.exists() {
            write(&audio, &placeholder_audio(&key));
        }
        if !t.analyze_path.is_empty() {
            let dat = paths::to_fs(root, &paths::key(&t.analyze_path));
            if !dat.exists() {
                write(&dat, &synthetic_anlz(&t.file_path));
                write(&dat.with_extension("EXT"), &synthetic_anlz(&t.file_path));
            }
        }
    }
}

/// Every file below `root` from two minutes ago, as a drive's files are older than its pull: well
/// clear of FAT's 2 s racy window, so the hash cache and the snapshots vouch for them.
pub fn age(root: &Path) {
    let old = filetime::FileTime::from_unix_time(filetime::FileTime::now().unix_seconds() - 120, 0);
    for e in walkdir::WalkDir::new(root).into_iter().map(Result::unwrap).filter(|e| e.file_type().is_file()) {
        filetime::set_file_mtime(e.path(), old).unwrap();
    }
}

/// rekordcrate's two-track "demo tracks" export (real ANLZ files, settings, exportExt.pdb).
pub fn demo_drive(dir: &Path, name: &str) -> PathBuf {
    let root = dir.join(name);
    copy_dir(&fixtures().join("rekordcrate/demo_tracks"), &root);
    populate(&root);
    root
}

/// rekordbox-pdb's twelve-track export with a playlist (database only; analysis synthesised).
pub fn bigger_drive(dir: &Path, name: &str) -> PathBuf {
    let root = dir.join(name);
    let pdb = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../vendor/rekordbox-pdb/tests/data/bigger-export.pdb");
    write(&root.join(paths::EXPORT_PDB), &fs::read(pdb).unwrap());
    populate(&root);
    root
}

/// A real 3,886-track export database (no audio unless `populate` is called).
pub fn large_drive(dir: &Path, name: &str, with_files: bool) -> PathBuf {
    let root = dir.join(name);
    write(&root.join(paths::EXPORT_PDB), &fs::read(fixtures().join("rekordcrate/large/export.pdb")).unwrap());
    if with_files {
        populate(&root);
    }
    root
}

/// Simulate rekordbox exporting one more track to the drive.
pub fn export_new_track(root: &Path, artist: &str, title: &str) -> u32 {
    let device_path = format!("/Contents/{artist}/UnknownAlbum/{title}.mp3");
    let key = paths::key(&device_path);
    let pdb_path = root.join(paths::EXPORT_PDB);
    let mut ed = PdbEditor::from_file(&pdb_path).unwrap();
    // Where rekordbox puts a track's analysis: the folder for its file.
    let analyze = format!("/{}/ANLZ0000.DAT", locallibrary::anlz::AnalysisFolder::of(&device_path));
    let id = ed
        .add_track(&NewTrack {
            artist: Some(artist.into()),
            tempo: 12400,
            duration: 240,
            analyze_path: analyze.clone(),
            date_added: "2026-09-30".into(),
            file_size: 1234,
            ..NewTrack::new(title, device_path.clone())
        })
        .unwrap();
    ed.save(&pdb_path).unwrap();
    write(&paths::to_fs(root, &key), &placeholder_audio(&key));
    write(&paths::to_fs(root, &paths::key(&analyze)), &synthetic_anlz(&device_path));
    id
}

/// Sorted (key, bytes) of every library file below `root` (PIONEER + Contents, minus settings
/// and locallibrary's own files) for byte-level drive comparisons.
pub fn library_files(root: &Path) -> Vec<(String, Vec<u8>)> {
    let mut out = Vec::new();
    for top in ["PIONEER", "Contents"] {
        let dir = root.join(top);
        if !dir.exists() {
            continue;
        }
        for e in walkdir::WalkDir::new(&dir) {
            let e = e.unwrap();
            if !e.file_type().is_file() {
                continue;
            }
            let key = paths::key(&e.path().strip_prefix(root).unwrap().to_string_lossy());
            if paths::classify(&key).is_some_and(|c| c.is_library()) {
                out.push((key, fs::read(e.path()).unwrap()));
            }
        }
    }
    out.sort();
    out
}

/// Every file on the drive outside locallibrary's own directory.
pub type Files = IndexMap<String, Vec<u8>>;

pub fn drive_files(root: &Path) -> Files {
    let mut out = IndexMap::new();
    for e in walkdir::WalkDir::new(root).into_iter().filter_entry(|e| e.file_name() != paths::STATE_DIR) {
        let e = e.unwrap();
        if e.file_type().is_file() {
            let key = paths::key(&e.path().strip_prefix(root).unwrap().to_string_lossy());
            out.insert(key, fs::read(e.path()).unwrap());
        }
    }
    out.sort_unstable_keys();
    out
}

pub fn changed_files(a: &Files, b: &Files) -> Vec<String> {
    let keys: BTreeSet<&String> = a.keys().chain(b.keys()).collect();
    keys.into_iter().filter(|k| a.get(*k) != b.get(*k)).cloned().collect()
}

/// The drive as it was before an attempt, to tell whether a failed one left it alone.
pub struct Before {
    pub files: Files,
    journal: usize,
    undo_copies: Vec<String>,
}

impl Before {
    pub fn take(root: &Path) -> Before {
        let d = Device::open(root).unwrap();
        Before {
            files: drive_files(root),
            journal: edit::journal::list(&d).unwrap().len(),
            undo_copies: undo_copy::list(&d).unwrap().into_iter().map(|b| b.id).collect(),
        }
    }

    pub fn untouched(&self, root: &Path) -> Result<(), String> {
        let changed = changed_files(&self.files, &drive_files(root));
        if !changed.is_empty() {
            return Err(format!("files changed: {changed:?}"));
        }
        let d = Device::open(root).unwrap();
        if let Some(p) = d.state().and_then(|s| s.pending.clone()) {
            return Err(format!("the drive is left marked as interrupted ({:?})", p.description));
        }
        if edit::journal::list(&d).unwrap().len() != self.journal {
            return Err("the journal changed".into());
        }
        let undo_copies: Vec<String> = undo_copy::list(&d).unwrap().into_iter().map(|b| b.id).collect();
        if undo_copies != self.undo_copies {
            return Err(format!("undo copies changed: {:?} -> {undo_copies:?}", self.undo_copies));
        }
        Ok(())
    }
}

/// Plan and apply `edits` on the drive at `root`: the plan.
pub fn apply(root: &Path, edits: &[Edit]) -> EditPlan {
    let mut d = Device::open_export(root).unwrap();
    let plan = edit::plan(&d, edits, &EditOptions::default(), &Ctx::silent()).unwrap();
    edit::apply(&plan, &mut d, &Ctx::silent()).unwrap();
    plan
}

/// Replay the drive's journal as `edits replay` does: the edits replayed and the library after.
pub fn replay(root: &Path) -> (Vec<Edit>, Library) {
    let mut d = Device::open_export(root).unwrap();
    let edits = edit::journal::edits(&d).unwrap();
    let plan = edit::plan(&d, &edits, &EditOptions { lenient: true, no_journal: true }, &Ctx::silent()).unwrap();
    edit::apply(&plan, &mut d, &Ctx::silent()).unwrap();
    (edits, d.library().unwrap())
}

/// OneLibrary's image for an export.pdb artwork path: `.../a12.jpg` -> `.../b12.jpg`.
pub fn b_image(artwork_path: &str) -> String {
    let (dir, file) = artwork_path.rsplit_once('/').unwrap();
    format!("{dir}/b{}", file.strip_prefix('a').unwrap_or(file))
}

/// A OneLibrary database holding `lib` (tracks, artwork as `b` images, playlists), built on the
/// empty database the sqlcipher CLI made (see `remake_sqlcipher_fixtures` in it/onelibrary.rs).
pub fn onelibrary_for(lib: &Library) -> OneLibrary {
    let mut one = OneLibrary::from_encrypted(&fs::read(fixtures().join("onelibrary/empty.db")).unwrap(), None).unwrap();
    let defaults = one.content_defaults().unwrap();
    let mut ids = FxHashMap::default();
    for t in &lib.tracks {
        let image = t.artwork_path.as_ref().map(|p| one.add_image(&b_image(p)).unwrap());
        let rec = ContentRecord::from_track(t, !t.analyze_path.is_empty(), &defaults);
        ids.insert(t.id, one.add_track(&rec, &t.file_path, &t.analyze_path, image).unwrap());
    }
    let mut playlists = FxHashMap::default();
    let mut queue = vec![None];
    while let Some(parent) = queue.pop() {
        for p in lib.children(parent) {
            let id = one.create_playlist(&p.name, parent.map_or(0, |pid| playlists[&pid]), p.is_folder).unwrap();
            playlists.insert(p.id, id);
            for t in &p.track_ids {
                one.add_to_playlist(id, ids[t]).unwrap();
            }
            queue.push(Some(p.id));
        }
    }
    for h in lib.history.iter().filter(|h| !h.is_folder) {
        let id = one.create_history(&h.name, 0, false).unwrap();
        for t in &h.track_ids {
            one.add_to_history(id, ids[t]).unwrap();
        }
    }
    one
}

/// Add a history playlist to a drive's export.pdb, as a player records one.
pub fn add_history(root: &Path, name: &str, tracks: &[u32]) {
    let pdb_path = root.join(paths::EXPORT_PDB);
    let mut ed = PdbEditor::from_file(&pdb_path).unwrap();
    let id = ed.create_history_playlist(name).unwrap();
    for t in tracks {
        ed.add_to_history(id, *t).unwrap();
    }
    ed.save(&pdb_path).unwrap();
}

/// Give a drive a OneLibrary database mirroring its export.pdb, as rekordbox 7 exports both.
/// Artwork files are copied to OneLibrary's `b` names.
pub fn add_onelibrary(root: &Path) {
    let lib = pdb::read_library(&root.join(paths::EXPORT_PDB)).unwrap();
    for t in &lib.tracks {
        if let Some(a) = &t.artwork_path {
            for (from, to) in [(a.clone(), b_image(a)), (medium(a), medium(&b_image(a)))] {
                let from = paths::to_fs(root, &paths::key(&from));
                if from.is_file() {
                    write(&paths::to_fs(root, &paths::key(&to)), &fs::read(from).unwrap());
                }
            }
        }
    }
    write(&root.join(paths::LIBRARY_PLUS_DB), &onelibrary_for(&lib).to_encrypted().unwrap());
}

fn medium(path: &str) -> String {
    locallibrary::artwork::medium_variant(path)
}

/// Turn a drive into one exported for OneLibrary players only (no export.pdb).
pub fn onelibrary_only(root: &Path) {
    add_onelibrary(root);
    for key in [paths::EXPORT_PDB, paths::EXPORT_EXT_PDB] {
        let _ = fs::remove_file(root.join(key));
    }
}

/// The library in a drive's OneLibrary database.
pub fn plus_library(root: &Path) -> Library {
    locallibrary::onelibrary::open_root(root).unwrap().library().unwrap()
}

/// Has the `sqlcipher` CLI read the drive's OneLibrary database and its WAL: SQLCipher accepts
/// every page, SQLite finds the database intact, and it holds the tracks locallibrary reads from
/// it. Skipped without the CLI (see loclib-testkit's `sqlcipher`).
pub fn sqlcipher_reads(root: &Path) {
    // A copy: SQLite folds the WAL into the database when it closes it.
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("exportLibrary.db");
    fs::copy(root.join(paths::LIBRARY_PLUS_DB), &db).unwrap();
    if root.join(paths::LIBRARY_PLUS_WAL).is_file() {
        fs::copy(root.join(paths::LIBRARY_PLUS_WAL), dir.path().join("exportLibrary.db-wal")).unwrap();
    }
    let checks = ["PRAGMA cipher_integrity_check;", "PRAGMA integrity_check;", "SELECT count(*) FROM content;"];
    if let Some(out) = sqlcipher::run(&db, cipher::PASSPHRASE, &checks) {
        let tracks = plus_library(root).tracks.len().to_string();
        assert_eq!(out, ["ok", "ok", tracks.as_str()], "sqlcipher's checks of {}", root.display());
    }
}

/// A OneLibrary-only drive from the sqlcipher-made WAL fixture: one track in exportLibrary.db,
/// a second one (and its playlist entry) only in exportLibrary.db-wal.
pub fn wal_drive(dir: &Path, name: &str) -> PathBuf {
    let root = dir.join(name);
    let f = fixtures().join("onelibrary");
    write(&root.join(paths::LIBRARY_PLUS_DB), &fs::read(f.join("wal.db")).unwrap());
    write(&root.join(paths::LIBRARY_PLUS_WAL), &fs::read(f.join("wal.db-wal")).unwrap());
    populate_library(&root, &plus_library(&root));
    root
}

/// Present rows of one table of an export.pdb as rekordcrate, an independent parser, counts them
/// (0 for a table the file doesn't have).
pub fn rekordcrate_rows(pdb: &[u8], page_type: rekordcrate::pdb::PageType) -> usize {
    use binrw::BinRead;
    use rekordcrate::pdb::Header;
    let mut reader = std::io::Cursor::new(pdb);
    let header = Header::read(&mut reader).unwrap();
    let Some(table) = header.tables.iter().find(|t| t.page_type == page_type) else { return 0 };
    let pages = header.read_pages(&mut reader, binrw::Endian::NATIVE, (&table.first_page, &table.last_page)).unwrap();
    pages.iter().flat_map(|p| p.row_groups.iter()).map(|g| g.present_rows().count()).sum()
}

/// Bytes a track's ISRC (string 0) takes in its row, written as rekordbox writes one: `0x90`, the
/// length, a pad byte, 3, the text and a NUL; the empty one is the one-byte empty string.
pub fn isrc_len(s: &str) -> usize {
    if s.is_empty() { 1 } else { s.len() + 6 }
}

/// Whether rekordcrate takes this UTF-16 string for an ISRC: it reads any `0x90` string whose
/// first byte is 3 that way, so names starting with ☃ (U+2603) or 七 (U+4E03) come back empty.
pub fn rekordcrate_reads_as_isrc(s: &str) -> bool {
    !s.is_ascii() && s.encode_utf16().next().is_some_and(|u| u & 0xff == 3)
}

/// What the interop plugin's `rekordbox` exporter is asked for: the audio where a copy of the
/// drive's `Contents/` will be (its mount point when `None`), no beat grids or cues, only some
/// playlists and folders and their tracks (all when empty).
#[derive(Debug, Clone, Default)]
pub struct XmlOptions {
    pub location_root: Option<PathBuf>,
    pub skip_analysis: bool,
    pub only: Vec<String>,
}

/// rekordbox XML of the drive `d`, as the interop plugin writes it from what the host reads it:
/// the library exports are made from (OneLibrary's own tracks numbered for files) and each
/// track's analysis, written by loclib-interop. Err names a playlist the drive doesn't have.
pub fn rekordbox_xml(d: &Device, opts: &XmlOptions) -> Result<(String, loclib_interop::Export), String> {
    use loclib_interop::{Content, Source, rekordbox};
    use loclib_model::analysis::TrackAnalysis;
    let library = locallibrary::convert::export_library(d).unwrap().subset(&opts.only).map_err(String::from)?;
    let load = |t: &locallibrary::Track| locallibrary::anlz::load_grid(d, t);
    let analysis: &dyn Fn(&locallibrary::Track) -> TrackAnalysis = &load;
    let root = opts.location_root.clone().unwrap_or_else(|| d.root().to_path_buf());
    let source = Source { library: &library, root, analysis: (!opts.skip_analysis).then_some(analysis) };
    let product = rekordbox::Product { name: "locallibrary", version: "0.1.0", company: "locallibrary" };
    let export = rekordbox::build(&source, &product, Path::new("rekordbox.xml"), &Ctx::silent()).unwrap();
    let Content::Bytes(bytes) = &export.files[0].content else { panic!("the XML is written out") };
    Ok((String::from_utf8(bytes.clone()).unwrap(), export))
}

/// Asserts that phrases `now`, on the grid `grid`, are phrases `was` (on `old_grid`) kept at their
/// times: each is one of them of the same kind, starting within half a beat of it (or on the grid's
/// first beat, for one that started before the grid does), the last ending by the grid's end.
pub fn phrases_keep_their_times(
    old_grid: &[locallibrary::anlz::Beat],
    was: &locallibrary::anlz::SongStructure,
    grid: &[locallibrary::anlz::Beat],
    now: &locallibrary::anlz::SongStructure,
) {
    let at = |g: &[locallibrary::anlz::Beat], beat: u16| g.get(usize::from(beat) - 1).map(|b| b.time_ms);
    let half_beat = |b: &locallibrary::anlz::Beat| (30_000.0 / b.bpm) as u32;
    let scale = was.beat_scale(old_grid.len());
    for n in &now.phrases {
        let start = &grid[usize::from(n.start_beat) - 1];
        let kept = was.phrases.iter().any(|w| {
            let then =
                old_grid.get(locallibrary::anlz::SongStructure::grid_index(w.start_beat, scale)).map(|b| b.time_ms);
            w.kind == n.kind
                && then.is_some_and(|t| {
                    t.abs_diff(start.time_ms) <= half_beat(start) || (n.start_beat == 1 && t < start.time_ms)
                })
        });
        assert!(kept, "{n:?} isn't one of {was:?} at its time");
        assert!(at(grid, n.start_beat).is_some(), "{n:?}");
    }
    assert!(now.phrases.last().is_none_or(|p| usize::from(p.end_beat) <= grid.len() + 1), "{now:?}");
}
