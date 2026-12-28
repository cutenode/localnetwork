//! Analyzers in the player: run from the palette (or a drive's menu) on a drive's tracks, their
//! fields as columns to show, and writing an analyzer's key and BPM to the tracks (planned, then
//! confirmed): a drive's, or rekordbox's collection's in its `master.db`, over a backup.

use std::path::PathBuf;
use std::sync::Arc;

use locallibrary::Vault;
use locallibrary::api::CollectionRef;
use locallibrary::fields::Role;
use locallibrary::op::and_list;
use locallibrary::plugin::{AnalysisPart, ApplyAnalysis, ApplyFields, WriteAnalyzed};
use locallibrary::query::{FieldName, SortField};
use loclib_plugin::Manifest;
use serde_json::{Map, Value, json};

use super::named;
use crate::tui::app::{App, Fields, Level};
use crate::tui::edits::{Either, Modal};
use crate::tui::form::{For, Form};
use crate::tui::keymap::{Act, Over};
use crate::tui::palette::Item;

/// What analysing the unanalyzed tracks says when there are none.
pub(in crate::tui) const EVERY_TRACK_ANALYZED: &str =
    "every track has a key and a BPM already: reanalyze all tracks to analyze them again";

/// Why an analyzer's grid, phrases and waveform aren't written to rekordbox's collection.
pub(in crate::tui) const COLLECTION_ANALYSIS: &str = "rekordbox's collection takes an analyzer's key and BPM for now: its grids, phrases and waveforms aren't written yet";

/// The roles an analyzer's values can be written to tracks as.
const WRITTEN: [Role; 2] = [Role::Key, Role::Bpm];

/// What of `a`'s a track can take, as a write of it names them: `grid`, `phrases`, `waveform`,
/// `key`, `bpm`.
pub(in crate::tui) fn written_by(a: &loclib_plugin::Analyzer) -> Vec<&'static str> {
    let parts = AnalysisPart::WRITTEN.into_iter().filter(|p| a.fields.values().any(|t| *t == p.kind()));
    let roles = WRITTEN.into_iter().filter(|r| a.roles.contains_key(r));
    parts.map(AnalysisPart::name).chain(roles.map(|r| r.name())).collect()
}

/// `m`'s analyzers as the palette and a drive's menu offer them: run on the tracks `picked` names
/// (the palette's or a drive menu's, with why there are none when there aren't), on the drive's
/// tracks not analyzed yet and on all of them again, unavailable for `why`; and write its keys and
/// BPMs when it has those roles, unavailable for `writing`.
pub(super) fn items(
    m: &'static Manifest,
    why: Option<&str>,
    writing: Option<&str>,
    picked: Option<(&str, Option<&str>)>,
) -> Vec<(Act, Item)> {
    let mut items = Vec::new();
    for a in &m.contributes.analyzers {
        if let Some((what, none)) = picked {
            let label = format!("analyze {what}: {}", named(&a.title));
            let unavailable = why.or(none).map(String::from);
            items.push((Act::Analyze(&m.id, &a.name, Over::Picked), Item { unavailable, ..Item::new(label, &m.name) }));
        }
        for (over, which) in [(Over::New, "analyze all unanalyzed"), (Over::All, "reanalyze all")] {
            let label = format!("{which} tracks: {}", named(&a.title));
            let item = Item { unavailable: why.map(String::from), ..Item::new(label, &m.name) };
            items.push((Act::Analyze(&m.id, &a.name, over), item));
        }
        // Analysing writes what tracks lack, when asked: these write over what they have.
        let parts: Vec<&str> = (AnalysisPart::WRITTEN.into_iter())
            .filter(|p| a.fields.values().any(|t| *t == p.kind()))
            .map(AnalysisPart::name)
            .collect();
        if let (false, Some((what, none))) = (parts.is_empty(), picked) {
            let label = format!("overwrite the {} of {what}: {}", and_list(&parts), named(&a.title));
            let unavailable = writing.or(none).map(String::from);
            items.push((Act::OverwriteAnalysis(&m.id, &a.name), Item { unavailable, ..Item::new(label, &m.name) }));
        }
        let written: Vec<&str> = (WRITTEN.iter().zip(["keys", "BPMs"]))
            .filter_map(|(r, what)| a.roles.contains_key(r).then_some(what))
            .collect();
        if !written.is_empty() {
            let label = format!("overwrite {} on the tracks: {}…", written.join(" and "), named(&a.title));
            let item = Item { unavailable: writing.map(String::from), ..Item::new(label, &m.name) };
            items.push((Act::ApplyFields(&m.id, &a.name), item));
        }
    }
    items
}

impl App {
    /// A column for each plugin's field, as the palette lists them (in the library): shown or
    /// hidden, with the plugin's name beside each.
    pub(in crate::tui) fn field_items(&self) -> Vec<(Act, Item)> {
        let Ok(plugins) = crate::plugins::host() else { return Vec::new() };
        let all = plugins.manifests().flat_map(|m| m.contributes.analyzers.iter().map(move |a| (m, a)));
        all.flat_map(|(m, a)| a.fields.keys().map(move |f| (m, FieldName::new(&format!("{}.{f}", m.id)))))
            .map(|(m, name)| {
                let doing = if self.field_columns.contains(&name) { "hide" } else { "show" };
                (Act::FieldColumn(name), Item::new(format!("{doing} the {} column", name.as_str()), &m.name))
            })
            .collect()
    }

    /// Show the column of a plugin's field, after the others, or hide it.
    pub(in crate::tui) fn toggle_field_column(&mut self, name: FieldName) {
        match self.field_columns.iter().position(|f| *f == name) {
            Some(i) => {
                self.field_columns.remove(i);
            }
            None => {
                self.field_columns.push(name);
                self.read_fields();
            }
        }
    }

    /// The tracks an analyzer runs on from the palette, the drive they're on, and how to name
    /// them: the playing one in the player; in the library the marked ones or the selected one,
    /// else the playing one. `Err` says why there are none.
    pub(in crate::tui) fn analyze_picks(&self) -> Result<(PathBuf, Vec<u32>, String), &'static str> {
        let playing = || {
            let n = self.now.as_ref()?;
            Some((n.root.clone(), vec![n.track.id], "the playing track".to_string()))
        };
        if self.deck_showing() {
            return playing().ok_or("play a track first");
        }
        let picked = self.loaded.as_ref().map(|l| {
            let ids: Vec<u32> = self.targets().into_iter().map(|i| l.library.tracks[i].id).collect();
            (l.root().to_path_buf(), ids)
        });
        match picked.filter(|(_, ids)| !ids.is_empty()) {
            Some((root, ids)) => {
                let what = match (self.marks.is_empty(), ids.len()) {
                    (true, _) => "the selected track".to_string(),
                    (false, 1) => "the marked track".to_string(),
                    (false, n) => format!("{n} marked tracks"),
                };
                Ok((root, ids, what))
            }
            None if self.loaded.is_none() => playing().ok_or("open a drive first"),
            None => playing().ok_or("select a track first"),
        }
    }

    /// Run a plugin's analyzer on the tracks picked (see [`Self::analyze_picks`]), asking first
    /// whether to write what it works out to them ([`Self::ask_analyze`]).
    pub(in crate::tui) fn analyze_picked(&mut self, plugin: &'static str, analyzer: &'static str) {
        match self.analyze_picks() {
            Ok((root, tracks, what)) => {
                self.ask_analyze(plugin, analyzer, Some(root), Some(tracks), Over::Picked, &what)
            }
            Err(why) => self.toast(why, Level::Info),
        }
    }

    /// Run a plugin's analyzer as [`Self::analyze`] does, asking first whether to write what it
    /// works out to the tracks (`what` names them) once it's done: y analyzes and writes, n only
    /// analyzes, esc neither. An analyzer that works out nothing a track can take isn't asked
    /// about.
    pub(in crate::tui) fn ask_analyze(
        &mut self,
        plugin: &'static str,
        analyzer: &'static str,
        root: Option<PathBuf>,
        tracks: Option<Vec<u32>>,
        over: Over,
        what: &str,
    ) {
        let Ok(plugins) = crate::plugins::host() else { return };
        let declared =
            plugins.manifest(plugin).ok().and_then(|m| m.contributes.analyzers.iter().find(|a| a.name == analyzer));
        let Some(a) = declared else { return };
        // rekordbox's collection takes its key and BPM alone (see `write_analyzed`).
        let collection = match root.as_deref() {
            Some(r) => self.is_collection(r),
            None => self.loaded.as_ref().is_some_and(|l| l.is_collection()),
        };
        let mut written = written_by(a);
        written.retain(|w| !collection || ["key", "bpm"].contains(w));
        if written.is_empty() {
            return self.analyze(plugin, analyzer, root, tracks, over);
        }
        let question = format!(
            "Analyze {what} with {}, and write the {} it works out to them where they have none?",
            named(&a.title),
            and_list(&written),
        );
        let then = move |app: &mut App, write: bool| app.analyze_writing(plugin, analyzer, root, tracks, over, write);
        self.modal = Some(Modal::Either(Either {
            question,
            yes: "analyze and write",
            no: "only analyze",
            then: Box::new(then),
        }));
    }

    /// Run a plugin's analyzer on the tracks of the drive at `root` in the background (esc stops
    /// it), keeping what it works out in the vault; then its columns, filters and sorts read it.
    /// `over` says which: [`Over::Picked`] those with ids `tracks` (every one without), leaving
    /// those it analysed already as they are; [`Over::New`] those with no key or no BPM, as
    /// rekordbox hasn't analysed them, leaving those it analysed already too; [`Over::All`] every
    /// one, again. With rekordbox's collection open at `root`, on the collection's tracks.
    pub(in crate::tui) fn analyze(
        &mut self,
        plugin: &'static str,
        analyzer: &'static str,
        root: Option<PathBuf>,
        tracks: Option<Vec<u32>>,
        over: Over,
    ) {
        self.analyze_writing(plugin, analyzer, root, tracks, over, false);
    }

    /// [`Self::analyze`], then with `write` what it worked out written to the tracks it ran on
    /// where they have none ([`Self::write_analyzed`]).
    pub(in crate::tui) fn analyze_writing(
        &mut self,
        plugin: &'static str,
        analyzer: &'static str,
        root: Option<PathBuf>,
        tracks: Option<Vec<u32>>,
        over: Over,
        write: bool,
    ) {
        let Ok(plugins) = crate::plugins::host() else { return };
        let Some(root) = self.drive_open(root) else { return };
        let Some(declared) =
            plugins.manifest(plugin).ok().and_then(|m| m.contributes.analyzers.iter().find(|a| a.name == analyzer))
        else {
            return;
        };
        let title = named(&declared.title);
        let vault_root = self.vault_root.clone();
        let open = self.loaded.as_ref().filter(|l| l.root() == root);
        let (collection, library) = (open.and_then(|l| l.collection.clone()), open.map(|l| l.library.clone()));
        let again = over == Over::All;
        let label = match (&tracks, over) {
            (Some(t), _) => format!("Analyzing {}", crate::output::plural(t.len(), "track")),
            (None, Over::New) => "Analyzing the unanalyzed tracks".to_string(),
            (None, Over::All) => "Analyzing all tracks".to_string(),
            (None, Over::Picked) => "Analyzing the tracks".to_string(),
        };
        self.task(label, move |ctx| {
            let vault = Vault::open_or_init(&vault_root)?;
            // Those rekordbox hasn't analysed: no key or no BPM.
            let unanalyzed = match (over, &tracks) {
                (Over::New, None) => {
                    let library = match library {
                        Some(l) => l,
                        None => Arc::new(locallibrary::Device::open(&root)?.library()?),
                    };
                    let lacking = |t: &&locallibrary::Track| t.key.trim().is_empty() || t.bpm <= 0.0;
                    Some(library.tracks.iter().filter(lacking).map(|t| t.id).collect::<Vec<u32>>())
                }
                _ => None,
            };
            if unanalyzed.as_ref().is_some_and(Vec::is_empty) {
                return Ok(Box::new(move |app: &mut App| {
                    app.toast(EVERY_TRACK_ANALYZED, Level::Info);
                }));
            }
            let ran = unanalyzed.or(tracks);
            let tracks = ran.as_deref();
            let drive = root.display().to_string();
            let done = match (collection, again) {
                (Some(db), again) => {
                    let c = CollectionRef { db: Some(db), key: None };
                    match again {
                        true => plugins.analyze_collection_again(plugin, analyzer, &c, tracks, &vault, ctx)?,
                        false => plugins.analyze_collection(plugin, analyzer, &c, tracks, &vault, ctx)?,
                    }
                }
                (None, true) => plugins.analyze_again(plugin, analyzer, &drive, tracks, &vault, ctx)?,
                (None, false) => plugins.analyze(plugin, analyzer, &drive, tracks, &vault, ctx)?,
            };
            Ok(Box::new(move |app: &mut App| {
                let tracks = crate::output::plural(done.analyzed, "track");
                let mut said = format!("{title}: {tracks} analyzed, {} already", done.kept);
                if done.failed > 0 {
                    said.push_str(&format!(", {} failed (! says why)", done.failed));
                }
                let level = if done.failed > 0 && done.analyzed + done.kept == 0 { Level::Error } else { Level::Info };
                app.toast(said, level);
                // Read again, with what it worked out.
                if let Some(l) = app.loaded.as_mut().filter(|l| l.root() == root) {
                    l.fields = Fields::Unread;
                    l.ranks.retain(|(f, _)| !matches!(f, SortField::Field(_)));
                }
                app.refresh_visible();
                app.read_fields();
                app.read_playing_again();
                if write && done.analyzed + done.kept > 0 {
                    app.write_analyzed(plugin, analyzer, root, ran);
                }
            }))
        });
    }

    /// Write what a plugin's analyzer worked out to the tracks (by id; every one without) of the
    /// drive at `root`, where they have none: its grid, phrases, waveform, key and BPM, as one
    /// edit, made without asking as an edit undone from its undo copy is
    /// (`plugins.write_analyzed`). On rekordbox's collection its key and BPM, over a backup,
    /// confirmed first: a grid goes only into analysis files rekordbox made, which the tracks
    /// shown an analyzer's grid don't have.
    pub(in crate::tui) fn write_analyzed(
        &mut self,
        plugin: &'static str,
        analyzer: &'static str,
        root: PathBuf,
        tracks: Option<Vec<u32>>,
    ) {
        let Ok(plugins) = crate::plugins::host() else { return };
        let vault_root = self.vault_root.clone();
        let drive = root.display().to_string();
        if self.is_collection(&root) {
            let declared =
                plugins.manifest(plugin).ok().and_then(|m| m.contributes.analyzers.iter().find(|a| a.name == analyzer));
            let fields: Vec<Role> =
                WRITTEN.into_iter().filter(|r| declared.is_some_and(|a| a.roles.contains_key(r))).collect();
            if fields.is_empty() {
                return;
            }
            let req = ApplyFields {
                plugin: plugin.into(),
                analyzer: analyzer.into(),
                drive,
                fields,
                tracks,
                overwrite: false,
                min_confidence: None,
            };
            let collection = CollectionRef { db: self.collection_db.clone(), key: None };
            return self.plan_collection(move |_| {
                let vault = Vault::open_or_init(&vault_root)?;
                Ok(Box::new(plugins.plan_apply_fields_to_collection(&req, &collection, &vault)?))
            });
        }
        let req = WriteAnalyzed { plugin: plugin.into(), analyzer: analyzer.into(), drive, tracks };
        self.plan(root, move |ctx| {
            Ok(Box::new(plugins.plan_write_analyzed(&req, &Vault::open_or_init(&vault_root)?, ctx)?))
        });
    }

    /// Write what a plugin's analyzer worked out to the tracks of the drive at `root`: a form asks
    /// which of its key and BPM (both, to start with), whether over what tracks have, and how sure
    /// it must be; then the plan comes back to confirm, as any edit's does.
    pub(in crate::tui) fn apply_fields(&mut self, plugin: &'static str, analyzer: &'static str, root: Option<PathBuf>) {
        let Ok(plugins) = crate::plugins::host() else { return };
        let Some(root) = self.drive_open(root) else { return };
        let declared =
            plugins.manifest(plugin).ok().and_then(|m| m.contributes.analyzers.iter().find(|a| a.name == analyzer));
        let Some(a) = declared else { return };
        let has: Vec<&str> = WRITTEN.iter().filter(|r| a.roles.contains_key(*r)).map(|r| r.name()).collect();
        let schema = json!({
            "type": "object",
            "properties": {
                "fields": { "type": "array", "items": { "type": "string", "enum": has }, "description": "What to write" },
                "overwrite": { "type": "boolean", "description": "Also over what a track has" },
                "min_confidence": {
                    "type": "number",
                    "minimum": 0,
                    "maximum": 1,
                    "description": "Leave out what it's less sure of (0 to 1)"
                }
            },
            "required": ["fields"]
        });
        let filled = Map::from_iter([("fields".to_string(), json!(has)), ("overwrite".to_string(), json!(true))]);
        let title = format!("Write from {}", named(&a.title));
        let form = Form::with(title, Some(schema), &filled, For::ApplyFields { plugin, analyzer, root });
        self.modal = Some(Modal::Form(form));
    }

    /// Overwrite the grid, phrases and waveform of the tracks picked ([`Self::analyze_picks`])
    /// with what a plugin's analyzer worked out, confirmed first (`plugins.apply_analysis`). Not
    /// on rekordbox's collection yet.
    pub(in crate::tui) fn overwrite_analysis(&mut self, plugin: &'static str, analyzer: &'static str) {
        let Ok(plugins) = crate::plugins::host() else { return };
        let (root, tracks) = match self.analyze_picks() {
            Ok((root, tracks, _)) => (root, tracks),
            Err(why) => return self.toast(why, Level::Info),
        };
        if self.is_collection(&root) {
            return self.toast(COLLECTION_ANALYSIS, Level::Info);
        }
        let declared =
            plugins.manifest(plugin).ok().and_then(|m| m.contributes.analyzers.iter().find(|a| a.name == analyzer));
        let Some(a) = declared else { return };
        let parts: Vec<AnalysisPart> =
            AnalysisPart::WRITTEN.into_iter().filter(|p| a.fields.values().any(|t| *t == p.kind())).collect();
        let req = ApplyAnalysis {
            plugin: Some(plugin.into()),
            analyzer: Some(analyzer.into()),
            drive: root.display().to_string(),
            parts,
            tracks: Some(tracks),
            overwrite: true,
        };
        let vault_root = self.vault_root.clone();
        self.plan(root, move |ctx| {
            Ok(Box::new(plugins.plan_apply_analysis(&req, &Vault::open_or_init(&vault_root)?, ctx)?))
        });
    }

    /// Plan writing what the form has (`given`) from a plugin's analyzer to the tracks of the
    /// drive at `root`, in the background: the plan comes back to confirm. With rekordbox's
    /// collection open at `root`, to its `master.db` (see `locallibrary::collection_write`).
    pub(in crate::tui) fn plan_apply_fields(
        &mut self,
        plugin: &'static str,
        analyzer: &'static str,
        root: PathBuf,
        given: Value,
    ) {
        let Ok(plugins) = crate::plugins::host() else { return };
        let vault_root = self.vault_root.clone();
        let fields: Vec<Role> = serde_json::from_value(given["fields"].clone()).unwrap_or_default();
        let req = ApplyFields {
            plugin: plugin.into(),
            analyzer: analyzer.into(),
            drive: root.display().to_string(),
            fields,
            tracks: None,
            overwrite: given["overwrite"] == true,
            min_confidence: given["min_confidence"].as_f64(),
        };
        if self.loaded.as_ref().is_some_and(|l| l.is_collection() && l.root() == root.as_path()) {
            let collection = CollectionRef { db: self.collection_db.clone(), key: None };
            return self.plan_collection(move |_| {
                let vault = Vault::open_or_init(&vault_root)?;
                Ok(Box::new(plugins.plan_apply_fields_to_collection(&req, &collection, &vault)?))
            });
        }
        self.plan(root, move |ctx| {
            Ok(Box::new(plugins.plan_apply_fields(&req, &Vault::open_or_init(&vault_root)?, ctx)?))
        });
    }
}
