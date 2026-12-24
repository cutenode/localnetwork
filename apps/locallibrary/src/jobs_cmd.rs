//! The commands that run several steps as one plan: `refresh` (rekordbox just exported to a
//! drive), `prep` (the night before a set) and `setup` (the first run); and the drive or drives a
//! command means when it's given none.
//!
//! Each takes its parsed arguments, so where the commands sit in the command line can change
//! without touching this.

use indexmap::IndexMap;
use std::io::{IsTerminal, Write};
use std::path::PathBuf;
use std::process::ExitCode;

use anyhow::{Result, bail};
use clap::Args;
use console::style;
use locallibrary::Vault;
use locallibrary::api::{self, JobPlan, JobReport, StepKind};
use locallibrary::device::DeviceInfo;
use locallibrary::error::Reason;
use locallibrary::fleet::Role;
use locallibrary::op::{AnyPlanned, Planned};
use locallibrary::progress::{Ctx, Event, Progress, Scope};
use locallibrary::vault::ExportRecord;
use serde::Serialize;
use serde_json::Value;

use crate::autostart;
use crate::output::{self, Outcome, Output, dim};

json_output! {
    "refresh" => output::Envelope<Planned<JobPlan>, JobReport>,
    "prep" => output::Envelope<Planned<JobPlan>, JobReport>,
    "setup" => output::Envelope<(), SetupReport>,
}

// ---------------------------------------------------------------------------------------------
// Which drive
// ---------------------------------------------------------------------------------------------

/// A command line that doesn't say enough (which drive, which export). Exits with status 2, as
/// clap's own usage errors do.
#[derive(Debug)]
pub struct Usage(pub String);

impl std::fmt::Display for Usage {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Usage {}

pub fn usage(message: impl Into<String>) -> anyhow::Error {
    anyhow::Error::new(Usage(message.into()))
}

/// The library error `e` as a usage error, keeping it as the cause so `--json` still prints its
/// `reason`, `fields` and `actions` (which drives or exports to choose from).
pub fn usage_of(e: locallibrary::Error) -> anyhow::Error {
    let message = e.to_string();
    anyhow::Error::new(e).context(Usage(message))
}

/// Whether `e` is a [`Usage`] error.
pub fn is_usage(e: &anyhow::Error) -> bool {
    // One given as context ([`usage_of`]) isn't in the chain as itself.
    e.downcast_ref::<Usage>().is_some() || e.chain().any(|c| c.downcast_ref::<Usage>().is_some())
}

/// `drive`, or else the drive a command means when it's given none (the only mounted rekordbox
/// drive, or the lead clone of the one export whose drives are mounted). When that can't be
/// told, a usage error lists the mounted drives. `purpose` finishes "say which export or drive
/// to ...".
pub fn drive_or_default(drive: Option<String>, vault_path: &Option<PathBuf>, purpose: &str) -> Result<String> {
    drive_or(drive, vault_path, |vault| api::default_drive(vault, purpose))
}

/// `drive`, or else the one `pick` chooses (a usage error when it can't).
fn drive_or(
    drive: Option<String>,
    vault_path: &Option<PathBuf>,
    pick: impl FnOnce(Option<&Vault>) -> locallibrary::Result<locallibrary::device::Device>,
) -> Result<String> {
    if let Some(d) = drive {
        return Ok(d);
    }
    let vault = crate::diff_cmd::existing_vault(vault_path)?;
    match pick(vault.as_ref()) {
        Ok(d) => Ok(d.root().display().to_string()),
        Err(e) => Err(usage_of(e)),
    }
}

/// `drives`, an export's name meaning its mounted drives (see `api::expand_exports`), or else
/// the mounted drives of one export (its drive group). Archive and retired drives an export's
/// name would take are left out, and said so.
pub fn drives_or_group(drives: Vec<String>, vault_path: &Option<PathBuf>, export: Option<&str>) -> Result<Vec<String>> {
    let (drives, left_out) = match drives.is_empty() {
        true => {
            let vault = crate::diff_cmd::existing_vault(vault_path)?;
            let group = api::drive_group(vault.as_ref(), export).map_err(usage_of)?;
            (group.specs(), group.excluded)
        }
        false => api::expand_exports(&drives)?,
    };
    if let Some(w) = api::left_out(&left_out) {
        output::warn(w);
    }
    Ok(drives)
}

/// When there's no vault yet: one line on stderr suggesting `setup`.
pub fn suggest_setup(vault_path: &Option<PathBuf>, out: Output) {
    if out.json || out.quiet {
        return;
    }
    let root = vault_path.clone().unwrap_or_else(Vault::default_root);
    if !root.join("vault.json").exists() {
        eprintln!(
            "{} there's no locallibrary vault yet: `locallibrary setup` starts your library from the drives you have",
            style("tip:").cyan().bold()
        );
    }
}

/// `pull` with no drive: every mounted drive of one export, the newest export first, then
/// drives back from a set beside it.
pub fn pull_group(
    vault: &Vault,
    export: Option<String>,
    message: Option<String>,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<ExitCode> {
    let group = api::drive_group(Some(vault), export.as_deref()).map_err(usage_of)?;
    let req = api::PullGroupRequest { export: group.export.clone().or(export), message };
    let report = api::pull_group(vault, &req, ctx)?;
    if let Some(s) = &report.stopped
        && !report.did_anything()
    {
        bail!("{}", s.message);
    }
    let outcome = if report.stopped.is_some() { Outcome::Partial } else { Outcome::Applied };
    Ok(out.done_with(&report, outcome, |r| {
        for s in &r.steps {
            for l in &s.done {
                output::ok(l);
            }
            for w in &s.warnings {
                output::warn(w);
            }
        }
        if let Some(s) = &r.stopped {
            output::warn(format!("stopped: {}", s.message));
        }
        crate::hints::new_sessions(crate::hints::job_sessions(vault, r));
    }))
}

// ---------------------------------------------------------------------------------------------
// Showing and running a job
// ---------------------------------------------------------------------------------------------

/// Prints each step's title as it begins (`[2/5] Make the recorded edits again`), and passes
/// everything else on to the progress bars.
struct Headings<'a> {
    inner: &'a dyn Progress,
    titles: Vec<(&'static str, String)>,
    show: bool,
}

impl Progress for Headings<'_> {
    fn on_event(&self, event: &Event) {
        self.inner.on_event(event);
    }

    fn on_scoped_event(&self, scope: &Scope, event: &Event) {
        self.inner.on_scoped_event(scope, event);
    }

    fn on_step(&self, scope: &Scope) {
        if let (true, Some(step)) = (self.show, scope.step) {
            let title = self.titles.iter().find(|(id, _)| *id == step.id).map_or(step.id, |(_, t)| t.as_str());
            eprintln!("{} {title}", style(format!("[{}/{}]", step.index, step.total)).cyan().bold());
        }
        self.inner.on_step(scope);
    }
}

fn render_plan(heading: &str, plan: &Planned<JobPlan>) {
    output::heading(heading);
    let mut n = 0;
    for s in &plan.steps {
        if !s.runs {
            say!("{}", dim(format!("-  {}: {}", s.title, s.reason.as_deref().unwrap_or("not needed"))));
            continue;
        }
        n += 1;
        say!("{} {}", style(format!("{n}.")).cyan().bold(), s.title);
        for l in &s.summary {
            say!("   {} {l}", style("•").cyan());
        }
    }
    for w in &plan.warnings {
        output::warn(w);
    }
}

fn title_of(plan: &JobPlan, step: &str) -> String {
    plan.steps.iter().find(|s| s.step.id() == step).map_or_else(|| step.to_string(), |s| s.title.clone())
}

fn render_report(plan: &JobPlan, r: &JobReport, vault: &Vault, verbose: bool) {
    for s in &r.steps {
        if s.step == StepKind::Check {
            continue;
        }
        for l in &s.done {
            output::ok(l);
        }
        for w in &s.warnings {
            output::warn(w);
        }
    }
    crate::hints::new_sessions(crate::hints::job_sessions(vault, r));
    if let Some(c) = &r.check {
        say!();
        crate::check_cmd::render(c, verbose);
    }
    if let Some(s) = &r.stopped {
        output::warn(format!("stopped at \"{}\": {}", title_of(plan, &s.step), s.message));
        output::hint(
            "The steps before it stay done; `locallibrary undo <drive>` takes back the last change to a drive.",
        );
    } else if r.problems {
        output::hint("The drives stay mounted: sort out the problems above, then run this again.");
    }
}

/// How a job is shown.
struct Shown<'a> {
    /// Titles the plan.
    heading: &'a str,
    /// Said when no step runs.
    nothing: &'a str,
    dry_run: bool,
    /// The check lists the tracks a player won't load.
    verbose: bool,
    /// Said under the plan.
    hint: Option<&'a str>,
}

/// Show the plan, ask, apply, report.
fn run_job(plan: Planned<JobPlan>, vault: &Vault, shown: Shown<'_>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let Shown { heading, nothing, dry_run, verbose, hint } = shown;
    if !out.json {
        render_plan(heading, &plan);
        hint.into_iter().for_each(output::hint);
    }
    if plan.noop {
        return Ok(out.nothing(&plan, nothing));
    }
    if let Some(o) = out.decide(dry_run, "Go ahead?") {
        return Ok(out.not_applied(&plan, o));
    }
    let titles = plan.steps.iter().map(|s| (s.step.id(), s.title.clone())).collect();
    let headings = Headings { inner: ctx.progress, titles, show: !out.json && !out.quiet };
    let report = plan.apply(Some(vault), &Ctx::new(&headings, ctx.cancel.clone()))?;
    if let Some(s) = &report.stopped
        && !report.did_anything()
    {
        bail!("{}: {}", title_of(&plan, &s.step), s.message);
    }
    let outcome = match (&report.stopped, report.problems) {
        (Some(_), _) => Outcome::Partial,
        (None, true) => Outcome::Problems,
        (None, false) => Outcome::Applied,
    };
    Ok(out.applied(&plan, &report, outcome, || render_report(&plan, &report, vault, verbose)))
}

fn parse_step(s: &str) -> std::result::Result<StepKind, String> {
    StepKind::parse(s).map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------------------------
// refresh
// ---------------------------------------------------------------------------------------------

#[derive(Args)]
pub struct RefreshArgs {
    /// The drive rekordbox exported to (an export's name: its newest drive plugged in) [default:
    /// the only mounted rekordbox drive, else the one rekordbox exported over recorded edits on,
    /// else the newest drive of the one export plugged in]
    pub drive: Option<String>,
    /// Leave a step out: clean, replay, smart, player, settings, operations, pull or sync
    /// (repeatable or comma-separated)
    #[arg(long, value_name = "STEP", value_delimiter = ',', value_parser = parse_step)]
    pub skip: Vec<StepKind>,
    /// Then copy the drive onto the other mounted drives of its export, when it's the newest
    #[arg(long)]
    pub sync: bool,
    /// Also run a plugin's operation on the drive before it's saved: one quoted value, the
    /// operation then its params as KEY=VALUE, quoted as in a shell when one holds a space
    /// (repeatable: they run in the order given)
    #[arg(long, value_name = "'PLUGIN.OPERATION KEY=VALUE...'")]
    pub then: Vec<String>,
    /// Show the plan without changing anything
    #[arg(long)]
    pub dry_run: bool,
}

pub const REFRESH_HELP: &str = "Steps, each only when needed: remove rekordbox's demo samples (clean), make the \
recorded edits again (edits replay: playlists, tracks, My Tags, cues), fill the rule-based playlists (smart \
apply), put back the name and colour players show (as `drive player` last set them), write My Settings \
(settings apply), run the plugins' operations --then asks for (operations), save the drive in the vault \
(pull), and with --sync copy it onto the other mounted drives of its export. One plan lists them all and \
asks once; the first step that fails stops it (exit status 5 when some steps were done).";

/// `locallibrary refresh [DRIVE]`: rekordbox just exported to this drive.
pub fn refresh(args: RefreshArgs, vault_path: &Option<PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let drive = drive_or(args.drive, vault_path, api::refresh_drive)?;
    let vault = crate::open_vault(vault_path)?;
    let operations = operation_steps(&args.then)?;
    let req = api::RefreshRequest { drive: Some(drive), skip: args.skip, sync: args.sync, operations };
    let plan = api::refresh_plan(&vault, &req, ctx)?;
    let target = plan.targets.first().map(|t| format!("{} ({})", t.name, t.root.display())).unwrap_or_default();
    let heading = format!("Refresh {target} after rekordbox's export");
    let nothing = "nothing to do: the drive has everything rekordbox's export left out";
    run_job(
        plan,
        &vault,
        Shown { heading: &heading, nothing, dry_run: args.dry_run, verbose: false, hint: None },
        out,
        ctx,
    )
}

/// The plugins' operations the `--then`s give, each split into words as a shell would:
/// PLUGIN.OPERATION, then its params as KEY=VALUE, read as its operation's schema says. One the
/// plugins don't have goes as it is, for the plan to refuse.
fn operation_steps(given: &[String]) -> Result<Vec<api::OperationStep>> {
    given
        .iter()
        .map(|v| {
            let words = shlex::split(v)
                .ok_or_else(|| usage(format!("--then {v:?} has a quote it doesn't close (or ends in a backslash)")))?;
            match words.split_first() {
                Some((operation, pairs)) if operation.contains('.') => operation_step(operation, pairs),
                _ => Err(usage(format!("--then takes 'PLUGIN.OPERATION KEY=VALUE...', not {v:?}"))),
            }
        })
        .collect()
}

/// `operation` with `pairs` (KEY=VALUE) for its params.
fn operation_step(operation: &str, pairs: &[String]) -> Result<api::OperationStep> {
    let declared = operation.split_once('.').and_then(|(plugin, name)| {
        let manifest = crate::plugins::host().ok()?.manifest(plugin).ok()?;
        manifest.contributes.operations.iter().find(|o| o.name == name)
    });
    let params = match declared {
        Some(op) => crate::plugin_cmd::options(&format!("{operation} operation"), op.params.as_ref(), pairs)?,
        None => Value::Null,
    };
    Ok(api::OperationStep { operation: operation.into(), params })
}

// ---------------------------------------------------------------------------------------------
// prep
// ---------------------------------------------------------------------------------------------

#[derive(Args)]
pub struct PrepArgs {
    /// The drives you're taking (an export's name: its mounted drives) [default: the mounted
    /// drives of one export]
    pub drives: Vec<String>,
    /// The export whose mounted drives to take (with no drives given)
    #[arg(long, short)]
    pub export: Option<String>,
    /// Player models to check against, e.g. CDJ-3000X,CDJ-2000NXS2 [default: the ones `players set`
    /// remembered]
    #[arg(long, value_delimiter = ',')]
    pub players: Vec<String>,
    /// Also open every audio file and decode its end (slow on a big drive)
    #[arg(long)]
    pub audio: bool,
    /// Keep the drives mounted afterwards
    #[arg(long)]
    pub no_eject: bool,
    /// List the tracks each player won't load
    #[arg(long, short)]
    pub verbose: bool,
    /// Show the plan without changing anything
    #[arg(long)]
    pub dry_run: bool,
}

pub const PREP_HELP: &str = "Steps: save the drives in the vault (history lists first, so the sync doesn't lose \
any), copy the newest export onto the others, check them against the player models (`players set`, or \
--players), and eject them when everything passed. One plan lists them all and asks once. Exit status 4 when \
the check finds problems (the drives stay mounted), 5 when a step failed after others were done.";

/// `locallibrary prep [DRIVES...]`: the night before a set.
pub fn prep(args: PrepArgs, vault_path: &Option<PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let drives = drives_or_group(args.drives, vault_path, args.export.as_deref())?;
    let vault = crate::open_vault(vault_path)?;
    let req = api::SetJobRequest {
        drives,
        players: args.players,
        audio: args.audio,
        eject: !args.no_eject,
        ..Default::default()
    };
    let plan = api::set_job_plan(&vault, &req, ctx)?;
    // The plan says only that no models are remembered: how to give some is the command line's.
    let export = plan.targets.iter().find_map(|t| locallibrary::Device::open(&t.root).ok()?.state()?.export_id);
    let unknown = req.players.is_empty() && vault.player_models()?.to_check(export).is_empty();
    let hint = unknown.then_some(crate::check_cmd::PLAYERS_HINT);
    let names: Vec<&str> = plan.targets.iter().map(|t| t.name.as_str()).collect();
    let heading = format!("Get {} ready for a set", names.join(", "));
    let shown =
        Shown { heading: &heading, nothing: "nothing to do", dry_run: args.dry_run, verbose: args.verbose, hint };
    run_job(plan, &vault, shown, out, ctx)
}

// ---------------------------------------------------------------------------------------------
// setup
// ---------------------------------------------------------------------------------------------

#[derive(Args)]
pub struct SetupArgs {
    /// The drives to set up (names, mount paths or volume names) [default: asked in a terminal;
    /// with --yes, every mounted rekordbox drive but those of another export in the vault]
    pub drives: Vec<String>,
    /// The export's name: a new one, or one the vault has [default: asked, offering the export
    /// the drives are in, else "My export"; needed with --yes]
    #[arg(long, short)]
    pub export: Option<String>,
    /// The drive rekordbox exports to [default: asked, or the first drive named or found]
    #[arg(long, value_name = "DRIVE")]
    pub primary: Option<String>,
    /// A name for a drive other than its volume name, as DRIVE=NAME (DRIVE: its mount path or
    /// volume name; repeatable) [default: drives keep their volume names]
    #[arg(long = "name", value_name = "DRIVE=NAME")]
    pub names: Vec<String>,
    /// A drive's role, as DRIVE=ROLE: backup, set or archive (repeatable) [default: the role it has,
    /// else backup]
    #[arg(long = "role", value_name = "DRIVE=ROLE")]
    pub roles: Vec<String>,
    /// The Device Name players show for a drive, as DRIVE=NAME (repeatable)
    #[arg(long = "player-name", value_name = "DRIVE=NAME")]
    pub player_names: Vec<String>,
    /// Contact details (email, phone or name) for whoever finds a drive, put on every drive
    #[arg(long)]
    pub contact: Option<String>,
    /// With --contact: also a top-level playlist "IF FOUND: <contact>", the first thing a player shows
    #[arg(long, requires = "contact")]
    pub contact_playlist: bool,
    /// Player models to remember for `check` and `prep`, e.g. CDJ-3000,CDJ-2000NXS2
    #[arg(long, value_delimiter = ',')]
    pub players: Vec<String>,
    /// Don't import My Settings from the primary drive
    #[arg(long)]
    pub no_settings: bool,
    /// Save drives into the vault as they're plugged in and sync the other copies, whenever
    /// you're logged in (`watch --install`; asked in a terminal)
    #[arg(long)]
    pub watch: bool,
}

pub const SETUP_HELP: &str = "Starts your library from your rekordbox drives, each one a copy of it: asks \
which drives and what to call the export, which drive rekordbox exports to and the others' roles, then saves \
them in the export with a first pull (or joins the export they're in already) and imports My Settings from \
the drive rekordbox exports to. If you like, it also sets the name players show, your contact details and the \
player models you play on, and saves drives into the vault as they're plugged in from then on, syncing the \
other copies plugged in. Drives keep \
their volume names (--name DRIVE=NAME gives one another). Each change shows its plan first. It asks its \
questions in a terminal; without one, pass --yes and --export NAME (the other flags answer the rest). \
Drives of another export in the vault are left out unless named (or, in a terminal, said yes to), and \
archive drives are kept as they are.";

/// Asking (in a terminal) or taking the answers from flags (with `--yes`).
struct Setup<'a> {
    out: Output,
    asking: bool,
    vault: &'a Vault,
    ctx: &'a Ctx<'a>,
    /// What was done, for `--json`.
    log: Vec<SetupStep>,
    notes: Vec<String>,
}

/// What `setup` did, as `--json` prints it: the drives mounted, each step taken, and what it noted.
#[derive(Serialize, schemars::JsonSchema)]
struct SetupReport {
    mounted: Vec<api::ListedDrive>,
    steps: Vec<SetupStep>,
    notes: Vec<String>,
}

/// A step `setup` took.
#[derive(Serialize, schemars::JsonSchema)]
#[serde(tag = "step", rename_all = "snake_case")]
enum SetupStep {
    /// The drives marked as copies of the library.
    Names(Applied),
    /// The primary's My Settings made the profile.
    Settings(Applied),
    /// The names players show.
    Player(Applied),
    /// The contact details written.
    Contact(Applied),
    /// The player models remembered.
    Players(Applied),
    /// A drive saved in the vault.
    Pull { report: locallibrary::sync::PullReport },
    /// A drive's role.
    Role { report: locallibrary::vault::DriveRecord },
    /// `watch` set to run at log in.
    Watch(crate::watch_cmd::WatchInstalled),
}

/// A plan `setup` applied, and what applying it did.
#[derive(Serialize, schemars::JsonSchema)]
struct Applied {
    plan: Value,
    report: Value,
}

impl Setup<'_> {
    fn ask(&self, question: &str, default: &str) -> Result<String> {
        if !self.asking {
            return Ok(default.to_string());
        }
        match default.is_empty() {
            true => eprint!("{} {question} ", style("?").cyan().bold()),
            false => eprint!("{} {question} [{default}] ", style("?").cyan().bold()),
        }
        let _ = std::io::stderr().flush();
        let mut line = String::new();
        if std::io::stdin().read_line(&mut line)? == 0 {
            bail!("setup stopped (no more input)");
        }
        let line = line.trim();
        Ok(if line.is_empty() { default.to_string() } else { line.to_string() })
    }

    fn ask_yes(&self, question: &str, default: bool) -> Result<bool> {
        if !self.asking {
            return Ok(default);
        }
        let hint = if default { "[Y/n]" } else { "[y/N]" };
        eprint!("{} {question} {hint} ", style("?").cyan().bold());
        let _ = std::io::stderr().flush();
        let mut line = String::new();
        if std::io::stdin().read_line(&mut line)? == 0 {
            bail!("setup stopped (no more input)");
        }
        Ok(match line.trim().to_lowercase().as_str() {
            "" => default,
            a => a.starts_with('y'),
        })
    }

    fn note(&mut self, line: impl Into<String>) {
        let line = line.into();
        if !self.out.json {
            say!("  {}", dim(&line));
        }
        self.notes.push(line);
    }

    /// Show the plans, ask once (in a terminal), apply each, logged as `step`. Whether they were
    /// applied.
    fn apply(
        &mut self,
        step: fn(Applied) -> SetupStep,
        question: &str,
        plans: Vec<Box<dyn AnyPlanned>>,
    ) -> Result<bool> {
        let plans: Vec<Box<dyn AnyPlanned>> = plans.into_iter().filter(|p| !p.is_noop()).collect();
        if plans.is_empty() {
            return Ok(true);
        }
        if !self.out.json {
            for p in &plans {
                output::summary(p.summary(), p.warnings());
            }
        }
        // A guard made blocking found something: not asked, as it can't be applied.
        plans.iter().try_for_each(|p| p.unblocked())?;
        if self.asking && !self.out.confirm(question) {
            self.note("left as it is");
            return Ok(false);
        }
        for p in plans {
            let report = p.apply_json(Some(self.vault), self.ctx)?;
            self.log.push(step(Applied { plan: p.to_json(), report }));
        }
        Ok(true)
    }
}

/// `DRIVE=VALUE` flags, by the drive they name (a mount path, volume name or drive name).
fn by_drive(flags: &[String], drives: &[DeviceInfo], flag: &str) -> Result<IndexMap<PathBuf, String>> {
    let mut out = IndexMap::new();
    for f in flags {
        let Some((key, value)) = f.split_once('=') else {
            return Err(usage(format!("{flag} takes DRIVE=VALUE, not {f:?}")));
        };
        out.insert(being_set_up(&format!("{flag} {f:?}"), key, drives)?.root.clone(), value.trim().to_string());
    }
    Ok(out)
}

/// The drive among `drives` that `key` (given as `given`, a flag) names, or the usage error
/// saying it isn't one of them.
fn being_set_up<'d>(given: &str, key: &str, drives: &'d [DeviceInfo]) -> Result<&'d DeviceInfo> {
    find_drive(key, drives)?
        .ok_or_else(|| usage(format!("{given}: {:?} isn't a mounted rekordbox drive being set up", key.trim())))
}

/// The drive `key` names, found as every command finds one (a mount path, a drive's name or
/// volume name, an id; a key two drives answer to is refused), when it's one of `drives`.
fn find_drive<'d>(key: &str, drives: &'d [DeviceInfo]) -> Result<Option<&'d DeviceInfo>> {
    match api::resolve_drive(key.trim()) {
        Ok(d) => Ok(drives.iter().find(|x| x.root == d.root())),
        Err(locallibrary::Error::NotFound(_)) => Ok(None),
        Err(e) => Err(e.into()),
    }
}

fn label(d: &DeviceInfo) -> String {
    d.name.clone().unwrap_or_else(|| d.volume_name.clone())
}

/// `d`'s label, with its folder when another of `among` goes by the same one (a drive and a copy
/// of it are both Club), so a question says which drive it means.
fn label_among(d: &DeviceInfo, among: &[DeviceInfo]) -> String {
    let name = label(d);
    match among.iter().any(|o| o.root != d.root && label(o) == name) {
        true => format!("{name} ({})", d.root.display()),
        false => name,
    }
}

/// A role as `drive role` takes it.
fn role_arg(s: &str) -> Result<String> {
    match Role::parse(s) {
        Ok(r) => Ok(r.name().to_string()),
        Err(_) => Err(usage(format!("unknown role {:?} (primary, backup, set or archive)", s.trim()))),
    }
}

fn mounted_exports(vault: Option<&Vault>) -> Vec<api::ListedDrive> {
    let listed = api::list_drives_in_exports(vault, &api::ListDrives { all: false });
    listed.into_iter().filter(|d| d.drive.has_export).collect()
}

/// The drives to set up: the ones named; else each mounted one the user says yes to (in a
/// terminal), or (with --yes) all of them. A drive of an export the vault has, other than
/// `export` (or the vault's only export), is left out unless named or said yes to.
fn choose_drives(
    s: &mut Setup,
    named: &[String],
    export: Option<&str>,
    mounted: Vec<DeviceInfo>,
) -> Result<Vec<DeviceInfo>> {
    if !named.is_empty() {
        let mut out: Vec<DeviceInfo> = Vec::new();
        for n in named {
            let d = find_drive(n, &mounted)?.ok_or_else(|| usage(format!("no rekordbox drive {n:?} is mounted")))?;
            if !out.iter().any(|o| o.root == d.root) {
                out.push(d.clone());
            }
        }
        return Ok(out);
    }
    let exports = s.vault.exports()?;
    let target = match export {
        Some(l) => s.vault.find_export(l.trim())?,
        None if exports.len() == 1 => exports.first().cloned(),
        None => None,
    };
    let several = mounted.len() > 1;
    let mut out = Vec::new();
    for d in &mounted {
        let label = |d| label_among(d, &mounted);
        let other = d.export_id.filter(|id| target.as_ref().is_none_or(|t| t.id != *id));
        let other = other.and_then(|id| exports.iter().find(|l| l.id == id));
        let take = match other {
            None if !several => true,
            None => s.ask_yes(&format!("Is {} a copy of your library?", label(d)), true)?,
            Some(l) => s.ask_yes(
                &format!("Is {} a copy of your library? It's a drive of export {:?}", label(d), l.name),
                false,
            )?,
        };
        match (take, other) {
            (true, _) => out.push(d.clone()),
            (false, Some(l)) => {
                s.note(format!("left out {}, a drive of export {:?} (name it to set it up)", label(d), l.name))
            }
            (false, None) => s.note(format!("left out {}", label(d))),
        }
    }
    if out.is_empty() {
        bail!("no drive to set up: name the drives (`locallibrary setup DRIVE...`)");
    }
    Ok(out)
}

/// A `--role` for the drive that becomes the primary, refused unless it's `primary`: that drive's
/// role is always primary.
fn no_role_for_primary(roles: &IndexMap<PathBuf, String>, primary: &DeviceInfo) -> Result<()> {
    match roles.get(&primary.root) {
        Some(role) if role_arg(role).ok().as_deref() != Some(Role::Primary.name()) => Err(usage(format!(
            "--role {role:?} for {}: it's the primary, whose role is primary (--primary chooses another)",
            label(primary)
        ))),
        _ => Ok(()),
    }
}

/// The drive `--primary` names among `drives`, if it's given.
fn given_primary<'d>(primary: Option<&str>, drives: &'d [DeviceInfo]) -> Result<Option<&'d DeviceInfo>> {
    primary.map(|p| being_set_up(&format!("--primary {p:?}"), p, drives)).transpose()
}

/// The export the vault has that `primary` is a drive of.
fn linked_export(vault: &Vault, primary: &DeviceInfo) -> Result<Option<ExportRecord>> {
    Ok(primary.export_id.map(|id| vault.export_by_id(id)).transpose()?.flatten())
}

/// The export the primary is a drive of (`linked`), when that isn't the one it's set up in
/// (`existing`, the vault's export of the name given): setting it up there would leave `linked`
/// without it.
fn left_behind<'l>(linked: &'l Option<ExportRecord>, existing: &Option<ExportRecord>) -> Option<&'l ExportRecord> {
    linked.as_ref().filter(|l| existing.as_ref().is_none_or(|e| e.id != l.id))
}

/// What setup offers to call the export: the one the drives are in already (`primary`'s first),
/// else "My export" (numbered when the vault has one) rather than a drive's name, which
/// commands would take for the drive.
fn default_export(vault: &Vault, primary: Option<&DeviceInfo>, drives: &[DeviceInfo]) -> Result<String> {
    if let Some(l) = primary.into_iter().chain(drives).map(|d| linked_export(vault, d)).find_map(Result::transpose) {
        return Ok(l?.name);
    }
    Ok(vault.unused_export_name("My export")?)
}

fn leaving(primary: &DeviceInfo, from: &ExportRecord) -> String {
    format!("{} is a drive of export {:?}, which would be left without it", label(primary), from.name)
}

/// A drive's plan for setup's last steps, or `None` (said) when the drive is kept as it is: an
/// archive drive, or a retired one. `what` is what's left off it.
fn plan_for<P: AnyPlanned + 'static>(
    s: &mut Setup,
    d: &DeviceInfo,
    what: &str,
    plan: locallibrary::Result<P>,
) -> Result<Option<Box<dyn AnyPlanned>>> {
    match plan {
        Ok(p) => Ok(Some(Box::new(p))),
        Err(e) if e.reason() == Some(Reason::Archive) => {
            s.note(format!("{} is an archive drive, kept as it is: no {what}", label(d)));
            Ok(None)
        }
        Err(e) if e.reason() == Some(Reason::Retired) => {
            s.note(format!("{} is retired: no {what}", label(d)));
            Ok(None)
        }
        Err(e) => Err(e.into()),
    }
}

/// `locallibrary setup`: the first run.
pub fn setup(args: SetupArgs, vault_path: &Option<PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let asking = !out.json && !out.yes && std::io::stdin().is_terminal();
    if !asking && !out.yes {
        return Err(usage(
            "setup asks questions, so it needs a terminal; without one, pass --yes with --export NAME \
             (and --primary, --role, --player-name, --contact, --players as you like)",
        ));
    }
    if !asking && args.export.is_none() {
        return Err(usage("without a terminal to ask in, setup needs --export NAME: what to call your export"));
    }
    // Refused before anything changes, not once the rest is done.
    if args.watch {
        crate::scheduler::allowed()?;
    }
    // The vault as it is: one that isn't there yet has no exports to name.
    let mounted = mounted_exports(crate::diff_cmd::existing_vault(vault_path)?.as_ref());
    if mounted.is_empty() {
        bail!(
            "no rekordbox drive is mounted: plug in a drive rekordbox exported to, then run `locallibrary setup` again"
        );
    }
    let vault = crate::open_vault(vault_path)?;
    let mut s = Setup { out, asking, vault: &vault, ctx, log: Vec::new(), notes: Vec::new() };
    if !out.json {
        output::heading(&format!("{} rekordbox drive(s) mounted", mounted.len()));
        for (i, api::ListedDrive { drive: d, export }) in mounted.iter().enumerate() {
            let tracks = d.summary.as_ref().map(|s| format!("{} tracks", s.tracks)).unwrap_or_default();
            let export = export.as_ref().map(|l| format!("export {l:?}")).unwrap_or_default();
            say!("  {}. {}  {}  {}  {}", i + 1, label(d), dim(d.root.display()), dim(tracks), dim(export));
        }
    }
    // A drive mounted now is another drive, not one the vault knew before it was erased.
    let held: Vec<_> = mounted.iter().filter_map(|d| d.drive.id).collect();
    let choices = mounted.iter().map(|d| d.drive.clone()).collect();
    let drives = choose_drives(&mut s, &args.drives, args.export.as_deref(), choices)?;
    let names = by_drive(&args.names, &drives, "--name")?;
    let roles = by_drive(&args.roles, &drives, "--role")?;
    let player_names = by_drive(&args.player_names, &drives, "--player-name")?;
    let roots: Vec<PathBuf> = drives.iter().map(|d| d.root.clone()).collect();
    let given = given_primary(args.primary.as_deref(), &drives)?;
    // Refused before anything is written when the primary is known by now.
    if let Some(primary) = given.or((drives.len() == 1 || !asking).then(|| &drives[0])) {
        no_role_for_primary(&roles, primary)?;
    }
    let export = match args.export {
        Some(l) => l,
        None => s.ask("Name for your export", &default_export(&vault, given, &drives)?)?,
    };
    // Without a terminal, a primary that would leave its export behind is refused before
    // anything is written.
    if !asking {
        let primary = given.unwrap_or(&drives[0]);
        let linked = linked_export(&vault, primary)?;
        if let Some(from) = left_behind(&linked, &vault.find_export(export.trim())?) {
            let why = leaving(primary, from);
            return Err(usage(format!(
                "{why}: set that export up with --export {:?}, or choose another primary",
                from.name
            )));
        }
    }

    // 1. Identities: a known drive's back, or a new one under its volume name (or the --name given).
    let mut plans: Vec<Box<dyn AnyPlanned>> = Vec::new();
    for d in &drives {
        let spec = d.root.display().to_string();
        if d.id.is_none()
            && !names.contains_key(&d.root)
            && let Ok(r) = api::drive_recognise(Some(&vault), &api::DriveRef { drive: spec.clone() }, ctx)
            && let Some(best) = r.best().filter(|b| !held.contains(&b.id))
            && s.ask_yes(
                &format!("{} looks like {}, a drive you had before. Give it that identity back?", label(d), best.name),
                true,
            )?
        {
            let req = api::AdoptAs { drive: spec, known: best.id.to_string() };
            plans.push(Box::new(api::drive_adopt_as_plan(&vault, &req)?));
            continue;
        }
        let name = names.get(&d.root).cloned();
        plans.push(Box::new(api::adopt_plan(&api::AdoptDrive { drive: spec, name })?));
    }
    if !out.json && plans.iter().any(|p| !p.is_noop()) {
        say!();
        output::heading("Your library's drives");
    }
    s.apply(SetupStep::Names, "Mark them as copies of your library?", plans)?;
    // Read again (with their identities now), in the order chosen: the first is the primary
    // unless one is given.
    let listed = api::list_drives(&api::ListDrives { all: false });
    let drives: Vec<DeviceInfo> = roots.iter().filter_map(|r| listed.iter().find(|d| d.root == *r).cloned()).collect();

    // 2. The primary, the other drives' roles, and the export.
    if !out.json {
        say!();
        output::heading("Your library");
    }
    let primary = match given_primary(args.primary.as_deref(), &drives)? {
        Some(d) => d,
        None if drives.len() == 1 || !asking => &drives[0],
        None => {
            for (i, d) in drives.iter().enumerate() {
                say!("  {}. {}", i + 1, label_among(d, &drives));
            }
            let mut pick = None;
            while pick.is_none() {
                let a = s.ask(&format!("Which one does rekordbox export to (1-{})?", drives.len()), "1")?;
                pick = a.parse::<usize>().ok().filter(|n| (1..=drives.len()).contains(n)).map(|n| &drives[n - 1]);
            }
            pick.expect("chosen")
        }
    };
    no_role_for_primary(&roles, primary)?;
    let mut chosen: Vec<(&DeviceInfo, String)> = vec![(primary, "primary".into())];
    // Run again, setup keeps the roles drives have unless told otherwise.
    let registry = vault.drives()?;
    for d in drives.iter().filter(|d| d.root != primary.root) {
        let had = d.id.and_then(|id| registry.get(&id)).and_then(|r| r.role).filter(|r| *r != Role::Primary);
        let default = roles.get(&d.root).cloned().unwrap_or_else(|| had.map_or("backup", Role::name).to_string());
        let role = loop {
            let a = s.ask(&format!("Role for {} (backup, set or archive)", label_among(d, &drives)), &default)?;
            match role_arg(&a) {
                Ok(r) => break r,
                Err(e) if s.asking => output::warn(e),
                Err(e) => return Err(e),
            }
        };
        chosen.push((d, role));
    }
    // The export the primary is in already, if the vault has it.
    let linked = linked_export(&vault, primary)?;
    let existing = vault.find_export(export.trim())?;
    if let Some(from) = left_behind(&linked, &existing).filter(|_| s.asking)
        && !out.confirm(&format!("{}. Set it up in {export:?} anyway?", leaving(primary, from)))
    {
        bail!("left as it is: run setup again with --export {:?}", from.name);
    }
    let first = match &existing {
        None => format!("save {} in the vault as the first snapshot of a new export, {export:?}", label(primary)),
        Some(l) if linked.as_ref().is_some_and(|x| x.id == l.id) => {
            format!(
                "save {} in {:?}, the export it's in already (`locallibrary pull` does this from now on)",
                label(primary),
                l.name
            )
        }
        Some(l) => format!("save {} in {:?}, an export the vault has", label(primary), l.name),
    };
    if !out.json {
        output::summary(
            &[
                first,
                "then the other drives in it too, as copies, where they hold the same export".into(),
                format!(
                    "roles: {}",
                    chosen.iter().map(|(d, r)| format!("{} {r}", label(d))).collect::<Vec<_>>().join(", ")
                ),
            ],
            &[],
        );
    }
    let question = if existing.is_some() { "Save them in it?" } else { "Start your library?" };
    if !s.asking || out.confirm(question) {
        let req = api::PullRequest {
            drive: primary.root.display().to_string(),
            export: Some(existing.as_ref().map_or_else(|| export.clone(), |l| l.name.clone())),
            new_export: existing.is_none(),
            message: Some("the first pull (setup)".into()),
            ..Default::default()
        };
        let r = api::pull(&vault, &req, ctx)?;
        s.log.push(SetupStep::Pull { report: r.clone() });
        if !out.json {
            output::ok(format!("saved {} in {}", label(primary), r.export));
        }
        for (d, role) in &chosen {
            if d.root != primary.root && role != "archive" {
                let req = api::PullRequest {
                    drive: d.root.display().to_string(),
                    export: Some(r.export.clone()),
                    message: Some("the first pull (setup)".into()),
                    ..Default::default()
                };
                match api::pull(&vault, &req, ctx) {
                    Ok(p) => {
                        if !out.json {
                            output::ok(format!("saved {} in {}", label(d), p.export));
                        }
                        s.log.push(SetupStep::Pull { report: p });
                    }
                    Err(locallibrary::Error::Cancelled) => return Err(locallibrary::Error::Cancelled.into()),
                    // A drive older than the export a sync from the primary brings up to date; for
                    // any other refusal, what it says is what to do.
                    Err(e) if e.reason() == Some(Reason::OlderThanVault) => s.note(format!(
                        "{} isn't in {} yet ({e}); `{}` brings it up to date and adds it",
                        label(d),
                        r.export,
                        locallibrary::command_line::locallibrary(&[
                            "sync",
                            &primary.root.to_string_lossy(),
                            &d.root.to_string_lossy()
                        ])
                    )),
                    Err(e) => s.note(format!("{} isn't in {} yet: {e}", label(d), r.export)),
                }
            }
            let rec = api::drive_role(
                &vault,
                &api::SetRole { drive: d.root.display().to_string(), role: Some(role.clone()) },
            )?;
            s.log.push(SetupStep::Role { report: rec });
        }
    } else {
        s.note("no export yet: `locallibrary pull <drive>` starts one");
    }

    // 3. My Settings, from the primary drive.
    if !args.no_settings {
        if !out.json {
            say!();
            output::heading("My Settings");
        }
        let req = api::ImportSettings { drive: Some(primary.root.display().to_string()) };
        match api::settings_import_plan(&vault, &req) {
            Err(locallibrary::Error::NotFound(_)) => {
                s.note(format!("{} has no My Settings files to import", label(primary)));
            }
            Err(e) => return Err(e.into()),
            Ok(plan) if plan.noop => s.note("the profile has those settings already"),
            Ok(plan) => {
                let question = format!(
                    "Make {}'s My Settings your profile (`settings apply` writes it to drives)?",
                    label(primary)
                );
                s.apply(SetupStep::Settings, &question, vec![Box::new(plan)])?;
            }
        }
    }

    // 4. What players show, and who to call.
    let with_onelibrary: Vec<&DeviceInfo> = drives.iter().filter(|d| d.has_library_plus).collect();
    let wanted = !player_names.is_empty()
        || (!with_onelibrary.is_empty()
            && s.ask_yes("Set the name players show for each drive (its Device Name)?", false)?);
    if wanted {
        if !out.json {
            say!();
            output::heading("Device Names");
        }
        let mut plans: Vec<Box<dyn AnyPlanned>> = Vec::new();
        for d in &drives {
            let given = player_names.get(&d.root).cloned();
            if !d.has_library_plus {
                if given.is_some() || asking {
                    s.note(format!(
                        "{} has no OneLibrary database, where newer players read the name: set it in rekordbox",
                        label(d)
                    ));
                }
                continue;
            }
            let name = match (given, asking) {
                (Some(n), _) => n,
                (None, true) => s.ask(&format!("Device Name for {} (empty to leave it)", label(d)), "")?,
                (None, false) => continue,
            };
            if name.is_empty() {
                continue;
            }
            let req = api::SetPlayerIdentity { drive: d.root.display().to_string(), name: Some(name), colour: None };
            plans.extend(plan_for(&mut s, d, "Device Name", api::player_set_plan(&req))?);
        }
        s.apply(SetupStep::Player, "Set them?", plans)?;
    }
    let contact = match &args.contact {
        Some(c) => c.clone(),
        None => s.ask(
            "Contact details to put on the drives for whoever finds one (email, phone or name; empty to skip)",
            "",
        )?,
    };
    if !contact.trim().is_empty() {
        let playlist = args.contact_playlist
            || s.ask_yes(&format!("Also a playlist named \"IF FOUND: {contact}\" at the top?"), false)?;
        let mut plans: Vec<Box<dyn AnyPlanned>> = Vec::new();
        for d in &drives {
            let req = api::SetContact { drive: d.root.display().to_string(), contact: contact.clone(), playlist };
            plans.extend(plan_for(&mut s, d, "contact details", api::drive_contact_plan(&req, ctx))?);
        }
        s.apply(SetupStep::Contact, "Write them?", plans)?;
    }

    // 5. The players `check` tests against.
    let models = match args.players.is_empty() {
        false => args.players.join(","),
        true => s.ask(
            "Which player models do you play on (comma-separated, e.g. CDJ-3000,CDJ-2000NXS2; empty to skip)?",
            "",
        )?,
    };
    let models: Vec<String> = models.split(',').map(|m| m.trim().to_string()).filter(|m| !m.is_empty()).collect();
    if !models.is_empty() {
        match api::players_set_plan(Some(&vault), &api::SetPlayers { models, export: None }) {
            Ok(plan) => {
                s.apply(SetupStep::Players, "Remember them?", vec![Box::new(plan)])?;
            }
            Err(e) if asking => output::warn(format!(
                "{e} (`locallibrary players models` lists them; `players set` remembers them later)"
            )),
            Err(e) => return Err(e.into()),
        }
    }

    // 6. Saving drives as they're plugged in, from then on.
    let mut watching = autostart::installed(vault_path);
    let offer = "Save drives into the vault whenever they're plugged in, and sync the other copies plugged in (runs \
         `locallibrary watch --pull --sync-group` when you log in)?";
    if !watching
        && (args.watch
            || (asking && autostart::supported() && crate::scheduler::allowed().is_ok() && s.ask_yes(offer, true)?))
    {
        let command = crate::watch_cmd::agent_args(vault_path, false, crate::watch_cmd::SETTLE)?;
        let path = crate::watch_cmd::install(&command, out)?;
        s.log.push(SetupStep::Watch(crate::watch_cmd::WatchInstalled { installed: path, command }));
        watching = true;
    }

    let report = SetupReport { mounted, steps: s.log, notes: s.notes };
    Ok(out.done(&report, |_| {
        say!();
        output::heading("You're set up. The commands you'll use most:");
        let watch = (!watching).then_some(("locallibrary watch --install", "save drives as they're plugged in"));
        for (c, what) in [
            ("locallibrary status", "your library and its drives at a glance"),
            ("locallibrary refresh", "after rekordbox exports: your edits, settings and names back"),
            ("locallibrary sync", "bring every copy up to date with the newest"),
            ("locallibrary prep", "the night before a set: save, sync, check and eject"),
            ("locallibrary", "browse your library and listen"),
        ]
        .into_iter()
        .chain(watch)
        {
            say!("  {:<22} {}", style(c).bold(), dim(what));
        }
    }))
}
