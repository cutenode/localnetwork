//! `locallibrary export ...`: the exports in the vault, their snapshot history, writing a
//! snapshot onto a drive (`push`) and pruning old snapshots.

use indexmap::IndexMap;
use std::path::PathBuf;
use std::process::ExitCode;

use anyhow::Result;
use clap::{Args, Subcommand};
use console::style;
use locallibrary::Vault;
use locallibrary::api::{self, ExportListing};
use locallibrary::local_time;
use locallibrary::progress::Ctx;

use crate::output::{self, Outcome, Output, dim};
use crate::{DRIVE_HELP, SyncFlags, render};

json_output! {
    "export" => Vec<ExportListing> | ExportLog,
    "export ls" => Vec<ExportListing>,
    "export log" => ExportLog,
    "export push" => output::Envelope<
        locallibrary::op::Planned<api::PushPreview, api::PushRequest>,
        locallibrary::sync::SyncReport,
    >,
    "export rename" => output::Envelope<output::OneStep, locallibrary::vault::ExportRecord>,
}

/// `export`: with no subcommand, the exports; with an export, its snapshot history.
#[derive(Args)]
#[command(args_conflicts_with_subcommands = true)]
pub struct ExportGroupArgs {
    #[command(subcommand)]
    command: Option<ExportGroupCommand>,
    /// An export whose snapshot history to show, as `export log` does [default: every export,
    /// as `export ls` lists them]
    #[arg(value_name = "EXPORT")]
    export: Option<String>,
}

#[derive(Subcommand)]
pub enum ExportGroupCommand {
    /// Every export: its snapshots, latest snapshot and drives
    #[command(visible_alias = "list")]
    Ls,
    /// Rename an export (drives and snapshots follow it)
    Rename {
        /// The export's name or id
        export: String,
        /// Its new name
        name: String,
    },
    /// Snapshot history of an export (or of every export), with labels
    Log(LogArgs),
    /// Write a stored snapshot (the export's latest by default) onto a drive
    #[command(after_long_help = PUSH_LONG_HELP)]
    Push(PushArgs),
    /// Remove old snapshots, keeping each export's latest, labelled ones, drives' last states
    /// and history lists; then free the files nothing uses (as `vault prune`)
    Prune(PruneArgs),
}

const PUSH_LONG_HELP: &str = "Examples:
  locallibrary export push BACKUP                          the latest snapshot of the drive's export
  locallibrary export push BACKUP --snapshot \"before NYE\"  a labelled snapshot
  locallibrary export push /Volumes/NEW -e Home --snapshot 3f9a2c";

/// `export log`.
#[derive(Args)]
pub struct LogArgs {
    /// Export name [default: all exports]
    export: Option<String>,
    /// Show at most this many snapshots of each export, newest first
    #[arg(long, short = 'n')]
    limit: Option<usize>,
}

/// `export push`.
#[derive(Args)]
pub struct PushArgs {
    #[arg(help = DRIVE_HELP)]
    drive: String,
    /// The export to write [default: the drive's]
    #[arg(long, short)]
    export: Option<String>,
    /// Snapshot id (prefix) or label to restore instead of the latest
    #[arg(long)]
    snapshot: Option<String>,
    /// Overwrite even if the drive holds changes the vault doesn't have
    #[arg(long)]
    force: bool,
    #[command(flatten)]
    opts: SyncFlags,
}

/// `export prune` and `vault prune`: at least one of the --keep-* flags says what to keep.
#[derive(Args)]
#[command(group(clap::ArgGroup::new("keep").required(true).multiple(true).args(["keep_last", "keep_daily", "keep_weekly"])))]
pub struct PruneArgs {
    /// Keep each export's newest N snapshots
    #[arg(long, value_name = "N")]
    keep_last: Option<usize>,
    /// Keep the newest snapshot of each of the last N days that have one
    #[arg(long, value_name = "N")]
    keep_daily: Option<usize>,
    /// Keep the newest snapshot of each of the last N weeks that have one
    #[arg(long, value_name = "N")]
    keep_weekly: Option<usize>,
    /// Only this export
    #[arg(long, short)]
    export: Option<String>,
    /// Show what would go without removing anything
    #[arg(long)]
    dry_run: bool,
}

impl PruneArgs {
    pub fn options(self) -> api::PruneOptions {
        let PruneArgs { keep_last, keep_daily, keep_weekly, export, dry_run } = self;
        api::PruneOptions { keep_last, keep_daily, keep_weekly, export, dry_run }
    }
}

pub fn run(args: ExportGroupArgs, vault_path: &Option<PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let command = match (args.command, args.export) {
        (Some(c), _) => c,
        (None, Some(export)) => {
            if crate::diff_cmd::read_or_empty(vault_path, |s| s.find_export(&export))?.is_none() {
                crate::help::mistyped_subcommand("export", &export, "export")?;
            }
            ExportGroupCommand::Log(LogArgs { export: Some(export), limit: None })
        }
        (None, None) => ExportGroupCommand::Ls,
    };
    match command {
        ExportGroupCommand::Ls => {
            let libs = crate::diff_cmd::read_or_empty(vault_path, api::exports_list)?;
            out.emit(&libs, |l| render_list(l));
        }
        ExportGroupCommand::Rename { export, name } => {
            let change = format!("rename the export {export:?} to {name:?}");
            let req = api::RenameExport { export: export.clone(), name };
            return out.one_step(
                &change,
                "Rename it?",
                || Ok(api::export_rename(&crate::diff_cmd::vault_to_read(vault_path)?, &req)?),
                |l| output::ok(format!("{export} is now {}", l.name)),
            );
        }
        ExportGroupCommand::Log(a) => return log(a, &crate::diff_cmd::vault_to_read(vault_path)?, out),
        ExportGroupCommand::Push(a) => return push(a, vault_path, out, ctx),
        ExportGroupCommand::Prune(a) => {
            return crate::vault_cmd::prune(&crate::diff_cmd::vault_to_read(vault_path)?, a.options(), out, ctx);
        }
    }
    Ok(ExitCode::SUCCESS)
}

/// `export log`: snapshot history.
pub fn log(a: LogArgs, vault: &Vault, out: Output) -> Result<ExitCode> {
    let libs = match a.export {
        Some(l) => vec![l],
        None => vault.exports()?.into_iter().map(|l| l.name).collect(),
    };
    let mut all = IndexMap::new();
    for l in libs {
        all.insert(l.clone(), api::history(vault, &api::HistoryRequest { export: l, limit: a.limit })?);
    }
    all.sort_unstable_keys();
    out.emit_paged(&ExportLog { exports: all }, |l| render::log(&l.exports));
    Ok(ExitCode::SUCCESS)
}

/// What `export log` prints. The snapshots are under a key of their own, as an export's name can
/// be anything, `schema` too.
#[derive(serde::Serialize, schemars::JsonSchema)]
struct ExportLog {
    /// Each export's snapshots, newest first, by its name.
    exports: IndexMap<String, Vec<locallibrary::vault::SnapshotInfo>>,
}

/// `export push`: a stored snapshot onto a drive.
pub fn push(a: PushArgs, vault_path: &Option<PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let PushArgs { drive, export, snapshot, force, opts } = a;
    let vault = crate::diff_cmd::vault_to_read(vault_path)?;
    let req = api::PushRequest {
        drive,
        export,
        snapshot,
        force,
        verify: opts.verify,
        keep_extra: opts.keep_extra,
        delete_first: opts.delete_first,
    };
    locallibrary::op::allow_measuring(out.will_decide(opts.dry_run));
    let preview = api::push_plan(&vault, &req, ctx)?;
    if preview.noop {
        let message = format!("drive already matches snapshot {}", preview.snapshot.short_id);
        return Ok(out.nothing(&preview, message));
    }
    if !out.json {
        say!(
            "Snapshot {} ({} tracks, {})",
            preview.snapshot.short_id,
            preview.snapshot.summary.tracks,
            local_time(preview.snapshot.created, "%Y-%m-%d %H:%M")
        );
        render::sync_plan(&preview.plan.plan);
        output::estimate(&preview.estimate);
    }
    if let Some(o) = out.decide(opts.dry_run, "Write this to the drive?") {
        return Ok(out.not_applied(&preview, o));
    }
    let report = preview.apply(Some(&vault), ctx)?;
    let code = out.applied(&preview, &report, Outcome::Applied, || render::sync_report(&report));
    if opts.eject {
        crate::drive_cmd::eject_after(vault_path, vec![req.drive], out);
    }
    Ok(code)
}

fn render_list(libs: &[ExportListing]) {
    if libs.is_empty() {
        say!("The vault has no exports yet. Snapshot a drive with `locallibrary pull <drive>`.");
    }
    for l in libs {
        let head = match &l.head {
            Some(h) => format!("latest {} ({})", h.short_id, local_time(h.created, "%Y-%m-%d %H:%M")),
            None => "no snapshots".into(),
        };
        say!("{}  {}", style(&l.name).bold(), dim(format!("{} snapshot(s), {head}", l.snapshots)));
        if !l.drives.is_empty() {
            say!("  {}", dim(format!("drives: {}", l.drives.join(", "))));
        }
    }
}
