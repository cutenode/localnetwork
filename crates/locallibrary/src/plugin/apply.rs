//! Writing what an analyzer worked out to the tracks themselves (`plugins.apply_fields`): the
//! values of its key and BPM roles become an ordinary edit plan (each track's `EditTracks`),
//! shown and confirmed as any is, and journaled. The plugin isn't run: its values are read from
//! the [`crate::fields`] vault, as it kept them.

use loclib_plugin::{FieldValue, Role};
use schemars::JsonSchema;
use serde::Deserialize;

use super::Plugins;
use crate::api;
use crate::collection_write::{self, ValuesTrack};
use crate::edit::{self, Edit, EditOptions, EditPlan};
use crate::fields::{Analyzer, FieldStore};
use crate::harmony::Camelot;
use crate::model::Track;
use crate::model::TrackFields;
use crate::op::{Planned, Touched};
use crate::progress::Ctx;
use crate::query::TrackSelector;
use crate::vault::Vault;
use crate::{Error, Result, paths};
use loclib_rekordbox_db::masterdb::{self, CloudFolders};

/// What to write to a drive's tracks, from what one analyzer kept.
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ApplyFields {
    pub plugin: String,
    pub analyzer: String,
    /// The export or drive whose tracks to write to.
    pub drive: String,
    /// The roles to write, which the analyzer must have: `key`, `bpm` (what a track has of them).
    pub fields: Vec<Role>,
    /// Only these tracks, by id [default: every one].
    #[serde(default)]
    pub tracks: Option<Vec<u32>>,
    /// Also over a key or BPM the track has: without it, only where it has none.
    #[serde(default)]
    pub overwrite: bool,
    /// Leave out a value the analyzer is less sure of than this, 0 to 1 (its `key_confidence` or
    /// `bpm_confidence`), and one it doesn't say how sure it is of.
    #[serde(default)]
    pub min_confidence: Option<f64>,
}

/// What of `key` (in any notation rekordbox shows, `8A`) and `bpm` to write to `t`, as a key
/// role's and a BPM role's values are written: a key as rekordbox names it (`Am`), a BPM to
/// hundredths (1 to 999.99); neither when `t` has it already (a key in any notation), nor over
/// one it has unless `overwrite`. A key that isn't one is left out.
pub(crate) fn key_and_bpm(t: &Track, key: Option<&str>, bpm: Option<f64>, overwrite: bool) -> TrackFields {
    let wanted = |has: bool, same: bool| !same && (overwrite || !has);
    let key =
        key.and_then(Camelot::parse).filter(|k| wanted(!t.key.trim().is_empty(), Camelot::parse(&t.key) == Some(*k)));
    let bpm = bpm
        .map(|b| (b * 100.0).round() / 100.0)
        .filter(|b| (1.0..=999.99).contains(b) && wanted(t.bpm > 0.0, *b == t.bpm));
    TrackFields { key: key.map(|k| k.note()), bpm, ..TrackFields::default() }
}

/// The role saying how sure an analyzer is of a value of `role`'s.
fn confidence_of(role: Role) -> Role {
    match role {
        Role::Key => Role::KeyConfidence,
        _ => Role::BpmConfidence,
    }
}

impl Plugins {
    /// Plans writing the key and BPM (`req.fields`) an analyzer worked out to the tracks of the
    /// drive `req.drive` names, as an edit plan (`plugins.apply_fields`): one `EditTracks` per
    /// track that would change. A track keeps a value it has already unless `req.overwrite`, and
    /// one it has in another notation either way; a key is written as rekordbox names it (`Am`),
    /// a BPM to hundredths. Values the analyzer is less sure of than `req.min_confidence`, and
    /// tracks it hasn't analysed yet, are left out with a warning.
    pub fn plan_apply_fields(&self, req: &ApplyFields, vault: &Vault, ctx: &Ctx<'_>) -> Result<Planned<EditPlan>> {
        let device = api::resolve_drive(&req.drive)?;
        let library = device.library()?;
        let chosen = self.choose_fields(req, &device, &library, vault)?;
        let edits: Vec<Edit> = (chosen.tracks.iter())
            .map(|(t, set)| Edit::EditTracks {
                tracks: TrackSelector { ids: vec![t.id], ..TrackSelector::default() },
                fields: set.clone(),
            })
            .collect();
        let plan = edit::plan(&device, &edits, &EditOptions { lenient: false, no_journal: false }, ctx)?;
        let mut planned = api::planned_edit("plugins.apply_fields", plan, Touched::library(&device, true), ctx)?;
        planned.summary.insert(0, chosen.line(req, edits.len()));
        planned.warnings.extend(chosen.warnings(req));
        Ok(planned)
    }

    /// [`Plugins::plan_apply_fields`] on rekordbox's collection on this computer (`collection`,
    /// `req.drive` unread): each track's key and tempo, as a [`crate::collection_write::ValuesPlan`]
    /// plan, written once it's confirmed, while rekordbox and its agent are closed. A key is written
    /// as one of the collection's keys spelling it.
    pub fn plan_apply_fields_to_collection(
        &self,
        req: &ApplyFields,
        collection: &api::CollectionRef,
        vault: &Vault,
    ) -> Result<Planned<collection_write::ValuesPlan>> {
        let c = api::open_collection(collection)?;
        let library = c.library_from_root(&CloudFolders::this_computer());
        // Its audio files are full paths on this computer, which its root reads as they are.
        let device = crate::Device::open(std::path::Path::new("/"))?;
        let chosen = self.choose_fields(req, &device, &library, vault)?;
        let tracks: Vec<ValuesTrack> = (chosen.tracks.iter())
            .map(|(t, set)| {
                let id = c.content_ids.get(&t.id).cloned().unwrap_or_else(|| t.id.to_string());
                ValuesTrack::new(id, t.display_name(), set.key.clone(), set.bpm)
            })
            .collect();
        let db = api::collection_path(collection.db.as_deref())?;
        let key = masterdb::resolve_key(collection.key.as_deref());
        let what = format!("write {} from {}", chosen.what(req), chosen.title);
        let mut planned = collection_write::values_plan(&db, &key, what, tracks)?;
        planned.warnings.extend(chosen.warnings(req));
        Ok(planned)
    }

    /// What of the key and BPM (`req.fields`) the analyzer `req` names worked out to write to the
    /// tracks of `library` (of `device`) that `req` picks, as [`Plugins::plan_apply_fields`] says.
    pub(super) fn choose_fields<'l>(
        &self,
        req: &ApplyFields,
        device: &crate::Device,
        library: &'l crate::Library,
        vault: &Vault,
    ) -> Result<Chosen<'l>> {
        let slot = self.slot(&req.plugin)?;
        let declared = slot.declared("analyzer", &req.analyzer, &slot.manifest.contributes.analyzers, |a| &a.name)?;
        if req.fields.is_empty() {
            return Err(Error::invalid("say what to write: key, bpm"));
        }
        if let Some(role) = req.fields.iter().find(|r| !matches!(r, Role::Key | Role::Bpm)) {
            return Err(Error::invalid(format!("a track has no {} to write: key or bpm", role.name())));
        }
        if let Some(role) = req.fields.iter().find(|r| !declared.roles.contains_key(*r)) {
            return Err(Error::invalid(format!("{} works out no {}", declared.title, role.name())));
        }
        let selected: Vec<&Track> = match &req.tracks {
            Some(ids) => super::tracks_named(library, ids)?,
            None => library.tracks.iter().collect(),
        };
        let analyzer =
            Analyzer { plugin: req.plugin.clone(), analyzer: req.analyzer.clone(), version: declared.version.clone() };
        let fields = FieldStore::in_vault(vault);
        let mut chosen = Chosen { title: declared.title.clone(), tracks: Vec::new(), unanalyzed: 0, unsure: 0 };
        for t in selected {
            let kept = device
                .checked_path(&paths::key(&t.file_path))
                .ok()
                .map(|audio| fields.get(&audio, std::slice::from_ref(&analyzer)));
            let Some(values) = kept.as_ref().and_then(|k| k.get(&req.plugin)?.get(&req.analyzer)) else {
                chosen.unanalyzed += 1;
                continue;
            };
            let value = |role: Role| values.get(declared.roles.get(&role)?);
            let number = |role: Role| match value(role)? {
                FieldValue::Number(n) => Some(*n),
                FieldValue::Integer(n) => Some(*n as f64),
                _ => None,
            };
            let sure =
                |role: Role| req.min_confidence.is_none_or(|min| number(confidence_of(role)).is_some_and(|c| c >= min));
            let asked = |role: Role| req.fields.contains(&role);
            let key = match value(Role::Key) {
                Some(FieldValue::String(code)) if asked(Role::Key) => Some(code.as_str()),
                _ => None,
            };
            let mut set = key_and_bpm(t, key, number(Role::Bpm).filter(|_| asked(Role::Bpm)), req.overwrite);
            for (role, written) in [(Role::Key, set.key.is_some()), (Role::Bpm, set.bpm.is_some())] {
                if written && !sure(role) {
                    chosen.unsure += 1;
                    match role {
                        Role::Key => set.key = None,
                        _ => set.bpm = None,
                    }
                }
            }
            if !set.is_empty() {
                chosen.tracks.push((t, set));
            }
        }
        Ok(chosen)
    }
}

/// What [`Plugins::choose_fields`] chose: each track's key and BPM to write.
pub(super) struct Chosen<'l> {
    /// The analyzer's title.
    title: String,
    pub tracks: Vec<(&'l Track, TrackFields)>,
    /// Tracks it hasn't analyzed.
    unanalyzed: usize,
    /// Values it's less sure of than asked.
    unsure: usize,
}

impl Chosen<'_> {
    /// `key and bpm`.
    fn what(&self, req: &ApplyFields) -> String {
        req.fields.iter().map(|r| r.name()).collect::<Vec<_>>().join(" and ")
    }

    /// The plan's first line, for `n` tracks.
    fn line(&self, req: &ApplyFields, n: usize) -> String {
        format!("write {} from {} to {n} track(s)", self.what(req), self.title)
    }

    fn warnings(&self, req: &ApplyFields) -> Vec<String> {
        let mut out = Vec::new();
        if self.unanalyzed > 0 {
            out.push(format!("{} track(s) aren't analysed by {} yet", self.unanalyzed, self.title));
        }
        if let Some(min) = req.min_confidence.filter(|_| self.unsure > 0) {
            out.push(format!("{} value(s) left out: {} is less sure of them than {min}", self.unsure, self.title));
        }
        out
    }
}
