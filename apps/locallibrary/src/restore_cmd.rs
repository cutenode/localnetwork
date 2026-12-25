//! `locallibrary undo`: put a drive's undo copy back, or the files an art embed changed; `drive
//! restore --playlist P`: bring back one playlist or folder from a snapshot or an undo copy.

use std::path::PathBuf;
use std::process::ExitCode;

use anyhow::{Result, bail};
use locallibrary::Vault;
use locallibrary::api::{self, PlaylistRestorePreview, RestoreSource};
use locallibrary::local_time;
use locallibrary::op::Planned;
use locallibrary::progress::Ctx;

use crate::edit_cmd::{render_plan, render_report};
use crate::output::{self, Outcome, Output, dim, heading, warn};

pub fn playlist(
    req: api::PlaylistRestoreRequest,
    vault: &Option<PathBuf>,
    dry_run: bool,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<ExitCode> {
    // Only an existing vault is consulted.
    let vault = crate::diff_cmd::existing_vault(vault)?;
    let preview = api::playlist_restore_plan(vault.as_ref(), &req, ctx)?;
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
    let report = preview.apply(vault.as_ref(), ctx)?;
    Ok(out.applied(&preview, &report, Outcome::Applied, || render_report(&report, &req.drive)))
}

fn render(p: &Planned<PlaylistRestorePreview>) {
    let what = if p.folder { format!("folder {} ({} playlists)", p.path, p.playlists) } else { p.path.clone() };
    let from = match &p.source {
        RestoreSource::Snapshot { snapshot, export } => format!(
            "snapshot {} of {} ({})",
            snapshot.short_id,
            export.as_deref().unwrap_or("an unknown export"),
            local_time(snapshot.created, "%Y-%m-%d %H:%M")
        ),
        RestoreSource::UndoCopy { undo_copy } => {
            format!(
                "undo copy {} ({}, {})",
                undo_copy.id,
                undo_copy.reason,
                local_time(undo_copy.created, "%Y-%m-%d %H:%M")
            )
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
        RestoreSource::UndoCopy { .. } => "undo copy",
    }
}

/// `undo [ID|DRIVE]`: a change by its id or a unique prefix of it (a drive's, or art embedded on
/// this computer), else a drive's or export's last change. `on`: the drive the change is looked for
/// on. Only an id on no drive needs the vault: one that can't be read is in no drive's way.
pub fn undo_given(
    given: Option<String>,
    on: Option<String>,
    force: bool,
    dry_run: bool,
    vault: &Option<PathBuf>,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<ExitCode> {
    let Some(id) = given else {
        return undo(api::UndoRequest { drive: None, undo_copy: None, force }, dry_run, out, ctx);
    };
    if on.is_some() || api::is_a_drives_change(&id) {
        return undo(api::UndoRequest { drive: on, undo_copy: Some(id), force }, dry_run, out, ctx);
    }
    let (embeds, warnings) =
        readable_vault(vault).as_ref().map(locallibrary::artwork::readable_embeds).unwrap_or_default();
    match api::change_named(&embeds, &id)? {
        Some(c) if !c.art => {
            return undo(api::UndoRequest { drive: None, undo_copy: Some(c.id), force }, dry_run, out, ctx);
        }
        Some(_) if force => {
            bail!("--force is for a drive's change: art put back leaves files changed since as they are")
        }
        Some(c) => return unembed(api::UnembedRequest { undo_copy: Some(c.id) }, vault, dry_run, out, ctx),
        None => {}
    }
    warnings.iter().for_each(warn);
    undo(api::UndoRequest { drive: Some(id), undo_copy: None, force }, dry_run, out, ctx)
}

/// The vault, for the art embedded on this computer: one that can't be read is said and left out.
pub fn readable_vault(vault: &Option<PathBuf>) -> Option<Vault> {
    crate::diff_cmd::existing_vault(vault).unwrap_or_else(|e| {
        warn(vault_left_out(format!("{e:#}")));
        None
    })
}

/// What's said of a vault that can't be read: `why`.
pub fn vault_left_out(why: String) -> String {
    format!("the vault can't be read, so art embedded on this computer is left out: {why}")
}

/// Show what taking embedded art back out puts back, ask, and put it back.
pub fn unembed(
    req: api::UnembedRequest,
    vault: &Option<PathBuf>,
    dry_run: bool,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<ExitCode> {
    let vault = crate::diff_cmd::vault_to_read(vault)?;
    let plan = api::artwork_unembed_plan(&vault, &req)?;
    if !out.json {
        output::summary(&plan.summary, &plan.warnings);
    }
    if plan.noop {
        return Ok(out.not_applied(&plan, Outcome::NothingToDo));
    }
    if let Some(o) = out.decide(dry_run, "Put them back?") {
        return Ok(out.not_applied(&plan, o));
    }
    let r = plan.apply(Some(&vault), ctx)?;
    let outcome = if r.skipped.is_empty() { Outcome::Applied } else { Outcome::Partial };
    Ok(out.applied(&plan, &r, outcome, || {
        for s in &r.skipped {
            output::warn(format!("{}: {}", s.path, s.reason));
        }
        output::ok(format!("put back {} file(s)", r.restored.len()));
    }))
}

/// Show what putting an undo copy back changes, ask, and put it back.
pub fn undo(req: api::UndoRequest, dry_run: bool, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let plan = api::undo_plan(&req)?;
    if !out.json {
        render_undo(&plan);
        output::clones(&plan);
    }
    if plan.noop {
        return Ok(out.not_applied(&plan, Outcome::NothingToDo));
    }
    if let Some(o) = out.decide(dry_run, &format!("Put undo copy {} back on {}?", plan.undo_copy.id, plan.drive)) {
        return Ok(out.not_applied(&plan, o));
    }
    let b = plan.apply(None, ctx)?;
    Ok(out.applied(&plan, &b, Outcome::Applied, || {
        output::ok(format!("put back undo copy {} ({})", b.undo_copy.id, b.undo_copy.reason));
        if let Some(p) = &plan.clears {
            output::ok(format!("{} is back to how it was before the {}", plan.drive, unfinished(p)));
        }
        // The drive named again: one at a path of its own isn't found by the id alone.
        let root = plan.root.display().to_string();
        let on = if req.drive.is_some() { vec!["--drive", root.as_str()] } else { Vec::new() };
        if let Some(redo) = &b.redo {
            let args: Vec<&str> = ["undo", redo.as_str()].into_iter().chain(on).collect();
            output::hint(format!("{} redoes this", locallibrary::command_line::locallibrary(&args)));
        }
    }))
}

/// What the write cut off part way was, in a word or two: `merge`.
fn unfinished(p: &locallibrary::device::PendingOp) -> &'static str {
    p.command().unwrap_or("write")
}

fn render_undo(p: &api::UndoPlan) {
    heading(&format!(
        "{}: undo copy {} ({}, {})",
        p.drive,
        p.undo_copy.id,
        p.undo_copy.reason,
        local_time(p.undo_copy.created, "%Y-%m-%d %H:%M")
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
    match (&p.clears, p.files.is_empty()) {
        (Some(c), true) => say!(
            "  {}",
            dim(format!("no file differs from the undo copy; this clears the unfinished {}'s record", unfinished(c)))
        ),
        (None, true) => say!("  {}", dim("no file differs from the undo copy")),
        _ => {}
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
    if let Some(example) = p.audio_without_undo_copy.first() {
        warn(format!(
            "{} track(s) come back without their audio until rekordbox's next export (e.g. {example})",
            p.audio_without_undo_copy.len()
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
            api::KeptChange::Drive { drive, undo_copy, journal, next, force, .. } => {
                let next = if *next { " <- undo" } else { "" };
                let edits = if *journal > 0 { format!(", {journal} recorded edit(s)") } else { String::new() };
                let mut about = format!("{drive}: {}{edits}{next}", crate::drive_cmd::undo_copy_files(undo_copy));
                if let Some(of) = &undo_copy.undoes {
                    about.push_str(&format!(" <- redoes the undo of {of}"));
                }
                if let Some(why) = force {
                    about.push_str(&format!(" (needs --force: {why})"));
                }
                (undo_copy.created, undo_copy.reason.clone(), about)
            }
            api::KeptChange::Art(e) => {
                let about = format!("this computer: {} file(s), {}", e.files.len(), e.image.display());
                (e.created, "art embedded".to_string(), about)
            }
        };
        say!("{}  {}  {what}  {}", c.id(), local_time(created, "%Y-%m-%d %H:%M"), dim(about));
    }
}
