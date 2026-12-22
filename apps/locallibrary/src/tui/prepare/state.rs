//! Where each step stands, from what the player has read already: the drives' status (as the
//! Drives view shows it), the vault's latest snapshot, and the last check this run. Each says it
//! in words with a mark, never by colour alone, and says nothing it doesn't know yet.

use std::path::Path;

use ratatui::text::Span;

use super::super::app::App;
use super::super::icons;
use super::super::theme::{self, dim, faint, fg, text};
use super::super::tonight::{Lane, Syncing};
use super::super::ui::{shown_time, standing};

pub fn none(_: &App, _: &Path) -> Vec<Span<'static>> {
    Vec::new()
}

/// While the drives' status is being read, that; with nothing read, nothing.
fn unread(app: &App) -> Option<Vec<Span<'static>>> {
    match &app.status {
        Some(Ok(_)) => None,
        _ if app.status_loading => Some(vec![Span::styled("reading…", dim())]),
        _ => Some(Vec::new()),
    }
}

/// The drives going tonight, which Check and Eject take (see `tui::tonight`).
pub fn drives(app: &App, root: &Path) -> Vec<Span<'static>> {
    let names: Vec<String> = app.group_of(root).iter().map(|r| app.drive_label(r)).collect();
    vec![Span::styled(names.join(", "), text())]
}

pub fn pack(_: &App, _: &Path) -> Vec<Span<'static>> {
    vec![Span::styled("optional", faint())]
}

/// How the drive stands against the vault, and when its latest snapshot was made.
pub fn save(app: &App, root: &Path) -> Vec<Span<'static>> {
    if let Some(unread) = unread(app) {
        return unread;
    }
    let Some(fd) = app.fleet_drive(root) else { return Vec::new() };
    // The Drives view leads with the mark (standing() is always it, then the words); here the words
    // go first (see [`marked`]).
    let [icon, words] = <[Span<'static>; 2]>::try_from(standing(&fd.status, false)).expect("a mark and words");
    let mut out = vec![words, Span::styled(format!(" {}", icon.content.trim_end()), icon.style)];
    if let Some(h) = &fd.status.head {
        out.push(Span::styled(format!(" · latest {}", shown_time(h.created, "%b %-d %H:%M")), faint()));
    }
    out
}

/// Where a sync stands (planned while away, or failed), else whether the library's drives plugged
/// in hold the same.
pub fn sync(app: &App, root: &Path) -> Vec<Span<'static>> {
    match app.syncing {
        Syncing::Ready(_) => return vec![Span::styled("plan ready", text())],
        Syncing::Failed => return marked(icons::CROSS.get(), "failed", theme::current().critical),
        _ => {}
    }
    if let Some(unread) = unread(app) {
        return unread;
    }
    if app.tonight(root).iter().filter(|t| t.lane == Lane::Clone).count() < 2 {
        return vec![Span::styled(format!("only {} plugged in", app.drive_label(root)), faint())];
    }
    let id = app.drives.iter().find(|d| d.root == root).and_then(|d| app.export_id(d));
    let library = app.fleet_exports.iter().find(|l| Some(l.id) == id);
    match library.and_then(|l| l.identical) {
        Some(true) => marked(icons::CHECK.get(), "identical", theme::current().good),
        Some(false) => marked(icons::WARNING.get(), "not identical", theme::current().warning),
        None => Vec::new(),
    }
}

/// How the last check of this drive went this run.
pub fn check(app: &App, root: &Path) -> Vec<Span<'static>> {
    let Some(c) = app.checked.as_ref().filter(|c| c.drives.iter().any(|d| d == root)) else {
        return vec![Span::styled("not yet", faint())];
    };
    if c.changed {
        return vec![Span::styled("changed since the check", text())];
    }
    let n = |n: usize, what: &str| format!("{n} {what}{}", if n == 1 { "" } else { "s" });
    let mut out = match c.problems {
        0 if !c.players => marked(icons::WARNING.get(), "no problems · players not set", theme::current().warning),
        0 => marked(icons::CHECK.get(), "passed", theme::current().good),
        p => marked(icons::CROSS.get(), &n(p, "problem"), theme::current().critical),
    };
    if c.warnings > 0 {
        out.push(Span::styled(" · ", faint()));
        out.extend(marked(icons::WARNING.get(), &n(c.warnings, "warning"), theme::current().warning));
    }
    out.push(Span::styled(format!(" · at {}", shown_time(c.at, "%H:%M")), faint()));
    out
}

/// Whether the drives Eject takes (tonight's) are ready to go, as `locallibrary prep` ejects only
/// after a check that passed: a check of every one of them, with no problems, against the player
/// models. It still ejects either way, after asking.
pub fn eject(app: &App, root: &Path) -> Vec<Span<'static>> {
    let group = app.group_of(root);
    let checked = app.checked.as_ref().filter(|c| group.iter().all(|g| c.drives.contains(g)));
    // A check from before a write to one of them no longer counts.
    let said = match checked.filter(|c| !c.changed) {
        None => "check it first",
        Some(c) if c.problems > 0 => "the check found problems",
        Some(c) if !c.players => "set the players first",
        Some(_) => return vec![Span::styled("ready", text())],
    };
    // In words and the normal look: faint says a row can't run, and Eject still can, after asking.
    vec![Span::styled(said, text())]
}

/// The drive the last change this run was made to, which `u` takes back.
pub fn undo(app: &App, _: &Path) -> Vec<Span<'static>> {
    let Some(changed) = &app.last_undo_copy else { return Vec::new() };
    vec![Span::styled(format!("on {}", app.drive_label(&changed.root)), dim())]
}

/// A state in words, its mark after them: a reader hears the word first, and a mark alone (a Nerd
/// Font's is a private code point) says nothing.
pub(super) fn marked(icon: &str, said: &str, c: [u8; 3]) -> Vec<Span<'static>> {
    vec![Span::styled(format!("{said} {icon}"), fg(c))]
}
