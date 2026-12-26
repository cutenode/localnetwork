//! `locallibrary watch`: save drives into the vault as they're plugged in. Plugins are told of
//! what it notices and does, and their services run while it does (not with `--once`); what they
//! tell the user is said here, and what they suggest is kept for the player to offer.

use std::path::PathBuf;
use std::process::ExitCode;
use std::time::Duration;

use anyhow::Result;
use clap::Args;
use console::style;
use locallibrary::api::{Notice, PluginEvent, WatchAction, WatchOptions, Watched, Watching};
use locallibrary::plugin::{PluginNotice, keep_suggested};
use locallibrary::progress::Ctx;
use locallibrary::watch::WatchEvent;
use locallibrary::{Error, Vault};
use serde::Serialize;

use crate::autostart;
use crate::output::{Output, dim, ok, with_schema};
use crate::plugins;

json_output! {
    "watch" => WatchEvent | WatchAction | Notice | crate::output::Envelope<(), WatchInstalled>
        | crate::output::Envelope<(), WatchUninstalled>,
}

/// What `watch --install` did (and `setup`, offering it): where the agent was written, and what
/// it runs.
#[derive(Serialize, schemars::JsonSchema)]
pub struct WatchInstalled {
    pub installed: PathBuf,
    /// The arguments it runs this executable with.
    pub command: Vec<String>,
}

/// What `watch --uninstall` did: the agent it removed, `null` when there wasn't one.
#[derive(Serialize, schemars::JsonSchema)]
pub struct WatchUninstalled {
    pub uninstalled: Option<PathBuf>,
}

#[derive(Args)]
#[command(after_long_help = "Examples:
  locallibrary watch                       say which drives hold changes the vault lacks
  locallibrary watch --pull --sync-group   pull them, then sync the rest of their group
  locallibrary watch --pull --once         look at what's plugged in now, then stop
  locallibrary watch --install             pull drives as they're plugged in and sync the rest of their
                                           group, whenever you're logged in")]
pub struct WatchArgs {
    /// Pull drives holding changes the vault lacks (without it, only say which)
    #[arg(long)]
    pull: bool,
    /// Then sync the export's other mounted drives (its drive group) from the drive, when it's the
    /// newest with confidence
    #[arg(long)]
    sync_group: bool,
    /// Look at the drives mounted now (once they've settled), then stop
    #[arg(long)]
    once: bool,
    /// Seconds a drive must go unchanged before it's looked at (it may still be being written)
    #[arg(long, value_name = "SECS", default_value_t = SETTLE)]
    settle: u64,
    /// Run `watch --pull --sync-group` (with --settle as given) whenever you log in, starting now
    /// (macOS and Linux)
    #[arg(long, conflicts_with_all = ["once", "uninstall"])]
    install: bool,
    /// With --install: only pull, without syncing the rest of the group
    #[arg(long, requires = "install", conflicts_with = "sync_group")]
    no_sync_group: bool,
    /// Stop running it at log in, for this vault
    #[arg(long, conflicts_with_all = ["pull", "sync_group", "once"])]
    uninstall: bool,
}

pub const SETTLE: u64 = 5;

/// The arguments `watch --install` runs this executable with: `watch --pull --sync-group` (an
/// export's drives are clones of it, so one plugged in with changes brings the others up to
/// date), the vault when it's not the default, and the options given.
pub fn agent_args(vault: &Option<PathBuf>, no_sync_group: bool, settle: u64) -> Result<Vec<String>> {
    let mut args = Vec::new();
    if let Some(s) = vault {
        args.extend(["--vault".into(), std::path::absolute(s)?.display().to_string()]);
    }
    args.extend(["watch".into(), "--pull".into()]);
    if !no_sync_group {
        args.push("--sync-group".into());
    }
    if settle != SETTLE {
        args.extend(["--settle".into(), settle.to_string()]);
    }
    Ok(args)
}

/// `watch --install`, also offered by `setup`: says what it did. Where the agent was written.
pub fn install(args: &[String], out: Output) -> Result<PathBuf> {
    let (path, log) = autostart::install(args)?;
    if !out.json {
        // The uninstall names the vault the agent watches (the `--vault` before `watch`), or it
        // would stop the default vault's agent instead.
        let vault = args.iter().map(String::as_str).take_while(|a| *a != "watch");
        let stop = locallibrary::command_line::locallibrary(&vault.chain(["watch", "--uninstall"]).collect::<Vec<_>>());
        ok("Drives are now saved into the vault as they're plugged in, whenever you're logged in");
        say!("  {}", dim(format!("log: {log}; `{stop}` stops it")));
    }
    Ok(path)
}

/// Runs until Ctrl-C (or, with `--once`, until the mounted drives have been looked at). With
/// `--json`, each event is one line of JSON.
pub fn run(args: WatchArgs, vault: &Option<PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    if args.install {
        let command = agent_args(vault, args.no_sync_group, args.settle)?;
        let path = install(&command, out)?;
        return Ok(out.done(&WatchInstalled { installed: path, command }, |_| {}));
    }
    if args.uninstall {
        let uninstalled = autostart::uninstall(vault)?;
        return Ok(out.done(&WatchUninstalled { uninstalled }, |u| match u.uninstalled {
            Some(_) => ok("Drives are no longer saved as they're plugged in"),
            None => say!("`watch` wasn't set to run at log in"),
        }));
    }
    let vault_root = vault.clone().unwrap_or_else(Vault::default_root);
    let options = WatchOptions { pull: args.pull, sync_set: args.sync_group, settle: Duration::from_secs(args.settle) };
    let mut watching = Watching::new(plugins::events::volume_watcher(), options);
    if !out.json && !args.once {
        say!(
            "{}",
            dim(format!(
                "Watching for drives ({}). Ctrl-C to stop.",
                if args.pull { "pulling them into the vault" } else { "--pull to save them in the vault" }
            ))
        );
    }
    let vault = Vault::open(&vault_root).ok();
    let kept = vault.clone();
    plugins::events::notices_to(Some(std::sync::Arc::new(move |n| told(out, kept.as_ref(), n))));
    if let (Ok(host), false) = (plugins::host(), args.once) {
        host.run_services(vault.as_ref());
    }
    let mut on = |w: Watched<'_>| {
        plugins::events::deliver(&match w {
            Watched::Seen(e) => Notice::Watch(e.clone()),
            Watched::Did(a) => Notice::Watched(a.clone()),
        });
        log(out, w);
    };
    let done = if args.once {
        watching.until_idle(&vault_root, ctx, &mut on)
    } else {
        watching.run(&vault_root, ctx, &|| false, &mut on)
    };
    match done {
        Ok(()) | Err(Error::Cancelled) => Ok(ExitCode::SUCCESS),
        Err(e) => Err(e.into()),
    }
}

fn log(out: Output, w: Watched<'_>) {
    if out.json {
        let line = match w {
            Watched::Seen(e) => serde_json::to_value(e),
            Watched::Did(a) => serde_json::to_value(a),
        };
        say!("{}", with_schema(line.expect("serialisable")));
        return;
    }
    let Some(text) = describe(w) else { return };
    let now = chrono::Local::now().format("%Y-%m-%d %H:%M:%S");
    say!("{} {text}", dim(now));
    if let Watched::Did(WatchAction::Pulled { history_lists, .. }) = w {
        crate::hints::new_sessions(history_lists.len());
    }
}

/// What a plugin tells the user while watching: said as an event is, and kept for the player to
/// offer when it suggests something (in `vault`).
fn told(out: Output, vault: Option<&Vault>, notice: PluginNotice) {
    if let Some(vault) = vault.filter(|_| notice.suggests.is_some())
        && let Err(e) = keep_suggested(vault, &notice)
    {
        say!("{}", dim(format!("{}'s suggestion wasn't kept: {e}", notice.plugin)));
    }
    if out.json {
        let line = serde_json::to_value(Notice::Plugin(PluginEvent::Notice(notice)));
        say!("{}", with_schema(line.expect("serialisable")));
        return;
    }
    let now = chrono::Local::now().format("%Y-%m-%d %H:%M:%S");
    let review = if notice.suggests.is_some() { " (the player offers to review it)" } else { "" };
    say!("{} {}: {}{review}", dim(now), notice.plugin, notice.message);
}

fn describe(w: Watched<'_>) -> Option<String> {
    let text = match w {
        Watched::Seen(WatchEvent::Attached(d)) => format!("{} plugged in", d.name),
        Watched::Seen(WatchEvent::Detached(d)) => format!("{} unplugged", d.name),
        Watched::Seen(_) => return None,
        Watched::Did(a) => {
            let name = &a.drive().name;
            match a {
                WatchAction::UpToDate { export: library, .. } => format!("{name}: the vault holds it ({library})"),
                WatchAction::Pending { export: library, history_lists, beside, .. } => format!(
                    "{name}: holds changes {library} lacks{}{}; --pull saves them",
                    lists(history_lists),
                    if *beside { " (back from a set: it would be saved beside the newest snapshot)" } else { "" }
                ),
                WatchAction::Pulled { export: library, snapshot, history_lists, beside, .. } => format!(
                    "{} {name}: pulled into {library} as snapshot {}{}{}",
                    style("✓").green().bold(),
                    snapshot.short_id,
                    lists(history_lists),
                    if *beside { ", beside the newest snapshot (back from a set)" } else { "" }
                ),
                WatchAction::Synced { targets, .. } => {
                    let each: Vec<String> = targets
                        .iter()
                        .map(|t| match &t.error {
                            None => t.name.clone(),
                            Some(e) => format!("{} (failed: {})", t.name, e.message),
                        })
                        .collect();
                    format!("{} {name}: synced to {}", style("✓").green().bold(), each.join(", "))
                }
                WatchAction::Waiting { reason, .. } => format!("{name}: waiting: {reason}"),
                WatchAction::Skipped { reason, .. } => format!("{name}: left alone: {reason}"),
                WatchAction::Failed { message, .. } => format!("{} {name}: {message}", style("error:").red().bold()),
            }
        }
    };
    Some(text)
}

fn lists(names: &[String]) -> String {
    match names.len() {
        0 => String::new(),
        1 => format!(" (new history list {})", names[0]),
        n => format!(" ({n} new history lists: {})", names.join(", ")),
    }
}

#[cfg(test)]
mod tests;
