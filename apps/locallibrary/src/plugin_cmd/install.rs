//! `plugin install` and `plugin remove`: a plugin locallibrary doesn't ship, installed on this
//! computer from its release's direct link (ADR 0008), and taken away again.

use std::process::ExitCode;

use anyhow::Result;
use locallibrary::Error;
use locallibrary::atmosphere::release;
use loclib_plugin::{AccountNeed, Manifest, NetLimit};
use serde::Serialize;

use crate::output::{Outcome, Output, dim, ok, summary};
use crate::plugins::{self, CapabilityInfo, install};

json_output! {
    "plugin install" => crate::output::Envelope<Plan, Installed>,
    "plugin remove" => crate::output::Envelope<crate::output::OneStep, Removed>,
}

/// What every install says first: nobody has checked what the plugin does.
const NOT_REVIEWED: &str =
    "nobody has reviewed this plugin: it runs as you, outside any sandbox, and can do anything you can";

/// What `plugin install` would do: the plugin, and everything it asks for.
#[derive(Serialize, schemars::JsonSchema)]
struct Plan {
    summary: Vec<String>,
    warnings: Vec<String>,
    capabilities: Vec<CapabilityInfo>,
    accounts: Vec<AccountNeed>,
    net: Vec<NetLimit>,
}

/// What it installed.
#[derive(Serialize, schemars::JsonSchema)]
struct Installed {
    id: String,
    version: String,
    release: String,
    /// The CID its program was checked against: none for an account plugin, which has none.
    program: Option<String>,
}

/// Installs the plugin the release at `link` carries, once the user agrees to what it asks for:
/// its program for this computer, checked against the release's CID, in place of the one installed
/// with its id, if one is. One that couldn't run (its manifest by a third party's rules, beside the
/// plugins locallibrary ships and the others installed, or with no program for this computer)
/// isn't installed.
pub fn install(link: &str, out: Output) -> Result<ExitCode> {
    let release = release::read(link)?;
    let m = Manifest::parse(&release.manifest.to_string())
        .map_err(|e| Error::Invalid(format!("the release's manifest: {e}")))?;
    let mut problems = locallibrary::plugin::third_party_problems(&m);
    problems.extend(plugins::unfit_beside_others(&m));
    if m.version != release.version {
        problems.push(format!("the release is version {}, but its manifest says {}", release.version, m.version));
    }
    let program = (!m.is_account_plugin()).then(|| release.program_here());
    if program == Some(None) {
        let (os, arch) = (std::env::consts::OS, release::arch_named(std::env::consts::ARCH));
        problems.push(format!("the release has no program for this computer ({os}, {arch})"));
    }
    if !problems.is_empty() {
        return Err(Error::Invalid(format!("the {} plugin can't be installed: {}", m.id, problems.join("; "))).into());
    }
    let program = program.flatten();
    let replaces = install::all().into_iter().find(|(id, _)| *id == m.id).and_then(|(_, i)| i.ok());
    let replacing = replaces.map(|i| format!(", in place of {}", i.manifest.version)).unwrap_or_default();
    let plan = Plan {
        summary: vec![format!("install the {} plugin {} from {}{replacing}", m.id, m.version, release.uri)],
        warnings: vec![NOT_REVIEWED.into()],
        capabilities: CapabilityInfo::all(&m),
        accounts: m.accounts.clone(),
        net: m.net.clone(),
    };
    if !out.json {
        show(&plan);
    }
    if let Some(o) = out.decide(false, &format!("install the {} plugin?", m.id)) {
        return Ok(out.not_applied(&plan, o));
    }
    let bytes = program.map(|p| release::download(&release.did, p)).transpose()?;
    let record = install::Record {
        release: release.uri.clone(),
        program: program.map(|p| p.cid.clone()),
        manifest: release.manifest.clone(),
    };
    install::write(&m.id, &record, bytes.as_deref())?;
    let report = Installed { id: m.id, version: m.version, release: release.uri, program: record.program };
    Ok(out.applied(&plan, &report, Outcome::Applied, || {
        ok(format!("installed the {} plugin {}", report.id, report.version));
    }))
}

/// The plan as the terminal shows it, before asking: what it is, that nobody has reviewed it, and
/// what it asks for, each with its reason.
fn show(plan: &Plan) {
    summary(&plan.summary, &plan.warnings);
    if plan.capabilities.is_empty() && plan.accounts.is_empty() {
        say!("  {}", dim("it asks for no capabilities"));
    }
    for capability in &plan.capabilities {
        say!("  {} {}  {}", dim(capability.may()), capability.means, dim(&capability.reason));
    }
    for need in &plan.accounts {
        say!("  {} {} accounts ({})  {}", dim("asks for"), need.name, need.scopes.join(", "), dim(&need.reason));
    }
    for limit in &plan.net {
        say!("  {} {}  {}", dim("limits itself to"), plugins::rate(limit), dim(&limit.reason));
    }
}

/// Removes the plugin `id` installed on this computer: its settings and its access to your
/// accounts stay in the vault, for when it's installed again.
pub fn remove(id: &str, out: Output) -> Result<ExitCode> {
    if plugins::ships(id) {
        return Err(Error::Invalid(format!("the {id} plugin is one locallibrary ships: it can't be removed")).into());
    }
    if !install::all().iter().any(|(installed, _)| installed == id) {
        return Err(Error::NotFound(format!("an installed plugin {id:?} (`plugin list` shows them)")).into());
    }
    out.one_step(
        &format!("remove the {id} plugin"),
        &format!("remove the {id} plugin?"),
        || {
            install::remove(id)?;
            Ok(Removed { id: id.into() })
        },
        |_| ok(format!("removed the {id} plugin")),
    )
}

/// What `plugin remove` removed.
#[derive(Serialize, schemars::JsonSchema)]
struct Removed {
    id: String,
}
