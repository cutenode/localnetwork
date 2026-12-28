//! `analyze`: plugins' analyzers on an export's tracks, and what they worked out under a track's
//! details.

use std::path::PathBuf;
use std::process::ExitCode;

use anyhow::{Result, bail};
use clap::Args;
use indexmap::IndexMap;
use locallibrary::api::{self, CollectionRef, LibraryCache, PluginFieldsRequest};
use locallibrary::collection_write::ValuesPlan;
use locallibrary::fields::roles;
use locallibrary::fields::{PluginsFields, Role};
use locallibrary::op::Planned;
use locallibrary::plugin::{AnalysisPart, Analyzed, ApplyAnalysis, ApplyFields, refuse_shown_only};
use locallibrary::progress::Ctx;
use loclib_plugin::Capability;
use serde::Serialize;

use crate::jobs_cmd::usage;
use crate::output::{self, Outcome, Output, heading, ok, warn};
use crate::plugins::{self, params::cell};

/// `analyze`.
#[derive(Args)]
pub struct AnalyzeArgs {
    #[arg(help = DRIVE_HELP)]
    drive: Option<String>,
    /// Only this plugin's analyzers
    #[arg(long)]
    plugin: Option<String>,
    /// Only this analyzer
    #[arg(long)]
    analyzer: Option<String>,
    /// Only these tracks, by id (repeatable)
    #[arg(long = "track", value_name = "ID")]
    tracks: Vec<u32>,
    /// Then write what the analyzer worked out to the tracks (`key` and `bpm`, or `grid`,
    /// `phrases` and `waveform` into their analysis files; comma-separated), planned and asked
    /// about as any edit is: only where a track has none, unless --overwrite. On `collection`,
    /// `key` and `bpm` only, into master.db over a backup, with rekordbox and its agent closed
    #[arg(
        long,
        value_name = "FIELDS",
        value_delimiter = ',',
        value_parser = ["key", "bpm", "grid", "phrases", "waveform"]
    )]
    apply: Vec<String>,
    /// With --apply: also over what a track has
    #[arg(long, requires = "apply")]
    overwrite: bool,
    /// With --apply: leave out values the analyzer is less sure of than this (0 to 1)
    #[arg(long, requires = "apply", value_name = "CONFIDENCE")]
    min_confidence: Option<f64>,
    /// With --apply: show the plan without changing anything
    #[arg(long, requires = "apply")]
    dry_run: bool,
}

/// The help of `analyze`'s export argument: [`crate::ONE_LIBRARY_HELP`], or rekordbox's collection.
const DRIVE_HELP: &str = concat!(
    "An export's name, a drive's mount path, name or id prefix, ",
    crate::cues_cmd::or_collection!(),
    " [default: the only mounted rekordbox drive, or the newest drive of the one export plugged in]"
);

/// What `analyze` did.
#[derive(Serialize, schemars::JsonSchema)]
struct Analyzing {
    /// The drive analyzed, by its root, or `collection` for rekordbox's collection.
    source: String,
    analyzers: Vec<Ran>,
}

/// What one analyzer did.
#[derive(Serialize, schemars::JsonSchema)]
struct Ran {
    plugin: String,
    analyzer: String,
    #[serde(flatten)]
    analyzed: Analyzed,
}

/// `analyze`: each analyzer asked for on the drive's tracks (those it hasn't worked out already),
/// keeping what they work out for `track show`. Some tracks failing is a partial outcome (exit
/// status 5), every one failing an error. With `--apply`, only the analyzer for those fields runs
/// (the one chosen for them, when several could), and what it worked out is then planned onto the
/// tracks: a key and BPM into the databases, or a beat grid, phrases and a waveform into their
/// analysis files (`plugins.apply_analysis`), one or the other in a run. On rekordbox's
/// collection, a key and BPM into its `master.db` (`collection.values`): written there and then,
/// or refused while rekordbox or its agent runs.
pub fn analyze(args: AnalyzeArgs, vault_path: &Option<PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let plugins = plugins::host()?;
    if let Some(p) = &args.plugin {
        plugins.manifest(p)?;
    }
    let (parts, roles): (Vec<&String>, Vec<&String>) =
        args.apply.iter().partition(|f| AnalysisPart::ALL.iter().any(|p| p.name() == f.as_str()));
    if !parts.is_empty() && !roles.is_empty() {
        return Err(usage("write a key and BPM in a run of their own, apart from a grid, phrases and a waveform"));
    }
    if !parts.is_empty() && args.min_confidence.is_some() {
        return Err(usage("--min-confidence is for a key and BPM"));
    }
    let parts: Vec<AnalysisPart> =
        AnalysisPart::ALL.into_iter().filter(|p| parts.iter().any(|f| f.as_str() == p.name())).collect();
    let apply: Vec<Role> = roles.iter().map(|r| r.parse().map_err(usage)).collect::<Result<_>>()?;
    let collection = args.drive.as_deref() == Some(crate::cues_cmd::COLLECTION);
    if collection && !parts.is_empty() {
        return Err(usage(
            "rekordbox's collection takes a key and BPM from --apply for now: its beat grids, phrases and waveforms \
             aren't written yet",
        ));
    }
    // A plugin that goes online for its analyzers (asking MusicBrainz about every track, say) runs
    // them only when it's named: `analyze` alone stays on this computer.
    let online: Vec<&str> = match (&args.plugin, &args.analyzer) {
        (None, None) => plugins
            .manifests()
            .filter(|m| !m.contributes.analyzers.is_empty())
            .filter(|m| m.capabilities.iter().any(|c| matches!(c, Capability::Net(_))))
            .map(|m| m.id.as_str())
            .collect(),
        _ => Vec::new(),
    };
    let mut selected: Vec<(&str, &str)> = plugins
        .manifests()
        .filter(|m| args.plugin.as_ref().is_none_or(|p| *p == m.id))
        .flat_map(|m| m.contributes.analyzers.iter().map(move |a| (m, a)))
        .filter(|(_, a)| args.analyzer.as_deref().is_none_or(|n| n == a.name))
        .filter(|(_, a)| apply.iter().all(|r| a.roles.contains_key(r)))
        .filter(|(_, a)| parts.iter().all(|p| a.fields.values().any(|t| *t == p.kind())))
        .map(|(m, a)| (m.id.as_str(), a.name.as_str()))
        .filter(|(p, _)| !online.contains(p))
        .collect();
    if let Some(first) = online.first() {
        output::diag(format!(
            "left out what goes online ({}): name it to run it, as in --plugin {first}",
            online.join(", ")
        ));
    }
    let fields: Vec<&str> = apply.iter().map(|r| r.name()).chain(parts.iter().map(|p| p.name())).collect();
    if selected.is_empty() {
        return Err(usage(match (&args.analyzer, &args.plugin) {
            _ if !fields.is_empty() => format!("no plugin's analyzer here works out {}", fields.join(" and ")),
            (Some(a), _) => format!("no plugin has an analyzer {a:?} (`locallibrary plugin list` lists them)"),
            (None, Some(p)) => format!("the {p} plugin has no analyzer"),
            (None, None) => "no plugin locallibrary has analyses tracks".into(),
        }));
    }
    let drive = match collection {
        true => crate::cues_cmd::COLLECTION.to_string(),
        false => crate::jobs_cmd::drive_or_default(args.drive, vault_path, "analyze")?,
    };
    let vault = crate::open_vault(vault_path)?;
    // A key and BPM come from the analyzer chosen for the first asked (else the first with it), a
    // grid, phrases and a waveform from the one chosen for the first asked, if one is.
    let chosen = match (apply.first(), parts.first()) {
        (Some(&role), _) => Some(roles::chosen(Some(&vault), role).map(|f| f.analyzer)),
        (None, Some(part)) => roles::parts_chosen(Some(&vault)).shift_remove(part),
        (None, None) => None,
    };
    if let Some(chosen) = chosen.filter(|_| selected.len() > 1) {
        let named = |(p, a): &(&str, &str)| chosen.as_ref().is_some_and(|c| c.plugin == *p && c.analyzer == *a);
        selected.retain(named);
    }
    if (!fields.is_empty() && selected.len() > 1) || selected.is_empty() {
        return Err(usage(format!(
            "several analyzers work out {}: say which with --plugin and --analyzer",
            fields.join(" and ")
        )));
    }
    // What it only shows is refused before anything's analysed.
    if let Some((plugin, analyzer)) = selected.first().filter(|_| !parts.is_empty()) {
        let declared = plugins.manifest(plugin)?.contributes.analyzers.iter().find(|a| a.name == *analyzer);
        if let Some(declared) = declared {
            refuse_shown_only(declared, &parts).map_err(|e| usage(e.to_string()))?;
        }
    }
    let tracks = (!args.tracks.is_empty()).then_some(args.tracks.as_slice());
    let mut analyzers = Vec::new();
    for (plugin, analyzer) in selected {
        let analyzed = match collection {
            true => plugins.analyze_collection(plugin, analyzer, &CollectionRef::default(), tracks, &vault, ctx)?,
            false => plugins.analyze(plugin, analyzer, &drive, tracks, &vault, ctx)?,
        };
        analyzers.push(Ran { plugin: plugin.into(), analyzer: analyzer.into(), analyzed });
    }
    let count = |of: fn(&Analyzed) -> usize| analyzers.iter().map(|r| of(&r.analyzed)).sum::<usize>();
    let failed = count(|a| a.failed);
    if failed > 0 && count(|a| a.analyzed + a.kept) == 0 {
        bail!("every track failed ({failed}): the warnings above say why");
    }
    let ran = Analyzing { source: drive, analyzers };
    if fields.is_empty() {
        let outcome = if failed > 0 { Outcome::Partial } else { Outcome::Applied };
        return Ok(out.done_with(&ran, outcome, said));
    }
    if !out.json {
        said(&ran);
    }
    // Narrowed to one above.
    let Ran { plugin, analyzer, .. } = &ran.analyzers[0];
    let (plugin, analyzer, drive, tracks) =
        (plugin.clone(), analyzer.clone(), ran.source.clone(), tracks.map(<[u32]>::to_vec));
    let planned = if parts.is_empty() {
        let req = ApplyFields {
            plugin,
            analyzer,
            drive,
            fields: apply,
            tracks,
            overwrite: args.overwrite,
            min_confidence: args.min_confidence,
        };
        if collection {
            return to_collection(
                plugins.plan_apply_fields_to_collection(&req, &CollectionRef::default(), &vault)?,
                &vault,
                args.dry_run,
                out,
                ctx,
            );
        }
        plugins.plan_apply_fields(&req, &vault, ctx)?
    } else {
        let (plugin, analyzer) = (Some(plugin), Some(analyzer));
        let req = ApplyAnalysis { plugin, analyzer, drive, parts, tracks, overwrite: args.overwrite };
        plugins.plan_apply_analysis(&req, &vault, ctx)?
    };
    if !out.json {
        heading(&planned.summary[0]);
    }
    crate::edit_cmd::confirm_and_apply(&ran.source, planned, args.dry_run, out, ctx)
}

/// Show the plan writing keys and BPMs to rekordbox's collection, then write it once it's
/// confirmed (unless `dry_run`): now, over a backup, or refused while rekordbox or its agent runs.
fn to_collection(
    planned: Planned<ValuesPlan>,
    vault: &locallibrary::Vault,
    dry_run: bool,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<ExitCode> {
    if !out.json {
        heading(&planned.summary[0]);
        for line in &planned.summary[1..] {
            say!("  {line}");
        }
        for w in &planned.warnings {
            warn(w);
        }
    }
    if planned.noop {
        return Ok(out.nothing(&planned, "nothing to write to rekordbox's collection"));
    }
    if let Some(o) = out.decide_on(&planned, dry_run, "Write these to rekordbox's collection?")? {
        return Ok(out.not_applied(&planned, o));
    }
    crate::collection_cmd::apply(&planned, Some(vault), &out, ctx, crate::collection_cmd::written)
}

/// What each analyzer did, a line each.
fn said(a: &Analyzing) {
    for r in &a.analyzers {
        let n = &r.analyzed;
        let line = format!(
            "{} ({}): {} analyzed, {} already",
            r.analyzer,
            r.plugin,
            output::plural(n.analyzed, "track"),
            n.kept
        );
        match n.failed {
            0 => ok(line),
            failed => warn(format!("{line}, {failed} failed")),
        }
    }
}

/// What the installed analyzers worked out for these tracks of the drive, by track id.
pub fn fields(drive: &str, tracks: Vec<u32>, vault_path: &Option<PathBuf>) -> Result<IndexMap<u32, PluginsFields>> {
    // Plugins that were refused have nothing to show either.
    let installed = plugins::host().map(|p| p.analyzers()).unwrap_or_default();
    // Nothing to read, and no library to read again.
    if installed.is_empty() {
        return Ok(IndexMap::new());
    }
    let vault = crate::diff_cmd::existing_vault(vault_path)?;
    let req = PluginFieldsRequest { library: drive.to_string().into(), tracks: Some(tracks), plugin: None };
    let read = api::track_fields_of(LibraryCache::none(), vault.as_ref(), &req, &installed)?;
    Ok(read.tracks.into_iter().map(|t| (t.track, t.plugins)).collect())
}

/// A track's fields under its details (`track show`), each named by its plugin's id and its own
/// (`sound.bpm`): a plugin's analyzers never share a field name, so which one filled it is left
/// out. Aligned with the details above, or with the longest name; each shown as its analyzer
/// says, else as it is.
pub fn show_fields(fields: &PluginsFields) {
    let host = plugins::host().ok();
    let named: Vec<(String, String)> = fields
        .iter()
        .flat_map(|(plugin, analyzers)| {
            analyzers.values().flatten().map(move |(n, v)| {
                let shown = match host.and_then(|p| p.display(plugin, n)) {
                    Some(hint) => hint.show(v),
                    None => cell(&serde_json::to_value(v).unwrap_or_default()),
                };
                (format!("{plugin}.{n}"), shown)
            })
        })
        .collect();
    let width = named.iter().map(|(name, _)| name.len()).max().unwrap_or(0).max(11);
    for (name, shown) in named {
        say!("  {name:<width$} {shown}");
    }
}
