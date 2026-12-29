//! Writing what analyzers worked out besides their columns to the tracks' analysis files
//! (`plugins.apply_analysis`, feature `analysis`): a beat grid, phrases and a waveform become an
//! ordinary edit plan (each track's [`Edit::SetAnalysis`], with its BPM), shown and confirmed as
//! any is, and journaled. No plugin is run: they're read from the [`crate::fields::overlay`]
//! vault, as it kept them.

use base64::prelude::*;
use loclib_plugin::FieldType;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use super::Plugins;
use crate::analysis_edit::{self, NewAnalysis, WaveSource};
use crate::anlz::{self, Beat};
use crate::api;
use crate::edit::{self, Edit, EditOptions, EditPlan};
use crate::fields::roles::{self, PartsChosen};
use crate::fields::{Analyzer, OverlayStore};
use crate::model::Track;
use crate::op::{Planned, Touched};
use crate::progress::Ctx;
use crate::vault::Vault;
use crate::{Error, Result, paths};

/// A part of a track's analysis an analyzer can work out.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum AnalysisPart {
    /// The beat grid (a `beats` field).
    Grid,
    /// The phrases (a `phrases` field).
    Phrases,
    /// The waveform (a `waveform` field).
    Waveform,
    /// The cover (a `cover` field): shown where a track has none saved, not written yet.
    Cover,
}

impl AnalysisPart {
    pub const ALL: [AnalysisPart; 4] =
        [AnalysisPart::Grid, AnalysisPart::Phrases, AnalysisPart::Waveform, AnalysisPart::Cover];
    /// The parts `plugins.apply_analysis` writes into a track's analysis files: all but the cover.
    pub const WRITTEN: [AnalysisPart; 3] = [AnalysisPart::Grid, AnalysisPart::Phrases, AnalysisPart::Waveform];

    /// The type of the field it's in.
    pub fn kind(self) -> FieldType {
        match self {
            AnalysisPart::Grid => FieldType::Beats,
            AnalysisPart::Phrases => FieldType::Phrases,
            AnalysisPart::Waveform => FieldType::Waveform,
            AnalysisPart::Cover => FieldType::Cover,
        }
    }

    /// As `--apply` and `plugin roles` name it.
    pub fn name(self) -> &'static str {
        match self {
            AnalysisPart::Grid => "grid",
            AnalysisPart::Phrases => "phrases",
            AnalysisPart::Waveform => "waveform",
            AnalysisPart::Cover => "cover",
        }
    }
}

/// What to write to a drive's tracks' analysis files, from what analyzers kept.
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ApplyAnalysis {
    /// The plugin to write from, named with its analyzer [default: each part from the analyzer
    /// chosen for it alone (`plugin roles`), else the first with one for a track].
    #[serde(default)]
    pub plugin: Option<String>,
    /// Its analyzer, named with the plugin.
    #[serde(default)]
    pub analyzer: Option<String>,
    /// The export or drive whose tracks to write to.
    pub drive: String,
    /// What to write, which the analyzer must work out: `grid`, `phrases`, `waveform`.
    pub parts: Vec<AnalysisPart>,
    /// Only these tracks, by id [default: every one].
    #[serde(default)]
    pub tracks: Option<Vec<u32>>,
    /// Also over what a track's analysis files have: without it, only where they have none.
    #[serde(default)]
    pub overwrite: bool,
}

/// Whether two grids are the same beats (to a millisecond): phrases count one's beats as the
/// other's.
pub fn same_grid(a: &[Beat], b: &[Beat]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|(x, y)| x.time_ms.abs_diff(y.time_ms) <= 1)
}

impl Plugins {
    /// Plans writing the beat grid, phrases and waveform (`req.parts`) the analyzer `req` names
    /// worked out (or with none named, each from the analyzer chosen for it alone, else the first
    /// with one for a track) to the analysis files of the tracks of the drive `req.drive` names, as an
    /// edit plan (`plugins.apply_analysis`): one `SetAnalysis` per track that would change, a grid
    /// with the track's BPM. A track keeps what its files have unless `req.overwrite`; phrases
    /// counting another grid's beats than the one the track ends up with are left out; tracks no
    /// analyzer has worked them out for yet, and those whose files can't take them (none, or
    /// rekordbox's colour waveforms), are left out with a warning.
    pub fn plan_apply_analysis(&self, req: &ApplyAnalysis, vault: &Vault, ctx: &Ctx<'_>) -> Result<Planned<EditPlan>> {
        let sources = self.analysis_sources(req, vault)?;
        let device = api::resolve_drive(&req.drive)?;
        let library = device.library()?;
        let made = self.analysis_edits(req, sources, vault, &device, &library, ctx)?;
        let plan = edit::plan(&device, &made.edits, &EditOptions { lenient: false, no_journal: false }, ctx)?;
        let mut planned = api::planned_edit("plugins.apply_analysis", plan, Touched::library(&device, true), ctx)?;
        let what: Vec<&str> =
            AnalysisPart::ALL.into_iter().filter(|p| req.parts.contains(p)).map(AnalysisPart::name).collect();
        let (title, n) = (&made.title, made.edits.len());
        planned.summary.insert(0, format!("write the {} from {title} to {n} track(s)", what.join(" and ")));
        if made.unanalysed > 0 {
            planned.warnings.push(format!("{} track(s) aren't analysed by {title} yet", made.unanalysed));
        }
        if made.had > 0 {
            planned
                .warnings
                .push(format!("{} of what's asked the tracks have already, kept: overwrite to replace it", made.had));
        }
        planned.warnings.extend(made.warnings());
        Ok(planned)
    }

    /// The analyzers `req` writes from, which of them is chosen for each part, and their titles:
    /// refused when `req` asks for what can't be written, or what they don't work out.
    pub(super) fn analysis_sources(
        &self,
        req: &ApplyAnalysis,
        vault: &Vault,
    ) -> Result<(Vec<Analyzer>, PartsChosen, String)> {
        if req.parts.iter().any(|p| !AnalysisPart::WRITTEN.contains(p)) {
            return Err(Error::invalid(
                "an analyzer's cover isn't written to tracks yet: the player shows it where a track has none",
            ));
        }
        let (analyzers, chosen, title) = match (&req.plugin, &req.analyzer) {
            (Some(plugin), Some(analyzer)) => {
                let slot = self.slot(plugin)?;
                let declared =
                    slot.declared("analyzer", analyzer, &slot.manifest.contributes.analyzers, |a| &a.name)?;
                if let Some(part) = req.parts.iter().find(|p| !declared.fields.values().any(|t| *t == p.kind())) {
                    return Err(Error::invalid(format!("{} works out no {}", declared.title, part.name())));
                }
                let a =
                    Analyzer { plugin: plugin.clone(), analyzer: analyzer.clone(), version: declared.version.clone() };
                (vec![a], PartsChosen::new(), declared.title.clone())
            }
            (None, None) => {
                let chosen = roles::parts_chosen(Some(vault));
                let gives = |a: &Analyzer, declared: &loclib_plugin::Analyzer, p: &AnalysisPart| {
                    declared.fields.values().any(|t| *t == p.kind())
                        && chosen.get(p).is_none_or(|c| c.as_ref() == Some(a))
                };
                let from: Vec<(Analyzer, &loclib_plugin::Analyzer)> =
                    self.installed().filter(|(a, d)| req.parts.iter().any(|p| gives(a, d, p))).collect();
                if let Some(part) = req.parts.iter().find(|p| !from.iter().any(|(a, d)| gives(a, d, p))) {
                    let name = part.name();
                    return Err(Error::invalid(format!(
                        "no analyzer works out {name}, or none is chosen to: `locallibrary plugin roles {name}` says"
                    )));
                }
                let titles: Vec<&str> = from.iter().map(|(_, d)| d.title.as_str()).collect();
                let title = crate::op::and_list(&titles);
                (from.into_iter().map(|(a, _)| a).collect(), chosen, title)
            }
            _ => return Err(Error::invalid("name the analyzer with its plugin, or neither")),
        };
        if req.parts.is_empty() {
            return Err(Error::invalid("say what to write: grid, phrases, waveform"));
        }
        Ok((analyzers, chosen, title))
    }

    /// Each of `req`'s tracks' `SetAnalysis` (of `library`, on `device`) that would change it,
    /// from `sources` ([`Self::analysis_sources`]), as [`Self::plan_apply_analysis`] says; and
    /// what was left out, and why.
    pub(super) fn analysis_edits(
        &self,
        req: &ApplyAnalysis,
        (analyzers, chosen, title): (Vec<Analyzer>, PartsChosen, String),
        vault: &Vault,
        device: &crate::Device,
        library: &crate::Library,
        ctx: &Ctx<'_>,
    ) -> Result<AnalysisEdits> {
        let selected: Vec<&Track> = match &req.tracks {
            Some(ids) => super::tracks_named(library, ids)?,
            None => library.tracks.iter().collect(),
        };
        let overlays = OverlayStore::in_vault(vault);
        let wants = |p: AnalysisPart| req.parts.contains(&p);
        let (mut edits, mut unanalysed, mut had, mut other_grid) = (Vec::new(), 0, 0, 0);
        let mut refused: Vec<String> = Vec::new();
        for t in selected {
            ctx.check()?;
            let audio = device.checked_path(&paths::key(&t.file_path)).ok();
            let shown = audio.map(|a| overlays.first(&a, &analyzers, &chosen, false)).filter(|s| !s.overlay.is_empty());
            let Some(shown) = shown else {
                unanalysed += 1;
                continue;
            };
            let o = &shown.overlay;
            let drive = anlz::load(device, t);
            let mut a = NewAnalysis::default();
            let mut take = |wanted: bool, given: bool, has: bool| {
                let take = wanted && given && (req.overwrite || !has);
                had += usize::from(wanted && given && !take);
                take
            };
            if take(wants(AnalysisPart::Grid), o.beats.is_some(), !drive.beats.is_empty()) {
                a.beats = o.beats.clone();
            }
            let grid = a.beats.as_deref().unwrap_or(&drive.beats);
            // Phrases count the beats of their own analyzer's grid.
            let fits = shown.phrases_grid.as_deref().is_none_or(|own| same_grid(own, grid));
            if take(wants(AnalysisPart::Phrases), o.phrases.is_some(), drive.structure.is_some()) {
                match fits {
                    true => a.phrases = o.phrases.clone(),
                    false => other_grid += 1,
                }
            }
            let bands = o.waveform.as_ref().filter(|_| {
                take(wants(AnalysisPart::Waveform), true, drive.preview.is_some() || drive.detail.is_some())
            });
            if a.is_empty() && bands.is_none() {
                continue;
            }
            match analysis_edit::fits(device, t, &a, bands) {
                Ok((true, _)) => {}
                // As it is already.
                Ok((false, _)) => continue,
                Err(e) => {
                    refused.push(e.to_string());
                    continue;
                }
            }
            a.waveform = bands.map(|b| WaveSource::Base64(BASE64_STANDARD.encode(b.pack())));
            edits.push(Edit::SetAnalysis { track: t.file_path.clone(), analysis: a });
        }
        Ok(AnalysisEdits { edits, title, unanalysed, had, other_grid, refused })
    }
}

/// What [`Plugins::analysis_edits`] worked out: each track's `SetAnalysis`, and what it left out.
pub(super) struct AnalysisEdits {
    pub edits: Vec<Edit>,
    /// The titles of the analyzers it's from.
    pub title: String,
    /// Tracks none of them has analysed.
    pub unanalysed: usize,
    /// Parts kept as a track has them, not asked to overwrite.
    pub had: usize,
    /// Tracks whose phrases count another grid's beats than the one they keep.
    pub other_grid: usize,
    /// Why tracks' files can't take what's asked, one for each.
    pub refused: Vec<String>,
}

impl AnalysisEdits {
    /// Its warnings about phrases left out and tracks refused.
    fn warnings(&self) -> Vec<String> {
        let (title, mut out) = (&self.title, Vec::new());
        if self.other_grid > 0 {
            out.push(format!(
                "{} track(s)' phrases left out: they count the beats of {title}'s grid, not the track's",
                self.other_grid
            ));
        }
        out.extend(self.refused_warning());
        out
    }

    /// Its warning about tracks refused, when there are any.
    pub fn refused_warning(&self) -> Option<String> {
        let first = self.refused.first()?;
        Some(format!("{} track(s) left out, e.g. {first}", self.refused.len()))
    }
}
