//! `pull` and the vault's upkeep:
//! `vault label|unlabel|prune|copy|copies|browse|views|unbrowse|restore|serve|fetch|index-limit|copy-on-write|collection-covers`.

use std::io::IsTerminal;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use anyhow::Result;
use console::style;
use locallibrary::Vault;
use locallibrary::api;
use locallibrary::catalog::{ExportOutcome, FetchReport};
use locallibrary::local_time;
use locallibrary::mix::prefs::{DEFAULT_INDEX_LIMIT_MIB, MixPrefs};
use locallibrary::progress::Ctx;
use locallibrary::vault::prefs::VaultPrefs;
use locallibrary::view;
use serde::Serialize;

use crate::output::{self, Outcome, Output};
use crate::render;

json_output! {
    "pull" => output::Envelope<(), locallibrary::sync::PullReport> | output::Envelope<(), api::JobReport>,
    "vault prune" => output::Envelope<locallibrary::op::Planned<api::PruneReport>, api::PruneReport>,
    "vault copy" => output::Envelope<api::CopyReport, api::CopyReport>,
    "vault copies" => Vec<api::CopyStatus>,
    "vault index-limit" => IndexLimitShown | output::Envelope<(), IndexLimitShown>,
    "vault copy-on-write" => CopyOnWriteShown | output::Envelope<(), CopyOnWriteShown>,
    "vault collection-covers" => CollectionCoversShown | output::Envelope<(), CollectionCoversShown>,
    "vault label" => output::Envelope<output::OneStep, locallibrary::vault::SnapshotLabel>,
    "vault unlabel" => output::Envelope<output::OneStep, locallibrary::vault::SnapshotLabel>,
    "vault browse" => view::Opened | output::Envelope<(), view::Opened> | output::Envelope<(), view::Closed>,
    "vault views" => Vec<view::OpenView>,
    "vault unbrowse" => output::Envelope<(), Vec<view::Closed>>,
    "vault restore" => output::Checked<FetchReport>,
    "export prune" => output::Envelope<locallibrary::op::Planned<api::PruneReport>, api::PruneReport>,
}

#[cfg(feature = "peers")]
json_output! {
    "vault serve" => locallibrary::peers::ServeEvent | output::Envelope<(), locallibrary::peers::ServeReport>,
    "vault fetch" => output::Checked<FetchReport>,
}

/// `pull`: an unknown `--export` name is asked about in a terminal, and refused elsewhere (and
/// with `--yes`, so a script's typo doesn't start an export) unless `--new-export`.
pub fn pull(vault: &Vault, mut req: api::PullRequest, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    if let Some(name) = &req.export
        && !req.new_export
        && vault.find_export(name)?.is_none()
        && !out.json
        && !out.yes
        && std::io::stdin().is_terminal()
    {
        let known: Vec<String> = vault.exports()?.into_iter().map(|l| format!("{:?}", l.name)).collect();
        let others = match known.is_empty() {
            true => String::new(),
            false => format!(" (the vault has {})", known.join(", ")),
        };
        req.new_export = out.confirm(&format!("There's no export named {name:?}{others}. Start a new one?"));
    }
    let r = api::pull(vault, &req, ctx)?;
    Ok(out.done(&r, |r| {
        render::pull(r);
        if let Some(s) = r.snapshot.as_ref().filter(|_| !r.up_to_date) {
            let parent = s.parents.first().map(ToString::to_string);
            crate::hints::new_sessions(crate::hints::saved_sessions(vault, [(s.id.to_string(), parent)]));
        }
    }))
}

/// `vault prune`: the plan, then (confirmed) exactly that prune.
pub fn prune(vault: &Vault, opts: api::PruneOptions, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let plan = api::vault_prune_plan(vault, &opts, ctx)?;
    if plan.noop {
        if !out.json {
            for w in &plan.warnings {
                output::warn(w);
            }
        }
        return Ok(out.nothing(&plan, "nothing to prune: every snapshot is kept"));
    }
    if !out.json {
        render_prune(&plan);
    }
    if let Some(o) = out.decide(opts.dry_run, &format!("Remove {} snapshot(s)?", plan.removed_snapshots)) {
        return Ok(out.not_applied(&plan, o));
    }
    let report = plan.apply(Some(vault), ctx)?;
    Ok(out.applied(&plan, &report, Outcome::Applied, || {
        output::ok(format!(
            "removed {} snapshot(s); freed {} ({} file(s))",
            report.removed_snapshots,
            output::bytes(report.freed_bytes),
            report.removed_objects
        ))
    }))
}

fn render_prune(p: &api::PruneReport) {
    use api::KeepReason as R;
    for lib in &p.exports {
        output::heading(&format!("{}: keeping {}, removing {}", lib.export, lib.kept.len(), lib.removed.len()));
        let mut lines: Vec<(chrono::DateTime<chrono::Utc>, String)> = Vec::new();
        for k in &lib.kept {
            let why: Vec<String> = k
                .reasons
                .iter()
                .map(|r| match r {
                    R::Latest => "latest".into(),
                    R::Label => format!("labelled {}", k.snapshot.labels.join(", ")),
                    R::Drive => format!("{} last seen holding it", k.drives.join(", ")),
                    R::History => format!("holds {}", k.history.join(", ")),
                    R::Unreadable => "couldn't be read".into(),
                    R::Last => "among the newest".into(),
                    R::Daily => "newest that day".into(),
                    R::Weekly => "newest that week".into(),
                })
                .collect();
            lines.push((
                k.snapshot.created,
                format!("  {} {}  {}", style("+").green(), line(&k.snapshot), output::dim(why.join("; "))),
            ));
        }
        for s in &lib.removed {
            lines.push((s.created, format!("  {} {}", style("-").red(), line(s))));
        }
        lines.sort_by_key(|(created, _)| std::cmp::Reverse(*created));
        for (_, l) in lines {
            say!("{l}");
        }
    }
    for w in &p.warnings {
        output::warn(w);
    }
    say!(
        "{}",
        output::dim(format!(
            "Frees {} ({} file(s) no snapshot left uses).",
            output::bytes(p.freed_bytes),
            p.removed_objects
        ))
    );
}

fn line(s: &locallibrary::vault::SnapshotInfo) -> String {
    format!(
        "{}  {}  {:>5} tracks{}",
        style(&s.short_id).yellow(),
        local_time(s.created, "%Y-%m-%d %H:%M"),
        s.summary.tracks,
        s.message.as_ref().map(|m| format!("  {}", output::dim(m))).unwrap_or_default()
    )
}

/// `vault copy DIR`: with `--mirror`, what would be removed from the copy is asked about first.
pub fn copy(vault: &Vault, req: api::VaultCopyRequest, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let copy = |options: &api::CopyOptions| {
        let req = api::VaultCopyRequest { path: req.path.clone(), options: options.clone() };
        Ok(api::vault_copy(vault, &req, ctx)?)
    };
    copied(req.options, copy, out)
}

/// `vault copy --to PLUGIN:DESTINATION`.
pub fn copy_to(vault: &Vault, spec: &str, options: api::CopyOptions, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    crate::account_cmd::access::ask(spec, vault, out, ctx)?;
    let dest = crate::plugins::host()?.vault_destination(spec, Some(vault))?;
    copied(options, |options| Ok(locallibrary::offsite::copy_to(vault, &dest, options, ctx)?), out)
}

/// A copy made with `copy`: with `--mirror` (or `--dry-run`), what would be copied and removed is
/// worked out first, and removing anything asked about.
fn copied(
    mut options: api::CopyOptions,
    copy: impl Fn(&api::CopyOptions) -> Result<api::CopyReport>,
    out: Output,
) -> Result<ExitCode> {
    let dry_run = options.dry_run;
    let mut planned = None;
    if options.mirror || dry_run {
        options.dry_run = true;
        let plan = copy(&options)?;
        let removes = plan.removed_snapshots + plan.removed_objects > 0;
        if !out.json && (dry_run || removes) {
            render_copy_plan(&plan, removes);
        }
        if dry_run {
            return Ok(out.not_applied(&plan, Outcome::DryRun));
        }
        if removes && let Some(o) = out.decide(false, "Remove them from the copy?") {
            return Ok(out.not_applied(&plan, o));
        }
        options.dry_run = false;
        planned = Some(plan);
    }
    let r = copy(&options)?;
    let outcome = if r.complete { Outcome::Applied } else { Outcome::Partial };
    Ok(out.applied(&planned, &r, outcome, || {
        output::ok(format!(
            "copied {} file(s) ({}) and {} snapshot(s) to {}; {} file(s) were there already",
            r.objects_copied,
            output::bytes(r.bytes_copied),
            r.snapshots_copied,
            r.path.display(),
            r.objects_present
        ));
        if r.objects_repaired > 0 {
            output::warn(format!("{} file(s) in the copy had changed and were copied again", r.objects_repaired));
        }
        if r.removed_snapshots + r.removed_objects > 0 {
            say!(
                "{}",
                output::dim(format!(
                    "removed {} snapshot(s) and {} file(s) from the copy",
                    r.removed_snapshots, r.removed_objects
                ))
            );
        }
        for p in &r.problems {
            output::warn(p);
        }
    }))
}

fn render_copy_plan(p: &api::CopyReport, removes: bool) {
    output::heading(&format!("Copying the vault to {}", p.path.display()));
    say!(
        "  {} new file(s), {}; {} snapshot(s) of {}; {} file(s) there already",
        p.objects_copied,
        output::bytes(p.bytes_copied),
        p.snapshots_copied,
        p.snapshots,
        p.objects_present
    );
    if removes {
        say!(
            "  {} {} snapshot(s) and {} file(s) the vault no longer has",
            style("-").red(),
            p.removed_snapshots,
            p.removed_objects
        );
    }
}

/// `vault copies`.
pub fn copies(vault: &Option<PathBuf>, out: Output) -> Result<ExitCode> {
    let copies = crate::diff_cmd::read_or_empty(vault, api::vault_copies)?;
    out.emit(&copies, |copies| {
        if copies.is_empty() {
            say!("No copies yet. Make one with `locallibrary vault copy <dir>`.");
        }
        for c in copies {
            let r = &c.record;
            let state = match (c.available, c.up_to_date, r.finished) {
                (false, _, _) => style("not there (unmounted?)".to_string()).yellow(),
                (true, _, None) => style("stopped part way: run `vault copy` again".to_string()).yellow(),
                (true, Some(true), _) if r.problems.is_empty() => style("up to date".to_string()).green(),
                (true, _, _) => style("behind".to_string()).yellow(),
            };
            say!("{}  {state}", style(r.path.display()).bold());
            let when = |t: Option<chrono::DateTime<chrono::Utc>>| {
                t.map(|t| local_time(t, "%Y-%m-%d %H:%M").to_string()).unwrap_or_else(|| "never".into())
            };
            say!(
                "  {}",
                output::dim(format!(
                    "last complete {}, {} snapshot(s), {} in {} file(s)",
                    when(r.last_complete),
                    r.snapshots,
                    output::bytes(r.bytes),
                    r.objects
                ))
            );
            for p in &r.problems {
                output::warn(p);
            }
        }
    });
    Ok(ExitCode::SUCCESS)
}

/// `vault index-limit`'s value: MiB, or `None` for the default.
#[derive(Debug, Clone, Copy)]
pub struct IndexLimit(Option<u64>);

pub fn parse_index_limit(s: &str) -> std::result::Result<IndexLimit, String> {
    match s {
        "default" => Ok(IndexLimit(None)),
        _ => s.parse().map(|mib| IndexLimit(Some(mib))).map_err(|_| format!("not a number of MiB or `default`: {s:?}")),
    }
}

/// What `vault index-limit` says: the limit, and whether it's the default.
#[derive(Serialize, schemars::JsonSchema)]
struct IndexLimitShown {
    index_limit_mib: u64,
    default: bool,
}

/// `vault index-limit`: the largest fingerprint index kept for a drive, or `limit` set as that.
pub fn index_limit(vault: &Option<PathBuf>, limit: Option<IndexLimit>, out: Output) -> Result<ExitCode> {
    let shown = |p: &MixPrefs| IndexLimitShown {
        index_limit_mib: p.index_limit_mib.unwrap_or(DEFAULT_INDEX_LIMIT_MIB),
        default: p.index_limit_mib.is_none(),
    };
    let said = |s: &IndexLimitShown| {
        let default = if s.default { " (the default)" } else { "" };
        match s.index_limit_mib {
            0 => "fingerprint indexes aren't kept".to_string(),
            mib => format!("fingerprint indexes are kept up to {mib} MiB a drive{default}"),
        }
    };
    let Some(IndexLimit(mib)) = limit else {
        let prefs = crate::diff_cmd::read_or_empty(vault, MixPrefs::load)?;
        out.emit(&shown(&prefs), |s| say!("{}", said(s)));
        return Ok(ExitCode::SUCCESS);
    };
    let vault = crate::open_vault(vault)?;
    let mut prefs = MixPrefs::load(&vault)?;
    prefs.index_limit_mib = mib;
    prefs.save(&vault)?;
    Ok(out.done(&shown(&prefs), |s| output::ok(said(s))))
}

/// `on` or `off`.
pub fn parse_switch(s: &str) -> std::result::Result<bool, String> {
    match s {
        "on" => Ok(true),
        "off" => Ok(false),
        _ => Err(format!("not `on` or `off`: {s:?}")),
    }
}

/// What `vault copy-on-write` says.
#[derive(Serialize, schemars::JsonSchema)]
struct CopyOnWriteShown {
    copy_on_write: bool,
}

/// `vault copy-on-write`: whether a pull makes copy-on-write copies of rekordbox's collection's
/// files, or `on` set as that.
pub fn copy_on_write(vault: &Option<PathBuf>, on: Option<bool>, out: Output) -> Result<ExitCode> {
    let said = |s: &CopyOnWriteShown| match s.copy_on_write {
        true => "pull makes copy-on-write copies of rekordbox's collection where it can",
        false => "pull copies what it stores from the drive",
    };
    let Some(on) = on else {
        let prefs = crate::diff_cmd::read_or_empty(vault, VaultPrefs::load)?;
        out.emit(&CopyOnWriteShown { copy_on_write: prefs.copy_on_write }, |s| say!("{}", said(s)));
        return Ok(ExitCode::SUCCESS);
    };
    let vault = crate::open_vault(vault)?;
    let mut prefs = VaultPrefs::load(&vault)?;
    prefs.copy_on_write = on;
    prefs.save(&vault)?;
    Ok(out.done(&CopyOnWriteShown { copy_on_write: on }, |s| output::ok(said(s))))
}

/// What `vault collection-covers` says.
#[derive(Serialize, schemars::JsonSchema)]
struct CollectionCoversShown {
    collection_covers: bool,
}

/// `vault collection-covers`: whether the player saves files' covers into rekordbox's
/// collection, or `on` set as that.
pub fn collection_covers(vault: &Option<PathBuf>, on: Option<bool>, out: Output) -> Result<ExitCode> {
    let said = |s: &CollectionCoversShown| match s.collection_covers {
        true => "the player saves a file's cover in rekordbox's collection when it lists none",
        false => "the player doesn't save files' covers in rekordbox's collection",
    };
    let Some(on) = on else {
        let prefs = crate::diff_cmd::read_or_empty(vault, VaultPrefs::load)?;
        out.emit(&CollectionCoversShown { collection_covers: prefs.saves_collection_covers() }, |s| {
            say!("{}", said(s))
        });
        return Ok(ExitCode::SUCCESS);
    };
    let vault = crate::open_vault(vault)?;
    let mut prefs = VaultPrefs::load(&vault)?;
    prefs.collection_covers = Some(on);
    prefs.save(&vault)?;
    Ok(out.done(&CollectionCoversShown { collection_covers: on }, |s| output::ok(said(s))))
}

/// `vault label` and `vault unlabel`.
pub fn label(vault: &Vault, req: api::LabelRequest, out: Output) -> Result<ExitCode> {
    let change = match &req.snapshot {
        Some(s) if !req.remove => format!("label snapshot {s} {:?}", req.label),
        _ => format!("take the label {:?} off its snapshot", req.label),
    };
    out.one_step(
        &change,
        "Go ahead?",
        || Ok(api::snapshot_label(vault, &req)?),
        |l| match req.remove {
            true => output::ok(format!("took {:?} off snapshot {}", l.name, l.snapshot.short())),
            false => output::ok(format!("snapshot {} is {:?}", l.snapshot.short(), l.name)),
        },
    )
}

/// `vault serve`: the code to give, then a line for each computer that fetches (`--json`: one JSON
/// object per event), until Ctrl-C.
#[cfg(feature = "peers")]
pub fn serve(vault: &Vault, opts: &locallibrary::peers::ServeOptions, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    use locallibrary::peers::ServeEvent;
    let report = locallibrary::peers::serve(vault, opts, ctx, &mut |e| {
        if out.json {
            say!("{}", output::with_schema(serde_json::to_value(e).expect("serialisable")));
            return;
        }
        match e {
            ServeEvent::Ready { code } => {
                say!("On the other computer, run:\n\n  locallibrary vault fetch {code}\n");
                output::hint("Serving until Ctrl-C. Anyone with the code can read the vault while it's served.");
            }
            ServeEvent::Connected { peer } => output::ok(format!("{peer} connected")),
            ServeEvent::Refused { peer } => output::warn(format!("{peer} gave the wrong code and was turned away")),
            ServeEvent::Done { peer, snapshots, files, bytes } => output::ok(format!(
                "{peer} fetched {snapshots} snapshot(s) and {files} file(s) ({})",
                output::bytes(*bytes)
            )),
        }
    })?;
    Ok(out.done(&report, |_| {}))
}

/// `vault fetch`.
#[cfg(feature = "peers")]
pub fn fetch(
    vault: &Vault,
    code: &str,
    opts: &locallibrary::peers::FetchOptions,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<ExitCode> {
    let r = locallibrary::peers::fetch(vault, &code.parse()?, opts, ctx)?;
    Ok(fetched(&r, "the other computer", "on both computers", out))
}

/// `vault browse`: a view of the snapshot, there until Ctrl-C (or until another `vault unbrowse`
/// removes it) unless `keep`.
pub fn browse(
    vault: &Vault,
    snapshot: &str,
    to: Option<&Path>,
    keep: bool,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<ExitCode> {
    let id = vault.resolve_snapshot(snapshot)?;
    views_open(vault)?;
    let opened = view::open(vault, &id, to)?;
    let show = |o: &view::Opened, until: &str| {
        output::ok(format!(
            "view of snapshot {}: {} file(s), {}, nothing copied",
            o.view.snapshot.short(),
            o.files,
            output::bytes(o.bytes)
        ));
        say!("  {}", style(o.view.path.display()).bold());
        for path in &o.missing {
            output::warn(format!("{path} isn't in the vault, so its link is broken (see `vault verify`)"));
        }
        for path in &o.skipped {
            output::warn(format!("{path} was left out: an unsafe path, or one differing from another only in case"));
        }
        let pruned = match o.symlinks {
            0 => "pruning this snapshot leaves its space in use until the view is removed",
            _ => "they break if this snapshot is pruned",
        };
        output::hint(format!("Read-only links into the vault: {pruned}. {until}"));
    };
    if keep {
        return Ok(out.done(&opened, |o| show(o, "Remove it with `locallibrary vault unbrowse`.")));
    }
    match out.json {
        true => say!("{}", output::with_schema(serde_json::to_value(&opened).expect("serialisable"))),
        false => show(&opened, "It's removed on Ctrl-C."),
    }
    while ctx.check().is_ok() && view::is_open(vault, &opened.view.path)? {
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    let closed = match view::is_open(vault, &opened.view.path)? {
        true => view::close(vault, &opened.view.path)?,
        false => view::Closed { path: opened.view.path, left: 0 },
    };
    Ok(out.done(&closed, say_closed))
}

/// `vault views`.
pub fn views(vault: &Option<PathBuf>, out: Output) -> Result<ExitCode> {
    let views = crate::diff_cmd::read_or_empty(vault, view::list)?;
    out.emit(&views, |views| {
        if views.is_empty() {
            say!("No views open. Make one with `locallibrary vault browse <snapshot>`.");
        }
        for v in views {
            let when = local_time(v.view.created, "%Y-%m-%d %H:%M");
            say!("{}", style(v.view.path.display()).bold());
            say!("  {}", output::dim(format!("snapshot {}, opened {when}", v.view.snapshot.short())));
            if v.broken > 0 {
                output::warn(format!("{} broken link(s): the vault no longer has their files", v.broken));
            }
        }
    });
    Ok(ExitCode::SUCCESS)
}

/// `vault unbrowse`.
pub fn unbrowse(vault: &Vault, path: Option<PathBuf>, out: Output) -> Result<ExitCode> {
    let paths = match path {
        Some(path) => vec![path],
        None => view::list(vault)?.into_iter().map(|v| v.view.path).collect(),
    };
    let closed = paths.iter().map(|p| view::close(vault, p)).collect::<locallibrary::Result<Vec<_>>>()?;
    Ok(out.done(&closed, |closed| {
        if closed.is_empty() {
            say!("No views open.");
        }
        closed.iter().for_each(say_closed);
    }))
}

fn say_closed(c: &view::Closed) {
    match c.left {
        0 => output::ok(format!("removed the view at {}", c.path.display())),
        n => output::warn(format!("left {n} file(s) in {} that aren't links", c.path.display())),
    }
}

/// Warn of views still open: `vault browse` removes its own, so one here is in use, kept or left
/// by a crash.
pub fn views_open(vault: &Vault) -> Result<()> {
    for v in view::list(vault)? {
        output::warn(format!(
            "a view of snapshot {} is open at {}; `locallibrary vault unbrowse` removes it",
            v.view.snapshot.short(),
            v.view.path.display()
        ));
    }
    Ok(())
}

/// `vault restore --from PLUGIN:DESTINATION`.
pub fn restore(
    vault: &Vault,
    spec: &str,
    opts: &locallibrary::offsite::RestoreOptions,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<ExitCode> {
    crate::account_cmd::access::ask(spec, vault, out, ctx)?;
    let dest = crate::plugins::host()?.vault_destination(spec, Some(vault))?;
    let r = locallibrary::offsite::restore(vault, &dest, opts, ctx)?;
    Ok(fetched(&r, "the copy", "here and in the copy", out))
}

/// What `vault fetch` and `vault restore` brought in, from `there` (`the other computer`), and
/// each export that changed `both` places.
fn fetched(r: &FetchReport, there: &str, both: &str, out: Output) -> ExitCode {
    let outcome = if r.dry_run { Outcome::DryRun } else { Outcome::Applied };
    out.report(r, outcome, |r| {
        let verb = if r.dry_run { "would copy" } else { "copied" };
        output::ok(format!(
            "{verb} {} snapshot(s) and {} file(s) ({}) from {}; {} file(s) were here already",
            r.snapshots,
            r.files,
            output::bytes(r.bytes),
            r.peer,
            r.present
        ));
        for l in &r.exports {
            let name = style(&l.name).bold();
            match (l.outcome, &l.was) {
                (ExportOutcome::Added, Some(was)) => {
                    say!("  {name}: new here (called {was:?} there, a name this vault uses)")
                }
                (ExportOutcome::Added, None) => say!("  {name}: new here"),
                (ExportOutcome::Updated, _) => say!("  {name}: now at {there}'s latest snapshot"),
                (ExportOutcome::UpToDate, _) => say!("  {name}: up to date"),
                (ExportOutcome::Unavailable, _) => output::warn(format!(
                    "{}: {there}'s latest snapshot couldn't be had, so it's left as it was",
                    l.name
                )),
                (ExportOutcome::Diverged, _) => output::warn(format!(
                    "{} changed {both}: it keeps this vault's latest; push the other's with \
                     `locallibrary export push --snapshot {}`",
                    l.name,
                    l.head.map(|h| h.short()).unwrap_or_default()
                )),
            }
        }
    })
}
