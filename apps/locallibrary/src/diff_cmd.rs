//! `locallibrary diff` (playlist entries added, removed and moved between two exports; with
//! `--summary`, which of two drives is newer) and the playlist changes `undo` and `restore` show.

use std::path::PathBuf;
use std::process::ExitCode;

use anyhow::Result;
use clap::Args;
use console::style;
use locallibrary::Vault;
use locallibrary::api;
use locallibrary::progress::Ctx;
use loclib_model::diff::{Entry, PlaylistDiff};

use crate::output::{Output, cap, dim, ok};
use crate::render;

json_output! {
    "diff" => PlaylistDiff | locallibrary::compare::Comparison,
}

#[derive(Args)]
#[command(after_long_help = "Examples:\n  locallibrary diff REKORDBOX BACKUP --playlist Sets/Friday\n  \
locallibrary diff snapshot:3f9a2c Home\n  \
locallibrary diff REKORDBOX BACKUP --summary    # which is newer, the evidence, and the differences")]
pub struct DiffArgs {
    /// An export (its newest drive plugged in, else its latest snapshot), a drive, or
    /// snapshot:<id prefix>; with --summary, a drive (an export's name: its newest)
    left: String,
    /// Same, compared against the first
    right: String,
    /// Only this playlist, or the playlists in this folder
    #[arg(long, short, conflicts_with = "summary")]
    playlist: Option<String>,
    /// Which of two drives is newer, the evidence, and how their exports differ (what `sync`
    /// goes by)
    #[arg(long)]
    summary: bool,
    /// List every difference (not just the first of each kind)
    #[arg(long)]
    all: bool,
}

/// The vault, if there is one: read-only commands never create it.
pub fn existing_vault(path: &Option<PathBuf>) -> Result<Option<Vault>> {
    crate::open_vault_with(path, Vault::open_existing)
}

/// What `read` finds in the vault, or its empty value when there's no vault.
pub fn read_or_empty<T: Default>(
    path: &Option<PathBuf>,
    read: impl FnOnce(&Vault) -> locallibrary::Result<T>,
) -> Result<T> {
    Ok(existing_vault(path)?.as_ref().map(read).transpose()?.unwrap_or_default())
}

/// The vault, for a read about the vault itself: with none, it fails (`not_found`).
pub fn vault_to_read(path: &Option<PathBuf>) -> Result<Vault> {
    crate::open_vault_with(path, Vault::open)
}

pub fn run(args: DiffArgs, vault: &Option<PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    crate::output::show_all(args.all);
    if args.summary {
        return compare(args.left, args.right, out, ctx);
    }
    let vault = existing_vault(vault)?;
    let req = api::DiffRequest { left: args.left, right: args.right, playlist: args.playlist };
    let d = api::diff(vault.as_ref(), &req)?;
    out.emit_paged(&d, render);
    Ok(ExitCode::SUCCESS)
}

/// `diff --summary`: which of two drives is newer, and why.
fn compare(left: String, right: String, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let c = api::compare(&api::ComparePair { left, right }, ctx)?;
    out.emit_paged(&c, render::comparison);
    Ok(ExitCode::SUCCESS)
}

fn entries(sign: &str, list: &[Entry]) {
    for e in list.iter().take(cap(15)) {
        say!("      {sign} {:>4}. {}", e.position, e.track.name);
    }
    if list.len() > cap(15) {
        say!("      {}", dim(format!("... and {} more", list.len() - 15)));
    }
}

pub fn render(d: &PlaylistDiff) {
    say!("{} → {}", style(&d.left).bold(), style(&d.right).bold());
    if d.is_empty() {
        ok(format!("no differences ({} playlist(s) the same)", d.unchanged_playlists));
        return;
    }
    let names = |label: &str, items: Vec<&str>| {
        if items.is_empty() {
            return;
        }
        say!("  {label} ({}):", items.len());
        for i in items.iter().take(cap(10)) {
            say!("    {i}");
        }
        if items.len() > cap(10) {
            say!("    {}", dim(format!("... and {} more", items.len() - 10)));
        }
    };
    names("+ tracks", d.added_tracks.iter().map(|t| t.name.as_str()).collect());
    names("- tracks", d.removed_tracks.iter().map(|t| t.name.as_str()).collect());
    names("~ tracks", d.changed_tracks.iter().map(|t| t.track.name.as_str()).collect());
    names("+ playlists", d.added_playlists.iter().map(String::as_str).collect());
    names("- playlists", d.removed_playlists.iter().map(String::as_str).collect());
    for p in &d.changed_playlists {
        say!(
            "  ~ {}  {}",
            style(&p.path).bold(),
            dim(format!("+{} -{} moved {}", p.added.len(), p.removed.len(), p.moved.len()))
        );
        entries(&style("+").green().to_string(), &p.added);
        entries(&style("-").red().to_string(), &p.removed);
        for m in p.moved.iter().take(cap(15)) {
            say!("      {} {:>4} → {}. {}", style("↕").yellow(), m.from, m.to, m.track.name);
        }
        if p.moved.len() > cap(15) {
            say!("      {}", dim(format!("... and {} more", p.moved.len() - 15)));
        }
    }
    if d.unchanged_playlists > 0 {
        say!("  {}", dim(format!("{} playlist(s) the same", d.unchanged_playlists)));
    }
}
