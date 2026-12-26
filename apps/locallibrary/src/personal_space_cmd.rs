//! `locallibrary personal-space ...`: what's kept in the DJ's personal space, turning it (or one
//! kind of data) on and off, and syncing it.

use std::collections::BTreeSet;
use std::path::PathBuf;
use std::process::ExitCode;

use anyhow::Result;
use chrono::{DateTime, Utc};
use clap::{Args, Subcommand, ValueEnum};
use locallibrary::Vault;
use locallibrary::flags;
use locallibrary::personal_space::{self, Kind, NO_SPACES, Saved, Side, Skipped, SyncReport};

use crate::output::{Outcome, Output, dim, heading, ok, warn};

json_output! {
    "personal-space" => Status,
    "personal-space status" => Status,
    "personal-space on" => Status,
    "personal-space off" => Status,
    "personal-space sync" => crate::output::Checked<SyncReport>,
}

/// `personal-space`: with no subcommand, what it keeps.
#[derive(Args)]
pub struct PersonalSpaceArgs {
    #[command(subcommand)]
    command: Option<PersonalSpaceCommand>,
}

#[derive(Subcommand)]
enum PersonalSpaceCommand {
    /// What it keeps, and when it last synced (the default)
    Status,
    /// Keep your library data in your personal space: everything, or only the kinds named
    On {
        /// sets, settings, history, playlists, prep [default: all]
        #[arg(value_parser = parse_kind)]
        kinds: Vec<Kind>,
    },
    /// Stop keeping it there: everything, or only the kinds named. What's there stays
    Off {
        /// sets, settings, history, playlists, prep [default: all]
        #[arg(value_parser = parse_kind)]
        kinds: Vec<Kind>,
    },
    /// Bring this computer and your personal space up to date with each other
    Sync {
        /// Where both changed the same thing, keep this side's
        #[arg(long, value_enum)]
        keep: Option<KeepArg>,
    },
}

/// A kind named on the command line, refused as a usage error (exit 2) when it isn't one.
fn parse_kind(s: &str) -> std::result::Result<Kind, String> {
    Kind::parse(s).map_err(|e| e.to_string())
}

#[derive(Clone, Copy, ValueEnum)]
enum KeepArg {
    /// This computer's
    Here,
    /// The personal space's
    PersonalSpace,
}

pub const LONG_HELP: &str = "Your personal space is a private space on your Atmosphere account where locallibrary keeps
what follows you between computers: your sets with their notes, settings like the tracks
your profile hides, your play history, your playlists and your
tracks' cues and ratings. Only you and the Local Network apps you sign in to can read it. It's off
until you turn it on.

Examples:
  locallibrary personal-space on              keep all of it there
  locallibrary personal-space off settings    keep settings on this computer only
  locallibrary personal-space sync            bring both up to date
  locallibrary personal-space sync --keep personal-space   where both changed, keep the personal space's";

pub fn run(args: PersonalSpaceArgs, vault_path: &Option<PathBuf>, out: Output) -> Result<ExitCode> {
    match args.command.unwrap_or(PersonalSpaceCommand::Status) {
        PersonalSpaceCommand::Status => {
            let saved = crate::diff_cmd::read_or_empty(vault_path, Saved::load)?;
            let vault = crate::diff_cmd::existing_vault(vault_path)?;
            out.emit(&Status::of(vault.as_ref(), &saved), status);
        }
        PersonalSpaceCommand::On { kinds } => {
            let vault = crate::open_vault(vault_path)?;
            let saved = personal_space::turn(&vault, true, &kinds)?;
            out.emit(&Status::of(Some(&vault), &saved), status);
        }
        PersonalSpaceCommand::Off { kinds } => {
            let vault = crate::open_vault(vault_path)?;
            let saved = personal_space::turn(&vault, false, &kinds)?;
            out.emit(&Status::of(Some(&vault), &saved), status);
        }
        PersonalSpaceCommand::Sync { keep } => {
            let prefer = keep.map(|k| match k {
                KeepArg::Here => Side::Here,
                KeepArg::PersonalSpace => Side::PersonalSpace,
            });
            let report = personal_space::sync(&crate::open_vault(vault_path)?, prefer)?;
            // Turned off, a server without spaces and up to date all move nothing.
            let moved_nothing = report.pulled.is_empty() && report.pushed.is_empty();
            let outcome = if !report.conflicts.is_empty() {
                Outcome::Conflict
            } else if moved_nothing {
                Outcome::NothingToDo
            } else {
                Outcome::Applied
            };
            return Ok(out.report(&report, outcome, synced));
        }
    }
    Ok(ExitCode::SUCCESS)
}

/// What `personal-space` says of it: never the copies a sync keeps, which hold everything synced.
#[derive(serde::Serialize, schemars::JsonSchema)]
struct Status {
    /// The release flag is on for this account.
    available: bool,
    /// The DJ turned it on.
    on: bool,
    /// The kinds kept on this computer only.
    off: BTreeSet<Kind>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(with = "loclib_model::timestamp::OptionalTimestamp")]
    synced_at: Option<DateTime<Utc>>,
}

impl Status {
    fn of(vault: Option<&Vault>, saved: &Saved) -> Status {
        Status {
            available: vault.is_some_and(|s| flags::check(s.root(), flags::keys::ATMOSPHERE_PERSONAL_SPACE)),
            on: saved.on,
            off: saved.off.clone(),
            synced_at: saved.synced_at,
        }
    }
}

fn status(s: &Status) {
    heading("Personal space");
    if !s.available {
        println!("  {}", dim("Not available to this account yet."));
    }
    if !s.on {
        println!(
            "  Off. `locallibrary personal-space on` keeps your sets, settings, history, playlists and prep there."
        );
        return;
    }
    for kind in Kind::ALL {
        let state = if s.off.contains(&kind) { "this computer only" } else { "kept there" };
        println!("  {:<10} {state}", kind.name());
    }
    match s.synced_at {
        Some(at) => println!("  {}", dim(format!("Last synced {}", locallibrary::local_time(at, "%-d %b %Y %H:%M")))),
        None => println!("  {}", dim("Not synced yet: `locallibrary personal-space sync`")),
    }
}

fn synced(r: &SyncReport) {
    match r.skipped {
        Some(Skipped::Off) => {
            return println!("The personal space is off. `locallibrary personal-space on` turns it on.");
        }
        Some(Skipped::NoSpaces) => return println!("{NO_SPACES}"),
        None => {}
    }
    let count = |moved: &[personal_space::Moved]| moved.len();
    if r.pulled.is_empty() && r.pushed.is_empty() && r.conflicts.is_empty() {
        ok("Up to date");
    } else {
        ok(format!("{} from your personal space, {} to it", count(&r.pulled), count(&r.pushed)));
    }
    for c in &r.conflicts {
        let what = if c.fields.is_empty() { "it".to_string() } else { c.fields.join(", ") };
        warn(format!("{} {}: both sides changed {what}", c.kind.name(), c.key));
    }
    if !r.conflicts.is_empty() {
        println!(
            "  {}",
            dim("Run `locallibrary personal-space sync --keep here` or `--keep personal-space` to choose.")
        );
    }
    for u in &r.unreadable {
        warn(format!("{u} (left as it is; a newer locallibrary may read it)"));
    }
    for l in &r.left_out {
        warn(format!("{l} (the personal space's copy stays; the next sync reads it again)"));
    }
}
