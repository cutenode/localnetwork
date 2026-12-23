//! `locallibrary collection`: rekordbox's own collection (`master.db`) on this computer: what's in
//! it, its tracks and playlists, what a drive lacks against it, and exporting it (or a plugin's
//! library source, `--from`) to a drive or folder.

use std::path::PathBuf;
use std::process::ExitCode;

use anyhow::{Context, Result, bail};
use clap::{Args, Subcommand};
use console::style;
use locallibrary::api;
use locallibrary::collection_export::CollectionExportOptions;
use locallibrary::collection_export::CollectionExportPlan;
use locallibrary::collection_write::{CollectionRestoreReport, CollectionUndoReport, CollectionWrite};
use locallibrary::command_line::locallibrary;
use locallibrary::op::{Operation, Planned};
use locallibrary::plugin::SourceExport;
use locallibrary::progress::Ctx;
use locallibrary::query::{self, Filter};
use locallibrary::tags::TagsByTrack;
use loclib_rekordbox_db::masterdb::CollectionInfo;

use crate::output::{self, Outcome, Output, bytes, dim, duration, heading, ok, warn};

#[derive(Args)]
#[command(
    after_help = "Reads rekordbox 6/7's master.db (~/Library/Pioneer/rekordbox on macOS, %APPDATA%\\Pioneer\\rekordbox \
on Windows) from a decrypted copy in a temporary folder: reading changes and locks nothing of rekordbox's, and rekordbox \
can stay open. Cue edits (`locallibrary cues set collection ...`), repair, apply, undo and restore write it only once \
rekordbox and its agent have quit, over a backup kept in the vault, and never while Cloud Library Sync is on. LOCALLIBRARY_MASTERDB \
names another master.db and LOCALLIBRARY_MASTERDB_KEY another key. A debug build reads only the master.db --db or \
LOCALLIBRARY_MASTERDB names."
)]
pub struct CollectionArgs {
    /// The master.db to read [default: rekordbox's on this computer]
    #[arg(long, global = true, value_name = "PATH")]
    db: Option<PathBuf>,
    /// The database's SQLCipher key, should rekordbox change it [default: the one rekordbox 6 and 7 use]
    #[arg(long, global = true, hide = true)]
    key: Option<String>,
    #[command(subcommand)]
    command: Option<CollectionCommand>,
}

#[derive(Subcommand)]
pub enum CollectionCommand {
    /// What the collection holds: tracks, playlists, cues, My Tags, history (the default)
    Info,
    /// List the collection's tracks
    #[command(after_help = crate::FILTER_HELP)]
    Tracks {
        /// Filter by "artist - title" or path
        #[arg(long, short)]
        search: Option<String>,
        /// Only tracks in this playlist (path like Folder/Name, or a unique name)
        #[arg(long, short)]
        playlist: Option<String>,
        /// Only tracks matching a filter, e.g. "bpm:120-128 key:8A~ rating:>=4"
        #[arg(long, short, allow_hyphen_values = true)]
        filter: Option<String>,
        /// Order, e.g. key,bpm or -rating
        #[arg(long, allow_hyphen_values = true)]
        sort: Option<String>,
        /// Show at most this many
        #[arg(long, short = 'n')]
        limit: Option<usize>,
    },
    /// The collection's playlist tree (intelligent playlists show empty)
    Playlists,
    /// Write the collection (or a plugin's library source) to a drive or folder, as rekordbox's
    /// Export does
    #[command(
        after_help = "Tracks Cloud Library Sync keeps in Dropbox or Google Drive are read from there (online-only \
files are downloaded). Exporting again copies only what changed. A folder exported to is a drive like any other: \
`locallibrary pull FOLDER` saves it in the vault, and `export push` writes it to a USB drive.

With --from, a plugin reads the library instead (`locallibrary plugin info` lists their sources): only audio files in \
the folders you give it with --folder are copied, and cues and beat grids it brings are written to new analysis files.",
        after_long_help = "Examples:
  locallibrary collection export /Volumes/USB
  locallibrary collection export /Volumes/USB --from PLUGIN:SOURCE --folder ~/Music
  locallibrary collection export /Volumes/USB --from ipod:itunesdb --folder /Volumes/IPOD --analyze"
    )]
    Export {
        /// The drive or folder to write to (a folder: its path)
        drive: String,
        /// Playlist or folder to export (repeatable) [default: everything, or what it was exported with last]
        #[arg(long = "playlist", value_name = "PLAYLIST", conflicts_with = "all")]
        playlists: Vec<String>,
        /// Export everything, whatever it was exported with last
        #[arg(long)]
        all: bool,
        /// Replace an export on it that wasn't exported from the collection, or files on a drive with no
        /// export
        #[arg(long)]
        replace: bool,
        /// Show the plan without changing anything
        #[arg(long)]
        dry_run: bool,
        /// Build it from a plugin's library source instead, as PLUGIN:SOURCE
        #[arg(long, value_name = "PLUGIN:SOURCE")]
        from: Option<String>,
        /// With --from: a folder the plugin may read files in (repeatable)
        #[arg(long = "folder", value_name = "FOLDER", requires = "from")]
        folders: Vec<PathBuf>,
        /// With --from: an option for the source, like key=value (repeatable; `locallibrary plugin
        /// info` shows them)
        #[arg(long = "option", value_name = "KEY=VALUE", requires = "from")]
        options: Vec<String>,
        /// With --from: work out beat grids, waveforms, keys and BPMs the source doesn't give, with
        /// the analyzers `locallibrary plugin roles` chose, once you confirm (kept in the store, so
        /// building again analyses only new files; a dry run says how many it would analyse)
        #[arg(long, requires = "from")]
        analyze: bool,
    },
    /// Rewrite each track's cue list (contentCue) as its cue rows make it. Lists rekordbox left stale are
    /// normal and harmless (it shows the rows); this is only for tidying. Written only while rekordbox and
    /// its agent are closed, over a backup, and `collection undo` puts the lists back
    Repair {
        /// Also give a list to tracks with cues and none (cues set before rekordbox 7)
        #[arg(long)]
        create_missing: bool,
        /// Show the plan without changing anything
        #[arg(long)]
        dry_run: bool,
    },
    /// Write the cue edits waiting for rekordbox and its agent to quit
    Apply {
        /// Show what's waiting without writing it
        #[arg(long)]
        dry_run: bool,
    },
    /// Take back the latest cue edit made here: one waiting is dropped, one written is put back as a
    /// new change
    Undo {
        /// Show the plan without changing anything
        #[arg(long)]
        dry_run: bool,
    },
    /// Put the collection back as it was before a write made here, from that write's backups (a write
    /// that went wrong): rekordbox's changes since go too
    Restore {
        /// The backup, by its id or a unique prefix of it [default: the latest]
        id: Option<String>,
        /// Show the plan without changing anything
        #[arg(long)]
        dry_run: bool,
    },
    /// The cue edits waiting to be written, and any held back (rekordbox changed those tracks since)
    Staged,
    /// Drop one waiting cue edit, by its id as `collection staged` shows it (its first few characters do)
    Drop { id: String },
    /// What a drive lacks against the collection: tracks, playlists and playlist entries
    Diff {
        #[arg(help = crate::ONE_LIBRARY_HELP)]
        drive: Option<String>,
        /// Only this playlist, or the playlists in this folder
        #[arg(long, short)]
        playlist: Option<String>,
    },
}

pub fn run(args: CollectionArgs, vault: &Option<PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let req = api::CollectionRef { db: args.db, key: args.key };
    match args.command.unwrap_or(CollectionCommand::Info) {
        CollectionCommand::Info => {
            let info = api::collection_info(&req)?;
            out.emit(&info, render_info);
        }
        CollectionCommand::Tracks { search, playlist, filter, sort, limit } => {
            let c = api::open_collection(&req)?;
            let lib = &c.library;
            let mut tracks: Vec<&locallibrary::Track> = match &search {
                Some(q) => lib.search(q),
                None => lib.tracks.iter().collect(),
            };
            if let Some(p) = &playlist {
                let pl = lib.find_playlist(p).with_context(|| format!("no playlist {p:?} in the collection"))?;
                let order = pl.track_ids.clone();
                tracks.retain(|t| order.contains(&t.id));
                tracks.sort_by_key(|t| order.iter().position(|id| *id == t.id));
            }
            if let Some(f) = &filter {
                let f = Filter::parse(f)?;
                let tags = f.uses_tags().then(|| TagsByTrack::from_collection(&c.tags, &c.library));
                let ctx = api::filter_context(lib, &f, tags.as_ref(), None)?;
                tracks.retain(|t| f.matches(t, &ctx));
            }
            if let Some(s) = &sort {
                query::sort_tracks(&mut tracks, &query::parse_sort(s)?);
            }
            let (total, secs) = (tracks.len(), tracks.iter().map(|t| u64::from(t.duration_secs)).sum());
            if let Some(n) = limit {
                tracks.truncate(n);
            }
            out.emit_paged(&tracks, |t| crate::render::track_rows(t, total, secs));
        }
        CollectionCommand::Playlists => {
            let c = api::open_collection(&req)?;
            out.emit_paged(&c.library.playlists, |_| crate::render::playlist_tree(&c.library));
        }
        CollectionCommand::Export { drive, playlists, all, replace, dry_run, from, folders, options, analyze } => {
            let export = CollectionExportOptions { playlists, all, replace, overwrite_archive: false, queue: None };
            locallibrary::op::allow_measuring(out.will_decide(dry_run));
            let (plan, analysing) = match from {
                Some(_) if req.db.is_some() || req.key.is_some() => {
                    bail!("--db and --key are for rekordbox's collection, not --from")
                }
                Some(from) => {
                    let existing = crate::diff_cmd::existing_vault(vault)?;
                    let req =
                        SourceExport { analyze, ..from_source(&from, &folders, &options, drive.clone(), export)? };
                    let plan = crate::plugins::host()?.plan_source_export(&req, existing.as_ref(), ctx)?;
                    (plan, analyze.then_some(req))
                }
                None => {
                    let req = api::CollectionExportRequest { collection: req, drive: drive.clone(), options: export };
                    (api::collection_export_plan(&req, ctx)?, None)
                }
            };
            return write(plan, analysing, &drive, dry_run, vault, out, ctx);
        }
        CollectionCommand::Repair { create_missing, dry_run } => {
            let plan = api::collection_repair_plan(&req, create_missing)?;
            if plan.noop {
                return Ok(out.nothing(&plan, "every track's cue list agrees with its cue rows"));
            }
            if !out.json {
                say!("{}", plan.summary.join("\n"));
                for t in &plan.tracks {
                    say!("  {}  {}", t.id, t.name);
                    for c in &t.changes {
                        say!("    {}", dim(c));
                    }
                }
            }
            if let Some(o) = out.decide_on(&plan, dry_run, "Rewrite these cue lists?")? {
                return Ok(out.not_applied(&plan, o));
            }
            return apply(&plan, crate::open_vault(vault).ok().as_ref(), &out, ctx, written);
        }
        CollectionCommand::Apply { dry_run } => {
            let s = crate::open_vault(vault)?;
            let plan = api::collection_apply_plan(&s, &req)?;
            if plan.noop {
                return Ok(out.nothing(&plan, "no edits of rekordbox's collection are waiting"));
            }
            if !out.json {
                for line in &plan.summary {
                    say!("  {line}");
                }
            }
            if let Some(o) = out.decide_on(&plan, dry_run, "Write these to rekordbox's collection?")? {
                return Ok(out.not_applied(&plan, o));
            }
            return apply(&plan, Some(&s), &out, ctx, written);
        }
        CollectionCommand::Undo { dry_run } => {
            let s = crate::open_vault(vault)?;
            let plan = api::collection_undo_plan(&s, &req)?;
            if plan.noop {
                return Ok(out.nothing(&plan, "nothing to undo in rekordbox's collection"));
            }
            if !out.json {
                say!("{}", plan.summary.join("\n"));
            }
            if let Some(o) = out.decide_on(&plan, dry_run, "Undo it?")? {
                return Ok(out.not_applied(&plan, o));
            }
            return apply(&plan, Some(&s), &out, ctx, undone);
        }
        CollectionCommand::Restore { id, dry_run } => {
            let s = crate::open_vault(vault)?;
            let plan = api::collection_restore_plan(&s, &req, id.as_deref())?;
            if !out.json {
                output::summary(&plan.summary, &plan.warnings);
            }
            if let Some(o) = out.decide_on(&plan, dry_run, "Put it back?")? {
                return Ok(out.not_applied(&plan, o));
            }
            return apply(&plan, Some(&s), &out, ctx, restored);
        }
        CollectionCommand::Staged => {
            let s = crate::open_vault(vault)?;
            let waiting = api::collection_staged(&s, &req)?;
            out.emit(&waiting, |w| {
                if w.is_empty() {
                    say!("no edits of rekordbox's collection are waiting");
                }
                for s in w {
                    say!("{}  {}  {}", &s.id[..8.min(s.id.len())], s.at.format("%Y-%m-%d %H:%M"), s.edit.describe());
                    for t in &s.edit.tracks {
                        match &t.held {
                            Some(why) => warn(format!("  {}: not written: {why}", t.name)),
                            None => say!("  {}", dim(&t.name)),
                        }
                    }
                }
            });
            return Ok(ExitCode::SUCCESS);
        }
        CollectionCommand::Drop { id } => {
            let s = crate::open_vault(vault)?;
            let dropped = api::collection_drop(&s, &req, &id, ctx)?;
            out.emit(&dropped, |d| ok(format!("dropped {d}: it was never written")));
            return Ok(ExitCode::SUCCESS);
        }
        CollectionCommand::Diff { drive, playlist } => {
            let drive = crate::jobs_cmd::drive_or_default(drive, vault, "compare")?;
            let d = api::collection_diff(&api::CollectionDiffRequest { collection: req, drive, playlist })?;
            out.emit_paged(&d, |d| {
                say!(
                    "{}",
                    dim(format!(
                        "+ is in the collection but not on {}, - only on the drive; {} track(s) found on the drive by file, \
                         {} by their details",
                        d.diff.left, d.matched_by_file, d.matched_by_details
                    ))
                );
                crate::diff_cmd::render(&d.diff);
                if !d.uncertain.is_empty() {
                    warn(format!(
                        "{} collection track(s) only loosely match a track on the drive and count as missing, e.g. {}",
                        d.uncertain.len(),
                        d.uncertain[0].name
                    ));
                }
            });
        }
    }
    Ok(ExitCode::SUCCESS)
}

/// Apply `plan` (a write of the collection), and say what came of it with `said`.
pub(crate) fn apply<P: Operation<Request = ()> + serde::Serialize>(
    plan: &Planned<P>,
    vault: Option<&locallibrary::Vault>,
    out: &Output,
    ctx: &Ctx<'_>,
    said: fn(&P::Report),
) -> Result<ExitCode> {
    let report = plan.apply(vault, ctx)?;
    Ok(out.applied(plan, &report, Outcome::Applied, || said(&report)))
}

/// What an undo of the collection came to.
fn undone(r: &CollectionUndoReport) {
    match r.dropped {
        true => ok("dropped it: it was never written"),
        false => written(&r.write),
    }
}

/// What putting a backup of the collection back came to.
fn restored(r: &CollectionRestoreReport) {
    ok(format!("put back rekordbox's collection, and {} analysis file(s)", r.files.len()));
    output::hint(format!("{} takes this back", locallibrary(&["collection", "restore", &r.redo])));
}

/// What a write of the collection came to.
pub(crate) fn written(w: &CollectionWrite) {
    match (w.written, &w.why) {
        (0, Some(why)) => warn(format!("{} edit(s) still waiting: {why}", w.waiting)),
        (0, None) => warn("nothing written to rekordbox's collection"),
        (n, _) => ok(format!("wrote {n} edit(s) to rekordbox's collection, on {} track(s)", w.tracks)),
    }
    for x in w.held.iter().chain(&w.warnings) {
        warn(x);
    }
    if !w.held.is_empty() {
        crate::output::hint("held edits stay until dropped: locallibrary collection undo drops the latest");
    }
    if let (Some(b), Some((was, now))) = (&w.backup, w.count) {
        say!("  {}", dim(format!("backup {}; localUpdateCount {was} -> {now}", b.display())));
    }
}

/// Building `drive` from `from`, a plugin's library source (`PLUGIN:SOURCE`), reading the folders
/// `folders` (made absolute) with the source's `--option`s.
fn from_source(
    from: &str,
    folders: &[PathBuf],
    options: &[String],
    drive: String,
    export: CollectionExportOptions,
) -> Result<SourceExport> {
    let (plugin, source) = from.split_once(':').with_context(|| format!("--from takes PLUGIN:SOURCE, not {from:?}"))?;
    let declared = crate::plugins::host()?.manifest(plugin)?.contributes.sources.iter().find(|s| s.name == source);
    let declared = declared.with_context(|| format!("the {plugin} plugin has no library source {source:?}"))?;
    let options = crate::plugin_cmd::options("source", declared.options.as_ref(), options)?;
    let folders = folders.iter().map(std::path::absolute).collect::<std::io::Result<_>>()?;
    Ok(SourceExport { plugin: plugin.into(), source: source.into(), options, folders, drive, analyze: false, export })
}

/// `req`'s build planned again once its analyzers ran, with what they worked out: refused if the
/// drive changed since `shown` was planned, or the new plan removes other files than `shown` said.
fn analyzed(
    shown: &Planned<CollectionExportPlan, CollectionExportOptions>,
    req: &SourceExport,
    vault: &Option<PathBuf>,
    ctx: &Ctx<'_>,
) -> Result<Planned<CollectionExportPlan, CollectionExportOptions>> {
    let vault = crate::open_vault(vault)?;
    let analyzed = crate::plugins::host()?.plan_source_export_analysed(req, &vault, ctx)?;
    shown.check(Some(&vault))?;
    let removes = |p: &CollectionExportPlan| p.deletes.iter().map(|d| d.path.clone()).collect::<Vec<_>>();
    if removes(&analyzed) != removes(shown) {
        let source = shown.source.as_deref().unwrap_or("the source");
        let changed =
            format!("{} or {source} changed since the plan was made: other files would go; plan again", shown.target);
        return Err(locallibrary::Error::StalePlan(changed).into());
    }
    Ok(analyzed)
}

/// Shows what writing `plan` to its drive (`drive`, as it was given) does, asks first, and writes it.
/// With `analysing` (a library source's tracks to analyze), the analyzers run once it's confirmed,
/// as they write to the vault, and what's written is planned again with what they worked out, as
/// long as the drive is as shown and the same files go.
fn write(
    plan: Planned<CollectionExportPlan, CollectionExportOptions>,
    analysing: Option<SourceExport>,
    drive: &str,
    dry_run: bool,
    vault: &Option<PathBuf>,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<ExitCode> {
    if !out.json {
        let what = match plan.playlists.as_slice() {
            [] => plan.what(),
            p => p.join(", "),
        };
        say!(
            "{} -> {}: {} track(s), {} playlist(s), {}",
            style(what).bold(),
            style(&plan.target).bold(),
            plan.tracks,
            plan.playlist_count,
            bytes(plan.library_bytes)
        );
        say!(
            "  copy {} file(s), {}; remove {} file(s), {}; {} unchanged",
            plan.copies.len(),
            bytes(plan.copy_bytes),
            plan.deletes.len(),
            bytes(plan.delete_bytes),
            plan.unchanged
        );
        if plan.downloads > 0 {
            say!(
                "  {}",
                dim(format!(
                    "{} of them ({}) are online only in cloud storage and download as they're copied",
                    plan.downloads,
                    bytes(plan.download_bytes)
                ))
            );
        }
        // What a source read, what it will analyze and give the tracks (with --analyze), and the smart
        // rules kept.
        let shown = ["read the files", "analyze ", "give the tracks ", "keep a smart rule"];
        for s in plan.summary.iter().filter(|s| shown.iter().any(|p| s.starts_with(p))) {
            say!("  {}", dim(s));
        }
        output::estimate(&plan.estimate);
        for w in &plan.warnings {
            warn(w);
        }
    }
    let question = match (plan.replaces_export, &plan.source) {
        (true, None) => format!("Replace the export on {} with the collection?", plan.target),
        (true, Some(source)) => format!("Replace the export on {} with {source}?", plan.target),
        (false, _) => format!("Export to {}?", plan.target),
    };
    if let Some(o) = out.decide(dry_run, &question) {
        // A folder made for the export goes again, as nothing was written to it.
        if plan.made_folder {
            let _ = std::fs::remove_dir(&plan.target_root);
        }
        return Ok(out.not_applied(&plan, o));
    }
    let to_analyze = plan.summary.iter().any(|s| s.starts_with("analyze "));
    let plan = match analysing.filter(|_| to_analyze) {
        Some(req) => {
            let analyzed = analyzed(&plan, &req, vault, ctx).inspect_err(|_| {
                // Nothing was written to a folder made for the export either.
                if plan.made_folder {
                    let _ = std::fs::remove_dir(&plan.target_root);
                }
            })?;
            if !out.json {
                let new = |s: &&String| !plan.summary.contains(s);
                for s in analyzed
                    .summary
                    .iter()
                    .filter(|s| s.starts_with("analyzed") || s.starts_with("give the tracks"))
                    .filter(new)
                {
                    say!("  {}", dim(s));
                }
                for w in analyzed.warnings.iter().filter(|w| !plan.warnings.contains(w)) {
                    warn(w);
                }
            }
            analyzed
        }
        None => plan,
    };
    let report = plan.apply(crate::open_vault(vault).ok().as_ref(), ctx)?;
    Ok(out.applied(&plan, &report, Outcome::Applied, || {
        if let Some(s) = &report.saved {
            ok(format!("saved snapshot {} ({})", s.short_id, s.message.as_deref().unwrap_or("")));
        }
        ok(format!(
            "exported {} track(s) to {}: {} file(s) copied ({}), {} removed",
            report.tracks,
            plan.target,
            report.copied,
            bytes(report.copied_bytes),
            report.deleted
        ));
        output::hint(format!(
            "Save it in the vault with: {}",
            locallibrary(&["pull", &plan.target_root.to_string_lossy()])
        ));
        if let Some(b) = &report.undo_copy {
            output::hint(format!("undo with: {} (undo copy {b})", locallibrary(&["undo", drive])));
        }
    }))
}

fn render_info(i: &CollectionInfo) {
    heading("rekordbox collection");
    say!(
        "  {}  {}{}",
        i.path.display(),
        bytes(i.bytes),
        i.wal_bytes.map(|w| format!(" (+ {} not yet checkpointed)", bytes(w))).unwrap_or_default()
    );
    if let Some(v) = &i.db_version {
        say!("  {}", dim(format!("database version {v}")));
    }
    let s = &i.summary;
    ok(format!(
        "{} tracks by {} artists, {} ({} of audio)",
        s.tracks,
        s.artists,
        duration(s.total_duration_secs),
        bytes(s.audio_bytes)
    ));
    say!("  {} playlists in {} folders, {} history lists", s.playlists, s.folders, i.history_lists);
    say!("  {} hot cues, {} memory cues, {} loops", i.hot_cues, i.memory_cues, i.loops);
    say!("  {} My Tags in {} categories on {} tracks", i.tags, i.tag_categories, i.tagged_tracks);
    if !i.smart_playlists.is_empty() {
        say!(
            "  {}",
            dim(format!(
                "{} intelligent playlist(s) aren't evaluated and show empty: {}",
                i.smart_playlists.len(),
                i.smart_playlists.join(", ")
            ))
        );
    }
}

#[cfg(test)]
mod tests;
