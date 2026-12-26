//! `locallibrary check`: are these drives ready for a set?

use std::path::PathBuf;
use std::process::ExitCode;

use anyhow::Result;
use clap::Args;
use console::style;
use locallibrary::api;
use locallibrary::check::{CheckItem, CheckOptions, CheckReport, Level, PlayersFrom};
use locallibrary::plugin::Fix;
use locallibrary::progress::Ctx;

use crate::output::{Outcome, Output, dim, heading};

json_output! {
    "check" => crate::output::Checked<CheckReport>,
}

/// How to give the models a check tests against, when none are given or remembered.
pub const PLAYERS_HINT: &str = "`--players` (or `locallibrary players set <MODEL>...`) checks the models you play on";

#[derive(Args)]
#[command(after_long_help = "Examples:
  locallibrary check --players CDJ-3000X,CDJ-2000NXS2
  locallibrary check SD --verbose            the tracks a player won't load
  locallibrary check Home --audio            also decode every file's end (slow)")]
pub struct CheckArgs {
    /// The drives you're taking (an export's name: its mounted drives); the first is the one the
    /// others must match [default: the mounted drives of one export]
    drives: Vec<String>,
    /// Player models to check the drives against, e.g. CDJ-2000NXS2,CDJ-3000X (repeatable or comma-separated)
    /// [default: the ones `locallibrary players set` remembered]
    #[arg(long, value_delimiter = ',')]
    players: Vec<String>,
    /// List the tracks each player won't load (and, with --audio, the files with problems)
    #[arg(long, short)]
    verbose: bool,
    /// Also open every audio file and decode its end, to find files cut short by an interrupted
    /// copy (reads a little of every file: slow on a big drive)
    #[arg(long)]
    audio: bool,
}

/// Exits with 4 when there are problems, so scripts can gate on it.
pub fn run(args: CheckArgs, vault: &Option<PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let drives = crate::jobs_cmd::drives_or_group(args.drives, vault, None)?;
    let vault = crate::diff_cmd::existing_vault(vault)?;
    let options = CheckOptions { players: args.players, audio: args.audio };
    let req = api::CheckRequest { drives, options };
    let report = api::check(vault.as_ref(), &req, ctx)?;
    let outcome = Outcome::checked(!report.ok());
    out.page();
    Ok(out.report(&report, outcome, |r| render(r, args.verbose)))
}

/// A finding on a line of its own, and the command line that fixes it, when a plugin's check
/// says.
pub(crate) fn item(i: &CheckItem) {
    let mark = match i.level {
        Level::Info => style("✓").green().bold(),
        Level::Warning => style("!").yellow().bold(),
        Level::Problem => style("✗").red().bold(),
    };
    say!("  {mark} {:<13} {}", dim(&i.check), i.message);
    if let (Some(Fix::Plugin(fix)), Ok(plugins)) = (&i.fix, crate::plugins::host()) {
        crate::output::hint_at(
            "                  ",
            format!("fix with `{}`", crate::plugin_cmd::fix_line(plugins, fix, &i.root.to_string_lossy())),
        );
    }
}

pub(crate) fn render(r: &CheckReport, verbose: bool) {
    // A heading for each drive, by where it's mounted: two can have one name.
    let mut drive = None;
    let mut unlisted = 0;
    for i in &r.items {
        if drive != Some(&i.root) {
            heading(&i.drive);
            drive = Some(&i.root);
            if let Some(p) = r.players.iter().find(|p| p.drive == i.drive).filter(|p| p.from != PlayersFrom::Given) {
                let from = match (p.from, &p.export) {
                    (PlayersFrom::Export, Some(l)) => format!("remembered for {l}"),
                    (PlayersFrom::Export, None) => "remembered for its export".into(),
                    _ => "remembered".into(),
                };
                if !p.models.is_empty() {
                    say!("  {}", dim(format!("players: {} ({from})", p.models.join(", "))));
                }
            }
        }
        // Without models, a players warning says how to give some on the command line.
        let unknown = r.players.iter().any(|p| p.drive == i.drive && p.from == PlayersFrom::None);
        match i.check == "players" && unknown {
            true => {
                let mut i = i.clone();
                i.finding.message += &format!("; {PLAYERS_HINT}");
                item(&i);
            }
            false => item(i),
        }
        let same = |drive: &str, message: &str| drive == i.drive && message == i.message;
        let loudness = r.loudness.iter().find(|l| i.check == "loudness" && l.drive == i.drive);
        let lines: Vec<(String, String)> = match (
            r.unloadable.iter().find(|u| same(&u.drive, &u.message)),
            r.audio.iter().find(|a| same(&a.drive, &a.message)),
            loudness,
        ) {
            (Some(u), ..) => u.tracks.iter().map(|t| (t.name.clone(), t.file_path.clone())).collect(),
            (None, Some(a), _) => a
                .files
                .iter()
                .map(|f| (f.track.name.clone(), format!("{}  {}", f.problem, f.track.file_path)))
                .collect(),
            (None, None, Some(l)) => l
                .tracks
                .iter()
                .map(|f| {
                    let lufs = f.integrated_lufs.map_or("silent".into(), |l| format!("{l:.1} LUFS"));
                    let detail = format!("{lufs}, {:+.1} dBTP, {} clipped run(s)", f.true_peak_dbtp, f.clipped_runs);
                    (f.track.name.clone(), detail)
                })
                .collect(),
            (None, None, None) => continue,
        };
        if !verbose {
            unlisted += 1;
            continue;
        }
        for (name, detail) in lines {
            say!("{:>18}{name}  {}", "", dim(detail));
        }
    }
    say!();
    if unlisted > 0 {
        crate::output::hint("--verbose lists the tracks.");
    }
    if r.unloadable.iter().any(|u| u.transcodable) {
        crate::output::hint(
            "`locallibrary pack <export> <drive> --playlist <set> --transcode` packs lossless tracks the players \
             can't play as copies they can.",
        );
    }
    match (r.problems, r.warnings) {
        (0, 0) => say!("{}", style("Ready.").green().bold()),
        (0, w) => say!("{} {}", style("Ready,").green().bold(), format_args!("with {w} warning(s).")),
        (p, w) => say!("{} {}", style(format!("{p} problem(s)")).red().bold(), dim(format!("and {w} warning(s)"))),
    }
}
