//! `locallibrary undo`: put a drive's backup back, or the files an art embed changed; `drive
//! restore --playlist P`: bring back one playlist or folder from a snapshot or a backup.

use std::path::PathBuf;
use std::process::ExitCode;

use anyhow::{Result, bail};
use locallibrary::Store;
use locallibrary::api::{self, PlaylistRestorePreview, RestoreSource};
use locallibrary::local_time;
use locallibrary::op::Planned;
use locallibrary::progress::Ctx;

use crate::edit_cmd::{render_plan, render_report};
use crate::output::{self, Outcome, Output, dim, heading, warn};

pub fn playlist(
    req: api::PlaylistRestoreRequest,
    store: &Option<PathBuf>,
    dry_run: bool,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<ExitCode> {
    // Only an existing store is consulted.
    let store = crate::diff_cmd::existing_store(store)?;
    let preview = api::playlist_restore_plan(store.as_ref(), &req, ctx)?;
    if !out.json {
        render(&preview);
    }
    if preview.noop {
        let message = format!("{} on {} is already as it was", preview.path, req.drive);
        return Ok(out.nothing(&preview, message));
    }
    if !out.json {
        render_plan(&preview.plan.plan);
        output::clones(&preview);
    }
    if let Some(o) = out.decide_on(&preview, dry_run, &format!("Restore {}?", preview.path))? {
        return Ok(out.not_applied(&preview, o));
    }
    let report = preview.apply(store.as_ref(), ctx)?;
    Ok(out.applied(&preview, &report, Outcome::Applied, || render_report(&report, &req.drive)))
}

fn render(p: &Planned<PlaylistRestorePreview>) {
    let what = if p.folder { format!("folder {} ({} playlists)", p.path, p.playlists) } else { p.path.clone() };
    let from = match &p.source {
        RestoreSource::Snapshot { snapshot, library } => format!(
            "snapshot {} of {} ({})",
            snapshot.short_id,
            library.as_deref().unwrap_or("an unknown library"),
            local_time(snapshot.created, "%Y-%m-%d %H:%M")
        ),
        RestoreSource::Backup { backup } => {
            format!("backup {} ({}, {})", backup.id, backup.reason, local_time(backup.created, "%Y-%m-%d %H:%M"))
        }
    };
    heading(&format!("Restoring {what} from {from}"));
    // Its entries left out, and what a plugin's guard says.
    output::more_warnings(p, &p.plan.plan.warnings);
    if !p.missing.is_empty() {
        for m in p.missing.iter().take(10) {
            say!("    {}", dim(format!("{} #{}: {}", m.playlist, m.position, m.track)));
        }
        if p.missing.len() > 10 {
            say!("    {}", dim(format!("and {} more", p.missing.len() - 10)));
        }
    }
    if !p.untouched.is_empty() {
        say!(
            "{}",
            dim(format!("Left as they are (not in the {}): {}", source_kind(&p.source), p.untouched.join(", ")))
        );
    }
}

fn source_kind(s: &RestoreSource) -> &'static str {
    match s {
        RestoreSource::Snapshot { .. } => "snapshot",
        RestoreSource::Backup { .. } => "backup",
    }
}

/// `undo [ID|DRIVE]`: a change by its id or a unique prefix of it (a drive's, or art embedded on
/// this computer), else a drive's or library's last change. `on`: the drive the change is looked for on. Only an id on
/// no drive needs the store: one that can't be read is in no drive's way.
pub fn undo_given(
    given: Option<String>,
    on: Option<String>,
    force: bool,
    dry_run: bool,
    store: &Option<PathBuf>,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<ExitCode> {
    let Some(id) = given else {
        return undo(api::UndoRequest { drive: None, backup: None, force }, dry_run, out, ctx);
    };
    if on.is_some() || api::is_a_drives_change(&id) {
        return undo(api::UndoRequest { drive: on, backup: Some(id), force }, dry_run, out, ctx);
    }
    let (embeds, warnings) =
        readable_store(store).as_ref().map(locallibrary::artwork::readable_embeds).unwrap_or_default();
    match api::change_named(&embeds, &id)? {
        Some(c) if !c.art => {
            return undo(api::UndoRequest { drive: None, backup: Some(c.id), force }, dry_run, out, ctx);
        }
        Some(_) if force => {
            bail!("--force is for a drive's change: art put back leaves files changed since as they are")
        }
        Some(c) => return unembed(api::UnembedRequest { backup: Some(c.id) }, store, dry_run, out, ctx),
        None => {}
    }
    warnings.iter().for_each(warn);
    undo(api::UndoRequest { drive: Some(id), backup: None, force }, dry_run, out, ctx)
}

/// The store, for the art embedded on this computer: one that can't be read is said and left out.
pub fn readable_store(store: &Option<PathBuf>) -> Option<Store> {
    crate::diff_cmd::existing_store(store).unwrap_or_else(|e| {
        warn(store_left_out(format!("{e:#}")));
        None
    })
}

/// What's said of a store that can't be read: `why`.
pub fn store_left_out(why: String) -> String {
    format!("the store can't be read, so art embedded on this computer is left out: {why}")
}

/// Show what taking embedded art back out puts back, ask, and put it back.
pub fn unembed(
    req: api::UnembedRequest,
    store: &Option<PathBuf>,
    dry_run: bool,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<ExitCode> {
    let store = crate::diff_cmd::store_to_read(store)?;
    let plan = api::artwork_unembed_plan(&store, &req)?;
    if !out.json {
        output::summary(&plan.summary, &plan.warnings);
    }
    if plan.noop {
        return Ok(out.not_applied(&plan, Outcome::NothingToDo));
    }
    if let Some(o) = out.decide(dry_run, "Put them back?") {
        return Ok(out.not_applied(&plan, o));
    }
    let r = plan.apply(Some(&store), ctx)?;
    let outcome = if r.skipped.is_empty() { Outcome::Applied } else { Outcome::Partial };
    Ok(out.applied(&plan, &r, outcome, || {
        for s in &r.skipped {
            output::warn(format!("{}: {}", s.path, s.reason));
        }
        output::ok(format!("put back {} file(s)", r.restored.len()));
    }))
}

/// Show what putting a backup back changes, ask, and put it back.
pub fn undo(req: api::UndoRequest, dry_run: bool, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let plan = api::undo_plan(&req)?;
    if !out.json {
        render_undo(&plan);
        output::clones(&plan);
    }
    if plan.noop {
        return Ok(out.not_applied(&plan, Outcome::NothingToDo));
    }
    if let Some(o) = out.decide(dry_run, &format!("Put backup {} back on {}?", plan.backup.id, plan.drive)) {
        return Ok(out.not_applied(&plan, o));
    }
    let b = plan.apply(None, ctx)?;
    Ok(out.applied(&plan, &b, Outcome::Applied, || {
        output::ok(format!("put back backup {} ({})", b.backup.id, b.backup.reason));
        // The drive named again: one at a path of its own isn't found by the id alone.
        let root = plan.root.display().to_string();
        let on = if req.drive.is_some() { vec!["--drive", root.as_str()] } else { Vec::new() };
        if let Some(redo) = &b.redo {
            let args: Vec<&str> = ["undo", redo.as_str()].into_iter().chain(on).collect();
            output::hint(format!("{} redoes this", locallibrary::command_line::locallibrary(&args)));
        }
    }))
}

fn render_undo(p: &api::UndoPlan) {
    heading(&format!(
        "{}: backup {} ({}, {})",
        p.drive,
        p.backup.id,
        p.backup.reason,
        local_time(p.backup.created, "%Y-%m-%d %H:%M")
    ));
    if !p.later.is_empty() {
        say!("Later changes this takes back too:");
        for b in &p.later {
            say!("  {}  {}  {}", b.id, local_time(b.created, "%Y-%m-%d %H:%M"), b.reason);
        }
    }
    if let Some(gone) = &p.gone {
        warn(gone);
    }
    if p.files.is_empty() {
        say!("  {}", dim("no file differs from the backup"));
    }
    for f in p.files.iter().take(20) {
        say!("  {:<9} {} {}", f.change, f.path, dim(output::bytes(f.bytes)));
    }
    if p.files.len() > 20 {
        say!("  {}", dim(format!("and {} more", p.files.len() - 20)));
    }
    if !p.diff.is_empty() {
        crate::diff_cmd::render(&p.diff);
    }
    if !p.journal.is_empty() {
        say!("Recorded edits taken off the journal (`edits replay` won't make them again):");
        for e in &p.journal {
            for c in &e.changes {
                say!("  - {c} {}", dim(local_time(e.at, "%Y-%m-%d %H:%M")));
            }
        }
    }
    if !p.history_lists.is_empty() {
        warn(format!("history lists players recorded since are dropped: {}", p.history_lists.join(", ")));
    }
    if let Some(example) = p.unbacked_audio.first() {
        warn(format!(
            "{} track(s) come back without their audio until rekordbox's next export (e.g. {example})",
            p.unbacked_audio.len()
        ));
    }
    for m in p.missing_audio.iter().take(5) {
        warn(format!("no audio on the drive for {m}"));
    }
    if p.missing_audio.len() > 5 {
        warn(format!("and {} more track(s) with no audio on the drive", p.missing_audio.len() - 5));
    }
}

/// What `undo` can take back: every change kept, newest first, each with the id `undo ID` takes.
pub fn undo_list(l: &api::UndoList) {
    l.warnings.iter().for_each(warn);
    if l.changes.is_empty() {
        say!("Nothing to undo on the mounted drives.");
    }
    for c in &l.changes {
        let (created, what, about) = match c {
            api::KeptChange::Drive { drive, backup, journal, next, force, .. } => {
                let next = if *next { " <- undo" } else { "" };
                let edits = if *journal > 0 { format!(", {journal} recorded edit(s)") } else { String::new() };
                let mut about = format!("{drive}: {}{edits}{next}", crate::drive_cmd::backup_files(backup));
                if let Some(of) = &backup.undoes {
                    about.push_str(&format!(" <- redoes the undo of {of}"));
                }
                if let Some(why) = force {
                    about.push_str(&format!(" (needs --force: {why})"));
                }
                (backup.created, backup.reason.clone(), about)
            }
            api::KeptChange::Art(e) => {
                let about = format!("this computer: {} file(s), {}", e.files.len(), e.image.display());
                (e.created, "art embedded".to_string(), about)
            }
        };
        say!("{}  {}  {what}  {}", c.id(), local_time(created, "%Y-%m-%d %H:%M"), dim(about));
    }
}
