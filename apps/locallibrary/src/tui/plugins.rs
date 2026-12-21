//! Plugins in the player: their commands and operations in the palette, and in the menus their
//! manifests say (`where`: the actions menu, `e`, for the tracks selected or a playlist, and the
//! drive menu; those about rekordbox's collection, which no menu is for, in the palette alone, run
//! without a drive), a form for their params (see [`super::form`]), and each run in the background
//! as any task is (esc stops one). A command's answer shows in a panel; an operation's plan, and a
//! command's planned first, are confirmed as any plan is (the operation's then applied as any edit
//! is, and undone with `u`). A question either asks first is a
//! list to choose from (several, one after another), after which it runs again with the answers.
//! Each plugin's settings are a form, kept in the vault, with a switch for each of its services,
//! and its access to the vault's accounts is beside them, as is signing in to and out of those; a
//! plugin wanting more of an account it has access to asks in a form of its own.
//! What the other families of hooks add (cover art and tags from providers, analyzers, checks,
//! exports, imports, what plugins tell the user and suggest) is in a module each. Nothing here tells one plugin from another: it's
//! all drawn from their manifests, through the host the command line uses (see
//! [`crate::plugins`]).

pub(super) mod access;
mod accounts;
mod analyzers;
pub(super) mod checks;
mod events;
mod exporters;
pub(super) mod importers;
pub(super) mod keys;
pub(super) mod panels;
pub(super) mod providers;
pub(super) mod restoring;
mod sources;
mod themes;

use std::path::{Path, PathBuf};

use locallibrary::Vault;
use locallibrary::op::AnyPlanned;
use locallibrary::plugin::{Cli, CommandOutput, CommandPlanned, Offer, OpPlanned};
use loclib_plugin::{Capability, Choice, Command, Context, Mode, Partial, Setting, SettingType, View, Where};
use serde_json::{Map, Value, json};

use super::app::{App, Level, View as Screen};
use super::drives::{Report, Tone};
use super::edits::{Modal, Target};
use super::form::{For, Form};
use super::keymap::Act;
use super::palette::{Item, Picker, Then};
use crate::plugin_cmd::view::{Drawn, Names};
use crate::plugins::params::{cell, properties};

pub use access::AccessChoice;

/// A plugin's command or operation, and where it runs: the drive, and what's selected there (its
/// context's drive is the drive's).
#[derive(Clone)]
pub struct Run {
    pub plugin: &'static str,
    pub hook: Cli<'static>,
    pub root: Option<PathBuf>,
    pub context: Context,
}

impl Run {
    /// Its title, as its manifest has it.
    pub fn title(&self) -> &'static str {
        self.hook.title()
    }

    /// The JSON Schema of its params.
    pub fn params(&self) -> Option<&'static Value> {
        self.hook.params()
    }
}

/// A plugin's question being asked, and what answering it goes on to.
pub enum Asking {
    /// A command's or an operation's: its next question, until `answers` has one for each, then
    /// it runs again with them.
    Hook { run: Run, params: Value, choice: Choice, answers: Vec<Vec<Value>> },
    /// Which of the candidates providers found for a track: then the next track's, then the plan.
    Offer { offer: Offer, choice: Choice, fetching: providers::Fetching },
}

impl Asking {
    /// The question being asked.
    pub fn choice(&self) -> &Choice {
        match self {
            Asking::Hook { choice, answers, .. } => choice.questions().nth(answers.len()).expect("one left to ask"),
            Asking::Offer { choice, .. } => choice,
        }
    }
}

/// Every place a command or an operation may be offered: the palette offers them all.
pub const EVERYWHERE: [Where; 4] = [Where::Track, Where::Playlist, Where::Drive, Where::Collection];

/// A plugin's command or operation, as a menu offers it.
pub struct Offered {
    pub plugin: &'static str,
    pub name: &'static str,
    /// Where its manifest offers it.
    pub offered: &'static [Where],
    /// Its title as the player's own are named (see [`named`]), ending in … when it asks for
    /// params first.
    pub label: String,
    /// Its plugin's name.
    pub by: &'static str,
    /// Why it can't run here, if it can't.
    pub unavailable: Option<String>,
    /// Its command on the command line (`clean`), which finds it in the palette too.
    pub cli: Option<&'static str>,
}

/// Plugins' commands and operations offered in a menu of one of `places`, as it offers them with
/// a `drive` open or without one. An operation always needs a drive; a command, when its plugin
/// reads one, unless it's about the collection alone.
pub fn offered(drive: bool, places: &[Where]) -> Vec<Offered> {
    let Ok(plugins) = crate::plugins::host() else { return Vec::new() };
    let why = (!drive).then_some("open a drive first");
    let mut all = Vec::new();
    for m in plugins.manifests() {
        let c = &m.contributes;
        let reads = m.capabilities.iter().any(reads_drive);
        let hooks = c.commands.iter().map(Cli::Command).chain(c.operations.iter().map(Cli::Operation));
        for hook in hooks {
            let offered = hook.offered();
            if !offered.iter().any(|w| places.contains(w)) {
                continue;
            }
            let needs_drive = matches!(hook, Cli::Operation(_)) || (reads && !hook.collection_only());
            let asks = if properties(hook.params()).next().is_some() { "…" } else { "" };
            all.push(Offered {
                plugin: &m.id,
                name: hook.name(),
                offered,
                label: format!("{}{asks}", named(hook.title())),
                by: &m.name,
                unavailable: why.filter(|_| needs_drive).map(String::from),
                cli: hook.cli(),
            });
        }
    }
    all
}

/// The plugin's command a plan of one planned first is (`<plugin>.command.<name>`), and the
/// plugin's name.
pub fn planned_command(operation: &str) -> Option<(&'static str, &'static Command)> {
    let (plugin, name) = operation.split_once(".command.")?;
    let m = crate::plugins::host().ok()?.manifest(plugin).ok()?;
    Some((&m.name, m.contributes.commands.iter().find(|c| c.name == name && c.plan)?))
}

/// A title as the player names its own commands: its first letter lowercase, unless it starts a
/// name in capitals (`M3U`).
pub(super) fn named(title: &str) -> String {
    let mut chars = title.chars();
    match (chars.next(), chars.next()) {
        (Some(first), Some(second)) if !second.is_uppercase() && !second.is_numeric() => {
            first.to_lowercase().chain(title.chars().skip(1)).collect()
        }
        _ => title.to_string(),
    }
}

/// Who planned `operation` (as a plan is called), if plugins did: the name of the plugin whose
/// operation (`<plugin>.<name>`), library source (`<plugin>.source.<source>`) or, with `export`,
/// export (`<plugin>.export.<format>`) it is; or
/// `Plugins` for an edit the host plans from what plugins found or worked out (`plugins.provide`,
/// `plugins.apply_fields`).
pub fn planned_by(operation: &str, export: bool) -> Option<&'static str> {
    if !export && operation.starts_with("plugins.") {
        return Some("Plugins");
    }
    let mut all = crate::plugins::host().ok()?.manifests();
    let ours = all.find(|m| {
        let c = &m.contributes;
        match (operation.strip_prefix(m.id.as_str()).and_then(|rest| rest.strip_prefix('.')), export) {
            (Some(rest), true) => {
                rest.strip_prefix("export.").is_some_and(|f| c.exporters.iter().any(|e| e.format == f))
            }
            (Some(name), false) => {
                let source = name.strip_prefix("source.").is_some_and(|s| c.sources.iter().any(|x| x.name == s));
                source || c.operations.iter().any(|o| o.name == name)
            }
            (None, _) => false,
        }
    });
    ours.map(|m| m.name.as_str())
}

/// Settings as a form's JSON Schema: each as text, a number, a switch, one of its choices, a
/// path or a password, said with its title and its default, and a folder the plugin may upload
/// from (`uploads`, see [`crate::plugins::uploads_from`]) saying so.
fn settings_schema(settings: &[Setting], uploads: &[String]) -> Value {
    let properties: Map<String, Value> = settings
        .iter()
        .map(|s| {
            let mut p = match s.kind {
                SettingType::Number => json!({ "type": "number" }),
                SettingType::Boolean => json!({ "type": "boolean" }),
                SettingType::Enum => json!({ "type": "string", "enum": s.choices }),
                SettingType::File | SettingType::Directory => json!({ "type": "string", "x-path": true }),
                SettingType::String => json!({ "type": "string" }),
                // Typed as a password is (see `super::form::Field::is_secret`).
                SettingType::Secret => json!({ "type": "string", "writeOnly": true }),
            };
            let default = match (s.kind, &s.default) {
                // Never filled in: it's kept as it is unless something's typed.
                (SettingType::Secret, _) => " (empty keeps it)".to_string(),
                (_, Some(d)) => format!(" (empty for {})", cell(d)),
                (_, None) => String::new(),
            };
            let uploads = match uploads.contains(&s.key) {
                true => format!(": {}", crate::plugins::UPLOADS_FROM),
                false => String::new(),
            };
            p["description"] = Value::from(format!("{}{default}{uploads}", s.title));
            (s.key.clone(), p)
        })
        .collect();
    json!({ "type": "object", "properties": properties })
}

/// Whether a plugin with `capability` reads a drive: it names one when it calls back.
fn reads_drive(capability: &Capability) -> bool {
    use Capability::*;
    matches!(
        capability,
        LibraryRead
            | AnalysisRead
            | ArtworkRead
            | DriveInfo
            | HealthRead
            | SettingsRead
            | PlaysRead
            | SetsRead
            | CollectionRead
    )
}

/// A view a command (or a panel) answered, as a panel's lines: each kind as plain text (see
/// [`crate::plugin_cmd::view::lines`]), an item's detail under its label, a section's title as a
/// heading. `names` names the tracks of a `track` column.
pub fn view_lines(v: &View, names: Names<'_>) -> Vec<(Tone, String)> {
    let mut lines = Vec::new();
    for line in crate::plugin_cmd::view::lines(v, names) {
        match line {
            Drawn::Heading(title) => lines.push((Tone::Heading, title)),
            Drawn::Item { label, detail, depth } => {
                let indent = "  ".repeat(depth);
                lines.push((Tone::Text, format!("{indent}{label}")));
                lines.extend(detail.map(|d| (Tone::Faint, format!("{indent}  {d}"))));
            }
            Drawn::Columns(headings) => lines.push((Tone::Columns, headings)),
            Drawn::Row(row) => lines.push((Tone::Row, row)),
            Drawn::Text(text) => lines.extend(text.lines().map(|l| (Tone::Text, l.to_string()))),
            Drawn::Missing => lines.push((Tone::Faint, "nothing to show".into())),
        }
    }
    lines
}

impl App {
    /// The open library's track `id` as it's named (`Artist - Title`), for a view's `track` cells.
    pub(super) fn track_name(&self, id: u32) -> Option<String> {
        self.loaded.as_ref()?.library.track(id).map(|t| t.display_name())
    }

    /// Every plugin's commands and operations offered in a menu of one of `places`, analyzers,
    /// export and import formats, as the palette and the drive menu list them for the drive at
    /// `root`: by title, with the plugin's name beside each.
    pub(super) fn plugin_items(&self, root: Option<&Path>, places: &[Where]) -> Vec<(Act, Item)> {
        let drive = root.is_some();
        let all = offered(drive, places).into_iter();
        let mut items: Vec<(Act, Item)> = all
            .map(|o| {
                let words = o.cli.unwrap_or_default().to_string();
                (Act::Plugin(o.plugin, o.name), Item { unavailable: o.unavailable, words, ..Item::new(o.label, o.by) })
            })
            .collect();
        if places.contains(&Where::Track) {
            let fetching = providers::fetches(drive).into_iter();
            items.extend(
                fetching.map(|(kind, label, by, why)| {
                    (Act::Fetch(kind), Item { unavailable: why, ..Item::new(label, by) })
                }),
            );
        }
        let Ok(plugins) = crate::plugins::host() else { return items };
        // An analyzer reads the tracks' audio files, an exporter the library, an importer's file is
        // about its tracks and a library source writes one: on a drive, as a command.
        let why = (!drive).then_some("open a drive first");
        // Each family's, in the order the palette lists them (a family's placed as loclib-plugin's
        // `hooks` says).
        // A set's formats run on the set open: the palette names them anyway, saying so, and a
        // drive's menu doesn't.
        let (set, sets) = (self.open_set().is_some(), places.contains(&Where::Track));
        // The palette's and a drive's menu analyze the tracks picked too, named as they are: with
        // none, the one the player or the library would take, saying why it can't. A drive's menu
        // runs it only on tracks on that drive.
        let drive_menu = !places.contains(&Where::Track);
        let picks = (!drive_menu || places.contains(&Where::Drive)).then(|| self.analyze_picks());
        let picked = picks.as_ref().map(|p| match p {
            Ok((at, _, what)) if drive_menu && root != Some(at.as_path()) => (what.as_str(), Some("not on this drive")),
            Ok((_, _, what)) => (what.as_str(), None),
            Err(why) => (if self.deck_showing() { "the playing track" } else { "the selected track" }, Some(*why)),
        });
        for m in plugins.manifests() {
            items.extend(analyzers::items(m, why, why, picked));
            items.extend(exporters::items(m, why, set, sets));
            items.extend(importers::items(m, why));
            items.extend(sources::items(m, why));
        }
        items
    }

    /// The drive at `root`, when there's one; else `None`, saying so.
    fn drive_open(&mut self, root: Option<PathBuf>) -> Option<PathBuf> {
        if root.is_none() {
            self.toast("open a drive first", Level::Info);
        }
        root
    }

    /// The settings of each plugin that has some (or a service), signing in to and out of its
    /// accounts, giving it access to the vault's and signing in to an account of each type an
    /// account plugin provides, then signing out of each account the vault keeps, the providers'
    /// and the checks' settings when there are any, and the themes to draw in when a plugin has
    /// one, as the palette lists them, wherever it's open.
    pub(super) fn settings_items(&self) -> Vec<(Act, Item)> {
        let Ok(plugins) = crate::plugins::host() else { return Vec::new() };
        let mut items = Vec::new();
        for m in plugins.manifests() {
            let settings = (Act::PluginSettings(&m.id), Item::new(format!("{} plugin settings…", m.name), &m.name));
            let has_settings = plugins.setting_list(&m.id).is_ok_and(|l| !l.is_empty());
            items.extend(Some(settings).filter(|_| has_settings));
            items.extend(access::items(m));
            items.extend(accounts::sign_in_items(m));
        }
        items.extend(accounts::sign_out_items(plugins, &self.vault_root));
        let providers =
            providers::providing(plugins, None).map(|by| (Act::ProviderSettings, Item::new("provider settings…", by)));
        let checks = checks::checking(plugins).map(|by| (Act::CheckSettings, Item::new("check settings…", by)));
        items.extend(providers);
        items.extend(checks);
        items.extend(themes::items());
        items
    }

    /// A plugin's settings in a form, each filled in as it's set now (else its default), and a
    /// switch for each of its services.
    pub(super) fn plugin_settings(&mut self, plugin: &'static str) {
        let Ok(plugins) = crate::plugins::host() else { return };
        let (Ok(m), Ok(listed)) = (plugins.manifest(plugin), plugins.setting_list(plugin)) else { return };
        let vault = Vault::open(&self.vault_root).ok();
        let now = plugins.settings(plugin, vault.as_ref()).unwrap_or_default();
        let filled: Map<String, Value> = now.into_iter().collect();
        let schema = Some(settings_schema(&listed, &crate::plugins::uploads_from(m)));
        let form = Form::with(format!("{} settings", m.name), schema, &filled, For::Settings(plugin));
        self.modal = Some(Modal::Form(form));
    }

    /// Keep a plugin's settings as the form has them (`given`), in the background: those that
    /// changed, each left empty put back to its default, and each secret typed in (one left
    /// empty is kept). A service turned on starts, and one turned off stops.
    pub(super) fn save_settings(&mut self, plugin: &'static str, given: Value) {
        let Ok(plugins) = crate::plugins::host() else { return };
        let (Ok(m), Ok(listed)) = (plugins.manifest(plugin), plugins.setting_list(plugin)) else { return };
        let vault_root = self.vault_root.clone();
        self.task("Saving settings".into(), move |_| {
            let vault = Vault::open_or_init(&vault_root)?;
            let now = plugins.settings(plugin, Some(&vault))?;
            let mut changed = 0;
            for s in &listed {
                let value = given.get(&s.key);
                let typed = value.and_then(Value::as_str).is_some_and(|v| !v.is_empty());
                if s.kind == SettingType::Secret && !typed {
                    continue;
                }
                if s.kind == SettingType::Secret || value.or(s.default.as_ref()) != now.get(&s.key) {
                    crate::plugins::schedules::set_setting(plugins, plugin, &vault, &s.key, value.cloned())?;
                    changed += 1;
                }
            }
            if changed > 0 && !m.contributes.services.is_empty() {
                plugins.run_services(Some(&vault));
            }
            let said = match changed {
                0 => "nothing changed".to_string(),
                _ => format!("{} settings saved", m.name),
            };
            Ok(Box::new(move |app: &mut App| {
                if changed > 0 {
                    app.panels.stale(plugin);
                }
                app.toast(said, Level::Info);
            }))
        });
    }

    /// The drive at `root` as the plugin host names it to a plugin (by id, else by name): what a
    /// param from the selection is filled in with, here as on the command line and in the
    /// sidecar.
    pub(super) fn plugin_drive(&self, root: &Path) -> Option<String> {
        let (_, id, name) = self.plugin_drives().find(|(r, ..)| *r == root)?;
        Some(id.map_or(name, |id| id.to_string()))
    }

    /// Where the drive a plugin names (by id, else by name) is mounted: one listed or open, never
    /// a path ([`App::plugin_drive`] the other way round). Why not, when none is or several are.
    pub(super) fn named_drive(&self, drive: &str) -> Result<PathBuf, String> {
        let mut roots: Vec<&Path> = Vec::new();
        for (root, id, name) in self.plugin_drives() {
            let named = id.is_some_and(|id| id.to_string() == drive) || name == drive;
            if named && !roots.contains(&root) {
                roots.push(root);
            }
        }
        match roots[..] {
            [root] => Ok(root.to_path_buf()),
            [] => Err(format!("{drive} isn't plugged in")),
            _ => Err(format!("more than one drive is named {drive}")),
        }
    }

    /// The drives listed, then the one open: where each is mounted, its id and its name.
    fn plugin_drives(&self) -> impl Iterator<Item = (&Path, Option<uuid::Uuid>, String)> {
        let listed = self
            .drives
            .iter()
            .map(|d| (d.root.as_path(), d.id, d.name.clone().unwrap_or_else(|| d.volume_name.clone())));
        listed.chain(self.loaded.as_ref().map(|l| (l.root(), l.device.id(), l.device.name())))
    }

    /// What's selected, as a plugin's hook takes it: the tracks (by id) and the playlist (not a
    /// folder) the actions menu works on, and the set open.
    fn context(&self, t: &Target) -> Context {
        let l = self.loaded.as_ref().filter(|l| l.root() == t.root);
        let ids = l.map(|l| t.tracks.iter().filter_map(|p| l.index_of(p)).map(|i| l.library.tracks[i].id).collect());
        let playlist = t.node.clone().filter(|(_, folder)| !folder).map(|(path, _)| path);
        Context { playlist, tracks: ids.unwrap_or_default(), set: self.open_set(), ..Context::default() }
    }

    /// A plugin's command or operation from the palette: on the drive actions work on, with what's
    /// selected in the library.
    pub(super) fn plugin_here(&mut self, plugin: &'static str, name: &'static str) {
        let target = (self.view == Screen::Library).then(|| self.target()).flatten();
        self.plugin_act(plugin, name, self.action_drive(), target.as_ref());
    }

    /// A plugin's command or operation, on the drive at `root` with what `target` selects: its
    /// form first when it takes params.
    pub(super) fn plugin_act(
        &mut self,
        plugin: &'static str,
        name: &'static str,
        root: Option<PathBuf>,
        target: Option<&Target>,
    ) {
        let Ok(m) = crate::plugins::host().and_then(|p| p.manifest(plugin)) else { return };
        let c = &m.contributes;
        let command = c.commands.iter().find(|x| x.name == name).map(Cli::Command);
        let Some(hook) = command.or_else(|| c.operations.iter().find(|x| x.name == name).map(Cli::Operation)) else {
            return;
        };
        let context = target.map(|t| self.context(t)).unwrap_or_default();
        // One about the collection alone runs on no drive.
        let root = root.filter(|_| !hook.collection_only());
        let context = Context { drive: root.as_deref().and_then(|r| self.plugin_drive(r)), ..context };
        let run = Run { plugin, hook, root, context };
        match properties(run.params()).next() {
            None => self.run_plugin(run, Value::Null),
            Some(_) => self.modal = Some(Modal::Form(Form::new(run))),
        }
    }

    /// Run a plugin's command with `params` in the background, what it answers showing once it's
    /// done; or plan its operation, or a command planned first, the plan to confirm showing once
    /// it's made. A question any asks first is a list to choose from: answered, it runs again with
    /// the answer.
    pub(super) fn run_plugin(&mut self, run: Run, params: Value) {
        let Ok(plugins) = crate::plugins::host() else { return };
        let again = run.clone();
        let Run { plugin, hook, root, context } = run;
        let context = Context { drive: root.as_ref().map(|r| r.display().to_string()), ..context };
        let vault_root = self.vault_root.clone();
        match hook {
            Cli::Command(command) if command.plan => {
                self.task("Planning".into(), move |ctx| {
                    let vault = Vault::open(&vault_root).ok();
                    let name = &command.name;
                    let planned = plugins.plan_command(plugin, name, params.clone(), context, vault.as_ref(), ctx);
                    Ok(Box::new(move |app: &mut App| match planned {
                        Ok(CommandPlanned::Choose { choose }) => {
                            app.ask(Asking::Hook { run: again, params, choice: choose, answers: Vec::new() })
                        }
                        other => {
                            let plan = other.and_then(CommandPlanned::plan).map(|p| Box::new(p) as Box<dyn AnyPlanned>);
                            // On no drive, for one about the collection alone.
                            app.planned(root.unwrap_or_default(), None, plan)
                        }
                    }))
                });
            }
            Cli::Command(command) => {
                let title = command.title.clone();
                self.task_showing(title.clone(), move |ctx, show| {
                    let vault = Vault::open(&vault_root).ok();
                    let partial = |p: Partial| {
                        let title = title.clone();
                        show(Box::new(move |app: &mut App| app.show_partial(title, p)));
                    };
                    let name = &command.name;
                    let answer =
                        plugins.run_command(plugin, name, params.clone(), context, vault.as_ref(), ctx, &partial)?;
                    Ok(Box::new(move |app: &mut App| match answer {
                        CommandOutput::View(View::Choose(choice)) => {
                            app.ask(Asking::Hook { run: again, params, choice, answers: Vec::new() })
                        }
                        answer => app.show_answer(title, answer),
                    }))
                });
            }
            Cli::Operation(op) => {
                let Some(root) = root else { return self.toast("open a drive first", Level::Info) };
                if self.unplugged(&root) {
                    return;
                }
                self.task("Planning".into(), move |ctx| {
                    let vault = Vault::open(&vault_root).ok();
                    let planned = plugins.plan_op(plugin, &op.name, params.clone(), context, vault.as_ref(), ctx);
                    Ok(Box::new(move |app: &mut App| match planned {
                        Ok(OpPlanned::Choose { choose }) => {
                            app.ask(Asking::Hook { run: again, params, choice: choose, answers: Vec::new() })
                        }
                        other => {
                            let plan = other.and_then(OpPlanned::plan).map(|p| Box::new(p) as Box<dyn AnyPlanned>);
                            app.planned(root, None, plan)
                        }
                    }))
                });
            }
        }
    }

    /// Ask a plugin's question: a list of its items to choose from (any of them, marked with
    /// space, when it takes several), titled with how far along it is when it's one of several.
    pub(super) fn ask(&mut self, asking: Asking) {
        let c = asking.choice();
        let title = match &asking {
            Asking::Hook { choice, answers, .. } if !choice.more.is_empty() => {
                format!("{} ({} of {})", c.title, answers.len() + 1, choice.more.len() + 1)
            }
            _ => c.title.clone(),
        };
        let items = c.items.iter().map(|i| Item::new(i.label.clone(), i.detail.clone().unwrap_or_default()));
        let (items, multi) = (items.collect::<Vec<_>>(), c.multi);
        let n = items.len();
        let mut p = Picker::new(title, items, Then::Choose(Box::new(asking)));
        if multi {
            p.marks = Some(vec![false; n]);
        }
        self.modal = Some(Modal::Pick(p));
    }

    /// Go on with what was chosen for `asking`: the values of the items chosen. A hook's next
    /// question is asked, and once each has its answer the hook runs again.
    pub(super) fn answer(&mut self, asking: Asking, values: Vec<Value>) {
        match asking {
            Asking::Hook { run, params, choice, mut answers } => {
                answers.push(values);
                match answers.len() > choice.more.len() {
                    true => self.run_plugin(run, choice.answered(params, answers)),
                    false => self.ask(Asking::Hook { run, params, choice, answers }),
                }
            }
            Asking::Offer { offer, fetching, .. } => self.answer_offer(offer, fetching, values),
        }
    }

    /// Rows (or items) a view command sent in parts, added to the panel it's in as they come
    /// (opened for the first): until it answers, then its view replaces them.
    pub(super) fn show_partial(&mut self, title: String, p: Partial) {
        let mut report = match self.modal.take() {
            Some(Modal::Report(r)) if r.title == title => r,
            None => Report { title, lines: Vec::new(), scroll: 0 },
            // Something else is open: the view shows once it answers.
            other => return self.modal = other,
        };
        let rows = p.rows.iter().map(|r| (Tone::Row, r.iter().map(cell).collect::<Vec<_>>().join("  ")));
        report.lines.extend(rows);
        for i in p.items {
            report.lines.push((Tone::Text, i.label));
            report.lines.extend(i.detail.map(|d| (Tone::Faint, format!("  {d}"))));
        }
        self.modal = Some(Modal::Report(report));
    }

    /// What a command planned first answered once its plan was applied (`report`, as JSON): a view
    /// if it's a view command, else as any command's answer.
    pub(super) fn show_planned_answer(&mut self, command: &Command, report: Value) {
        let answer = match command.mode {
            Mode::View => serde_json::from_value(report.clone()).map(CommandOutput::View),
            Mode::Headless => Ok(CommandOutput::Headless(report.clone())),
        };
        self.show_answer(command.title.clone(), answer.unwrap_or(CommandOutput::Headless(report)));
    }

    /// What a command answered: nothing or a line of text as a message, a view in a panel
    /// (titled as it says, else as the command is), and anything else in a panel as it is.
    pub(super) fn show_answer(&mut self, title: String, answer: CommandOutput) {
        let (title, lines) = match answer {
            CommandOutput::Headless(Value::Null) => return self.toast(format!("{title}: done"), Level::Info),
            CommandOutput::Headless(Value::String(s)) if !s.contains('\n') => return self.toast(s, Level::Info),
            CommandOutput::Headless(Value::String(s)) => (title, s.lines().map(|l| (Tone::Text, l.into())).collect()),
            CommandOutput::Headless(v) => {
                let text = serde_json::to_string_pretty(&v).unwrap_or_default();
                (title, text.lines().map(|l| (Tone::Text, l.into())).collect())
            }
            CommandOutput::View(v) => {
                let names = |id| self.track_name(id);
                (v.title().map_or(title, String::from), view_lines(&v, &names))
            }
        };
        self.modal = Some(Modal::Report(Report { title, lines, scroll: 0 }));
    }
}

#[cfg(test)]
mod tests;
