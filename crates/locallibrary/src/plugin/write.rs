//! Writing everything an analyzer worked out to a drive's tracks at once, as analysing in the
//! player does when asked (`plugins.write_analyzed`): its beat grid, phrases and waveform into
//! their analysis files ([`super::ApplyAnalysis`]) and its key and BPM into the databases
//! ([`super::ApplyFields`]), as one edit plan, only where a track has none. A track given a grid
//! takes the BPM that grid sets, not the analyzer's BPM. Overwriting what tracks have stays with
//! those two, asked for on their own.

use loclib_plugin::Role;
use rustc_hash::FxHashSet;
use schemars::JsonSchema;
use serde::Deserialize;

use super::{AnalysisPart, ApplyAnalysis, ApplyFields, Plugins};
use crate::Result;
use crate::api;
use crate::edit::{self, Edit, EditOptions, EditPlan};
use crate::op::{Planned, Touched};
use crate::progress::Ctx;
use crate::query::TrackSelector;
use crate::vault::Vault;

/// The operation of a plan [`Plugins::plan_write_analyzed`] makes.
pub const WRITE_ANALYZED: &str = "plugins.write_analyzed";

/// What one analyzer worked out, to write to a drive's tracks where they have none.
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct WriteAnalyzed {
    pub plugin: String,
    pub analyzer: String,
    /// The export or drive whose tracks to write to.
    pub drive: String,
    /// Only these tracks, by id [default: every one].
    #[serde(default)]
    pub tracks: Option<Vec<u32>>,
}

impl Plugins {
    /// Plans writing all the analyzer `req` names worked out that a track can take (a grid,
    /// phrases, a waveform, a key and a BPM) to the tracks of the drive `req.drive` names, where
    /// they have none, as one edit plan (see the module docs). What a track has already is kept
    /// without a word, as are phrases counting another grid's beats and tracks the analyzer
    /// hasn't worked out yet; only tracks whose files can't take what's asked are warned of.
    pub fn plan_write_analyzed(&self, req: &WriteAnalyzed, vault: &Vault, ctx: &Ctx<'_>) -> Result<Planned<EditPlan>> {
        let slot = self.slot(&req.plugin)?;
        let declared = slot.declared("analyzer", &req.analyzer, &slot.manifest.contributes.analyzers, |a| &a.name)?;
        let parts: Vec<AnalysisPart> =
            AnalysisPart::WRITTEN.into_iter().filter(|p| declared.fields.values().any(|t| *t == p.kind())).collect();
        let roles: Vec<Role> = [Role::Key, Role::Bpm].into_iter().filter(|r| declared.roles.contains_key(r)).collect();
        let device = api::resolve_drive(&req.drive)?;
        let library = device.library()?;
        let (mut edits, mut warnings) = (Vec::new(), Vec::new());
        let mut gridded = FxHashSet::default();
        if !parts.is_empty() {
            let asked = ApplyAnalysis {
                plugin: Some(req.plugin.clone()),
                analyzer: Some(req.analyzer.clone()),
                drive: req.drive.clone(),
                parts: parts.clone(),
                tracks: req.tracks.clone(),
                overwrite: false,
            };
            let sources = self.analysis_sources(&asked, vault)?;
            let made = self.analysis_edits(&asked, sources, vault, &device, &library, ctx)?;
            warnings.extend(made.refused_warning());
            for e in made.edits {
                if let Edit::SetAnalysis { track, analysis } = &e
                    && analysis.beats.is_some()
                {
                    gridded.insert(track.clone());
                }
                edits.push(e);
            }
        }
        if !roles.is_empty() {
            let asked = ApplyFields {
                plugin: req.plugin.clone(),
                analyzer: req.analyzer.clone(),
                drive: req.drive.clone(),
                fields: roles.clone(),
                tracks: req.tracks.clone(),
                overwrite: false,
                min_confidence: None,
            };
            let chosen = self.choose_fields(&asked, &device, &library, vault)?;
            for (t, mut set) in chosen.tracks {
                // The grid written sets its tempo.
                if gridded.contains(&t.file_path) {
                    set.bpm = None;
                }
                if !set.is_empty() {
                    let tracks = TrackSelector { ids: vec![t.id], ..TrackSelector::default() };
                    edits.push(Edit::EditTracks { tracks, fields: set });
                }
            }
        }
        let plan = edit::plan(&device, &edits, &EditOptions { lenient: false, no_journal: false }, ctx)?;
        let mut planned = api::planned_edit(WRITE_ANALYZED, plan, Touched::library(&device, true), ctx)?;
        let what: Vec<&str> = parts.iter().map(|p| p.name()).chain(roles.iter().map(|r| r.name())).collect();
        let what = crate::op::and_list(&what);
        planned.summary.insert(0, format!("write the {what} {} worked out to the tracks", declared.title));
        planned.warnings.extend(warnings);
        Ok(planned)
    }
}
