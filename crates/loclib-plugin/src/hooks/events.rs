//! Feature `events`: what the host tells a plugin as it happens (a drive plugged in, a plan
//! applied), and what a plugin tells the user back, a suggestion they may review.

use rustc_hash::FxHashSet;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use crate::manifest::invalid;
use crate::{Capability, ExportFrom, Feature, Manifest, ManifestError, ProviderKind, check_params};

/// Notification, host to plugin (feature `events`): [`EventNotify`].
pub const EVENT_NOTIFY: &str = "event/notify";
/// Notification, plugin to host (feature `events` or `services`): [`HostNotify`].
pub const HOST_NOTIFY: &str = "host/notify";

pub(crate) const FEATURE: Feature = Feature {
    name: "events",
    methods: &[EVENT_NOTIFY],
    sends: &[HOST_NOTIFY],
    contributed: |m| !m.contributes.events.is_empty(),
};

/// What a host tells plugins of: a closed list, each needing a capability (see
/// [`EventName::capability`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
pub enum EventName {
    /// A drive was plugged in.
    #[serde(rename = "drive.mounted")]
    DriveMounted,
    /// A drive was unplugged.
    #[serde(rename = "drive.unmounted")]
    DriveUnmounted,
    /// A drive's databases or its locallibrary state changed (`payload.changed` says which).
    #[serde(rename = "drive.changed")]
    DriveChanged,
    /// A drive was saved into the store as a new snapshot (`payload.history_lists`: the
    /// history lists the store lacked).
    #[serde(rename = "drive.pulled")]
    DrivePulled,
    /// A drive back from a set was saved beside its library's newest snapshot.
    #[serde(rename = "set.returned")]
    SetReturned,
    /// A request to the sidecar finished (`payload.method`, `payload.ok`).
    #[serde(rename = "job.finished")]
    JobFinished,
    /// A plan was applied (`payload.operation`, `payload.summary`).
    #[serde(rename = "plan.applied")]
    PlanApplied,
    /// rekordbox's library on this computer changed: its `master.db` was written.
    #[serde(rename = "collection.changed")]
    CollectionChanged,
    /// rekordbox started on this computer.
    #[serde(rename = "rekordbox.started")]
    RekordboxStarted,
    /// rekordbox quit on this computer, when it rotates its own `master.backup*.db`: a good time
    /// for a collection backup.
    #[serde(rename = "rekordbox.quit")]
    RekordboxQuit,
}

impl EventName {
    /// Every event.
    pub const ALL: [EventName; 10] = [
        EventName::DriveMounted,
        EventName::DriveUnmounted,
        EventName::DriveChanged,
        EventName::DrivePulled,
        EventName::SetReturned,
        EventName::JobFinished,
        EventName::PlanApplied,
        EventName::CollectionChanged,
        EventName::RekordboxStarted,
        EventName::RekordboxQuit,
    ];

    /// As a manifest names it (`drive.mounted`).
    pub fn name(self) -> &'static str {
        match self {
            EventName::DriveMounted => "drive.mounted",
            EventName::DriveUnmounted => "drive.unmounted",
            EventName::DriveChanged => "drive.changed",
            EventName::DrivePulled => "drive.pulled",
            EventName::SetReturned => "set.returned",
            EventName::JobFinished => "job.finished",
            EventName::PlanApplied => "plan.applied",
            EventName::CollectionChanged => "collection.changed",
            EventName::RekordboxStarted => "rekordbox.started",
            EventName::RekordboxQuit => "rekordbox.quit",
        }
    }

    /// The capability a plugin needs to be told of it.
    pub fn capability(self) -> Capability {
        match self {
            EventName::DriveMounted
            | EventName::DriveUnmounted
            | EventName::DriveChanged
            | EventName::DrivePulled
            | EventName::SetReturned => Capability::EventsDrives,
            EventName::JobFinished => Capability::EventsJobs,
            EventName::PlanApplied => Capability::EventsPlans,
            EventName::CollectionChanged | EventName::RekordboxStarted | EventName::RekordboxQuit => {
                Capability::EventsCollection
            }
        }
    }
}

/// `event/notify` (feature `events`): something happened that the plugin listens for. A
/// notification: nothing answers it, and a host drops the oldest it hasn't sent yet once too
/// many wait.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct EventNotify {
    /// What happened.
    pub event: EventName,
    /// The drive it's about, by id or name (never a path).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub drive: Option<String>,
    /// What the host says of it, as the sidecar's `event` notification does, without where
    /// anything is on the computer: paths are said from their drive, `<store>` or `~`.
    #[serde(default)]
    pub payload: Value,
}

impl EventNotify {
    /// The drive whose tracks may be new: one plugged in with a rekordbox export
    /// (`drive.mounted`, its `payload.has_export` not false), perhaps exported elsewhere, or one
    /// whose databases changed (`drive.changed`, its `payload.changed` saying `databases`): an
    /// export, a sync or an edit.
    pub fn new_tracks(&self) -> Option<&str> {
        let databases = self.payload["changed"].as_array().is_some_and(|c| c.iter().any(|c| c == "databases"));
        let may = match self.event {
            EventName::DriveMounted => self.payload["has_export"] != false,
            EventName::DriveChanged => databases,
            _ => false,
        };
        self.drive.as_deref().filter(|_| may)
    }
}

/// The most tracks one suggested action names: each id takes at most 11 bytes of its params, so
/// they stay under [`MAX_SUGGESTED_PARAMS`] with room for the rest.
pub const MAX_SUGGESTED_TRACKS: usize = 4096;

/// `host/notify` (feature `events` or `services`): a line for the user, and something they may
/// review, which the host plans (and they confirm) only if they choose to: one of the plugin's
/// operations, or one of the host's actions ([`HostAction`]), never both. An older host, which doesn't
/// know `action`, leaves it out and tells the line alone.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct HostNotify {
    /// The line for the user.
    pub message: String,
    /// One of the plugin's operations for the user to review, with its params.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub operation: Option<Suggested>,
    /// A [`HostAction`], as `{name, params}`: kept as it's sent until the host checks it, so one it
    /// refuses still tells the line.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub action: Option<Suggested>,
}

/// The longest params a suggestion may have, as JSON: the host keeps them to plan it.
pub const MAX_SUGGESTED_PARAMS: usize = 64 << 10;

impl HostNotify {
    /// A line for the user suggesting one of the host's actions.
    pub fn action(message: impl Into<String>, action: &HostAction) -> HostNotify {
        let action = serde_json::to_value(action).and_then(serde_json::from_value);
        let action = action.expect("an action serializes as {name, params}");
        HostNotify { message: message.into(), operation: None, action: Some(action) }
    }

    /// What it suggests, if the plugin whose manifest is `m` may suggest it: one of its own
    /// operations, or an action on its own contributions (see [`HostAction`]), its params an object of
    /// at most [`MAX_SUGGESTED_PARAMS`] as JSON, and for an action ones it takes. Refused, why
    /// (`it suggests ...`).
    pub fn suggestion(&self, m: &Manifest) -> Result<Option<Suggestion>, String> {
        let s = match (&self.operation, &self.action) {
            (None, None) => return Ok(None),
            (Some(_), Some(_)) => return Err("it suggests both an operation and an action".into()),
            (Some(s), None) | (None, Some(s)) => s,
        };
        let what = match self.action {
            Some(_) => format!("the action {:?}", s.name),
            None => format!("{:?}", s.name),
        };
        if !(s.params.is_null() || s.params.is_object()) {
            return Err(format!("it suggests {what} with params that aren't an object"));
        }
        if s.params.to_string().len() > MAX_SUGGESTED_PARAMS {
            return Err(format!("it suggests {what} with params longer than {MAX_SUGGESTED_PARAMS} bytes"));
        }
        if self.action.is_none() {
            return match m.contributes.operations.iter().any(|o| o.name == s.name) {
                true => Ok(Some(Suggestion::Operation(s.clone()))),
                false => Err(format!("it suggests {what}, which isn't one of its operations")),
            };
        }
        let action: HostAction = serde_json::from_value(json!({ "name": s.name, "params": s.params }))
            .map_err(|e| format!("it suggests {what}, which it can't: {e}"))?;
        action.check(m).map_err(|why| format!("it suggests {what}, which it can't: {why}"))?;
        Ok(Some(Suggestion::Action(action)))
    }
}

/// What a plugin suggests (`host/notify`): an operation's or an action's name, and its params.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Suggested {
    /// The operation's name, or the action's (`art.fetch`).
    pub name: String,
    /// Its params, when it takes any: an object, 64 KiB at most as JSON.
    #[serde(default)]
    pub params: Value,
}

/// What a plugin suggests the user review, checked ([`HostNotify::suggestion`]): one of its
/// operations, or one of the host's actions.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Suggestion {
    /// One of the plugin's operations.
    Operation(Suggested),
    /// One of the host's actions.
    Action(HostAction),
}

/// One of the host's own flows, started with these params filled in, and planned and confirmed as
/// when the user starts it: what a plugin may suggest (`host/notify`'s `action`), each on its own
/// contributions alone so it never starts another plugin's work, and what fixes one of the host's
/// own check findings. `pull` and `sync` are only ever the host's: no plugin suggests them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "name", content = "params")]
pub enum HostAction {
    /// Fetch cover art from its artwork providers (`locallibrary art fetch`).
    #[serde(rename = "art.fetch")]
    ArtFetch(FetchAction),
    /// Fetch tags from its metadata providers (`locallibrary track fetch`).
    #[serde(rename = "track.fetch")]
    TrackFetch(FetchAction),
    /// Export in one of its formats, to where the user picks.
    #[serde(rename = "export")]
    Export(ExportAction),
    /// Run one of its analyzers on a drive's tracks (`locallibrary analyze`).
    #[serde(rename = "analyze")]
    Analyze(AnalyzeAction),
    /// Run one of its commands with these params, as from a menu where the user is: one planned
    /// first (`"plan": true`) is planned and confirmed as any.
    #[serde(rename = "command")]
    Command(CommandAction),
    /// Save a drive in the store as a snapshot (`locallibrary pull`).
    #[serde(rename = "pull")]
    Pull(DriveAction),
    /// Sync a drive's library's drives plugged in from the newest of them (`locallibrary sync`).
    #[serde(rename = "sync")]
    Sync(DriveAction),
}

/// `pull`'s and `sync`'s params.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct DriveAction {
    /// The drive, by id or name.
    pub drive: String,
}

/// `art.fetch`'s and `track.fetch`'s params.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct FetchAction {
    /// The drive, by id or name (as events name it).
    pub drive: String,
    /// Only these tracks, by id [default: every one].
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tracks: Vec<u32>,
    /// Only this provider of the plugin's [default: each of its providers of the kind; for the
    /// host's fix, every plugin's].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
}

/// `export`'s params: what its exporter writes out (a drive's library, a set or a mix, as
/// `export/write`'s source names them) and its options. Where to is the user's to pick.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ExportAction {
    /// One of the plugin's exporters, by format.
    pub format: String,
    /// The drive, by id or name: a drive exporter's library, else whose tracks to give it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub drive: Option<String>,
    /// A set exporter's set.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub set: Option<String>,
    /// A mix exporter's mix.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mix: Option<String>,
    /// As the exporter's `options` schema says.
    #[serde(default, skip_serializing_if = "Map::is_empty")]
    pub options: Map<String, Value>,
}

/// `analyze`'s params.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct AnalyzeAction {
    /// One of the plugin's analyzers.
    pub analyzer: String,
    /// The drive, by id or name.
    pub drive: String,
    /// Only these tracks, by id [default: every one].
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tracks: Vec<u32>,
}

/// `command`'s params.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct CommandAction {
    /// One of the plugin's commands.
    pub command: String,
    /// As the command's `params` schema says.
    #[serde(default, skip_serializing_if = "Map::is_empty")]
    pub params: Map<String, Value>,
}

impl ExportAction {
    /// What it writes out: the set it names, the mix it names, else the drive's library. None when
    /// it names both a set and a mix.
    pub fn from(&self) -> Option<ExportFrom> {
        match (&self.set, &self.mix) {
            (Some(_), Some(_)) => None,
            (Some(_), None) => Some(ExportFrom::Set),
            (None, Some(_)) => Some(ExportFrom::Mix),
            (None, None) => Some(ExportFrom::Drive),
        }
    }
}

impl HostAction {
    /// A fetch's kind of provider, and its params.
    pub fn fetch(&self) -> Option<(ProviderKind, &FetchAction)> {
        match self {
            HostAction::ArtFetch(f) => Some((ProviderKind::Artwork, f)),
            HostAction::TrackFetch(f) => Some((ProviderKind::Metadata, f)),
            HostAction::Export(_)
            | HostAction::Analyze(_)
            | HostAction::Command(_)
            | HostAction::Pull(_)
            | HostAction::Sync(_) => None,
        }
    }

    /// The drive it's on, as the plugin names it, when it names one.
    pub fn drive(&self) -> Option<&str> {
        match self {
            HostAction::ArtFetch(f) | HostAction::TrackFetch(f) => Some(&f.drive),
            HostAction::Export(e) => e.drive.as_deref(),
            HostAction::Analyze(a) => Some(&a.drive),
            HostAction::Command(_) => None,
            HostAction::Pull(d) | HostAction::Sync(d) => Some(&d.drive),
        }
    }

    /// Its drive and the tracks it's for (by id; none for every one), when it has them: for a host
    /// to name them as it knows them.
    pub fn scope_mut(&mut self) -> (Option<&mut String>, Option<&mut Vec<u32>>) {
        match self {
            HostAction::ArtFetch(f) | HostAction::TrackFetch(f) => (Some(&mut f.drive), Some(&mut f.tracks)),
            HostAction::Export(e) => (e.drive.as_mut(), None),
            HostAction::Analyze(a) => (Some(&mut a.drive), Some(&mut a.tracks)),
            HostAction::Command(_) => (None, None),
            HostAction::Pull(d) | HostAction::Sync(d) => (Some(&mut d.drive), None),
        }
    }

    /// Whether it's on `m`'s own contributions, with what they take, and on a drive named by id
    /// or name (never a path, which a host would take for a folder): why not, if it isn't.
    fn check(&self, m: &Manifest) -> Result<(), String> {
        if let HostAction::Pull(_) | HostAction::Sync(_) = self {
            return Err("it's the host's own, on no contribution of a plugin".into());
        }
        let c = &m.contributes;
        let path = |d: &str| d.is_empty() || d.contains(['/', '\\']) || d.starts_with(['.', '~']);
        if let Some(drive) = self.drive().filter(|d| path(d)) {
            return Err(format!("{drive:?} isn't a drive's id or name"));
        }
        if let Some((kind, f)) = self.fetch() {
            let mut ours = c.providers.iter().filter(|p| p.kind == kind);
            return match &f.provider {
                Some(name) if !ours.any(|p| p.name == *name) => Err(format!("no {} provider {name:?}", kind.name())),
                None if ours.next().is_none() => Err(format!("no {} provider", kind.name())),
                _ => Ok(()),
            };
        }
        match self {
            HostAction::Export(e) => {
                let Some(exporter) = c.exporters.iter().find(|x| x.format == e.format) else {
                    return Err(format!("no exporter {:?}", e.format));
                };
                let (from, what) = match e.from() {
                    Some(ExportFrom::Drive) if e.drive.is_none() => return Err("it names no drive, set or mix".into()),
                    Some(from) => (from, serde_json::to_value(from).unwrap_or_default()),
                    None => return Err("it names both a set and a mix".into()),
                };
                if !exporter.takes(from) {
                    let what = what.as_str().unwrap_or_default();
                    return Err(format!("its exporter {:?} doesn't write out a {what}", e.format));
                }
                let options = Value::Object(e.options.clone());
                check_params(exporter.options.as_ref(), &options).map_err(|x| format!("options: {}", x.message))
            }
            HostAction::Analyze(a) if !c.analyzers.iter().any(|x| x.name == a.analyzer) => {
                Err(format!("no analyzer {:?}", a.analyzer))
            }
            HostAction::Command(x) => {
                let Some(command) = c.commands.iter().find(|y| y.name == x.command) else {
                    return Err(format!("no command {:?}", x.command));
                };
                let params = Value::Object(x.params.clone());
                check_params(command.params.as_ref(), &params).map_err(|e| format!("params: {}", e.message))
            }
            _ => Ok(()),
        }
    }
}

/// `contributes.events`: what the plugin is told of (`event/notify`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Listener {
    /// The events, none listened for twice, each needing its capability.
    pub on: Vec<EventName>,
}

/// `contributes.events`: each names an event, none twice, each one its capabilities allow.
pub(crate) fn validate(m: &Manifest) -> Result<(), ManifestError> {
    let at = "contributes.events";
    let mut seen = FxHashSet::default();
    for (i, x) in m.contributes.events.iter().enumerate() {
        if x.on.is_empty() {
            return Err(invalid(format!("{at}[{i}].on"), "names no event"));
        }
        for (j, event) in x.on.iter().enumerate() {
            let at = format!("{at}[{i}].on[{j}]");
            if !seen.insert(*event) {
                return Err(invalid(at, format!("{} is listened for twice", event.name())));
            }
            let needs = event.capability();
            if !m.capabilities.contains(&needs) {
                return Err(invalid(at, format!("{} needs the {needs} capability", event.name())));
            }
        }
    }
    Ok(())
}
