//! The commands and operations plugins add to the command line: `locallibrary <plugin> <name>`,
//! or the place a manifest gives one (`clean`, `playlist import`), with a flag for each param
//! (see [`params`]), and `--choose PARAM=VALUE` for a question one asks (see [`super::choose`]).
//! An operation, and a command planned first, show their plan and ask before they change
//! anything (`--dry-run` stops there, `--yes` doesn't ask). `collection --help` lists the commands
//! about rekordbox's collection.

use std::cell::Cell;
use std::path::PathBuf;
use std::process::ExitCode;

use anyhow::{Context as _, Result};
use clap::builder::PossibleValuesParser;
use clap::{Arg, ArgAction, ArgMatches};
use locallibrary::plugin::{Cli, CommandOutput, CommandPlanned, OpPlanned, Plugins};
use locallibrary::progress::Ctx;
use loclib_plugin::{Context, Manifest, Selection, View, Where};
use serde_json::{Map, Value};

use super::{choose, view};
use crate::jobs_cmd::usage;
use crate::output::{Outcome, Output, heading};
use crate::plugins::params::{self, Takes, properties, takes};
use crate::plugins::{self, CHOOSE, DRY_RUN, PARAMS};

/// What a plugin's command prints with `--json` (`contributed` in docs/cli.schema.json): its answer,
/// a planned command's envelope, or an operation's edit.
#[cfg(test)]
#[derive(schemars::JsonSchema)]
#[serde(untagged)]
#[allow(dead_code, reason = "only its schema is used: each part is printed as its own type")]
pub enum Printed {
    Answer(CommandOutput),
    Planned(crate::output::Envelope<locallibrary::op::Planned<locallibrary::plugin::PluginCommand>, CommandOutput>),
    Edited(crate::edit_cmd::Edited),
}

/// The id of the argument a contributed command's param `name` is given with: never one of the
/// command's own (`drive`, `params`, `dry_run`).
fn param_id(name: &str) -> String {
    format!("param.{name}")
}

/// The positional argument naming the drive, and `--dry-run`'s and `--choose`'s ids (what
/// `--json`'s help reads).
const DRIVE: &str = "drive";
const DRY_RUN_ID: &str = "dry_run";
const CHOOSE_ID: &str = "choose";

/// The command line's command for a plugin's command or operation (`hook`), called `name`: the
/// drive (but for a command about the collection alone), then the positional param if there's
/// one, and a flag for each other param it can take as text, in the schema's order; required ones
/// unless `--params` gives them, or they're the drive (`x-from = "selection.drive"`), which the
/// drive given stands for. The command line has no other selection. `--choose` answers a question
/// it asks, and `--dry-run` stops at the plan of one that's planned first.
fn contributed(name: &str, hook: Cli<'_>) -> clap::Command {
    let (title, params) = (hook.title(), hook.params());
    let drive = match hook {
        Cli::Operation(_) => crate::ONE_LIBRARY_HELP,
        Cli::Command(_) => "An export's name, or a drive's mount path, name or id prefix, for it to read",
    };
    let required: Vec<&str> =
        params.and_then(|p| p["required"].as_array()).into_iter().flatten().filter_map(Value::as_str).collect();
    let mut c = clap::Command::new(name.to_string()).about(title.to_string());
    if !hook.collection_only() {
        c = c.arg(Arg::new(DRIVE).value_name("DRIVE").help(drive));
    }
    let mut c =
        c.arg(Arg::new(PARAMS).long(PARAMS).value_name("JSON").help("Params as a JSON object (flags given win)")).arg(
            Arg::new(CHOOSE_ID)
                .long(CHOOSE)
                .value_name("PARAM=VALUE")
                .action(ArgAction::Append)
                .help("Answer a question it asks, VALUE as JSON or text (asked in a terminal otherwise)"),
        );
    for (param, schema) in properties(params) {
        let Some(kind) = takes(schema) else { continue };
        let about = schema["description"].as_str().or(schema["title"].as_str()).unwrap_or_default();
        let the_drive = Selection::of(schema) == Ok(Some(Selection::Drive));
        let about = match the_drive {
            true => format!("{about} [default: the drive]").trim_start().to_string(),
            false => about.to_string(),
        };
        let mut arg = Arg::new(param_id(param)).help(about.clone());
        arg = match params::positional(schema) {
            // After the drive, when it takes one.
            true => arg.index(if hook.collection_only() { 1 } else { 2 }),
            false => arg.long(params::flag(param, schema)),
        };
        // Usage doesn't show a flag `--params` can stand in for as required: its help says so.
        if kind != Takes::Switch && required.contains(&param.as_str()) && !the_drive {
            let help = format!("{about} (required)").trim_start().to_string();
            arg = arg.required_unless_present(PARAMS).help(help);
        }
        let choices = |a: Arg, s: &Value| match s["enum"].as_array() {
            Some(e) => {
                let named = e.iter().map(|v| v.as_str().map_or_else(|| v.to_string(), String::from));
                a.value_parser(PossibleValuesParser::new(named))
            }
            None => a,
        };
        c = c.arg(match kind {
            Takes::Switch => arg.action(ArgAction::SetTrue),
            Takes::One(_) => choices(arg.value_name(param.to_uppercase()), schema),
            Takes::Many(_) => choices(arg.value_name(param.to_uppercase()), &schema["items"]).action(ArgAction::Append),
            Takes::Pairs(_) => arg.value_name("KEY=VALUE").action(ArgAction::Append),
        });
    }
    if hook.planned() {
        let dry_run = Arg::new(DRY_RUN_ID).long(DRY_RUN).action(ArgAction::SetTrue);
        c = c.arg(dry_run.help("Show the plan without changing anything"));
    }
    c
}

/// `cmd` with the commands and operations plugins add: `locallibrary <plugin> <name>` for each,
/// and each at the place its manifest gives it (`clean`, `playlist import`). `collection --help`
/// lists those about rekordbox's collection (`"where": ["collection"]`).
pub fn add_to(mut cmd: clap::Command, plugins: &Plugins) -> clap::Command {
    let mut collection = Vec::new();
    for m in plugins.manifests() {
        let c = &m.contributes;
        let all: Vec<Cli<'_>> =
            c.commands.iter().map(Cli::Command).chain(c.operations.iter().map(Cli::Operation)).collect();
        if !all.is_empty() {
            let own = all.iter().map(|&hook| contributed(hook.name(), hook));
            let group = clap::Command::new(m.id.clone()).about(format!("{} (a plugin)", m.name));
            cmd = cmd.subcommand(group.subcommand_required(true).subcommands(own));
        }
        for &hook in &all {
            if hook.offered().contains(&Where::Collection) {
                let place = hook.cli().map_or_else(|| format!("{} {}", m.id, hook.name()), String::from);
                collection.push((place, hook.title()));
            }
            let Some(place) = hook.cli() else { continue };
            cmd = match place.split_once(' ') {
                Some((group, name)) => cmd.mut_subcommand(group, |g| g.subcommand(contributed(name, hook))),
                None => cmd.subcommand(contributed(place, hook)),
            };
        }
    }
    if collection.is_empty() {
        return cmd;
    }
    let width = collection.iter().map(|(place, _)| place.len()).max().unwrap_or(0);
    let listed: Vec<String> =
        collection.iter().map(|(place, title)| format!("  locallibrary {place:width$}  {title}")).collect();
    let more = format!("Plugins' commands about the collection:\n{}", listed.join("\n"));
    cmd.mut_subcommand("collection", |c| {
        let help = c.get_after_help().map(|h| format!("{h}\n\n{more}")).unwrap_or(more);
        c.after_help(help)
    })
}

/// A command or operation a plugin adds, as the command line gave it: where (its place, or the
/// plugin's id) and its own arguments.
pub struct Contributed {
    place: String,
    matches: ArgMatches,
}

/// Takes a plugin's command or operation out of `matches`, which [`crate::Cli`] doesn't know.
pub fn take(matches: &mut ArgMatches) -> Option<Contributed> {
    let plugins = plugins::host().ok()?;
    let (name, sub) = matches.subcommand()?;
    let nested = sub.subcommand_name().map(|n| format!("{name} {n}")).filter(|p| plugins.cli(p).is_some());
    let place = nested.unwrap_or_else(|| name.to_string());
    let ours = plugins.cli(&place).is_some() || plugins.manifest(&place).is_ok();
    if !ours {
        return None;
    }
    let (_, mut sub) = matches.remove_subcommand()?;
    let matches = if place.contains(' ') { sub.remove_subcommand()?.1 } else { sub };
    Some(Contributed { place, matches })
}

/// Runs a plugin's command (showing what it answers) or operation (planned, shown, asked about
/// and applied as any edit is).
pub fn run_contributed(c: Contributed, vault_path: &Option<PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let plugins = plugins::host()?;
    let (plugin, what, m) = match plugins.cli(&c.place) {
        Some((plugin, what)) => (plugin, what, &c.matches),
        None => {
            let (name, m) = c.matches.subcommand().context("a plugin's command")?;
            let manifest: &Manifest = plugins.manifest(&c.place)?;
            let operation = manifest.contributes.operations.iter().find(|o| o.name == name).map(Cli::Operation);
            let command = || manifest.contributes.commands.iter().find(|x| x.name == name).map(Cli::Command);
            (manifest.id.as_str(), operation.or_else(command).context("a plugin's command")?, m)
        }
    };
    let vault = crate::diff_cmd::existing_vault(vault_path)?;
    // A command about the collection alone has no drive to give.
    let drive = m.try_get_one::<String>(DRIVE).ok().flatten().cloned();
    match what {
        Cli::Command(command) if command.plan => {
            let mut params = params_of(command.params.as_ref(), m)?;
            let context = Context { drive, ..Context::default() };
            let planned = loop {
                let planning =
                    plugins.plan_command(plugin, &command.name, params.clone(), context.clone(), vault.as_ref(), ctx);
                match planning? {
                    CommandPlanned::Choose { choose: c } => params = c.answered(params, choose::ask(&c, out)?),
                    CommandPlanned::Plan(planned) => break planned,
                }
            };
            if !out.json {
                crate::export_cmd::render_written(&planned.summary, &planned.files, &[], &planned.warnings);
            }
            if let Some(o) = out.decide(m.get_flag(DRY_RUN_ID), "Run it?") {
                return Ok(out.not_applied(&planned, o));
            }
            let answer = planned.apply(vault.as_ref(), ctx)?;
            let names = view::names_on(context.drive.as_deref());
            Ok(out.applied(&planned, &answer, Outcome::Applied, || match &answer {
                CommandOutput::Headless(v) => view::headless(v),
                CommandOutput::View(v) => view::view(v, &names),
            }))
        }
        Cli::Command(command) => {
            let mut params = params_of(command.params.as_ref(), m)?;
            let context = Context { drive, ..Context::default() };
            // The rows (and items) drawn as they came, which the view has first.
            let drawn = Cell::new((0, 0));
            let shown = |p: loclib_plugin::Partial| {
                if !out.json {
                    view::plain(&p.rows, &p.items);
                    let (rows, items) = drawn.get();
                    drawn.set((rows + p.rows.len(), items + p.items.len()));
                }
            };
            let answer = loop {
                let run = plugins.run_command(
                    plugin,
                    &command.name,
                    params.clone(),
                    context.clone(),
                    vault.as_ref(),
                    ctx,
                    &shown,
                );
                match run? {
                    CommandOutput::View(View::Choose(c)) => {
                        // Run again, its rows come again.
                        drawn.set((0, 0));
                        params = c.answered(params, choose::ask(&c, out)?);
                    }
                    answer => break answer,
                }
            };
            let names = view::names_on(context.drive.as_deref());
            match answer {
                CommandOutput::Headless(v) => out.emit(&v, view::headless),
                CommandOutput::View(v) if drawn.get() == (0, 0) => out.emit_paged(&v, |v| view::view(v, &names)),
                CommandOutput::View(v) => out.emit(&v, |v| view::rest(v, drawn.get(), &names)),
            }
            Ok(ExitCode::SUCCESS)
        }
        Cli::Operation(op) => {
            let drive = crate::jobs_cmd::drive_or_default(drive, vault_path, &op.name)?;
            let mut params = params_of(op.params.as_ref(), m)?;
            let context = Context { drive: Some(drive.clone()), ..Context::default() };
            let planned = loop {
                match plugins.plan_op(plugin, &op.name, params.clone(), context.clone(), vault.as_ref(), ctx)? {
                    OpPlanned::Choose { choose: c } => params = c.answered(params, choose::ask(&c, out)?),
                    OpPlanned::Plan(planned) => break planned,
                }
            };
            if !out.json {
                heading(&planned.summary[0]);
            }
            crate::edit_cmd::confirm_and_apply(&drive, planned, m.get_flag(DRY_RUN_ID), out, ctx)
        }
    }
}

/// The params the command line gives: `--params`' object, with the flags given over it, and
/// `--choose`'s answers over those.
fn params_of(schema: Option<&Value>, m: &ArgMatches) -> Result<Value> {
    let mut params = match m.get_one::<String>(PARAMS) {
        Some(json) => match serde_json::from_str(json) {
            Ok(Value::Object(o)) => o,
            _ => return Err(usage(format!("--{PARAMS} takes a JSON object, not {json}"))),
        },
        None => Map::new(),
    };
    for (name, schema) in properties(schema) {
        let id = param_id(name);
        let raws: Vec<&str> = match takes(schema) {
            None => continue,
            Some(Takes::Switch) if m.get_flag(&id) => vec!["true"],
            Some(Takes::Switch) => continue,
            Some(_) => m.get_many::<String>(&id).into_iter().flatten().map(String::as_str).collect(),
        };
        if raws.is_empty() {
            continue;
        }
        let what = match params::positional(schema) {
            true => name.to_uppercase(),
            false => format!("--{}", params::flag(name, schema)),
        };
        params.insert(name.clone(), params::value(schema, &raws, &what).map_err(usage)?);
    }
    let answers: Vec<String> = m.get_many::<String>(CHOOSE_ID).into_iter().flatten().cloned().collect();
    params.extend(choose::given(&answers)?);
    Ok(Value::Object(params))
}

/// An exporter's, an importer's or a library source's (`what`) options from `--option
/// KEY=VALUE`s (one given again adds to a list or a map), each read as its schema says. A key it
/// doesn't take is refused.
pub fn options(what: &str, schema: Option<&Value>, given: &[String]) -> Result<Value> {
    let mut raws: Vec<(&str, Vec<&str>)> = Vec::new();
    for pair in given {
        let (key, raw) =
            pair.split_once('=').ok_or_else(|| usage(format!("--option takes KEY=VALUE, not {pair:?}")))?;
        let key = key.trim();
        match raws.iter_mut().find(|(k, _)| *k == key) {
            Some((_, values)) => values.push(raw),
            None => raws.push((key, vec![raw])),
        }
    }
    let mut options = Map::new();
    for (key, raws) in raws {
        let property = locallibrary::plugin::declared_option(what, schema, key).map_err(usage)?;
        options.insert(key.to_string(), params::value(property, &raws, &format!("the {key} option")).map_err(usage)?);
    }
    Ok(Value::Object(options))
}

#[cfg(test)]
mod tests;
