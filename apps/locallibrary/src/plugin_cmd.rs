//! `plugin`: the plugins locallibrary has, their settings and access to your accounts, which
//! analyzer each field role is read from, which checks run and when a provider's candidate is chosen for the user,
//! whether a plugin it doesn't ship would run (`plugin try`), and installing one from its release
//! (`plugin install`, `plugin remove`);
//! `analyze`, running their analyzers on a drive's tracks; `art fetch` and `track fetch`, what
//! their providers find; `library import`, what their importers read; their panels under `track show`'s
//! details; and the commands and operations they add to the command line (`locallibrary <plugin>
//! <name>`, or the place a manifest gives one, `playlist import`), whose flags come from their
//! params' JSON Schemas.

mod analyze;
mod checks;
pub(crate) mod choose;
mod contributed;
mod dev;
mod fetch;
mod import;
#[cfg(feature = "account")]
mod install;
mod listing;
mod panels;
pub(crate) mod view;

use std::ffi::OsString;
use std::path::PathBuf;
use std::process::ExitCode;

use anyhow::Result;
use clap::{Args, Subcommand};
use locallibrary::plugin::CheckChange;

use crate::output::Output;
use crate::plugins::{self, Described, Listed};

pub use analyze::{AnalyzeArgs, analyze, fields, show_fields};
pub use checks::fix_line;
#[cfg(test)]
pub use contributed::Printed;
pub use contributed::{Contributed, add_to, options, run_contributed, take};
pub use fetch::{FetchArgs, fetch};
pub use import::{ImportArgs, import};
pub use panels::{Rendered, panels, show_panels};

json_output! {
    "plugin" => Vec<Listed>,
    "plugin list" => Vec<Listed>,
    "plugin info" => Described,
    "plugin serve" => crate::cli_schema::NoDocument,
}

#[derive(Args)]
pub struct PluginArgs {
    #[command(subcommand)]
    command: Option<PluginCommand>,
}

#[derive(Subcommand)]
enum PluginCommand {
    /// The plugins locallibrary has: what each may do, and what it adds (the default)
    #[command(visible_alias = "ls")]
    List,
    /// One plugin in full: what it may do, its commands, operations, analyzers, export and import
    /// formats and settings
    Info {
        /// The plugin's id
        plugin: String,
    },
    /// A plugin's settings: show them, set one (KEY VALUE, or a secret: KEY --secret), or put
    /// one back to its default (KEY --reset)
    Settings {
        /// The plugin's id
        plugin: String,
        /// The setting [default: every one]
        key: Option<String>,
        /// Its new value
        #[arg(conflicts_with = "reset")]
        value: Option<String>,
        /// Put it back to its default (a secret: forget it)
        #[arg(long, requires = "key")]
        reset: bool,
        /// Set a secret (a password, a key), read from stdin without showing it: kept in the
        /// system's keychain, and never shown
        #[arg(long, requires = "key", conflicts_with_all = ["value", "reset"])]
        secret: bool,
    },
    /// A plugin's access to your accounts: show it, give it access to one (--give ACCOUNT), make
    /// an account its default for the account's type (--default ACCOUNT), or take its access to
    /// one away (--take-away ACCOUNT)
    Access {
        /// The plugin's id
        plugin: String,
        /// The account it uses for its type unless told otherwise, as TYPE:NAME, or its name or
        /// subject alone
        #[arg(long, value_name = "ACCOUNT")]
        default: Option<String>,
        /// The account to take its access to away
        #[arg(long, value_name = "ACCOUNT", conflicts_with = "default")]
        take_away: Option<String>,
        /// The account to give it access to: the scopes it needs, and those of --scope
        #[arg(long, value_name = "ACCOUNT", conflicts_with_all = ["default", "take_away"])]
        give: Option<String>,
        /// With --give: a scope it can do without to give it besides (repeatable)
        #[arg(long = "scope", value_name = "SCOPE", requires = "give")]
        scopes: Vec<String>,
    },
    /// Which analyzer each role is read from (a track's key, tempo and level, for doctor, the
    /// check before a set, ordering a set and `analyze --apply`; a published set's MusicBrainz
    /// IDs; the beat grid, phrases and waveform the player draws and `analyze --apply` writes, and
    /// the cover it shows):
    /// show them, choose one (ROLE PLUGIN.ANALYZER), read one from none (ROLE --none), or put one
    /// back to its default (ROLE --reset)
    Roles {
        /// The role (`key`, `bpm`, `loudness`..., `grid`, `phrases`, `waveform`, `cover`) [default:
        /// every one]
        role: Option<String>,
        /// The analyzer to read it from, as PLUGIN.ANALYZER (`sound.tempo-key-loudness`)
        #[arg(conflicts_with = "reset")]
        analyzer: Option<String>,
        /// Put it back to its default: the only analyzer with it, else the first plugin's
        #[arg(long, requires = "role")]
        reset: bool,
        /// Read it from no analyzer (`recording --none`: `sets publish` looks up no MusicBrainz
        /// IDs)
        #[arg(long, requires = "role", conflicts_with_all = ["analyzer", "reset"])]
        none: bool,
    },
    /// The plugins' checks (run with `check` and `doctor`) and guards (run before changes are
    /// made): show them, turn one on or off (CHECK --on, --off), have a guard stop changes it finds
    /// something about (--blocking, --no-blocking), put one back as it is by default (CHECK
    /// --reset), or give a check some seconds to answer (--timeout SECS, or --reset without CHECK)
    Checks {
        /// The check, as PLUGIN.CHECK (`echo.untitled`) [default: every one]
        check: Option<String>,
        /// Run it
        #[arg(long, requires = "check", conflicts_with = "off")]
        on: bool,
        /// Don't run it
        #[arg(long, requires = "check")]
        off: bool,
        /// A guard: stop changes it finds a warning or a problem about (it only warns otherwise)
        #[arg(long, requires = "check", conflicts_with = "no_blocking")]
        blocking: bool,
        /// A guard: only warn about changes
        #[arg(long, requires = "check")]
        no_blocking: bool,
        /// How long a check has to answer, in seconds (at most 3600), before it's stopped [default: 10]
        #[arg(long, value_name = "SECS", conflicts_with_all = ["check", "reset"])]
        timeout: Option<f64>,
        /// Put the check back as it is by default (without CHECK: the timeout)
        #[arg(long, conflicts_with_all = ["on", "off", "blocking", "no_blocking"])]
        reset: bool,
    },
    /// The providers (what `art fetch` and `track fetch` ask), and the score a candidate alone
    /// scoring it or more is chosen for you with (none by default): show them, set it
    /// (--auto-pick SCORE), or choose none again (--reset)
    Providers {
        /// 0 to 1 (more than 1: never choose for you)
        #[arg(long, value_name = "SCORE", conflicts_with = "reset")]
        auto_pick: Option<f64>,
        /// Choose none for you again, as by default
        #[arg(long)]
        reset: bool,
    },
    /// Install a plugin locallibrary doesn't ship from its release's link, once you agree to what
    /// it asks for: nobody has reviewed it, and it runs as you
    #[cfg(feature = "account")]
    #[command(after_long_help = "Example:
  locallibrary plugin install at://alice.example.com/software.release.version/my-plugin:1.0.0

Publishing one: https://github.com/cutenode/localnetwork/blob/main/apps/locallibrary/docs/plugins.md#installing-one")]
    Install {
        /// The release's link: at://ACCOUNT/software.release.version/KEY
        link: String,
    },
    /// Remove a plugin you installed (its settings stay in the vault)
    #[cfg(feature = "account")]
    #[command(visible_alias = "uninstall")]
    Remove {
        /// The plugin's id
        plugin: String,
    },
    /// For plugin authors: whether a plugin locallibrary doesn't ship would run with --dev-plugin:
    /// its manifest by a third party's rules (every rule it breaks), and the program speaking the
    /// protocol and describing itself as its manifest does, given nothing to read, fetch or sign in
    /// with (exit status 4 when it wouldn't)
    #[command(
        alias = "check",
        after_long_help = "The program is given as --dev-plugin takes it, a path from the folder you run \
locallibrary in, or after -- with its arguments (which --dev-plugin can't give it: wrap them in a script). An account \
plugin is its manifest alone, with no program.

Examples:
  locallibrary plugin try MANIFEST ./target/debug/my-plugin
  locallibrary plugin try MANIFEST -- python3 \"$PWD/plugin.py\" --verbose
  locallibrary plugin try ACCOUNT-MANIFEST

Writing one: https://github.com/cutenode/localnetwork/blob/main/apps/locallibrary/docs/plugins.md#writing-one"
    )]
    Try {
        /// The plugin's manifest (locallibrary-plugin.json)
        manifest: PathBuf,
        /// The program to run it with, as --dev-plugin takes it (an account plugin has none)
        program: Option<OsString>,
        /// The program and its arguments, after `--`
        #[arg(last = true, value_name = "PROGRAM ARGS")]
        args: Vec<OsString>,
    },
    /// Run a plugin, speaking its protocol over stdin and stdout: how locallibrary starts one
    #[command(hide = true)]
    Serve {
        /// The plugin's id
        plugin: String,
    },
}

impl PluginArgs {
    /// `plugin serve`: the plugin's protocol has stdout, and its host decides when it stops.
    pub fn serves(&self) -> bool {
        matches!(self.command, Some(PluginCommand::Serve { .. }))
    }
}

pub fn run(args: PluginArgs, vault_path: &Option<PathBuf>, out: Output) -> Result<ExitCode> {
    let plugins = plugins::host()?;
    match args.command.unwrap_or(PluginCommand::List) {
        PluginCommand::List => {
            let vault = crate::diff_cmd::existing_vault(vault_path)?;
            let listed: Vec<Listed> = plugins.manifests().map(|m| Listed::of(m, plugins, vault.as_ref())).collect();
            out.emit(&listed, |l| listing::list(l));
        }
        PluginCommand::Info { plugin } => {
            let vault = crate::diff_cmd::existing_vault(vault_path)?;
            out.emit(&Described::of(&plugin, plugins, vault.as_ref())?, listing::info);
        }
        PluginCommand::Settings { plugin, key, value, reset, secret } => {
            let change = listing::Change { value, reset, secret };
            return listing::settings(plugins, plugin, key, change, vault_path, out);
        }
        PluginCommand::Access { plugin, default, take_away, give, scopes } => {
            let change = crate::account_cmd::access::Change { default, take_away, give, scopes };
            return crate::account_cmd::access::access(&plugin, change, vault_path, out);
        }
        PluginCommand::Roles { role, analyzer, reset, none } => {
            return listing::roles(role, analyzer, reset, none, vault_path, out);
        }
        PluginCommand::Checks { check, on, off, blocking, no_blocking, timeout, reset } => {
            let either = |yes: bool, no: bool| (yes || no).then_some(yes);
            let check_change = CheckChange { on: either(on, off), blocking: either(blocking, no_blocking), reset };
            return checks::checks(plugins, checks::Change { check, check_change, timeout }, vault_path, out);
        }
        PluginCommand::Providers { auto_pick, reset } => {
            return listing::providers(plugins, auto_pick, reset, vault_path, out);
        }
        #[cfg(feature = "account")]
        PluginCommand::Install { link } => return install::install(&link, out),
        #[cfg(feature = "account")]
        PluginCommand::Remove { plugin } => return install::remove(&plugin, out),
        PluginCommand::Try { manifest, program, args } => {
            return dev::check(&manifest, program.into_iter().chain(args).collect(), out);
        }
        PluginCommand::Serve { plugin } => plugins::serve(&plugin)?,
    }
    Ok(ExitCode::SUCCESS)
}
