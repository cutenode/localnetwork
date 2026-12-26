//! `plugin try`: whether a plugin locallibrary doesn't ship would run, given with
//! `--dev-plugin`.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::Arc;

use anyhow::Result;
use console::style;
use locallibrary::Error;
use locallibrary::api::RpcFailure;
use locallibrary::plugin::{Launch, Options, PluginSpec, Plugins, Reads, third_party_problems};
use locallibrary::progress::Ctx;
use loclib_plugin::{AccountNeed, NetLimit};
use serde::Serialize;
use serde_json::Value;

use crate::jobs_cmd::usage;
use crate::output::{Outcome, Output, dim, ok, warn};
use crate::plugins;

json_output! {
    "plugin try" => crate::output::Checked<Checked>,
}

/// What `plugin try` found.
#[derive(Serialize, schemars::JsonSchema)]
struct Checked {
    /// None when its manifest can't be read as one.
    id: Option<String>,
    version: Option<String>,
    /// What it asks to be able to do, and why it says it needs to.
    capabilities: Vec<plugins::CapabilityInfo>,
    /// The account types it asks for, with the scopes and why.
    accounts: Vec<AccountNeed>,
    /// How often it may ask each server, and whose rule that is.
    net: Vec<NetLimit>,
    /// The features it and locallibrary both have, once it has shaken hands: none when it hasn't.
    features: Vec<String>,
    /// What keeps it from running: none when it would.
    problems: Vec<String>,
    /// The manifest's keys this locallibrary doesn't know (`contributes.comands`): a newer one's,
    /// or typos. It runs without them.
    unknown: Vec<String>,
}

/// Checks the plugin `manifest` describes, run as `program` (its arguments after it), as
/// `--dev-plugin` would run it: its manifest by a third party's rules and beside the plugins
/// locallibrary ships, listing every rule it breaks, then the program started without a vault,
/// given nothing (every callback refused, see [`Options::isolated`]), to shake hands. An account
/// plugin is its manifest alone, which needs no program and nothing starts. Keys its manifest has
/// that locallibrary doesn't know are warnings, since a newer locallibrary's may be among them.
/// Exits with 4 when it wouldn't run, a manifest parse error (its syntax, or a capability there
/// isn't) included.
pub fn check(manifest: &Path, program: Vec<OsString>, out: Output) -> Result<ExitCode> {
    let m = match plugins::dev_manifest(manifest) {
        Ok(m) => m,
        Err(e @ Error::Parse { .. }) => {
            let checked = Checked {
                id: None,
                version: None,
                capabilities: Vec::new(),
                accounts: Vec::new(),
                net: Vec::new(),
                features: Vec::new(),
                problems: vec![e.to_string()],
                unknown: Vec::new(),
            };
            return Ok(out.report(&checked, Outcome::Problems, render));
        }
        Err(e) => return Err(e.into()),
    };
    let mut program = program.into_iter();
    let first = program.next().map(PathBuf::from);
    if first.is_none() && !m.is_account_plugin() {
        return Err(usage(format!(
            "the {} plugin runs a program: give it after the manifest (locallibrary plugin try {} ./my-plugin)",
            m.id,
            manifest.display()
        )));
    }
    let mut checked = Checked {
        id: Some(m.id.clone()),
        version: Some(m.version.clone()),
        capabilities: plugins::CapabilityInfo::all(&m),
        accounts: m.accounts.clone(),
        net: m.net.clone(),
        features: Vec::new(),
        problems: third_party_problems(&m),
        unknown: m.unknown().to_vec(),
    };
    checked.problems.extend(plugins::unfit_beside_others(&m));
    if checked.problems.is_empty() && !m.is_account_plugin() {
        let launch = Launch {
            program: plugins::dev_program(&first.expect("a plugin that isn't an account plugin has one")),
            args: program.collect(),
            env_remove: plugins::ENV_REMOVE.map(OsString::from).to_vec(),
        };
        let hosted = PluginSpec::third_party(m.clone(), launch)
            .and_then(|spec| Plugins::new(vec![spec], Arc::new(NoReads), options()))?;
        match hosted.start(&m.id) {
            Ok(features) => checked.features = features,
            Err(e) => checked.problems.push(e.to_string()),
        }
        hosted.shutdown();
    }
    let outcome = Outcome::checked(!checked.problems.is_empty());
    Ok(out.report(&checked, outcome, render))
}

fn render(c: &Checked) {
    if let (true, Some(id), Some(version)) = (c.problems.is_empty(), &c.id, &c.version) {
        ok(format!("the {id} plugin {version} would run"));
    }
    for problem in &c.problems {
        say!("{} {problem}", style("✗").red().bold());
    }
    for capability in &c.capabilities {
        say!("  {} {}  {}", dim(capability.may()), capability.means, dim(&capability.reason));
    }
    for need in &c.accounts {
        say!("  {} {} accounts ({})  {}", dim("asks for"), need.name, need.scopes.join(", "), dim(&need.reason));
    }
    for limit in &c.net {
        say!("  {} {}  {}", dim("limits itself to"), plugins::rate(limit), dim(&limit.reason));
    }
    for key in &c.unknown {
        warn(format!("{key} isn't a key this locallibrary knows (a newer one's, or a typo)"));
    }
    if !c.features.is_empty() {
        say!("  {} {}", dim("features"), c.features.join(", "));
    }
}

/// How the plugin being checked is hosted: given nothing, every callback refused.
fn options() -> Options {
    Options { isolated: true, ..Options::default() }
}

/// What a plugin being checked reads: nothing, as the host never asks (see [`Options::isolated`]).
struct NoReads;

impl Reads for NoReads {
    fn read(&self, method: &str, _: Value, _: &Ctx<'_>) -> std::result::Result<Value, RpcFailure> {
        Err(Error::Invalid(format!("`plugin try` gives a plugin nothing to read, {method} included")).into())
    }
}

#[cfg(test)]
mod tests;
