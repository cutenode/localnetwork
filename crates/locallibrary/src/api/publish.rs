//! Publishing to the signed-in Atmosphere account (see [`crate::publish`]), and reading what
//! others published.
//!
//! Each write is a `*_plan` / `*_apply` pair. The plan (a [`Planned`]) holds the exact record,
//! what's published in its place now (as Local Network's directory has it, which every read goes
//! through), and `missing_scope` when the session may not write it yet:
//! sign in again with `publish: true` (`account_login_begin`) first. [`Planned::apply`] publishes
//! exactly that record, and only over what the plan read: if someone published in its place
//! since, it fails with `stale_plan`. The `*_apply` functions plan again and write in one go. A
//! plan needs no sign-in, so a record can be looked at before signing in. Everything published
//! is public. Every write is refused until a feature flag turns publishing on
//! ([`publish::available`], and [`recording::available`] for uploads); until then a record's plan
//! is a preview, which says so and asks no server anything ([`publish::to_ask`]), and an upload's
//! plan is refused too.

use std::path::{Path, PathBuf};

use chrono::Utc;
use indexmap::IndexMap;
use loclib_plugin::StrongRef;
use rustc_hash::{FxHashMap, FxHashSet};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use super::ProfileRequest;
use crate::atmosphere::directory::{self, Fetched};
use crate::atmosphere::repo::{self, Resolved};
use crate::atmosphere::{self, AccountInfo, lexicon};
use crate::device::Device;
use crate::error::{Action, Reason};
use crate::fields::roles::{self, Role};
use crate::mix::report;
use crate::model::{Track, artist_credits, isrc};
use crate::op::{Operation, Planned, Probe, Touched};
use crate::plugin::Analyzed;
use crate::profile::{PREFS_FILE, ProfilePrefs};
use crate::progress::Ctx;
use crate::publish;
use crate::publish::recording::{self, Audio, Encoding};
pub use crate::publish::{PublishPlan, Published, PublishedSettings, SettingsImportPlan, UnpublishPlan, Unpublished};
use crate::sets::chapters::Chapter;
use crate::sets::export::shown_name;
use crate::sets::{MusicBrainzIds, SETS_FILE, Set, SetBook, SetEntry, Unnamed, build, chapters, events};
use crate::settings::SettingsProfile;
use crate::store::Store;
use crate::{Error, Result, paths};

/// A record ready to publish, as [`Planned::apply`] takes it (with the store whose account
/// publishes it).
pub type PlannedPublish = Planned<PublishPlan, PathBuf>;

/// Wrap a record's plan: `what` names it in the summary ("your My Settings"). While publishing
/// isn't available, a note says it's only a preview.
fn planned(operation: &'static str, what: &str, root: &Path, mut plan: PublishPlan) -> PlannedPublish {
    if publish::available(root).is_err() {
        plan.notes.push("publishing isn't available yet, so this is only a preview".into());
    }
    let mut lines = Vec::new();
    let mut warnings = Vec::new();
    match (&plan.account, &plan.uri) {
        (Some(account), Some(uri)) => lines.push(match &plan.current {
            None => format!("publish {what} as {} ({uri})", account.name()),
            Some(_) if !plan.changed => format!("{what} is published as {} already, unchanged", account.name()),
            Some(_) => format!("replace {what} published as {} ({uri})", account.name()),
        }),
        _ => {
            lines.push(format!("{what}, as it would be published"));
            warnings.push("not signed in to an Atmosphere account: sign in, allowing publishing, to publish".into());
        }
    }
    lines.extend(plan.notes.iter().cloned());
    if plan.missing_scope.is_some() {
        warnings.push(
            "this session can't publish yet: sign in again allowing publishing (`account.login.begin` with \
             `publish: true`)"
                .into(),
        );
    }
    let noop = plan.account.is_some() && !plan.changed;
    let replaces = plan.current.is_some() && plan.changed;
    Planned::new(operation, plan, root.to_path_buf()).summary(lines).warnings(warnings).noop(noop).destructive(replaces)
}

impl Operation for PublishPlan {
    /// The store's root.
    type Request = PathBuf;
    type Report = Published;

    fn apply(planned: &PlannedPublish, _: Option<&Store>, _: &Ctx<'_>) -> Result<Published> {
        // Published in its place since the plan read it: not what the user confirmed replacing.
        publish::apply(planned.request(), planned).map_err(|e| match e {
            e if e.code() == "conflict" => Error::StalePlan(e.to_string()),
            e => e,
        })
    }
}

/// The settings profile's base values, as they'd be published (per-drive overrides stay here).
pub fn settings_publish_plan(store_root: &Path) -> Result<PlannedPublish> {
    let base = match Store::open(store_root) {
        Ok(store) => store.settings_profile()?.base,
        Err(_) => Default::default(),
    };
    if base.is_empty() {
        return Err(Error::invalid("the settings profile is empty: import a drive's settings (or set some) first")
            .because(Reason::EmptyProfile)
            .action(Action::call(
                "settings.import.plan",
                serde_json::json!({ "drive": null }),
                "Import a drive's settings",
            )));
    }
    let plan = publish::plan(store_root, lexicon::SETTINGS, "self", publish::settings_record(&base, Utc::now()))?;
    Ok(planned("settings.publish", "your My Settings", store_root, plan).touches(Touched::path(
        store_root,
        false,
        vec![Probe::Content(vec!["settings.json".into()])],
    )))
}

/// Publish the settings profile's base values as the account's My Settings (planned and
/// published in one go).
pub fn settings_publish_apply(store_root: &Path) -> Result<Published> {
    let plan = settings_publish_plan(store_root)?;
    publish::apply(plan.request(), &plan)
}

#[derive(Debug, Clone, Default, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ImportPublishedSettings {
    /// Whose My Settings: a handle or DID. Default: the signed-in account's.
    #[serde(default)]
    pub from: Option<String>,
    /// Replace the settings profile's whole base with theirs, so settings they didn't publish
    /// become unset. Default: add theirs to the base, over the values it has for them.
    #[serde(default)]
    pub replace: bool,
}

/// Whose settings `req` imports, and the signed-in account when it's theirs.
fn source(store_root: &Path, req: &ImportPublishedSettings) -> Result<(Resolved, Option<AccountInfo>)> {
    let account = atmosphere::status(store_root)?;
    let from = req.from.as_deref().map(|f| f.trim().trim_start_matches('@')).filter(|f| !f.is_empty());
    let from = match (from, account.as_ref()) {
        (Some(id), _) => repo::resolve(id)?,
        (None, Some(info)) => Resolved { did: info.did.clone(), handle: info.handle.clone() },
        (None, None) => {
            return Err(Error::Account(
                "not signed in to an Atmosphere account: sign in, or name whose settings to import".into(),
            )
            .because(Reason::NotSignedIn)
            .action(crate::atmosphere::sign_in()));
        }
    };
    let own = account.filter(|info| info.did == from.did);
    Ok((from, own))
}

/// Someone's published My Settings (yours by default), and how importing them would change the
/// settings profile's base: adding them to it, or with `replace` replacing it. Applying it
/// imports exactly the values shown, and is refused (`stale_plan`) if the settings profile
/// changed since.
pub fn settings_import_published_plan(
    store_root: &Path,
    req: &ImportPublishedSettings,
) -> Result<Planned<SettingsImportPlan, PathBuf>> {
    publish::available(store_root)?;
    let (from, own) = source(store_root, req)?;
    // Your own, published before the directory kept them, may need reading again first.
    let indexing = match own {
        Some(info) => directory::request_index(store_root, &info)?,
        None => None,
    };
    let store = Store::open(store_root).ok();
    let base = match &store {
        Some(store) => store.settings_profile()?.base,
        None => Default::default(),
    };
    let plan = publish::import_plan(from, &base, req.replace)?;
    let (count, name, changes) = (plan.published.values.len(), plan.from.name(), plan.changes.len());
    let line = if plan.replace {
        format!("replace the settings profile's base with the {count} settings {name} published ({changes} change(s))")
    } else {
        format!("add the {count} settings {name} published to the settings profile's base ({changes} change(s))")
    };
    // However many a record holds, a few say enough.
    const SHOWN: usize = 20;
    let skipped = &plan.published.skipped;
    let mut warnings: Vec<String> =
        skipped.iter().take(SHOWN).map(|s| format!("left out, this version doesn't know it: {s}")).collect();
    if skipped.len() > SHOWN {
        warnings.push(format!("left out {} more this version doesn't know", skipped.len() - SHOWN));
    }
    warnings.extend(indexing);
    let noop = plan.changes.is_empty();
    let replaces = plan.changes.iter().any(|c| c.from.is_some());
    let mut planned = Planned::new("settings.import_published", plan, store_root.to_path_buf())
        .line(line)
        .warnings(warnings)
        .noop(noop)
        .destructive(replaces);
    // Without a store yet, importing makes one.
    if store.is_some() {
        planned = planned.touches(Touched::path(store_root, true, vec![Probe::Content(vec!["settings.json".into()])]));
    }
    Ok(planned)
}

impl Operation for SettingsImportPlan {
    /// The store's root.
    type Request = PathBuf;
    type Report = SettingsProfile;

    fn apply(planned: &Planned<Self, PathBuf>, _: Option<&Store>, _: &Ctx<'_>) -> Result<SettingsProfile> {
        let store = Store::open_or_init(planned.request())?;
        let _lock = store.lock()?;
        let mut profile = store.settings_profile()?;
        profile.base = planned.imported(&profile.base);
        store.save_settings_profile(&profile)?;
        Ok(profile)
    }
}

/// Import someone's published My Settings (yours by default) into the settings profile's base,
/// planned and imported in one go. Per-drive overrides stay as they are.
pub fn settings_import_published_apply(store_root: &Path, req: &ImportPublishedSettings) -> Result<SettingsProfile> {
    settings_import_published_plan(store_root, req)?.apply(None, &Ctx::silent())
}

/// The profile document (built as [`super::profile_document`] builds it, so only the sections
/// the DJ included) as it would be published.
pub fn profile_publish_plan(store_root: &Path, req: &ProfileRequest, ctx: &Ctx<'_>) -> Result<PlannedPublish> {
    let store = Store::open(store_root).ok();
    let doc = super::profile_document(store.as_ref(), req, ctx)?;
    let plan = publish::plan(store_root, lexicon::PROFILE, "self", publish::profile_record(&doc))?;
    Ok(planned("profile.publish", "your profile", store_root, plan))
}

/// Publish the profile document as the account's profile (planned and published in one go).
pub fn profile_publish_apply(store_root: &Path, req: &ProfileRequest, ctx: &Ctx<'_>) -> Result<Published> {
    let plan = profile_publish_plan(store_root, req, ctx)?;
    publish::apply(plan.request(), &plan)
}

#[derive(Debug, Clone, Default, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SetPublishRequest {
    /// The set: its id (or a prefix of 4 or more characters), title or day, or `last`.
    pub set: String,
    /// Positions (from 1) of tracks to publish without naming them. Tracks the set marks unnamed
    /// and tracks the profile hides (`profile hide`) are never named either.
    #[serde(default)]
    pub hide: Vec<usize>,
}

/// The set `req` publishes, refused as publishing it is (a position to hide it hasn't, more tracks
/// than a record holds), and which of its tracks go out unnamed ([`Set::unnamed`]).
fn to_publish<'b>(store: &Store, book: &'b SetBook, req: &SetPublishRequest) -> Result<(&'b Set, Unnamed)> {
    let set = book.find(&req.set)?;
    let unnamed = set.unnamed(&req.hide, &ProfilePrefs::load(store)?)?;
    if set.tracks.len() > publish::SET_TRACK_LIMIT {
        return Err(Error::invalid(format!(
            "the set has {} tracks, more than a set record holds ({}): drop some first (`sets edit --drop`)",
            set.tracks.len(),
            publish::SET_TRACK_LIMIT
        )));
    }
    Ok((set, unnamed))
}

/// A set as its record: where and when it was played, who with, and its tracks in order
/// (unidentified where the set, the request or the profile says not to name them), keyed by the
/// set's id. Planned signed out, it can only be looked at.
pub fn set_publish_plan(store_root: &Path, req: &SetPublishRequest) -> Result<PlannedPublish> {
    let store = Store::open(store_root)?;
    let book = SetBook::load(&store)?;
    let (set, unnamed) = to_publish(&store, &book, req)?;
    let mut notes = unnamed.notes;
    // How tracks came in is in the recording's report: without it (gone from the store), it's left out.
    let report =
        set.recording.as_ref().and_then(|r| r.report.as_deref()).and_then(|id| report::load(store_root, id).ok());
    let record = publish::set_record(set, &unnamed.positions, report.as_ref(), Utc::now());
    if record.get("location").is_none() && set.city.as_deref().is_some_and(|c| !c.trim().is_empty()) {
        notes.push("the city is left out: it goes out with a country (`sets edit --country`)".into());
    }
    let size = serde_json::to_vec(&record).map_or(0, |r| r.len());
    if size > publish::OLDER_PDS_REQUEST_BYTES {
        notes.push(format!(
            "the record is {} KB: a data server not updated since May 2026 refuses one over {} KB",
            size / 1024,
            publish::OLDER_PDS_REQUEST_BYTES / 1024
        ));
    }

    let account = atmosphere::status(store_root)?;
    let asked = publish::to_ask(store_root, &account);
    let current = match asked {
        Some(info) => {
            notes.extend(directory::request_index(store_root, info)?);
            directory::get_record(&info.did, lexicon::SET, &set.id)?
        }
        None => None,
    };
    if let (Some(info), None) = (asked, &set.event) {
        notes.extend(event_suggestions(set, info));
    }
    let mut plan = publish::plan_over(account, lexicon::SET, &set.id, record, current)?;
    plan.notes = notes;
    // The record is built from the set and the profile's choices: either changing makes it stale.
    let read_from = Touched::path(store_root, false, vec![Probe::Content(vec![SETS_FILE.into(), PREFS_FILE.into()])]);
    Ok(planned("sets.publish", "this set", store_root, plan).touches(read_from))
}

/// The events `set` may have been played at, from the shows announced on Local Network by
/// `info`'s account or another manager of its projects ([`announced_shows`]), as notes saying how
/// to link one: the DJ decides. A directory that can't answer only means no suggestion, so it
/// doesn't stop the plan.
fn event_suggestions(set: &Set, info: &AccountInfo) -> Vec<String> {
    events::matching(set, &announced_shows(&info.did))
        .into_iter()
        .map(|m| {
            format!(
                "played at {} on {}? `locallibrary sets edit {} --event {}` links it",
                m.name,
                m.date,
                set.short_id(),
                m.event
            )
        })
        .collect()
}

/// Every show `did` announced, and every show another manager of one of its projects announced
/// for that project (a show lives in the repo of whoever announced it), past ones too: the
/// directory's `listShows` lists only upcoming ones. A show counts only when the project's record
/// names its author as a manager, so nobody else's show claims the project. A list the directory
/// can't answer leaves out only its own shows.
fn announced_shows(did: &str) -> Vec<serde_json::Value> {
    let by = |did: &str| directory::list_records(did, events::SHOW).unwrap_or_default().into_iter().map(|s| s.value);
    let mut shows: Vec<serde_json::Value> = by(did).collect();
    let projects = directory::projects_managed(did).unwrap_or_default();
    let managed_by = |manager: &str, project: &str| {
        projects
            .iter()
            .any(|p| p.uri == project && p.value["managers"].as_array().is_some_and(|m| m.iter().any(|m| m == manager)))
    };
    let others: std::collections::BTreeSet<&str> = projects
        .iter()
        .flat_map(|p| p.value["managers"].as_array().into_iter().flatten().filter_map(|m| m.as_str()))
        .filter(|m| *m != did)
        .collect();
    for manager in others {
        shows.extend(by(manager).filter(|s| s["project"].as_str().is_some_and(|p| managed_by(manager, p))));
    }
    shows
}

/// Publish a set (planned and published in one go). Publishing it again replaces its record.
pub fn set_publish_apply(store_root: &Path, req: &SetPublishRequest) -> Result<Published> {
    let plan = set_publish_plan(store_root, req)?;
    publish::apply(plan.request(), &plan)
}

#[derive(Debug, Clone, Default, Deserialize, JsonSchema)]
pub struct SetUploadRequest {
    /// The set: its id (or a prefix of 4 or more characters), title or day, or `last`.
    pub set: String,
    /// The most the account's data server takes, in bytes, when that's less than the recording
    /// Lexicon's 300 MiB: the recording is encoded to fit.
    #[serde(default)]
    pub max_bytes: Option<u64>,
    /// Positions (from 1) of tracks whose chapters don't name them, as with the set's record.
    #[serde(default)]
    pub hide: Vec<usize>,
}

/// A set's recording, ready to upload to the signed-in account and publish as a recording record
/// under the set's key, which the set's record then points at.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct RecordingUpload {
    /// The set, by id.
    pub set: String,
    pub audio: Audio,
    /// As it is, or encoded again by ffmpeg.
    pub encoding: Encoding,
    /// The set's tracks as chapters in the file that goes up: none when no track has a start time,
    /// or it goes up as it is and isn't an MP3.
    pub chapters: Vec<Chapter>,
    /// The most the data server is taken to take, in bytes.
    pub limit: u64,
    /// The account it goes to. `None`: nobody's signed in, so it can only be looked at.
    pub account: Option<AccountInfo>,
    /// `at://did/computer.localnetwork.dj.recording/<set id>` (`None` while signed out).
    pub uri: Option<String>,
    /// The recording published there now, as Local Network's directory has it, which uploading
    /// replaces.
    pub current: Option<Fetched>,
    /// The scope the session lacks to upload it and write its record: sign in again allowing
    /// publishing (`account.login.begin` with `publish: true`) before applying.
    pub missing_scope: Option<String>,
    pub notes: Vec<String>,
}

/// A recording ready to upload, as [`Planned::apply`] takes it (with the store it's for).
pub type PlannedUpload = Planned<RecordingUpload, PathBuf>;

/// Plan uploading the recording on this computer of the set `req` names: how it goes up (as it is,
/// or encoded by ffmpeg to play in browsers and fit `req.max_bytes`), and where its record goes.
pub fn set_upload_plan(store_root: &Path, req: &SetUploadRequest) -> Result<PlannedUpload> {
    let store = Store::open(store_root)?;
    recording::available(store_root)?;
    let book = SetBook::load(&store)?;
    let set = book.find(&req.set)?;
    let on_disk = set.recording.as_ref().map(|r| &r.path).filter(|p| p.is_file()).ok_or_else(|| {
        Error::NotFound(format!(
            "a recording of {} on this computer to upload (`sets edit {} --recording FILE` attaches one)",
            set.heading(),
            set.short_id()
        ))
    })?;
    let audio = recording::probe(on_disk)?;
    let limit = req.max_bytes.map_or(recording::MAX_BYTES, |m| m.min(recording::MAX_BYTES));
    let encoding = recording::encoding(audio.playable.is_some(), audio.bytes, audio.duration_secs, limit)?;
    // Named as the set's record names them.
    let unnamed = set.unnamed(&req.hide, &ProfilePrefs::load(&store)?)?.positions;
    let title = |n, e: &SetEntry| shown_name(e, !unnamed.contains(&n));
    let (chapters, notes) = match recording::takes_chapters(&audio, encoding) {
        true => chapters::chapters(set, Some(audio.duration_secs), title),
        false => Default::default(),
    };
    let account = atmosphere::status(store_root)?;
    let mut plan = RecordingUpload {
        set: set.id.clone(),
        encoding,
        chapters,
        limit,
        account: account.clone(),
        uri: None,
        current: None,
        missing_scope: None,
        notes,
        audio,
    };
    if let Some(info) = &account {
        plan.notes.extend(directory::request_index(store_root, info)?);
        plan.uri = Some(repo::at_uri(&info.did, lexicon::RECORDING, &set.id));
        plan.current = directory::get_record(&info.did, lexicon::RECORDING, &set.id)?;
        let mime = recording::mime(&plan.audio, encoding);
        plan.missing_scope = atmosphere::missing_scope(info, lexicon::RECORDING)
            .or_else(|| (!atmosphere::may_upload(info, mime)).then(|| atmosphere::UPLOAD_SCOPE.to_string()));
    }
    let name = plan.audio.path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let how = match encoding {
        Encoding::AsIs => format!("as it is ({})", crate::op::bytes(plan.audio.bytes)),
        Encoding::Aac { kbps, bytes } => {
            format!("encoded by ffmpeg as AAC at {kbps} kbit/s (about {})", crate::op::bytes(bytes))
        }
    };
    let mut warnings = Vec::new();
    let line = match (&plan.account, &plan.current) {
        (Some(info), None) => format!("upload {name} {how} as {}", info.name()),
        (Some(info), Some(_)) => format!("upload {name} {how} as {}, replacing the recording there", info.name()),
        (None, _) => {
            warnings.push("not signed in to an Atmosphere account: sign in, allowing publishing, to upload".into());
            format!("{name} would be uploaded {how}")
        }
    };
    if plan.missing_scope.is_some() {
        warnings.push(
            "this session can't upload yet: sign in again allowing publishing (`account.login.begin` with \
             `publish: true`)"
                .into(),
        );
    }
    let summary = [line].into_iter().chain(plan.notes.iter().cloned()).collect::<Vec<_>>();
    let replaces = plan.current.is_some();
    // The set's recording, and the set it keeps the record's reference in; its chapters are named
    // as the profile says.
    let read_from = Touched::path(store_root, true, vec![Probe::Content(vec![SETS_FILE.into(), PREFS_FILE.into()])]);
    Ok(Planned::new("sets.upload", plan, store_root.to_path_buf())
        .summary(summary)
        .warnings(warnings)
        .destructive(replaces)
        .touches(read_from))
}

impl Operation for RecordingUpload {
    type Request = PathBuf;
    type Report = Published;

    /// Encode the recording if it has to be, upload it, publish its record (only over the one
    /// the plan read), and keep the record on the set, for the set's record to point at.
    fn apply(planned: &PlannedUpload, _: Option<&Store>, ctx: &Ctx<'_>) -> Result<Published> {
        let root = planned.request();
        // Before the upload, which publishing the record would only refuse after.
        recording::available(root)?;
        let info = planned.account.as_ref().ok_or_else(atmosphere::not_signed_in)?;
        if planned.missing_scope.is_some() {
            return Err(repo::scope_error(info, lexicon::RECORDING));
        }
        let upload = recording::prepare(&planned.audio, planned.encoding, planned.limit, &planned.chapters, ctx)?;
        let blob = repo::upload_blob(root, &info.did, upload.path(), &upload.mime, ctx)?;
        let record = recording::record(blob, planned.audio.duration_secs, Utc::now());
        let plan = publish::plan_over(
            planned.account.clone(),
            lexicon::RECORDING,
            &planned.set,
            record,
            planned.current.clone(),
        )?;
        let published = publish::apply(root, &plan).map_err(|e| match e {
            e if e.code() == "conflict" => Error::StalePlan(e.to_string()),
            e => e,
        })?;
        let store = Store::open(root)?;
        let _lock = store.lock()?;
        let mut book = SetBook::load(&store)?;
        let set = book.find_mut(&planned.set)?;
        set.recording_record = Some(StrongRef { uri: published.uri.clone(), cid: published.cid.clone() });
        set.updated_at = Utc::now();
        book.save(&store)?;
        Ok(published)
    }
}

/// The signed-in account, and the record types published for the set `id` on it under its key, as
/// Local Network's directory has them: its record and its recording's. `None` signed out.
fn published_for_set(store_root: &Path, id: &str) -> Result<Option<(AccountInfo, Vec<&'static str>)>> {
    let Some(info) = atmosphere::status(store_root)? else { return Ok(None) };
    // What the account published before the directory kept sets, read first.
    directory::request_index(store_root, &info)?;
    let mut published = Vec::new();
    for collection in [lexicon::SET, lexicon::RECORDING] {
        if directory::get_record(&info.did, collection, id)?.is_some() {
            published.push(collection);
        }
    }
    Ok(Some((info, published)))
}

/// The at:// URIs of what's published for the set `id` on the signed-in account: its record and
/// its recording's. None signed out, or when neither is published.
pub fn set_published_uris(store_root: &Path, id: &str) -> Result<Vec<String>> {
    let Some((info, published)) = published_for_set(store_root, id)? else { return Ok(Vec::new()) };
    Ok(published.into_iter().map(|c| repo::at_uri(&info.did, c, id)).collect())
}

/// Delete what's published for the set `id` on the signed-in account: its record, then its
/// recording's, so the set's record never points at a recording that's gone. A session that may
/// delete them asks the account's data server to, whatever the directory has (it may not have read
/// them yet): one that isn't there stays so. One that may not can only go by the directory.
pub(crate) fn set_unpublish(store_root: &Path, id: &str) -> Result<()> {
    let Some(info) = atmosphere::status(store_root)? else { return Ok(()) };
    let both = [lexicon::SET, lexicon::RECORDING];
    let published = match both.iter().all(|c| atmosphere::may_delete(&info, c)) {
        true => both.to_vec(),
        false => published_for_set(store_root, id)?.map(|(_, published)| published).unwrap_or_default(),
    };
    for collection in published {
        repo::delete_record(store_root, &info.did, collection, id)?;
    }
    Ok(())
}

/// What looking up the MusicBrainz IDs of a set's tracks did (`sets.lookup`), counting the tracks
/// the record names without IDs by file, once however often the set plays them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, JsonSchema)]
pub struct SetLookup {
    /// Tracks the analyzers ran on (or had worked out already): those on a plugged-in drive that
    /// lists them.
    pub asked: usize,
    /// Of those, tracks that got MusicBrainz IDs, now kept in the set.
    pub found: usize,
    /// Of those, tracks an analyzer failed on. Each failure was a warning.
    pub failed: usize,
    /// Tracks whose files are on no plugged-in drive: not looked up.
    pub unmounted: usize,
}

/// Look up the MusicBrainz IDs of the tracks of a set that publishing it as `req` names and that
/// have none, once it's one publishing takes: `analyze` runs the analyzers chosen for
/// [`crate::sets::MusicBrainzIds::ROLES`] on a plugged-in drive's tracks (by id) holding their
/// files, over what they kept (`true`) for the tracks whose values were worked out from what the
/// library said of them before, and what they work out is read into the set from that drive (as
/// making or editing a set reads it: the files' tags first), so every later publish has it.
/// Nothing is looked up
/// without an analyzer for the `recording` role. An analyzer failing is a warning: the set
/// publishes all the same, without those IDs.
pub fn set_lookup(
    store_root: &Path,
    req: &SetPublishRequest,
    analyze: impl Fn(&Device, &[u32], bool) -> Result<Analyzed>,
    ctx: &Ctx<'_>,
) -> Result<SetLookup> {
    let store = Store::open(store_root)?;
    let book = SetBook::load(&store)?;
    let (set, unnamed) = to_publish(&store, &book, req)?;
    let mut out = SetLookup::default();
    if roles::chosen(Some(&store), Role::Recording).is_none() {
        return Ok(out);
    }
    // The first track of each file the record names without IDs.
    let mut wanted: IndexMap<String, &SetEntry> = IndexMap::new();
    for (_, e) in (1..).zip(&set.tracks).filter(|(n, e)| !unnamed.positions.contains(n) && e.musicbrainz.is_empty()) {
        if let Some(key) = e.file_key() {
            wanted.entry(key).or_insert(e);
        }
    }
    if wanted.is_empty() {
        return Ok(out);
    }
    let drives = super::mounted_exports();
    let libraries: Vec<Option<FxHashMap<String, Track>>> = drives
        .iter()
        .map(|d| match d.library() {
            Ok(l) => Some(l.tracks.into_iter().map(|t| (paths::file_key(&t.file_path), t)).collect()),
            Err(e) => {
                ctx.warn(format!("couldn't read {}'s library to look up MusicBrainz IDs: {e}", d.name()));
                None
            }
        })
        .collect();
    let read = roles::reader(&store, &MusicBrainzIds::ROLES);
    // By drive: the tracks to work out, those to work out again, and their files.
    let mut on: Vec<(Vec<u32>, Vec<u32>, FxHashSet<String>)> = vec![Default::default(); drives.len()];
    for (key, e) in &wanted {
        let audio = |i: usize, file: &str| drives[i].checked_path(&paths::key(file)).ok().filter(|p| p.is_file());
        let listed = (0..drives.len())
            .find_map(|i| Some((i, libraries[i].as_ref()?.get(key).filter(|t| audio(i, &t.file_path).is_some())?)));
        let Some((i, t)) = listed else {
            // On a drive whose library couldn't be read (warned), it isn't missing.
            out.unmounted +=
                usize::from(!(0..drives.len()).any(|i| audio(i, e.file.as_deref().unwrap_or_default()).is_some()));
            continue;
        };
        let stale = read.as_ref().zip(audio(i, &t.file_path)).is_some_and(|(r, a)| MusicBrainzIds::stale(&r(&a), e));
        // Worked out again only if that can tell: when the library says now what the set does.
        let again = stale && isrc(&t.isrc) == isrc(&e.isrc) && artist_credits(&t.artist) == artist_credits(&e.artist);
        let (fresh, redo, files) = &mut on[i];
        if again { redo } else { fresh }.push(t.id);
        files.insert(key.clone());
    }
    for (d, (fresh, redo, _)) in drives.iter().zip(&on) {
        let mut failed: FxHashSet<u32> = FxHashSet::default();
        for (ids, again) in [(fresh, false), (redo, true)].into_iter().filter(|(ids, _)| !ids.is_empty()) {
            match analyze(d, ids, again) {
                Ok(a) => failed.extend(a.failures.iter().map(|f| f.track.id)),
                Err(Error::Cancelled) => return Err(Error::Cancelled),
                Err(e) => {
                    ctx.warn(format!("couldn't look up MusicBrainz IDs on {}: {e}", d.name()));
                    failed.extend(ids.iter().copied());
                }
            }
        }
        out.asked += fresh.len() + redo.len();
        out.failed += failed.len();
    }
    if out.asked == 0 {
        return Ok(out);
    }
    // Read again: analysing takes a while. Each track is read from the drive it was analysed on.
    let mut book = SetBook::load(&store)?;
    let tracks = &mut book.find_mut(&set.id)?.tracks;
    let had: Vec<bool> = tracks.iter().map(|e| !e.musicbrainz.is_empty()).collect();
    for (d, (_, _, files)) in drives.iter().zip(&on).filter(|(_, (_, _, files))| !files.is_empty()) {
        let analysed = |e: &&mut SetEntry| e.file_key().is_some_and(|k| files.contains(&k));
        build::read_musicbrainz(&store, tracks.iter_mut().filter(analysed), std::slice::from_ref(d));
    }
    let found: FxHashSet<String> = tracks
        .iter()
        .zip(had)
        .filter(|(e, had)| !had && !e.musicbrainz.is_empty())
        .filter_map(|(e, _)| e.file_key())
        .collect();
    out.found = found.len();
    if out.found > 0 {
        book.save(&store)?;
    }
    Ok(out)
}

mod lists;
pub use lists::*;
mod takedown;
pub use takedown::*;

#[cfg(test)]
mod tests;
