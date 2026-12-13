//! `locallibrary-plugin.json`: who a plugin is, what it may call back for and why, and what it adds
//! to locallibrary. Hosts draw the contributions; plugins never ship UI code.

use std::borrow::Cow;
use std::fmt;
use std::path::Path;
use std::str::FromStr;

use rustc_hash::FxHashSet;
use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use semver::{Version, VersionReq};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{Context, PROTOCOL_VERSION, RpcError, hooks};

/// Read tolerantly: a key this side doesn't know is left out (see [`Manifest::unknown`]), and a
/// manifest locallibrary ships may have none, which its build checks.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Manifest {
    /// The JSON Schema editors check it with (`manifest.schema.json`). Nothing else reads it.
    #[serde(rename = "$schema", default, skip_serializing_if = "Option::is_none")]
    pub schema: Option<String>,
    /// Lowercase letters, digits, `-` and `_`, starting with a letter.
    pub id: String,
    /// The plugin's name, as hosts show it to the user. Not empty.
    pub name: String,
    /// The plugin's version (semver).
    pub version: String,
    /// The protocol versions it speaks, as a semver requirement (`^0.3`).
    pub protocol: String,
    /// A feature flag it needs on, by its key in the repository's `flags/catalog/`
    /// (`youtubeDestination`): while it's off for whoever is signed in, the host leaves the plugin
    /// out and says why.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub flag: Option<String>,
    /// A kill switch, by its key there (`pauseMusicbrainzLookups`): while it's on, the host leaves
    /// the plugin out.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kill_switch: Option<String>,
    /// What it may call back for, each with why (see [`Capability`]).
    #[serde(default)]
    pub capabilities: Capabilities,
    /// The account types it asks for, and the scopes of each it needs.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub accounts: Vec<hooks::accounts::AccountNeed>,
    /// What it adds to locallibrary, by kind (see [`Contributions`]).
    #[serde(default)]
    pub contributes: Contributions,
    /// How often the host may send `net/fetch` requests to some of the hosts it talks to.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub net: Vec<NetLimit>,
    /// The Lexicon documents of the record types its `atmosphere:write:` capabilities name, as
    /// their authorities publish them, and of the definitions they refer to.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub lexicons: Vec<Value>,
    /// The keys [`Manifest::parse`] left out, where they were (`contributes.commands[0].colour`).
    #[serde(skip)]
    #[schemars(skip)]
    unknown: LeftOut,
}

/// [`Manifest::unknown`]: not part of what a manifest says, so two manifests saying the same are
/// equal whatever else they had. A plugin describes itself without them, and the host compares
/// that with the manifest it read.
#[derive(Debug, Clone, Default)]
struct LeftOut(Vec<String>);

impl PartialEq for LeftOut {
    fn eq(&self, _: &LeftOut) -> bool {
        true
    }
}

// A field for each family of hooks, in the order `describe` and the sidecar's contract show them
// (a family's placed as `crate::hooks` says), and the settings.
/// What a plugin adds to locallibrary (`contributes`): its hooks, by family, and its settings.
/// Hosts draw each one their own way. Each is empty unless the manifest says.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(default)]
pub struct Contributions {
    /// The account types it provides: how to sign in to a service, and what each of its scopes
    /// lets a plugin do there. A plugin that provides one is an account plugin, which adds nothing
    /// else.
    pub account_types: Vec<hooks::account_types::AccountType>,
    /// The commands it adds, run with `command/run`: each answers any JSON, or a view to draw.
    pub commands: Vec<hooks::commands::Command>,
    /// Where it keeps things for the user somewhere else: copies of the vault (`vault`), or sets
    /// it publishes (`set`).
    pub destinations: Vec<hooks::destinations::Destination>,
    /// What it's told of as it happens (`event/notify`).
    pub events: Vec<hooks::events::Listener>,
    /// The changes it plans as edits (`op/plan`), which the host confirms and applies.
    pub operations: Vec<hooks::operations::Operation>,
    /// What it shows under a track's details (`panel/render`).
    pub panels: Vec<hooks::panels::Panel>,
    /// The values it works out for each track from its audio (`track/analyze`), which the host
    /// keeps as columns.
    pub analyzers: Vec<hooks::analyzers::Analyzer>,
    /// What it finds on a drive (`check/run`), and says about a plan before it's applied
    /// (`plan/check`).
    pub checks: Vec<hooks::checks::Check>,
    /// The formats of other programs it writes a drive's export, a set or a mix in, on this
    /// computer (`export/write`).
    pub exporters: Vec<hooks::exporters::Exporter>,
    /// The files of other programs it reads what they kept about tracks, and the plays they
    /// logged, from (`import/read`).
    pub importers: Vec<hooks::importers::Importer>,
    /// What it finds for tracks, such as cover art or tags (`provide/candidates`), for the user to
    /// choose from.
    pub providers: Vec<hooks::providers::Provider>,
    /// Its commands this computer's scheduler runs every few hours, once the user turns each on.
    pub schedules: Vec<hooks::schedules::Schedule>,
    /// What it keeps running while a host is open (`service/start`), once the user turns it on.
    pub services: Vec<hooks::services::Service>,
    /// The exports it reads from somewhere on this computer (`library/read`), which the host
    /// builds a drive from.
    pub sources: Vec<hooks::sources::LibrarySource>,
    /// Its themes: colours for hosts to draw in.
    pub themes: Vec<hooks::themes::Theme>,
    /// Its settings, which the host stores and shows, and gives its hooks in `context.settings`
    /// (all but secrets).
    pub settings: Vec<Setting>,
}

/// Where a host offers a command or an operation: in the menu of the tracks selected, of a
/// playlist, or of a drive; or, for a command alone, with what's about rekordbox's collection on
/// this computer rather than a drive (`collection`). A host's palette has every one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Where {
    /// In the menu of the tracks selected.
    Track,
    /// In a playlist's menu.
    Playlist,
    /// In a drive's menu.
    Drive,
    /// About this computer's rekordbox collection, not a track, a playlist or a drive: run without
    /// one (a backup of the collection, say). Commands only: an operation edits a drive.
    Collection,
}

impl Where {
    /// As a manifest names it (`track`).
    pub fn name(self) -> &'static str {
        match self {
            Where::Track => "track",
            Where::Playlist => "playlist",
            Where::Drive => "drive",
            Where::Collection => "collection",
        }
    }
}

/// Where a command or an operation is offered when its manifest doesn't say: a drive's menu.
pub(crate) fn on_a_drive() -> Vec<Where> {
    vec![Where::Drive]
}

/// What a param's (or option's) JSON Schema says about giving it on the command line, under its
/// `x-cli` keyword: `{ flag = "from" }`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct CliHints {
    /// Its flag, rather than the one its name makes (`--min-bpm` for `min_bpm`): a name.
    pub flag: Option<String>,
    /// Given without a flag, after the drive (`playlist import DRIVE FILE`): a string, and one
    /// param at most.
    pub positional: bool,
}

impl CliHints {
    /// `property`'s hints (none, without `x-cli`).
    pub fn of(property: &Value) -> Result<CliHints, String> {
        let Some(hints) = property.get("x-cli") else { return Ok(CliHints::default()) };
        let hints = CliHints::deserialize(hints).map_err(|e| e.to_string())?;
        if let Some(flag) = hints.flag.as_deref().filter(|f| !is_name(f)) {
            return Err(format!("its flag {flag:?} isn't a name: {NAME_RULE}"));
        }
        if hints.positional && property["type"] != "string" {
            return Err("only a string is positional".into());
        }
        Ok(hints)
    }
}

/// Whether `property` (a param's or option's JSON Schema) is a file or folder on the computer
/// (`x-path = true`), which must be given as an absolute path: a plugin runs in a folder of its
/// own (`<vault>/plugins/<id>/work/`), and hosts in others.
pub fn is_path(property: &Value) -> bool {
    property.get("x-path") == Some(&Value::Bool(true))
}

/// What a host fills a param in with when it isn't given (its `x-from`): what the user has
/// selected where they run it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Selection {
    /// `selection.tracks`: the tracks selected, by id (a list of integers).
    #[serde(rename = "selection.tracks")]
    Tracks,
    /// `selection.playlist`: the playlist open, by path (a string).
    #[serde(rename = "selection.playlist")]
    Playlist,
    /// `selection.drive`: the drive, by id or name (a string).
    #[serde(rename = "selection.drive")]
    Drive,
}

impl Selection {
    /// `property`'s, if it has one: of a type that holds it.
    pub fn of(property: &Value) -> Result<Option<Selection>, String> {
        let Some(from) = property.get("x-from") else { return Ok(None) };
        let named = Selection::deserialize(from)
            .map_err(|_| "is selection.tracks, selection.playlist or selection.drive".to_string())?;
        let (fits, holds) = match named {
            Selection::Tracks => (property["type"] == "array" && property["items"]["type"] == "integer", "integers"),
            Selection::Playlist | Selection::Drive => (property["type"] == "string", "a string"),
        };
        match fits {
            true => Ok(Some(named)),
            false => Err(format!("{from} is {holds}, which the param isn't")),
        }
    }

    /// What it is in `context`, if there's something selected.
    pub fn value(self, context: &Context) -> Option<Value> {
        match self {
            Selection::Tracks if context.tracks.is_empty() => None,
            Selection::Tracks => Some(context.tracks.clone().into()),
            Selection::Playlist => context.playlist.clone().map(Value::from),
            Selection::Drive => context.drive.clone().map(Value::from),
        }
    }
}

/// A setting the host stores and shows in its settings.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Setting {
    /// Its name, as hooks are given it in `context.settings`: lowercase letters, digits, `-` and
    /// `_`, starting with a letter, each key once.
    pub key: String,
    /// What the user sees it called. Not empty.
    pub title: String,
    /// What kind of value it holds.
    #[serde(rename = "type")]
    pub kind: SettingType,
    /// Its value until the user sets one, of its type. A secret has none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default: Option<Value>,
    /// What an `enum` setting can be.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub choices: Vec<String>,
}

/// What kind of value a setting holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum SettingType {
    /// Text.
    String,
    /// A number.
    Number,
    /// `true` or `false`.
    Boolean,
    /// One of `choices`.
    Enum,
    /// A file on the computer, by its path.
    File,
    /// A folder. It has no default: which folder a plugin may send files from (see `body_blob`) is
    /// the user's to choose.
    Directory,
    /// A password or a key: kept in the system's keychain, never shown, and given to the plugin
    /// only as the host fills it into its `net/fetch` requests. It has no default.
    Secret,
}

impl Setting {
    /// Whether `value` can be this setting's: of its type (for an enum, one of its choices; for
    /// a secret, a string that isn't empty).
    pub fn accepts(&self, value: &Value) -> bool {
        match self.kind {
            SettingType::String | SettingType::File | SettingType::Directory => value.is_string(),
            SettingType::Number => value.is_number(),
            SettingType::Boolean => value.is_boolean(),
            SettingType::Enum => value.as_str().is_some_and(|v| self.choices.iter().any(|c| c == v)),
            SettingType::Secret => value.as_str().is_some_and(|v| !v.is_empty()),
        }
    }
}

/// `net`: at most `per_second` `net/fetch` requests a second to `host`, one of the plugin's `net:`
/// capabilities as it's written (`musicbrainz.org`, `*.archive.org`), however many hooks are under
/// way: the limit the server asks its clients to keep.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct NetLimit {
    /// One of the plugin's `net:` capabilities as it's written, without `net:` (`musicbrainz.org`,
    /// `*.archive.org`). Each host is limited once.
    pub host: String,
    /// How many `net/fetch` requests a second the host sends there at most: at least 1/3600 (one
    /// an hour).
    pub per_second: f64,
    /// Why this limit: whose rule it is.
    pub reason: String,
}

/// A capability a manifest asks for, and why: the reason is shown wherever someone decides whether
/// to trust the plugin (`plugin info`, `plugin check`, the prompt before it first runs).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct CapabilityNeed {
    /// What it may do.
    pub capability: Capability,
    /// Why it needs to, in the plugin's own words: never blank.
    pub reason: String,
}

/// The capabilities a manifest asks for, in its order, each with why.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(transparent)]
pub struct Capabilities(Vec<CapabilityNeed>);

impl Capabilities {
    /// Whether `capability` is one of them.
    pub fn contains(&self, capability: &Capability) -> bool {
        self.iter().any(|c| c == capability)
    }

    /// Each capability, in the manifest's order.
    pub fn iter(&self) -> impl Iterator<Item = &Capability> {
        self.0.iter().map(|n| &n.capability)
    }

    /// Each capability with why it's asked for.
    pub fn needs(&self) -> &[CapabilityNeed] {
        &self.0
    }

    /// Whether it asks for none.
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

/// The same capabilities in the same order, whatever their reasons.
impl<const N: usize> PartialEq<[Capability; N]> for Capabilities {
    fn eq(&self, other: &[Capability; N]) -> bool {
        self.iter().eq(other)
    }
}

impl FromIterator<CapabilityNeed> for Capabilities {
    fn from_iter<I: IntoIterator<Item = CapabilityNeed>>(needs: I) -> Capabilities {
        Capabilities(needs.into_iter().collect())
    }
}

/// What a plugin may call back for. A closed list: a manifest naming another is refused.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum Capability {
    /// `library:read`: read a drive's tracks and playlists.
    LibraryRead,
    /// `analysis:read`: read tracks' analysis (beat grids, cues, phrases, waveforms) and what
    /// analyzers worked out.
    AnalysisRead,
    /// `artwork:read`: read tracks' cover art.
    ArtworkRead,
    /// `drive:info`: see the drives and their details.
    DriveInfo,
    /// `health:read`: check drives' health.
    HealthRead,
    /// `vault:read`: read the vault's exports and snapshots.
    VaultRead,
    /// `settings:read`: read the drives' My Settings and the player models.
    SettingsRead,
    /// `plays:read`: read what players recorded.
    PlaysRead,
    /// `sets:read`: read the user's sets.
    SetsRead,
    /// `account:status`: see whether the user is signed in to their Atmosphere account.
    AccountStatus,
    /// `collection:read`: read rekordbox's collection on this computer.
    CollectionRead,
    /// Read rekordbox's own files on this computer, to back them up: where they are, whether
    /// rekordbox is running, a copy of `master.db` and what its tracks' files are.
    CollectionFiles,
    /// Keep rekordbox's sign-in tokens (its cloud agent's, for rekordbox's cloud and Dropbox) in a
    /// copy of `master.db` (`collection.copy`'s `with_credentials`): such a copy signs in as the DJ
    /// wherever it ends up. The person agrees to it on its own (see [`Capability::agreed_apart`]).
    CollectionSignIn,
    /// `library:plan`: plan changes to playlists and tracks, which the user confirms.
    LibraryPlan,
    /// `library:delete`: plan removing tracks, playlists and their entries, which the user
    /// confirms.
    LibraryDelete,
    /// Delete tracks whose files the undo copy leaves out (`delete_without_undo_copy`), for tracks
    /// rekordbox's next export puts back: undoing can't bring those files back, so the person
    /// agrees to it on its own (see [`Capability::agreed_apart`]).
    LibraryDeleteWithoutUndoCopy,
    /// `tags:plan`: plan changes to tracks' My Tags, which the user confirms.
    TagsPlan,
    /// `cues:plan`: plan changes to tracks' cues, which the user confirms.
    CuesPlan,
    /// `artwork:plan`: plan changes to tracks' cover art, which the user confirms.
    ArtworkPlan,
    /// Plan writing beat grids, phrases and waveforms into tracks' analysis files.
    AnalysisPlan,
    /// Told of drives plugged in, unplugged, changed and saved into the vault, and sets coming
    /// back (`event/notify`).
    EventsDrives,
    /// Told of the sidecar's requests finishing.
    EventsJobs,
    /// Told of plans applied.
    EventsPlans,
    /// Told of rekordbox's library on this computer changing (`master.db` written) and of rekordbox
    /// starting and quitting, while a host is open.
    EventsCollection,
    /// Read files in the folders the user chooses for a read of its library sources: the host
    /// copies only audio files in them (links resolved), whatever the plugin says.
    FsRead,
    /// `net:<host>`: it talks to this server through the host (`net/fetch`), or with
    /// `net:*.<domain>` to any server below that domain. Shown to the user; a native plugin can't
    /// be held to it.
    Net(String),
    /// `exec:<program>`: it runs this program (`ffmpeg`), found on `PATH`. Shown to the user and
    /// nothing more: plugins aren't sandboxed, so the host can't hold one to it.
    Exec(String),
    /// `atmosphere:write:<nsid>`: it writes records of this type (an NSID, never a pattern) in the
    /// Atmosphere account signed in to the host (`atmosphere/put_record`), each one the user
    /// confirms, and may upload files there for them to link to (`atmosphere/upload_blob`).
    AtmosphereWrite(String),
}

impl Capability {
    /// Every capability but `net:<host>`, `exec:<program>` and `atmosphere:write:<nsid>`.
    pub const NAMED: [Capability; 25] = [
        Capability::LibraryRead,
        Capability::AnalysisRead,
        Capability::ArtworkRead,
        Capability::DriveInfo,
        Capability::HealthRead,
        Capability::VaultRead,
        Capability::SettingsRead,
        Capability::PlaysRead,
        Capability::SetsRead,
        Capability::AccountStatus,
        Capability::CollectionRead,
        Capability::CollectionFiles,
        Capability::CollectionSignIn,
        Capability::LibraryPlan,
        Capability::LibraryDelete,
        Capability::LibraryDeleteWithoutUndoCopy,
        Capability::TagsPlan,
        Capability::CuesPlan,
        Capability::ArtworkPlan,
        Capability::AnalysisPlan,
        Capability::EventsDrives,
        Capability::EventsJobs,
        Capability::EventsPlans,
        Capability::EventsCollection,
        Capability::FsRead,
    ];

    /// Whether the person agrees to it on its own, apart from trusting the plugin: it's off until
    /// they turn it on, and while it's off only the calls that need it fail. Each of these does
    /// what can't be undone or leaves locallibrary's hands.
    pub fn agreed_apart(&self) -> bool {
        matches!(self, Capability::CollectionSignIn | Capability::LibraryDeleteWithoutUndoCopy)
    }

    /// Its name, unless it names a host, a program or a record type.
    fn name(&self) -> Option<&'static str> {
        Some(match self {
            Capability::LibraryRead => "library:read",
            Capability::AnalysisRead => "analysis:read",
            Capability::ArtworkRead => "artwork:read",
            Capability::DriveInfo => "drive:info",
            Capability::HealthRead => "health:read",
            Capability::VaultRead => "vault:read",
            Capability::SettingsRead => "settings:read",
            Capability::PlaysRead => "plays:read",
            Capability::SetsRead => "sets:read",
            Capability::AccountStatus => "account:status",
            Capability::CollectionRead => "collection:read",
            Capability::CollectionFiles => "collection:files",
            Capability::CollectionSignIn => "collection:sign-in",
            Capability::LibraryPlan => "library:plan",
            Capability::LibraryDelete => "library:delete",
            Capability::LibraryDeleteWithoutUndoCopy => "library:delete-without-undo-copy",
            Capability::TagsPlan => "tags:plan",
            Capability::CuesPlan => "cues:plan",
            Capability::ArtworkPlan => "artwork:plan",
            Capability::AnalysisPlan => "analysis:plan",
            Capability::EventsDrives => "events:drives",
            Capability::EventsJobs => "events:jobs",
            Capability::EventsPlans => "events:plans",
            Capability::EventsCollection => "events:collection",
            Capability::FsRead => "fs:read",
            Capability::Net(_) | Capability::Exec(_) | Capability::AtmosphereWrite(_) => return None,
        })
    }
}

impl Capability {
    /// Whether it's `net:` for `host` (as a URL has it, in lowercase): that host, or one below
    /// the domain of a `net:*.<domain>`.
    pub fn reaches(&self, host: &str) -> bool {
        let Capability::Net(allowed) = self else { return false };
        let allowed = allowed.to_ascii_lowercase();
        match allowed.strip_prefix("*.") {
            Some(domain) => host.strip_suffix(domain).is_some_and(|below| below.ends_with('.') && below.len() > 1),
            None => host == allowed,
        }
    }
}

impl fmt::Display for Capability {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Capability::Net(host) => write!(f, "net:{host}"),
            Capability::Exec(program) => write!(f, "{EXEC}{program}"),
            Capability::AtmosphereWrite(nsid) => write!(f, "{ATMOSPHERE_WRITE}{nsid}"),
            named => f.write_str(named.name().unwrap_or_default()),
        }
    }
}

/// What an `atmosphere:write:<nsid>` capability starts with.
const ATMOSPHERE_WRITE: &str = "atmosphere:write:";

/// What an `exec:<program>` capability starts with.
const EXEC: &str = "exec:";

/// A program's name as `PATH` finds it: letters, digits, `.`, `-` and `_`, no path.
fn is_program(program: &str) -> bool {
    !program.is_empty()
        && program.len() <= 64
        && !program.starts_with('.')
        && program.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}

/// A host name, or `*.` and a domain: no scheme, path, port or spaces.
fn is_host(host: &str) -> bool {
    let host = host.strip_prefix("*.").unwrap_or(host);
    !host.is_empty() && host.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
}

impl FromStr for Capability {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, String> {
        if let Some(host) = s.strip_prefix("net:") {
            return match is_host(host) {
                true => Ok(Capability::Net(host.into())),
                false => Err(format!("{s:?} names no host: net:<host> or net:*.<domain>, like net:musicbrainz.org")),
            };
        }
        if let Some(program) = s.strip_prefix(EXEC) {
            return match is_program(program) {
                true => Ok(Capability::Exec(program.into())),
                false => Err(format!("{s:?} names no program: exec:<program>, its name alone, like exec:ffmpeg")),
            };
        }
        if let Some(nsid) = s.strip_prefix(ATMOSPHERE_WRITE) {
            return match hooks::atmosphere::is_nsid(nsid) {
                true => Ok(Capability::AtmosphereWrite(nsid.into())),
                false => Err(format!(
                    "{s:?} names no record type: atmosphere:write:<nsid>, its authority in lowercase, like \
                     atmosphere:write:fm.plyr.track"
                )),
            };
        }
        Capability::NAMED.into_iter().find(|c| c.name() == Some(s)).ok_or_else(|| {
            let known: Vec<_> = Capability::NAMED.iter().filter_map(Capability::name).collect();
            format!(
                "unknown capability {s:?}: one of {}, net:<host>, exec:<program> or atmosphere:write:<nsid>",
                known.join(", ")
            )
        })
    }
}

impl Serialize for Capability {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.collect_str(self)
    }
}

impl<'de> Deserialize<'de> for Capability {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        String::deserialize(d)?.parse().map_err(serde::de::Error::custom)
    }
}

impl JsonSchema for Capability {
    fn schema_name() -> Cow<'static, str> {
        "Capability".into()
    }

    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        let named: Vec<_> = Capability::NAMED.iter().filter_map(Capability::name).collect();
        json_schema!({
            "type": "string",
            "anyOf": [
                { "enum": named },
                { "pattern": "^net:(\\*\\.)?[A-Za-z0-9.-]+$" },
                { "pattern": "^exec:[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}$" },
                { "pattern": "^atmosphere:write:[a-z][a-z0-9.-]*\\.[A-Za-z][A-Za-z0-9]*$" },
            ],
        })
    }
}

/// Why a manifest couldn't be read, or isn't valid.
#[derive(Debug, thiserror::Error)]
pub enum ManifestError {
    /// It couldn't be read: its syntax, a key it must have and doesn't, or a value of the wrong
    /// type.
    #[error("{0}")]
    Parse(#[from] serde_json::Error),
    /// `at` says where (`contributes.commands[1].name`).
    #[error("{at}: {message}")]
    Invalid {
        /// The key's place in the manifest (`contributes.commands[1].name`).
        at: String,
        /// What's wrong with it.
        message: String,
    },
}

pub(crate) fn invalid(at: impl Into<String>, message: impl Into<String>) -> ManifestError {
    ManifestError::Invalid { at: at.into(), message: message.into() }
}

/// What [`is_name`] takes.
pub(crate) const NAME_RULE: &str = "lowercase letters, digits, - and _, starting with a letter";

/// Lowercase letters, digits, `-` and `_`, starting with a letter, at most 64 bytes.
pub(crate) fn is_name(s: &str) -> bool {
    s.len() <= 64
        && s.starts_with(|c: char| c.is_ascii_lowercase())
        && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
}

/// Each of `names` (`at[i].field`) a valid name, used once.
pub(crate) fn unique_names<'a>(
    at: &str,
    field: &str,
    names: impl IntoIterator<Item = (usize, &'a str)>,
) -> Result<(), ManifestError> {
    let mut seen = FxHashSet::default();
    for (i, name) in names {
        if !is_name(name) {
            return Err(invalid(format!("{at}[{i}].{field}"), format!("{name:?} isn't a name: {NAME_RULE}")));
        }
        if !seen.insert(name) {
            return Err(invalid(format!("{at}[{i}].{field}"), format!("{name:?} is used twice")));
        }
    }
    Ok(())
}

/// `schema` (at `at`), when there is one, a valid JSON Schema for an object, whose properties'
/// [`CliHints`] can be read.
pub(crate) fn object_schema(at: String, schema: Option<&Value>) -> Result<(), ManifestError> {
    let Some(schema) = schema else { return Ok(()) };
    if schema.get("type") != Some(&Value::from("object")) {
        return Err(invalid(at, "must be a JSON Schema for an object (\"type\": \"object\")"));
    }
    jsonschema::validator_for(schema).map_err(|e| invalid(&at, format!("isn't a valid JSON Schema: {e}")))?;
    let mut positional = None;
    for (name, property) in schema["properties"].as_object().into_iter().flatten() {
        let at = format!("{at}.properties.{name}");
        if !is_param_name(name) {
            return Err(invalid(at, format!("{name:?} isn't a param's name: {PARAM_RULE}")));
        }
        let hints = CliHints::of(property).map_err(|e| invalid(format!("{at}.x-cli"), e))?;
        if hints.positional
            && let Some(other) = positional.replace(name)
        {
            return Err(invalid(format!("{at}.x-cli"), format!("{other:?} is positional already")));
        }
        let paths = property["type"] == "string" || property["items"]["type"] == "string";
        match property.get("x-path") {
            None => {}
            Some(Value::Bool(_)) if paths => {}
            Some(_) => return Err(invalid(format!("{at}.x-path"), "is true or false, on a string or a list of them")),
        }
        Selection::of(property).map_err(|e| invalid(format!("{at}.x-from"), e))?;
    }
    Ok(())
}

/// `offered` (at `at`) names somewhere, each place once.
pub(crate) fn offered_in(at: String, offered: &[Where]) -> Result<(), ManifestError> {
    if offered.is_empty() {
        return Err(invalid(at, "names no place: track, playlist, drive or collection"));
    }
    let mut seen = FxHashSet::default();
    match offered.iter().find(|w| !seen.insert(*w)) {
        Some(w) => Err(invalid(at, format!("{} is there twice", w.name()))),
        None => Ok(()),
    }
}

/// Where `path` is in a manifest, as its errors say (`contributes.commands[0].colour`).
fn at(path: &serde_ignored::Path<'_>) -> String {
    use serde_ignored::Path;
    match path {
        Path::Root => String::new(),
        Path::Seq { parent, index } => format!("{}[{index}]", at(parent)),
        Path::Map { parent, key } => match at(parent) {
            parent if parent.is_empty() => key.clone(),
            parent => format!("{parent}.{key}"),
        },
        Path::Some { parent } | Path::NewtypeStruct { parent } | Path::NewtypeVariant { parent } => at(parent),
    }
}

/// What [`is_param_name`] takes.
const PARAM_RULE: &str = "lowercase letters, digits and _, starting with a letter";

/// A params or options property's name: one a host can make a flag of.
fn is_param_name(s: &str) -> bool {
    s.len() <= 64
        && s.starts_with(|c: char| c.is_ascii_lowercase())
        && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
}

/// What [`is_flag_key`] takes.
const FLAG_RULE: &str = "a lowercase letter, then letters and digits";

/// A feature flag's key, as the repository's `flags/catalog/` names them (`pauseMusicbrainzLookups`).
fn is_flag_key(s: &str) -> bool {
    s.len() <= 64 && s.starts_with(|c: char| c.is_ascii_lowercase()) && s.chars().all(|c| c.is_ascii_alphanumeric())
}

/// A place on the command line: one or two names (`clean`, `playlist import`).
fn is_cli_path(s: &str) -> bool {
    let words: Vec<&str> = s.split(' ').collect();
    words.len() <= 2 && words.iter().all(|w| is_name(w))
}

/// Whether `params` fit `schema`, a contribution's `params` or `options` (without one, any object
/// does), files and folders (see [`is_path`]) as absolute paths: `invalid_params` says where they
/// don't (`fields.path`, a JSON pointer like `/name`).
pub fn check_params(schema: Option<&Value>, params: &Value) -> Result<(), RpcError> {
    let Some(schema) = schema else {
        return match params.is_object() {
            true => Ok(()),
            false => Err(RpcError::invalid_params("expected an object")),
        };
    };
    let validator = jsonschema::validator_for(schema).map_err(|e| RpcError::internal(e.to_string()))?;
    if let Err(e) = validator.validate(params) {
        let path = e.instance_path().to_string();
        return Err(match path.is_empty() {
            true => RpcError::invalid_params(e.to_string()),
            false => invalid_at(&path, &e.to_string()),
        });
    }
    for (name, _) in schema["properties"].as_object().into_iter().flatten().filter(|(_, p)| is_path(p)) {
        let given: Vec<&str> = match &params[name] {
            Value::Array(list) => list.iter().filter_map(Value::as_str).collect(),
            one => one.as_str().into_iter().collect(),
        };
        if let Some(relative) = given.into_iter().find(|p| !Path::new(p).is_absolute()) {
            return Err(invalid_at(&format!("/{name}"), &format!("{relative:?} isn't an absolute path")));
        }
    }
    Ok(())
}

/// `invalid_params` about the param at `path` (a JSON pointer).
fn invalid_at(path: &str, message: &str) -> RpcError {
    let mut error = RpcError::invalid_params(format!("{path}: {message}"));
    error.data.as_mut().expect("invalid_params has data").fields.insert("path".into(), path.into());
    error
}

/// `text` (at `at`) isn't blank.
pub(crate) fn shown(at: impl Into<String>, text: &str) -> Result<(), ManifestError> {
    match text.trim().is_empty() {
        true => Err(invalid(at, "is empty")),
        false => Ok(()),
    }
}

impl Manifest {
    /// Reads `locallibrary-plugin.json`, leaving out keys it doesn't know (see
    /// [`Manifest::unknown`]). A value that doesn't fit says where it is
    /// (`contributes.account_types[0].token`), since a line and column alone are hard to find in
    /// JSON. See [`Manifest::validate`] for what else is checked.
    pub fn parse(json: &str) -> Result<Manifest, ManifestError> {
        let mut unknown = Vec::new();
        let mut json = serde_json::Deserializer::from_str(json);
        let mut left_out = |path: serde_ignored::Path| unknown.push(at(&path));
        let read = serde_ignored::Deserializer::new(&mut json, &mut left_out);
        let mut manifest: Manifest =
            serde_path_to_error::deserialize(read).map_err(|e| match e.path().to_string() {
                path if path == "." => ManifestError::Parse(e.into_inner()),
                path => invalid(path, e.into_inner().to_string()),
            })?;
        json.end()?;
        manifest.unknown = LeftOut(unknown);
        Ok(manifest)
    }

    /// The keys [`Manifest::parse`] left out, where they were (`contributes.commands[0].colour`):
    /// a newer locallibrary's, or mistakes, which the build of locallibrary refuses in a plugin it
    /// ships.
    pub fn unknown(&self) -> &[String] {
        &self.unknown.0
    }

    /// The Lexicon document in `lexicons` whose id is `nsid`.
    pub fn lexicon(&self, nsid: &str) -> Option<&Value> {
        self.lexicons.iter().find(|doc| doc["id"] == nsid)
    }

    /// Whether it's an account plugin: one that provides an account type, and (valid) nothing
    /// else.
    pub fn is_account_plugin(&self) -> bool {
        !self.contributes.account_types.is_empty()
    }

    /// Checks what parsing doesn't: names, titles, versions, flags, capabilities and why each is
    /// asked for, schemas and settings, answering the first rule it breaks (see
    /// [`Manifest::problems`]). A plugin locallibrary ships and one it doesn't are held to the same
    /// rules.
    pub fn validate(&self) -> Result<(), ManifestError> {
        self.problems().into_iter().next().map_or(Ok(()), Err)
    }

    /// Each rule of [`Manifest::validate`]'s this breaks, with the first place it breaks it: what
    /// `plugin try` lists, so a plugin's author fixes them in one go.
    pub fn problems(&self) -> Vec<ManifestError> {
        let rules = [
            match is_name(&self.id) {
                true => Ok(()),
                false => Err(invalid("id", format!("{:?} isn't a name: {NAME_RULE}", self.id))),
            },
            shown("name", &self.name),
            Version::parse(&self.version).map(drop).map_err(|e| invalid("version", e.to_string())),
            self.protocol_fits(),
            self.flags_fit(),
            self.capabilities_fit(),
            self.places_fit(),
            hooks::account_types::validate(self),
            hooks::accounts::validate(self),
            hooks::analysis::validate(self),
            hooks::commands::validate(self),
            hooks::destinations::validate(self),
            hooks::events::validate(self),
            hooks::operations::validate(self),
            hooks::panels::validate(self),
            hooks::analyzers::validate(self),
            hooks::atmosphere::validate(self),
            hooks::checks::validate(self),
            hooks::exporters::validate(self),
            hooks::importers::validate(self),
            hooks::providers::validate(self),
            hooks::schedules::validate(self),
            hooks::services::validate(self),
            hooks::sources::validate(self),
            hooks::themes::validate(self),
            self.settings_fit(),
            self.limits_fit(),
        ];
        rules.into_iter().filter_map(Result::err).collect()
    }

    /// `protocol` is a version range that includes this crate's [`PROTOCOL_VERSION`].
    fn protocol_fits(&self) -> Result<(), ManifestError> {
        let protocol = VersionReq::parse(&self.protocol).map_err(|e| invalid("protocol", e.to_string()))?;
        if !protocol.matches(&Version::parse(PROTOCOL_VERSION).expect("PROTOCOL_VERSION is a version")) {
            return Err(invalid("protocol", format!("{:?} doesn't include {PROTOCOL_VERSION}", self.protocol)));
        }
        Ok(())
    }

    /// `flag` and `kill_switch` are flags' keys.
    fn flags_fit(&self) -> Result<(), ManifestError> {
        for (at, key) in [("flag", &self.flag), ("kill_switch", &self.kill_switch)] {
            if let Some(key) = key.as_deref().filter(|k| !is_flag_key(k)) {
                return Err(invalid(
                    at,
                    format!("{key:?} isn't a flag's key: {FLAG_RULE}, like \"youtubeDestination\""),
                ));
            }
        }
        Ok(())
    }

    /// Each capability is there once, with a reason.
    fn capabilities_fit(&self) -> Result<(), ManifestError> {
        let mut asked = FxHashSet::default();
        for (i, need) in self.capabilities.needs().iter().enumerate() {
            if !asked.insert(&need.capability) {
                return Err(invalid(format!("capabilities[{i}]"), format!("{} is there twice", need.capability)));
            }
            shown(format!("capabilities[{i}].reason"), &need.reason)?;
        }
        Ok(())
    }

    /// Commands and operations given places of their own on the command line (`cli`) have one or
    /// two names each, used once.
    fn places_fit(&self) -> Result<(), ManifestError> {
        let c = &self.contributes;
        let commands = c.commands.iter().enumerate().map(|(i, x)| ("contributes.commands", i, x.cli.as_deref()));
        let operations = c.operations.iter().enumerate().map(|(i, x)| ("contributes.operations", i, x.cli.as_deref()));
        let mut places = FxHashSet::default();
        for (at, i, cli) in commands.chain(operations).filter_map(|(at, i, cli)| Some((at, i, cli?))) {
            let at = format!("{at}[{i}].cli");
            if !is_cli_path(cli) {
                return Err(invalid(
                    at,
                    format!("{cli:?} isn't one or two names ({NAME_RULE}), like \"playlist import\""),
                ));
            }
            // What goes out or comes in is a noun's (`playlist import`), as every command's is.
            if cli.split(' ').next().is_some_and(|w| ["export", "import"].contains(&w)) {
                return Err(invalid(
                    at,
                    format!("{cli:?} starts with a verb: give it a noun first, like \"playlist import\""),
                ));
            }
            if !places.insert(cli) {
                return Err(invalid(at, format!("{cli:?} is used twice")));
            }
        }
        Ok(())
    }

    /// Each setting has a unique key and a title, choices only when it's an enum, and a default
    /// that fits its type.
    fn settings_fit(&self) -> Result<(), ManifestError> {
        let at = "contributes.settings";
        let settings = &self.contributes.settings;
        unique_names(at, "key", settings.iter().map(|x| x.key.as_str()).enumerate())?;
        for (i, x) in settings.iter().enumerate() {
            shown(format!("{at}[{i}].title"), &x.title)?;
            let is_enum = x.kind == SettingType::Enum;
            if is_enum == x.choices.is_empty() {
                return Err(invalid(format!("{at}[{i}].choices"), "an enum setting has choices, and only an enum"));
            }
            let mut choices = FxHashSet::default();
            if let Some(choice) = x.choices.iter().find(|c| !choices.insert(*c)) {
                return Err(invalid(format!("{at}[{i}].choices"), format!("{choice:?} is there twice")));
            }
            if x.kind == SettingType::Directory && x.default.is_some() {
                return Err(invalid(
                    format!("{at}[{i}].default"),
                    "a directory setting has none: the user chooses the folder",
                ));
            }
            if x.default.as_ref().is_some_and(|d| x.kind == SettingType::Secret || !x.accepts(d)) {
                return Err(invalid(
                    format!("{at}[{i}].default"),
                    "doesn't fit the setting's type (and a secret has none)",
                ));
            }
        }
        Ok(())
    }

    /// Each `[[net]]` limit is for a host it may talk to, once, at a rate the host can wait for.
    fn limits_fit(&self) -> Result<(), ManifestError> {
        let mut limited = FxHashSet::default();
        for (i, x) in self.net.iter().enumerate() {
            let at = format!("net[{i}]");
            if !self.capabilities.contains(&Capability::Net(x.host.clone())) {
                return Err(invalid(format!("{at}.host"), format!("net:{} isn't one of its capabilities", x.host)));
            }
            if !limited.insert(&x.host) {
                return Err(invalid(format!("{at}.host"), format!("{:?} is limited twice", x.host)));
            }
            shown(format!("{at}.reason"), &x.reason)?;
            // So the time between two requests is one the host can wait.
            if !(x.per_second.is_finite() && x.per_second * 3600.0 >= 1.0) {
                return Err(invalid(format!("{at}.per_second"), "is how many requests a second, at least 1/3600"));
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;
