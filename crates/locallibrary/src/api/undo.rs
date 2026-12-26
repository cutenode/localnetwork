//! Undo: put back the undo copy of the last change locallibrary made to a drive that the drive
//! still holds (see [`crate::undo_copy::choose`]), after showing what that changes: the files and
//! databases, the playlists and tracks, the history lists dropped, and the recorded edits taken
//! off the journal or put back on it. Writers that change a drive in place keep an undo copy first
//! (not repairs, firmware
//! files, recordings or `drive tidy`'s deletions), so the last change can be taken back, and the
//! one before it next. A drive that changed since (a rekordbox
//! export, a sync, players at a set) is refused unless forced, as that would be lost too.

use std::path::PathBuf;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use super::{known_drives, resolve_drive};
use crate::artwork::{self, EmbedUndoCopy};
use crate::device::Device;
use crate::edit::journal::{self, JournalEntry};
use crate::error::{Action, Reason};
use crate::hash::{self, Hash};
use crate::local_time;
use crate::op::{Operation, Planned, Probe, Touched, bytes};
use crate::progress::{Ctx, Phase};
use crate::undo_copy::{self, UndoCopyInfo};
use crate::vault::Vault;
use crate::{Error, Result};
use loclib_model::diff::PlaylistDiff;

#[derive(Debug, Clone, Default, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct UndoRequest {
    /// The drive [default: the mounted drive holding `undo_copy`, else the only mounted drive with
    /// undo copies].
    #[serde(default)]
    pub drive: Option<String>,
    /// Go back to before this change, by its id in [`undo_list`] or a unique prefix of it, taking
    /// back every later one on its drive too [default: the last change].
    #[serde(default)]
    pub undo_copy: Option<String>,
    /// Put it back even if the drive changed since its change, an undo copy made since is gone, or its
    /// database lists audio that's no longer on the drive (the library was replaced since).
    #[serde(default)]
    pub force: bool,
}

/// A file undoing changes.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct FileChange {
    /// The file, as a drive key.
    pub path: String,
    /// `put back` (it's gone), `replaced` (it differs) or `removed` (it wasn't there before the
    /// change).
    pub change: &'static str,
    pub bytes: u64,
}

/// What putting an undo copy back would change.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct UndoPlan {
    pub drive: String,
    pub root: PathBuf,
    pub undo_copy: UndoCopyInfo,
    /// Going back to before a change: the drive's changes since it, newest first, taken back too.
    pub later: Vec<UndoCopyInfo>,
    /// The files that change.
    pub files: Vec<FileChange>,
    /// How the playlists and tracks change, from the drive as it is to the drive put back.
    pub diff: PlaylistDiff,
    /// History lists on the drive that the undo copy doesn't have: putting it back drops them.
    pub history_lists: Vec<String>,
    /// Recorded edits taken off the journal: `edits replay` won't make them again.
    pub journal: Vec<JournalEntry>,
    /// Tracks that come back without the audio their change left out of its undo copy, which
    /// rekordbox's next export puts back.
    pub audio_without_undo_copy: Vec<String>,
    /// Tracks the undo copy lists whose audio is neither on the drive nor in the undo copy: putting it
    /// back is refused unless forced.
    pub missing_audio: Vec<String>,
    /// The export the drive goes back to, by name, when a library of another export was copied
    /// over it since. Applying it copies onto none of the clones of the export it leaves.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rejoins: Option<String>,
    /// The export the drive is a drive of again (`Some(None)`: of none), when that isn't the one
    /// it's a drive of now.
    #[serde(skip)]
    export: Option<Option<uuid::Uuid>>,
    /// Undo copies made since that are gone, and what that leaves as it is (forced). Also a warning.
    #[serde(skip)]
    pub gone: Option<String>,
    /// Going back to before `undo_copy`'s change, not only undoing the last one.
    #[serde(skip)]
    whole: bool,
}

/// The drive an undo is about: the one named, else the mounted drive holding the change `id`,
/// else the only mounted drive with undo copies.
fn undo_drive(spec: Option<&str>, id: Option<&str>) -> Result<Device> {
    if let Some(spec) = spec {
        return resolve_drive(spec);
    }
    let holds = |b: &[UndoCopyInfo]| id.map_or(!b.is_empty(), |id| b.iter().any(|b| b.id == id));
    let mut with: Vec<Device> =
        known_drives(false).into_iter().filter(|d| undo_copy::list(d).is_ok_and(|b| holds(&b))).collect();
    match (with.len(), id) {
        (0, Some(id)) => Err(Error::NotFound(format!("change {id} on a mounted drive (`undo --list` lists them)"))),
        (0, None) => Err(Error::NotFound("a mounted drive with something to undo".into())),
        (1, _) => Ok(with.remove(0)),
        // Copies of one drive, likely with one name: each by where it is.
        (n, Some(id)) => {
            let roots: Vec<String> = with.iter().map(|d| d.root().display().to_string()).collect();
            let err = Error::invalid(format!("{n} drives hold change {id} ({}): say which", roots.join(", ")))
                .because(Reason::ChooseDrive)
                .with("drives", &roots);
            Err(roots.iter().fold(err, |e, root| {
                e.action(Action::retry(serde_json::json!({ "drive": root }), format!("The one at {root}")))
            }))
        }
        (n, None) => Err(Error::invalid(format!(
            "{n} drives have something to undo ({}): say which",
            with.iter().map(Device::name).collect::<Vec<_>>().join(", ")
        ))
        .because(Reason::ChooseDrive)
        .with("drives", with.iter().map(|d| d.root().display().to_string()).collect::<Vec<_>>())
        .action(Action::call("undo.list", serde_json::json!({}), "Show what can be undone"))),
    }
}

/// Whether the drive's file `now` holds what the undo copy's copy `from` does. The copy is known by
/// the hash the undo copy recorded for it, when it has one (putting it back checks the copy against
/// it), so only the drive's file is read.
fn same_file(from: &std::path::Path, recorded: Option<Hash>, now: &std::path::Path) -> bool {
    let size = |p: &std::path::Path| std::fs::metadata(p).map(|m| m.len()).ok();
    if size(from) != size(now) {
        return false;
    }
    let hash = |p: &std::path::Path| hash::hash_file(p, &Ctx::silent(), Phase::Verify).ok();
    let backed_up = recorded.or_else(|| hash(from));
    backed_up.is_some() && hash(now) == backed_up
}

/// What undoing would change: putting back the undo copy [`undo_copy::choose`] picks, or going back to
/// before `undo_copy`'s change.
pub fn undo_plan(req: &UndoRequest) -> Result<Planned<UndoPlan, bool>> {
    let id = req
        .undo_copy
        .as_deref()
        .map(|given| super::change_ids::drive_change_id(req.drive.as_deref(), given))
        .transpose()?;
    let d = undo_drive(req.drive.as_deref(), id.as_deref())?;
    let whole = id.is_some();
    let back = undo_copy::back(&d, id.as_deref(), whole, req.force)?;
    let missing_audio = undo_copy::missing_audio(&d, &back)?;
    let audio_without_undo_copy = undo_copy::audio_without_undo_copy(&d, &back)?;
    let undo_copy::Back { info, later, files: kept, removed, gone } = back;
    let dir = undo_copy::dir(&d, &info.id);
    if !missing_audio.is_empty() && !req.force {
        return Err(Error::conflict(
            Reason::MissingAudio,
            format!(
                "{} track(s) in undo copy {} reference audio that is no longer on the drive (e.g. {}); the library was \
                 probably replaced since. Force it to put the undo copy back anyway",
                missing_audio.len(),
                info.id,
                missing_audio[0]
            ),
        )
        .with("missing", &missing_audio)
        .action(Action::retry(serde_json::json!({ "force": true }), "Put it back anyway")));
    }
    let mut files = Vec::new();
    let mut stamped: Vec<String> = kept.keys().cloned().collect();
    if whole {
        stamped.extend(removed.iter().cloned());
    }
    for (key, kept) in &kept {
        let now = d.checked_path(key)?;
        let bytes = std::fs::metadata(&kept.path).map(|m| m.len()).unwrap_or(0);
        if !now.is_file() {
            files.push(FileChange { path: key.clone(), change: "put back", bytes });
        } else if !same_file(&kept.path, kept.hash, &now) {
            files.push(FileChange { path: key.clone(), change: "replaced", bytes });
        }
    }
    for key in removed {
        let bytes = std::fs::metadata(d.path(&key)).map(|m| m.len()).unwrap_or(0);
        files.push(FileChange { path: key, change: "removed", bytes });
    }
    let put_back = Device::open(&dir)?;
    let label = format!("undo copy {}", info.id);
    let diff = super::diff::to_undo_copy(&d, &put_back, &label);
    let journal = journal::taken_off(&d, &info)?;
    let journal_back = journal::put_back(&d, &info)?;
    // Players record history in either database: every list of the drive's the undo copy lacks.
    let kept = crate::plays::drive_history(&put_back).map(|h| h.lists).unwrap_or_default();
    let history_lists: Vec<String> = crate::plays::drive_history(&d)
        .map(|h| h.lists)
        .unwrap_or_default()
        .into_iter()
        .filter(|l| !kept.iter().any(|k| k.same_as(l)))
        .map(|l| l.path)
        .collect();

    let mut summary = vec![format!(
        "put back {} ({}, {}) on {}",
        info.id,
        info.reason,
        local_time(info.created, "%Y-%m-%d %H:%M"),
        d.name()
    )];
    if !later.is_empty() {
        let each: Vec<String> = later.iter().map(|b| format!("{} ({})", b.reason, b.id)).collect();
        summary.push(format!("also takes back {} later change(s): {}", later.len(), each.join(", ")));
    }
    let put: u64 = files.iter().filter(|f| f.change != "removed").map(|f| f.bytes).sum();
    summary.push(format!("{} file(s) change ({})", files.len(), bytes(put)));
    if !journal.is_empty() {
        summary.push(format!("{} recorded edit(s) come off the journal", journal.len()));
    }
    if !journal_back.is_empty() {
        summary.push(format!("{} recorded edit(s) go back on the journal", journal_back.len()));
    }
    let mut warnings: Vec<String> = gone.iter().cloned().collect();
    if !history_lists.is_empty() {
        warnings.push(format!(
            "{} history list(s) players recorded since are dropped: {}",
            history_lists.len(),
            history_lists.join(", ")
        ));
    }
    if !audio_without_undo_copy.is_empty() {
        warnings.push(format!(
            "{} track(s) come back without their audio until rekordbox's next export (e.g. {}): it isn't in any undo copy",
            audio_without_undo_copy.len(),
            audio_without_undo_copy[0]
        ));
    }
    if !missing_audio.is_empty() {
        warnings.push(format!(
            "{} track(s) in the undo copy have no audio on the drive (e.g. {})",
            missing_audio.len(),
            missing_audio[0]
        ));
    }
    let now = d.state().and_then(|s| s.export_id);
    let export = undo_copy::export_of(&d, &info)?.filter(|e| *e != now);
    let vault = super::registry();
    let named = |id: uuid::Uuid| vault.as_ref().and_then(|v| v.export_by_id(id).ok().flatten()).map(|e| e.name);
    let rejoins = export.flatten().map(|id| named(id).unwrap_or_else(|| id.to_string()));
    if let Some(e) = &rejoins {
        let lists = put_back.library().map(|l| l.list_paths()).unwrap_or_default();
        summary.push(format!("{} goes back to {e} ({})", d.name(), crate::op::first_few(&lists)));
    }
    let noop = files.is_empty() && journal.is_empty() && journal_back.is_empty();
    let plan = UndoPlan {
        drive: d.name(),
        root: d.root().into(),
        undo_copy: info,
        later,
        files,
        diff,
        history_lists,
        journal,
        audio_without_undo_copy,
        missing_audio,
        rejoins,
        export,
        gone,
        whole,
    };
    Planned::new("undo", plan, req.force)
        .summary(summary)
        .warnings(warnings)
        .destructive(true)
        .noop(noop)
        .touches(Touched::drive(&d, true, vec![Probe::Databases, Probe::Identity, Probe::Stamp(stamped)]))
        .leaving_for(export.unwrap_or(now))
        .reaching_clones(&Ctx::silent())?
        .guard(None)
}

impl Operation for UndoPlan {
    /// Forced (see [`UndoRequest::force`]).
    type Request = bool;
    type Report = Undone;

    fn apply(planned: &Planned<Self, bool>, vault: Option<&Vault>, ctx: &Ctx<'_>) -> Result<Undone> {
        let id = Some(planned.plan.undo_copy.id.as_str());
        let mut d = planned.drive(0)?;
        let (undo_copy, redo) = undo_copy::put_back(&mut d, id, planned.plan.whole, *planned.request(), ctx)?;
        // Back in the export it was a drive of: the vault's record of it says so too.
        let registry = planned.plan.export.and_then(|_| vault.cloned().or_else(super::registry));
        if let Some(vault) = registry {
            crate::sync::register_drive(&vault, &d, None)?;
        }
        Ok(Undone { undo_copy, redo })
    }
}

/// What an undo did.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct Undone {
    /// The undo copy put back.
    #[serde(flatten)]
    pub undo_copy: UndoCopyInfo,
    /// The id `undo ID` takes to redo it: the undo copy it took first of what it replaced.
    pub redo: Option<String>,
}

/// Plan and undo in one go, for callers that don't confirm (see [`undo_plan`]).
pub fn undo_apply(req: &UndoRequest, ctx: &Ctx<'_>) -> Result<Undone> {
    undo_plan(req)?.apply(None, ctx)
}

#[derive(Debug, Clone, Default, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct UndoListRequest {
    /// Only this drive's changes [default: every mounted drive's, and art embedded on this
    /// computer].
    #[serde(default)]
    pub drive: Option<String>,
}

/// What can be undone: every change kept, newest first, each by the id `undo` takes.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct UndoList {
    pub changes: Vec<KeptChange>,
    /// Embeds left out, as they (or the vault) can't be read.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<String>,
}

/// A change kept so `undo` can take it back.
#[derive(Debug, Clone, Serialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum KeptChange {
    /// A change to a drive, with its undo copy kept on the drive.
    Drive {
        drive: String,
        root: PathBuf,
        #[serde(flatten)]
        undo_copy: Box<UndoCopyInfo>,
        /// Recorded edits putting it back takes off the journal.
        journal: usize,
        /// It's the one `undo` takes back.
        next: bool,
        /// Why `undo ID` on it needs `--force`, in a few words, if it does.
        #[serde(skip_serializing_if = "Option::is_none")]
        force: Option<&'static str>,
    },
    /// Art embedded in audio files on this computer, with the files as they were kept in the
    /// vault.
    Art(EmbedUndoCopy),
}

impl KeptChange {
    pub fn id(&self) -> &str {
        match self {
            KeptChange::Drive { undo_copy, .. } => &undo_copy.id,
            KeptChange::Art(e) => &e.id,
        }
    }
}

pub fn undo_list(vault: Option<&Vault>, req: &UndoListRequest) -> Result<UndoList> {
    let devices = match &req.drive {
        Some(spec) => vec![resolve_drive(spec)?],
        None => known_drives(false),
    };
    let mut changes = Vec::new();
    for d in devices {
        let next = undo_copy::choose(&d, None, false).ok().map(|b| b.id);
        // A drive's own order is its count of changes, as the computers it's been at have their
        // own clocks: each goes no higher than the one after it.
        let mut at = chrono::DateTime::<chrono::Utc>::MAX_UTC;
        let undo_copies = undo_copy::list(&d)?;
        let forced = undo_copy::needs_force(&d, &undo_copies)?;
        for (undo_copy, force) in undo_copies.into_iter().zip(forced) {
            at = at.min(undo_copy.created);
            let journal = journal::taken_off(&d, &undo_copy).map(|j| j.len()).unwrap_or(0);
            let next = next.as_deref() == Some(undo_copy.id.as_str());
            let drive = d.name();
            let root = d.root().into();
            let undo_copy = Box::new(undo_copy);
            changes.push((at, KeptChange::Drive { drive, root, undo_copy, journal, next, force }));
        }
    }
    let (embeds, warnings) = match (req.drive.is_none(), vault) {
        (true, Some(vault)) => artwork::readable_embeds(vault),
        _ => Default::default(),
    };
    changes.extend(embeds.into_iter().map(|e| (e.created, KeptChange::Art(e))));
    // Stable, so a drive's own order holds within the same instant.
    changes.sort_by_key(|(at, _)| std::cmp::Reverse(*at));
    Ok(UndoList { changes: changes.into_iter().map(|(_, c)| c).collect(), warnings })
}

/// Whether `id` is a change's on a mounted drive, as [`undo_list`] gives it.
pub fn is_a_drives_change(id: &str) -> bool {
    known_drives(false).iter().any(|d| undo_copy::list(d).is_ok_and(|b| b.iter().any(|b| b.id == id)))
}
