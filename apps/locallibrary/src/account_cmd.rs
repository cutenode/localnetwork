//! `locallibrary account`: the accounts the vault keeps. With no arguments, the DJ account (an
//! Atmosphere account, see [`atmosphere`]) then every other; `account TYPE sign-in` signs in to
//! one through an account plugin, and `account TYPE:NAME status|sign-out|restore` shows one, signs
//! out of it or gives plugins back their access to it (see [`accounts`], [`restoring`]).
//! [`access`] gives plugins access to them, and [`asking`] asks in the terminal when a plugin
//! wants more of one.

pub mod access;
mod accounts;
pub mod asking;
#[cfg(feature = "account")]
mod atmosphere;
mod restoring;

use std::path::PathBuf;
use std::process::ExitCode;

use anyhow::Result;
use clap::Args;
#[cfg(feature = "account")]
use locallibrary::Vault;
use locallibrary::plugin::Accounts;
use locallibrary::progress::Ctx;
use serde::Serialize;

#[cfg(feature = "tui")]
pub use accounts::{getting_keys, signing_out};
#[cfg(feature = "account")]
pub use atmosphere::{again, again_request, host, sign_in_again};

use crate::output::Output;
use crate::plugins;

json_output! {
    "account" => Listing
        | locallibrary::plugin::Accounts
        | crate::output::Envelope<(), locallibrary::plugin::AccountSignedIn>
        | crate::output::Envelope<(), Vec<locallibrary::plugin::Access>>
        | crate::output::Envelope<(), locallibrary::plugin::AccountSignedOut>
        | crate::output::Envelope<(), locallibrary::plugin::AutoRestore>,
}

#[derive(Args)]
#[command(args_conflicts_with_subcommands = true)]
pub struct AccountArgs {
    #[cfg(feature = "account")]
    #[command(subcommand)]
    command: Option<atmosphere::AccountCommand>,
    /// An account type to sign in to (`google`), or an account, as TYPE:NAME (or TYPE:SUBJECT)
    #[arg(value_name = "TARGET")]
    target: Option<String>,
    /// What to do with it [default: status]
    #[arg(value_enum, requires = "target")]
    action: Option<accounts::Action>,
    #[command(flatten)]
    sign_in: accounts::SignInArgs,
    /// Automatically Restore Access: signing in to the account (TARGET, as TYPE:NAME), or to any
    /// without a setting of its own, gives plugins back their access to it without asking
    #[arg(long, value_name = "on|off", conflicts_with = "action", value_parser = clap::builder::BoolishValueParser::new())]
    restore_automatically: Option<bool>,
}

/// What `account` lists: the DJ account as `account status` says it, then the others.
#[derive(Serialize, schemars::JsonSchema)]
struct Listing {
    #[cfg(feature = "account")]
    #[serde(flatten)]
    dj: locallibrary::api::AccountStatus,
    #[serde(flatten)]
    accounts: Accounts,
}

pub fn run(args: AccountArgs, vault: &Option<PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    #[cfg(feature = "account")]
    if let Some(command) = args.command {
        return atmosphere::run(command, vault, out, ctx);
    }
    if let Some(on) = args.restore_automatically {
        return accounts::restore_automatically(args.target.as_deref(), on, vault, out);
    }
    if let Some(target) = args.target {
        let action = args.action.unwrap_or(accounts::Action::Status);
        return accounts::run(&target, action, args.sign_in, vault, out, ctx);
    }
    let plugins = plugins::host()?;
    let kept = crate::diff_cmd::existing_vault(vault)?.map(|s| plugins.accounts_and_accesses(&s)).transpose()?;
    #[cfg(feature = "account")]
    let dj = locallibrary::api::account_status(&vault.clone().unwrap_or_else(Vault::default_root))?;
    let listing = Listing {
        #[cfg(feature = "account")]
        dj,
        accounts: kept.unwrap_or_default(),
    };
    out.emit(&listing, |l| {
        #[cfg(feature = "account")]
        atmosphere::render_status(&l.dj);
        accounts::list(plugins, &l.accounts);
    });
    Ok(ExitCode::SUCCESS)
}
