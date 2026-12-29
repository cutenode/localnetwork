//! The plugin host: plugins are programs locallibrary runs and talks to over their stdin and
//! stdout ([`loclib_plugin`]'s protocol), adding commands, operations, panels, track analyzers,
//! checks, exporters, importers, providers, accounts, destinations, services, library sources,
//! themes and settings, and listening for events. The CLI, the TUI and the RPC sidecar host them
//! through [`Plugins`].
//!
//! The app hands the host each plugin's manifest and how to start it: one locallibrary ships
//! ([`PluginSpec::built_in`]) has its manifest compiled in and is the locallibrary binary itself
//! (`plugin serve <id>`); one it doesn't, which a developer gives for a run, is held to a third
//! party's rules ([`Manifest::validate`]). A plugin starts when it's first used, in a folder of its
//! own in the vault, and must speak the protocol, describe itself exactly as its manifest does and
//! have the features (kinds of hooks) what it contributes needs (see [`Plugins::start`]); it's
//! stopped once it has been idle a while, started again after it crashed, and killed when it
//! doesn't stop as asked. None starts from an elevated process.
//!
//! Plugins never write to a drive. They read the library by calling back for the sidecar's read
//! methods their capabilities allow, within limits (see [`Reads`]), and reach the servers their
//! `net:` capabilities allow through the host (`net/fetch`), which fills in their secret settings
//! (kept in the keychain) and the tokens of the accounts they're given access to (signed in to by
//! the host, see [`Plugins::begin_account_sign_in`]). They write records in the Atmosphere
//! account, of the types their `atmosphere:write:` capabilities allow, through the host, which
//! checks each against its Lexicon and has the user confirm it ([`RecordWrite`]). An operation's
//! edits are planned and applied by the host as any edit plan is, and an exporter's overwrites,
//! and what a command planned first says it will do (see [`Plugins::plan_command`]), are confirmed
//! first. Answers too big for a message are files in a folder the host makes for each request
//! (`scratch`), which it reads itself; what a plugin keeps between requests goes in a folder of
//! its own in the vault (`plugins/<id>/data/`, its hooks' `data_dir`).
//! Analyzers' values go to the [`crate::fields`] vault, their beat grids, phrases and waveforms
//! to its overlay vault. What providers find for tracks, the host offers the user and makes the
//! edits of itself (see [`Plugins::provide`]), as it does of what importers read (see
//! [`Plugins::import_plan`]). A library source's tracks are copied to a drive only from the
//! folders the user chooses for it, each file checked by the host (see [`Plugins::plan_source_export`]).
//! What checks find joins the check before a set and doctor, and guards say what they make of an
//! edit plan before it's confirmed (see [`Plugins::run_checks`], [`Plugins::guard`]). A vault
//! destination keeps a copy of the vault, which the host alone decides the content of and checks
//! what it fetches back from ([`Plugins::vault_destination`]); a set destination publishes a set
//! once the user confirms, and the host keeps its link ([`Plugins::publish_plan`]). Plugins are
//! told of what happens as the front ends notice it ([`Plugins::deliver`]), and services run while
//! a front end that stays open does ([`Plugins::run_services`]); what either tells the user, the
//! front end shows ([`Options::notices`]), and nothing they suggest is planned unless the user
//! chooses to.

mod accounts;
mod analysis;
mod analyzers;
mod apply;
mod atmosphere;
mod blobs;
mod callbacks;
mod checks;
mod collection;
mod collection_library;
mod commands;
mod destinations;
mod events;
mod exports;
mod held;
mod imports;
pub(crate) mod net;
mod operations;
mod panels;
pub mod pin;
mod process;
mod providers;
mod secrets;
mod services;
mod settings;
mod sources;
mod write;

use std::ffi::OsString;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use indexmap::IndexMap;
use loclib_plugin::{Command, Context, Manifest, Operation, Selection, Where, check_params};
use rustc_hash::{FxHashMap, FxHashSet};
use serde_json::{Map, Value};

use crate::fields::Analyzer;
use crate::fields::roles::{Offered, RoleField, RoleOrPart};
use crate::keychain::Storage;
use crate::model::{Library, Track};
use crate::{Error, Result, flags};

pub use accounts::access::{Access, AccountId};
pub use accounts::ensure::{AccessQuestion, AskAccess, EnteredKeys};
pub use accounts::ready::Unready;
pub use accounts::restore::{AutoRestore, Chosen, Restoring};
#[cfg(feature = "account")]
pub(crate) use accounts::restore::{auto_restore, set_auto_restore};
pub use accounts::shared::{Account, AccountSignIn, AccountSignedIn, AccountSignedOut, Accounts};
pub use accounts::{REFRESH_BEFORE, WARN_DAYS, due_soon};
pub use analysis::{AnalysisPart, ApplyAnalysis, same_grid};
pub use analyzers::{Analyzed, Audio};
pub use apply::ApplyFields;
pub use atmosphere::RecordWrite;
pub(crate) use blobs::abandoned as abandoned_scratch;
pub use callbacks::Reads;
pub(crate) use checks::hosted;
pub use checks::{
    CheckChange, CheckSettings, Fix, MAX_TIMEOUT, MIN_TIMEOUT, PluginFix, TIMEOUT, check_timeout, set_check_timeout,
    set_hosted,
};
pub use commands::{CommandOutput, CommandPlanned, PluginCommand};
pub use destinations::{SetPublish, SetPublished, VaultDestination, destination_spec};
pub use events::{
    Event, MAX_SUGGESTED, PluginNotice, Suggestions, forget_suggested, keep_suggested, suggested, tracks_on,
};
pub use exports::{ExportFile, PluginExport};
pub use imports::{PluginImport, PluginImported};
pub use operations::OpPlanned;
pub use providers::{Found, Offer, Pick, PlanProvided, Provide, Provided, auto_pick, plan_provided, set_auto_pick};
pub(crate) use settings::{
    all_saved_settings, brought, host_settings, host_settings_to_change, keep_portable, portable_of, portable_settings,
    save_host_settings, save_settings, set_host_setting,
};
pub use write::{WRITE_ANALYZED, WriteAnalyzed};
// For the personal space alone.
#[cfg(feature = "account")]
pub(crate) use settings::{ByPlugin, unknown_of};
pub use sources::SourceExport;

pub(crate) use process::THREAD_ELEVATED;
use process::{Plugin, Slot};

/// A plugin's command or operation, as the command line runs it.
#[derive(Debug, Clone, Copy)]
pub enum Cli<'a> {
    Command(&'a Command),
    Operation(&'a Operation),
}

impl<'a> Cli<'a> {
    pub fn name(self) -> &'a str {
        match self {
            Cli::Command(c) => &c.name,
            Cli::Operation(o) => &o.name,
        }
    }

    pub fn title(self) -> &'a str {
        match self {
            Cli::Command(c) => &c.title,
            Cli::Operation(o) => &o.title,
        }
    }

    /// The JSON Schema of its params.
    pub fn params(self) -> Option<&'a Value> {
        match self {
            Cli::Command(c) => c.params.as_ref(),
            Cli::Operation(o) => o.params.as_ref(),
        }
    }

    /// Its own place on the command line, if it has one.
    pub fn cli(self) -> Option<&'a str> {
        match self {
            Cli::Command(c) => c.cli.as_deref(),
            Cli::Operation(o) => o.cli.as_deref(),
        }
    }

    /// Where its manifest offers it.
    pub fn offered(self) -> &'a [Where] {
        match self {
            Cli::Command(c) => &c.offered,
            Cli::Operation(o) => &o.offered,
        }
    }

    /// Whether it's planned and confirmed before it changes anything: an operation, or a command
    /// planned first.
    pub fn planned(self) -> bool {
        matches!(self, Cli::Operation(_) | Cli::Command(Command { plan: true, .. }))
    }

    /// Whether it's about the collection alone (`"where": ["collection"]`): no drive is named.
    pub fn collection_only(self) -> bool {
        self.offered() == [Where::Collection]
    }
}

/// How the app starts a plugin: a program and its arguments.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Launch {
    pub program: PathBuf,
    pub args: Vec<OsString>,
    /// Environment variables it's started without: those that would have it do something else
    /// first (answer a shell's completion request, say).
    pub env_remove: Vec<OsString>,
}

/// A plugin the app hands the host.
#[derive(Debug, Clone)]
pub struct PluginSpec {
    pub manifest: Manifest,
    pub launch: Launch,
    /// locallibrary ships it: its manifest was checked when locallibrary was built. Another's is
    /// checked here, and made printable, in every build.
    pub built_in: bool,
}

impl PluginSpec {
    /// A plugin locallibrary ships, from its manifest (`locallibrary-plugin.json`, compiled in).
    pub fn built_in(manifest: &str, launch: Launch) -> Result<PluginSpec> {
        let manifest = Manifest::parse(manifest).map_err(|e| Error::invalid(format!("a plugin's manifest: {e}")))?;
        Ok(PluginSpec::shipped(manifest, launch))
    }

    /// A plugin locallibrary ships, from its parsed manifest, which isn't checked again: the build
    /// that compiled it in refused it if [`Manifest::validate`] did, and checking it compiles its
    /// JSON Schemas against the 2020-12 meta-schema, about a millisecond on every run of the CLI.
    pub fn shipped(manifest: Manifest, launch: Launch) -> PluginSpec {
        PluginSpec { manifest, launch, built_in: true }
    }

    /// A plugin locallibrary doesn't ship, from its parsed manifest, checked in every build.
    pub fn third_party(manifest: Manifest, launch: Launch) -> Result<PluginSpec> {
        check_third_party(&manifest)?;
        Ok(PluginSpec { manifest, launch, built_in: false })
    }
}

/// [`Manifest::validate`] for a plugin locallibrary doesn't ship (see [`PluginSpec::third_party`]),
/// which may not name Local Network's token exchange (see [`token_exchange_refused`]), and names
/// only `flag` and `kill_switch` flags this locallibrary knows (the build checks those of the
/// plugins it ships).
fn check_third_party(m: &Manifest) -> Result<()> {
    m.validate().map_err(|e| manifest_error(m, e))?;
    token_exchange_refused(m).or_else(|| unknown_flag(m)).map_or(Ok(()), Err)
}

/// Each rule `m`, a plugin locallibrary doesn't ship, breaks (see [`Manifest::problems`]), Local
/// Network's token exchange and unknown flags included.
pub fn third_party_problems(m: &Manifest) -> Vec<String> {
    let problems = m.problems().into_iter().map(|e| manifest_error(m, e));
    problems.chain(token_exchange_refused(m)).chain(unknown_flag(m)).map(|e| e.to_string()).collect()
}

/// Why `m`, a plugin locallibrary doesn't ship, can't name Local Network's token exchange: it signs
/// people in as Local Network, so until plugins install from a reviewed registry (ADR 0008), only
/// plugins locallibrary ships use it.
fn token_exchange_refused(m: &Manifest) -> Option<Error> {
    let i = m.contributes.account_types.iter().position(|x| x.token_exchange.is_some())?;
    Some(Error::invalid(format!(
        "the {} plugin's manifest: contributes.account_types[{i}].token_exchange: only plugins locallibrary ships \
         use Local Network's token exchange, until plugins install from a reviewed registry",
        m.id
    )))
}

/// The first of `m`'s `flag` and `kill_switch` that isn't a flag this locallibrary knows.
fn unknown_flag(m: &Manifest) -> Option<Error> {
    let keys = [("flag", &m.flag), ("kill_switch", &m.kill_switch)];
    let (at, key) = keys
        .into_iter()
        .find_map(|(at, key)| Some((at, key.as_deref()?)).filter(|(_, k)| !flags::keys::ALL.contains(k)))?;
    Some(Error::invalid(format!("the {} plugin's manifest: {at}: {key:?} isn't a flag locallibrary knows", m.id)))
}

/// `e`, about `m`'s manifest.
fn manifest_error(m: &Manifest, e: loclib_plugin::ManifestError) -> Error {
    Error::invalid(format!("the {} plugin's manifest: {e}", m.id))
}

/// How the host runs plugins.
#[derive(Clone)]
pub struct Options {
    /// How long a plugin with nothing to do keeps running.
    pub idle: Duration,
    /// How long a plugin has to answer `hello` and `describe` once started.
    pub handshake: Duration,
    /// How long a plugin has to answer a request it was asked to cancel, and to exit once it's
    /// stopped (idle, or at [`Plugins::shutdown`]), before it's killed.
    pub grace: Duration,
    /// [`Options::grace`] for a long-running command (`"long_running": true`), which may be writing
    /// something big (a backup) it should tidy up before it answers.
    pub long_grace: Duration,
    /// The most read callbacks one plugin may have under way at once: more are refused.
    pub callbacks: usize,
    /// The most tracks analysed at once.
    pub analyses: usize,
    /// The most a request's scratch folder may hold, in bytes: its answer's files, and what
    /// `net/fetch` wrote there. And the most the images providers find for a [`Plugins::provide`]
    /// may come to in base64, all of them: past it the rest are left out.
    pub max_blobs: u64,
    /// The most candidates a [`Plugins::provide`] keeps for a track, from all its providers: past
    /// it the rest are left out.
    pub track_candidates: usize,
    /// The most candidates a [`Plugins::provide`] keeps for all the tracks: past it the rest are
    /// left out.
    pub candidates: usize,
    /// The most of a `net/fetch` answer given in a message, in bytes: a bigger one goes to a file
    /// in the scratch folder (`into_blob`).
    pub max_body: u64,
    /// Where plugins' secret settings are kept.
    pub secrets: Storage,
    /// `net/fetch` may reach servers on this computer (over http too), for tests: never in a
    /// build without debug assertions, whatever this says.
    pub test_loopback: bool,
    /// Plugins reach no server but this computer's, for tests (`LOCALLIBRARY_TEST_OFFLINE` in the
    /// CLI's), so none reaches MusicBrainz: only in builds with debug assertions.
    pub test_offline: bool,
    /// Plugins are given nothing: every request one sends the host (a read, `net/fetch`,
    /// `accounts/ensure`) is refused, whatever its capabilities, as `plugin check` runs one.
    pub isolated: bool,
    /// Where plugins' logs go: what they write to stderr (without terminal escapes), and what
    /// the host has to say about them. A front end drawing on the terminal gives its own.
    pub log: Log,
    /// The most events waiting to be sent to one plugin: past it the oldest is dropped.
    pub events: usize,
    /// What plugins tell the user (`host/notify`), and that a service was left off: each front
    /// end shows them its own way. Called on the thread reading the plugin, so it mustn't wait.
    pub notices: Notices,
    /// How the front end asks the user whether a plugin may use more of an account it has access
    /// to (`accounts/ensure`, see [`AskAccess`]): with none, the plugin is told how to give it. And
    /// whether a plugin may write a record in the Atmosphere account (`atmosphere/put_record`):
    /// with none, it isn't written.
    pub ask: Option<Arc<dyn AskAccess>>,
    /// How many times in a row a service that stopped or failed is started again before it's left
    /// off: the failure after the last of them is the one that does it.
    pub restarts: u32,
    /// How long a service that stopped waits to be started again, the first time: twice that the
    /// next, and so on.
    pub backoff: Duration,
}

/// Takes a line about a plugin, with the plugin's id.
pub type Log = Arc<dyn Fn(&str, &str) + Send + Sync>;

/// Takes what a plugin tells the user.
pub type Notices = Arc<dyn Fn(PluginNotice) + Send + Sync>;

/// What the switch turning one of a plugin's services on is named with, among its settings:
/// `services.<name>`.
pub const SERVICES: &str = "services.";

/// What the switch turning one of a plugin's schedules on (on this computer's scheduler) is named
/// with, among its settings: `schedules.<name>`.
pub const SCHEDULES: &str = "schedules.";

/// What the switch agreeing to one of a plugin's capabilities agreed to on its own is named with,
/// among its settings: `capabilities.<name>` (see [`loclib_plugin::Capability::agreed_apart`]).
pub const AGREED: &str = "capabilities.";

impl Default for Options {
    fn default() -> Options {
        Options {
            idle: Duration::from_secs(60),
            handshake: Duration::from_secs(10),
            grace: Duration::from_secs(5),
            long_grace: Duration::from_secs(60),
            callbacks: 8,
            analyses: 4,
            max_blobs: 512 << 20,
            track_candidates: 25,
            candidates: 50_000,
            max_body: 8 << 20,
            secrets: Storage::from_env(),
            test_loopback: false,
            test_offline: false,
            isolated: false,
            log: Arc::new(|id, line| eprintln!("{id}: {line}")),
            events: 64,
            notices: Arc::new(|n| eprintln!("{}: {}", n.plugin, n.message)),
            ask: None,
            restarts: 5,
            backoff: Duration::from_secs(1),
        }
    }
}

/// The plugins the app has, by id.
pub struct Plugins {
    plugins: IndexMap<String, Arc<Slot>>,
    /// What every plugin is hosted with.
    host: Arc<process::Host>,
}

impl Plugins {
    /// The host for `specs` (their manifests' text made printable, as all a plugin tells the host
    /// is), reading for them through `reads`. Refused: an invalid manifest of a plugin locallibrary
    /// doesn't ship (one it ships was checked when it was built, see [`PluginSpec::shipped`]), two
    /// plugins with one id, and two commands (or operations) with one `cli` place (the app checks
    /// them against its own commands).
    pub fn new(specs: Vec<PluginSpec>, reads: Arc<dyn Reads>, options: Options) -> Result<Plugins> {
        let host = Arc::new(process::Host::new(reads, options));
        let mut plugins = IndexMap::new();
        let mut cli: FxHashSet<String> = FxHashSet::default();
        for spec in specs {
            // Every manifest but, outside builds with debug assertions, those of the plugins
            // locallibrary ships: they print as they are, which its tests check, and this was a
            // tenth of the time of every run of the CLI.
            let spec = match spec.built_in && !cfg!(debug_assertions) {
                true => spec,
                false => PluginSpec {
                    manifest: process::printable_manifest(spec.manifest)
                        .map_err(|e| Error::invalid(format!("a plugin's manifest: {e}")))?,
                    ..spec
                },
            };
            let m = &spec.manifest;
            if !spec.built_in {
                check_third_party(m)?;
            }
            let commands = m.contributes.commands.iter().filter_map(|c| c.cli.as_deref());
            let operations = m.contributes.operations.iter().filter_map(|o| o.cli.as_deref());
            if let Some(name) = commands.chain(operations).find(|n| !cli.insert(n.to_string())) {
                return Err(Error::invalid(format!("the {} plugin's command {name:?} is another plugin's too", m.id)));
            }
            if plugins.contains_key(&m.id) {
                return Err(Error::invalid(format!("two plugins are called {:?}", m.id)));
            }
            let id = m.id.clone();
            plugins.insert(id, Arc::new(Slot::new(spec.manifest, spec.launch, host.clone())));
        }
        let account_plugins = plugins.iter().filter(|(_, s)| s.manifest.is_account_plugin());
        let account_plugins = account_plugins.map(|(id, s)| (id.clone(), Arc::downgrade(&s.plugin))).collect();
        // Set here only, once every plugin is.
        let _ = host.account_plugins.set(account_plugins);
        Ok(Plugins { plugins, host })
    }

    /// Each plugin's manifest, in the order the app gave them.
    pub fn manifests(&self) -> impl Iterator<Item = &Manifest> {
        self.plugins.values().map(|s| &s.manifest)
    }

    pub fn manifest(&self, plugin: &str) -> Result<&Manifest> {
        Ok(&self.slot(plugin)?.manifest)
    }

    /// The command or operation with a place of its own on the command line (`import`,
    /// `playlist import`), with its plugin's id.
    pub fn cli(&self, place: &str) -> Option<(&str, Cli<'_>)> {
        self.manifests().find_map(|m| {
            let c = &m.contributes;
            let command = c.commands.iter().find(|c| c.cli.as_deref() == Some(place)).map(Cli::Command);
            let operation = || c.operations.iter().find(|o| o.cli.as_deref() == Some(place)).map(Cli::Operation);
            Some((m.id.as_str(), command.or_else(operation)?))
        })
    }

    /// Every analyzer at the version installed, with what its manifest declares.
    fn installed(&self) -> impl Iterator<Item = (Analyzer, &loclib_plugin::Analyzer)> {
        self.manifests().flat_map(|m| {
            m.contributes
                .analyzers
                .iter()
                .map(|a| (Analyzer { plugin: m.id.clone(), analyzer: a.name.clone(), version: a.version.clone() }, a))
        })
    }

    /// Every analyzer, at the version installed: whose values [`crate::api::track_fields_of`]
    /// reads.
    pub fn analyzers(&self) -> Vec<Analyzer> {
        self.installed().map(|(a, _)| a).collect()
    }

    /// The analyzers' fields with each role, and their beat grids, phrases and waveforms (each a
    /// part of the analysis), in the order the app gave the plugins: what it tells the readers
    /// ([`crate::fields::roles::set_offered`]).
    pub fn roles(&self) -> Offered {
        let mut offered = Offered::new();
        for (analyzer, declared) in self.installed() {
            let roles = declared.roles.iter().map(|(role, field)| (RoleOrPart::Role(*role), field));
            let part = |kind: loclib_plugin::FieldType| {
                AnalysisPart::ALL.into_iter().find(|p| p.kind() == kind).map(RoleOrPart::Part)
            };
            let parts = declared.fields.iter().filter_map(|(field, kind)| Some((part(*kind)?, field)));
            for (at, field) in roles.chain(parts) {
                let field = RoleField { analyzer: analyzer.clone(), field: field.clone() };
                offered.entry(at).or_default().push(field);
            }
        }
        offered
    }

    /// How the plugin's analyzers say their field `field` is shown, if they say.
    pub fn display(&self, plugin: &str, field: &str) -> Option<&loclib_plugin::FieldDisplay> {
        let analyzers = &self.plugins.get(plugin)?.manifest.contributes.analyzers;
        analyzers.iter().find_map(|a| a.display.get(field))
    }

    /// Every analyzer's fields but its beat grids, phrases and waveforms (no columns), by name as
    /// filters and sorts name them (`sound.bpm`), with their types: in the order the plugins, and
    /// their analyzers, declare them.
    pub fn fields(&self) -> crate::fields::Declared {
        let all = self.manifests().flat_map(|m| m.contributes.analyzers.iter().map(move |a| (m, a)));
        let columns =
            all.flat_map(|(m, a)| a.fields.iter().map(move |(name, &kind)| (format!("{}.{name}", m.id), kind)));
        columns.filter(|(_, kind)| !kind.is_structured()).collect()
    }

    /// Whether the plugin is running now. Never waits.
    pub fn is_running(&self, plugin: &str) -> bool {
        self.slot(plugin).is_ok_and(|s| s.is_running())
    }

    /// Stops every plugin running, all at once, once the events waiting for it are sent (for as
    /// long as it may take to start and stop) and its services stopped, each given its grace to
    /// exit before it's killed. They start again when used, but services only once they're run
    /// again. One already stopping (idle, or another caller's shutdown) is waited for: once this
    /// returns, each has exited and its folder in the temporary folder is gone, so the host can
    /// exit. But for one a hook under way holds: it's let go once the hook is answered, and stops
    /// then, on that hook's thread.
    pub fn shutdown(&self) {
        std::thread::scope(|s| {
            for slot in self.plugins.values() {
                s.spawn(|| {
                    slot.sent_events(slot.host.options.handshake + slot.host.options.grace);
                    slot.stop_services();
                    slot.stop();
                });
            }
        });
    }

    /// Stops every service, each given its grace, all at once.
    pub fn stop_services(&self) {
        std::thread::scope(|s| {
            for slot in self.plugins.values() {
                s.spawn(|| slot.stop_services());
            }
        });
    }

    fn slot(&self, plugin: &str) -> Result<&Arc<Slot>> {
        self.plugins.get(plugin).ok_or_else(|| Error::NotFound(format!("plugin {plugin:?}")))
    }
}

/// Services hold their plugin until they're stopped.
impl Drop for Plugins {
    fn drop(&mut self) {
        self.stop_services();
    }
}

impl Plugin {
    /// The plugin's contribution of a kind (`what`) named `name`, among `all` (named by
    /// `named`).
    fn declared<'a, T>(&self, what: &str, name: &str, all: &'a [T], named: fn(&T) -> &str) -> Result<&'a T> {
        let id = &self.manifest.id;
        all.iter()
            .find(|c| named(c) == name)
            .ok_or_else(|| Error::NotFound(format!("the {id} plugin's {what} {name:?}")))
    }
}

/// What `schema` (a contribution's `params` or `options`) says the option `key` takes, or why it
/// takes no such option, naming the contribution as `what` (`source`, `format`): the command
/// line's `--option` and the sidecar refuse an undeclared option in the same words.
pub fn declared_option<'a>(what: &str, schema: Option<&'a Value>, key: &str) -> std::result::Result<&'a Value, String> {
    let properties = schema.and_then(|s| s["properties"].as_object());
    if let Some(property) = properties.and_then(|p| p.get(key)) {
        return Ok(property);
    }
    let all: Vec<&str> = properties.into_iter().flatten().map(|(name, _)| name.as_str()).collect();
    Err(match all.is_empty() {
        true => format!("this {what} has no options, not even {key:?}"),
        false => format!("this {what} has no option {key:?}: its options are {}", all.join(", ")),
    })
}

/// A source's, an exporter's or an importer's (`what`) `options`, as [`fitting`] makes them,
/// refusing one `schema` doesn't declare as [`declared_option`] says it. (A command's or an
/// operation's params aren't held to theirs: plugins take ones they don't list.)
fn fitting_options(what: &str, schema: Option<&Value>, options: Value, context: &Context) -> Result<Value> {
    for key in options.as_object().into_iter().flat_map(Map::keys) {
        let pointer = format!("/{}", key.replace('~', "~0").replace('/', "~1"));
        declared_option(what, schema, key).map_err(|e| Error::Invalid(e).with("path", pointer))?;
    }
    fitting(schema, options, context)
}

/// `params` as a hook takes them, once they fit `schema` (a contribution's `params` or
/// `options`): `null` is none, and one filled in from the selection (`x-from`) that isn't given is
/// what `context` (as the plugin gets it) has selected, if anything; given as `null`, it's none
/// (cleared, rather than left to the selection) and left out. Where they don't fit is
/// `fields.path`, as the sidecar says it.
fn fitting(schema: Option<&Value>, params: Value, context: &Context) -> Result<Value> {
    let mut params = if params.is_null() { Value::Object(Map::new()) } else { params };
    if let Value::Object(given) = &mut params {
        for (name, property) in schema.and_then(|s| s["properties"].as_object()).into_iter().flatten() {
            let Some(from) = Selection::of(property).ok().flatten() else { continue };
            match given.get(name) {
                Some(Value::Null) => {
                    given.remove(name);
                }
                Some(_) => {}
                None => given.extend(from.value(context).map(|v| (name.clone(), v))),
            }
        }
    }
    check_params(schema, &params).map_err(|e| {
        let path = e.data.and_then(|d| d.fields.get("path").cloned());
        let invalid = Error::Invalid(e.message);
        match path {
            Some(path) => invalid.with("path", path),
            None => invalid,
        }
    })?;
    Ok(params)
}

/// An export's tracks by id, for finding many: [`Library::track`] for each would scan the library
/// each time. Collected from the back, so the first of a repeated id wins, as there.
fn by_id(library: &Library) -> FxHashMap<u32, &Track> {
    library.tracks.iter().rev().map(|t| (t.id, t)).collect()
}

/// Each of `ids`' tracks, or an error naming the first the library lacks.
fn tracks_named<'a>(library: &'a Library, ids: &[u32]) -> Result<Vec<&'a Track>> {
    let by_id = by_id(library);
    ids.iter().map(|&id| by_id.get(&id).copied().ok_or_else(|| Error::no_track(id))).collect()
}

#[cfg(test)]
mod tests;
